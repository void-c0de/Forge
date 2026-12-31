// Welle 7 (CORE-B): Diff-Vorschau fuer write_file/edit_file. Der Agent haengt sie an das permission_request-Event,
// damit der Nutzer im Manuell-Modus sieht, WAS sich aendert (alte Zeilen rot, neue gruen), bevor er erlaubt.
// Liest nur, schreibt nie. Fehler (Pfad ausserhalb, Datei nicht lesbar, ungueltiger Bereich) -> undefined (dann ohne Vorschau).
import { stat } from 'node:fs/promises'
import type { DiffHunk, EditPreview, ToolCall } from '../types'
import { resolveInCwd, toRel } from './paths'
import type { Wurzel } from '../ordner'
import { hashText, splitLines } from './hash'
import { applyHunks, computeHunks, hunkLabel, HUNKS_MAX_SELECTABLE, HUNKS_MAX_TEXT_CHARS } from '../diff/hunks'
import { applyLineEdits, bindEditsToFile, checkLineEdits, parseLineEdits } from './multi_edit'
import { resolveOldTextEdit, verorte } from './edit_file'
import type { AnzeigeOrt, ReadLedger } from '../context/read-ledger'

/** Welle 89: Nachschlagen in der Tabelle der gezeigten Pruefsummen (wie edit_file/multi_edit) - die Vorschau zeigt dieselbe Stelle, die geaendert wird. */
type Nachschlag = ((hash: string, start: number, end: number) => AnzeigeOrt | null) | undefined
const nachschlag = (buch: ReadLedger | undefined, abs: string, old: string): Nachschlag => (buch ? (h, s, e) => buch.anzeigeZu(abs, hashText(old), h, s, e) : undefined)
import { leseTextDatei } from './datei-text'

/** Hoechstens so viele Zeichen je Seite (alt/neu) - laengere Texte werden an einer Zeilengrenze gekuerzt. */
export const PREVIEW_MAX_CHARS = 4000
/** Groessere Dateien werden fuer die Vorschau nicht gelesen (die Vorschau ist nur eine Hilfe, kein Muss). */
const PREVIEW_MAX_FILE_BYTES = 5 * 1024 * 1024

/** Kuerzt auf max Zeichen, moeglichst am letzten Zeilenumbruch davor. */
export function clipPreviewText(text: string, max = PREVIEW_MAX_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const cut = text.slice(0, max)
  const nl = cut.lastIndexOf('\n')
  return { text: nl > max / 2 ? cut.slice(0, nl) : cut, truncated: true }
}

