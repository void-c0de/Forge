// Sitzungs-Persistenz %APPDATA%\Forge\sessions\<id>.json und projects.json
// Welle 72: Die zuletzt benutzten Sitzungen bleiben im Speicher. Welle 74: Jede Nachricht wird SOFORT angehaengt (eine Zeile in <id>.jsonl,
// chat-ablage.ts), nie mehr die ganze Datei neu geschrieben. Zusammengefasst wird, wenn der Chat ruht (kein Auftrag, SESSION_QUIET_MS nichts
// Neues), vor der Datensicherung und beim Beenden (flushSessions) - danach steht wieder alles in <id>.json. Die Chat-Liste kommt aus einem
// Merkzettel (chat-index.ts) statt aus allen Chat-Dateien.
import { mitKuerzung, type Kuerzung } from '../core/kuerzung'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { basename, join, relative, resolve, isAbsolute } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { TrashedChat, ProjectFolder, Session, SessionSummary, SessionMeta, Mode, ChatMessage, ContextStats, ProjectChatsAction, ProjectDeleteResult, DiffStat, SessionRunRecord, RunTelemetry, MessageDelivery } from '../core/types'
import { SESSION_REQUEST_RUNS_MAX, SESSION_RUN_RECORDS_MAX, TRASH_KEEP_MS, TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS } from '../core/types'
import { dataDir } from './settings'
import { ProjektListe } from './projekt-liste'
import { localPath, localPaths, sameLocalPath } from './datadir'
import { isForeignPath } from '../core/paths/map'
import { estimateMessagesTokens } from '../core/context/tokens'
import { letzterStand } from '../core/pruefstand'
import { applyDelivery } from '../core/delivery'
import { mitWunsch, type WunschStand } from '../core/zwischen'
import { DEFAULT_TITLE, isDefaultTitle, mitModellTitel, mitWorten, titelNachKuerzen, titelNachbessern, titelStand, titleForSend, titleFromUserContent } from '../core/title'
import { cleanModelTitle } from '../core/title-tag'
import { isEffortChoice, mitStufenWahl } from '../core/effort'
import { chatPlace, projectRootFor } from '../core/project-root'
import { neuZeit, zuletztGeschrieben } from '../core/chat-ordnung'
import { basisVon, haengeAn, leseChat, schreibeGanz, schreibeRuhig, standVon, unterschied, zeilenGroesse, zeilenPfad, zeilenWeg } from './chat-ablage'
import { ChatIndex } from './chat-index'
import { cleanupImages, referencedImageFiles } from './images'
import { entwuerfeText, hatAngefangenes, vergissEntwuerfe } from './entwuerfe'
import { copyView, removeView, VIEWS_DIR } from './compressed-views'
import { liesZettel, schreibeZettel, verwaisteZettelWeg, zettelWeg, type Zettel } from './papierkorb'

function sessionsDir(): string {
  const d = join(dataDir(), 'sessions')
  mkdirSync(d, { recursive: true })
  return d
}

const safeId = (id: string): string => {
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('Ungueltige Sitzungs-ID')
  return id
}

const sessionFile = (id: string): string => join(sessionsDir(), safeId(id) + '.json')

// ---- Sitzungen im Speicher ----
/** So lange muss ein Chat ruhen, bis angehaengte Zeilen und .json wieder eine Datei werden. */
export const SESSION_QUIET_MS = 20_000
const SESSION_RETRY_MS = 5000
/** So viele Sitzungen bleiben im Speicher, zusammen hoechstens so gross (Dateigroesse); laufende, ungesicherte und die juengste immer. */
const SESSION_CACHE_MAX = 6
const SESSION_CACHE_BYTES = 24 * 1024 * 1024
/** So lange unbenutzt: aus dem Speicher nehmen (das Fenster hat seine eigene Fassung, auf der Platte steht alles). */
export const SESSION_IDLE_MS = 5 * 60_000
/** Kleine Chats: Titel, Angaben usw. gleich als ganze Datei schreiben (schnell genug, nichts bleibt daneben liegen). */
const SESSION_WHOLE_MAX = 256 * 1024

interface CachedSession {
  path: string
  s: Session
  /** Stand der .json beim letzten Lesen/Schreiben - hat sie sonst jemand geaendert, wird neu gelesen. */
  mtimeMs: number
  size: number
  /** Was auf der Platte steht (.json samt Zeilen); null = noch nie geschrieben. */
  disk: Session | null
  /** Stand der .json allein (Kopfzeile der Zeilen-Datei). */
  base: { n: number; u: number }
  /** Bytes in der Zeilen-Datei. */
  lines: number
  /** Zeilen-Datei unvollstaendig: beim naechsten Mal die ganze Datei schreiben. */
  torn: boolean
  /** Kennung der Zeilen-Datei (chat-ablage.ts). */
  kennung?: string
  /** Alles aus der Zeilen-Datei steht in der .json, sie liess sich nur nicht loeschen: nie anhaengen, bis sie weg ist. */
  rest: boolean
  /** Schreiben ist gescheitert (Platte voll, Datei gesperrt): Der Speicher hat den neueren Stand. */
  dirty: boolean
  timer: ReturnType<typeof setTimeout> | null
  /** Letzte Aenderung (Uhrzeit) und Zaehler dafuer. */
  at: number
  rev: number
  used: number
  usedAt: number
  /** Verweise auf Bilddateien. */
  images: Set<string>
}
const cached = new Map<string, CachedSession>()
let useCount = 0
let exitHooked = false
let isBusy: (id: string) => boolean = () => false
/** Laeuft in diesem Chat gerade ein Auftrag? Dann wird nicht zusammengefasst (gesetzt von session-extras.ts). */
export function setSessionBusyCheck(f: (id: string) => boolean): void { isBusy = f }

/** Beim Prozessende und bei einem unbehandelten Fehler alles sichern (aendert am Verhalten des Fehlers nichts). */
function hookExit(): void {
  if (exitHooked) return
  exitHooked = true
  process.on('exit', () => flushSessions())
  process.on('uncaughtExceptionMonitor', () => flushSessions())
}

function stamp(c: CachedSession): void {
  try {
    const st = statSync(c.path)
    c.mtimeMs = st.mtimeMs
    c.size = st.size
  } catch {
    c.mtimeMs = -1
  }
}

/** Alte Chats aus dem Speicher nehmen (nichts geht verloren: alles steht auf der Platte). */
function evict(keep: CachedSession | null, max = SESSION_CACHE_MAX, bytes = SESSION_CACHE_BYTES): void {
  let n = 0, sum = 0
  for (const x of [...cached.values()].sort((a, b) => b.used - a.used)) {
    n++
    sum += x.size + x.lines
    if (x !== keep && !x.dirty && (n > max || sum > bytes) && !isBusy(x.s.id)) { cached.delete(x.path); n--; sum -= x.size + x.lines }
  }
}

let idleTimer: ReturnType<typeof setTimeout> | null = null
function touch(c: CachedSession): void {
  c.used = ++useCount
  c.usedAt = Date.now()
  dropIdleLater()
}
function dropIdleLater(): void {
  if (idleTimer) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    for (const x of [...cached.values()]) {
      if (!x.dirty && !x.lines && !isBusy(x.s.id) && Date.now() - x.usedAt >= SESSION_IDLE_MS) cached.delete(x.path)
    }
    if (cached.size) dropIdleLater()
  }, SESSION_IDLE_MS)
  idleTimer.unref?.()
}

function remember(path: string, s: Session): CachedSession {
  const old = cached.get(path)
  const c: CachedSession = old ? Object.assign(old, { s }) : { path, s, mtimeMs: -1, size: -1, disk: null, base: { n: 0, u: 0 }, lines: 0, torn: false, rest: false, dirty: false, timer: null, at: 0, rev: 0, used: 0, usedAt: 0, images: new Set() }
  touch(c)
  cached.set(path, c)
  evict(c)
  return c
}

/** Sitzung aus dem Speicher (nur wenn die Datei seither unveraendert ist), sonst von der Platte. Wirft, wenn es sie nicht gibt. */
function loadCached(id: string): CachedSession {
  const path = sessionFile(id)
  const c = cached.get(path)
  if (c?.dirty) { touch(c); return c }
  let st
  try { st = statSync(path) } catch { cached.delete(path); throw new Error('Chat nicht gefunden: ' + id) }
  if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) { touch(c); return c }
  const r = leseChat(path)
  const n = remember(path, r.s)
  Object.assign(n, { mtimeMs: r.mtimeMs, size: r.size, disk: standVon(r.s), base: r.basis, lines: r.zeilen, torn: !r.ganz, kennung: r.kennung, rest: r.enthalten, images: referencedImageFiles([r.text]) })
  if (n.lines) { n.at = Date.now(); tidyLater() } // nach einem Absturz: bald zusammenfassen
  return n
}

