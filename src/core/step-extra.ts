// Welle 74: Zusatzangaben eines Schritts nur fuer die Anzeige (Unterschied, Bilder). Sie stehen an der tool-Nachricht im Verlauf (extra) und
// am Ereignis tool_result, gehen aber nie ans Modell (toOpenAiMessages nimmt nur role/content/Tool-Felder) - der KV-Cache bleibt gueltig.
import { diffLines, hunksOfDiff } from './diff/hunks'
import type { StepDiff, StepDiffLine, StepExtra, StepImage } from './types'

/** So viele Zeilen merkt sich ein Schritt je Datei; der Rest steht als "… N weitere Zeilen" (ganz: Reiter Aenderungen). */
export const STEP_DIFF_MAX_LINES = 160
export const STEP_DIFF_LINE_CHARS = 400
/** Groessere Dateien vergleicht Forge je Schritt nicht (Rechenzeit waehrend des Laufs). */
export const STEP_DIFF_MAX_BYTES = 1_000_000

/** Unterschied einer Datei vor und nach einem Schritt: Zeilen mit etwas Umgebung, gekuerzt. null = nichts geaendert oder zu gross. */
export function stepDiff(path: string, before: string | null, after: string): StepDiff | null {
  const old = before ?? ''
  if (before !== null && old === after) return null
  if (old.length > STEP_DIFF_MAX_BYTES || after.length > STEP_DIFF_MAX_BYTES) return null
  const all = diffLines(old, after)
  const added = all.filter((l) => l.kind === '+').length
  const removed = all.filter((l) => l.kind === '-').length
  const lines: StepDiffLine[] = []
  let more = 0
  const hunks = hunksOfDiff(all, 2)
  hunks.forEach((h, i) => {
    if (i > 0 && lines.length < STEP_DIFF_MAX_LINES) lines.push({ k: '…', t: '' })
    for (const l of h.lines) {
      if (lines.length >= STEP_DIFF_MAX_LINES) { more++; continue }
      const t = l.text.length > STEP_DIFF_LINE_CHARS ? l.text.slice(0, STEP_DIFF_LINE_CHARS - 1) + '…' : l.text
      const n = l.kind === '-' ? l.oldNo : l.newNo
      lines.push(n === undefined ? { k: l.kind, t } : { k: l.kind, t, n })
    }
  })
  return { path, kind: before === null ? 'created' : 'modified', added, removed, lines, ...(more ? { more } : {}) }
}

/** Rohes Bild aus einem Werkzeug (MCP, Browser). */
export interface RawStepImage { data: Uint8Array; name: string }
type Saver = (img: RawStepImage) => StepImage | null
let saver: Saver | null = null
/** Hauptprozess: legt Bilder unter <Daten>/attachments ab. Ohne (Tests, Bench): Bilder entfallen. */
export function setStepImageSaver(f: Saver | null): void { saver = f }
export function saveStepImages(imgs: readonly RawStepImage[] | undefined): StepImage[] {
  const out: StepImage[] = []
  for (const i of imgs ?? []) {
    try {
      const s = saver?.(i)
      if (s) out.push(s)
    } catch { /* Bild nicht speicherbar: nur die Vorschau fehlt */ }
  }
  return out
}

/** Angaben zusammenfuehren; leer = undefined (kein Feld im Verlauf). */
export function mergeExtra(...parts: (StepExtra | undefined)[]): StepExtra | undefined {
  const diffs = parts.flatMap((p) => p?.diffs ?? [])
  const images = parts.flatMap((p) => p?.images ?? [])
  const command = parts.map((p) => p?.command).filter(Boolean).at(-1)
  const background = parts.map((p) => p?.background).filter(Boolean).at(-1)
  const pruefbefehl = parts.map((p) => p?.pruefbefehl).filter(Boolean).at(-1)
  return diffs.length || images.length || command || background || pruefbefehl ? { ...(diffs.length ? { diffs } : {}), ...(images.length ? { images } : {}), ...(command ? { command } : {}), ...(background ? { background } : {}), ...(pruefbefehl ? { pruefbefehl } : {}) } : undefined
}
