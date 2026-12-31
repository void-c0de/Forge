// Welle 14 Teil 2 (Punkt 8): Zeilen-Diff in Hunks (Aenderungsbloecke) zerlegen und nur ausgewaehlte Hunks anwenden.
// Rein (ohne Node-/DOM-Importe): der Agent (Berechtigungskarte: nur angenommene Bloecke schreiben), der Hauptprozess
// (Aenderungspanel: abgewaehlte Bloecke einer Datei verwerfen) und die Oberflaeche rechnen mit DERSELBEN Funktion - die
// Hunk-Nummern stimmen darum ueberall ueberein.

import type { DiffHunk, DiffLine } from '../types'
import { setzeZeilen, zerlegeZeilen } from '../zeilenenden'
export type { DiffHunk, DiffLine }

/** Zeilen ohne abschliessende Leerzeile (CRLF wird zu LF). */
export function splitDiffLines(t: string): string[] {
  if (!t) return []
  const l = t.replace(/\r\n/g, '\n').split('\n')
  if (l[l.length - 1] === '') l.pop()
  return l
}

/** Groesster Vergleichsaufwand der LCS-Tabelle; darueber: "alles raus, alles rein" (ein einziger Block). */
export const DIFF_MAX_CELLS = 250_000

/**
 * Zeilen-Diff alt -> neu (laengste gemeinsame Teilfolge). Gleiche Zeilen bleiben als Kontext stehen.
 * Sehr grosse Bloecke (> DIFF_MAX_CELLS Vergleiche) werden ohne Abgleich als "alles raus, alles rein" gezeigt.
 */
export function diffLines(oldText: string, newText: string, startLine = 1): DiffLine[] {
  const a = splitDiffLines(oldText)
  const b = splitDiffLines(newText)
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const mid: { kind: DiffLine['kind']; text: string }[] = []
  if (am.length * bm.length > DIFF_MAX_CELLS) {
    am.forEach((t) => mid.push({ kind: '-', text: t }))
    bm.forEach((t) => mid.push({ kind: '+', text: t }))
  } else {
    // dp[i][j] = LCS-Laenge von am[i..] und bm[j..]
    const n = am.length
    const m = bm.length
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = am[i] === bm[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && am[i] === bm[j]) { mid.push({ kind: ' ', text: am[i] }); i++; j++ }
      else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { if (i < n && dp[i][j + 1] === dp[i + 1][j]) { mid.push({ kind: '-', text: am[i] }); i++ } else { mid.push({ kind: '+', text: bm[j] }); j++ } }
      else { mid.push({ kind: '-', text: am[i] }); i++ }
    }
  }
  const all = [...a.slice(0, pre).map((t) => ({ kind: ' ' as const, text: t })), ...mid, ...a.slice(a.length - suf).map((t) => ({ kind: ' ' as const, text: t }))]
  let o = startLine
  let nn = startLine
  return all.map((d) => {
    if (d.kind === ' ') return { ...d, oldNo: o++, newNo: nn++ }
    if (d.kind === '-') return { ...d, oldNo: o++ }
    return { ...d, newNo: nn++ }
  })
}

/** Standard-Umgebung je Block (wie git diff). Liegen zwei Aenderungen hoechstens 2*context Zeilen auseinander, ist es EIN Block. */
export const HUNK_CONTEXT = 3

/** Aenderungsbereiche (Indizes in der Diff-Liste) - jeder Bereich ist eine ununterbrochene Folge von '-'/'+'. */
function changeRuns(lines: DiffLine[]): { from: number; to: number }[] {
  const runs: { from: number; to: number }[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].kind === ' ') { i++; continue }
    const from = i
    while (i < lines.length && lines[i].kind !== ' ') i++
    runs.push({ from, to: i }) // to exklusiv
  }
  return runs
}

/** Bereiche zu Bloecken gruppieren (Abstand <= 2*context gleiche Zeilen = derselbe Block). */
function groupRuns(lines: DiffLine[], context: number): { from: number; to: number }[][] {
  const groups: { from: number; to: number }[][] = []
  for (const r of changeRuns(lines)) {
    const g = groups[groups.length - 1]
    if (g && r.from - g[g.length - 1].to <= 2 * context) g.push(r)
    else groups.push([r])
  }
  return groups
}