/** Die ganze Datei jetzt schreiben. Scheitert das (Platte voll, Datei gesperrt), bleibt der Stand im Speicher und wird spaeter noch einmal versucht. */
function writeWhole(c: CachedSession): void {
  if (c.timer) { clearTimeout(c.timer); c.timer = null }
  let weg: boolean
  try {
    const r = schreibeGanz(c.path, c.s, c.kennung)
    c.images = referencedImageFiles([r.text])
    weg = r.weg
  } catch (e) {
    c.dirty = true
    retryLater(c)
    throw e
  }
  written(c, weg)
}

/** Die .json ist vollstaendig. weg = false: die Zeilen-Datei liegt noch da (gerade offen) - tidySessions versucht es weiter. */
function written(c: CachedSession, weg: boolean): void {
  Object.assign(c, { dirty: false, torn: false, rest: !weg, disk: standVon(c.s), base: basisVon(c.s) })
  if (weg) zeilenSindWeg(c)
  else tidyLater()
  stamp(c)
}
function zeilenSindWeg(c: CachedSession): void { Object.assign(c, { rest: false, torn: false, lines: 0, kennung: undefined }) }
/** Liegengebliebene Zeilen-Datei noch einmal loeschen; true = sie ist weg (oder es gab keine). */
function restWeg(c: CachedSession): boolean {
  if (c.rest && zeilenWeg(c.path)) zeilenSindWeg(c)
  return !c.rest
}

/** Geaendertes sichern: anhaengen, wenn es als Zeile geht, sonst die ganze Datei. whole: kleine Chats gleich ganz. */
function persist(c: CachedSession, whole = false): void {
  c.at = Date.now()
  c.rev++
  const o = c.disk && restWeg(c) && !c.torn && c.mtimeMs !== -1 && !(whole && c.size < SESSION_WHOLE_MAX) ? unterschied(c.disk, c.s) : 'alles'
  if (o === null) { c.dirty = false; return }
  if (o === 'alles') { writeWhole(c); return }
  hookExit()
  try {
    const r = haengeAn(c.path, c.lines ? null : c.base, o)
    c.lines += r.bytes
    if (r.kennung) c.kennung = r.kennung
    for (const b of referencedImageFiles([r.text])) c.images.add(b)
  } catch (e) {
    c.torn = true // vielleicht steht eine halbe Zeile da
    c.dirty = true
    retryLater(c)
    throw e
  }
  c.dirty = false
  c.disk = standVon(c.s)
  tidyLater()
}

function retryLater(c: CachedSession): void {
  if (c.timer) return
  hookExit()
  c.timer = setTimeout(() => {
    c.timer = null
    if (!c.dirty || cached.get(c.path) !== c) return
    try { writeWhole(c) } catch (e) { console.log(`[sitzung] Speichern fehlgeschlagen, neuer Versuch folgt: ${(e as Error).message}`) }
  }, SESSION_RETRY_MS)
  c.timer.unref?.()
}

/** Im laufenden Auftrag: nie werfen - der Stand bleibt im Speicher, der naechste Versuch folgt von selbst. */
function persistQuiet(c: CachedSession): void {
  try { persist(c) } catch (e) { console.log(`[sitzung] Speichern fehlgeschlagen, neuer Versuch folgt: ${(e as Error).message}`) }
}

// ---- In Ruhe zusammenfassen ----
let tidyTimer: ReturnType<typeof setTimeout> | null = null
let tidying = false
function tidyLater(ms = SESSION_QUIET_MS): void {
  if (tidyTimer || tidying) return
  hookExit()
  tidyTimer = setTimeout(() => { tidyTimer = null; void tidySessions() }, ms)
  tidyTimer.unref?.()
}

/** Chats mit angehaengten Zeilen, die ruhen, zu einer Datei zusammenfassen - in Haeppchen, der Hauptprozess bleibt frei. Wirft nie. */
export async function tidySessions(): Promise<void> {
  if (tidying) return
  tidying = true
  let rest = false
  try {
    for (const p of leftoverLines()) { // nach einem Absturz: Chats, die noch niemand geoeffnet hat
      try { loadCached(p) } catch { /* .json fehlt oder kaputt */ }
    }
    for (const c of [...cached.values()]) {
      if (!c.lines || c.dirty) continue
      if (c.rest) { if (restWeg(c)) noteIndex(c); else rest = true; continue } // steht schon alles in der .json
      const still = (): boolean => cached.get(c.path) === c && !c.dirty && c.rev === rev
      const rev = c.rev
      if (Date.now() - c.at < SESSION_QUIET_MS - 50 || isBusy(c.s.id)) { rest = true; continue }
      try {
        if (!(await schreibeRuhig(c.path, c.s, still, (weg) => { written(c, weg); noteIndex(c) }, undefined, c.kennung)) || c.rest) rest = true
      } catch { rest = true }
    }
    evict(null)
  } finally {
    tidying = false
  }
  if (rest) tidyLater()
}

/** IDs mit Zeilen-Datei, die nicht im Speicher sind. Zeilen ohne .json (Chat von aussen geloescht) kommen weg. */
/** Zeilen ohne ihren Chat: nie sofort weg - er kann gerade zwischen Papierkorb und Liste unterwegs gewesen sein. Erst nach 7 Tagen. */
function verwaisteZeilen(p: string, id: string): void {
  try {
    if (existsSync(join(dataDir(), 'sessions', 'papierkorb', id + '.json'))) return
    if (Date.now() - statSync(p).mtimeMs > 7 * 86_400_000) unlinkSync(p)
  } catch { /* naechstes Mal */ }
}

function leftoverLines(): string[] {
  const d = join(dataDir(), 'sessions')
  if (!existsSync(d)) return []
  const names = new Set(readdirSync(d)), out: string[] = []
  for (const f of names) {
    if (!/^[a-zA-Z0-9-]{1,64}\.jsonl$/.test(f)) continue
    const id = f.slice(0, -6)
    if (!names.has(id + '.json')) verwaisteZeilen(join(d, f), id)
    else if (cached.has(sessionFile(id))) continue
    else if (zeilenGroesse(join(d, id + '.json')) || !zeilenWeg(join(d, id + '.json'))) out.push(id) // leer (liess sich damals nur leeren): weg damit
  }
  return out
}

/** Kopie fuer Aufrufer: eigene Nachrichten-Liste (die Nachrichten selbst werden nie veraendert, nur ersetzt), Pfad dieses Systems. */
function viewOf(c: CachedSession): Session {
  return { ...c.s, messages: Array.isArray(c.s.messages) ? c.s.messages.slice() : c.s.messages, cwd: localCwd(c.s) }
}

/** Stand uebernehmen und sofort sichern (Anlegen, Titel, Angaben - alles ausserhalb des laufenden Auftrags). */
function writeNow(s: Session): void {
  persist(remember(sessionFile(s.id), { ...s, messages: Array.isArray(s.messages) ? s.messages.slice() : s.messages }), true)
}

/** Aus dem Speicher nehmen, ohne zu schreiben (Datei wird geloescht). */
function dropCached(path: string): void {
  const c = cached.get(path)
  if (c?.timer) clearTimeout(c.timer)
  cached.delete(path)
}

/** Welle 72: Ist beim Schreiben etwas liegen geblieben, jetzt noch einmal versuchen. Wirft nie. */
export function flushSession(id: string): void {
  try {
    const c = cached.get(sessionFile(id))
    if (c?.dirty) writeWhole(c)
  } catch { /* neuer Versuch laeuft (retryLater) */ }
}

/** Alles in die .json-Dateien (Beenden, Absturz, vor Datensicherung und Kopieren). Wirft nie.
 *  forget = danach alles frisch von der Platte lesen (Dateien wurden von aussen ersetzt, z. B. Datensicherung eingespielt). */
export function flushSessions(o: { forget?: boolean } = {}): void {
  try { for (const id of leftoverLines()) try { loadCached(id) } catch { /* .json kaputt: Zeilen bleiben liegen */ } } catch { /* Ordner weg */ }
  for (const c of [...cached.values()]) {
    if (!c.dirty && !c.lines) continue
    if (!c.dirty && c.rest) { if (restWeg(c)) noteIndex(c); continue } // steht schon alles in der .json
    try { writeWhole(c); noteIndex(c) } catch { /* neuer Versuch laeuft */ }
  }
  if (o.forget) for (const c of [...cached.values()]) if (!c.dirty) cached.delete(c.path)
  if (!cached.size && idleTimer) { clearTimeout(idleTimer); idleTimer = null }
  index?.sichere()
}

