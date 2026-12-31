// Welle 27 Teil C: Lese-Buch eines Laufs - welche Zeilen welcher Datei stehen noch UNGEKUERZT im Verlauf?
// read_file liefert dann nur fehlende/geaenderte Zeilen (Rest: Verweis auf die fruehere Ausgabe), edit_file meldet Verschiebungen
// und seinen Ausschnitt, ein Lese-Zaehler je Datei bremst das 30-fache Lesen derselben grossen Datei.
// Append-only: nichts an frueheren Nachrichten wird geaendert, nur die neue Tool-Ausgabe wird kleiner.
import type { ChatMessage } from '../types'
import { OUTLINE_PREFIX } from './compressor'

/** Ab so vielen Lesungen derselben Datei (ganzer Lauf, kein Reset durch Aenderungen) haengt ein Hinweis an der Ausgabe. */
export const READ_HINT_AT = 4
/** Ab so vielen Lesungen kommt bei groesseren Bereichen nur noch der Umriss plus die seit dem letzten Lesen geaenderten Zeilen. */
export const READ_OUTLINE_AT = 8
/** Bereiche bis zu dieser Groesse werden auch nach READ_OUTLINE_AT Lesungen geliefert (gezielt lesen, z. B. nach grep). */
export const READ_SMALL_RANGE = 40
/** Bekannte Stuecke kuerzer als das werden einfach mitgeliefert (ein Verweis waere kaum kuerzer und zerstueckelt die Ausgabe). */
export const DEDUP_MIN_RUN = 6
/** grep: so viele gezeigte Zeilen (Treffer + Kontext) zaehlen als eine Lesung der Datei (anteilig, hoechstens 1 je grep). */
export const GREP_LINES_PER_READ = 40
/** Laengere Zeilen kuerzt trimOutput (Tool-Ausgabe) - das Modell kennt sie also nicht ganz und bekommt sie wieder. */
const MAX_KNOWN_LINE = 300

/** Tool-Ausgabe zu callId steht noch ungekuerzt im Verlauf (nicht durch dropToolOutputs/Umriss ersetzt, nicht zusammengefasst)? */
export function toolOutputInContext(messages: ChatMessage[], callId: string): boolean {
  const m = messages.find((x) => x.role === 'tool' && x.toolCallId === callId)
  return !!m && !m.content.startsWith('[Ausgabe entfernt') && !m.content.startsWith(OUTLINE_PREFIX)
}

interface Seen {
  text: string // Zeileninhalt, wie ihn das Modell gesehen hat
  shown: number // Zeilennummer in jener Ausgabe
  callId: string
  step: number
}
interface FileState {
  fileHash: string | null // Dateistand, zu dem die Eintraege passen (null = unbekannt)
  lines: Map<number, Seen> // aktuelle Zeilennummer -> zuletzt gezeigte Fassung
  reads: number // Lese-Zaehler (grep anteilig)
  changed: Set<number> // per edit_file geaenderte Zeilen seit dem letzten Lesen (aktuelle Nummern)
  outline?: { callId: string; step: number }
  // Welle 89: lueckenlose Reihe der eigenen Aenderungen (edit_file/multi_edit) seit dem letzten unbemerkten Eingriff, und die gezeigten Pruefsummen
  schritte: Schritt[]
  epoche: number
  anzeigen: Anzeige[]
  nachfragen: Nachfrage[]
}