/** Aktueller Inhalt der Datei (CRLF -> LF) oder null, wenn sie fehlt. Wirft bei zu grossen Dateien oder Ordnern. */
async function readCurrent(abs: string): Promise<string | null> {
  let size: number
  try {
    const st = await stat(abs)
    if (!st.isFile()) throw new Error('keine normale Datei')
    size = st.size
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  if (size > PREVIEW_MAX_FILE_BYTES) throw new Error('Datei zu gross fuer die Vorschau')
  // Welle 86: wie die Werkzeuge in der Kodierung der Datei lesen; kein verlustfrei lesbarer Text -> keine Vorschau (das Werkzeug lehnt ab)
  const d = await leseTextDatei(abs)
  if (!d.kodierung) throw new Error('kein Text')
  return d.text.replace(/\r\n/g, '\n')
}

/**
 * Welle 14 Teil 2: Aenderungsbloecke aus dem UNGEKUERZTEN Text - nur wenn es mindestens zwei gibt (sonst reicht ganz
 * erlauben/ablehnen) und die Texte nicht zu gross sind. Die IDs stimmen mit partialEditArgs ueberein (gleiche Rechnung).
 */
export function selectableHunks(oldRaw: string, newRaw: string, startLine = 1): DiffHunk[] | undefined {
  if (oldRaw.length > HUNKS_MAX_TEXT_CHARS || newRaw.length > HUNKS_MAX_TEXT_CHARS) return undefined
  const hunks = computeHunks(oldRaw, newRaw, undefined, Math.max(1, startLine))
  return hunks.length >= 2 && hunks.length <= HUNKS_MAX_SELECTABLE ? hunks : undefined
}

/**
 * Pruefung Welle 14 Teil 2: Zeilenliste -> Text, den diffLines/applyHunks genau als DIESE Zeilen lesen - auch mit Leerzeile am Ende
 * ("a\n" waere nur ['a']). edit_file zerlegt new_content mit splitLines (nur EIN abschliessender Umbruch zaehlt nicht); ohne diese
 * Darstellung verlor eine Teilannahme eine Leerzeile am Ende des ersetzten Bereichs.
 */
function linesAsDiffText(lines: string[]): string {
  return lines.length ? lines.join('\n') + '\n' : ''
}

/** edit_file: ersetzte Zeilen und neue Zeilen genau wie im Tool (new_content '' = loeschen). */
function editLines(lines: string[], start: number, end: number, newContent: unknown): { oldLines: string[]; newLines: string[] } {
  const nc = String(newContent ?? '')
  return { oldLines: lines.slice(start - 1, end), newLines: nc === '' ? [] : splitLines(nc.replace(/\r\n/g, '\n')) }
}

function result(path: string, exists: boolean, startLine: number, endLine: number, oldRaw: string, newRaw: string, hunkTexts?: { oldRaw: string; newRaw: string }): EditPreview {
  const o = clipPreviewText(oldRaw)
  const n = clipPreviewText(newRaw)
  const hunks = exists ? selectableHunks(hunkTexts?.oldRaw ?? oldRaw, hunkTexts?.newRaw ?? newRaw, startLine) : undefined
  return { path, exists, startLine, endLine, oldText: o.text, newText: n.text, truncated: o.truncated || n.truncated, ...(hunks ? { hunks } : {}) }
}

/** Vorschau fuer write_file: alte Datei komplett (Zeilen 1..Ende) gegen den neuen Inhalt. */
export async function previewWriteFile(args: Record<string, unknown>, cwd: Wurzel): Promise<EditPreview> {
  const abs = resolveInCwd(cwd, String(args.path ?? ''))
  const old = await readCurrent(abs)
  const newContent = String(args.content ?? '').replace(/\r\n/g, '\n')
  const oldLines = old === null ? [] : splitLines(old)
  const endLine = old === null || old === '' ? 0 : oldLines.length
  return result(toRel(cwd, abs), old !== null, 1, endLine, old ?? '', newContent)
}

/** edit_file-Bereich aufloesen (old_text oder start_line..end_line inkl. +-5 Fuzzy-Hash). */
function resolveSingleEdit(lines: string[], args: Record<string, unknown>, zu?: Nachschlag): { start: number; end: number; oldLines: string[]; newLines: string[] } | null {
  if (typeof args.old_text === 'string' && args.old_text !== '') {
    const m = resolveOldTextEdit(lines, args.old_text, String(args.new_content ?? ''))
    if (!m.ok) return null
    return { start: m.start, end: m.end, oldLines: lines.slice(m.start - 1, m.end), newLines: m.newLines }
  }
  let start = Number(args.start_line)
  let end = Number(args.end_line)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start - 1) return null
  const expected = String(args.expected_hash ?? '').trim().toLowerCase()
  if (expected) {
    // Welle 89: wie edit_file - mit den neuen Zeilen (gleiches Ergebnis an beiden Stellen = kein Zweifel) und vor der Bereichspruefung
    // (Nummern einer Anzeige, die es heute nicht mehr gibt, werden verlegt)
    const o = verorte(lines, start, end, expected, zu?.(expected, start, end) ?? null, editLines(lines, start, end, args.new_content).newLines)
    if (o.art === 'zweifel') return null // edit_file lehnt ab
    if (o.art === 'verlegt') { start = o.start; end = o.end }
  }
  if (end > lines.length || start > lines.length + 1) return null
  const el = editLines(lines, start, end, args.new_content)
  return { start, end, oldLines: el.oldLines, newLines: el.newLines }
}

