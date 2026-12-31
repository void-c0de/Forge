// Welle 46c: Sandkasten-Lauf im Main-Prozess (Kern: core/git/sandbox.ts).
//
// runs.ts fragt vor dem Lauf beginSandboxRun() (Einstellung agent.sandbox bzw. Schalter je Auftrag); bei Erfolg arbeiten alle
// Werkzeuge im Worktree <Daten>/worktrees/<runId>. Beim Laufende finish() (Endstand + Gesamt-Diff, im Hintergrund; get() wartet).
// Der Stand je Lauf liegt als JSON unter <Daten>/sandbox/<runId>.json (die letzten 50), damit das Aenderungen-Panel ihn auch nach
// einem Neustart zeigt. IPC: RUN_SANDBOX_APPLY (Uebernehmen), RUN_SANDBOX_DISCARD (Verwerfen), RUN_SANDBOX_FILE (Diff einer Datei);
// RUN_CHANGES (backups.ts) haengt get() an. Beim Start: verwaiste Worktrees entfernen + git worktree prune.
//
// Welle 89: Eine Kopie gehoert zu einem Chat. Hat der Chat eine offene Kopie, arbeitet der naechste Auftrag dort weiter (fortsetzen());
// fuer ihn liegt nur ein Verweis <runId>.json = { kopie: <erster Auftrag> } da, alle Auftraege zeigen denselben Stand und EINEN
// Gesamtunterschied. Uebernehmen/Verwerfen sind gesperrt, solange irgendein Auftrag der Kopie laeuft.
//
// SandboxStore ist ohne Electron testbar (test/sandbox.test.ts); 'electron' und die Einstellungen werden erst in
// registerSandboxIpc dynamisch geladen (wie git-checkpoints.ts).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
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

/** Hinweis im Chat (für den Benutzer): wo gearbeitet wird. */
export function kopieHinweis(projectCwd: string, sandboxCwd: string, weiter: boolean): string {
  return `${weiter ? 'Forge arbeitet in der Kopie dieses Chats weiter' : 'Forge arbeitet in einer Kopie'}: ${sandboxCwd}. Dein Ordner ${projectCwd} bleibt unverändert, bis du die Änderungen übernimmst.`
}

