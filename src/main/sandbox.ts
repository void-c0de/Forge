// Welle 46c: Sandkasten-Lauf im Main-Prozess (Kern: core/git/sandbox.ts).
//
// runs.ts fragt vor dem Lauf beginSandboxRun() (Einstellung agent.sandbox bzw. Schalter je Auftrag); bei Erfolg arbeiten alle
// Werkzeuge im Worktree <Daten>/worktrees/<runId>. Beim Laufende finish() (Endstand + Gesamt-Diff, im Hintergrund; get() wartet).
// Der Stand je Lauf liegt als JSON unter <Daten>/sandbox/<runId>.json (die letzten 50), damit das Aenderungen-Panel ihn auch nach
// einem Neustart zeigt. IPC: RUN_SANDBOX_APPLY (Uebernehmen), RUN_SANDBOX_DISCARD (Verwerfen), RUN_SANDBOX_FILE (Diff einer Datei);
// RUN_CHANGES (backups.ts) haengt get() an. Beim Start: verwaiste Worktrees entfernen + git worktree prune.
//
// SandboxStore ist ohne Electron testbar (test/sandbox.test.ts); 'electron' und die Einstellungen werden erst in
// registerSandboxIpc dynamisch geladen (wie git-checkpoints.ts).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { IPC } from '../core/ipc-channels'
import { SANDBOX_MAX_AGE_DAYS, type RunFileCompare, type SandboxInfo } from '../core/types'
import { applySandbox, createSandbox, discardSandbox, finishSandbox, pruneSandboxes, sandboxFileCompare } from '../core/git/sandbox'

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
export const SANDBOX_KEEP_FILES = 50

/** Hinweis fuer den Laufkontext (nicht der Systemprompt - der bleibt fuer den KV-Cache byte-gleich). */
export function sandboxRunNote(projectCwd: string, sandboxCwd: string): string {
  return `Sandkasten-Lauf: Du arbeitest in einer isolierten Kopie des Projekts (git-Worktree) unter ${sandboxCwd} – nicht direkt in ${projectCwd}. ` +
    'Alle Werkzeuge (Dateien, Befehle) laufen dort; nutze relative Pfade. Der Benutzer sieht danach den Gesamt-Diff und entscheidet, ob er die Änderungen übernimmt.'
}

export class SandboxStore {
  private cache = new Map<string, SandboxInfo>()
  private pending = new Map<string, Promise<void>>()

  constructor(
    private readonly infoDir: () => string,
    private readonly worktreeDir: () => string,
    private readonly isActive: (runId: string) => boolean = () => false,
    private readonly keep = SANDBOX_KEEP_FILES
  ) {}

  private file(runId: string): string {
    return join(this.infoDir(), `${runId}.json`)
  }

  private load(runId: string): SandboxInfo | undefined {
    if (!RUN_ID_RE.test(runId)) return undefined
    const hit = this.cache.get(runId)
    if (hit) return hit
    try {
      const p = this.file(runId)
      if (!existsSync(p)) return undefined
      const info = JSON.parse(readFileSync(p, 'utf8')) as SandboxInfo
      if (!info || typeof info.root !== 'string' || typeof info.dir !== 'string' || typeof info.base !== 'string' || !Array.isArray(info.files)) return undefined
      this.cache.set(runId, info)
      return info
    } catch {
      return undefined
    }
  }

  private save(info: SandboxInfo): void {
    this.cache.set(info.runId, info)
    try {
      mkdirSync(this.infoDir(), { recursive: true })
      writeFileAtomicSync(this.file(info.runId), JSON.stringify(info, null, 2))
    } catch {
      /* nur Anzeige nach Neustart betroffen */
    }
  }

  private all(): SandboxInfo[] {
    let names: string[] = []
    try { names = readdirSync(this.infoDir()).filter((f) => f.endsWith('.json')) } catch { return [] }
    return names.map((f) => this.load(f.slice(0, -5))).filter((x): x is SandboxInfo => !!x)
  }

