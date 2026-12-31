// Welle 12d: git-Checkpoints im Main-Prozess (Kern: core/git/checkpoint.ts).
//
// runs.ts ruft vor dem Lauf begin() (Schnappschuss, wartet darauf) und beim Laufende finish() (zweiter Schnappschuss +
// Commit-Vorschlag, laeuft im Hintergrund; get() wartet darauf). Der Stand je Lauf liegt als JSON unter
// <Daten>/git-checkpoints/<runId>.json (die letzten 50), damit das Aenderungen-Panel ihn auch nach einem Neustart zeigt.
// IPC: RUN_GIT_COMMIT (Vorschlag annehmen), RUN_GIT_UNDO (ueber git zuruecksetzen); RUN_CHANGES (backups.ts) haengt get() an.
//
// GitCheckpointStore ist ohne Electron testbar (test/git-checkpoints.test.ts); 'electron' und die Einstellungen werden erst
// in registerGitCheckpointIpc dynamisch geladen (wie backups.ts).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { IPC } from '../core/ipc-channels'
import type { GitRunInfo } from '../core/types'
import { beginCheckpoint, commitCheckpoint, finishCheckpoint, git, markConflicts, undoCheckpoint } from '../core/git/checkpoint'

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
/** So viele Lauf-Dateien bleiben unter <Daten>/git-checkpoints. */
export const GIT_CHECKPOINT_KEEP_FILES = 50

export class GitCheckpointStore {
  private cache = new Map<string, GitRunInfo>()
  private pending = new Map<string, Promise<void>>()

  constructor(
    private readonly dir: () => string,
    private readonly isActive: (runId: string) => boolean = () => false,
    private readonly keep = GIT_CHECKPOINT_KEEP_FILES
  ) {}

  private file(runId: string): string {
    return join(this.dir(), `${runId}.json`)
  }

  private load(runId: string): GitRunInfo | undefined {
    if (!RUN_ID_RE.test(runId)) return undefined
    const hit = this.cache.get(runId)
    if (hit) return hit
    try {
      const p = this.file(runId)
      if (!existsSync(p)) return undefined
      const info = JSON.parse(readFileSync(p, 'utf8')) as GitRunInfo
      if (!info || typeof info.root !== 'string' || typeof info.before !== 'string' || !Array.isArray(info.files)) return undefined
      this.cache.set(runId, info)
      return info
    } catch {
      return undefined
    }
  }

  private save(runId: string, info: GitRunInfo): void {
    this.cache.set(runId, info)
    try {
      mkdirSync(this.dir(), { recursive: true })
      writeFileAtomicSync(this.file(runId), JSON.stringify(info, null, 2))
    } catch {
      /* nur Anzeige nach Neustart betroffen */
    }
  }

