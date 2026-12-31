// Welle 86: Textdateien verlustfrei lesen und zurueckschreiben. Bisher las Forge jede Datei als UTF-8 und schrieb sie ganz zurueck -
// eine kleine Aenderung an einer alten Windows-Datei machte so aus jedem Umlaut der Datei ein Ersatzzeichen.
// Jetzt gilt: Die Datei wird in IHRER Kodierung gelesen (UTF-8 mit/ohne BOM, UTF-16 LE/BE, sonst Windows-1252) und genau so
// zurueckgeschrieben. Erkannt ist eine Kodierung nur, wenn Lesen + Schreiben wieder dieselben Bytes ergibt; sonst (Binaerdaten,
// kaputtes UTF-16) aendert Forge die Datei nicht.
import { isUtf8 } from 'node:buffer'
import { readFile } from 'node:fs/promises'

export interface Kodierung {
  art: 'utf8' | 'utf16le' | 'utf16be' | 'cp1252'
  /** Datei beginnt mit einer Byte-Reihenfolge-Marke (BOM); sie gehoert nicht zum Text und bleibt erhalten. */
  bom: boolean
}
export const UTF8: Kodierung = { art: 'utf8', bom: false }

/** Fester Satz, wenn Forge eine Datei nicht verlustfrei schreiben kann. */
export const KEIN_TEXT = 'Datei ist nicht UTF-8 (auch nicht UTF-16 oder Windows-1252). Nichts geändert. Ändere sie mit einem Befehl, der Bytes erhält, oder frag den Benutzer.'
/** Fester Satz, wenn der neue Text ein Zeichen enthaelt, das es in Windows-1252 nicht gibt. */
export function nichtDarstellbar(zeichen: string): string {
  return `Datei ist als Windows-1252 gespeichert, das Zeichen „${zeichen}“ gibt es dort nicht. Nichts geändert. Schreibe ohne dieses Zeichen oder wandle die Datei vorher mit einem Befehl in UTF-8 um.`
}

// Windows-1252 = ISO-8859-1, nur die Bytes 0x80-0x9F sind anders belegt (fuenf davon gar nicht: sie bleiben ihr eigener Code).
const CP1252_80 = '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178'

function ausCp1252(buf: Buffer): string {
  return buf.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252_80[c.charCodeAt(0) - 0x80]!)
}

/** Erstes Zeichen, das es in Windows-1252 nicht gibt (null = alles darstellbar). */
function fremdFuerCp1252(text: string): string | null {
  for (const z of text) {
    const c = z.codePointAt(0)!
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff) || CP1252_80.includes(z)) continue
    return z
  }
  return null
}

function alsCp1252(text: string): Buffer {
  const buf = Buffer.alloc(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    buf[i] = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : 0x80 + CP1252_80.indexOf(text[i]!)
  }
  return buf
}

/** UTF-16 ohne BOM erkennen: (fast) jedes zweite Byte ist 0 - und zwar immer auf derselben Seite. */
function utf16OhneBom(buf: Buffer): 'utf16le' | 'utf16be' | null {
  if (buf.length < 2 || buf.length % 2) return null
  const n = Math.min(buf.length, 4096)
  let gerade = 0
  let ungerade = 0
  for (let i = 0; i < n; i++) if (buf[i] === 0) { if (i % 2) ungerade++; else gerade++ }
  if (ungerade >= n / 4 && gerade === 0) return 'utf16le'
  if (gerade >= n / 4 && ungerade === 0) return 'utf16be'
  return null
}

function rate(buf: Buffer): Kodierung | null {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return isUtf8(buf) ? { art: 'utf8', bom: true } : null
  // FF FE 00 00 waere UTF-32: kennt Forge nicht
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.length >= 4 && buf[2] === 0 && buf[3] === 0 ? null : { art: 'utf16le', bom: true }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { art: 'utf16be', bom: true }
  if (buf.includes(0)) {
    const art = utf16OhneBom(buf)
    if (art) return { art, bom: false }
    return isUtf8(buf) ? UTF8 : null // Nullbytes in sonst gueltigem UTF-8: wie bisher; sonst Binaerdaten
  }
  return isUtf8(buf) ? UTF8 : { art: 'cp1252', bom: false }
}

