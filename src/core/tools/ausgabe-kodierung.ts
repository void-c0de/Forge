// Welle 91: Befehls-Ausgabe unter Windows richtig lesen.
//
// Unter Windows schreiben Programme in drei Kodierungen in eine Leitung: UTF-8 (node, git, neues Python), die OEM-Kodierung der
// Konsole (cmd selbst: dir, echo, Fehlermeldungen; deutsch 850, englisch 437) und die Windows-Kodierung des Rechners (ältere
// Programme; deutsch und englisch 1252). OEM und 1252 sind verschieden: „ö“ ist dort 0x94, hier 0xF6. Forge las bisher alles als
// UTF-8 - Umlaute kamen als Ersatzzeichen beim Modell an.
//
// Weg: Die Befehle laufen unverändert (kein „chcp 65001“ davor: das wäre ein zweites Programm vor jedem Befehl, stellt die
// Kodierung für alle Kindprozesse und für Stapeldateien um und änderte damit, was fremde Programme schreiben und wie cmd .bat-Dateien
// liest). Stattdessen entscheidet Forge beim Lesen, Zeile für Zeile: Gültiges UTF-8 bleibt UTF-8. Sonst wird die Zeile mit der
// OEM- und der Windows-Kodierung des Rechners gelesen, und es gewinnt die Lesart, die Wörter ergibt (reine Funktion `dekodiere`).
// Außerhalb von Windows ändert sich nichts.
import { execFileSync } from 'node:child_process'
import { isUtf8 } from 'node:buffer'
import { isWindows, windowsSystemTool } from '../platform'

/** Kodierungen des Rechners: OEM (Konsole, cmd) und ANSI (ältere Windows-Programme). 65001 = UTF-8. */
export interface Seiten {
  oem: number
  ansi: number
}

// Obere Hälfte (0x80-0xFF) der eingebauten Kodierungen; \ufffd = nicht belegt. Andere Seiten: siehe tabelle().
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'
const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0'
const CP858 = CP850.replace('ı', '€')
const CP1252_80 = '€\ufffd‚ƒ„…†‡ˆ‰Š‹Œ\ufffdŽ\ufffd\ufffd‘’“”•–—˜™š›œ\ufffdžŸ'
const CP1252 = CP1252_80 + Array.from({ length: 96 }, (_, i) => String.fromCharCode(0xa0 + i)).join('')

/** Tabelle zu einer Kodierung. Unbekannte OEM-Seiten zählen wie 850, unbekannte Windows-Seiten wie 1252 (west-europäisch). */
function tabelle(seite: number, art: 'oem' | 'ansi'): string {
  if (seite === 437) return CP437
  if (seite === 850) return CP850
  if (seite === 858) return CP858
  if (seite === 1252) return CP1252
  return art === 'oem' ? CP850 : CP1252
}

function mitTabelle(b: Buffer, t: string): string {
  let s = ''
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!
    s += x < 0x80 ? String.fromCharCode(x) : t[x - 0x80]
  }
  return s
}

/** Häufige Zeichen in deutschen und west-europäischen Texten: zählen mehr als seltene Buchstaben wie õ oder Ž. */
const HAEUFIG = new Set('äöüÄÖÜßéèêàáâçñíóúôîûë€')
const WORT = /\p{L}+/gu
const BUCHSTABE = /\p{L}/u
/** Zeichen, die auch für sich allein in Texten stehen. */
const UEBLICHES_ZEICHEN = new Set('°±§')
/** Zeichen, die zwischen zwei Buchstaben üblich sind (it’s, A–B). */
const IM_WORT = new Set('’‘–—·')
const rahmen = (c: string | undefined): boolean => c !== undefined && c >= '\u2500' && c <= '\u257f'

/**
 * Wie gut ergibt diese Lesart Wörter? Gezählt werden nur Zeichen aus der oberen Hälfte (die untere ist in allen Kodierungen gleich):
 * Buchstaben in einem Wort mit üblicher Schreibung (klein, GROSS oder Großer Anfang) zählen, Buchstaben in einem Wort mit wilder
 * Schreibung („ÃÄÄÄsrc“ statt „├───src“) sprechen dagegen. Gegenprobe Welle 91: Ein nicht belegtes Byte schließt die Lesart aus
 * (0x81 ist in der OEM-Kodierung „ü“, in Windows-1252 gibt es das Byte nicht); Rahmenlinien aus mindestens zwei Zeichen zählen
 * („└───SRC“ wäre sonst „ÀÄÄÄSRC“); ein Sonderzeichen mitten im Wort („gr÷▀e“ statt „größe“) spricht dagegen; ein einzelner
 * Buchstabe für sich zählt wenig.
 */