/** Nachricht so ablegen, wie sie in der Datei steht (Kopie: der Agent darf sein Objekt danach weiter benutzen). */
const stored = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Eintrag der Chat-Liste (Leiste am PC, Liste in der App). */
function zusammenfassung(s: Session, cwd = s.cwd): SessionSummary {
  const stand = letzterStand(s.messages)
  return {
    id: s.id, title: s.title, ...(s.titleManual ? { titleManual: true } : {}), cwd, updatedAt: s.updatedAt, createdAt: s.createdAt, lastUserAt: zuletztGeschrieben(s),
    tags: s.tags, pinned: s.pinned, parentId: s.parentId, messageCount: sichtbar(s.messages), ...(s.noFolder ? { noFolder: true } : {}), ...(stand ? { stand } : {}), ...summaryExtras(s)
  }
}

// ---- Welle 74: Merkzettel fuer die Liste (chat-index.ts) ----
let index: ChatIndex | null = null
/** Erhoehen, wenn ein Listeneintrag etwas anderes bedeutet, ohne dass sich der Code unten aendert. */
const INDEX_VERSION = 1
/** Fassung des Merkzettels: aendert sich der Code, der einen Eintrag baut (z. B. ein neues Feld), entsteht er von selbst neu. */
const indexVersion = (): string => `${INDEX_VERSION}-${createHash('sha256').update(String(zusammenfassung) + String(letzterStand) + String(summaryExtras)).digest('hex').slice(0, 12)}`

function chatIndex(): ChatIndex {
  const p = join(dataDir(), 'chat-liste.json')
  if (index?.pfad !== p) index = new ChatIndex(p, indexVersion())
  return index
}

function noteIndex(c: CachedSession): void {
  if (!index) return
  index.setze(basename(c.path), { g: c.size, t: c.mtimeMs, z: c.lines, e: zusammenfassung(c.s), ...(c.images.size ? { b: [...c.images] } : {}) })
}

/** Alle Chats mit ihrem Eintrag; gelesen wird nur, was sich seit dem letzten Mal geaendert hat. broken = kaputte Dateien. */
function scan(): { entries: { name: string; e: SessionSummary; images: readonly string[] | ReadonlySet<string> }[]; broken: string[] } {
  const dir = sessionsDir(), idx = chatIndex(), names = readdirSync(dir)
  const lines = new Set(names.filter((f) => f.endsWith('.jsonl')))
  const chats = names.filter((f) => f.endsWith('.json'))
  const entries: ReturnType<typeof scan>['entries'] = []
  const broken: string[] = []
  if (lines.size) tidyLater() // Zeilen, die ein Absturz hinterlassen hat, bald zusammenfassen
  for (const f of chats) {
    const path = join(dir, f)
    try {
      const c = cached.get(path)
      const st = c?.dirty ? null : statSync(path)
      if (c && (!st || (c.mtimeMs === st.mtimeMs && c.size === st.size))) { backfillTitle({ ...c.s }); entries.push({ name: f, e: zusammenfassung(c.s), images: c.images }); continue }
      const z = lines.has(f.replace(/\.json$/, '.jsonl')) ? zeilenGroesse(path) : 0
      const hit = idx.hole(f, st!.size, st!.mtimeMs, z)
      if (hit) { entries.push({ name: f, e: hit.e, images: hit.b ?? [] }); continue }
      const r = leseChat(path)
      const images = referencedImageFiles([r.text])
      if (backfillTitle(r.s)) { const n = cached.get(path); if (n) { n.images = images; noteIndex(n); entries.push({ name: f, e: zusammenfassung(n.s), images }); continue } }
      const e = zusammenfassung(r.s)
      idx.setze(f, { g: r.size, t: r.mtimeMs, z: r.zeilen, e, ...(images.size ? { b: [...images] } : {}) })
      entries.push({ name: f, e, images })
    } catch {
      broken.push(path) // kaputte Datei: nicht in der Liste
    }
  }
  idx.behalte(new Set(chats))
  return { entries, broken }
}

let nachgesehen = false
/** Einmal je Start: Chats, deren Datei sich auch beim zweiten Blick nicht lesen laesst. Sie fehlen in der Liste, geloescht ist nichts. */
export async function kaputteChatsHinweis(pauseMs = 500): Promise<string | null> {
  if (nachgesehen) return null
  nachgesehen = true
  const erst = scan().broken
  if (!erst.length) return null
  await new Promise((r) => setTimeout(r, pauseMs)) // vielleicht hielt sie nur gerade ein anderes Programm offen
  const noch = scan().broken.filter((p) => erst.includes(p))
  if (!noch.length) return null
  if (noch.length === 1) return `Ein Chat lässt sich nicht lesen und fehlt deshalb in der Liste. Seine Datei ist noch da: ${noch[0]}`
  return `${noch.length} Chats lassen sich nicht lesen und fehlen deshalb in der Liste. Ihre Dateien sind noch da: ${noch.slice(0, 5).join(', ')}${noch.length > 5 ? ` und ${noch.length - 5} weitere im selben Ordner` : ''}`
}

export function listSessions(): SessionSummary[] {
  return scan().entries.map(({ e }) => ({ ...e, cwd: localCwd(e) })).sort((a, b) => neuZeit(b) - neuZeit(a)) // zuletzt selbst beschrieben zuerst (beim Start wird der erste geoeffnet)
}

/**
 * Welle 26b: alte Sitzung, die schon eigene Nachrichten hat und noch „Neue Unterhaltung“ heisst (z. B. vor Welle 26 angelegt
 * oder Titel kam nie an) - Titel aus der ersten eigenen Nutzer-Nachricht nachtragen und speichern (updatedAt bleibt, die
 * Sortierung nach Aktivitaet aendert sich nicht). Regelbasiert, kein Modell. Welle 74: von den alten Regeln abgeschnittene Titel
 * („Ne app bauen wo ich meine ausgaben eintragen…“) bekommen dabei einmal eine bessere Fassung.
 */
function backfillTitle(s: Session): boolean {
  if (!Array.isArray(s.messages) || !s.messages.length) return false
  const t = titleForSend(s) ?? titelNachbessern(s)
  if (!t) return false
  Object.assign(s, mitWorten(s, t))
  try { writeNow(s) } catch { /* Anzeige reicht */ }
  return true
}

export function getSession(id: string): Session {
  return viewOf(loadCached(id))
}

/**
 * Projektordner der Sitzung auf diesem System (Dual-Boot, gemeinsamer Datenordner): ueber die Pfad-Zuordnung abbilden.
 * "Kein Ordner"-Sitzungen liegen unter <Datenordner>/workspace/<Datum> - passt keine Regel, wird der Datumsordner im
 * Datenordner dieses Systems benutzt. Gespeichert wird beim naechsten Schreiben im Stil dieses Systems (verlustfrei).
 */
function localCwd(s: Pick<Session, 'cwd' | 'noFolder'>): string {
  const cwd = localPath(s.cwd)
  if (s.noFolder && isForeignPath(cwd, process.platform)) {
    const day = cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const d = join(workspaceRoot(), day)
      try {
        mkdirSync(d, { recursive: true })
      } catch {
        /* Datenordner nicht schreibbar - Pfad trotzdem liefern */
      }
      return d
    }
  }
  return cwd
}

/** Welle 72: Sitzung fuer Fenster und App - ohne den eingefrorenen Prompt-Anfang (~30 KB, den braucht nur der Main-Prozess). */
export function getSessionForUi(id: string): Session {
  const { promptStart: _p, ...s } = getSession(id)
  return s
}

export function saveSession(s: Session): void {
  s.updatedAt = Date.now()
  writeNow(s)
}

/** Wurzel der neutralen Arbeitsordner fuer Unterhaltungen ohne Projekt ("Kein Ordner"). */
export function workspaceRoot(): string {
  return join(dataDir(), 'workspace')
}

/** Arbeitsordner fuer "Kein Ordner": <Forge-Daten>/workspace/<JJJJ-MM-TT> (lokales Datum), wird bei Bedarf angelegt. */
export function workspaceDir(now: Date = new Date()): string {
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const d = join(workspaceRoot(), `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`)
  mkdirSync(d, { recursive: true })
  return d
}

/**
 * Welle 85 („Weiterbauen“ aus einem Eintrag ohne Ordner): der vorhandene Arbeitsordner workspace/<Tag>, in dem ort liegt. null = ort liegt
 * nicht unter workspace/ oder den Ordner gibt es nicht mehr - dann gilt wie immer der Ordner von heute. Nie ein Ordner außerhalb.
 */
export function arbeitsordnerVon(ort: string): string | null {
  if (!isAbsolute(ort)) return null
  const teil = relative(workspaceRoot(), resolve(ort))
  if (!teil || teil.startsWith('..') || isAbsolute(teil)) return null
  const d = join(workspaceRoot(), teil.split(/[\\/]/)[0]!)
  try { return statSync(d).isDirectory() ? d : null } catch { return null }
}

