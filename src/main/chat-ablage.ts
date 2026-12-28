// Welle 74: Ablage eines Chats auf der Platte. <id>.json bleibt die vollstaendige Fassung (aeltere Forge-Versionen, Datensicherung und
// Suche lesen sie weiter). Was seither dazukam, steht zeilenweise in <id>.jsonl daneben: je Aenderung EINE angehaengte Zeile statt die ganze
// Datei neu zu schreiben (20-MB-Chat: rund 80 ms Stillstand je Nachricht -> unter 1 ms). In ruhigen Momenten, vor der Sicherung und beim
// Beenden wird beides zu einer Datei zusammengefasst (sessions.ts).
// Absturz oder Stromausfall: eine halb geschriebene letzte Zeile wird beim Lesen uebergangen, alles davor gilt. Das Zusammenfassen schreibt
// erst die neue Datei fertig auf die Platte (fsync), tauscht sie aus und loescht dann die Zeilen-Datei. Reisst es dazwischen ab oder laesst
// sie sich nicht loeschen (Windows: ein anderes Programm hat sie gerade offen), erkennt das Lesen das an der Kennung: Jede Zeilen-Datei traegt
// eine zufaellige in der Kopfzeile, und die .json nennt die, deren Zeilen sie schon enthaelt (zeilenDrin). Kein Electron.
import { appendFileSync, closeSync, fsync, openSync, readFileSync, statSync, truncateSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import type { ChatMessage, Session, SessionRunRecord } from '../core/types'
import { renameOverSync, tmpName, writeFileAtomicSync } from '../core/fs-atomic'

/** Zeilen-Datei zu <id>.json. Endet nicht auf .json: Wer nur Chats zaehlt oder liest, sieht sie nicht. */
export const zeilenPfad = (path: string): string => path.replace(/\.json$/i, '') + '.jsonl'

/** Eine Aenderung. Reihenfolge beim Einspielen: kuerzen, ersetzen, anhaengen, Felder setzen/entfernen, Laeufe setzen/entfernen. */
export interface Aenderung {
  /** Verlauf auf so viele Nachrichten kuerzen. */
  t?: number
  /** Nachrichten ersetzen (Stelle, Nachricht). */
  d?: [number, ChatMessage][]
  /** Nachrichten anhaengen. */
  m?: ChatMessage[]
  /** Felder des Chats setzen / entfernen. */
  f?: Record<string, unknown>
  x?: string[]
  /** Lauf-Eintraege (runRecords) setzen / entfernen. */
  r?: Record<string, SessionRunRecord>
  y?: string[]
}
/** Kopfzeile: zu welchem Stand der .json die Zeilen gehoeren (Zahl der Nachrichten, updatedAt) und die Kennung dieser Zeilen-Datei. */
interface Kopf { forge: 'chat-zeilen'; v: 1; n: number; u: number; k?: string }
/** Zeilen-Dateien aus den ersten Fassungen haben noch keine Kennung: dann gilt der Stand, zu dem sie gehoeren. */
const kennungVon = (k: Kopf): string => (typeof k.k === 'string' && k.k ? k.k : `${k.n}-${k.u}`)

/** Mehr ersetzte Nachrichten auf einmal: dann lieber die ganze Datei. */
const ERSETZEN_MAX = 50

const liste = (s: Session): ChatMessage[] => (Array.isArray(s.messages) ? s.messages : [])

/** Woran die Kopfzeile den Stand der .json erkennt. */
export const basisVon = (s: Session): { n: number; u: number } => ({ n: liste(s).length, u: s.updatedAt })

/** Festgehaltener Stand zum Vergleichen. Nachrichten und Objekte werden im Chat nie veraendert, nur ersetzt - Verweise genuegen. */
export const standVon = (s: Session): Session => ({ ...s, messages: liste(s).slice(), ...(s.runRecords ? { runRecords: { ...s.runRecords } } : {}) })

/** Was hat sich geaendert? null = nichts, 'alles' = nicht als Zeile ausdrueckbar (ganze Datei schreiben). */
export function unterschied(alt: Session, neu: Session): Aenderung | null | 'alles' {
  if (!Array.isArray(alt.messages) || !Array.isArray(neu.messages)) return 'alles'
  const o: Aenderung = {}
  const a = alt.messages, b = neu.messages, d: [number, ChatMessage][] = []
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    d.push([i, b[i]])
    if (d.length > ERSETZEN_MAX) return 'alles'
  }
  if (b.length < a.length) o.t = b.length
  if (d.length) o.d = d
  if (b.length > a.length) o.m = b.slice(a.length)
  const A = alt as unknown as Record<string, unknown>, B = neu as unknown as Record<string, unknown>
  const f: Record<string, unknown> = {}, x: string[] = []
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (k === 'messages' || k === 'runRecords' || A[k] === B[k]) continue
    if (B[k] === undefined) x.push(k)
    else if (typeof B[k] !== 'object' || JSON.stringify(A[k]) !== JSON.stringify(B[k])) f[k] = B[k]
  }
  if (Object.keys(f).length) o.f = f
  const ra = alt.runRecords ?? {}, rb = neu.runRecords ?? {}
  const r: Record<string, SessionRunRecord> = {}, y: string[] = []
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (ra[k] === rb[k]) continue
    if (rb[k] === undefined) y.push(k)
    else r[k] = rb[k]
  }
  if (Object.keys(r).length) o.r = r
  if (y.length) o.y = y
  if (x.length) o.x = x
  return Object.keys(o).length ? o : null
}