  private cleanup(keepId: string): void {
    try {
      const dir = this.dir()
      const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs }))
      files.sort((a, b) => b.at - a.at)
      for (const x of files.slice(this.keep)) if (x.f !== `${keepId}.json`) rmSync(join(dir, x.f), { force: true })
    } catch {
      /* naechstes Mal */
    }
  }

  /** Vor dem Lauf (wird abgewartet, damit der Schnappschuss vor der ersten Aenderung liegt). Nie fatal. */
  async begin(runId: string, cwd: string): Promise<boolean> {
    try {
      const info = await beginCheckpoint(cwd, runId)
      if (!info) return false
      this.save(runId, info)
      this.cleanup(runId)
      return true
    } catch {
      return false
    }
  }

  /** Beim Laufende (idempotent; laeuft im Hintergrund, get() wartet darauf). */
  finish(runId: string, o: { green: boolean; task: string }): void {
    const info = this.load(runId)
    if (!info || info.after || this.pending.has(runId)) return
    const p = finishCheckpoint(info, { runId, ...o })
      .then((next) => { if (next !== info) this.save(runId, next) }) // ohne neuen Stand nichts schreiben (Datum der Datei bleibt)
      .catch(() => undefined)
      .finally(() => this.pending.delete(runId))
    this.pending.set(runId, p)
  }

  /**
   * Welle 86, Forge-Start: Nach einem Absturz fehlt dem Checkpoint der Stand danach - "Zuruecksetzen" war dann gesperrt. Hier wird
   * er nachgeholt (Stand JETZT, wie bei den Kopien in sandbox.ts; ohne Commit-Vorschlag, denn niemand weiss, ob der Auftrag gruen
   * war). Laufende, zurueckgesetzte und committete Auftraege bleiben unberuehrt. Gibt die abgeschlossenen Lauf-IDs zurueck.
   * Der Stand JETZT gilt nur als Stand danach, wenn seither nichts Fremdes dazukam, das Forge erkennen kann: kein spaeterer Auftrag
   * im selben Ordner, kein neuer Commit, kein anderer Zweig. Sonst bleibt der Rueckweg gesperrt wie bisher - "Zuruecksetzen" naehme
   * sonst die Arbeit spaeterer Auftraege oder eines anderen Zweigs mit zurueck.
   */
  async startup(): Promise<string[]> {
    let alle: { id: string; at: number }[] = []
    try {
      const dir = this.dir()
      alle = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ id: f.slice(0, -5), at: statSync(join(dir, f)).mtimeMs }))
    } catch { return [] }
    alle.sort((a, b) => a.id.localeCompare(b.id))
    const done: string[] = []
    for (const { id, at } of alle) {
      const info = this.load(id)
      if (!info || info.after || info.undone || info.committed || this.isActive(id)) continue
      if (alle.some((x) => x.id !== id && x.at > at && this.load(x.id)?.root === info.root)) continue // spaeterer Auftrag im selben Ordner
      if (!(await this.standWieVorDemLauf(info))) continue
      this.finish(id, { green: false, task: '' })
      await this.pending.get(id)
      if (this.load(id)?.after) done.push(id)
    }
    return done
  }

  /** HEAD und Zweig sind noch die von vor dem Lauf (seither kein Commit, kein Zweigwechsel). */
  private async standWieVorDemLauf(info: GitRunInfo): Promise<boolean> {
    try {
      const h = await git(info.root, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])
      const b = await git(info.root, ['symbolic-ref', '-q', '--short', 'HEAD'])
      const head = h.code === 0 ? h.stdout.trim() : null
      const branch = b.code === 0 && b.stdout.trim() ? b.stdout.trim() : null
      return head === (info.head ?? null) && branch === (info.branch ?? null)
    } catch {
      return false
    }
  }

  /** Stand fuer die Anzeige (mit Konflikt-Markierung). undefined = kein Checkpoint fuer diesen Lauf. */
  async get(runId: string): Promise<GitRunInfo | undefined> {
    await this.pending.get(runId)
    const info = this.load(runId)
    if (!info || !info.after || info.undone || info.committed) return info
    try {
      return { ...info, files: await markConflicts(info) }
    } catch {
      return info
    }
  }

  private ready(runId: string): GitRunInfo {
    const info = this.load(runId)
    if (!info) throw new Error('Für diesen Auftrag hat Forge keinen Stand in git gemerkt.')
    if (this.isActive(runId)) throw new Error('Der Auftrag arbeitet noch – erst nach dem Ende möglich.')
    return info
  }

  /** Commit-Vorschlag (ggf. vom Benutzer bearbeitet) annehmen. Nur lokal, nie push. Wirft deutsch. */
  async commit(runId: string, message: string): Promise<GitRunInfo> {
    await this.pending.get(runId)
    const next = await commitCheckpoint(this.ready(runId), message)
    this.save(runId, next)
    return next
  }

  /** Ueber git auf den Stand vor dem Lauf zuruecksetzen. Wirft deutsch. */
  async undo(runId: string): Promise<GitRunInfo> {
    await this.pending.get(runId)
    const next = await undoCheckpoint(this.ready(runId))
    this.save(runId, next)
    return next
  }
}

// ---- Verdrahtung im Main-Prozess ----

export let gitCheckpoints: GitCheckpointStore | null = null

/** Von main/ipc.ts aufgerufen: RUN_GIT_COMMIT / RUN_GIT_UNDO (Antwort: RunChanges wie RUN_CHANGES). */
export function registerGitCheckpointIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./runs'), import('./backups')]).then(([{ ipcMain }, settings, runs, backups]) => {
    gitCheckpoints = new GitCheckpointStore(
      () => join(settings.dataDir(), 'git-checkpoints'),
      (runId) => runs.listRuns().some((r) => r.runId === runId && (r.status === 'running' || r.status === 'queued'))
    )
    void gitCheckpoints.startup().catch(() => undefined) // Welle 86: nach einem Absturz offene Checkpoints abschliessen
    const asRunId = (v: unknown): string => {
      if (typeof v !== 'string' || !RUN_ID_RE.test(v)) throw new Error('Ungültige Lauf-ID')
      return v
    }
    ipcMain.handle(IPC.RUN_GIT_COMMIT, async (_e, o: unknown) => {
      const { runId, message } = (o ?? {}) as { runId?: unknown; message?: unknown }
      const id = asRunId(runId)
      if (!gitCheckpoints) throw new Error('Das geht noch nicht, Forge startet gerade. Bitte gleich noch einmal.')
      await gitCheckpoints.commit(id, typeof message === 'string' ? message : '')
      return { ...backups.getRunChanges(id), git: await gitCheckpoints.get(id) }
    })
    ipcMain.handle(IPC.RUN_GIT_UNDO, async (_e, runId: unknown) => {
      const id = asRunId(runId)
      if (!gitCheckpoints) throw new Error('Das geht noch nicht, Forge startet gerade. Bitte gleich noch einmal.')
      await gitCheckpoints.undo(id)
      return { ...backups.getRunChanges(id), git: await gitCheckpoints.get(id) }
    })
  })
}
