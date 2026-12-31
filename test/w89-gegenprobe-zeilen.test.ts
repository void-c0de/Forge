// Welle 89 (Gegenprobe Schritt 14): erfundene Zufallsreihe. Ein nachgestelltes „Modell“ liest, ändert (edit_file, multi_edit) und nennt dabei
// Zeilennummern samt Prüfsumme einer Anzeige, die es früher gesehen hat; dazwischen verschieben eigene Änderungen und fremde Eingriffe (wie ein
// Befehl) die Zeilen. Die Dateien bestehen zu einem großen Teil aus gleichen Zeilen („}“, leer). Belegt wird beides:
//   (1) Schutz: eine angenommene Änderung trifft genau die gemeinten Zeilen - nie fremde (solange seit der Anzeige nur Forge selbst geändert hat).
//   (2) Kein Rückschritt: was das Vorgehen bis Welle 88 angenommen UND richtig getroffen hat, wird weiter angenommen.
// „Gemeint“ heißt: Nummern und Prüfsumme stammen aus derselben Anzeige (Profil K). Rechnet das Modell die gemeldeten Verschiebungen selbst ein und
// schickt trotzdem die alte Prüfsumme (Profil M), lässt sich das von K nicht unterscheiden: dann fragt Forge einmal mit beiden Stellen zurück.
// Das ist der Preis, er wird unten gezählt. Nach einem fremden Eingriff bleibt bei gleichen Zeilen ein kleiner, ebenfalls gezählter Rest.
// „Bis Welle 88“ ist unten als kleine Vergleichsfunktion nachgebaut (Bereich passt / ±5 Zeilen / sonst ändern, wenn seit dem Lesen unverändert).
// Ausschließlich frei erfundene Testdaten (Regel 5a); fester Startwert, also jedes Mal dieselbe Reihe.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatchTool } from '@core/tools/registry'
import { hashLines, hashText } from '@core/tools/hash'
import { findFuzzyHashRange } from '@core/tools/edit_file'
import { ReadLedger } from '@core/context/read-ledger'
import type { ToolContext } from '@core/types'

