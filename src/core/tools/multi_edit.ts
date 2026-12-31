// Welle 33 B1: mehrere Aenderungen in EINER Datei in einem Aufruf (spart Runden und damit Einlese-Zeit).
// Gleiche Regeln wie edit_file: Lese-Pflicht (Datei seit read_file unveraendert, sonst expected_hash je Aenderung), alle Zeilennummern
// beziehen sich auf den Stand VOR dem Aufruf, Ausschnitt der neuen Zeilen +-3 mit hash in der Antwort, Lese-Buch (Welle 27).
// Atomar: passt eine Aenderung nicht (Bereich, Ueberlappung, Hash), wird nichts geschrieben.
import { readFile, writeFile } from 'node:fs/promises'
import type { ToolDefinition } from '../types'
import { orte, resolveForWrite, toRel } from './paths'
import { hashLines, hashText, splitLines } from './hash'
import { dekodiere, kodiere, KEIN_TEXT, type Kodierung } from './datei-text'
import { eolsNachEdits, setzeZeilen, zerlegeZeilen } from '../zeilenenden'
import { ankerAusschnitt, EDIT_CONTEXT, EDIT_SNIPPET_MAX, frischeNummern, hashPassteNicht, resolveOldTextEdit, selfHealExcerpt, verlegtHinweis, verorte, wiederholtHinweis } from './edit_file'
import { fingerabdruck, type AnzeigeOrt } from '../context/read-ledger'

export const MULTI_EDIT_TOOL = 'multi_edit'
/** Hoechstens so viele Aenderungen je Aufruf (mehr = lieber write_file). */
export const MULTI_EDIT_MAX = 30

export interface LineEdit {
  start: number
  end: number
  newContent: string
  expectedHash: string
  oldText?: string
  newLinesOverride?: string[]
  fuzzyNote?: string
  /** Welle 89: Nummer im Aufruf (1-basiert), Stelle durch die Pruefsumme belegt, bzw. Pruefsumme passt auf mehrere andere Stellen (Text der Ablehnung) */
  nr?: number
  belegt?: boolean
  mehrdeutig?: string
  veraltet?: boolean
}

/** edits-Argument (Array oder JSON-Text aus dem Text-Fallback) -> Liste; Fehlertext bei falscher Form. */
export function parseLineEdits(raw: unknown): LineEdit[] | string {
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return 'edits muss eine Liste von {start_line, end_line, new_content} (oder {old_text, new_content}) sein.'
    }
  }
  if (!Array.isArray(v) || v.length === 0) return 'edits muss eine nicht leere Liste von {start_line, end_line, new_content} (oder {old_text, new_content}) sein.'
  if (v.length > MULTI_EDIT_MAX) return `Höchstens ${MULTI_EDIT_MAX} Änderungen je Aufruf – teile den Aufruf oder nutze write_file.`
  const out: LineEdit[] = []
  for (const e of v) {
    if (!e || typeof e !== 'object') return 'Jede Änderung braucht start_line/end_line (oder old_text) und new_content.'
    const o = e as Record<string, unknown>
    const oldText = typeof o.old_text === 'string' && o.old_text !== '' ? o.old_text : undefined
    out.push({ start: Number(o.start_line), end: Number(o.end_line), newContent: String(o.new_content ?? ''), expectedHash: String(o.expected_hash ?? '').trim().toLowerCase(), ...(oldText ? { oldText } : {}) })
  }
  return out
}

/** Welle 87: so viele Fehler eines Aufrufs bekommen einen Ausschnitt der gemeinten Stelle (die uebrigen nur ihren Satz). */
const FEHLER_MIT_AUSSCHNITT = 3
const bereichUngueltig = (e: LineEdit, lineCount: number): boolean =>
  !Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < 1 || e.end < e.start - 1 || e.end > lineCount || e.start > lineCount + 1
const bereichFehler = (i: number, e: LineEdit, lineCount: number): string => `Änderung ${i + 1}: ungültiger Bereich ${e.start}-${e.end}; Datei hat ${lineCount} Zeilen.`

