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
import { beginCheckpoint, commitCheckpoint, finishCheckpoint, markConflicts, undoCheckpoint } from '../core/git/checkpoint'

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
      .then((next) => this.save(runId, next))
      .catch(() => undefined)
      .finally(() => this.pending.delete(runId))
    this.pending.set(runId, p)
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