/** Welle 89: eine eigene Aenderung - Zeilen start..end (Stand davor) wurden durch newCount Zeilen ersetzt. runde = Modellrunde (fehlt = unbekannt). */
export interface Schritt { start: number; end: number; newCount: number; runde?: number }
/** Welle 89: eine gezeigte Pruefsumme „hash(from-to)=…“. seit/epoche: Stelle in der Reihe der eigenen Aenderungen; zeilen: Fingerabdruck je gezeigter Zeile. */
interface Anzeige { hash: string; from: number; to: number; seit: number; epoche: number; zeilen: Int32Array | null; totSeit?: number }
/** Welle 89: eine Ablehnung „zwei Stellen“ fuer genau diesen Aufruf (Pruefsumme, Nummern, Fingerabdruck von new_content) im Dateistand fileHash. */
interface Nachfrage { hash: string; start: number; end: number; neu: number; fileHash: string; antwort: number | undefined; callId: string }
/** Welle 89: so viele Nachfragen je Datei bleiben gemerkt. */
const NACHFRAGEN_MAX = 20
/**
 * Welle 89: Antwort der Tabelle. schritte = alle eigenen Aenderungen seit der Anzeige; null = dazwischen hat etwas anderes die Datei veraendert -
 * dann helfen nur die Fingerabdruecke der gezeigten Zeilen (zeilen[i] gehoert zu Zeile from + i; null = Anzeige zu gross, nicht gemerkt).
 * neuAb: ab diesem Schritt stammen die Aenderungen aus der LAUFENDEN Antwort des Modells - deren Verschiebungen kann es noch nicht kennen.
 * gefragt: fuer genau diese Nummern und diese Pruefsumme wurde in einer FRUEHEREN Antwort schon einmal nachgefragt (zwei Stellen gezeigt), die
 * Datei ist seither unveraendert und die Nachfrage steht noch im Verlauf - je Eintrag der Fingerabdruck des new_content von damals.
 */
export interface AnzeigeOrt { from: number; to: number; schritte: Schritt[] | null; neuAb: number; zeilen: Int32Array | null; gefragt?: number[] }
/** Welle 89: Anzeigen bis zu dieser Laenge merken sich ihre Zeilen (4 Byte je Zeile). */
export const ANZEIGE_ZEILEN_MAX = 4000
/** Welle 89: Fingerabdruck einer Zeile (FNV-1a, 32 Bit; ohne CR) - nur zum Wiederfinden, nichts wird daraus zurueckgewonnen. */
export function fingerabdruck(zeile: string): number {
  let h = 0x811c9dc5
  const n = zeile.endsWith('\r') ? zeile.length - 1 : zeile.length
  for (let i = 0; i < n; i++) h = Math.imul(h ^ zeile.charCodeAt(i), 0x01000193)
  return h | 0
}
/** Welle 89: so viele gezeigte Pruefsummen je Datei bleiben in der Tabelle (die aeltesten fallen heraus). */
export const ANZEIGEN_MAX = 100
const HASH_ZEILE = /^hash\((\d+)-(\d+)\)=([0-9a-f]{8})$/

/**
 * Welle 89: Wohin ist Zeile n (Nummer zur Zeit der Anzeige) durch die eigenen Aenderungen gewandert? ganz = die Zeile selbst steht noch da.
 * Wurde sie ersetzt, zeigt n auf den Anfang bzw. das Ende dessen, was jetzt an ihrer Stelle steht (ganz = false).
 */
export function wandere(schritte: readonly Schritt[], n: number, seite: 'anfang' | 'ende'): { n: number; ganz: boolean } {
  let ganz = true
  for (const s of schritte) {
    if (n < s.start) continue
    if (n > s.end) n += s.newCount - (s.end - s.start + 1)
    else {
      ganz = false
      n = seite === 'anfang' ? s.start : s.start + s.newCount - 1
    }
  }
  return { n, ganz }
}

