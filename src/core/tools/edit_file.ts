import { readFile, writeFile } from 'node:fs/promises'
import type { ToolDefinition } from '../types'
import { orte, resolveForWrite, toRel } from './paths'
import { hashLines, hashText, splitLines } from './hash'
import { langOf, outlineOf } from '../context/outline'
import { findSymbolRange } from '../context/symbol-range'
import { dekodiere, kodiere, KEIN_TEXT, type Kodierung } from './datei-text'
import { eolsNachEdits, setzeZeilen, zerlegeZeilen } from '../zeilenenden'
import { fingerabdruck, wandere, type AnzeigeOrt, type ReadLedger, type Schritt } from '../context/read-ledger'
import { waehleStelle } from './zwei-stellen'

/** Welle 38: Suchradius (Zeilen nach oben/unten) fuer die automatische Korrektur verschobener Zeilennummern anhand expected_hash. */
export const FUZZY_HASH_WINDOW = 5
/** Welle 38: Kontextzeilen im selbstheilenden Ablehnungs-Ausschnitt. */
export const SELF_HEAL_PAD = 10
const SELF_HEAL_MAX_LINES = 60
/** Welle 87: Ausschnitt nach „old_text nicht gefunden“ - hoechstens so viele Zeilen. */
export const ANKER_MAX_ZEILEN = 12
/** Welle 87: Zeilen, die oefter als so oft in der Datei stehen, stimmen nicht mit ab (grosse Datendateien: sonst Sekunden Rechenzeit). */
const ANKER_MAX_ORTE = 1000
/** Welle 87: fester Satz, wenn new_content schon in der Datei steht. */
export const schonAngewandt = (start: number, end: number): string => `new_content steht schon in der Datei (Zeilen ${start}-${end}). Sieh nach, ob die Änderung schon drin ist.`

/**
 * Welle 87: Welche Stelle meint old_text? Jede Zeile von old_text, die (ohne Einrueckung) in der Datei steht, stimmt fuer die Startzeile, zu
 * der sie passt; die Startzeile mit den meisten Stimmen gewinnt (bei Gleichstand die erste). Vorher zaehlte nur das erste Vorkommen der ersten
 * Zeile - bei einer haeufigen ersten Zeile war das irgendeine Stelle. Ohne Stimme: wie bisher die erste Zeile, die den Text enthaelt.
 */
export function ankerPerAbstimmung(lines: string[], oldLines: string[]): { start: number; end: number } | null {
  const wo = new Map<string, number[]>()
  lines.forEach((l, i) => {
    const t = l.trim()
    if (!t) return
    const a = wo.get(t)
    if (a) a.push(i)
    else wo.set(t, [i])
  })
  const stimmen = new Map<number, number>()
  oldLines.forEach((l, k) => {
    const orte = wo.get(l.trim())
    if (!orte || orte.length > ANKER_MAX_ORTE) return // eine Zeile, die es tausendfach gibt, sagt nichts ueber die Stelle (und kostete nur Zeit)
    for (const j of orte) stimmen.set(j - k, (stimmen.get(j - k) ?? 0) + 1)
  })
  let best = -1
  let bestN = 0
  for (const [st, n] of stimmen) if (n > bestN || (n === bestN && st < best)) { best = st; bestN = n }
  if (bestN === 0) {
    const probe = oldLines.map((l) => l.trim()).find((l) => l.length >= 4)
    const idx = probe ? lines.findIndex((l) => l.includes(probe)) : -1
    return idx >= 0 ? { start: idx + 1, end: idx + 1 } : null
  }
  const start = Math.max(1, Math.min(lines.length, best + 1))
  return { start, end: Math.max(start, Math.min(lines.length, best + oldLines.length)) }
}

/** Welle 87: Steht new_content schon als Block in der Datei, und fehlt zugleich alles, was nur in old_text steht? Dann ist die Aenderung vermutlich drin. */
function schonDa(lines: string[], oldLines: string[], neu: string[]): { start: number; end: number } | null {
  const n = neu.map((l) => l.trimEnd())
  // eine Allerweltszeile („}“) sagt nichts
  if (!n.length || n.length > lines.length || n.join('').trim().length < 8) return null
  const neuSet = new Set(n.map((l) => l.trim()))
  const nurAlt = oldLines.map((l) => l.trim()).filter((l) => l && !neuSet.has(l))
  if (nurAlt.length) {
    const da = new Set(lines.map((l) => l.trim()))
    if (nurAlt.some((l) => da.has(l))) return null // etwas vom alten Text steht noch da
  }
  for (let i = 0; i <= lines.length - n.length; i++) {
    if (n.every((l, k) => lines[i + k]!.trimEnd() === l)) return { start: i + 1, end: i + n.length }
  }
  return null
}

/** Welle 87: Ausschnitt um start..end mit hoechstens ANKER_MAX_ZEILEN Zeilen (Bereich zuerst, der Rest ist Umgebung). */
export function ankerAusschnitt(lines: string[], start: number, end: number): { from: number; to: number; text: string } {
  const bis = Math.min(end, start + ANKER_MAX_ZEILEN - 1)
  const pad = Math.min(SELF_HEAL_PAD, Math.floor((ANKER_MAX_ZEILEN - (bis - start + 1)) / 2))
  return selfHealExcerpt(lines, start, bis, pad, ANKER_MAX_ZEILEN)
}