function einspielen(s: Session, o: Aenderung): void {
  if (typeof o.t === 'number') s.messages = s.messages.slice(0, o.t)
  for (const [i, m] of o.d ?? []) if (i < s.messages.length) s.messages[i] = m
  for (const m of o.m ?? []) s.messages.push(m)
  if (o.f) Object.assign(s, o.f)
  for (const k of o.x ?? []) delete (s as unknown as Record<string, unknown>)[k]
  if (o.r || o.y) {
    const recs = { ...(s.runRecords ?? {}), ...(o.r ?? {}) }
    for (const k of o.y ?? []) delete recs[k]
    s.runRecords = recs
  }
}

const istKopf = (k: unknown): k is Kopf => !!k && typeof k === 'object' && (k as Kopf).forge === 'chat-zeilen' && (k as Kopf).v === 1 && Number.isInteger((k as Kopf).n)
const gleicheNachricht = (a: ChatMessage, b: ChatMessage): boolean => a.createdAt === b.createdAt && a.role === b.role && JSON.stringify(a) === JSON.stringify(b)

/**
 * Zeilen in den Chat aus der .json einspielen. drin = Kennung der Zeilen, die die .json schon enthaelt: sind es diese, passiert nichts
 * (enthalten). ganz = false: es blieb etwas liegen (abgerissene Zeile, fremder Stand) - vor dem naechsten Anhaengen erst zusammenfassen.
 * Passt die Kopfzeile sonst nicht zur .json, hat eine aeltere Forge-Version nach einem Absturz weitergeschrieben - dann kommen die fehlenden
 * Nachrichten an ihre alte Stelle.
 */
export function zeilenEinspielen(s: Session, text: string, drin?: string): { ganz: boolean; kennung?: string; enthalten?: boolean } {
  const zeilen = text.split('\n')
  let ganz = zeilen.at(-1) === '' // jede Zeile endet mit einem Umbruch
  const ops: Aenderung[] = []
  let kopf: Kopf | null = null
  for (const z of zeilen) {
    if (!z) continue
    let o: unknown
    try { o = JSON.parse(z) } catch { ganz = false; break }
    if (!kopf) { if (!istKopf(o)) return { ganz: false }; kopf = o } else ops.push(o as Aenderung)
  }
  if (!kopf) return { ganz }
  const kennung = kennungVon(kopf)
  if (drin === kennung) return { ganz: false, kennung, enthalten: true }
  if (!ops.length) return { ganz, kennung }
  if (!Array.isArray(s.messages)) return { ganz: false, kennung }
  if (s.messages.length === kopf.n && s.updatedAt === kopf.u) {
    for (const o of ops) einspielen(s, o)
    return { ganz, kennung }
  }
  const neu = ops.flatMap((o) => o.m ?? [])
  if (s.messages.length >= kopf.n) {
    const da = s.messages.slice(kopf.n)
    const fehlt = neu.filter((m) => !da.some((x) => gleicheNachricht(x, m)))
    if (fehlt.length) s.messages.splice(kopf.n, 0, ...fehlt)
  }
  return { ganz: false, kennung }
}

export interface Gelesen {
  s: Session
  /** Stand der .json beim Lesen. */
  mtimeMs: number
  size: number
  /** Groesse der Zeilen-Datei (0 = keine). */
  zeilen: number
  ganz: boolean
  /** Kennung der Zeilen-Datei. enthalten: alles daraus steht schon in der .json, sie muss nur noch weg. */
  kennung?: string
  enthalten: boolean
  /** Stand der .json allein (gehoert in die Kopfzeile neuer Zeilen). */
  basis: { n: number; u: number }
  /** Rohtext (fuer die Suche nach Bild-Verweisen). */
  text: string
}

/** Groesse der Zeilen-Datei, 0 = keine. */
export function zeilenGroesse(path: string): number {
  try { return statSync(zeilenPfad(path)).size } catch { return 0 }
}

/** Chat lesen (.json samt Zeilen). Wirft, wenn die .json fehlt oder kaputt ist. */
export function leseChat(path: string): Gelesen {
  const st = statSync(path)
  let text = readFileSync(path, 'utf8')
  const { zeilenDrin: drin, ...s } = JSON.parse(text) as Session & { zeilenDrin?: string }
  const basis = basisVon(s)
  let z = ''
  try { z = readFileSync(zeilenPfad(path), 'utf8') } catch { /* keine Zeilen */ }
  const e = z ? zeilenEinspielen(s, z, drin) : { ganz: true }
  if (z) text += z
  return { s, mtimeMs: st.mtimeMs, size: st.size, zeilen: Buffer.byteLength(z), ganz: e.ganz, kennung: e.kennung, enthalten: e.enthalten === true, basis, text }
}

