// Welle 7 (Agent CORE-B): Sicherungen je Lauf unter <dataDir>/backups/<runId>/ und IPC RUN_CHANGES / RUN_UNDO.
//
// Ablauf: Der Agent ruft vor dem ersten Schreibversuch (write_file/edit_file) je Datei backupApi.before(runId, absPath).
// Existiert die Datei, wird sie nach <runId>/<n>.bak kopiert (Art "modified"); fehlt sie, wird nur notiert, dass sie neu
// angelegt wird (Art "created"). "Rueckgaengig" kopiert die Sicherungen zurueck und loescht neu angelegte Dateien.
// Beim Laufende merkt sich finish() den Nachher-Stand (Pruefsumme) jeder Datei. Weicht eine Datei spaeter davon ab
// (anderer Lauf oder Handarbeit), gilt sie als Konflikt: sie wird gelistet, aber von "Rueckgaengig" nicht angefasst.
// Es bleiben nur die Sicherungen der letzten 20 Laeufe.
//
// BackupStore ist ohne Electron testbar (test/backups.test.ts). 'electron', Einstellungen, Laeufe und Sitzungen werden erst
// in registerBackupIpc dynamisch geladen (wie in attachments.ts), damit dieses Modul im vitest-Lauf importierbar bleibt.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { IPC } from '../core/ipc-channels'
import type { DiffStat, FileBackupApi, RunChange, RunChanges, RunFileCompare, RunFileDiff } from '../core/types'
import { RUN_FILE_COMPARE_MAX_CHARS } from '../core/types'
import { gitCheckpoints } from './git-checkpoints'
import { sandboxes } from './sandbox'
import { applyHunks, computeHunks } from '../core/diff/hunks'
import { countLineChanges } from '../core/diff/stats'
import { zeigePfad, type OrdnerSatz } from '../core/ordner'
import { pfadInfo } from '../core/tools/paths'

/** So viele Laeufe behalten ihre Sicherungen; aeltere werden beim Anlegen einer neuen Sicherung geloescht. */
export const BACKUP_KEEP_RUNS = 20
/** Groessere Dateien werden nicht kopiert (Eintrag mit backedUp=false, nicht rueckgaengig machbar). */
export const BACKUP_MAX_FILE_BYTES = 50 * 1024 * 1024
/** Welle 14 Teil 2: groessere Dateien zeigen im Aenderungspanel keine einzelnen Aenderungsbloecke. */
export const HUNK_VIEW_MAX_BYTES = 2 * 1024 * 1024

export interface BackupEntry {
  path: string // relativ zu cwd, mit '/' (Welle 74: in einem weiteren Projektordner "name/pfad", dann steht abs dabei)
  /** Welle 74: absoluter Pfad, wenn die Datei in einem weiteren Ordner des Projekts liegt. */
  abs?: string
  kind: 'created' | 'modified'
  backup: string | null // Dateiname der Kopie im Laufordner (z. B. "3.bak"); null = neu angelegt oder zu gross
  size: number // Groesse beim Sichern (0 bei neu)
  mtimeMs: number // Aenderungszeit beim Sichern (0 bei neu)
  /** Nachher-Stand beim Laufende (finish): Pruefsumme des Inhalts; null = Datei fehlte da; fehlt = Laufende nicht erfasst. */
  after?: { size: number; hash: string } | null
}

export interface BackupIndex {
  runId: string
  sessionId: string
  cwd: string
  createdAt: number
  undone: boolean
  finishedAt?: number // Laufende erfasst (Nachher-Stand in entries[].after)
  entries: BackupEntry[]
  undoneChanges?: RunChange[] // was beim Rueckgaengig-Machen zurueckgesetzt wurde (Anzeige danach)
}

/** Zu einem Lauf gehoerende Sitzung/Projektordner; active = Lauf arbeitet noch (dann kein Rueckgaengig). */
export interface BackupRunInfo {
  sessionId: string
  cwd: string
  active?: boolean
}

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
const BACKUP_NAME_RE = /^\d+\.bak$/
const NUR_LESEN = 'In diesem Ordner darf Forge nichts ändern (nur lesen)'