export interface ReadInput {
  abs: string
  rel: string
  lines: string[] // ganze Datei, ohne \r
  start: number
  end: number
  total: number
  fileHash: string
  hashOf: (lines: string[]) => string
  outline: () => string[]
}
export interface EditInput {
  abs: string
  start: number
  end: number
  newCount: number
  result: string[] // Datei nach dem Edit
  hashBefore: string
  hashAfter: string
  shown: { from: number; to: number }[] // im Ausschnitt gezeigte Zeilen (1-basiert, inklusiv)
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0')

export class ReadLedger {
  /** Aktueller Tool-Aufruf (setzt agent.ts vor dispatchTool). Fehlt = nichts merken (Ausgabe dann wie ohne Buch). */
  /** Welle 89: antwort = fortlaufende Nummer der Modell-Antwort im ganzen Lauf (step beginnt je Etappe wieder bei 1); fehlt = step. */
  current: { callId: string; step: number; antwort?: number } | null = null
  /** Welle 89: Woran Aufrufe derselben Modell-Antwort erkannt werden. */
  private antwort(): number | undefined {
    return this.current?.antwort ?? this.current?.step
  }
  private files = new Map<string, FileState>()
  private inContext: (callId: string) => boolean = () => false

  /** Je Rundenschleife (Etappe = frischer Verlauf) setzt agent.ts die Pruefung auf den aktuellen Verlauf. */
  setContextCheck(fn: (callId: string) => boolean): void {
    this.inContext = fn
  }

  private state(abs: string): FileState {
    let st = this.files.get(abs)
    if (!st) {
      st = { fileHash: null, lines: new Map(), reads: 0, changed: new Set(), schritte: [], epoche: 0, anzeigen: [], nachfragen: [] }
      this.files.set(abs, st)
    }
    return st
  }

  /** Datei unbemerkt geaendert (run_command, Hook, write_file)? Dann passen die Zeilennummern nicht mehr: alles vergessen. */
  private sync(st: FileState, hash: string): void {
    if (st.fileHash !== null && st.fileHash !== hash) {
      st.lines.clear()
      st.changed.clear()
      st.outline = undefined
      // Welle 89: die Reihe der eigenen Aenderungen ist unterbrochen - aeltere Anzeigen lassen sich nur noch am Inhalt wiederfinden
      st.schritte = []
      st.epoche++
    }
    st.fileHash = hash
  }

  /**
   * Welle 89: Tabelle „gezeigte Pruefsumme -> Datei, von, bis“. Liest die Zeilen „hash(a-b)=…“ aus einer Werkzeug-Ausgabe (Dateizeilen beginnen
   * dort immer mit „NNN|“, koennen also keine vortaeuschen). lines = die ganze Datei in dem Stand, zu dem die Ausgabe gehoert.
   */
  merkeAnzeigen(abs: string, fileHash: string, ausgabe: readonly string[], lines: readonly string[]): void {
    const st = this.state(abs)
    this.sync(st, fileHash)
    for (const z of ausgabe) {
      const m = HASH_ZEILE.exec(z)
      if (!m) continue
      const from = Number(m[1])
      const to = Number(m[2])
      if (from < 1 || to < from || to > lines.length) continue
      const zeilen = to - from + 1 <= ANZEIGE_ZEILEN_MAX ? Int32Array.from({ length: to - from + 1 }, (_, i) => fingerabdruck(lines[from - 1 + i]!)) : null
      st.anzeigen.push({ hash: m[3]!, from, to, seit: st.schritte.length, epoche: st.epoche, zeilen })
    }
    if (st.anzeigen.length > ANZEIGEN_MAX) st.anzeigen.splice(0, st.anzeigen.length - ANZEIGEN_MAX)
  }

  /**
   * Welle 89: Anzeigen mit dieser Pruefsumme, die sich nach einem fremden Eingriff nicht mehr wiederfinden lassen, gelten ab der NAECHSTEN Antwort
   * des Modells nicht mehr (es hat dann den Stand von heute gezeigt bekommen). In der laufenden Antwort bleiben sie: weitere Aufrufe derselben
   * Antwort hat das Modell geschrieben, bevor es die Ablehnung sehen konnte.
   */
  vergissAnzeige(abs: string, hash: string): void {
    const st = this.files.get(abs)
    if (!st) return
    const runde = this.antwort()
    if (runde === undefined) st.anzeigen = st.anzeigen.filter((a) => a.hash !== hash || a.epoche === st.epoche)
    else for (const a of st.anzeigen) if (a.hash === hash && a.epoche !== st.epoche && a.totSeit === undefined) a.totSeit = runde
  }