/** Sucht in +-window Zeilen um start..end nach genau EINEM Bereich gleicher Laenge mit passendem expected_hash. */
export function findFuzzyHashRange(
  lines: string[],
  start: number,
  end: number,
  expectedHash: string,
  window = FUZZY_HASH_WINDOW
): { start: number; end: number; delta: number } | null {
  const h = expectedHash.trim().toLowerCase()
  if (!h || end < start) return null
  const len = end - start + 1
  if (len < 1 || len > lines.length) return null
  const hits: { start: number; end: number; delta: number }[] = []
  for (let d = -window; d <= window; d++) {
    if (d === 0) continue
    const s2 = start + d
    const e2 = end + d
    if (s2 < 1 || e2 > lines.length) continue
    if (hashLines(lines.slice(s2 - 1, e2)) === h) hits.push({ start: s2, end: e2, delta: d })
  }
  return hits.length === 1 ? hits[0]! : null
}

/** Welle 89: Suche ueber die ganze Datei nur bis zu so vielen verglichenen Zeilen (Dateizeilen x Laenge) - darueber bleibt es beim alten Weg. */
const SUCH_BUDGET = 400_000

/** Welle 89: alle Stellen (1-basiert), an denen ein Fenster von len Zeilen die Pruefsumme hat. null = zu teuer. */
function fensterMit(lines: string[], len: number, hash: string): number[] | null {
  if (len < 1 || len > lines.length) return []
  const hits: number[] = []
  let arbeit = 0
  for (let i = 0; i + len <= lines.length; i++) {
    arbeit += len
    if (arbeit > SUCH_BUDGET) return null
    if (hashLines(lines.slice(i, i + len)) === hash) hits.push(i + 1)
  }
  return hits
}

/**
 * Welle 89: Nach einem fremden Eingriff - wo stehen die Zeilen start..end der Anzeige heute? Gesucht wird ihr Inhalt (Fingerabdruck je Zeile);
 * gibt es ihn mehrfach („}“, leere Zeile), entscheiden die Nachbarzeilen der Anzeige, Schritt fuer Schritt weiter aussen. Einfuegestelle
 * (end = start - 1): die Naht zwischen den Zeilen davor und danach. Ergebnis: alle Stellen, die uebrig bleiben (1-basiert, Beginn).
 * Wurde der Rand einer Stelle veraendert, bleibt es bei den mehreren Stellen (dann wird nicht verlegt).
 */
function ortePerInhalt(jetzt: Int32Array, a: AnzeigeOrt & { zeilen: Int32Array }, start: number, end: number): { orte: number[]; anOrt: boolean } {
  const len = end - start + 1
  const l = a.zeilen.length
  let arbeit = 0
  const passt = (p: number, k: number): boolean => {
    for (let i = -k; i < len + k; i++) {
      arbeit++
      const d = start - a.from + i
      if (d < 0 || d >= l) continue // ausserhalb der Anzeige: unbekannt
      const j = p - 1 + i
      if (j < 0 || j >= jetzt.length || jetzt[j] !== a.zeilen[d]) return false
    }
    return true
  }
  const k0 = len < 1 ? 1 : 0
  let orte: number[] = []
  for (let p = 1; p <= jetzt.length - len + 1; p++) if (passt(p, k0)) orte.push(p)
  const anOrt = orte.includes(start) // der Inhalt steht (auch) an der genannten Stelle
  // bei mehreren Stellen entscheiden die Nachbarzeilen
  // (viele gleiche Zeilen: nur bis SUCH_BUDGET Vergleiche - darueber bleibt es bei den mehreren Stellen)
  arbeit = 0
  for (let k = k0 + 1; orte.length > 1 && arbeit <= SUCH_BUDGET && (start - k >= a.from || end + k <= a.to); k++) {
    const enger = orte.filter((p) => passt(p, k))
    if (!enger.length) break // der Rand wurde veraendert: die Stellen von eben bleiben (mehrdeutig)
    orte = enger
  }
  return { orte, anOrt }
}

/** Welle 89: Stehen die JETZIGEN Zeilen start..end irgendwo in der Anzeige (koennte das Modell also sie meinen)? Einfuegestelle: im Zweifel ja. */
function inAnzeige(jetzt: Int32Array, zeilen: Int32Array, start: number, end: number): boolean {
  const len = end - start + 1
  if (len < 1) return true
  for (let i = 0; i + len <= zeilen.length; i++) {
    let gleich = true
    for (let k = 0; k < len && gleich; k++) gleich = zeilen[i + k] === jetzt[start - 1 + k]
    if (gleich) return true
  }
  return false
}

/** Welle 89: Was die Pruefsumme ueber die Stelle sagt. */
export type Ortung =
  | { art: 'belegt'; wiederholt?: true } // die genannten Nummern stimmen nachweislich (wiederholt: nach einer Nachfrage unveraendert noch einmal genannt)
  | { art: 'verlegt'; start: number; end: number; wiederholt?: true } // die gemeinten Zeilen stehen nachweislich woanders
  | { art: 'zweifel'; text: string; nochmal?: Stelle } // zwei Stellen koennen gemeint sein: ablehnen (nochmal: diese Stelle aendert derselbe Aufruf beim zweiten Mal - so steht es im Text)
  | { art: 'mehrdeutig'; text: string } // Pruefsumme passt auf mehrere andere Stellen: nicht „trotzdem bearbeiten“
  | { art: 'veraltet'; text: string } // Anzeige nach einem fremden Eingriff nicht mehr auffindbar: einmal zeigen statt „trotzdem bearbeiten“
  | { art: 'unbekannt' } // nichts zu sagen: wie bisher (Lesespeicher entscheidet)