/**
 * Neue Sitzung. Leerer cwd = "Kein Ordner": die Sitzung bekommt den Arbeitsordner von heute (noFolder: true), der nicht
 * in die Projektliste kommt.
 * Wunsch QoL „Ordner -> Projekt“ (opts.autoProject, Einstellung ui.autoProject, Standard an): liegt der Ordner in einem bekannten
 * Projekt (auch Unterordner; Windows ohne Gross/Klein), gehoert der Chat zu diesem Projekt (es rueckt in projects.json nach vorn).
 * Sonst wird der Ordner ein neues Projekt (ganz vorn). autoProject aus: kein neues Projekt - der Chat bleibt lose (project '').
 * opts.id: einen leeren neuen Chat wiederverwenden (main/neuer-chat.ts) - gleiche Datei, sonst alles wie neu angelegt.
 */
export function createSession(cwd: string, mode: Mode, model: string, opts: { autoProject?: boolean; loose?: boolean; folders?: ProjectFolder[]; id?: string; /** Welle 85 „Weiterbauen“: Ort einer früheren Arbeit ohne Ordner */ arbeitsort?: string } = {}): Session {
  if (!cwd.trim()) {
    const now = Date.now()
    const s: Session = { id: opts.id ?? randomUUID(), title: 'Neue Unterhaltung', cwd: (opts.arbeitsort && arbeitsordnerVon(opts.arbeitsort)) || workspaceDir(new Date(now)), mode, model, createdAt: now, updatedAt: now, messages: [], stats: null, noFolder: true }
    saveSession(s)
    return s
  }
  // Renderer-Eingabe nicht blind uebernehmen: nur existierende absolute Ordner als Projekt
  if (!isAbsolute(cwd)) throw new Error('Projektpfad muss absolut sein: ' + cwd)
  cwd = resolve(cwd)
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error('Projektordner existiert nicht: ' + cwd)
  const now = Date.now()
  const s: Session = { id: opts.id ?? randomUUID(), title: 'Neue Unterhaltung', cwd, mode, model, createdAt: now, updatedAt: now, messages: [], stats: null }
  if (opts.folders?.length) s.folders = opts.folders
  const root = opts.loose ? null : projectRootFor(cwd, listProjects())
  if (root) {
    // Unterordner (oder andere Schreibweise): Zuordnung fest merken - auch wenn das Projekt spaeter aus der Liste faellt
    if (!sameLocalPath(root, cwd)) s.project = root
    rememberProject(root)
  } else if (opts.loose || opts.autoProject === false) {
    s.project = '' // lose unter „Chats“, kein neues Projekt
  } else {
    rememberProject(cwd)
  }
  saveSession(s)
  return s
}

/** Zeilen zuerst: bricht es dazwischen ab, bleibt ein lesbarer Chat und keine verwaiste Zeilen-Datei. */
function removeChatFiles(p: string): boolean {
  if (existsSync(zeilenPfad(p))) unlinkSync(zeilenPfad(p))
  if (!existsSync(p)) return false
  unlinkSync(p)
  return true
}

export type ChatWeg = 'papierkorb' | 'zurueck' | 'weg'
const wegHoerer = new Set<(id: string, was: ChatWeg) => void>()
/** Welle 74: EINE Stelle fuer alles, was an einem Chat haengt (Prozesse, Hintergrund-Liste): Papierkorb, zurueckgeholt, endgueltig geloescht. */
export function onChatWeg(f: (id: string, was: ChatWeg) => void): () => void {
  wegHoerer.add(f)
  return () => { wegHoerer.delete(f) }
}
function meldeWeg(id: string, was: ChatWeg): void {
  for (const f of wegHoerer) try { f(id, was) } catch { /* Aufraeumen darf das Loeschen nie verhindern */ }
}

export function deleteSession(id: string): void {
  const p = sessionFile(id)
  dropCached(p) // Welle 72: ein spaeter faelliges Schreiben darf den Chat nicht wieder anlegen
  removeChatFiles(p)
  removeView(join(dataDir(), VIEWS_DIR), id) // Welle 39: komprimierter Stand gehoert zum Chat
  meldeWeg(id, 'weg')
  entwurfWeg([id])
  cleanupSessionImages()
}

/** Welle 74: angefangener Text und Zitate eines endgueltig geloeschten Chats gehen mit. */
function entwurfWeg(ids: readonly string[]): void {
  try { vergissEntwuerfe(dataDir(), ids) } catch { /* faellt beim naechsten Laden weg */ }
}

/** Welle 83: Ein leerer Chat ohne angefangenen Text ist nur fuer „Rückgängig“ interessant - er stuende sonst wochenlang als „Neuer Chat“ im Papierkorb. */
export function nichtsDrin(id: string): boolean { return eintragVon(id)?.e.messageCount === 0 && !hatAngefangenes(dataDir(), id) }

/** Welle 74: gibt es diesen Chat (noch)? */
export function sessionExists(id: string): boolean {
  try { return existsSync(sessionFile(id)) } catch { return false }
}

/** Welle 31: Bilddateien (<data>/attachments), auf die keine Sitzung mehr verweist (auch nicht im Papierkorb), loeschen. Wirft nie. */
export function cleanupSessionImages(): string[] {
  try {
    // Welle 74: Die Verweise lebender Chats stehen im Merkzettel; gelesen werden nur kaputte Dateien und der Papierkorb
    const { entries, broken } = scan()
    // Welle 83: dort liegen sie bis zu 30 Tage - ihre Verweise stehen auf dem Zettel, gelesen wird ein geloeschter Chat nur ohne ihn
    const trash = join(sessionsDir(), 'papierkorb')
    const vomZettel = new Map(trashedSessionIds().flatMap((id) => { const b = liesZettel(trash, id)?.images; return b ? [[id, b] as const] : [] }))
    const files = [...broken, ...(existsSync(trash) ? readdirSync(trash).filter((f) => /^[^.]+\.jsonl?$/i.test(f) && !vomZettel.has(f.replace(/\.jsonl?$/i, ''))).map((f) => join(trash, f)) : [])]
    const texts: string[] = [entwuerfeText(dataDir())] // Welle 74: Bilder angefangener Nachrichten
    for (const f of files) try { texts.push(readFileSync(f, 'utf8')) } catch { return [] } // unlesbar: lieber nichts loeschen
    const used = referencedImageFiles(texts)
    for (const b of [...entries.flatMap((x) => [...x.images]), ...[...vomZettel.values()].flat()]) used.add(b)
    return cleanupImages(dataDir(), used)
  } catch {
    return []
  }
}

/** Welle 9: Tags/Anheften/Titel aendern. */
export function setSessionMeta(id: string, meta: SessionMeta): SessionSummary {
  const s = getSession(id)
  if (meta.tags) s.tags = meta.tags.map((t) => t.trim().slice(0, 30)).filter(Boolean).slice(0, 10)
  if (meta.pinned !== undefined) s.pinned = meta.pinned
  if (meta.title) { s.title = meta.title.slice(0, 120); s.titleManual = true; delete s.titleState?.want } // Welle 26: nie automatisch ueberschreiben
  // Welle 18: archivieren / aus dem Archiv holen (nur die Markierung - Inhalt und Wissen bleiben unberuehrt)
  if (meta.archived === true) s.archived = true
  else if (meta.archived === false) delete s.archived
  // Wunsch QoL: „In Projekt verschieben“ - nur die Zuordnung, der Arbeitsordner bleibt
  if (meta.project === null) delete s.project
  else if (typeof meta.project === 'string') {
    const p = meta.project.trim()
    if (p && !isAbsolute(p)) throw new Error('Projektpfad muss absolut sein: ' + p)
    // Die Zuordnung gibt dem Chat die Ordner des Projekts: nur bekannte Projekte. Neue legt PROJECT_SAVE an, dort wird der Ordner geprueft.
    const listed = p ? listProjects().find((x) => sameLocalPath(x, p)) : undefined
    if (p && !listed) throw new Error('Dieses Projekt kennt Forge nicht.')
    s.project = listed ?? ''
    if (listed) rememberProject(listed) // Ziel-Projekt rueckt nach vorn
  }
  // Welle 39 Punkt 6: Qualitaetsprofil des Chats (null = wieder der Einstellung folgen)
  if (meta.profile === null) delete s.profile
  else if (meta.profile === 'schnell' || meta.profile === 'gruendlich') s.profile = meta.profile
  // Welle 40: Aufwand des Chats (Modell-Menue). Ueberstimmt die festgehaltene Stufe; null = wieder der Einstellung folgen
  if (meta.effort === null) { delete s.effortPick; if (s.modellVorn) delete s.modellVorn.wahl }
  else if (isEffortChoice(meta.effort)) Object.assign(s, mitStufenWahl(s, meta.effort))
  writeNow(s) // weder updatedAt noch lastUserAt: Umbenennen, Anheften und Verschieben ordnen die Liste nicht um
  return zusammenfassung(s)
}