/**
 * Welle 38: Loest old_text und verschobene expected_hash gegen die echten Dateizeilen auf. Welle 87: prueft ALLE Eintraege und
 * nennt alle Fehler in einer Antwort (je Zeile einer, die ersten mit Ausschnitt der gemeinten Stelle) - vorher nur den ersten.
 * Welle 89: verschobene Zeilen wie edit_file (verorte): sicher verlegt, oder bei zwei moeglichen Stellen abgelehnt. anzeigeZu = Tabelle im Lese-Buch.
 */
export function bindEditsToFile(edits: LineEdit[], lines: string[], anzeigeZu?: (hash: string, start: number, end: number) => AnzeigeOrt | null, nachfragen?: LineEdit[]): LineEdit[] | string {
  const bound: LineEdit[] = []
  const fehler: string[] = []
  let ausschnitte = 0
  let ablehnen = false
  for (const [i, roh] of edits.entries()) {
    const e = { ...roh, nr: i + 1 }
    if (e.oldText !== undefined) {
      const m = resolveOldTextEdit(lines, e.oldText, e.newContent)
      if (!m.ok) {
        ablehnen = true
        const ex = m.anchorLine && ausschnitte++ < FEHLER_MIT_AUSSCHNITT ? `\nAktueller Ausschnitt um Zeile ${m.anchorLine}:\n${ankerAusschnitt(lines, m.anchorLine, m.anchorEnd ?? m.anchorLine).text}` : ''
        fehler.push(`Änderung ${i + 1}: ${m.error}${ex}`)
        continue
      }
      bound.push({ ...e, start: m.start, end: m.end, newLinesOverride: m.newLines })
      continue
    }
    if (Number.isInteger(e.start) && Number.isInteger(e.end) && e.start >= 1 && e.end >= e.start - 1 && e.expectedHash !== '') {
      const o = verorte(lines, e.start, e.end, e.expectedHash, anzeigeZu?.(e.expectedHash, e.start, e.end) ?? null, newLinesOf(e))
      if (o.art === 'zweifel') {
        ablehnen = true
        fehler.push(`Änderung ${i + 1}: ${o.text}`)
        if (o.nochmal) nachfragen?.push(e) // nachfragen: diese Eintraege haben gesagt bekommen, was ein unveraenderter zweiter Aufruf aendert
        continue
      }
      if (o.art === 'verlegt') {
        bound.push({ ...e, start: o.start, end: o.end, belegt: true, fuzzyNote: `Änderung ${i + 1}: ${verlegtHinweis(e.start, o)}${o.wiederholt ? `; ${wiederholtHinweis(o)}` : ''}` })
        continue
      }
      if (bereichUngueltig(e, lines.length)) fehler.push(bereichFehler(i, e, lines.length))
      bound.push({ ...e, ...(o.art === 'belegt' ? { belegt: true, ...(o.wiederholt ? { fuzzyNote: `Änderung ${i + 1}: ${wiederholtHinweis(e)}` } : {}) } : {}), ...(o.art === 'mehrdeutig' || o.art === 'veraltet' ? { mehrdeutig: o.text, ...(o.art === 'veraltet' ? { veraltet: true } : {}) } : {}) })
      continue
    }
    // ungueltige Bereiche nur mitnennen, wenn es ohnehin eine Ablehnung gibt (sonst meldet sie checkLineEdits wie bisher)
    if (bereichUngueltig(e, lines.length)) fehler.push(bereichFehler(i, e, lines.length))
    bound.push(e)
  }
  return ablehnen ? fehler.join('\n') : bound
}

/** Prueft Bereiche gegen die Zeilenzahl und auf Ueberlappung; sortiert nach Position. Fehlertext (Welle 87: alle Fehler, je Zeile einer) oder sortierte Liste. */
export function checkLineEdits(edits: LineEdit[], lineCount: number): LineEdit[] | string {
  const ungueltig = [...edits.entries()].filter(([, e]) => bereichUngueltig(e, lineCount)).map(([i, e]) => bereichFehler(i, e, lineCount))
  if (ungueltig.length) return ungueltig.join('\n')
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
  const ueber: string[] = []
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1]
    const c = sorted[i]
    // Ueberlappung: c beginnt in p; zwei Einfuegungen an derselben Stelle sind mehrdeutig
    if (c.start <= p.end || (c.start === p.start && c.end === c.start - 1 && p.end === p.start - 1)) {
      ueber.push(`Änderungen überlappen (Zeilen ${p.start}-${p.end} und ${c.start}-${c.end}). Fasse sie zu einer Änderung zusammen.`)
    }
  }
  return ueber.length ? ueber.join('\n') : sorted
}