const gleicherOrdner = (a: string, b: string): boolean => {
  const x = resolve(a), y = resolve(b)
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

export class SandboxStore {
  private cache = new Map<string, SandboxInfo>()
  /** Laufende Arbeit je Kopie (Endstand bilden, Übernehmen, Verwerfen) - Schlüssel ist die runId der Kopie. */
  private pending = new Map<string, Promise<void>>()
  /** Welle 89: Folgeauftrag -> runId der Kopie, in der er arbeitet. */
  private verweise = new Map<string, string>()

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
    const ziel = this.verweise.get(runId)
    if (ziel) return this.load(ziel)
    try {
      const p = this.file(runId)
      if (!existsSync(p)) return undefined
      const info = JSON.parse(readFileSync(p, 'utf8')) as SandboxInfo & { kopie?: unknown }
      if (info && typeof info.kopie === 'string') {
        // Verweis eines Folgeauftrags auf die Kopie des Chats (nie auf sich selbst, nie auf einen weiteren Verweis)
        if (info.kopie === runId || !RUN_ID_RE.test(info.kopie)) return undefined
        const k = this.cache.get(info.kopie) ?? this.loadFile(info.kopie)
        if (k) this.verweise.set(runId, info.kopie)
        return k
      }
      return this.loadFile(runId)
    } catch {
      return undefined
    }
  }

  private loadFile(runId: string): SandboxInfo | undefined {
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

  /** Alle Kopien, jede einmal (Verweise von Folgeaufträgen zeigen auf dieselbe). */
  private all(): SandboxInfo[] {
    let names: string[] = []
    try { names = readdirSync(this.infoDir()).filter((f) => f.endsWith('.json')) } catch { return [] }
    const out = new Map<string, SandboxInfo>()
    for (const f of names) {
      const info = this.load(f.slice(0, -5))
      if (info) out.set(info.runId, info)
    }
    return [...out.values()]
  }

  /** Läuft irgendein Auftrag, der in dieser Kopie arbeitet? */
  private aktiv(info: SandboxInfo): boolean {
    return [info.runId, ...(info.laeufe ?? [])].some((id) => this.isActive(id))
  }

  /** Läuft an der Kopie dieses Auftrags gerade etwas (Endstand, Übernehmen, Verwerfen)? */
  private arbeit(runId: string): Promise<void> | undefined {
    return this.pending.get(this.load(runId)?.runId ?? runId)
  }

  /**
   * Warten, bis an der Kopie nichts mehr läuft. Nur für die Anzeige: wer danach etwas entscheidet (fortsetzen, erledigen), wartet selbst
   * in einer Schleife - nach dem letzten Blick darf kein await mehr kommen, sonst rutscht ein anderer dazwischen.
   */
  private async frei(runId: string): Promise<void> {
    for (let p = this.arbeit(runId); p; p = this.arbeit(runId)) await p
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
        this.verweise.delete(x.f.slice(0, -5))
      }
    } catch {
      /* naechstes Mal */
    }
  }

  /** Vor dem Lauf. null = kein Sandkasten gewuenscht; notice = gewuenscht, aber nicht moeglich (Lauf arbeitet normal). */
  async begin(runId: string, cwd: string, sessionId?: string): Promise<{ cwd: string } | { notice: string }> {
    const r = await createSandbox(cwd, runId, this.worktreeDir())
    if (!r.ok) return { notice: r.message }
    this.save({ ...r.info, ...(sessionId ? { sessionId, cwd: resolve(cwd) } : {}) })
    this.cleanupFiles(runId)
    return { cwd: r.cwd }
  }

  /**
   * Welle 89: Hat dieser Chat für diesen Projektordner eine offene Kopie, arbeitet der Auftrag runId dort weiter. null = keine.
   * Die Kopie gilt wieder als laufend; der alte Endstand wird vergessen, damit nie ein veralteter Stand übernommen wird.
   */
  async fortsetzen(runId: string, sessionId: string, cwd: string): Promise<{ cwd: string } | null> {
    if (!RUN_ID_RE.test(runId) || !sessionId) return null
    const passt = (i: SandboxInfo): boolean => i.sessionId === sessionId && !!i.cwd && gleicherOrdner(i.cwd, cwd) && (i.state === 'open' || i.state === 'running')
    const kandidaten = this.all().filter(passt).sort((a, b) => b.createdAt - a.createdAt)
    for (const k of kandidaten) {
      for (let p = this.arbeit(k.runId); p; p = this.arbeit(k.runId)) await p
      let info = this.load(k.runId)
      if (info?.state === 'running' && !this.aktiv(info)) {
        // nach einem Absturz hängen geblieben: erst abschließen
        await this.finish(k.runId)
        for (let p = this.arbeit(k.runId); p; p = this.arbeit(k.runId)) await p
        info = this.load(k.runId)
      }
      // ab hier ohne Warten bis zum Speichern - Übernehmen/Verwerfen prüfen im selben Zug, ob ein Auftrag läuft
      if (!info || !passt(info) || info.state !== 'open' || !existsSync(info.dir)) continue
      const { after: _alt, ...rest } = info
      const laeufe = [...(info.laeufe ?? []).filter((id) => id !== runId), ...(runId === info.runId ? [] : [runId])]
      this.save({ ...rest, state: 'running', laeufe })
      if (runId !== info.runId) {
        this.verweise.set(runId, info.runId)
        try { writeFileAtomicSync(this.file(runId), JSON.stringify({ kopie: info.runId })) } catch { /* nur der Verweis nach einem Neustart fehlt; laeufe nennt den Auftrag */ }
      }
      return { cwd: info.sub ? join(info.dir, ...info.sub.split('/')) : info.dir }
    }
    return null
  }

  /** Beim Laufende (idempotent; im Hintergrund, get() wartet darauf). */
  finish(runId: string): Promise<void> {
    const info = this.load(runId)
    if (!info || info.state !== 'running') return Promise.resolve()
    const id = info.runId
    const busy = this.pending.get(id)
    if (busy) return busy
    const p = finishSandbox(info)
      .then((next) => this.save(next))
      .catch(() => undefined)
      .finally(() => { if (this.pending.get(id) === p) this.pending.delete(id) })
    this.pending.set(id, p)
    return p
  }

  /** Stand fuer die Anzeige. undefined = kein Sandkasten fuer diesen Lauf. Ein nach Absturz haengender Lauf wird hier abgeschlossen. */
  async get(runId: string): Promise<SandboxInfo | undefined> {
    await this.frei(runId)
    const info = this.load(runId)
    if (info?.state === 'running' && !this.aktiv(info)) {
      await this.finish(runId)
      await this.frei(runId)
      return this.load(runId)
    }
    return info
  }

  /**
   * Übernehmen/Verwerfen: erst wenn kein Auftrag der Kopie mehr läuft, und nie zwei zugleich. Zwischen Prüfung und Sperre wird nicht
   * gewartet - ein Folgeauftrag kann sich nicht dazwischen in die Kopie setzen (fortsetzen() wartet auf dieselbe Sperre).
   */
  private async erledigen(runId: string, tun: (info: SandboxInfo) => Promise<SandboxInfo>): Promise<SandboxInfo> {
    for (let p = this.arbeit(runId); p; p = this.arbeit(runId)) await p
    const info = this.load(runId)
    if (!info) throw new Error('Für diesen Auftrag gibt es keine Kopie.')
    if (this.isActive(runId)) throw new Error('Der Auftrag läuft noch. Das geht erst danach.')
    if (this.aktiv(info)) throw new Error('In dieser Kopie arbeitet gerade ein Folgeauftrag. Das geht erst danach.')
    const id = info.runId
    const arbeit = tun(info).then((next) => { this.save(next); return next })
    const sperre: Promise<void> = arbeit.then(() => undefined, () => undefined).finally(() => { if (this.pending.get(id) === sperre) this.pending.delete(id) })
    this.pending.set(id, sperre)
    return arbeit
  }

  /** Uebernehmen (Gesamt-Diff in den Projektordner). Wirft deutsch. */
  apply(runId: string): Promise<SandboxInfo> {
    return this.erledigen(runId, applySandbox)
  }

  /** Verwerfen (Worktree entfernen). Wirft deutsch. */
  discard(runId: string): Promise<SandboxInfo> {
    return this.erledigen(runId, discardSandbox)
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
      if (info.state === 'running' && !this.aktiv(info)) {
        await this.finish(info.runId)
      }
      const cur = this.load(info.runId) ?? info
      // Welle 86: Nichts verschwindet ungefragt - eine alte Kopie raeumt Forge nur weg, wenn sie leer ist (Endstand bekannt und
      // keine Datei geaendert, oder der Ordner fehlt schon). Kopien mit Aenderungen bleiben in jedem Alter stehen.
      const istLeer = (i: SandboxInfo): boolean => !existsSync(i.dir) || (!!i.after && i.files.length === 0)
      if ((cur.state === 'open' || cur.state === 'running') && now - cur.createdAt > maxAge && istLeer(cur)) {
        // Welle 89: über dieselbe Sperre wie Verwerfen. Sonst setzt sich ein Folgeauftrag, der im selben Augenblick startet, in einen
        // Ordner, der gerade verschwindet. Hat er sich schon hineingesetzt (läuft, oder die Kopie ist nicht mehr leer), bleibt sie stehen.
        const weg = await this.erledigen(cur.runId, (i) => (istLeer(i) ? discardSandbox(i).catch(() => ({ ...i, state: 'discarded' as const })) : Promise.resolve(i))).catch(() => null)
        if (weg?.state === 'discarded') continue
      }
      const jetzt = this.load(cur.runId) ?? cur
      if (jetzt.state === 'open' || jetzt.state === 'running') keep.add(jetzt.runId)
    }
    return pruneSandboxes(this.worktreeDir(), keep, roots)
  }
}

// ---- Verdrahtung im Main-Prozess ----

export let sandboxes: SandboxStore | null = null

/**
 * Von runs.ts vor dem Lauf. Welle 89: Hat der Chat eine offene Kopie, geht es dort weiter (weiter: true) - gleich, was Schalter,
 * Einstellung oder Modus sagen. Sonst: Sandkasten anlegen, wenn gewuenscht. null = nicht gewuenscht/kein Store.
 */
export async function beginSandboxRun(runId: string, cwd: string, want: boolean, sessionId?: string): Promise<{ cwd: string; note: string; hinweis: string; weiter: boolean } | { notice: string } | null> {
  if (!sandboxes) return null
  const alt = sessionId ? await sandboxes.fortsetzen(runId, sessionId, cwd).catch(() => null) : null
  if (alt) return { cwd: alt.cwd, note: sandboxRunNote(cwd, alt.cwd), hinweis: kopieHinweis(cwd, alt.cwd, true), weiter: true }
  if (!want) return null
  const r = await sandboxes.begin(runId, cwd, sessionId)
  return 'cwd' in r ? { cwd: r.cwd, note: sandboxRunNote(cwd, r.cwd), hinweis: kopieHinweis(cwd, r.cwd, false), weiter: false } : r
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