/** Vorschau fuer edit_file: ersetzte Zeilen start_line..end_line bzw. old_text gegen new_content (gleiche Regeln wie edit_file). */
export async function previewEditFile(args: Record<string, unknown>, cwd: Wurzel, buch?: ReadLedger): Promise<EditPreview | undefined> {
  const abs = resolveInCwd(cwd, String(args.path ?? ''))
  const old = await readCurrent(abs)
  if (old === null) return undefined // edit_file schlaegt ohnehin fehl
  const r = resolveSingleEdit(splitLines(old), args, nachschlag(buch, abs, old))
  if (!r) return undefined
  return result(toRel(cwd, abs), true, r.start, r.end, r.oldLines.join('\n'), r.newLines.join('\n'), { oldRaw: linesAsDiffText(r.oldLines), newRaw: linesAsDiffText(r.newLines) })
}

/**
 * Welle 33: multi_edit als EIN Bereich (erste bis letzte geaenderte Zeile des alten Stands) gegen denselben Bereich im neuen Stand.
 * null = Aenderungen ungueltig (das Tool lehnt dann ohnehin ab).
 */
function multiEditRange(lines: string[], args: Record<string, unknown>, zu?: Nachschlag): { start: number; end: number; oldLines: string[]; newLines: string[] } | null {
  const parsed = parseLineEdits(args.edits)
  if (typeof parsed === 'string') return null
  const bound = bindEditsToFile(parsed, lines, zu)
  if (typeof bound === 'string') return null
  const sorted = checkLineEdits(bound, lines.length)
  if (typeof sorted === 'string') return null
  const { result } = applyLineEdits(lines, sorted)
  const start = sorted[0].start
  const end = Math.max(...sorted.map((e) => e.end))
  const tail = lines.length - end // unveraenderte Zeilen dahinter
  return { start, end, oldLines: lines.slice(start - 1, end), newLines: result.slice(start - 1, result.length - tail) }
}

/** Vorschau fuer multi_edit: alle Aenderungen als ein Bereich, Bloecke einzeln waehlbar (wie edit_file). */
export async function previewMultiEdit(args: Record<string, unknown>, cwd: Wurzel, buch?: ReadLedger): Promise<EditPreview | undefined> {
  const abs = resolveInCwd(cwd, String(args.path ?? ''))
  const old = await readCurrent(abs)
  if (old === null) return undefined
  const r = multiEditRange(splitLines(old), args, nachschlag(buch, abs, old))
  if (!r) return undefined
  return result(toRel(cwd, abs), true, r.start, r.end, r.oldLines.join('\n'), r.newLines.join('\n'), { oldRaw: linesAsDiffText(r.oldLines), newRaw: linesAsDiffText(r.newLines) })
}

/** Alter/neuer Text einer Aenderung (ungekuerzt) wie in der Vorschau; null = nicht berechenbar. */
async function editTexts(call: ToolCall, cwd: Wurzel, buch?: ReadLedger): Promise<{ abs: string; oldRaw: string; newRaw: string; startLine: number; lines?: string[]; start?: number; end?: number } | null> {
  const args = call.arguments ?? {}
  const abs = resolveInCwd(cwd, String(args.path ?? ''))
  const old = await readCurrent(abs)
  if (old === null) return null // neue Datei: ein einziger Block, keine Auswahl
  if (call.name === 'write_file') return { abs, oldRaw: old, newRaw: String(args.content ?? '').replace(/\r\n/g, '\n'), startLine: 1 }
  if (call.name === 'multi_edit') {
    const r = multiEditRange(splitLines(old), args, nachschlag(buch, abs, old))
    return r ? { abs, oldRaw: linesAsDiffText(r.oldLines), newRaw: linesAsDiffText(r.newLines), startLine: r.start, start: r.start, end: r.end } : null
  }
  if (call.name !== 'edit_file') return null
  const lines = splitLines(old)
  const r = resolveSingleEdit(lines, args, nachschlag(buch, abs, old))
  if (!r) return null
  return { abs, oldRaw: linesAsDiffText(r.oldLines), newRaw: linesAsDiffText(r.newLines), startLine: r.start, lines, start: r.start, end: r.end }
}