/** Neue Zeilen einer Aenderung (gleiche Regeln wie edit_file: leer = loeschen). */
export function newLinesOf(e: LineEdit): string[] {
  if (e.newLinesOverride) return e.newLinesOverride
  return e.newContent === '' ? [] : splitLines(e.newContent.replace(/\r\n/g, '\n'))
}

/** Wendet sortierte, nicht ueberlappende Aenderungen an; Zeilennummern beziehen sich auf lines (Stand vor dem Aufruf). */
export function applyLineEdits(lines: string[], sorted: LineEdit[]): { result: string[]; placed: { start: number; newCount: number; removed: number }[]; steps: { start: number; end: number; newCount: number; result: string[] }[] } {
  let cur = lines
  let shift = 0
  const placed: { start: number; newCount: number; removed: number }[] = []
  const steps: { start: number; end: number; newCount: number; result: string[] }[] = []
  for (const e of sorted) {
    const nl = newLinesOf(e)
    const s = e.start + shift
    const en = e.end + shift
    cur = [...cur.slice(0, s - 1), ...nl, ...cur.slice(en)]
    steps.push({ start: s, end: en, newCount: nl.length, result: cur })
    placed.push({ start: s, newCount: nl.length, removed: e.end - e.start + 1 })
    shift += nl.length - (e.end - e.start + 1)
  }
  return { result: cur, placed, steps }
}

/** Ausschnitt um alle Aenderungen (neue Zeilen +-3, ueberlappende Bereiche zusammengelegt), je Block mit hash wie read_file. */
export function multiSnippet(result: string[], placed: { start: number; newCount: number }[]): { lines: string[]; shown: { from: number; to: number }[] } {
  if (!result.length) return { lines: [], shown: [] }
  const blocks: { from: number; to: number; inner: { from: number; to: number }[] }[] = []
  for (const p of placed) {
    const from = Math.max(1, p.start - EDIT_CONTEXT)
    const to = Math.min(result.length, p.start + p.newCount - 1 + EDIT_CONTEXT)
    if (to < from) continue
    const last = blocks.at(-1)
    if (last && from <= last.to + 1) {
      last.to = Math.max(last.to, to)
      last.inner.push({ from: p.start, to: p.start + p.newCount - 1 })
    } else blocks.push({ from, to, inner: [{ from: p.start, to: p.start + p.newCount - 1 }] })
  }
  const width = String(Math.max(...blocks.map((b) => b.to), 1)).length
  const lines: string[] = []
  const shown: { from: number; to: number }[] = []
  for (const b of blocks) {
    lines.push(`hash(${b.from}-${b.to})=${hashLines(result.slice(b.from - 1, b.to))}`)
    // grosse Bloecke: nur Raender (Rest steht in new_content)
    const parts = b.to - b.from + 1 > EDIT_SNIPPET_MAX
      ? [{ from: b.from, to: Math.min(b.to, b.from + 2 * EDIT_CONTEXT) }, { from: Math.max(b.from, b.to - 2 * EDIT_CONTEXT), to: b.to }]
      : [{ from: b.from, to: b.to }]
    parts.forEach((s, i) => {
      if (i > 0) lines.push(`… (Zeilen ${parts[i - 1].to + 1}-${s.from - 1} wie in new_content)`)
      for (let n = s.from; n <= s.to; n++) lines.push(`${String(n).padStart(width, '0')}|${result[n - 1]}`)
      shown.push(s)
    })
  }
  return { lines, shown }
}

