// Welle 12d: git-Checkpoints im Main-Prozess (Kern: core/git/checkpoint.ts).
//
// runs.ts ruft vor dem Lauf begin() (Schnappschuss; seit Welle 91 wartet erst der erste aendernde Schritt darauf) und beim Laufende finish() (zweiter Schnappschuss +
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
import type { GitRunInfo, KeinStandGrund } from '../core/types'
import { beginCheckpoint, beginOhneRepo, commitCheckpoint, finishCheckpoint, git, markConflicts, pflegeAblage, undoCheckpoint } from '../core/git/checkpoint'
import { ablagenAufraeumen } from '../core/git/ablage'
import { normPathForCompare } from '../core/platform'

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
/** So viele Lauf-Dateien bleiben unter <Daten>/git-checkpoints. */
export const GIT_CHECKPOINT_KEEP_FILES = 50
const GRUENDE = new Set<string>(['git-fehlt', 'ort', 'zu-viele', 'zu-gross', 'zu-langsam', 'fehler'] satisfies KeinStandGrund[])

export class GitCheckpointStore {
  private cache = new Map<string, GitRunInfo>()
  private pending = new Map<string, Promise<void>>()
  /** Welle 91: Der Stand vor dem Auftrag entsteht neben der Modellanfrage - je Ordner läuft immer nur ein Schritt (Stand davor,
   *  Stand danach), in der Reihenfolge der Aufrufe. ordnerVon: zu welchem Ordner ein Auftrag gehört, solange sein Stand offen ist. */
  private reihe = new Map<string, Promise<unknown>>()
  private ordnerVon = new Map<string, string>()

  private nacheinander<T>(ordner: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.reihe.get(ordner) ?? Promise.resolve()).then(fn, fn)
    const ende: Promise<unknown> = p.catch(() => undefined).finally(() => { if (this.reihe.get(ordner) === ende) this.reihe.delete(ordner) })
    this.reihe.set(ordner, ende)
    return p
  }

  constructor(
    private readonly dir: () => string,
    private readonly isActive: (runId: string) => boolean = () => false,
    private readonly keep = GIT_CHECKPOINT_KEEP_FILES,
    /** Welle 91: Forge-Datenordner - dort liegen die Stände für Ordner ohne eigenes Repository. Fehlt er, gibt es sie nicht (wie bisher). */
    private readonly daten?: () => string
  ) {}

  /** Welle 91: Für diesen Auftrag gibt es keinen Stand - der Grund (für das Fenster „Änderungen“). undefined = es gibt einen oder es wurde keiner versucht. */
  ohne(runId: string): KeinStandGrund | undefined {
    if (!RUN_ID_RE.test(runId)) return undefined
    try {
      const k = (JSON.parse(readFileSync(this.file(runId), 'utf8')) as { kein?: unknown }).kein
      return typeof k === 'string' && GRUENDE.has(k) ? (k as KeinStandGrund) : undefined
    } catch {
      return undefined
    }
  }

  /** Welle 91: Der Grund aus ohne() stammt von einem früheren Auftrag in diesem Ordner - ab wann (ms) Forge neu prüft. */
  neuAb(runId: string): number | undefined {
    if (!RUN_ID_RE.test(runId)) return undefined
    try {
      const n = (JSON.parse(readFileSync(this.file(runId), 'utf8')) as { neuAb?: unknown }).neuAb
      return typeof n === 'number' ? n : undefined
    } catch {
      return undefined
    }
  }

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

  /**
   * Vor dem Lauf. Nie fatal. Welle 91: runs.ts wartet nicht mehr darauf, bevor die Modellanfrage hinausgeht - der Agent wartet vor dem
   * ersten Schritt, der etwas ändern kann (RunOptions.vorAenderung). finish() für denselben Auftrag reiht sich dahinter ein.
   */
  begin(runId: string, cwd: string): Promise<boolean> {
    const ordner = normPathForCompare(cwd)
    this.ordnerVon.set(runId, ordner)
    return this.nacheinander(ordner, () => this.beginJetzt(runId, cwd))
  }

  private async beginJetzt(runId: string, cwd: string): Promise<boolean> {
    try {
      let info = await beginCheckpoint(cwd, runId)
      if (!info && this.daten) {
        // Welle 91: kein eigenes Repository - Stand in der Ablage im Datenordner, oder der Grund, warum es keinen gibt
        const r = await beginOhneRepo(cwd, runId, this.daten())
        if (r && 'kein' in r) {
          try {
            mkdirSync(this.dir(), { recursive: true })
            writeFileAtomicSync(this.file(runId), JSON.stringify(r))
          } catch { /* nur die Zeile im Fenster „Änderungen“ fehlt */ }
          this.cleanup(runId)
          return false
        }
        info = r
      }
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
    if (this.pending.has(runId)) return
    // Welle 91: Ist der Stand vor dem Auftrag noch unterwegs (sehr kurzer Auftrag, Stopp, Fehler), kommt der Abschluss dahinter
    const ordner = this.ordnerVon.get(runId)
    if (!ordner) {
      const da = this.load(runId)
      if (!da || da.after) return
    }
    const abschluss = async (): Promise<void> => {
      const info = this.load(runId)
      if (!info || info.after) return
      const next = await finishCheckpoint(info, { runId, ...o })
      if (next !== info) this.save(runId, next) // ohne neuen Stand nichts schreiben (Datum der Datei bleibt)
      void pflegeAblage(next) // Welle 91: selten, nach dem Auftrag, wartet niemand darauf
    }
    const p = (ordner ? this.nacheinander(ordner, abschluss) : abschluss())
      .catch(() => undefined)
      .finally(() => { this.pending.delete(runId); this.ordnerVon.delete(runId) })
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
    if (this.daten) void ablagenAufraeumen(this.daten()).catch(() => undefined) // Welle 91: alte Ablagen entfernen (wartet niemand darauf)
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
    if (info.ablage) return true // Welle 91: Ordner ohne eigenes Repository - es gibt weder Commit noch Zweig zu vergleichen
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
      (runId) => runs.listRuns().some((r) => r.runId === runId && (r.status === 'running' || r.status === 'queued')),
      undefined,
      () => settings.dataDir()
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