export function renameSession(id: string, title: string): void {
  const s = getSession(id)
  s.title = title.slice(0, 120)
  s.titleManual = true // Welle 26: nie automatisch ueberschreiben
  delete s.titleState?.want
  saveSession(s)
}

export function appendMessages(id: string, messages: ChatMessage[], stats: ContextStats | null): Session {
  // Welle 74: im Speicher und als Zeile auf der Platte anhaengen
  const c = loadCached(id)
  const s = c.s
  s.cwd = localCwd(s)
  for (const m of messages) s.messages.push(stored(m))
  if (stats) s.stats = stored(stats)
  // Titel ohne den unsichtbaren Harness-Block und ohne Anhaenge. Welle 26: regelbasiert (core/title.ts, kein Modell-Aufruf,
  // geht nie ans Modell); ein vom Benutzer gesetzter Titel (titleManual) bleibt. Welle 26b: normal schon beim Senden gesetzt.
  const t = titleForSend(s)
  if (t) Object.assign(s, mitWorten(s, t))
  s.updatedAt = Date.now()
  persistQuiet(c)
  return viewOf(c)
}

/** Zahl der Nachrichten fuer die Liste - ohne die versteckte Titel-Nachfrage. */
const sichtbar = (m: ChatMessage[]): number => m.reduce((n, x) => n + (x.hidden ? 0 : 1), 0)

/** Welle 26: automatischer Titel aus der (rohen) ersten Benutzer-Nachricht - Harness-Block und Anhaenge zaehlen nicht. */
export function sessionTitleFor(content: string): string {
  return titleFromUserContent(content)
}

/**
 * Welle 26b: Titel SOFORT beim Senden setzen (nicht erst, wenn der Agent die Nachricht ausgibt - davor liegen GPU-Slot,
 * Serverstart, Modell-Laden, Wissenssuche). Rueckgabe: neuer Titel oder null (unveraendert: umbenannt, schon betitelt, leer).
 */
export function applyAutoTitle(id: string, userInput: string): string | null {
  const s = getSession(id)
  const t = titleForSend(s, userInput)
  if (!t) return null
  Object.assign(s, mitWorten(s, t))
  saveSession(s)
  return t
}

/** Welle 74: Der Benutzer hat hier gerade selbst geschrieben (Auftrag, eingespeiste Nachricht). Nur das schiebt einen Chat nach oben. */
export function merkeEigeneNachricht(id: string, at = Date.now()): void {
  const c = loadCached(id)
  c.s.lastUserAt = Math.max(at, c.s.lastUserAt ?? 0)
  persistQuiet(c)
}

/**
 * Welle 42/74: Titel vom Modell pruefen und uebernehmen (Regeln: core/title.ts mitModellTitel). weg 'tag' = aus einer normalen Antwort,
 * 'frage' = Antwort auf die versteckte Nachfrage. Rueckgabe: neuer Titel oder null (unveraendert). Die Reihenfolge der Chats bleibt.
 */
export function applyModelTitle(id: string, title: string, weg: 'tag' | 'frage' = 'tag'): string | null {
  const s = getSession(id)
  const vorher = s.title
  const neu = mitModellTitel(s, cleanModelTitle(title), weg)
  if (!neu) return null
  patchSession(id, (x) => { Object.assign(x, neu); if (!neu.titleManual) delete x.titleManual })
  return neu.title !== vorher ? neu.title : null
}

/** Welle 74: „Titel neu finden“ vormerken bzw. zuruecknehmen. */
export function wantTitle(id: string, want: boolean): void {
  patchSession(id, (s) => {
    const { want: _w, ...rest } = s.titleState ?? {}
    s.titleState = want ? { ...rest, asked: 0, want: true } : rest // der Benutzer verlangt es selbst: wieder alle Versuche
  })
}

/** Welle 74: Verlauf ersetzen, der dabei kuerzer wird - der Titel geht mit (core/title.ts titelNachKuerzen). */
function kuerzen(s: Session, messages: ChatMessage[]): void {
  const vorher = titelStand(s)
  s.messages = messages
  // Welle 91: Zeilen zum Zusammenfassen, deren Stelle es nach dem Kuerzen nicht mehr gibt, fallen weg
  if (s.kuerzungen) { const l = s.kuerzungen.filter((k) => k.nach <= messages.length); if (l.length) s.kuerzungen = l; else delete s.kuerzungen }
  const t = titelNachKuerzen(s, vorher)
  if (t.leeren) { s.title = DEFAULT_TITLE; delete s.titleSource; delete s.titleState } else if (t.titleState) s.titleState = t.titleState
}

/** Welle 24: Lesebestaetigung einer Benutzer-Nachricht speichern (Feld delivery, geht nie ans Modell). false = nicht gefunden. */
export function setMessageDelivery(id: string, e: { runId: string; createdAt: number; state: MessageDelivery }): boolean {
  const c = loadCached(id)
  const next = applyDelivery(c.s.messages, e)
  if (next === c.s.messages) return false
  c.s.messages = next
  c.s.updatedAt = Date.now()
  persistQuiet(c)
  return true
}

/** Welle 84: Stand eines Wunsches von zwischendurch (Ereignis 'wunsch') an seiner Antwort speichern. false = nichts zu tun. */
export function setWunsch(id: string, e: { id: string; stand: WunschStand }): boolean {
  const c = loadCached(id)
  const next = mitWunsch(c.s.messages, e)
  if (next === c.s.messages) return false
  c.s.messages = next
  c.s.updatedAt = Date.now()
  persistQuiet(c)
  return true
}

/** Welle 87: nur den Kontext-Stand speichern (Zusammenfassen kuerzt, was das Modell bekommt - Nachrichten und Titel bleiben, wie sie sind). */
export function setSessionStats(id: string, stats: ContextStats, kuerzung?: Kuerzung): void {
  const s = getSession(id)
  s.stats = stats
  // Welle 91: die Zeile im Chat dazu („Verlauf zusammengefasst: …“) liegt neben den Nachrichten - sie geht nie ans Modell
  if (kuerzung) s.kuerzungen = mitKuerzung(s.kuerzungen, kuerzung)
  saveSession(s)
}

export function replaceMessages(id: string, messages: ChatMessage[], stats: ContextStats | null): Session {
  const s = getSession(id)
  s.lastUserAt = zuletztGeschrieben(s) // vorher festhalten: Im gekuerzten Verlauf fehlt die letzte eigene Nachricht vielleicht
  kuerzen(s, messages)
  if (stats) s.stats = stats
  saveSession(s)
  return s
}

/**
 * Welle 7: Abzweig einer Sitzung. Die neue Sitzung bekommt die Nachrichten 0..messageIndex-1 (die Nachricht an messageIndex
 * selbst nicht), gleichen Projektordner/Modus/Modell und den Titel "<alt> (Abzweig)". Die Quelle bleibt unveraendert.
 * Endet der kopierte Teil mitten in einem Tool-Zug (Assistent mit Tool-Aufrufen ohne alle Ergebnisse), wird dieser Zug
 * weggelassen - sonst wuerde das Modell beim naechsten Lauf einen ungueltigen Verlauf bekommen.
 */
export function forkSession(sessionId: string, messageIndex: number, title?: string): Session {
  const src = getSession(sessionId)
  if (!Number.isInteger(messageIndex) || messageIndex < 0 || messageIndex > src.messages.length) {
    throw new Error(`Ungueltige Position fuer den Abzweig: ${messageIndex} (Verlauf hat ${src.messages.length} Nachrichten)`)
  }
  const messages = trimDanglingToolTurn(structuredClone(src.messages.slice(0, messageIndex)))
  const now = Date.now()
  // Abzweigen ist kein Schreiben: Der Abzweig (und damit sein Chat) steht dort, wo die letzte eigene Nachricht hingehoert
  const lastUserAt = zuletztGeschrieben({ messages, createdAt: src.createdAt })
  const stats = statsFor(src.stats, messages)
  // Welle 74: „<Titel> (Abzweig)“ bleibt, bis der Abzweig ein eigenes Thema hat (Nachfrage „thema“, core/title.ts). Ohne Titel: wieder „Neuer Chat“.
  const leer = title === undefined && isDefaultTitle(src.title)
  const base = title ?? (leer ? DEFAULT_TITLE : src.title.endsWith(' (Abzweig)') ? src.title : `${src.title} (Abzweig)`)
  const herkunft: Partial<Session> = leer ? {} : title !== undefined || titelStand(src) === 'eigen' ? { titleManual: true } : { titleSource: 'model', titleState: { n: 1, at: messages.length } }
  const s: Session = { id: randomUUID(), title: base.slice(0, 120), cwd: src.cwd, mode: src.mode, model: src.model, createdAt: now, updatedAt: now, lastUserAt, messages, stats, parentId: src.id, tags: src.tags, ...(src.noFolder ? { noFolder: true } : {}), ...(src.folders ? { folders: src.folders } : {}), ...(src.project !== undefined ? { project: src.project } : {}),
    // Welle 72: gleicher Prompt-Anfang und gleiche Sende-Weise wie die Quelle - der kopierte Verlauf passt so weiter zum Zwischenspeicher
    ...(src.promptStart ? { promptStart: src.promptStart } : {}), ...(src.promptFlags ? { promptFlags: src.promptFlags } : {}), ...(src.effort ? { effort: src.effort } : {}), ...(src.effortPick ? { effortPick: src.effortPick } : {}),
    ...(src.keepReasoning !== undefined ? { keepReasoning: src.keepReasoning } : {}), ...(src.thinkingWire ? { thinkingWire: src.thinkingWire } : {}), ...(src.modellVorn ? { modellVorn: src.modellVorn } : {}), ...herkunft }
  saveSession(s)
  // Welle 87: der zusammengefasste Stand gilt im Abzweig weiter, wenn er den ganzen abgedeckten Teil enthaelt (sonst: kein Stand)
  copyView(join(dataDir(), VIEWS_DIR), src.id, s.id, messages)
  return s
}