/** Liegt abs innerhalb von root (oder ist root selbst nicht - Ordner werden nie gesichert)? */
function insideRoot(root: string, abs: string): boolean {
  const rel = relative(resolve(root), resolve(abs))
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

/**
 * Haertung fuer das Schreiben/Loeschen: Der Ordner der Datei muss auch nach Aufloesen von Symlinks/Junctions im Projekt liegen
 * (ein Link im Projekt, der nach aussen zeigt, wuerde sonst dorthin schreiben). Der Ordner muss existieren.
 */
function realInside(root: string, abs: string): boolean {
  try {
    const realRoot = realpathSync(root)
    const realDir = realpathSync(dirname(abs))
    const rel = relative(realRoot, realDir)
    return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
  } catch {
    return false
  }
}

function hashFile(abs: string): string {
  return createHash('sha1').update(readFileSync(abs)).digest('hex')
}

function writeJsonAtomic(path: string, data: unknown): void {
  writeFileAtomicSync(path, JSON.stringify(data, null, 2)) // auch auf NTFS unter Linux (Rueckfall: kopieren)
}

function sameContent(a: string, b: string): boolean {
  const sa = statSync(a)
  const sb = statSync(b)
  if (sa.size !== sb.size) return false
  return readFileSync(a).equals(readFileSync(b))
}

export class BackupStore {
  private cache = new Map<string, BackupIndex>()

  constructor(
    private readonly root: () => string,
    private readonly resolveRun: (runId: string) => BackupRunInfo | null,
    private readonly keepRuns = BACKUP_KEEP_RUNS,
    /** Welle 74: alle Ordner des Chats (fuer Dateien ausserhalb des Arbeitsordners). Fehlt = nur der Arbeitsordner. */
    private readonly foldersOf: (sessionId: string, cwd: string) => OrdnerSatz | null = () => null
  ) {}

  private runDir(runId: string): string {
    return join(this.root(), runId)
  }

  private load(runId: string): BackupIndex | null {
    if (!RUN_ID_RE.test(runId)) return null
    const hit = this.cache.get(runId)
    if (hit) return hit
    const p = join(this.runDir(runId), 'index.json')
    if (!existsSync(p)) return null
    try {
      const idx = JSON.parse(readFileSync(p, 'utf8')) as BackupIndex
      if (!idx || typeof idx.cwd !== 'string' || !Array.isArray(idx.entries)) return null
      this.cache.set(runId, idx)
      return idx
    } catch {
      return null
    }
  }

  private save(idx: BackupIndex): void {
    mkdirSync(this.runDir(idx.runId), { recursive: true })
    writeJsonAtomic(join(this.runDir(idx.runId), 'index.json'), idx)
    this.cache.set(idx.runId, idx)
  }

  private info(runId: string): BackupRunInfo | null {
    try {
      return this.resolveRun(runId)
    } catch {
      return null
    }
  }

  /** Vor der ersten Aenderung einer Datei im Lauf (idempotent je Datei). Dateien ausserhalb des Projekts werden ignoriert. */
  before(runId: string, absPath: string): void {
    if (!RUN_ID_RE.test(runId)) return
    let idx = this.load(runId)
    if (!idx) {
      const info = this.info(runId)
      if (!info || !info.cwd) return
      idx = { runId, sessionId: info.sessionId, cwd: resolve(info.cwd), createdAt: Date.now(), undone: false, entries: [] }
      this.save(idx)
      this.cleanup(runId)
    }
    const abs = resolve(absPath)
    const inMain = insideRoot(idx.cwd, abs)
    const folders = this.foldersOf(idx.sessionId, idx.cwd)
    // Welle 74: gehoert die Datei zu einem weiteren Ordner (auch einem, der im Arbeitsordner liegt)? Dann merken wir den ganzen Pfad.
    const z = folders ? pfadInfo(folders, abs, 'aendern') : null
    const other = !!z?.ok && !z.folder.main
    if (!inMain && !other) return
    const rel = other ? zeigePfad(folders!, abs) : relative(idx.cwd, abs).split(sep).join('/')
    if (idx.entries.some((e) => e.path === rel)) return
    let entry: BackupEntry
    if (!existsSync(abs)) {
      entry = { path: rel, ...(other ? { abs } : {}), kind: 'created', backup: null, size: 0, mtimeMs: 0 }
    } else {
      const st = statSync(abs)
      if (!st.isFile()) return // Ordner o. Ae. - write_file/edit_file scheitern dort ohnehin
      let backup: string | null = null
      if (st.size <= BACKUP_MAX_FILE_BYTES) {
        backup = `${idx.entries.length + 1}.bak`
        copyFileSync(abs, join(this.runDir(runId), backup))
      }
      entry = { path: rel, ...(other ? { abs } : {}), kind: 'modified', backup, size: st.size, mtimeMs: st.mtimeMs }
    }
    idx.entries.push(entry)
    idx.undone = false
    this.save(idx)
  }

  /** Welle 74 (Zeitleiste): Inhalt dieser Datei vor dem Lauf. null = im Lauf neu angelegt, undefined = keine Sicherung. */
  vorher(runId: string, abs: string): Buffer | null | undefined {
    const idx = this.load(runId)
    const e = idx?.entries.find((x) => this.absOf(idx, x) === resolve(abs))
    if (!idx || !e) return undefined
    if (e.kind === 'created') return null
    if (!e.backup || !BACKUP_NAME_RE.test(e.backup)) return undefined
    try { return readFileSync(join(this.runDir(runId), e.backup)) } catch { return undefined }
  }

  /** Absoluter Pfad eines Eintrags, nur wenn er (noch) im Projektordner liegt. */
  private absOf(idx: BackupIndex, e: Pick<BackupEntry, 'path' | 'abs'>): string | null {
    if (e.abs) return this.erlaubt(idx, e.abs, 'lesen') ? e.abs : null // Ordner aus dem Projekt genommen: nicht mehr anfassen
    const abs = resolve(idx.cwd, e.path)
    return insideRoot(idx.cwd, abs) ? abs : null
  }
  private erlaubt(idx: BackupIndex, abs: string, access: 'lesen' | 'aendern'): boolean {
    const f = this.foldersOf(idx.sessionId, idx.cwd)
    return !!f && pfadInfo(f, abs, access).ok
  }
  /** Zurueckschreiben/Loeschen nur im Arbeitsordner und in Ordnern mit „Darf ändern“ (Verknuepfungen zaehlen mit ihrem Ziel). */
  private schreibbar(idx: BackupIndex, e: BackupEntry, abs: string): boolean {
    return e.abs ? this.erlaubt(idx, abs, 'aendern') : realInside(idx.cwd, abs)
  }

  /**
   * Laufende: Nachher-Stand (Pruefsumme) jeder Datei festhalten, damit spaetere Aenderungen (anderer Lauf, Handarbeit)
   * als Konflikt erkannt werden. Idempotent: nur der erste Aufruf je Lauf zaehlt. Ohne Index (Lauf hat nichts geschrieben) passiert nichts.
   */
  finish(runId: string): void {
    const idx = this.load(runId)
    if (!idx || idx.finishedAt) return
    for (const e of idx.entries) {
      const abs = this.absOf(idx, e)
      if (!abs) continue
      try {
        if (!existsSync(abs) || !statSync(abs).isFile()) e.after = null
        else {
          const st = statSync(abs)
          e.after = st.size <= BACKUP_MAX_FILE_BYTES ? { size: st.size, hash: hashFile(abs) } : { size: st.size, hash: '' }
        }
      } catch {
        /* ohne Nachher-Stand kein Konfliktschutz fuer diese Datei */
      }
    }
    idx.finishedAt = Date.now()
    this.save(idx)
  }

  /** Weicht die Datei vom beim Laufende erfassten Stand ab (= danach von jemand anderem geaendert)? */
  private conflictOf(idx: BackupIndex, e: BackupEntry, abs: string): boolean {
    if (!idx.finishedAt || e.after === undefined) return false
    const exists = existsSync(abs) && statSync(abs).isFile()
    if (e.after === null) return exists // nach dem Lauf fehlte sie, jetzt ist sie da -> jemand hat sie angelegt
    if (!exists) return false // Datei inzwischen weg: Zuruecksetzen zerstoert nichts
    const st = statSync(abs)
    if (st.size !== e.after.size) return true
    if (!e.after.hash) return false // zu gross fuer Pruefsumme: nur Groesse vergleichbar
    return hashFile(abs) !== e.after.hash
  }

  /** Ist die Datei gegenueber der Sicherung tatsaechlich geaendert? (Fehlgeschlagene Edits tauchen so nicht auf.) */
  private changeOf(idx: BackupIndex, e: BackupEntry): RunChange | null {
    const abs = this.absOf(idx, e)
    if (!abs) return null
    const withConflict = (c: RunChange | null): RunChange | null => (c && this.conflictOf(idx, e, abs) ? { ...c, conflict: true } : c)
    if (e.kind === 'created') {
      return withConflict(existsSync(abs) && statSync(abs).isFile() ? { path: e.path, kind: 'created', backedUp: true } : null)
    }
    if (!existsSync(abs)) return { path: e.path, kind: 'modified', backedUp: e.backup !== null }
    if (e.backup === null || !BACKUP_NAME_RE.test(e.backup)) {
      const st = statSync(abs)
      return st.size !== e.size || st.mtimeMs !== e.mtimeMs ? { path: e.path, kind: 'modified', backedUp: false } : null
    }
    const bak = join(this.runDir(idx.runId), e.backup)
    if (!existsSync(bak)) return { path: e.path, kind: 'modified', backedUp: false }
    return withConflict(sameContent(abs, bak) ? null : { path: e.path, kind: 'modified', backedUp: true })
  }

  private empty(runId: string): RunChanges {
    const info = RUN_ID_RE.test(runId) ? this.info(runId) : null
    return { runId, sessionId: info?.sessionId ?? '', cwd: info?.cwd ?? '', changes: [], canUndo: false, undone: false }
  }

  /**
   * Aenderungsliste eines Laufs. Nach "Rueckgaengig" die zurueckgesetzten Dateien mit undone=true, canUndo=false.
   * canUndo nur, wenn der Lauf beendet ist und mindestens eine gesicherte Datei ohne Konflikt dabei ist.
   */
  getRunChanges(runId: string): RunChanges {
    const idx = this.load(runId)
    if (!idx) return this.empty(runId)
    const base = { runId, sessionId: idx.sessionId, cwd: idx.cwd }
    if (idx.undone) return { ...base, changes: idx.undoneChanges ?? [], canUndo: false, undone: true }
    const changes: RunChange[] = []
    for (const e of idx.entries) {
      try {
        const c = this.changeOf(idx, e)
        if (c) changes.push({ ...c, ...this.linesOf(idx, e, c) })
      } catch {
        changes.push({ path: e.path, kind: e.kind, backedUp: false })
      }
    }
    const active = this.info(runId)?.active === true
    return { ...base, changes, canUndo: !active && changes.some((c) => c.backedUp && !c.conflict), undone: false }
  }

  /** Welle 74: Zeilen +/- einer Datei (Sicherung -> jetzt); gemerkt, solange sich die Datei nicht aendert (die Liste wird im Lauf oft gelesen). */
  private readonly lineCache = new Map<string, { stamp: string; d: DiffStat | null }>()
  private linesOf(idx: BackupIndex, e: BackupEntry, c: RunChange): Partial<DiffStat> {
    const abs = this.absOf(idx, e)
    if (!abs || !(e.kind === 'created' || c.backedUp)) return {}
    const st = existsSync(abs) ? statSync(abs) : null
    const stamp = st ? `${st.mtimeMs}:${st.size}` : '-'
    const key = `${idx.runId}:${e.path}`
    let hit = this.lineCache.get(key)
    if (!hit || hit.stamp !== stamp) {
      const before = e.kind === 'created' ? '' : e.backup && BACKUP_NAME_RE.test(e.backup) ? textForDiff(join(this.runDir(idx.runId), e.backup)) : null
      const after = textForDiff(abs)
      hit = { stamp, d: before === null || after === null ? null : countLineChanges(before, after) }
      if (this.lineCache.size > 500) this.lineCache.clear()
      this.lineCache.set(key, hit)
    }
    return hit.d ? { added: hit.d.added, removed: hit.d.removed } : {}
  }

  /**
   * Stellt alle gesicherten Dateien des Laufs wieder her und loescht neu angelegte. Dateien im Konflikt (nach dem Lauf noch
   * einmal geaendert) bleiben unangetastet und stehen danach mit conflict=true in der Liste. Wirft mit deutscher Meldung.
   */
  undo(runId: string): RunChanges {
    const idx = this.load(runId)
    if (!idx) throw new Error('Für diesen Auftrag gibt es keine Sicherung.')
    if (idx.undone) return this.getRunChanges(runId)
    if (this.info(runId)?.active) throw new Error('Der Auftrag arbeitet noch – Rückgängig ist erst nach dem Ende möglich.')
    const current = this.getRunChanges(runId).changes
    if (current.length && current.every((c) => !c.backedUp || c.conflict)) {
      throw new Error('Nichts zurückgesetzt: Alle Dateien wurden seit dem Auftrag noch einmal geändert (Konflikt) oder haben keine Sicherung.')
    }
    const done: RunChange[] = []
    const failed: string[] = []
    for (const c of current) {
      if (!c.backedUp) continue
      if (c.conflict) {
        done.push(c) // bleibt unangetastet, wird aber in der Nachher-Liste gezeigt
        continue
      }
      const e = idx.entries.find((x) => x.path === c.path)
      const abs = e ? this.absOf(idx, e) : null
      if (!e || !abs) continue
      try {
        if (e.kind === 'created') {
          if (!this.schreibbar(idx, e, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus')
          rmSync(abs, { force: true })
        } else {
          if (!e.backup || !BACKUP_NAME_RE.test(e.backup)) continue
          if (e.abs && !this.schreibbar(idx, e, abs)) throw new Error(NUR_LESEN)
          mkdirSync(dirname(abs), { recursive: true })
          if (!this.schreibbar(idx, e, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus')
          copyFileSync(join(this.runDir(runId), e.backup), abs)
        }
        done.push(c)
      } catch (err) {
        failed.push(`${c.path} (${(err as Error).message})`)
      }
    }
    if (failed.length) {
      // Index bleibt unveraendert: ein erneuter Versuch setzt nur noch die verbliebenen Dateien zurueck.
      throw new Error(`Rückgängig nur teilweise möglich. Nicht wiederhergestellt: ${failed.join(', ')}`)
    }
    idx.undone = true
    idx.undoneChanges = done
    this.save(idx)
    emitRunFilesChanged(runId, idx.sessionId) // Welle 18: Diff-Zaehler des Chats neu rechnen
    return this.getRunChanges(runId)
  }

  /**
   * Welle 18 (Idee 17): Zeilen-Bilanz des Laufs (Sicherung vor dem Lauf -> jetziger Stand der Datei) fuer den Diff-Zaehler je Chat.
   * Rueckgaengig gemacht = 0. Dateien ohne Sicherung (zu gross), Binaerdateien und Dateien ueber HUNK_VIEW_MAX_BYTES zaehlen nicht.
   * null = fuer diesen Lauf gibt es keine Sicherung (nichts mit write_file/edit_file geaendert oder Sicherungen aus).
   */
  runDiffStat(runId: string): DiffStat | null {
    const idx = this.load(runId)
    if (!idx) return null
    if (idx.undone) return { added: 0, removed: 0 }
    let added = 0
    let removed = 0
    for (const e of idx.entries) {
      try {
        const abs = this.absOf(idx, e)
        if (!abs) continue
        let before: string | null
        if (e.kind === 'created') before = ''
        else if (e.backup && BACKUP_NAME_RE.test(e.backup)) before = textForDiff(join(this.runDir(runId), e.backup))
        else continue
        const after = textForDiff(abs)
        if (before === null || after === null) continue
        const d = countLineChanges(before, after)
        added += d.added
        removed += d.removed
      } catch {
        /* Datei nicht lesbar - zaehlt nicht */
      }
    }
    return { added, removed }
  }

  /** Welle 14 Teil 2: Laeufe einer Unterhaltung mit Sicherungen (createdAt = Zeitpunkt der ersten gesicherten Aenderung). */
  runsOfSession(sessionId: string): { runId: string; createdAt: number }[] {
    const root = this.root()
    if (!sessionId || !existsSync(root)) return []
    const out: { runId: string; createdAt: number }[] = []
    for (const d of readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || !RUN_ID_RE.test(d.name)) continue
      const idx = this.load(d.name)
      if (idx && idx.sessionId === sessionId) out.push({ runId: idx.runId, createdAt: idx.createdAt })
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  /**
   * Welle 14 Teil 2: Aenderungsbloecke einer Datei des Laufs (Sicherung vor dem Lauf -> aktueller Inhalt). Nur fuer geaenderte
   * Dateien mit Sicherung, nach dem Laufende, ohne Konflikt; sonst mit Grund (unavailable).
   */
  fileDiff(runId: string, rel: string): RunFileDiff & { before?: string; after?: string } {
    const base: RunFileDiff = { runId, path: rel, hunks: [], hash: '' }
    const idx = this.load(runId)
    if (!idx) return { ...base, unavailable: 'Für diesen Auftrag gibt es keine Sicherung.' }
    const e = idx.entries.find((x) => x.path === rel)
    if (!e) return { ...base, unavailable: 'Diese Datei hat Forge in diesem Auftrag nicht selbst geschrieben, zum Beispiel weil ein Befehl sie geändert hat.' }
    if (idx.undone) return { ...base, unavailable: 'Der Auftrag wurde schon rückgängig gemacht.' }
    if (this.info(runId)?.active) return { ...base, unavailable: 'Der Auftrag arbeitet noch – einzelne Blöcke erst nach dem Ende.' }
    if (e.kind !== 'modified') return { ...base, unavailable: 'Neu angelegte Datei – ganz verwerfen geht über „Rückgängig“.' }
    if (!e.backup || !BACKUP_NAME_RE.test(e.backup)) return { ...base, unavailable: 'Für diese Datei gibt es keine Sicherung (z. B. zu groß).' }
    const abs = this.absOf(idx, e)
    const bak = join(this.runDir(runId), e.backup)
    if (!abs || !existsSync(abs) || !statSync(abs).isFile()) return { ...base, unavailable: 'Die Datei gibt es nicht mehr.' }
    if (!existsSync(bak)) return { ...base, unavailable: 'Die Sicherung dieser Datei fehlt.' }
    if (this.conflictOf(idx, e, abs)) return { ...base, unavailable: 'Die Datei wurde nach dem Auftrag noch einmal geändert (Konflikt) – einzelne Blöcke lassen sich nicht sicher verwerfen.' }
    if (statSync(abs).size > HUNK_VIEW_MAX_BYTES || statSync(bak).size > HUNK_VIEW_MAX_BYTES) return { ...base, unavailable: 'Datei zu groß für die Blockansicht – „Rückgängig“ setzt sie ganz zurück.' }
    const afterBuf = readFileSync(abs)
    const beforeBuf = readFileSync(bak)
    const before = beforeBuf.toString('utf8')
    const after = afterBuf.toString('utf8')
    if (before.includes('\0') || after.includes('\0')) return { ...base, unavailable: 'Binärdatei – keine Blockansicht.' }
    // Pruefung Welle 14 Teil 2: nur echtes UTF-8 - sonst wuerde das Zurueckschreiben z. B. Umlaute einer Windows-1252-Datei in "�"
    // verwandeln (auch in den Bloecken, die behalten werden sollen)
    if (!Buffer.from(before, 'utf8').equals(beforeBuf) || !Buffer.from(after, 'utf8').equals(afterBuf)) {
      return { ...base, unavailable: 'Datei ist nicht in UTF-8 gespeichert (z. B. Windows-1252) – keine Blockansicht, „Rückgängig“ setzt sie ganz zurück.' }
    }
    const hash = createHash('sha1').update(afterBuf).digest('hex')
    return { ...base, hunks: computeHunks(before, after), hash, before, after }
  }

  /**
   * Welle 14 Teil 2: Aenderungsbloecke einer Datei verwerfen (abgewaehlte Bloecke zurueck auf den Stand vor dem Lauf, die anderen
   * bleiben). hash = Pruefsumme, die die Anzeige kannte - hat sich die Datei seitdem geaendert, passiert nichts. Danach gilt der neue
   * Inhalt als Nachher-Stand des Laufs (kein Konflikt fuer "Rückgängig"). Wirft deutsch.
   */
  revertHunks(runId: string, rel: string, rejected: number[], hash: string): RunFileDiff {
    const d = this.fileDiff(runId, rel)
    if (d.unavailable) throw new Error(d.unavailable)
    if (!hash || d.hash !== hash) throw new Error('Die Datei hat sich seit der Anzeige geändert – bitte die Blöcke neu laden.')
    const drop = new Set(rejected.filter((id) => d.hunks.some((h) => h.id === id)))
    if (!drop.size) return strip(d)
    const idx = this.load(runId)!
    const e = idx.entries.find((x) => x.path === rel)!
    const abs = this.absOf(idx, e)!
    if (!this.schreibbar(idx, e, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus.')
    const merged = applyHunks(d.before ?? '', d.after ?? '', d.hunks.filter((h) => !drop.has(h.id)).map((h) => h.id))
    writeFileSync(abs, merged, 'utf8') // wie edit_file: in place (Dateirechte, z. B. ausfuehrbar, bleiben erhalten)
    if (idx.finishedAt && e.after !== undefined) {
      const st = statSync(abs)
      e.after = { size: st.size, hash: hashFile(abs) }
      this.save(idx)
    }
    emitRunFilesChanged(runId, idx.sessionId) // Welle 18: Diff-Zaehler des Chats neu rechnen
    return strip(this.fileDiff(runId, rel))
  }

  /**
   * QoL: ganzer Text einer Datei des Laufs vorher (Sicherung; '' bei neu angelegten) und jetzt - fuer den Diff unter der
   * Fertig-Karte. Auch bei Konflikt (conflict=true, die Anzeige warnt). Nie schreibend.
   */
  fileCompare(runId: string, rel: string): RunFileCompare {
    const base: RunFileCompare = { runId, path: rel, kind: 'modified', before: '', after: '', exists: false, conflict: false, restorable: false, truncated: false }
    const idx = this.load(runId)
    if (!idx) return { ...base, unavailable: 'Für diesen Auftrag gibt es keine Sicherung.' }
    const e = idx.entries.find((x) => x.path === rel)
    if (!e) return { ...base, unavailable: 'Diese Datei hat Forge in diesem Auftrag nicht selbst geschrieben, zum Beispiel weil ein Befehl sie geändert hat.' }
    const abs = this.absOf(idx, e)
    if (!abs) return { ...base, unavailable: 'Die Datei liegt nicht im Projektordner.' }
    const exists = existsSync(abs) && statSync(abs).isFile()
    const hasBackup = e.kind === 'created' || (!!e.backup && BACKUP_NAME_RE.test(e.backup) && existsSync(join(this.runDir(runId), e.backup)))
    const head: RunFileCompare = { ...base, kind: e.kind, exists, conflict: this.conflictOf(idx, e, abs), restorable: hasBackup && !idx.undone }
    if (idx.undone) return { ...head, unavailable: 'Der Auftrag wurde schon rückgängig gemacht.' }
    if (!hasBackup) return { ...head, unavailable: 'Für diese Datei gibt es keine Sicherung (z. B. zu groß) – kein Vorher-Stand.' }
    const before = e.kind === 'created' ? '' : textForDiff(join(this.runDir(runId), e.backup!))
    const after = exists ? textForDiff(abs) : ''
    if (before === null || after === null) return { ...head, unavailable: 'Binärdatei oder zu groß für die Anzeige.' }
    const cut = (t: string): string => (t.length > RUN_FILE_COMPARE_MAX_CHARS ? t.slice(0, RUN_FILE_COMPARE_MAX_CHARS) : t)
    const truncated = before.length > RUN_FILE_COMPARE_MAX_CHARS || after.length > RUN_FILE_COMPARE_MAX_CHARS
    return { ...head, before: cut(before), after: cut(after), truncated }
  }

  /**
   * QoL: nur EINE Datei des Laufs auf den Stand vor dem Lauf zuruecksetzen (geaenderte: Sicherung zurueckkopieren, neu
   * angelegte: loeschen). Wurde die Datei nach dem Lauf noch einmal geaendert (Konflikt), passiert ohne force nichts.
   * Pfad muss (auch nach Aufloesen von Links) im Projekt liegen. Wirft mit deutscher Meldung, sonst neue Aenderungsliste.
   */
  restoreFile(runId: string, rel: string, force = false): RunChanges {
    const idx = this.load(runId)
    if (!idx) throw new Error('Für diesen Auftrag gibt es keine Sicherung.')
    if (idx.undone) throw new Error('Der Auftrag wurde schon rückgängig gemacht.')
    if (this.info(runId)?.active) throw new Error('Der Auftrag arbeitet noch – Zurücksetzen ist erst nach dem Ende möglich.')
    const e = idx.entries.find((x) => x.path === rel)
    if (!e) throw new Error('Diese Datei hat Forge in diesem Auftrag nicht selbst geschrieben, zum Beispiel weil ein Befehl sie geändert hat.')
    const abs = this.absOf(idx, e)
    if (!abs) throw new Error('Die Datei liegt nicht im Projektordner.')
    const c = this.changeOf(idx, e)
    if (!c) throw new Error('Die Datei entspricht schon dem Stand vor dem Auftrag – nichts zurückzusetzen.')
    if (!c.backedUp) throw new Error('Für diese Datei gibt es keine Sicherung (z. B. zu groß) – sie bleibt unverändert.')
    if (c.conflict && !force) throw new Error('Die Datei wurde nach dem Auftrag noch einmal geändert (Konflikt) – zum Überschreiben bitte bestätigen.')
    if (e.kind === 'created') {
      if (!this.schreibbar(idx, e, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus.')
      rmSync(abs, { force: true })
    } else {
      if (!e.backup || !BACKUP_NAME_RE.test(e.backup)) throw new Error('Für diese Datei gibt es keine Sicherung.')
      const bak = join(this.runDir(runId), e.backup)
      if (!existsSync(bak)) throw new Error('Die Sicherung dieser Datei fehlt.')
      if (e.abs && !this.schreibbar(idx, e, abs)) throw new Error(NUR_LESEN)
      mkdirSync(dirname(abs), { recursive: true })
      if (!this.schreibbar(idx, e, abs)) throw new Error('Pfad zeigt (über einen Link) aus dem Projekt heraus.')
      copyFileSync(bak, abs)
    }
    emitRunFilesChanged(runId, idx.sessionId) // Diff-Zaehler des Chats neu rechnen
    return this.getRunChanges(runId)
  }

  /** Nur die neuesten keepRuns Laufordner behalten (keep = gerade angelegter Lauf, wird nie geloescht). */
  cleanup(keep?: string): void {
    const root = this.root()
    if (!existsSync(root)) return
    const runs: { id: string; at: number }[] = []
    for (const d of readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || !RUN_ID_RE.test(d.name)) continue
      let at = 0
      try {
        at = (JSON.parse(readFileSync(join(root, d.name, 'index.json'), 'utf8')) as BackupIndex).createdAt || 0
      } catch {
        try {
          at = statSync(join(root, d.name)).mtimeMs
        } catch {
          at = 0
        }
      }
      runs.push({ id: d.name, at })
    }
    runs.sort((a, b) => b.at - a.at)
    for (const r of runs.slice(this.keepRuns)) {
      if (r.id === keep) continue
      try {
        rmSync(join(root, r.id), { recursive: true, force: true })
        this.cache.delete(r.id)
      } catch {
        /* naechstes Mal erneut versuchen */
      }
    }
  }
}

/** Ohne die Volltexte (gehen nicht ueber IPC). */
function strip(d: RunFileDiff & { before?: string; after?: string }): RunFileDiff {
  const { before: _b, after: _a, ...rest } = d
  void _b
  void _a
  return rest
}

// ---- Welle 18 (Idee 17): Diff-Zaehler je Chat ----
/** Text einer Datei fuer den Zeilen-Zaehler: '' = Datei fehlt (geloescht), null = kein Text (Ordner, Binaer, zu gross). */
function textForDiff(p: string): string | null {
  if (!existsSync(p)) return ''
  const st = statSync(p)
  if (!st.isFile() || st.size > HUNK_VIEW_MAX_BYTES) return null
  const buf = readFileSync(p)
  if (buf.includes(0)) return null
  return buf.toString('utf8')
}

/** Dateien eines Laufs wurden nachtraeglich zurueckgesetzt (Rueckgaengig, verworfene Bloecke, Zurueckspulen). */
type RunFilesListener = (runId: string, sessionId: string) => void
const runFilesListeners = new Set<RunFilesListener>()
export function onRunFilesChanged(cb: RunFilesListener): () => void {
  runFilesListeners.add(cb)
  return () => { runFilesListeners.delete(cb) }
}
function emitRunFilesChanged(runId: string, sessionId: string): void {
  for (const l of runFilesListeners) {
    try {
      l(runId, sessionId)
    } catch {
      /* nur Anzeige - Rueckgaengig selbst ist schon passiert */
    }
  }
}

// ---- Verdrahtung im Main-Prozess ----

let store: BackupStore | null = null

/** Welle 14 Teil 2: Sicherungen fuer Zurueckspulen (rewind.ts); null = noch nicht bereit. */
export function backupStore(): BackupStore | null {
  return store
}

export const backupApi: FileBackupApi = {
  before(runId: string, absPath: string): void {
    // Der Store entsteht kurz nach dem Start (dynamischer Import in registerBackupIpc). Faellt ein Lauf davor, meldet der
    // Agent die Ausnahme als nicht-fatalen Hinweis ("Sicherung ... fehlgeschlagen") statt still ohne Sicherung zu schreiben.
    if (!store) throw new Error('Sicherungen sind noch nicht bereit (Forge startet gerade) – diese Datei ist nicht rückgängig machbar.')
    store.before(runId, absPath)
  }
}

/** Laufende (runs.ts): Nachher-Stand der geaenderten Dateien festhalten (Konflikterkennung fuer Rueckgaengig). Fehler sind nie fatal. */
export function finishRunBackup(runId: string): void {
  try {
    store?.finish(runId)
  } catch {
    /* ohne Nachher-Stand kein Konfliktschutz, Lauf laeuft normal zu Ende */
  }
}

/** Aenderungsliste eines Laufs (aus den Sicherungen; Dateien, die gegenueber der Sicherung unveraendert sind, fehlen). */
export function getRunChanges(runId: string): RunChanges {
  return store ? store.getRunChanges(runId) : { runId, sessionId: '', cwd: '', changes: [], canUndo: false, undone: false }
}

/** Welle 12d: git-Checkpoint des Laufs anhaengen (fehlt = kein Repo / Einstellung aus); Welle 46c: Sandkasten ebenso. */
async function withGit(r: RunChanges): Promise<RunChanges> {
  const git = await gitCheckpoints?.get(r.runId).catch(() => undefined)
  const sandbox = await sandboxes?.get(r.runId).catch(() => undefined)
  const ohneStand = git ? undefined : gitCheckpoints?.ohne(r.runId) // Welle 91: kein Stand vor dem Auftrag - Grund für die Anzeige
  const neuAb = ohneStand ? gitCheckpoints?.neuAb(r.runId) : undefined
  return { ...r, ...(git ? { git } : {}), ...(sandbox ? { sandbox } : {}), ...(ohneStand ? { ohneStand } : {}), ...(neuAb ? { ohneStandNeuAb: neuAb } : {}) }
}

/** RunChanges mit git-Checkpoint und Sandkasten (Antwort von RUN_CHANGES, auch nach Uebernehmen/Verwerfen). */
export function getRunChangesFull(runId: string): Promise<RunChanges> {
  return withGit(getRunChanges(runId))
}

/** Von main/ipc.ts aufgerufen: RUN_CHANGES / RUN_UNDO. */
export function registerBackupIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./runs'), import('./sessions'), import('./ordner')]).then(([{ ipcMain }, settings, runs, sessions, ordner]) => {
    store = new BackupStore(
      () => join(settings.dataDir(), 'backups'),
      (runId) => {
        const s = runs.listRuns().find((r) => r.runId === runId)
        if (!s) return null
        return { sessionId: s.sessionId, cwd: sessions.getSession(s.sessionId).cwd, active: s.status === 'running' || s.status === 'queued' }
      },
      undefined,
      (sessionId, cwd) => ordner.satzFuer(sessionId, cwd)
    )
    const asRunId = (v: unknown): string => {
      if (typeof v !== 'string' || !RUN_ID_RE.test(v)) throw new Error('Ungültige Lauf-ID')
      return v
    }
    ipcMain.handle(IPC.RUN_CHANGES, (_e, runId: unknown) => withGit(getRunChanges(asRunId(runId))))
    ipcMain.handle(IPC.RUN_UNDO, (_e, runId: unknown) => {
      if (!store) throw new Error('Sicherungen sind noch nicht bereit.')
      return withGit(store.undo(asRunId(runId)))
    })
    // Welle 14 Teil 2: Aenderungsbloecke einer Datei ansehen / abgewaehlte verwerfen
    const asRel = (v: unknown): string => {
      if (typeof v !== 'string' || !v || v.length > 4096) throw new Error('Ungültiger Dateipfad')
      return v
    }
    ipcMain.handle(IPC.RUN_FILE_DIFF, (_e, o: unknown) => {
      const { runId, path } = (o ?? {}) as { runId?: unknown; path?: unknown }
      if (!store) throw new Error('Sicherungen sind noch nicht bereit.')
      return strip(store.fileDiff(asRunId(runId), asRel(path)))
    })
    // QoL: eine Datei ansehen (vorher/jetzt) bzw. nur diese zuruecksetzen - Pfad wird im Store gegen das Projekt geprueft
    ipcMain.handle(IPC.RUN_FILE_COMPARE, (_e, o: unknown) => {
      const { runId, path } = (o ?? {}) as { runId?: unknown; path?: unknown }
      if (!store) throw new Error('Sicherungen sind noch nicht bereit.')
      return store.fileCompare(asRunId(runId), asRel(path))
    })
    ipcMain.handle(IPC.RUN_RESTORE_FILE, (_e, o: unknown) => {
      const { runId, path, force } = (o ?? {}) as { runId?: unknown; path?: unknown; force?: unknown }
      if (!store) throw new Error('Sicherungen sind noch nicht bereit.')
      return withGit(store.restoreFile(asRunId(runId), asRel(path), force === true))
    })
    ipcMain.handle(IPC.RUN_REVERT_HUNKS, (_e, o: unknown) => {
      const { runId, path, hunks, hash } = (o ?? {}) as { runId?: unknown; path?: unknown; hunks?: unknown; hash?: unknown }
      if (!store) throw new Error('Sicherungen sind noch nicht bereit.')
      const ids = Array.isArray(hunks) ? hunks.filter((h): h is number => Number.isInteger(h) && (h as number) >= 0).slice(0, 10_000) : []
      return store.revertHunks(asRunId(runId), asRel(path), ids, typeof hash === 'string' ? hash : '')
    })
  })
}