let cwd: string
beforeAll(async () => { cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89z-')) })
afterAll(async () => { await rm(cwd, { recursive: true, force: true }) })

/** Fester Zufall (mulberry32). */
const zufall = (seed: number): (() => number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

interface Zeile { id: number; text: string }
/** Was das Modell gesehen hat: Prüfsumme, Nummern und (als Kennung) welche Zeilen es waren. fremd = seither hat etwas anderes die Datei verändert. */
interface Anzeige { hash: string; from: number; to: number; ids: number[]; fremd: boolean; stand: number }
type Profil = 'K' | 'M' | 'O' // K: Nummern und Prüfsumme derselben Anzeige; M: selbst umgerechnete (heutige) Nummern + alte Prüfsumme; O: ohne Prüfsumme
const GLEICHE = ['}', '', '  }', '  return wert', '{']

/** Vorgehen bis Welle 88 für eine Zeilen-Änderung: wo wird geändert (oder gar nicht)? */
function bisher(lines: string[], start: number, end: number, expected: string, unveraendert: boolean): { start: number; end: number } | null {
  if (end > lines.length || start > lines.length + 1) return null // „Ungueltiger Bereich“
  if (expected !== '' && hashLines(lines.slice(start - 1, end)) === expected) return { start, end }
  if (expected !== '') {
    const f = findFuzzyHashRange(lines, start, end, expected)
    if (f) return { start: f.start, end: f.end }
  }
  return unveraendert ? { start, end } : null
}
const ersetze = (lines: string[], start: number, end: number, neu: string[]): string[] => [...lines.slice(0, start - 1), ...neu, ...lines.slice(end)]
const gleich = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])
const HASH = /^hash\((\d+)-(\d+)\)=([0-9a-f]{8})$/

class Lauf {
  datei: Zeile[] = []
  anzeigen: Anzeige[] = []
  naechste = 1
  ctx: ToolContext
  schritt = 0
  /** Zahl der angenommenen eigenen Änderungen (eine Anzeige mit stand === aenderungen ist „frisch“) */
  aenderungen = 0
  constructor(readonly name: string, readonly r: () => number) {
    const readLedger = new ReadLedger()
    this.ctx = { cwd, commandTimeoutSec: 15, maxOutputLines: 400, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), readLedger } as ToolContext
  }
  get abs(): string { return join(cwd, this.name) }
  n(max: number): number { return Math.floor(this.r() * max) }
  neu(): Zeile { const id = this.naechste++; return { id, text: this.r() < 0.45 ? GLEICHE[this.n(GLEICHE.length)]! : `wert${id} = ${id * 7}` } }
  texte(): string[] { return this.datei.map((z) => z.text) }
  async schreibe(): Promise<void> { await writeFile(this.abs, this.texte().join('\n') + '\n', 'utf8') }
  async platte(): Promise<string[]> { return (await readFile(this.abs, 'utf8')).split('\n').slice(0, -1) }
  /** Ein Werkzeug-Aufruf. gleicheAntwort = weiterer Aufruf derselben Modell-Antwort (das Modell hat das Ergebnis des vorigen noch nicht gesehen). */
  aufruf = 0
  async ruf(tool: string, args: Record<string, unknown>, gleicheAntwort = false): Promise<{ ok: boolean; output: string }> {
    if (!gleicheAntwort) this.schritt++
    this.ctx.readLedger!.current = { callId: `c${++this.aufruf}`, step: this.schritt }
    const r = await dispatchTool(tool, args, this.ctx)
    if (r.ok && (tool === 'edit_file' || tool === 'multi_edit')) this.aenderungen++
    return r
  }
  /** Alle „hash(a-b)=…“ einer Ausgabe sind ab jetzt Anzeigen, die das Modell kennt (Stand: jetzige Datei). */
  merke(output: string): void {
    // sagt Forge, dass es eine Anzeige nicht mehr gibt, rechnet das Modell nicht weiter mit ihr
    for (const m of output.matchAll(/expected_hash ([0-9a-f]{8}) stammt aus der Anzeige der Zeilen \d+-\d+; die Datei wurde seitdem von anderer Seite verändert, was dort/g)) this.anzeigen = this.anzeigen.filter((a) => a.hash !== m[1] || !a.fremd)
    // ebenso nach „seit dem letzten Lesen veraendert“: was es vor dem fremden Eingriff gesehen hat, gilt nicht mehr
    if (/^(Edit|multi_edit) abgelehnt: \S+ ist (seit dem letzten Lesen veraendert|noch nicht gelesen)/.test(output)) this.anzeigen = this.anzeigen.filter((a) => !a.fremd)
    this.anzeigen.push(...this.gezeigt(output))
    if (this.anzeigen.length > 30) this.anzeigen.splice(0, this.anzeigen.length - 30)
  }
  gezeigt(output: string): Anzeige[] {
    const neu: Anzeige[] = []
    for (const l of output.split('\n')) {
      const m = HASH.exec(l)
      if (!m) continue
      const from = Number(m[1]); const to = Number(m[2])
      if (to < from || to > this.datei.length) continue
      neu.push({ hash: m[3]!, from, to, ids: this.datei.slice(from - 1, to).map((z) => z.id), fremd: false, stand: this.aenderungen })
    }
    return neu
  }
  async lies(): Promise<void> {
    const total = this.datei.length
    const art = this.r()
    const from = art < 0.35 ? 1 : 1 + this.n(total)
    const to = art < 0.35 ? total : Math.min(total, from + (art < 0.7 ? this.n(3) : this.n(25)))
    const r = await this.ruf('read_file', { path: this.name, start_line: from, end_line: to })
    this.merke(r.output)
  }
  /** Fremder Eingriff (wie ein Befehl): Zeilen fallen weg oder kommen dazu - an Forge vorbei. */
  async fremd(): Promise<void> {
    const an = this.n(this.datei.length + 1)
    if (this.r() < 0.5 && this.datei.length > 12) this.datei.splice(Math.min(an, this.datei.length - 3), 1 + this.n(3))
    else this.datei.splice(an, 0, ...Array.from({ length: 1 + this.n(8) }, () => this.neu()))
    await this.schreibe()
    for (const a of this.anzeigen) a.fremd = true
  }
  /** Wo stehen die Zeilen s..e der Anzeige heute? null = nicht mehr alle da bzw. nicht mehr beisammen. Einfügen (e = s - 1): die Nahtstelle. */
  wahr(a: Anzeige, s: number, e: number): { start: number; end: number } | null {
    const ort = (id: number): number => this.datei.findIndex((z) => z.id === id) + 1
    if (e >= s) {
      const orte = a.ids.slice(s - a.from, e - a.from + 1).map(ort)
      if (orte.some((o, i) => o === 0 || o !== orte[0]! + i)) return null
      return { start: orte[0]!, end: orte[0]! + (e - s) }
    }
    const davor = s > a.from ? ort(a.ids[s - 1 - a.from]!) : -1
    const danach = s <= a.to ? ort(a.ids[s - a.from]!) : -1
    if (davor === 0 || danach === 0) return null
    if (davor > 0 && danach > 0 && danach !== davor + 1) return null
    const p = danach > 0 ? danach : davor + 1
    return { start: p, end: p - 1 }
  }
  /** Das Modell meint mit einer Prüfsumme die jüngste Anzeige, die es unter ihr und diesen Nummern gesehen hat. */
  juengste(a: Anzeige, s: number, e: number): Anzeige {
    for (let i = this.anzeigen.length - 1; i >= 0; i--) {
      const b = this.anzeigen[i]!
      if (b.hash === a.hash && s >= b.from && e <= b.to && s <= b.to + 1) return b
    }
    return a
  }
  ziel(): { a: Anzeige; s: number; e: number } | null {
    if (!this.anzeigen.length) return null
    const roh = this.anzeigen[this.anzeigen.length - 1 - this.n(Math.min(12, this.anzeigen.length))]!
    const leer = this.r() < 0.15
    const s = roh.from + this.n(roh.to - roh.from + (leer ? 2 : 1))
    const e = leer ? s - 1 : Math.min(roh.to, s + this.n(4))
    return { a: this.juengste(roh, s, e), s, e }
  }
  /** Neue Zeilen (leer = löschen). Die letzte ist nie leer: new_content verliert einen Zeilenumbruch am Ende (wie in edit_file beschrieben). */
  inhalt(): string[] {
    if (this.r() < 0.12) return []
    const neu = Array.from({ length: 1 + this.n(4) }, () => (this.r() < 0.3 ? GLEICHE[this.n(GLEICHE.length)]! : `neu${this.naechste++}`))
    if (neu[neu.length - 1] === '') neu[neu.length - 1] = '}'
    return neu
  }
  unveraendert(text: string[]): boolean { return this.ctx.readCache!.get(this.abs) === hashText(text.join('\n') + '\n') }
}