/** Welle 89: kurzer Ausschnitt einer Stelle fuer die Ablehnung (Pruefsumme genau des Bereichs; Einfuegestelle: die Zeilen davor und danach). */
function stelle(lines: string[], start: number, end: number): string[] {
  const leer = end < start
  const von = leer ? Math.max(1, start - 1) : start
  const bis = leer ? Math.min(lines.length, start) : end
  if (bis < von) return ['(Datei ist leer)']
  const zeig = Math.min(bis, von + ANKER_MAX_ZEILEN - 1)
  const width = String(bis).length
  const out = [`hash(${von}-${bis})=${hashLines(lines.slice(von - 1, bis))}`]
  for (let n = von; n <= zeig; n++) out.push(`${String(n).padStart(width, '0')}|${lines[n - 1]}`)
  if (zeig < bis) out.push(`… (bis Zeile ${bis})`)
  return out
}
const bereich = (start: number, end: number): string => (end < start ? `vor Zeile ${start}` : `${start}-${end}`)

type Stelle = { start: number; end: number }
/**
 * Welle 89: fester Satz in der Nachfrage, an der Ueberschrift der Stelle, die ein unveraenderter zweiter Aufruf aendert (dann geht es ohne weitere
 * Nachfrage weiter). Steht dort und nicht in der langen ersten Zeile: lange Zeilen kuerzt die Werkzeug-Ausgabe.
 */
export const NOCHMAL = 'derselbe Aufruf noch einmal ändert diese Stelle'
/** Welle 89: fester Hinweis nach einem unveraendert wiederholten Aufruf. */
export const wiederholtHinweis = (o: Stelle): string => `unverändert wiederholt: geändert wie angekündigt ${o.end < o.start ? `vor Zeile ${o.start}` : `Zeilen ${o.start}-${o.end}`}`
/**
 * Welle 89: Ablehnung mit den moeglichen Stellen. k = wohin die Zeilen der Anzeige gewandert sind, m = was die Nummern im Stand von heute bzw.
 * (bei Aenderungen aus derselben Antwort) im Stand vor dieser Antwort treffen. Ist es dieselbe Stelle, wurden die gemeinten Zeilen selbst geaendert.
 */
function zweifel(lines: string[], expected: string, a: AnzeigeOrt, start: number, end: number, k: Stelle, m: Stelle, eherK = false): Ortung {
  const kopf = `expected_hash ${expected} stammt aus der Anzeige der Zeilen ${a.from}-${a.to}`
  if (k.start === m.start && k.end === m.end) {
    return { art: 'zweifel', text: [`${kopf}; was dort ${bereich(start, end)} war, wurde seitdem geändert. Nichts geändert – wiederhole mit Zeilennummern und hash der Stelle, wie sie jetzt ist:`, ...stelle(lines, k.start, k.end)].join('\n') }
  }
  const heute = m.start === start && m.end === end
  return {
    art: 'zweifel',
    ...(heute ? { nochmal: eherK ? k : m } : {}),
    text: [
      `${kopf}; seitdem haben sich Zeilen verschoben, „${bereich(start, end)}“ kann zwei Stellen meinen. Nichts geändert – wiederhole mit Zeilennummern und hash der gemeinten Stelle.`,
      `Stelle 1 – was damals ${bereich(start, end)} war, jetzt ${bereich(k.start, k.end)}${heute && eherK ? ` (${NOCHMAL})` : ''}:`,
      ...stelle(lines, k.start, k.end),
      heute ? `Stelle 2 – was jetzt ${bereich(start, end)} ist${eherK ? '' : ` (${NOCHMAL})`}:` : `Stelle 2 – was vor dieser Antwort ${bereich(start, end)} war, jetzt ${bereich(m.start, m.end)}:`,
      ...stelle(lines, m.start, m.end)
    ].join('\n')
  }
}

/** Welle 89: Wohin sind die Zeilen start..end (Einfuegestelle: end = start - 1) durch die Schritte gewandert? von..bis = Rand der Anzeige in denselben Nummern. */
function gewandert(s: readonly Schritt[], start: number, end: number, von: number, bis: number): Stelle & { ganz: boolean } {
  if (end >= start) {
    const bs = wandere(s, start, 'anfang').n
    let ganz = true
    for (let n = start; n <= end && ganz; n++) {
      const w = wandere(s, n, 'anfang')
      ganz = w.ganz && w.n === bs + (n - start)
    }
    return { start: bs, end: Math.max(wandere(s, end, 'ende').n, bs - 1), ganz }
  }
  if (start <= bis) {
    const w = wandere(s, start, 'anfang')
    let ganz = w.ganz
    if (ganz && start > von) {
      const v = wandere(s, start - 1, 'ende')
      ganz = v.ganz && v.n === w.n - 1
    }
    return { start: w.n, end: w.n - 1, ganz }
  }
  const v = wandere(s, bis, 'ende')
  return { start: v.n + 1, end: v.n, ganz: v.ganz }
}

/**
 * Welle 89: Wo stehen die Zeilen, die das Modell mit start..end und expected_hash meint? Die Pruefsumme ist die des Bereichs selbst oder die einer
 * Anzeige (read_file, Ausschnitt nach einer Aenderung), in der der Bereich liegt - dann gelten die Nummern jener Anzeige. Geraten wird nie:
 * sicher belegt, sicher verlegt, oder (zwei moegliche Stellen) abgelehnt. anzeige = Eintrag der Tabelle im Lese-Buch (fehlt = keiner).
 */
