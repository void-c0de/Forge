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
  current: { callId: string; step: number } | null = null
  private files = new Map<string, FileState>()
  private inContext: (callId: string) => boolean = () => false

  /** Je Rundenschleife (Etappe = frischer Verlauf) setzt agent.ts die Pruefung auf den aktuellen Verlauf. */
  setContextCheck(fn: (callId: string) => boolean): void {
    this.inContext = fn
  }

  private state(abs: string): FileState {
    let st = this.files.get(abs)
    if (!st) {
      st = { fileHash: null, lines: new Map(), reads: 0, changed: new Set() }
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
    }
    st.fileHash = hash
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
    for (const s of e.shown) for (let n = s.from; n <= s.to; n++) this.record(st, n, e.result[n - 1])
  }
}