  /** Welle 89: juengste Anzeige mit dieser Pruefsumme, in der start..end liegt (Einfuegen: end = start - 1). fileHash = Datei jetzt. */
  anzeigeZu(abs: string, fileHash: string, hash: string, start: number, end: number): AnzeigeOrt | null {
    const st = this.files.get(abs)
    if (!st) return null
    for (let i = st.anzeigen.length - 1; i >= 0; i--) {
      const a = st.anzeigen[i]!
      if (a.hash !== hash || start < a.from || end > a.to || start > a.to + 1) continue
      if (a.totSeit !== undefined && a.totSeit !== this.antwort()) continue
      const lueckenlos = a.epoche === st.epoche && st.fileHash === fileHash
      const schritte = lueckenlos ? st.schritte.slice(a.seit) : null
      const runde = this.antwort()
      const neu = schritte && runde !== undefined ? schritte.findIndex((s) => s.runde === runde) : -1
      const gefragt = runde === undefined ? [] : st.nachfragen.filter((n) => n.hash === hash && n.start === start && n.end === end && n.fileHash === fileHash && n.antwort !== undefined && n.antwort !== runde && this.inContext(n.callId)).map((n) => n.neu)
      return { from: a.from, to: a.to, zeilen: a.zeilen, schritte, neuAb: neu < 0 ? (schritte?.length ?? 0) : neu, ...(gefragt.length ? { gefragt } : {}) }
    }
    return null
  }

  /**
   * Welle 89: Dieser Aufruf wurde mit „zwei Stellen“ abgelehnt, und die Ablehnung hat gesagt, was ein unveraenderter zweiter Aufruf aendert.
   * neu = Fingerabdruck von new_content. Gilt nur, solange die Datei so bleibt (fileHash) und die Ablehnung im Verlauf steht.
   */
  merkeNachfrage(abs: string, fileHash: string, hash: string, start: number, end: number, neu: number): void {
    if (!this.current) return
    const st = this.state(abs)
    st.nachfragen.push({ hash, start, end, neu, fileHash, antwort: this.antwort(), callId: this.current.callId })
    if (st.nachfragen.length > NACHFRAGEN_MAX) st.nachfragen.splice(0, st.nachfragen.length - NACHFRAGEN_MAX)
  }

  /**
   * Welle 89: Nach einer eigenen Aenderung, die Zeilen verschoben hat - die groesste noch gueltige Anzeige, in der verschobene Zeilen (ab Zeile ab)
   * liegen, in den Nummern von jetzt. edit_file nennt dazu eine frische Pruefsumme: wer mit neuen Nummern weiterarbeitet, hat dann auch eine
   * Pruefsumme, die nur zu ihnen gehoert. null = keine solche Anzeige.
   */
  frischNach(abs: string, ab: number): { from: number; to: number } | null {
    const st = this.files.get(abs)
    if (!st) return null
    let best: { from: number; to: number } | null = null
    for (const a of st.anzeigen) {
      if (a.epoche !== st.epoche || a.totSeit !== undefined || a.seit >= st.schritte.length) continue
      const s = st.schritte.slice(a.seit)
      const from = wandere(s, a.from, 'anfang').n
      const to = wandere(s, a.to, 'ende').n
      if (from >= ab || to < ab) continue // die Aenderung liegt nicht in dieser Anzeige, oder dahinter kommt nichts mehr
      if (!best || to - from >= best.to - best.from) best = { from, to }
    }
    return best
  }

  /** Welle 89: Steht diese Pruefsumme schon in der Tabelle (dann sagt sie nichts Neues ueber die Nummern)? */
  kenntHash(abs: string, hash: string): boolean {
    return !!this.files.get(abs)?.anzeigen.some((a) => a.hash === hash)
  }

  readCount(abs: string): number {
    return Math.round(this.files.get(abs)?.reads ?? 0)
  }