export function verorte(lines: string[], start: number, end: number, expected: string, anzeige: AnzeigeOrt | null, neu?: string[]): Ortung {
  const o = verorteRoh(lines, start, end, expected, anzeige, neu)
  // Nach einer Nachfrage derselbe Aufruf noch einmal (gleiche Nummern, gleiche Pruefsumme, gleicher Inhalt, Datei unveraendert): die Nachfrage hat
  // beide Stellen mit den Nummern von jetzt gezeigt und gesagt, welche dieser Aufruf beim zweiten Mal aendert - Stelle 2 (die genannten Nummern
  // im Stand von jetzt), ausser die Hinweise zeigen auf Stelle 1. Dieselbe Rechnung wie bei der Nachfrage, also dieselbe Stelle.
  if (o.art === 'zweifel' && o.nochmal && neu && anzeige?.gefragt?.includes(fingerabdruck(neu.join('\n')))) {
    return o.nochmal.start === start && o.nochmal.end === end ? { art: 'belegt', wiederholt: true } : { art: 'verlegt', start: o.nochmal.start, end: o.nochmal.end, wiederholt: true }
  }
  return o
}
function verorteRoh(lines: string[], start: number, end: number, expected: string, anzeige: AnzeigeOrt | null, neu?: string[]): Ortung {
  const len = end - start + 1
  // die genannten Nummern gibt es in der Datei von heute (sonst koennen nur die Nummern der Anzeige gemeint sein)
  const gibtEs = end <= lines.length && start <= lines.length + 1
  const passt = gibtEs && hashLines(lines.slice(start - 1, end)) === expected
  /** Beide Stellen ergeben dieselbe Datei (gleiche Nachbarzeilen wie „}“ / leer)? Dann gibt es nichts zu entscheiden. */
  const egal = (a: Stelle, b: Stelle): boolean => {
    if (!neu) return false
    const lo = Math.min(a.start, b.start)
    const hi = Math.max(a.end, b.end)
    const mit = (s: Stelle): string[] => [...lines.slice(lo - 1, s.start - 1), ...neu, ...lines.slice(s.end, hi)]
    const x = mit(a)
    const y = mit(b)
    return x.length === y.length && x.every((l, i) => l === y[i])
  }
  const hier: Stelle = { start, end }
  if (anzeige?.schritte) {
    // Seit der Anzeige gab es nur eigene Aenderungen: das Lese-Buch weiss genau, wohin jede Zeile gewandert ist (auch bei gleichen Zeilen wie „}“).
    // k: die Nummern sind die der Anzeige. m: das Modell hat die gemeldeten Verschiebungen selbst eingerechnet - das kann es nur fuer Aenderungen
    // aus frueheren Antworten; was in der laufenden Antwort schon geaendert wurde, kennt es noch nicht (mehrere Aufrufe in einer Antwort).
    const alle = anzeige.schritte
    const frueher = alle.slice(0, anzeige.neuAb)
    const runde = alle.slice(anzeige.neuAb)
    const k = gewandert(alle, start, end, anzeige.from, anzeige.to)
    const lo = wandere(frueher, anzeige.from, 'anfang').n
    const hi = wandere(frueher, anzeige.to, 'ende').n
    const m = gewandert(runde, start, end, lo, hi)
    const zeilenVorher = lines.length - runde.reduce((n, s) => n + s.newCount - (s.end - s.start + 1), 0)
    const mGibtEs = end <= zeilenVorher && start <= zeilenVorher + 1
    // m kommt nur in Frage, wenn die Nummern im Stand vor dieser Antwort in der (gewanderten) Anzeige liegen
    const mMoeglich = mGibtEs && (len < 1 ? start >= lo && start <= hi + 1 : start >= lo && end <= hi)
    const eineStelle = k.start === m.start && k.end === m.end
    if (eineStelle || !mMoeglich) {
      if (k.start === start && k.end === end) return k.ganz || passt ? { art: 'belegt' } : { art: 'unbekannt' }
      // Zwilling: an der genannten Nummer steht heute genau der Inhalt der Pruefsumme (gleiche Zeile wie „}“), die gezeigte Zeile ist aber
      // durch fruehere Antworten gewandert - beide koennen gemeint sein
      if (k.ganz && passt && !runde.length && !egal(k, hier)) return zweifel(lines, expected, anzeige, start, end, k, hier)
      if (k.ganz) return { art: 'verlegt', start: k.start, end: k.end }
    }
    if (!mGibtEs) return { art: 'unbekannt' }
    if (eineStelle) return zweifel(lines, expected, anzeige, start, end, k, m)
    const nimmM = (): Ortung => (m.start === start && m.end === end ? { art: 'belegt' } : { art: 'verlegt', start: m.start, end: m.end })
    if (egal(k, m)) return nimmM()
    // Zwei Stellen: entscheiden, wenn new_content deutlich zu einer gehoert (Inhalt, Umrandung) - sonst einmal nachfragen
    const wahl = neu ? waehleStelle(lines, neu, k, m) : null
    if (wahl?.sicher === 'a' && k.ganz) return k.start === start && k.end === end ? { art: 'belegt' } : { art: 'verlegt', start: k.start, end: k.end }
    if (wahl?.sicher === 'b') return nimmM()
    // Gegenprobe: die Ankuendigung folgt den Hinweisen auch, wenn Zeilen der Anzeige selbst geaendert wurden (k nicht ganz) - sie nennt die Stelle ja
    return zweifel(lines, expected, anzeige, start, end, k, m, wahl?.neigung === 'a')
  }
  let keinOrt = false
  let vieleOrte: Ortung | null = null
  if (anzeige?.zeilen && !anzeige.schritte) {
    // Etwas anderes (Befehl, Hook) hat die Datei veraendert: die gezeigten Zeilen nur am Inhalt wiederfinden
    const jetzt = Int32Array.from(lines, fingerabdruck)
    const { orte, anOrt } = ortePerInhalt(jetzt, { ...anzeige, zeilen: anzeige.zeilen }, start, end)
    if (orte.length === 1) {
      const bs = orte[0]!
      const be = bs + len - 1
      if (bs === start) return { art: 'belegt' }
      // die jetzigen Zeilen start..end kommen in der Anzeige gar nicht vor: dann koennen nur deren Nummern gemeint sein
      if (!gibtEs || !(anOrt || inAnzeige(jetzt, anzeige.zeilen, start, end))) return { art: 'verlegt', start: bs, end: be }
      return egal({ start: bs, end: be }, hier) ? { art: 'belegt' } : zweifel(lines, expected, anzeige, start, end, { start: bs, end: be }, hier)
    }
    if (anOrt) return { art: 'belegt' } // mehrere gleiche Stellen, die genannte ist eine davon: wie bisher
    if (orte.length > 1 && gibtEs && orte.every((p) => egal({ start: p, end: p + len - 1 }, hier))) return { art: 'belegt' } // jede dieser Stellen ergibt dieselbe Datei
    if (orte.length > 1 && gibtEs) {
      // erst noch der alte Weg (genau ein Treffer in +-5 Zeilen), dann ablehnen
      vieleOrte = { art: 'mehrdeutig', text: `expected_hash ${expected} stammt aus der Anzeige der Zeilen ${anzeige.from}-${anzeige.to}; was dort ${bereich(start, end)} war, steht jetzt an ${orte.length} Stellen (ab Zeile ${orte.slice(0, 5).join(', ')}${orte.length > 5 ? ', …' : ''}), aber nicht mehr dort. Nichts geändert.` }
    }
    keinOrt = orte.length === 0
  }
  if (passt) return { art: 'belegt' }
  // die Anzeige gibt es so nicht mehr (fremder Eingriff): die Nummern lassen sich nicht pruefen
  const veraltet = (): Ortung => (anzeige && keinOrt && gibtEs
    ? { art: 'veraltet', text: `expected_hash ${expected} stammt aus der Anzeige der Zeilen ${anzeige.from}-${anzeige.to}; die Datei wurde seitdem von anderer Seite verändert, was dort ${bereich(start, end)} war, steht nirgends mehr. Nichts geändert – sieh nach, ob ${bereich(start, end)} noch die gemeinte Stelle ist.` }
    : { art: 'unbekannt' })
  if (len < 1) return vieleOrte ?? veraltet()
  const nah = gibtEs ? findFuzzyHashRange(lines, start, end, expected) : null
  if (nah) return { art: 'verlegt', start: nah.start, end: nah.end }
  const orte = fensterMit(lines, len, expected)
  if (orte && orte.length === 1) return { art: 'verlegt', start: orte[0]!, end: orte[0]! + len - 1 }
  if (orte && orte.length > 1) {
    return gibtEs ? { art: 'mehrdeutig', text: `expected_hash ${expected} passt nicht zu den Zeilen ${start}-${end}, aber zu ${orte.length} anderen Stellen (ab Zeile ${orte.slice(0, 5).join(', ')}${orte.length > 5 ? ', …' : ''}). Nichts geändert.` } : { art: 'unbekannt' }
  }
  return vieleOrte ?? veraltet()
}