function punkte(b: Buffer, text: string): number {
  let p = 0
  for (const m of text.matchAll(WORT)) {
    const w = m[0]
    const rest = w.slice(1)
    const ueblich = rest === rest.toLowerCase() || w === w.toUpperCase()
    for (let i = 0; i < w.length; i++) {
      if (b[m.index + i]! < 0x80) continue
      p += !ueblich ? -1 : w.length === 1 ? (HAEUFIG.has(w) ? 1 : 0) : HAEUFIG.has(w[i]!) ? 3 : 2
    }
  }
  for (let i = 0; i < b.length; i++) {
    if (b[i]! < 0x80) continue
    const c = text[i]!
    if (c === '\ufffd') p -= 1000
    else if (c === '€') p += 3
    else if (UEBLICHES_ZEICHEN.has(c)) p += 1
    else if (rahmen(c)) { if (rahmen(text[i - 1]) || rahmen(text[i + 1])) p += 4 }
    else if (!BUCHSTABE.test(c) && !IM_WORT.has(c)) {
      // Sonderzeichen: steht die Folge solcher Zeichen zwischen zwei Buchstaben?
      const sonder = (k: number): boolean => k >= 0 && k < b.length && b[k]! >= 0x80 && !BUCHSTABE.test(text[k]!) && !rahmen(text[k])
      let l = i - 1
      while (sonder(l)) l--
      let r = i + 1
      while (sonder(r)) r++
      if (l >= 0 && r < b.length && BUCHSTABE.test(text[l]!) && BUCHSTABE.test(text[r]!)) p -= 2
    }
  }
  return p
}

/** Länge der UTF-8-Folge, die bei i beginnt (0 = keine gültige Folge); unvollständig am Ende zählt als ungültig. */
function folge(b: Buffer, i: number): number {
  const x = b[i]!
  const n = x >= 0xc2 && x <= 0xdf ? 2 : x >= 0xe0 && x <= 0xef ? 3 : x >= 0xf0 && x <= 0xf4 ? 4 : 0
  if (!n || i + n > b.length) return 0
  return isUtf8(b.subarray(i, i + n)) ? n : 0
}

interface Zustand {
  /** Zuletzt gewählte alte Kodierung - entscheidet bei Gleichstand (eine Ausgabe wechselt selten mitten drin). */
  zuletzt?: number
}

/** Eine Zeile, die kein gültiges UTF-8 ist. */
function alteZeile(b: Buffer, seiten: Seiten, z: Zustand): string {
  // Überwiegend UTF-8 mit einzelnen kaputten Bytes: UTF-8 behalten (ein Ersatzzeichen statt einer ganzen Zeile Müll)
  let gut = 0
  let schlecht = 0
  for (let i = 0; i < b.length; ) {
    if (b[i]! < 0x80) { i++; continue }
    const n = folge(b, i)
    if (n) { gut++; i += n } else { schlecht++; i++ }
  }
  if (gut > schlecht) return b.toString('utf8')
  const wahl: { seite: number; text: string; p: number }[] = []
  for (const art of ['oem', 'ansi'] as const) {
    const seite = seiten[art]
    if (seite === 65001 || wahl.some((w) => w.seite === seite)) continue
    const text = mitTabelle(b, tabelle(seite, art))
    wahl.push({ seite, text, p: punkte(b, text) })
  }
  if (!wahl.length) return b.toString('utf8') // der Rechner steht ganz auf UTF-8: nichts umdeuten
  let best = wahl[0]!
  for (const w of wahl.slice(1)) if (w.p > best.p || (w.p === best.p && w.seite === z.zuletzt)) best = w
  z.zuletzt = best.seite
  return best.text
}

function lies(b: Buffer, seiten: Seiten | null, z: Zustand): string {
  if (!seiten || isUtf8(b)) return b.toString('utf8')
  let s = ''
  for (let von = 0; von < b.length; ) {
    const nl = b.indexOf(0x0a, von)
    const bis = nl < 0 ? b.length : nl + 1
    const zeile = b.subarray(von, bis)
    s += isUtf8(zeile) ? zeile.toString('utf8') : alteZeile(zeile, seiten, z)
    von = bis
  }
  return s
}

/**
 * Bytes einer Befehls-Ausgabe zu Text. seiten = null (Linux, macOS): UTF-8 wie bisher. Sonst je Zeile: gültiges UTF-8 bleibt,
 * alles andere wird mit der OEM- oder der Windows-Kodierung gelesen - je nachdem, was Wörter ergibt; bei Gleichstand OEM (cmd).
 */