  private cleanupFiles(keepId: string): void {
    try {
      const dir = this.infoDir()
      const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs }))
      files.sort((a, b) => b.at - a.at)
      for (const x of files.slice(this.keep)) {
        if (x.f === `${keepId}.json`) continue
        const info = this.load(x.f.slice(0, -5))
        if (info && (info.state === 'open' || info.state === 'running')) continue // offene Sandkaesten nie still wegwerfen
        rmSync(join(dir, x.f), { force: true })
        this.cache.delete(x.f.slice(0, -5))
      }
    } catch {
      /* naechstes Mal */
    }
  }

  /** Vor dem Lauf. null = kein Sandkasten gewuenscht; notice = gewuenscht, aber nicht moeglich (Lauf arbeitet normal). */
  async begin(runId: string, cwd: string): Promise<{ cwd: string } | { notice: string }> {
    const r = await createSandbox(cwd, runId, this.worktreeDir())
    if (!r.ok) return { notice: r.message }
    this.save(r.info)
    this.cleanupFiles(runId)
    return { cwd: r.cwd }
  }

  /** Beim Laufende (idempotent; im Hintergrund, get() wartet darauf). */
  finish(runId: string): Promise<void> {
    const info = this.load(runId)
    if (!info || info.state !== 'running') return Promise.resolve()
    const busy = this.pending.get(runId)
    if (busy) return busy
    const p = finishSandbox(info)
      .then((next) => this.save(next))
      .catch(() => undefined)
      .finally(() => this.pending.delete(runId))
    this.pending.set(runId, p)
    return p
  }

  /** Stand fuer die Anzeige. undefined = kein Sandkasten fuer diesen Lauf. Ein nach Absturz haengender Lauf wird hier abgeschlossen. */
  async get(runId: string): Promise<SandboxInfo | undefined> {
    await this.pending.get(runId)
    const info = this.load(runId)
    if (info?.state === 'running' && !this.isActive(runId)) {
      await this.finish(runId)
      return this.load(runId)
    }
    return info
  }

  private async ready(runId: string): Promise<SandboxInfo> {
    await this.pending.get(runId)
    const info = this.load(runId)
    if (!info) throw new Error('Für diesen Auftrag gibt es keine Kopie.')
    if (this.isActive(runId)) throw new Error('Der Auftrag läuft noch. Das geht erst danach.')
    return info
  }

  /** Uebernehmen (Gesamt-Diff in den Projektordner). Wirft deutsch. */
  async apply(runId: string): Promise<SandboxInfo> {
    const next = await applySandbox(await this.ready(runId))
    this.save(next)
    return next
  }

  /** Verwerfen (Worktree entfernen). Wirft deutsch. */
  async discard(runId: string): Promise<SandboxInfo> {
    const next = await discardSandbox(await this.ready(runId))
    this.save(next)
    return next
  }

  /** Diff einer Datei (Ausgangsstand -> Sandkasten) in der Form der Vergleichsansicht. */
  async fileCompare(runId: string, path: string): Promise<RunFileCompare> {
    const info = await this.get(runId)
    if (!info) throw new Error('Für diesen Auftrag gibt es keine Kopie.')
    const c = await sandboxFileCompare(info, path)
    return { runId, path, kind: c.kind, before: c.before, after: c.after, exists: c.exists, conflict: false, restorable: false, truncated: c.truncated }
  }

  /**
   * Forge-Start: abgestuerzte Laeufe abschliessen, sehr alte offene Sandkaesten OHNE Aenderungen verwerfen, Ordner erledigter/unbekannter
   * Sandkaesten entfernen und je Repo `git worktree prune`. Gibt die entfernten Ordnernamen zurueck.
   */
  async startup(now = Date.now()): Promise<string[]> {
    const keep = new Set<string>()
    const roots = new Set<string>()
    const maxAge = SANDBOX_MAX_AGE_DAYS * 24 * 3600 * 1000
    for (const info of this.all()) {
      roots.add(info.root)
      if (info.state === 'running' && !this.isActive(info.runId)) {
        await this.finish(info.runId)
      }
      const cur = this.load(info.runId) ?? info
      // Welle 86: Nichts verschwindet ungefragt - eine alte Kopie raeumt Forge nur weg, wenn sie leer ist (Endstand bekannt und
      // keine Datei geaendert, oder der Ordner fehlt schon). Kopien mit Aenderungen bleiben in jedem Alter stehen.
      const leer = !existsSync(cur.dir) || (!!cur.after && cur.files.length === 0)
      if ((cur.state === 'open' || cur.state === 'running') && now - cur.createdAt > maxAge && leer) {
        this.save(await discardSandbox(cur).catch(() => ({ ...cur, state: 'discarded' as const })))
        continue
      }
      if (cur.state === 'open' || cur.state === 'running') keep.add(cur.runId)
    }
    return pruneSandboxes(this.worktreeDir(), keep, roots)
  }
}