/** Welle 89: fester Hinweis nach einer verlegten Aenderung (auch von der Messlatte gezaehlt). */
export const verlegtHinweis = (start: number, o: { start: number; end: number }): string => {
  const d = o.start - start
  return `Bereich anhand expected_hash automatisch um ${d > 0 ? '+' : ''}${d} auf ${o.end < o.start ? `vor Zeile ${o.start}` : `Zeilen ${o.start}-${o.end}`} korrigiert`
}
/** Welle 89: fester Hinweis, wenn trotz unpassender Pruefsumme geaendert wurde (Datei seit dem Lesen unveraendert). */
export const hashPassteNicht = (expected: string, actual: string): string =>
  `Hinweis: expected_hash ${expected} passte nicht (Bereich hat ${actual}); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet.`

function minIndentPrefix(arr: string[]): string | null {
  let best: string | null = null
  for (const l of arr) {
    if (!l.trim()) continue
    const m = /^[ \t]*/.exec(l)?.[0] ?? ''
    if (best === null || m.length < best.length) best = m
  }
  if (best === null) return ''
  // Nur einheitliche Einrueckung abziehen (alle nicht-leeren Zeilen beginnen mit best)
  return arr.every((l) => !l.trim() || l.startsWith(best!)) ? best : null
}

/**
 * Welle 38: old_text -> new_content (wie Search/Replace). Zuerst exakter Zeilenvergleich; falls kein Treffer, einrueckungs- und
 * Zeilenend-Leerzeichen-toleranter Vergleich (passt die Einrueckung von new_content automatisch an die Zieldatei an).
 * Mehrdeutige Treffer werden immer abgelehnt.
 */