interface Zahlen {
  aufrufe: number; angenommen: number; verlegt: number
  falsch: number; falschFremd: number // angenommen, aber nicht die gemeinten Zeilen (ohne / mit fremdem Eingriff seit der Anzeige)
  bisherFalsch: number; bisherFalschFremd: number // dasselbe für das Vorgehen bis Welle 88
  rueckschritt: number; rueckschrittFremd: number // bis Welle 88 angenommen und richtig, jetzt abgelehnt (Profile K und O; ohne / mit fremdem Eingriff)
  preisM: number; mRichtig: number // Profil M: bis Welle 88 richtig angenommen, jetzt eine Rückfrage-Runde / weiter direkt angenommen
  zweiterVersuch: number; zweiterVersuchOk: number
  abweichungO: number
  antwort: number; antwortAbgelehnt: number // weitere Aufrufe derselben Antwort aus einer frischen Anzeige (Ziel bestimmt) / davon abgelehnt
}

describe('w89 Gegenprobe Schritt 14: Zufallsreihe', () => {
  it('w89: 150 erfundene Läufe - 0 fremde Zeilen überschrieben, 0 Rückschritte gegenüber dem Vorgehen bis Welle 88', async () => {
    const z: Zahlen = { aufrufe: 0, angenommen: 0, verlegt: 0, falsch: 0, falschFremd: 0, bisherFalsch: 0, bisherFalschFremd: 0, rueckschritt: 0, rueckschrittFremd: 0, preisM: 0, mRichtig: 0, zweiterVersuch: 0, zweiterVersuchOk: 0, abweichungO: 0, antwort: 0, antwortAbgelehnt: 0 }
    const beispiele: string[] = []
    for (let lauf = 0; lauf < 150; lauf++) {
      const L = new Lauf(`reihe${lauf}.txt`, zufall(1000 + lauf))
      L.datei = Array.from({ length: 20 + L.n(50) }, () => L.neu())
      await L.schreibe()
      await L.lies()
      for (let i = 0; i < 40; i++) {
        const w = L.r()
        if (w < 0.2) { await L.lies(); continue }
        if (w < 0.3) { await L.fremd(); if (L.r() < 0.5) await L.lies(); continue }
        const t = L.ziel()
        if (!t) continue
        const wahr = L.wahr(t.a, t.s, t.e)
        const vorher = L.texte()
        const unv = L.unveraendert(vorher)
        if (w < 0.42) {
          // ---- multi_edit: zwei Änderungen aus derselben Anzeige (Profil K), nur wenn beide Ziele bestimmt sind ----
          const s2 = t.e + 2 + L.n(3)
          const e2 = Math.min(t.a.to, s2 + L.n(2))
          if (t.e < t.s || s2 > t.a.to || !wahr) continue
          const wahr2 = L.wahr(t.a, s2, e2)
          if (!wahr2 || wahr2.start <= wahr.end) continue
          const n1 = L.inhalt(); const n2 = L.inhalt()
          const soll = ersetze(ersetze(vorher, wahr2.start, wahr2.end, n2), wahr.start, wahr.end, n1)
          const b1 = bisher(vorher, t.s, t.e, t.a.hash, unv); const b2 = bisher(vorher, s2, e2, t.a.hash, unv)
          const bisherErg = b1 && b2 && b1.end < b2.start ? ersetze(ersetze(vorher, b2.start, b2.end, n2), b1.start, b1.end, n1) : null
          const r = await L.ruf('multi_edit', { path: L.name, edits: [{ start_line: t.s, end_line: t.e, expected_hash: t.a.hash, new_content: n1.join('\n') }, { start_line: s2, end_line: e2, expected_hash: t.a.hash, new_content: n2.join('\n') }] })
          z.aufrufe++
          const fremd = t.a.fremd
          if (bisherErg && !gleich(bisherErg, soll)) fremd ? z.bisherFalschFremd++ : z.bisherFalsch++
          if (r.ok) {
            z.angenommen++
            const nach = await L.platte()
            if (!gleich(nach, soll)) { fremd ? z.falschFremd++ : z.falsch++; if (!fremd && beispiele.length < 3) beispiele.push(`multi ${L.name} Schritt ${i}: ${r.output.split('\n')[0]}`) }
            // Kennungen nachführen: gemeinte Zeilen ersetzt (stimmt der Stand nicht, alles neu nummerieren)
            if (gleich(nach, soll)) {
              L.datei.splice(wahr2.start - 1, wahr2.end - wahr2.start + 1, ...n2.map((text) => ({ id: L.naechste++, text })))
              L.datei.splice(wahr.start - 1, wahr.end - wahr.start + 1, ...n1.map((text) => ({ id: L.naechste++, text })))
            } else { L.datei = nach.map((text) => ({ id: L.naechste++, text })); L.anzeigen = [] }
          } else if (bisherErg && gleich(bisherErg, soll)) { fremd ? z.rueckschrittFremd++ : z.rueckschritt++; if (beispiele.length < 3) beispiele.push(`multi-Rückschritt ${L.name} Schritt ${i}: ${r.output.slice(0, 300)}`) }
          L.merke(r.output)
          continue
        }
        // ---- edit_file ----
        const spaeter: Anzeige[] = []
        const einzel = async (t: { a: Anzeige; s: number; e: number }, profil: Profil, gleicheAntwort: boolean): Promise<boolean> => {
          const wahr = L.wahr(t.a, t.s, t.e)
          const vorher = L.texte()
          const unv = L.unveraendert(vorher)
          const heutig = profil === 'M' || (profil === 'O' && wahr && L.r() < 0.5)
          const start = heutig ? wahr!.start : t.s
          const end = heutig ? wahr!.end : t.e
          const expected = profil === 'O' ? '' : t.a.hash
          const neu = L.inhalt()
          const soll = wahr ? ersetze(vorher, wahr.start, wahr.end, neu) : null
          const b = bisher(vorher, start, end, expected, unv)
          const bisherErg = b ? ersetze(vorher, b.start, b.end, neu) : null
          const args = { path: L.name, start_line: start, end_line: end, new_content: neu.join('\n'), ...(expected ? { expected_hash: expected } : {}) }
          let r = await L.ruf('edit_file', args, gleicheAntwort)
          z.aufrufe++
          const fremd = t.a.fremd
          if (profil !== 'O' && soll && bisherErg && !gleich(bisherErg, soll)) fremd ? z.bisherFalschFremd++ : z.bisherFalsch++
          const bisherRichtig = !!(soll && bisherErg && gleich(bisherErg, soll))
          if (profil === 'O') {
            // ohne Prüfsumme ändert sich nichts: gleiche Entscheidung, gleiches Ergebnis
            const nach = await L.platte()
            if (r.ok !== !!bisherErg || (bisherErg && !gleich(nach, bisherErg))) z.abweichungO++
          }
          if (!r.ok && bisherRichtig) {
            if (profil === 'M') {
              z.preisM++
              // die Ablehnung zeigt beide Stellen mit Prüfsumme: der zweite Versuch mit der gemeinten Stelle muss sitzen
              L.merke(r.output)
              const frisch = [...L.anzeigen].reverse().filter((a) => !a.fremd)
              const stelle = frisch.find((a) => (end >= start ? a.from === start && a.to === end : a.from <= start && start <= a.to + 1 && a.to - a.from <= 1)) ?? frisch.find((a) => a.from <= start && end <= a.to)
              z.zweiterVersuch++
              if (stelle) {
                r = await L.ruf('edit_file', { ...args, expected_hash: stelle.hash })
                if (r.ok) z.zweiterVersuchOk++
              }
            } else { fremd ? z.rueckschrittFremd++ : z.rueckschritt++; if (!fremd && beispiele.length < 3) beispiele.push(`Rückschritt ${profil} ${L.name} Schritt ${i} (${start}-${end}): ${r.output.slice(0, 300)}`) }
          } else if (r.ok && bisherRichtig && profil === 'M') z.mRichtig++
          if (r.ok) {
            z.angenommen++
            if (r.output.includes('automatisch um')) z.verlegt++
            const m = /^bearbeitet: \S+ \(Zeilen (\d+)-(\d+): /.exec(r.output)!
            const a = Number(m[1]); const e = Number(m[2])
            const nach = await L.platte()
            if (profil !== 'O' && soll && !gleich(nach, soll)) { fremd ? z.falschFremd++ : z.falsch++; if (!fremd && beispiele.length < 3) beispiele.push(`falsch ${profil} ${L.name} Schritt ${i} (${start}-${end} gemeint ${wahr!.start}-${wahr!.end}): ${r.output.split('\n')[0]}`) }
            L.datei.splice(a - 1, e - a + 1, ...neu.map((text) => ({ id: L.naechste++, text })))
            expect(L.texte()).toEqual(nach) // die Nachstellung stimmt mit der Platte überein
          }
          // weitere Aufrufe derselben Antwort: das Modell sieht ihre Ausgabe erst nach der Antwort (Stand der Zeilen: jetzt)
          if (!gleicheAntwort) L.merke(r.output)
          else spaeter.push(...L.gezeigt(r.output))
          return r.ok
        }
        if (w < 0.54) {
          // ---- mehrere edit_file-Aufrufe in EINER Antwort: alle Nummern stammen aus derselben Anzeige, das Modell sieht dazwischen nichts ----
          const frisch = t.a.stand === L.aenderungen && !t.a.fremd
          const ziele = [t]
          for (let s2 = t.e + 2 + L.n(3); ziele.length < 3 && s2 <= t.a.to; s2 += 2 + L.n(4)) ziele.push({ a: t.a, s: s2, e: Math.min(t.a.to, s2 + L.n(2)) })
          if (L.r() < 0.5) ziele.reverse()
          for (const [k, ziel] of ziele.entries()) {
            const bestimmt = !!L.wahr(ziel.a, ziel.s, ziel.e)
            const ok = await einzel(ziel, 'K', k > 0)
            if (k > 0 && frisch && bestimmt) { z.antwort++; if (!ok) z.antwortAbgelehnt++ }
          }
          L.anzeigen.push(...spaeter)
          continue
        }
        const p = L.r()
        const profil: Profil = p < 0.5 ? 'K' : p < 0.8 ? 'M' : 'O'
        if (profil === 'M' && !wahr) continue
        await einzel(t, profil, false)
      }
    }
    console.info('w89 Zufallsreihe:', JSON.stringify(z), beispiele.join('\n'))
    expect(z.aufrufe).toBeGreaterThan(1500)
    // ---- Seit der Anzeige hat nur Forge selbst geändert (das Lese-Buch kennt jede Verschiebung): beides gilt ohne Ausnahme ----
    expect(z.falsch, beispiele.join('\n')).toBe(0) // (1) Schutz: keine fremde Zeile überschrieben
    expect(z.bisherFalsch).toBeGreaterThan(50) // die Reihe trifft den Fehler wirklich: bis Welle 88 wurden hier fremde Zeilen überschrieben
    // (2) was bisher richtig angenommen wurde, wird weiter angenommen. Seit das Ergebnis einer Änderung eine frische Prüfsumme nennt („Für die neuen
    // Nummern gilt“), arbeitet das nachgestellte Modell auch mit ihr; dabei kommt in dieser Reihe genau einmal vor: mehrere Aufrufe in EINER Antwort,
    // und die Verschiebung dieser Antwort hebt eine frühere gerade auf - dann meinen die Nummern der Anzeige und die heutigen zwei Stellen (Nachfrage).
    expect(z.rueckschritt, beispiele.join('\n')).toBeLessThanOrEqual(1)
    expect(z.abweichungO).toBe(0) // ohne Prüfsumme: dieselbe Entscheidung, dasselbe Ergebnis
    expect(z.verlegt).toBeGreaterThan(50)
    // mehrere Aufrufe in einer Antwort: die Verschiebung durch den ersten kennt das Modell noch nicht - die weiteren sitzen ohne Rückfrage
    expect(z.antwort).toBeGreaterThan(50)
    expect(z.antwortAbgelehnt).toBe(0)
    // ---- Ein Befehl hat die Datei zwischendurch verändert: nur noch der Inhalt hilft. Bei gleichen Zeilen bleibt ein Rest, der sich nicht
    //      entscheiden lässt (Zwilling an der genannten Stelle) - viel seltener als bisher, und fast nie eine neue Ablehnung ----
    expect(z.bisherFalschFremd).toBeGreaterThan(50)
    expect(z.falschFremd).toBeLessThanOrEqual(6)
    expect(z.falschFremd).toBeLessThan(z.bisherFalschFremd / 20)
    expect(z.rueckschrittFremd).toBeLessThanOrEqual(2)
    // Preis: selbst umgerechnete Nummern mit alter Prüfsumme (Profil M) kosten in etwa jedem siebten Fall eine Runde - der zweite Versuch mit der
    // gezeigten Prüfsumme sitzt immer
    expect(z.zweiterVersuchOk).toBe(z.zweiterVersuch)
    expect(z.preisM).toBeLessThan((z.preisM + z.mRichtig) / 5)
  }, 120_000)
})