/** Kontext-Stand passend zu gekuerzten Nachrichten (Schaetzung; der naechste Lauf misst wieder echt). */
function statsFor(src: ContextStats | null, messages: ChatMessage[]): ContextStats | null {
  if (!src) return null
  const used = estimateMessagesTokens(messages)
  const win = src.contextWindow
  return { ...src, usedTokens: used, usedPct: win > 0 ? Math.min(100, Math.round((used / win) * 1000) / 10) : 0 }
}

/**
 * Welle 14 Teil 2: Unterhaltung auf die Nachrichten 0..messageIndex-1 kuerzen (Zurueckspulen; die Nachricht an messageIndex
 * selbst faellt mit weg). Wie beim Abzweig werden unvollstaendige Tool-Zuege am Ende entfernt.
 */
export function truncateSession(sessionId: string, messageIndex: number): Session {
  const s = getSession(sessionId)
  if (!Number.isInteger(messageIndex) || messageIndex < 0 || messageIndex > s.messages.length) {
    throw new Error(`Ungueltige Position zum Zurückspulen: ${messageIndex} (Verlauf hat ${s.messages.length} Nachrichten)`)
  }
  s.lastUserAt = zuletztGeschrieben(s) // Zurueckspulen verschiebt den Chat nicht
  kuerzen(s, trimDanglingToolTurn(s.messages.slice(0, messageIndex)))
  s.stats = statsFor(s.stats, s.messages)
  saveSession(s)
  return s
}

/** Unvollstaendige Tool-Zuege am Ende entfernen (Assistent mit Tool-Aufrufen, deren Ergebnisse fehlen, samt Teil-Ergebnissen). */
function trimDanglingToolTurn(messages: ChatMessage[]): ChatMessage[] {
  for (;;) {
    let i = messages.length - 1
    while (i >= 0 && messages[i].role === 'tool') i--
    const a = messages[i]
    if (!a || a.role !== 'assistant' || !a.toolCalls?.length) return messages
    const answered = new Set(messages.slice(i + 1).map((m) => m.toolCallId))
    if (a.toolCalls.every((c) => answered.has(c.id))) return messages
    messages = messages.slice(0, i)
  }
}

// ---- Projekte ----
const projektListe = new ProjektListe(dataDir)
export const listProjects = (): string[] => localPaths(projektListe.alle()) // Pfad-Zuordnung (Dual-Boot)

/** Welle 74: Chats, die unter diesem Projekt stehen (auch Unterordner und verschobene). */
export function chatsMitProjekt(path: string): SessionSummary[] {
  const known = listProjects()
  return listSessions().filter((s) => { const at = chatPlace(s, known); return at.kind === 'project' && sameLocalPath(at.cwd, path) })
}
/** Welle 74: Zuordnung/Ordner eines Chats aendern, ohne ihn in der Liste nach oben zu schieben. */
export function patchSession(id: string, change: (s: Session) => void): void {
  const s = getSession(id)
  change(s)
  writeNow(s)
}

/** Projekt nur aus der Liste nehmen (Sitzungen und Ordner bleiben). Welle 18c: jede Schreibweise desselben Orts (Trenner, Schluss-
 *  Trenner, Pfad-Zuordnung; Windows ohne Gross/Klein, Linux exakt). */
export function forgetProject(cwd: string): string[] {
  projektImPapierkorb(cwd, null)
  return projektListe.aendere((l) => localPaths(l).filter((p) => !sameLocalPath(p, cwd)))
}

export function rememberProject(cwd: string): void {
  projektListe.aendere((l) => [cwd, ...localPaths(l).filter((p) => p !== cwd)].slice(0, 20))
}

/**
 * Wunsch QoL „Ordner -> Projekt“: Ordner aus „Ordner öffnen“ / „Mit Forge öffnen“. Liegt er in einem bekannten Projekt (auch
 * Unterordner), rueckt dieses Projekt nach vorn und der Ordner wird KEIN eigenes Projekt; sonst wird er ein neues Projekt (vorn).
 * Rueckgabe: das Projekt, zu dem der Ordner jetzt gehoert.
 */
export function adoptFolder(dir: string): string {
  const root = projectRootFor(dir, listProjects()) ?? dir
  rememberProject(root)
  return root
}

/**
 * Welle 18c: Projekt loeschen - dauerhaft (auch nach einem Neustart und in der Android-App). Die Seitenleiste leitet Projekte aus
 * projects.json UND aus den Chats ab; deshalb verschwinden beide: die Chats des Projekts werden geloescht ('delete') oder nach
 * "Ohne Projekt" verschoben ('move': Kein-Ordner-Chat im Arbeitsordner seines Anlagetags, Verlauf/Titel/Tags/Anheften bleiben,
 * updatedAt auch - Verschieben ist keine Aktivitaet), danach ist der Ordner aus projects.json entfernt.
 * Feste Regel: gelerntes Wissen (memory/, Lernpunkte, Wissensquellen, learned-files.json, FORGE.md) haengt nie an Projekt oder
 * Chat - hier wird nichts davon angefasst. Der Projektordner auf der Festplatte bleibt unberuehrt.
 * isBusy: laeuft oder wartet in einem der Chats ein Auftrag, aendert sich nichts (Fehler mit Hinweis).
 * aufheben (Welle 83): 'delete' legt die Chats in den Papierkorb statt sie sofort endgueltig zu loeschen.
 */
export function deleteProject(cwd: string, chats: ProjectChatsAction, opts: { isBusy?: (sessionId: string) => boolean; aufheben?: boolean } = {}): ProjectDeleteResult {
  if (!cwd.trim()) throw new Error('Kein Projektordner angegeben.')
  // Wunsch QoL: alle Chats, die die Liste unter diesem Projekt zeigt (auch Unterordner und „In Projekt verschieben“)
  const known = listProjects()
  const mine = listSessions().filter((s) => {
    const at = chatPlace(s, known)
    return at.kind === 'project' && sameLocalPath(at.cwd, cwd)
  })
  for (const s of mine) safeId(s.id) // vorher pruefen: nie halb geloescht
  if (opts.isBusy && mine.some((s) => opts.isBusy!(s.id))) {
    throw new Error('In diesem Projekt läuft gerade ein Auftrag (oder wartet). Bitte warte, bis er fertig ist, oder stoppe ihn – dann noch einmal löschen.')
  }
  let deleted = 0
  let moved = 0
  for (const sum of mine) {
    if (chats === 'delete') {
      if (opts.aufheben) trashSession(sum.id, { kurz: nichtsDrin(sum.id) })
      else deleteSession(sum.id)
      deleted++
      continue
    }
    ohneProjekt(getSession(sum.id), cwd)
    moved++
  }
  return { projects: forgetProject(cwd), deleted, moved, ...(opts.aufheben && deleted ? { kept: true } : {}) }
}

/** Chat des Projekts cwd nach „Ohne Projekt“ stellen und sichern. */
function ohneProjekt(s: Session, cwd: string): void {
  if (!s.noFolder && !sameLocalPath(s.cwd, cwd)) s.project = '' // Wunsch QoL: Chat aus einem Unterordner bzw. hierher verschoben - Arbeitsordner bleibt
  else {
    delete s.project
    s.noFolder = true
    s.cwd = workspaceDir(new Date(Number.isFinite(s.createdAt) && s.createdAt > 0 ? s.createdAt : Date.now()))
  }
  writeNow(s)
}