export function resolveOldTextEdit(
  lines: string[],
  oldTextRaw: string,
  newContentRaw: string
): { ok: true; start: number; end: number; newLines: string[]; reindented: boolean } | { ok: false; error: string; anchorLine?: number; anchorEnd?: number } {
  const normOld = oldTextRaw.replace(/\r\n/g, '\n')
  if (!normOld.trim()) {
    return { ok: false, error: 'old_text darf nicht leer sein – zum Einfügen start_line und end_line = start_line - 1 nutzen.' }
  }
  const oldLines = splitLines(normOld)
  const rawNew = newContentRaw === '' ? [] : splitLines(newContentRaw.replace(/\r\n/g, '\n'))
  if (oldLines.length > lines.length) return { ok: false, error: `old_text (${oldLines.length} Zeilen) ist länger als die Datei (${lines.length} Zeilen).` }

  // 1. Exakter Zeilenvergleich
  const exact: number[] = []
  for (let i = 0; i <= lines.length - oldLines.length; i++) {
    if (oldLines.every((l, k) => lines[i + k] === l)) exact.push(i + 1)
  }
  if (exact.length === 1) {
    const start = exact[0]!
    return { ok: true, start, end: start + oldLines.length - 1, newLines: rawNew, reindented: false }
  }
  if (exact.length > 1) {
    return { ok: false, error: `old_text ist mehrdeutig (${exact.length} Treffer ab Zeilen ${exact.slice(0, 5).join(', ')}) – gib mehr umgebende Zeilen in old_text an oder nutze start_line/end_line.` }
  }

  // 2. Einrueckungs- und Trailing-Whitespace-toleranter Vergleich
  const oldBase = minIndentPrefix(oldLines)
  if (oldBase !== null) {
    const oldRel = oldLines.map((l) => (l.trim() ? l.slice(oldBase.length).trimEnd() : ''))
    const fuzzy: { start: number; winBase: string }[] = []
    for (let i = 0; i <= lines.length - oldLines.length; i++) {
      const win = lines.slice(i, i + oldLines.length)
      const winBase = minIndentPrefix(win)
      if (winBase === null) continue
      if (oldRel.every((l, k) => (win[k]!.trim() ? win[k]!.slice(winBase.length).trimEnd() : '') === l)) {
        fuzzy.push({ start: i + 1, winBase })
      }
    }
    if (fuzzy.length === 1) {
      const { start, winBase } = fuzzy[0]!
      const reindented = winBase !== oldBase
      const adjNew = !reindented
        ? rawNew
        : rawNew.map((l) => {
            if (!l.trim()) return ''
            const stripped = oldBase && l.startsWith(oldBase) ? l.slice(oldBase.length) : l
            return winBase + stripped
          })
      return { ok: true, start, end: start + oldLines.length - 1, newLines: adjNew, reindented }
    }
    if (fuzzy.length > 1) {
      return { ok: false, error: `old_text passt mit angepasster Einrückung an ${fuzzy.length} Stellen (Zeilen ${fuzzy.slice(0, 5).map((x) => x.start).join(', ')}) – gib mehr umgebende Zeilen an.` }
    }
  }

  // Welle 87: steht new_content schon da (und der alte Text nicht mehr), sagt es ein fester Satz - sonst die Stelle, die old_text meint
  const da = schonDa(lines, oldLines, rawNew)
  if (da) return { ok: false, error: `old_text nicht in der Datei gefunden. ${schonAngewandt(da.start, da.end)}`, anchorLine: da.start, anchorEnd: da.end }
  const anker = ankerPerAbstimmung(lines, oldLines)
  return { ok: false, error: 'old_text nicht in der Datei gefunden.', ...(anker ? { anchorLine: anker.start, anchorEnd: anker.end } : {}) }
}

/** Welle 38: Aktueller Dateiausschnitt mit Zeilennummern und Hashes fuer selbstheilende Ablehnungen. */
export function selfHealExcerpt(lines: string[], start: number, end: number, pad = SELF_HEAL_PAD, maxLines = SELF_HEAL_MAX_LINES): { from: number; to: number; text: string } {
  if (!lines.length) return { from: 1, to: 0, text: '(Datei ist leer)' }
  const anchorStart = Math.max(1, Math.min(lines.length, start || 1))
  const anchorEnd = Math.max(anchorStart, Math.min(lines.length, end >= start ? end : anchorStart))
  const from = Math.max(1, anchorStart - pad)
  const to = Math.min(lines.length, from + maxLines - 1, anchorEnd + pad)
  const width = String(to).length
  const headHashes = [`hash(${from}-${to})=${hashLines(lines.slice(from - 1, to))}`]
  if (start >= 1 && end >= start && end <= lines.length && (start !== from || end !== to)) {
    headHashes.push(`hash(${start}-${end})=${hashLines(lines.slice(start - 1, end))}`)
  }
  const body = Array.from({ length: to - from + 1 }, (_, i) => `${String(from + i).padStart(width, '0')}|${lines[from - 1 + i]}`)
  return { from, to, text: [...headHashes, ...body].join('\n') }
}