function lies(buf: Buffer, k: Kodierung): string {
  const roh = k.bom ? buf.subarray(k.art === 'utf8' ? 3 : 2) : buf
  if (k.art === 'utf8') return roh.toString('utf8')
  if (k.art === 'utf16le') return roh.toString('utf16le')
  if (k.art === 'utf16be') return Buffer.from(roh).swap16().toString('utf16le')
  return ausCp1252(roh)
}

/** Text in der Kodierung der Datei. Fehlertext (fester Satz), wenn ein Zeichen dort nicht darstellbar ist. */
export function kodiere(text: string, k: Kodierung): Buffer | string {
  if (k.bom && text.startsWith('\uFEFF')) text = text.slice(1) // die BOM setzt Forge selbst davor - nie doppelt
  let roh: Buffer
  if (k.art === 'cp1252') {
    const fremd = fremdFuerCp1252(text)
    if (fremd !== null) return nichtDarstellbar(fremd)
    roh = alsCp1252(text)
  } else if (k.art === 'utf8') roh = Buffer.from(text, 'utf8')
  else {
    roh = Buffer.from(text, 'utf16le')
    if (k.art === 'utf16be') roh.swap16()
  }
  if (!k.bom) return roh
  return Buffer.concat([Buffer.from(k.art === 'utf8' ? [0xef, 0xbb, 0xbf] : k.art === 'utf16le' ? [0xff, 0xfe] : [0xfe, 0xff]), roh])
}

/** Bytes -> Text samt Kodierung. null = nicht verlustfrei lesbar (Lesen + Schreiben ergaebe andere Bytes): nie zurueckschreiben. */
export function dekodiere(buf: Buffer): { text: string; kodierung: Kodierung } | null {
  const k = rate(buf)
  if (!k) return null
  if (k.art === 'utf16le' || k.art === 'utf16be') {
    if (buf.length % 2) return null
    const text = lies(buf, k)
    const zurueck = kodiere(text, k)
    return typeof zurueck !== 'string' && zurueck.equals(buf) ? { text, kodierung: k } : null
  }
  return { text: lies(buf, k), kodierung: k } // UTF-8 ist geprueft (isUtf8), Windows-1252 ist Byte fuer Byte umkehrbar
}

/** Datei als Text. kodierung null = kein verlustfrei lesbarer Text (text dann wie frueher als UTF-8 mit Ersatzzeichen, nur zum Zeigen). */
export async function leseTextDatei(abs: string): Promise<{ text: string; kodierung: Kodierung | null }> {
  const buf = await readFile(abs)
  return dekodiere(buf) ?? { text: buf.toString('utf8'), kodierung: null }
}

/** Nur der Text (fuer Vergleiche und Anzeigen, die nichts zurueckschreiben). */
export async function leseText(abs: string): Promise<string> {
  return (await leseTextDatei(abs)).text
}

/** Tatsachenzeile fuer read_file; '' bei gewoehnlichem UTF-8 (mit oder ohne BOM). */
export function kodierungsZeile(k: Kodierung | null): string {
  if (!k) return '(Datei ist kein Text in UTF-8, UTF-16 oder Windows-1252, vermutlich Binärdaten. Die Anzeige ist lückenhaft; edit_file, multi_edit und write_file ändern diese Datei nicht.)'
  if (k.art === 'utf8') return ''
  const name = k.art === 'cp1252' ? 'Windows-1252' : `UTF-16 (${k.art === 'utf16le' ? 'LE' : 'BE'}${k.bom ? '' : ', ohne BOM'})`
  return `(Datei ist als ${name} gespeichert, nicht als UTF-8. Änderungen schreibt Forge in derselben Kodierung zurück.)`
}