// ---- Welle 18 (Paket B): Archiv, Loeschen mit "Rueckgaengig" (Papierkorb), Lauf-Bilanz je Chat ----
// Gelerntes Wissen (memory/, Lernpunkte, Wissensquellen, FORGE.md) ist nie chatabhaengig: Archivieren, Papierkorb und das
// endgueltige Loeschen beruehren ausschliesslich die Datei der Sitzung selbst.

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** Zusatzfelder der Zusammenfassung: archiviert, Diff-Zaehler (Summe aller Laeufe) und Ende des juengsten Laufs. */
export function summaryExtras(s: Pick<Session, 'archived' | 'runRecords' | 'diffCarry' | 'project'>): Pick<SessionSummary, 'archived' | 'diff' | 'lastRun' | 'project'> {
  const out: Pick<SessionSummary, 'archived' | 'diff' | 'lastRun' | 'project'> = {}
  if (s.archived === true) out.archived = true
  if (typeof s.project === 'string') out.project = s.project // Wunsch QoL: Projekt-Zuordnung
  let added = count(s.diffCarry?.added)
  let removed = count(s.diffCarry?.removed)
  let last: SessionRunRecord | null = null
  const recs = s.runRecords && typeof s.runRecords === 'object' ? Object.values(s.runRecords) : []
  for (const r of recs) {
    if (!r || typeof r !== 'object') continue
    added += count(r.added)
    removed += count(r.removed)
    // >= : bei gleicher Zeit gewinnt der spaeter gemerkte Lauf (Einfuegereihenfolge)
    if (typeof r.endedAt === 'number' && typeof r.status === 'string' && (!last || r.endedAt >= last.endedAt)) last = r
  }
  if (added > 0 || removed > 0) out.diff = { added, removed }
  if (last) out.lastRun = { status: last.status, endedAt: last.endedAt }
  return out
}

/** Papierkorb fuer "Rueckgaengig": <Datenordner>/sessions/papierkorb/<id>.json. listSessions, die Volltextsuche und der
 *  Fernzugriff lesen nur *.json direkt in sessions/ - was hier liegt, ist fuer alle sofort weg. */
function trashDir(): string {
  const d = join(sessionsDir(), 'papierkorb')
  mkdirSync(d, { recursive: true })
  return d
}

/** Datei verschieben; wo umbenennen scheitert (z. B. NTFS unter Linux), kopieren und das Original loeschen. Ganz oder gar nicht: Geht dabei etwas
 *  schief (Platte voll, Datei gesperrt), bleibt das Original die einzige Fassung. */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch {
    const tmp = to + '.tmp'
    try {
      copyFileSync(from, tmp)
      renameSync(tmp, to)
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* nie angelegt */ }
      throw e
    }
    try { unlinkSync(from) } catch (e) {
      try { unlinkSync(to) } catch { /* zwei gleiche Fassungen: die lebende gewinnt */ }
      throw e
    }
  }
}

/** Chat samt angehaengter Zeilen verschieben. */
function moveChat(from: string, to: string): void {
  // Zuerst zusammenfassen: dann wandert EINE Datei, und ein Absturz dazwischen trennt nichts
  let zeilen = false
  if (existsSync(zeilenPfad(from))) {
    try { schreibeGanz(from, leseChat(from).s) } catch { moveFile(zeilenPfad(from), zeilenPfad(to)); zeilen = true }
  }
  try { moveFile(from, to) } catch (e) {
    if (zeilen) try { moveFile(zeilenPfad(to), zeilenPfad(from)) } catch { /* bleiben dort liegen (verwaisteZeilen) */ }
    throw e
  }
}

/** Listeneintrag und Bilder eines Chats, aus dem Speicher oder vom Merkzettel; gelesen wird er nur, wenn beides nichts weiss. */
function eintragVon(id: string): { e: SessionSummary; images: string[] } | null {
  const path = sessionFile(id)
  const c = cached.get(path)
  if (c) return { e: zusammenfassung(c.s), images: [...c.images] }
  try {
    const st = statSync(path)
    const hit = chatIndex().hole(basename(path), st.size, st.mtimeMs, zeilenGroesse(path))
    if (hit) return { e: hit.e, images: [...(hit.b ?? [])] }
    return ausDatei(path)
  } catch { return null }
}
function ausDatei(path: string): { e: SessionSummary; images: string[] } {
  const r = leseChat(path)
  return { e: zusammenfassung(r.s), images: [...referencedImageFiles([r.text])] }
}
const zettelFuer = (x: { e: SessionSummary; images: string[] } | null, at: number, kurz = false): Zettel => ({
  at, bis: at + (kurz ? TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS : TRASH_KEEP_MS), ...(kurz ? { kurz } : {}), title: x?.e.title ?? '', cwd: x?.e.cwd ?? '',
  ...(x?.e.noFolder ? { noFolder: true } : {}), ...(x?.e.project !== undefined ? { project: x.e.project } : {}), ...(x ? { images: x.images } : {})
})

/** Sitzung in den Papierkorb legen: verschwindet aus allen Listen, bleibt TRASH_KEEP_MS lang zurueckholbar (kurz: nur bis zum Beenden, fuer
 *  „Rückgängig“). Endgueltig loescht purgeTrash. */
export function trashSession(id: string, o: { kurz?: boolean; now?: number } = {}): void {
  const src = sessionFile(id)
  flushSession(id)
  const x = eintragVon(id)
  dropCached(src)
  if (!existsSync(src)) throw new Error('Chat nicht gefunden: ' + id)
  const korb = trashDir(), dst = join(korb, id + '.json')
  // Erst der Zettel, dann der Chat. Laesst er sich nicht schreiben (Platte voll), geht das Loeschen trotzdem; die Frist beginnt dann beim Aufraeumen.
  try { schreibeZettel(korb, id, zettelFuer(x, o.now ?? Date.now(), o.kurz)) } catch { zettelWeg(korb, id) }
  zeilenWeg(dst) // Rest einer aelteren Fassung desselben Chats
  try { moveChat(src, dst) } catch (e) { zettelWeg(korb, id); throw e }
  meldeWeg(id, 'papierkorb')
}

/** "Rueckgaengig" und „Zurückholen“: Sitzung aus dem Papierkorb zurueck in die Liste, samt Bildern, Titel, angefangenem Text und Projekt. Gibt es das
 *  Projekt nicht mehr, steht sie unter „Ohne Projekt“. Wirft, wenn sie schon endgueltig geloescht ist - dann hat sich nichts geaendert. */
export function restoreSession(id: string): SessionSummary {
  const korb = trashDir(), src = join(korb, safeId(id) + '.json')
  if (!existsSync(src) && sessionExists(id)) return zusammenfassung(getSession(id)) // ein anderes Geraet war schneller
  if (!existsSync(src)) throw new Error('Der Chat ist schon endgültig gelöscht. Zurückholen geht nicht mehr.')
  const zettel = liesZettel(korb, id)
  const dst = join(sessionsDir(), id + '.json')
  if (existsSync(dst)) { leseChat(dst); removeChatFiles(src) } // nie erwartet: die lebende Fassung gewinnt - aber nur, wenn sie sich lesen laesst
  else moveChat(src, dst)
  zettelWeg(korb, id)
  const s = getSession(id)
  if (zettel?.umgezogen || zettel?.projektWeg) {
    const ort = zettel.umgezogen ? { ...s, project: zettel.umgezogen } : s
    const at = chatPlace(ort, listProjects())
    try {
      if (at.kind === 'project' && !projektDa(at.cwd, id)) ohneProjekt(ort, zettel.projektWeg ?? at.cwd)
      else if (ort !== s) writeNow(ort)
    } catch { /* der Chat ist wieder da, nur die Zuordnung liess sich nicht sichern */ }
  }
  meldeWeg(id, 'zurueck')
  return zusammenfassung(getSession(id))
}
/** Steht dieses Projekt (noch) in der Leiste? Dort zaehlen die Projektliste und die Orte der Chats. */
function projektDa(cwd: string, ausser?: string): boolean {
  return listProjects().some((p) => sameLocalPath(p, cwd)) || chatsMitProjekt(cwd).some((s) => s.id !== ausser)
}
/** Ort eines geloeschten Chats, so wie die Leiste ihn zeigen wuerde ('' = „Ohne Projekt“). */
function ortImKorb(z: Zettel, known: readonly string[]): string {
  const project = z.umgezogen ?? z.project
  const at = chatPlace({ cwd: localCwd(z), ...(z.noFolder ? { noFolder: true } : {}), ...(project !== undefined ? { project } : {}) }, known)
  return at.kind === 'project' ? at.cwd : ''
}
/** Projekt geloescht (neu = null) oder mit neuem Hauptordner: auch die geloeschten Chats dieses Projekts wissen, wohin sie zurueckkommen. Wirft nie. */
export function projektImPapierkorb(cwd: string, neu: string | null): void {
  try {
    const known = listProjects(), korb = join(sessionsDir(), 'papierkorb')
    for (const id of trashedSessionIds()) {
      const z = liesZettel(korb, id)
      if (z && sameLocalPath(ortImKorb(z, known), cwd)) try { schreibeZettel(korb, id, { ...z, ...(neu ? { umgezogen: neu } : { projektWeg: cwd }) }) } catch { /* dann kommt er in das alte Projekt zurueck */ }
    }
  } catch { /* noch kein Papierkorb */ }
}
/** Zettel eines geloeschten Chats. Ohne Zettel (aeltere Forge-Version, Platte war voll) beginnt die Frist jetzt - nie loeschen, was niemand datiert hat. */
function zettelVon(korb: string, id: string, now: number): Zettel {
  const da = liesZettel(korb, id)
  if (da) return da
  let x: ReturnType<typeof eintragVon> = null
  try { x = ausDatei(join(korb, id + '.json')) } catch { /* nicht lesbar: dann ohne Titel */ }
  const z = zettelFuer(x, now)
  try { schreibeZettel(korb, id, z) } catch { /* naechstes Mal */ }
  return z
}
/** Welle 83: Was sich noch zurueckholen laesst, zuletzt Geloeschtes zuerst. */
export function trashedChats(now = Date.now()): TrashedChat[] {
  const ids = trashedSessionIds().filter((id) => !sessionExists(id))
  if (!ids.length) return []
  const korb = trashDir(), known = listProjects()
  const da = new Map<string, boolean>()
  const gibtEs = (p: string): boolean => { if (!da.has(p)) da.set(p, projektDa(p)); return da.get(p)! }
  return ids.map((id) => ({ id, z: zettelVon(korb, id, now) })).filter(({ z }) => !z.kurz && z.bis > now).map(({ id, z }) => {
    const ort = ortImKorb(z, known)
    return { id, title: z.title, project: ort && z.projektWeg && !gibtEs(ort) ? '' : ort, deletedAt: z.at, purgeAt: z.bis }
  }).sort((a, b) => b.deletedAt - a.deletedAt)
}
/** Beim Start, beim Beenden und zwischendurch: endgueltig weg, was seine Frist hinter sich hat. kurze = auch die nur fuer „Rückgängig“ aufgehobenen. */
export function raeumePapierkorb(o: { kurze?: boolean; now?: number } = {}): string[] {
  const now = o.now ?? Date.now(), korb = join(sessionsDir(), 'papierkorb'), ids = trashedSessionIds()
  verwaisteZettelWeg(korb, new Set(ids))
  const faellig = ids.filter((id) => { const z = zettelVon(korb, id, now); return z.bis <= now || (o.kurze && z.kurz) })
  return faellig.length ? purgeTrash(faellig) : []
}