export const editFileTool: ToolDefinition = {
  name: 'edit_file',
  kind: 'write',
  description:
    'Bearbeitet Datei per old_text, symbol="Name" (ersetzt ganzen Block) oder start_line..end_line. Antwort zeigt +-3 Zeilen mit hash.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      start_line: { type: 'integer' },
      end_line: { type: 'integer' },
      old_text: { type: 'string', description: 'eindeutiger alter Block' },
      symbol: { type: 'string', description: 'Funktions-/Klassenname' },
      expected_hash: { type: 'string', description: 'optional, aus read_file' },
      new_content: { type: 'string' }
    },
    required: ['path', 'new_content']
  },
  async run(args, ctx) {
    const abs = resolveForWrite(orte(ctx), String(args.path ?? ''))
    const rel = toRel(orte(ctx), abs)
    let text: string
    let kodierung: Kodierung
    try {
      // Welle 86: in der Kodierung der Datei lesen (und unten genau so zurueckschreiben); nicht verlustfrei lesbar -> nichts aendern
      const d = dekodiere(await readFile(abs))
      if (!d) return { ok: false, output: `Edit abgelehnt in ${rel}: ${KEIN_TEXT}` }
      text = d.text
      kodierung = d.kodierung
    } catch (e) {
      return { ok: false, output: `Datei nicht lesbar: ${rel} (${(e as Error).message})` }
    }
    const hadTrailingNl = text.endsWith('\n')
    // Welle 86: Zeilenende je Zeile merken - unveraenderte Zeilen behalten ihres
    const { lines, eols } = zerlegeZeilen(text)
    const newContent = String(args.new_content ?? '')
    const hasOldText = typeof args.old_text === 'string' && args.old_text !== ''
    const symName = typeof args.symbol === 'string' ? args.symbol.trim() : ''

    let start: number
    let end: number
    let newLines: string[]
    let hint = ''

    if (symName && !hasOldText) {
      // Welle 61: Symbol-basiertes Editieren ohne Zeilennummern-Raten (besonders hilfreich fuer 3B-aktive MoE-Modelle)
      const found = findSymbolRange(lines, symName, langOf(rel))
      if (found.kind === 'not_found') {
        const outline = outlineOf(text, langOf(rel), 40)
        return {
          ok: false,
          output: [`Edit abgelehnt in ${rel}: Symbol „${symName}“ nicht gefunden. Verfügbare Deklarationen:`, ...(outline.length ? outline : ['(keine erkannt)'])].join('\n')
        }
      }
      if (found.kind === 'ambiguous') {
        return {
          ok: false,
          output: `Edit abgelehnt in ${rel}: Symbol „${symName}“ ist mehrdeutig:\n${found.candidates.map((c) => `  Zeile ${c.line}: ${c.signature}`).join('\n')}\nNutze Klasse.methode oder old_text.`
        }
      }
      start = found.span.start
      end = found.span.end
      newLines = newContent === '' ? [] : splitLines(newContent.replace(/\r\n/g, '\n'))
      hint = ` (Symbol „${symName}“, Zeilen ${start}-${end})`
    } else if (hasOldText) {
      const m = resolveOldTextEdit(lines, String(args.old_text), newContent)
      if (!m.ok) {
        ctx.readCache?.set(abs, hashText(text))
        const ex = m.anchorLine ? `\nAktueller Ausschnitt um Zeile ${m.anchorLine} (Datei gilt jetzt als gelesen):\n${ankerAusschnitt(lines, m.anchorLine, m.anchorEnd ?? m.anchorLine).text}` : ''
        return { ok: false, output: `Edit abgelehnt in ${rel}: ${m.error}${ex}` }
      }
      start = m.start
      end = m.end
      newLines = m.newLines
      if (m.reindented) hint = ' (Einrückung automatisch angepasst)'
    } else {
      start = Number(args.start_line)
      end = Number(args.end_line)
      newLines = newContent === '' ? [] : splitLines(newContent.replace(/\r\n/g, '\n'))
      const expected = String(args.expected_hash ?? '').trim().toLowerCase()
      let hashOk = false
      let stattTrotzdem = ''
      if (expected !== '' && Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start - 1) {
        // Welle 89: die Pruefsumme sagt, welche Zeilen gemeint sind - auch wenn sie weiter als 5 Zeilen gewandert sind oder die Pruefsumme die
        // der Anzeige ist, in der der Bereich liegt (dann gelten deren Nummern, selbst wenn es sie heute nicht mehr gibt). Zwei moegliche
        // Stellen: ablehnen statt raten.
        const o = verorte(lines, start, end, expected, ctx.readLedger?.anzeigeZu(abs, hashText(text), expected, start, end) ?? null, newLines)
        if (o.art === 'zweifel') {
          const out = `Edit abgelehnt in ${rel}: ${o.text}`
          ctx.readLedger?.merkeAnzeigen(abs, hashText(text), out.split('\n'), lines)
          if (o.nochmal) ctx.readLedger?.merkeNachfrage(abs, hashText(text), expected, start, end, fingerabdruck(newLines.join('\n')))
          return { ok: false, output: out }
        }
        if (o.art === 'belegt' && o.wiederholt) hint = ` (${wiederholtHinweis({ start, end })})`
        if (o.art === 'verlegt') {
          hint = ` (${verlegtHinweis(start, o)}${o.wiederholt ? `; ${wiederholtHinweis(o)}` : ''})`
          start = o.start
          end = o.end
        }
        hashOk = o.art === 'verlegt' || o.art === 'belegt'
        if (o.art === 'mehrdeutig' || o.art === 'veraltet') stattTrotzdem = o.text
        // einmal gezeigt, dann gilt das Wort des Modells: die tote Anzeige faellt aus der Tabelle (unten kommt in jedem Fall ein aktueller Ausschnitt)
        if (o.art === 'veraltet') ctx.readLedger?.vergissAnzeige(abs, expected)
      }
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start - 1 || end > lines.length || start > lines.length + 1) {
        return { ok: false, output: `Ungueltiger Bereich ${start}-${end}; Datei hat ${lines.length} Zeilen.` }
      }
      const actual = hashLines(lines.slice(start - 1, end))
      const cached = ctx.readCache?.get(abs)
      const unchangedSinceRead = cached !== undefined && cached === hashText(text)
      if (!hashOk) {
        if (ctx.readCache && !unchangedSinceRead) {
          const reason = cached === undefined ? 'noch nicht gelesen' : 'seit dem letzten Lesen veraendert'
          const ex = selfHealExcerpt(lines, start, end)
          // Selbstheilung: nach der Ablehnung gilt die Datei mit dem mitgelieferten Ausschnitt als gelesen -> spart eine read_file-Runde
          ctx.readCache.set(abs, hashText(text))
          ctx.readLedger?.merkeAnzeigen(abs, hashText(text), ex.text.split('\n'), lines)
          return {
            ok: false,
            output: `Edit abgelehnt: ${rel} ist ${reason} (normalerweise zuerst read_file). Aktueller Ausschnitt Zeilen ${ex.from}-${ex.to} von ${lines.length} (Datei gilt jetzt als gelesen – wiederhole edit_file direkt mit den passenden Zeilennummern oder old_text):\n${ex.text}`
          }
        }
        if (!ctx.readCache) {
          const width = String(Math.max(end, start)).length
          const target = lines.slice(start - 1, end)
          const shown = target.map((l, i) => `${String(start + i).padStart(width, '0')}|${l}`).join('\n')
          return {
            ok: false,
            output: `Hash-Konflikt in ${rel} Zeilen ${start}-${end}: erwartet ${expected || '(leer)'}, aktuell ${actual}.\nAktueller Inhalt:\n${shown}\nLies den Bereich erneut und verwende hash(${start}-${end})=${actual}.`
          }
        }
        if (stattTrotzdem) {
          // Welle 89: die Pruefsumme gehoert nachweislich zu anderen Zeilen bzw. zu einer Anzeige, die es nicht mehr gibt - frueher wurde hier „trotzdem bearbeitet“
          const ex = selfHealExcerpt(lines, start, end)
          ctx.readLedger?.merkeAnzeigen(abs, hashText(text), ex.text.split('\n'), lines)
          return { ok: false, output: `Edit abgelehnt in ${rel}: ${stattTrotzdem} Aktueller Ausschnitt Zeilen ${ex.from}-${ex.to} von ${lines.length}:\n${ex.text}` }
        }
        if (expected !== '') hint = ` ${hashPassteNicht(expected, actual)}`
      }
    }

    const result = [...lines.slice(0, start - 1), ...newLines, ...lines.slice(end)]
    const out = setzeZeilen(result, eolsNachEdits(eols, [{ start, end, neu: newLines.length }]), hadTrailingNl)
    const bytes = kodiere(out, kodierung)
    if (typeof bytes === 'string') return { ok: false, output: `Edit abgelehnt in ${rel}: ${bytes}` }
    await writeFile(abs, bytes)
    // Der neue Inhalt ist dem Modell bekannt: Folge-Edits ohne erneutes Lesen erlauben.
    ctx.readCache?.set(abs, hashText(out))
    const removed = end - start + 1
    const head = `bearbeitet: ${rel} (Zeilen ${start}-${end}: ${removed} entfernt, ${newLines.length} eingefuegt; jetzt ${result.length} Zeilen)${hint}`
    // Welle 27: Ausschnitt (neue Zeilen +-3, NNN|-Format, hash) und Verschiebung - so muss das Modell nach dem Edit nicht neu lesen
    const snip = editSnippet(result, start, newLines.length)
    ctx.readLedger?.recordEdit({ abs, start, end, newCount: newLines.length, result, hashBefore: hashText(text), hashAfter: hashText(out), shown: snip.shown })
    ctx.readLedger?.merkeAnzeigen(abs, hashText(out), snip.lines, result) // Welle 89: auch dieser Ausschnitt zeigt eine Pruefsumme
    const delta = newLines.length - removed
    const after = start + newLines.length
    const shift = delta !== 0 && after <= result.length ? [`Zeilen ab ${after} (vorher ab ${end + 1}) um ${delta > 0 ? '+' : ''}${delta} verschoben.`, ...frischeNummern(ctx.readLedger, abs, hashText(out), result, after, snip.lines)] : []
    return { ok: true, output: [head, ...shift, ...snip.lines].join('\n') }
  }
}