export function dekodiere(b: Buffer, seiten: Seiten | null): string {
  return lies(b, seiten, {})
}

/** So viele Bytes am Ende von b sind der Anfang eines UTF-8-Zeichens, dessen Rest noch fehlt (0-3). */
export function offenesEnde(b: Buffer): number {
  for (let k = 1; k <= 3 && k <= b.length; k++) {
    const x = b[b.length - k]!
    if (x < 0x80) return 0
    if (x >= 0xc0) {
      const n = x >= 0xf0 && x <= 0xf4 ? 4 : x >= 0xe0 && x <= 0xef ? 3 : x >= 0xc2 && x <= 0xdf ? 2 : 0
      return n > k ? k : 0
    }
  }
  return 0
}

/**
 * Ausgabe, die in Blöcken kommt: Ein Zeichen, das über zwei Blöcke verteilt ist, wird erst mit seinem Rest gelesen (höchstens
 * 3 Bytes warten). ende() liefert, was noch wartet. seiten wird erst gefragt, wenn ein Block kein gültiges UTF-8 ist.
 */
export function ausgabeLeser(seiten: () => Seiten | null = systemSeiten): { lies: (b: Buffer) => string; ende: () => string } {
  let wartet: Buffer | null = null
  const z: Zustand = {}
  const text = (b: Buffer): string => (isUtf8(b) ? b.toString('utf8') : lies(b, seiten(), z))
  return {
    lies(b) {
      const alles = wartet ? Buffer.concat([wartet, b]) : b
      const n = offenesEnde(alles)
      wartet = n ? Buffer.from(alles.subarray(alles.length - n)) : null
      return n === alles.length ? '' : text(n ? alles.subarray(0, alles.length - n) : alles)
    },
    ende() {
      const rest = wartet
      wartet = null
      return rest ? text(rest) : ''
    }
  }
}

/** Liest OEMCP und ACP aus der Ausgabe von „reg query HKLM\SYSTEM\CurrentControlSet\Control\Nls\CodePage“. null = nicht gefunden. */
export function seitenAusRegistry(text: string): Seiten | null {
  const wert = (name: string): number => Number(new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(\\d+)\\s*$`, 'mi').exec(text)?.[1] ?? 0)
  const oem = wert('OEMCP')
  const ansi = wert('ACP')
  return oem && ansi ? { oem, ansi } : null
}

let gemerkt: Seiten | null | undefined

/**
 * Kodierungen dieses Rechners; null außerhalb von Windows. Wird erst gebraucht, wenn eine Ausgabe kein gültiges UTF-8 ist - dann
 * einmal aus der Registry gelesen (nur lesen, voller Pfad zu reg.exe) und gemerkt. Schlägt das fehl: 850 und 1252.
 */
export function systemSeiten(): Seiten | null {
  if (gemerkt !== undefined) return gemerkt
  if (!isWindows()) return (gemerkt = null)
  let s: Seiten | null = null
  try {
    s = seitenAusRegistry(execFileSync(windowsSystemTool('reg'), ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage'], { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    /* Registry nicht lesbar: Standard unten */
  }
  return (gemerkt = s ?? { oem: 850, ansi: 1252 })
}

/**
 * Python (vor 3.15) schreibt unter Windows in der Windows-Kodierung in eine Leitung und bricht bei Zeichen ab, die es dort nicht gibt
 * (€ in manchen Kodierungen, ✓, Emoji). PYTHONIOENCODING=utf-8 stellt nur Ein- und Ausgabe um. PYTHONUTF8=1 setzt Forge bewusst
 * nicht: es änderte auch, wie Skripte des Benutzers ihre eigenen Dateien lesen. Hat der Benutzer selbst etwas dazu gesetzt
 * (PYTHONIOENCODING, PYTHONUTF8, PYTHONLEGACYWINDOWSSTDIO), bleibt die Umgebung, wie sie ist (dasselbe Objekt zurück).
 */
export function pythonUmgebung<T extends Record<string, string | undefined>>(env: T, win: boolean = isWindows()): T {
  if (!win) return env
  const eigen = new Set(['PYTHONIOENCODING', 'PYTHONUTF8', 'PYTHONLEGACYWINDOWSSTDIO'])
  for (const k of Object.keys(env)) if (eigen.has(k.toUpperCase()) && env[k] !== undefined && env[k] !== '') return env
  return { ...env, PYTHONIOENCODING: 'utf-8' }
}