/** IDs der Sitzungen im Papierkorb. */
export function trashedSessionIds(): string[] {
  const d = join(sessionsDir(), 'papierkorb')
  if (!existsSync(d)) return []
  return readdirSync(d).filter((f) => /^[a-zA-Z0-9-]{1,64}\.json$/.test(f)).map((f) => f.slice(0, -5))
}

/** Endgueltig loeschen: die genannten (ohne Angabe: alle) Sitzungen im Papierkorb. Liefert die geloeschten IDs. */
export function purgeTrash(ids?: readonly string[]): string[] {
  const out: string[] = []
  for (const id of ids ?? trashedSessionIds()) {
    const korb = join(sessionsDir(), 'papierkorb'), p = join(korb, safeId(id) + '.json')
    try {
      const lebt = sessionExists(id) // aus einer Sicherung zurueckgekommen: nur die geloeschte Fassung faellt weg, nichts vom lebenden Chat
      if (removeChatFiles(p)) { out.push(id); if (!lebt) meldeWeg(id, 'weg') }
      zettelWeg(korb, id)
      if (!lebt) removeView(join(dataDir(), VIEWS_DIR), id) // Welle 39: komprimierter Stand gehoert zum Chat
    } catch {
      /* beim naechsten Start erneut versuchen */
    }
  }
  if (!out.length) return out
  entwurfWeg(out.filter((id) => !sessionExists(id)))
  cleanupSessionImages() // Welle 31: Bilder der endgueltig geloeschten Chats
  return out
}

/** Laeufe kappen: die aeltesten (nach Ende) wandern mit ihren Zeilen in diffCarry, damit die Summe stimmt. */
function capRunRecords(s: Session, recs: Record<string, SessionRunRecord>): void {
  const ids = Object.keys(recs)
  if (ids.length <= SESSION_RUN_RECORDS_MAX) return
  const carry: DiffStat = { added: count(s.diffCarry?.added), removed: count(s.diffCarry?.removed) }
  for (const id of ids.sort((a, b) => (recs[a].endedAt || 0) - (recs[b].endedAt || 0)).slice(0, ids.length - SESSION_RUN_RECORDS_MAX)) {
    carry.added += count(recs[id].added)
    carry.removed += count(recs[id].removed)
    delete recs[id]
  }
  s.diffCarry = carry
}

/**
 * Welle 18 (Idee 17): Ende eines Laufs merken - Status-Punkt und Diff-Zaehler in der Seitenleiste, auch nach einem Neustart.
 * updatedAt bleibt (Sortierung nach Aktivitaet). null = die Sitzung gibt es nicht (mehr). Welle 72: samt Messwerten des Laufs
 * (telemetry: Zeiten, jede Modellanfrage mit Einlese-Grund) - auch bei Stopp und Fehler.
 */
export function recordRunOutcome(sessionId: string, runId: string, rec: Pick<SessionRunRecord, 'status' | 'endedAt' | 'endMessage' | 'telemetry' | 'serverStand' | 'denkstufe' | 'forgeBuild' | 'commit'> & Partial<DiffStat>): SessionSummary | null {
  let s: Session
  try {
    s = getSession(sessionId)
  } catch {
    return null
  }
  const recs: Record<string, SessionRunRecord> = s.runRecords && typeof s.runRecords === 'object' ? { ...s.runRecords } : {}
  recs[runId] = { status: rec.status, endedAt: rec.endedAt, added: count(rec.added), removed: count(rec.removed), ...(rec.endMessage ? { endMessage: rec.endMessage } : {}), ...(rec.telemetry ? { telemetry: rec.telemetry } : {}),
    // Welle 88: womit der Lauf lief (vier kurze Kennungen)
    ...(rec.serverStand ? { serverStand: rec.serverStand } : {}), ...(rec.denkstufe ? { denkstufe: rec.denkstufe } : {}), ...(rec.forgeBuild ? { forgeBuild: rec.forgeBuild } : {}), ...(rec.commit ? { commit: rec.commit } : {}) }
  capRunRecords(s, recs)
  // Welle 72: nur die juengsten Laeufe behalten die Liste der einzelnen Anfragen
  const old = Object.values(recs).filter((r) => r.telemetry?.requests).sort((a, b) => b.endedAt - a.endedAt).slice(SESSION_REQUEST_RUNS_MAX)
  for (const r of old) {
    const { requests: _r, ...sums } = r.telemetry!
    r.telemetry = sums
  }
  s.runRecords = recs
  writeNow(s)
  return zusammenfassung(s)
}

/** Welle 74: benutzte und gelernte Gedaechtnis-Eintraege an einem schon gemerkten Lauf festhalten. Lauf unbekannt = nichts. */
export function noteRunMemory(sessionId: string, runId: string, patch: Pick<SessionRunRecord, 'applied' | 'appliedTokens' | 'learned'>): void {
  try {
    const s = getSession(sessionId)
    const prev = s.runRecords?.[runId]
    if (!prev || !Object.keys(patch).length) return
    s.runRecords = { ...s.runRecords, [runId]: { ...prev, ...patch } }
    writeNow(s)
  } catch { /* Sitzung weg: nichts zu merken */ }
}

/** Welle 72: Messwerte eines schon gemerkten Laufs ersetzen (Lernen nach dem Laufende). Lauf unbekannt = nichts. */
export function updateRunTelemetry(sessionId: string, runId: string, telemetry: RunTelemetry): void {
  try {
    const s = getSession(sessionId)
    const prev = s.runRecords?.[runId]
    if (!prev?.telemetry) return
    s.runRecords = { ...s.runRecords, [runId]: { ...prev, telemetry } }
    writeNow(s)
  } catch { /* Sitzung weg: nichts zu merken */ }
}

/**
 * Welle 18: Zeilen eines schon gemerkten Laufs neu setzen (nach "Rueckgaengig" bzw. verworfenen Aenderungsbloecken).
 * Laeufe ohne Eintrag (aeltere Forge-Versionen) bleiben unberuehrt. true = geaendert.
 */
export function updateRunDiff(sessionId: string, runId: string, diff: DiffStat): boolean {
  let s: Session
  try {
    s = getSession(sessionId)
  } catch {
    return false
  }
  const prev = s.runRecords?.[runId]
  if (!prev) return false
  const added = count(diff.added)
  const removed = count(diff.removed)
  if (prev.added === added && prev.removed === removed) return false
  s.runRecords = { ...s.runRecords, [runId]: { ...prev, added, removed } }
  writeNow(s)
  return true
}