/**
 * Welle 89: Nach einer Aenderung, die Zeilen verschoben hat, nennt das Ergebnis eine frische Pruefsumme fuer die Anzeige, aus der das Modell die
 * Zeilen dahinter kennt - in den Nummern von jetzt. Mit ihr und den neuen Nummern gibt es keine zwei moeglichen Stellen mehr. Nichts, wenn es
 * keine solche Anzeige gibt oder die Pruefsumme schon bekannt ist (dann sagt sie nichts ueber die Nummern).
 */
export function frischeNummern(buch: ReadLedger | undefined, abs: string, fileHash: string, result: string[], ab: number, schon: string[]): string[] {
  const f = buch?.frischNach(abs, ab)
  if (!buch || !f || f.to > result.length) return []
  const zeile = `hash(${f.from}-${f.to})=${hashLines(result.slice(f.from - 1, f.to))}`
  if (schon.includes(zeile) || buch.kenntHash(abs, zeile.slice(zeile.indexOf('=') + 1))) return []
  buch.merkeAnzeigen(abs, fileHash, [zeile], result)
  return ['Für die neuen Nummern gilt:', zeile]
}

/** Welle 27: neue Zeilen +-EDIT_CONTEXT im read_file-Format; bei grossen Einfuegungen nur die Raender (Rest steht in new_content). */
export const EDIT_CONTEXT = 3
export const EDIT_SNIPPET_MAX = 60
export function editSnippet(result: string[], start: number, newCount: number): { lines: string[]; shown: { from: number; to: number }[] } {
  if (!result.length) return { lines: [], shown: [] }
  const from = Math.max(1, start - EDIT_CONTEXT)
  const to = Math.min(result.length, start + newCount - 1 + EDIT_CONTEXT)
  if (to < from) return { lines: [], shown: [] }
  const shown = to - from + 1 > EDIT_SNIPPET_MAX
    ? [{ from, to: Math.min(to, start + EDIT_CONTEXT - 1) }, { from, to: Math.max(from, start + newCount - EDIT_CONTEXT) }].map((s, idx) => idx === 1 ? { from: Math.max(from, start + newCount - EDIT_CONTEXT), to } : s)
    : [{ from, to }]
  const width = String(to).length
  const lines = [`hash(${from}-${to})=${hashLines(result.slice(from - 1, to))}`]
  shown.forEach((s, i) => {
    if (i > 0) lines.push(`… (Zeilen ${shown[i - 1]!.to + 1}-${s.from - 1} wie in new_content)`)
    for (let n = s.from; n <= s.to; n++) lines.push(`${String(n).padStart(width, '0')}|${result[n - 1]}`)
  })
  return { lines, shown }
}