export const multiEditTool: ToolDefinition = {
  name: MULTI_EDIT_TOOL,
  kind: 'write',
  description:
    'Mehrere Aenderungen in EINER Datei atomar: je Eintrag per old_text oder start_line..end_line (Stand vor Aufruf, nicht ueberlappend). Antwort zeigt +-3 Zeilen mit hash.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      edits: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            start_line: { type: 'integer' },
            end_line: { type: 'integer' },
            old_text: { type: 'string', description: 'eindeutiger alter Block' },
            expected_hash: { type: 'string', description: 'optional, aus read_file' },
            new_content: { type: 'string' }
          },
          required: ['new_content']
        }
      }
    },
    required: ['path', 'edits']
  },
  async run(args, ctx) {
    const abs = resolveForWrite(orte(ctx), String(args.path ?? ''))
    const rel = toRel(orte(ctx), abs)
    const parsed = parseLineEdits(args.edits)
    if (typeof parsed === 'string') return { ok: false, output: parsed }
    let text: string
    let kodierung: Kodierung
    try {
      // Welle 86: Kodierung und Zeilenende je Zeile bleiben erhalten (wie edit_file)
      const d = dekodiere(await readFile(abs))
      if (!d) return { ok: false, output: `multi_edit abgelehnt (nichts geschrieben): ${KEIN_TEXT}` }
      text = d.text
      kodierung = d.kodierung
    } catch (e) {
      return { ok: false, output: `Datei nicht lesbar: ${rel} (${(e as Error).message})` }
    }
    const hadTrailingNl = text.endsWith('\n')
    const { lines, eols } = zerlegeZeilen(text)
    const nachfragen: LineEdit[] = []
    const bound = bindEditsToFile(parsed, lines, ctx.readLedger ? (h, s, e) => ctx.readLedger!.anzeigeZu(abs, hashText(text), h, s, e) : undefined, nachfragen)
    if (typeof bound === 'string') {
      ctx.readCache?.set(abs, hashText(text))
      const out = `multi_edit abgelehnt (nichts geschrieben): ${bound}`
      ctx.readLedger?.merkeAnzeigen(abs, hashText(text), out.split('\n'), lines) // Welle 89: die gezeigten Stellen tragen Pruefsummen
      for (const e of nachfragen) ctx.readLedger?.merkeNachfrage(abs, hashText(text), e.expectedHash, e.start, e.end, fingerabdruck(newLinesOf(e).join('\n')))
      return { ok: false, output: out }
    }
    // Welle 89: einmal gezeigt, dann gilt das Wort des Modells - Anzeigen, die es nach einem fremden Eingriff nicht mehr gibt, fallen aus der Tabelle
    for (const e of bound) if (e.veraltet) ctx.readLedger?.vergissAnzeige(abs, e.expectedHash)
    const sorted = checkLineEdits(bound, lines.length)
    if (typeof sorted === 'string') return { ok: false, output: `multi_edit abgelehnt (nichts geschrieben): ${sorted}` }
    // Lese-Pflicht wie edit_file: Datei seit read_file unveraendert ODER jede Aenderung per old_text / expected_hash belegt
    const cached = ctx.readCache?.get(abs)
    const unchangedSinceRead = cached !== undefined && cached === hashText(text)
    const verifiedEdit = (e: LineEdit): boolean => e.oldText !== undefined || e.belegt === true || (e.expectedHash !== '' && hashLines(lines.slice(e.start - 1, e.end)) === e.expectedHash)
    if (!unchangedSinceRead && !sorted.every(verifiedEdit)) {
      if (ctx.readCache) {
        const reason = cached === undefined ? 'noch nicht gelesen' : 'seit dem letzten Lesen veraendert'
        const first = sorted[0]!
        const ex = selfHealExcerpt(lines, first.start, first.end)
        ctx.readCache.set(abs, hashText(text))
        ctx.readLedger?.merkeAnzeigen(abs, hashText(text), ex.text.split('\n'), lines)
        return { ok: false, output: `multi_edit abgelehnt: ${rel} ist ${reason} (normalerweise zuerst read_file, nichts geschrieben). Aktueller Ausschnitt Zeilen ${ex.from}-${ex.to} von ${lines.length} (Datei gilt jetzt als gelesen):\n${ex.text}` }
      }
      const bad = sorted.find((e) => !verifiedEdit(e))!
      const actual = hashLines(lines.slice(bad.start - 1, bad.end))
      return { ok: false, output: `Hash-Konflikt in ${rel} Zeilen ${bad.start}-${bad.end}: erwartet ${bad.expectedHash || '(leer)'}, aktuell ${actual}. Nichts geschrieben – lies den Bereich erneut.` }
    }
    // Welle 89: Pruefsumme gehoert nachweislich zu anderen Zeilen -> nicht mehr still aendern
    const mehr = sorted.filter((e) => e.mehrdeutig)
    if (mehr.length) {
      const ex = selfHealExcerpt(lines, mehr[0]!.start, mehr[0]!.end)
      ctx.readLedger?.merkeAnzeigen(abs, hashText(text), ex.text.split('\n'), lines)
      return { ok: false, output: `multi_edit abgelehnt (nichts geschrieben): ${mehr.map((e) => `Änderung ${e.nr}: ${e.mehrdeutig}`).join('\n')}\nAktueller Ausschnitt Zeilen ${ex.from}-${ex.to} von ${lines.length}:\n${ex.text}` }
    }
    // Welle 89: was edit_file meldet, meldet multi_edit auch - verlegte Bereiche und Pruefsummen, die nicht passten (bisher still)
    const unpassend = sorted.filter((e) => !verifiedEdit(e) && e.expectedHash !== '')
    const hinweise = [...sorted.filter((e) => e.fuzzyNote).map((e) => `${e.fuzzyNote}.`), ...unpassend.map((e) => `Änderung ${e.nr}: ${hashPassteNicht(e.expectedHash, hashLines(lines.slice(e.start - 1, e.end)))}`)]
    const { result, placed, steps } = applyLineEdits(lines, sorted)
    const out = setzeZeilen(result, eolsNachEdits(eols, sorted.map((e) => ({ start: e.start, end: e.end, neu: newLinesOf(e).length }))), hadTrailingNl)
    const bytes = kodiere(out, kodierung)
    if (typeof bytes === 'string') return { ok: false, output: `multi_edit abgelehnt (nichts geschrieben): ${bytes}` }
    await writeFile(abs, bytes)
    ctx.readCache?.set(abs, hashText(out))
    const snip = multiSnippet(result, placed)
    // Lese-Buch: jede Aenderung der Reihe nach (Zwischenstaende), der Ausschnitt zaehlt zum Endstand
    if (ctx.readLedger) {
      let before = hashText(text)
      steps.forEach((s, i) => {
        const last = i === steps.length - 1
        const after = last ? hashText(out) : hashText(s.result.join('\n'))
        ctx.readLedger!.recordEdit({ abs, start: s.start, end: s.end, newCount: s.newCount, result: s.result, hashBefore: before, hashAfter: after, shown: last ? snip.shown : [] })
        before = after
      })
    }
    const removed = placed.reduce((a, p) => a + p.removed, 0)
    const inserted = placed.reduce((a, p) => a + p.newCount, 0)
    ctx.readLedger?.merkeAnzeigen(abs, hashText(out), snip.lines, result) // Welle 89
    const head = `bearbeitet: ${rel} (${sorted.length} Änderung${sorted.length === 1 ? '' : 'en'}: ${removed} Zeilen entfernt, ${inserted} eingefügt; jetzt ${result.length} Zeilen)${hinweise.length ? ` ${hinweise.join(' ')}` : ''}`
    const map = sorted.map((e, i) => `  ${e.start}-${e.end} → jetzt ${placed[i].newCount ? `${placed[i].start}-${placed[i].start + placed[i].newCount - 1}` : `gelöscht (vor ${placed[i].start})`}`)
    // Welle 89: hinter der letzten Aenderung haben sich die Zeilen verschoben -> frische Pruefsumme fuer die Nummern von jetzt (wie edit_file)
    const letzte = placed[placed.length - 1]!
    const frisch = result.length !== lines.length ? frischeNummern(ctx.readLedger, abs, hashText(out), result, letzte.start + letzte.newCount, snip.lines) : []
    return { ok: true, output: [head, 'Neue Positionen:', ...map, ...frisch, ...snip.lines].join('\n') }
  }
}