/** Hunks aus einem fertigen Diff (diffLines). */
export function hunksOfDiff(lines: DiffLine[], context = HUNK_CONTEXT, startLine = 1): DiffHunk[] {
  const out: DiffHunk[] = []
  for (const g of groupRuns(lines, context)) {
    const from = Math.max(0, g[0].from - context)
    const to = Math.min(lines.length, g[g.length - 1].to + context)
    const part = lines.slice(from, to)
    const oldNos = part.filter((l) => l.kind !== '+').map((l) => l.oldNo!)
    const newNos = part.filter((l) => l.kind !== '-').map((l) => l.newNo!)
    // Start auch bei reinem Einfuegen/Loeschen ohne Umgebung sinnvoll (Zeile davor + 1)
    const before = lines.slice(0, from)
    const lastOld = [...before].reverse().find((l) => l.oldNo !== undefined)?.oldNo ?? startLine - 1
    const lastNew = [...before].reverse().find((l) => l.newNo !== undefined)?.newNo ?? startLine - 1
    out.push({
      id: out.length,
      oldStart: oldNos.length ? oldNos[0] : lastOld + 1,
      oldCount: oldNos.length,
      newStart: newNos.length ? newNos[0] : lastNew + 1,
      newCount: newNos.length,
      added: part.filter((l) => l.kind === '+').length,
      removed: part.filter((l) => l.kind === '-').length,
      lines: part
    })
  }
  return out
}

/** Hunks alt -> neu (startLine = Zeilennummer der ersten Zeile, z. B. bei edit_file der Anfang des ersetzten Bereichs). */
export function computeHunks(oldText: string, newText: string, context = HUNK_CONTEXT, startLine = 1): DiffHunk[] {
  return hunksOfDiff(diffLines(oldText, newText, startLine), context, startLine)
}

/**
 * Nur die angenommenen Bloecke anwenden: Ergebnis = alter Text, in dem genau die Bloecke aus `accepted` (Hunk-IDs wie in
 * computeHunks mit derselben Umgebung) durch den neuen Text ersetzt sind. Alle angenommen = neuer Text, keiner = alter Text
 * (jeweils byte-genau). Zeilenende: CRLF, wenn der neue (bzw. bei keinem Block der alte) Text CRLF benutzt.
 * Abschliessender Zeilenumbruch: der des neuen Textes, wenn der letzte Block angenommen ist und bis ans Dateiende reicht, sonst der alte.
 */
export function applyHunks(oldText: string, newText: string, accepted: Iterable<number>, context = HUNK_CONTEXT): string {
  const lines = diffLines(oldText, newText)
  const groups = groupRuns(lines, context)
  const ok = new Set(accepted)
  if (groups.every((_, i) => ok.has(i))) return newText
  if (!groups.some((_, i) => ok.has(i))) return oldText
  // Index in der Diff-Liste -> Block-ID
  const groupOf = new Int32Array(lines.length).fill(-1)
  groups.forEach((g, gi) => { for (const r of g) for (let k = r.from; k < r.to; k++) groupOf[k] = gi })
  // Welle 86: Zeilenende je Zeile aus dem Text, aus dem die Zeile stammt (gleiche und neue Zeilen: neuer Stand, zurueckgeholte: alter)
  const eolAlt = zerlegeZeilen(oldText).eols
  const eolNeu = zerlegeZeilen(newText).eols
  const out: string[] = []
  const outEol: string[] = []
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k]
    const take = l.kind === ' ' || ok.has(groupOf[k])
    if (l.kind !== ' ' && (l.kind === '+') !== take) continue
    out.push(l.text)
    outEol.push((l.kind === '-' ? eolAlt[l.oldNo! - 1] : eolNeu[l.newNo! - 1]) ?? '')
  }
  const eol = (newText.includes('\r\n') || (!newText.includes('\n') && oldText.includes('\r\n'))) ? '\r\n' : '\n'
  // Abschliessender Umbruch: gehoert zum letzten Block, wenn dieser bis ans Ende einer der beiden Dateien reicht
  const lastGroup = groups.length - 1
  const lastChange = groups[lastGroup][groups[lastGroup].length - 1].to
  const reachesEnd = !lines.slice(lastChange).some((l) => l.kind === ' ')
  const trailing = reachesEnd && ok.has(lastGroup) ? /\n$/.test(newText) : /\n$/.test(oldText)
  if (!out.length) return ''
  return setzeZeilen(out, outEol, trailing, eol)
}

/** Kurzbeschreibung eines Blocks fuer Hinweise/Anzeige: "Zeilen 10–14 (+3 −1)". */
export function hunkLabel(h: DiffHunk): string {
  const end = h.newCount > 0 ? h.newStart + h.newCount - 1 : h.newStart
  const range = h.newCount > 1 ? `Zeilen ${h.newStart}–${end}` : `Zeile ${h.newStart}`
  return `${range} (+${h.added} −${h.removed})`
}

/** Hoechstens so viele Bloecke werden zur Auswahl angeboten (darueber nur ganz erlauben/ablehnen). */
export const HUNKS_MAX_SELECTABLE = 60
/** Hoechstens so viele Zeichen je Seite, damit Bloecke berechnet werden (grosse Dateien: nur ganz erlauben/ablehnen). */
export const HUNKS_MAX_TEXT_CHARS = 400_000