// ---- Verdrahtung im Main-Prozess ----

export let sandboxes: SandboxStore | null = null

/** Von runs.ts vor dem Lauf: Sandkasten anlegen, wenn gewuenscht. null = nicht gewuenscht/kein Store. */
export async function beginSandboxRun(runId: string, cwd: string, want: boolean): Promise<{ cwd: string; note: string } | { notice: string } | null> {
  if (!want || !sandboxes) return null
  const r = await sandboxes.begin(runId, cwd)
  return 'cwd' in r ? { cwd: r.cwd, note: sandboxRunNote(cwd, r.cwd) } : r
}

/** Von main/ipc.ts aufgerufen: RUN_SANDBOX_APPLY / RUN_SANDBOX_DISCARD / RUN_SANDBOX_FILE; raeumt beim Start auf. */
export function registerSandboxIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./runs'), import('./backups')]).then(([{ ipcMain }, settings, runs, backups]) => {
    sandboxes = new SandboxStore(
      () => join(settings.dataDir(), 'sandbox'),
      () => join(settings.dataDir(), 'worktrees'),
      (runId) => runs.listRuns().some((r) => r.runId === runId && (r.status === 'running' || r.status === 'queued'))
    )
    void sandboxes.startup().catch(() => undefined)
    const asRunId = (v: unknown): string => {
      if (typeof v !== 'string' || !RUN_ID_RE.test(v)) throw new Error('Ungültige Lauf-ID')
      return v
    }
    const changes = (id: string): Promise<unknown> => backups.getRunChangesFull(id)
    ipcMain.handle(IPC.RUN_SANDBOX_APPLY, async (_e, runId: unknown) => {
      const id = asRunId(runId)
      if (!sandboxes) throw new Error('Das geht noch nicht, Forge startet gerade. Bitte gleich noch einmal.')
      await sandboxes.apply(id)
      return changes(id)
    })
    ipcMain.handle(IPC.RUN_SANDBOX_DISCARD, async (_e, runId: unknown) => {
      const id = asRunId(runId)
      if (!sandboxes) throw new Error('Das geht noch nicht, Forge startet gerade. Bitte gleich noch einmal.')
      await sandboxes.discard(id)
      return changes(id)
    })
    ipcMain.handle(IPC.RUN_SANDBOX_FILE, async (_e, o: unknown) => {
      const { runId, path } = (o ?? {}) as { runId?: unknown; path?: unknown }
      if (typeof path !== 'string' || !path || path.length > 4096) throw new Error('Ungültiger Dateipfad')
      if (!sandboxes) throw new Error('Das geht noch nicht, Forge startet gerade. Bitte gleich noch einmal.')
      return sandboxes.fileCompare(asRunId(runId), path)
    })
  })
}