/**
 * Welle 14 Teil 2: Argumente fuer write_file/edit_file, die NUR die angenommenen Aenderungsbloecke schreiben (gleiche Bloecke wie
 * EditPreview.hunks; expected = die gezeigten Bloecke - weichen die neu berechneten ab, null). null = keine Teilannahme moeglich
 * (keine Bloecke, alle/keiner angenommen, Datei inzwischen anders, ungueltiger Bereich).
 * note = Hinweis fuer das Modell (welche Bloecke abgelehnt wurden - es kennt den neuen Inhalt nicht genau).
 */
export async function partialEditArgs(call: ToolCall, cwd: Wurzel, accepted: number[], expected?: DiffHunk[], buch?: ReadLedger): Promise<{ args: Record<string, unknown>; abs: string; note: string; acceptedCount: number; total: number } | null> {
  let t
  try {
    t = await editTexts(call, cwd, buch)
  } catch {
    return null
  }
  if (!t) return null
  const hunks = selectableHunks(t.oldRaw, t.newRaw, t.startLine)
  if (!hunks) return null
  // Die Bloecke muessen genau die sein, die der Benutzer gesehen hat (Datei inzwischen geaendert -> andere Bloecke -> nichts schreiben)
  if (expected && JSON.stringify(expected) !== JSON.stringify(hunks)) return null
  const ok = new Set(accepted.filter((id) => hunks.some((h) => h.id === id)))
  if (ok.size === 0 || ok.size === hunks.length) return null
  const merged = applyHunks(t.oldRaw, t.newRaw, ok)
  // multi_edit: die angenommenen Bloecke als EINE Aenderung ueber den ganzen Bereich (gleiche Zeilen wie die Vorschau)
  const args = call.name === 'write_file'
    ? { ...call.arguments, content: merged }
    : call.name === 'multi_edit'
      ? { path: call.arguments.path, edits: [{ start_line: t.start, end_line: t.end, new_content: merged }] }
      : { ...call.arguments, new_content: merged }
  const rejected = hunks.filter((h) => !ok.has(h.id))
  const rel = toRel(cwd, t.abs)
  const note = `Der Benutzer hat von ${hunks.length} Änderungsblöcken in ${rel} nur ${ok.size} übernommen. Abgelehnt: ${rejected.map((h) => `Block ${h.id + 1} (${hunkLabel(h)})`).join(', ')}. Die Datei enthält nur die übernommenen Blöcke – lies die Stelle neu (read_file), bevor du sie weiter änderst, und setze abgelehnte Blöcke nicht erneut um, außer der Benutzer verlangt es.`
  return { args, abs: t.abs, note, acceptedCount: ok.size, total: hunks.length }
}

/** Vorschau fuer einen Tool-Aufruf; nur write_file/edit_file/multi_edit, sonst undefined. Wirft nie. */
export async function buildEditPreview(call: ToolCall, cwd: Wurzel, buch?: ReadLedger): Promise<EditPreview | undefined> {
  try {
    if (call.name === 'write_file') return await previewWriteFile(call.arguments ?? {}, cwd)
    if (call.name === 'edit_file') return await previewEditFile(call.arguments ?? {}, cwd, buch)
    if (call.name === 'multi_edit') return await previewMultiEdit(call.arguments ?? {}, cwd, buch)
  } catch {
    /* ohne Vorschau weiter */
  }
  return undefined
}