/** Zeile(n) anhaengen; beim ersten Mal mit Kopfzeile fuer den Stand der .json und neuer Kennung. Liefert die geschriebenen Bytes. */
export function haengeAn(path: string, basis: { n: number; u: number } | null, o: Aenderung): { bytes: number; text: string; kennung?: string } {
  const kopf: Kopf | null = basis ? { forge: 'chat-zeilen', v: 1, n: basis.n, u: basis.u, k: randomUUID() } : null
  const text = `${kopf ? JSON.stringify(kopf) + '\n' : ''}${JSON.stringify(o)}\n`
  appendFileSync(zeilenPfad(path), text, 'utf8')
  aufPlatte(zeilenPfad(path))
  return { bytes: Buffer.byteLength(text), text, kennung: kopf?.k }
}

// ---- Stromausfall: angehaengte Zeilen spaetestens nach 1 s wirklich auf die Platte - im Hintergrund, der Hauptprozess wartet nie ----
const FSYNC_MS = 1000
const offen = new Map<string, ReturnType<typeof setTimeout>>()
function aufPlatte(p: string): void {
  if (offen.has(p)) return
  const t = setTimeout(() => {
    offen.delete(p)
    let fd: number
    try { fd = openSync(p, 'r+') } catch { return } // schon zusammengefasst
    fsync(fd, () => { try { closeSync(fd) } catch { /* egal */ } })
  }, FSYNC_MS)
  t.unref?.()
  offen.set(p, t)
}

/** Der ganze Chat als JSON, in Stuecken: Angaben zuerst, je Nachricht eine Zeile. drin = Kennung der Zeilen-Datei, deren Zeilen er enthaelt. */
export function* chatStuecke(s: Session, drin?: string): Generator<string> {
  const { messages, ...rest } = s
  const kopf = JSON.stringify(drin ? { ...rest, zeilenDrin: drin } : rest)
  yield `${kopf.slice(0, -1)}${kopf.length > 2 ? ',' : ''}"messages":[`
  let i = 0
  for (const m of Array.isArray(messages) ? messages : []) yield `${i++ ? ',' : ''}\n${JSON.stringify(m) ?? 'null'}`
  yield '\n]}\n'
}

/** Kennung der Zeilen-Datei, die gerade neben der .json liegt (aus der Kopfzeile); undefined = keine oder unlesbar. */
function kennungAufPlatte(path: string): string | undefined {
  let z: string
  try { z = readFileSync(zeilenPfad(path), 'utf8') } catch { return undefined }
  try { const k: unknown = JSON.parse(z.slice(0, z.indexOf('\n'))); return istKopf(k) ? kennungVon(k) : undefined } catch { return undefined }
}

/** Zeilen-Datei loswerden (alles daraus steht in der .json). Haelt sie jemand offen, wenigstens leeren. false = sie liegt noch da. */
export function zeilenWeg(path: string): boolean {
  const p = zeilenPfad(path)
  try { unlinkSync(p); return true } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true }
  try { truncateSync(p, 0); return true } catch { return false }
}

/**
 * Ganze Datei jetzt schreiben (atomar, fsync), danach sind die Zeilen ueberfluessig. kennung = die der Zeilen-Datei, wenn bekannt.
 * weg = false: sie liess sich nicht loeschen - bis das klappt, darf nichts mehr angehaengt werden.
 */
export function schreibeGanz(path: string, s: Session, kennung = kennungAufPlatte(path)): { text: string; weg: boolean } {
  let text = ''
  for (const t of chatStuecke(s, kennung)) text += t
  writeFileAtomicSync(path, text, { flush: true })
  return { text, weg: zeilenWeg(path) }
}

/**
 * Dasselbe ohne Stillstand: in Haeppchen schreiben, dazwischen kommt der Hauptprozess dran. gilt() = false (inzwischen hat sich der Chat
 * geaendert): verwerfen, .json und Zeilen bleiben, wie sie sind. fertig() laeuft im selben Zug wie der Austausch - dazwischen kann niemand
 * etwas anhaengen, das dann zu keiner der beiden Dateien gehoerte. weg wie bei schreibeGanz.
 */
export async function schreibeRuhig(path: string, s: Session, gilt: () => boolean, fertig: (weg: boolean) => void = () => undefined, haeppchen = 256 * 1024, kennung = kennungAufPlatte(path)): Promise<boolean> {
  const tmp = tmpName(path)
  const weg = (): false => { try { unlinkSync(tmp) } catch { /* nie angelegt */ } return false }
  const fh = await open(tmp, 'w')
  try {
    let puffer = ''
    for (const t of chatStuecke(s, kennung)) {
      puffer += t
      if (puffer.length < haeppchen) continue
      await fh.writeFile(puffer, 'utf8')
      puffer = ''
      if (!gilt()) break
    }
    if (gilt()) { await fh.writeFile(puffer, 'utf8'); await fh.sync() }
  } catch (e) {
    weg()
    throw e
  } finally {
    await fh.close().catch(() => undefined)
  }
  if (!gilt()) return weg()
  renameOverSync(tmp, path)
  fertig(zeilenWeg(path))
  return true
}
