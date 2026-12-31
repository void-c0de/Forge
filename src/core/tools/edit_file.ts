import { readFile, writeFile } from 'node:fs/promises'
import type { ToolDefinition } from '../types'
import { orte, resolveForWrite, toRel } from './paths'
import { hashLines, hashText, splitLines } from './hash'
import { langOf, outlineOf } from '../context/outline'
import { findSymbolRange } from '../context/symbol-range'
import { dekodiere, kodiere, KEIN_TEXT, type Kodierung } from './datei-text'
import { eolsNachEdits, setzeZeilen, zerlegeZeilen } from '../zeilenenden'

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
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start - 1 || end > lines.length || start > lines.length + 1) {
        return { ok: false, output: `Ungueltiger Bereich ${start}-${end}; Datei hat ${lines.length} Zeilen.` }
      }
      const expected = String(args.expected_hash ?? '').trim().toLowerCase()
      let actual = hashLines(lines.slice(start - 1, end))
      let hashOk = expected !== '' && actual === expected
      if (!hashOk && expected !== '') {
        const fuzzy = findFuzzyHashRange(lines, start, end, expected)
        if (fuzzy) {
          hint = ` (Bereich anhand expected_hash automatisch um ${fuzzy.delta > 0 ? '+' : ''}${fuzzy.delta} auf Zeilen ${fuzzy.start}-${fuzzy.end} korrigiert)`
          start = fuzzy.start
          end = fuzzy.end
          actual = expected
          hashOk = true
        }
      }
      const cached = ctx.readCache?.get(abs)
      const unchangedSinceRead = cached !== undefined && cached === hashText(text)
      if (!hashOk) {
        if (ctx.readCache && !unchangedSinceRead) {
          const reason = cached === undefined ? 'noch nicht gelesen' : 'seit dem letzten Lesen veraendert'
          const ex = selfHealExcerpt(lines, start, end)
          // Selbstheilung: nach der Ablehnung gilt die Datei mit dem mitgelieferten Ausschnitt als gelesen -> spart eine read_file-Runde
          ctx.readCache.set(abs, hashText(text))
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
        if (expected !== '') hint = ` Hinweis: expected_hash ${expected} passte nicht (Bereich hat ${actual}); da die Datei seit read_file unveraendert war, wurde trotzdem bearbeitet.`
      }
      newLines = newContent === '' ? [] : splitLines(newContent.replace(/\r\n/g, '\n'))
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
    const delta = newLines.length - removed
    const after = start + newLines.length
    const shift = delta !== 0 && after <= result.length ? [`Zeilen ab ${after} (vorher ab ${end + 1}) um ${delta > 0 ? '+' : ''}${delta} verschoben.`] : []
    return { ok: true, output: [head, ...shift, ...snip.lines].join('\n') }
  }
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