  /** Lesung ohne Inhalt (reread-Waechter, Umriss der Lese-Diaet) zaehlt ebenfalls. */
  countRead(abs: string): void {
    this.state(abs).reads += 1
  }

  /** grep: gezeigte Zeilen einer Datei zaehlen anteilig in den Lese-Zaehler. */
  noteGrep(abs: string, shownLines: number): void {
    if (shownLines <= 0) return
    this.state(abs).reads += Math.min(1, shownLines / GREP_LINES_PER_READ)
  }

  private record(st: FileState, n: number, text: string): void {
    if (!this.current) return
    if (text.length > MAX_KNOWN_LINE) {
      st.lines.delete(n)
      return
    }
    st.lines.set(n, { text, shown: n, callId: this.current.callId, step: this.current.step })
  }

  /** Zeile n steht in genau dieser Fassung noch ungekuerzt im Verlauf? */
  private known(st: FileState, n: number, text: string, memo: Map<string, boolean>): Seen | null {
    const s = st.lines.get(n)
    if (!s || s.text !== text) return null
    let ok = memo.get(s.callId)
    if (ok === undefined) {
      ok = this.inContext(s.callId)
      memo.set(s.callId, ok)
    }
    return ok ? s : null
  }

  /** read_file-Ausgabe fuer den Bereich start..end (Dedup, Lese-Zaehler). */
  renderRead(r: ReadInput): string {
    const st = this.state(r.abs)
    this.sync(st, r.fileHash)
    st.reads += 1
    const count = Math.round(st.reads)
    const memo = new Map<string, boolean>()
    const width = String(r.end).length
    const out: string[] = []
    const size = r.end - r.start + 1

    if (count >= READ_OUTLINE_AT && size > READ_SMALL_RANGE) {
      // Lese-Grenze: Umriss (falls nicht schon im Verlauf) + nur die seit dem letzten Lesen geaenderten Zeilen des Bereichs
      out.push(`${r.rel}: ${count}. Lesung in diesem Lauf – nur Umriss und geänderte Zeilen (angefragt ${r.start}-${r.end}, Datei hat ${r.total} Zeilen)`)
      const o = st.outline && this.inContext(st.outline.callId) ? st.outline : null
      if (o) out.push(`Umriss: steht schon im Verlauf (Schritt ${o.step}).`)
      else {
        const ol = r.outline()
        out.push('Umriss:', ...(ol.length ? ol : ['(keine Deklarationen erkannt)']))
        if (this.current) st.outline = { ...this.current }
      }
      const changed = [...st.changed].filter((n) => n >= r.start && n <= r.end).sort((a, b) => a - b)
      const fresh = changed.filter((n) => !this.known(st, n, r.lines[n - 1], memo))
      if (!changed.length) out.push(`Seit dem letzten Lesen in ${r.start}-${r.end} nichts geändert.`)
      else if (!fresh.length) out.push(`Geänderte Zeilen in ${r.start}-${r.end} stehen schon im Verlauf (edit_file-Ausschnitt).`)
      else {
        out.push(`Seit dem letzten Lesen geändert:`)
        for (const n of fresh) {
          out.push(`${pad(n, width)}|${r.lines[n - 1]}`)
          this.record(st, n, r.lines[n - 1])
          st.changed.delete(n)
        }
      }
      out.push(`[Harness] Lese-Grenze: Brauchst du doch Code, suche die Stelle mit grep und lies gezielt höchstens ${READ_SMALL_RANGE} Zeilen (start_line/end_line).`)
      return out.join('\n')
    }

    // Normal: Bereich in Stuecke "bekannt (gleicher Aufruf, gleiche Verschiebung)" bzw. "neu" teilen
    type Seg = { from: number; to: number; seen: { callId: string; step: number; offset: number } | null }
    const segs: Seg[] = []
    for (let n = r.start; n <= r.end; n++) {
      const s = this.known(st, n, r.lines[n - 1], memo)
      const k = s ? { callId: s.callId, step: s.step, offset: s.shown - n } : null
      const last = segs[segs.length - 1]
      const same = !!last && (k === null ? last.seen === null : last.seen !== null && last.seen.callId === k.callId && last.seen.offset === k.offset)
      if (last && same) last.to = n
      else segs.push({ from: n, to: n, seen: k })
    }
    // kurze bekannte Stuecke mitliefern (ausser der ganze Bereich ist bekannt)
    const allKnown = segs.length === 1 && segs[0].seen !== null
    const parts: Seg[] = []
    for (const s of segs) {
      const keep = s.seen !== null && (allKnown || s.to - s.from + 1 >= DEDUP_MIN_RUN)
      const seg = keep ? s : { ...s, seen: null }
      const last = parts[parts.length - 1]
      if (last && last.seen === null && seg.seen === null) last.to = seg.to
      else parts.push(seg)
    }
    out.push(`${r.rel} (Zeilen ${r.start}-${r.end} von ${r.total})`, `hash(${r.start}-${r.end})=${r.hashOf(r.lines.slice(r.start - 1, r.end))}`)
    this.merkeAnzeigen(r.abs, r.fileHash, out.slice(-1), r.lines) // Welle 89
    const ref = (s: Seg): string => {
      const k = s.seen!
      const moved = k.offset !== 0 ? ` – dort als Zeilen ${s.from + k.offset}-${s.to + k.offset}, seitdem um ${k.offset < 0 ? '+' : '-'}${Math.abs(k.offset)} verschoben` : ''
      return `${s.from}-${s.to} unverändert seit Schritt ${k.step} (siehe dort${moved})`
    }
    if (allKnown) out.push(`Zeilen ${ref(parts[0])}.`)
    else {
      for (const p of parts) {
        if (p.seen) out.push(`[Zeilen ${ref(p)}]`)
        else
          for (let n = p.from; n <= p.to; n++) {
            out.push(`${pad(n, width)}|${r.lines[n - 1]}`)
            this.record(st, n, r.lines[n - 1])
          }
      }
    }
    for (let n = r.start; n <= r.end; n++) st.changed.delete(n)
    if (r.end < r.total) out.push(`… (${r.total - r.end} weitere Zeilen folgen)`)
    if (count >= READ_HINT_AT) {
      out.push(`[Harness] Hinweis: ${r.rel} hast du in diesem Lauf schon ${count}-mal gelesen. Nutze grep/outline bzw. den Ausschnitt aus der edit_file-Ausgabe statt erneut zu lesen; ab ${READ_OUTLINE_AT} Lesungen kommt bei Bereichen über ${READ_SMALL_RANGE} Zeilen nur noch der Umriss.`)
    }
    return out.join('\n')
  }

  /** edit_file: Zeilennummern hinter dem Edit verschieben, ersetzte Zeilen vergessen, den Ausschnitt als "im Verlauf" merken. */
  recordEdit(e: EditInput): void {
    const st = this.state(e.abs)
    this.sync(st, e.hashBefore)
    const delta = e.newCount - (e.end - e.start + 1)
    const moved = new Map<number, Seen>()
    for (const [n, s] of st.lines) {
      if (n < e.start) moved.set(n, s)
      else if (n > e.end) moved.set(n + delta, s)
    }
    st.lines = moved
    const changed = new Set<number>()
    for (const n of st.changed) {
      if (n < e.start) changed.add(n)
      else if (n > e.end) changed.add(n + delta)
    }
    for (let i = 0; i < e.newCount; i++) changed.add(e.start + i)
    st.changed = changed
    st.fileHash = e.hashAfter
    st.schritte.push({ start: e.start, end: e.end, newCount: e.newCount, runde: this.antwort() }) // Welle 89
    for (const s of e.shown) for (let n = s.from; n <= s.to; n++) this.record(st, n, e.result[n - 1])
  }
}
