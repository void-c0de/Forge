import { stat } from 'node:fs/promises'
import type { ToolDefinition } from '../types'
import { orte, pfadInfo, resolveInCwd, toRel, ToolError } from './paths'
import { hashLines, hashText, splitLines } from './hash'
import { READ_DIET_LINES } from '../types'
import { langOf, outlineOf } from '../context/outline'
import { findSymbolRange } from '../context/symbol-range'
import { readGitDiff } from '../git/working-tree'
import { hostPlatform, isWindows, type HostPlatform } from '../platform'
import { kodierungsZeile, leseTextDatei } from './datei-text'

// Welle 9 CORE-A: Lese-Diaet - grosse Datei ohne expliziten Bereich liefert Umriss statt 200 roher Zeilen.
export const READ_DIET_OUTLINE_MAX = 40
/** Welle 13b: groessere Dateien liest read_file nicht ganz in den Speicher (Logs, Dumps, Binaerdaten). */
export const READ_FILE_MAX_BYTES = 4 * 1024 * 1024
export function tooBigNote(rel: string, bytes: number, platform: HostPlatform = hostPlatform()): string {
  const mb = (bytes / 1048576).toFixed(1).replace('.', ',')
  // Pruefung 13b: Windows-Shell ist cmd.exe (kein head/tail/sed) - dort PowerShell-Beispiel nennen
  const cut = isWindows(platform)
    ? `powershell -NoProfile -Command "Get-Content -LiteralPath '${rel}' | Select-Object -Skip 99 -First 100"`
    : `sed -n '100,200p' '${rel}' oder head/tail`
  return `Datei nicht gelesen: ${rel} ist zu groß für read_file (${mb} MB, Grenze ${READ_FILE_MAX_BYTES / 1048576} MB). Suche gezielt mit grep (Muster) oder lies einen Ausschnitt mit run_command (z. B. ${cut}).`
}
/** Welle 27: Standard-Lesebereich (start_line ohne end_line bzw. grosse Datei) und Hoechstbereich je Aufruf. */
export const READ_DEFAULT_LINES = 120
export const READ_MAX_LINES = 300
/** Welle 27: Zeichen-Grenze einer read_file-Ausgabe (unter MAX_OUTPUT_CHARS) - lieber am Ende abschneiden ("weitere Zeilen
 *  folgen") als dass trimOutput die Mitte herausnimmt (sonst hielte das Lese-Buch ungesehene Zeilen fuer bekannt). */
export const READ_MAX_CHARS = 11000
/** Welle 60: Hoechstzahl Dateien pro Batch-Aufruf von read_file (files=[...]). */
export const READ_BATCH_MAX = 5
export function readDietNote(total: number): string {
  return `Datei hat ${total} Zeilen; lies gezielt mit start_line/end_line (max ${READ_MAX_LINES}) oder nutze grep.`
}

export const readFileTool: ToolDefinition = {
  name: 'read_file',
  kind: 'read',
  description:
    'Liest Zeilen (Std 120, max 300), ein Symbol (symbol), mehrere Dateien (files) oder git_diff=true. NNN|inhalt + hash. >200 Z ohne Bereich: Umriss.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'relativ ("." bei git_diff)' },
      start_line: { type: 'integer', description: 'ab 1' },
      end_line: { type: 'integer', description: 'Std start+119' },
      symbol: { type: 'string', description: 'Symbolname' },
      git_diff: { type: 'boolean', description: 'git diff' },
      files: { type: 'array', description: 'bis 5 [{path,start_line?,end_line?,symbol?}]' }
    },
    required: []
  },
  async run(args, ctx) {
    // Welle 60: Batch-Lesen mehrerer Dateien in einer Runde (spart Runden & Thinking-Zeit)
    if (Array.isArray(args.files) && args.files.length > 0) {
      const items = args.files.slice(0, READ_BATCH_MAX).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      if (!items.length) return { ok: false, output: 'read_file: files-Liste enthält keine gültigen Einträge ({path, start_line?, end_line?, symbol?}).' }
      const budgetEach = Math.max(2000, Math.floor(READ_MAX_CHARS / items.length))
      // Ein gesperrter Pfad verwirft nicht die anderen Dateien des Aufrufs
      const results = await Promise.all(items.map((it) => readSingleFile(it, ctx, budgetEach).catch((e: unknown) => {
        if (e instanceof ToolError) return { ok: false, output: e.message }
        throw e
      })))
      const ok = results.some((r) => r.ok)
      const note = args.files.length > READ_BATCH_MAX ? `\n(Hinweis: max ${READ_BATCH_MAX} Dateien je Batch-Aufruf, Rest weggelassen.)` : ''
      return { ok, output: results.map((r) => r.output).join('\n\n---\n\n') + note }
    }
    return readSingleFile(args, ctx, READ_MAX_CHARS)
  }
}

async function readSingleFile(args: Record<string, unknown>, ctx: Parameters<ToolDefinition['run']>[1], charLimit: number): Promise<{ ok: boolean; output: string }> {
    const rawPath = String(args.path ?? '')
    if (!rawPath.trim()) return { ok: false, output: 'read_file: path (oder files) fehlt.' }
    const abs = resolveInCwd(orte(ctx), rawPath)
    if (args.git_diff === true) {
      const z = pfadInfo(orte(ctx), rawPath)
      return z.ok && !z.folder.main ? readGitDiff(z.folder.path, z.rel, { fremd: z.folder.access !== 'aendern' }) : readGitDiff(ctx.cwd, toRel(orte(ctx), abs))
    }
    let text: string
    let kodNote = '' // Welle 86: Tatsachenzeile, wenn die Datei nicht als UTF-8 gespeichert ist (immer ganz hinten)
    try {
      // Welle 13b: Groesse vor dem Lesen pruefen (sonst landet z. B. ein 500-MB-Log komplett im Speicher)
      const st = await stat(abs)
      if (st.isDirectory()) return { ok: false, output: `Datei nicht lesbar: ${toRel(orte(ctx), abs)} ist ein Ordner – nutze list_files.` }
      if (st.size > READ_FILE_MAX_BYTES) return { ok: false, output: tooBigNote(toRel(orte(ctx), abs), st.size) }
      // Welle 86: in der Kodierung der Datei lesen (BOM gehoert nicht zum Text) - so sieht das Modell, was edit_file spaeter findet
      const d = await leseTextDatei(abs)
      text = d.text
      const zeile = kodierungsZeile(d.kodierung)
      if (zeile) kodNote = `\n${zeile}`
    } catch (e) {
      return { ok: false, output: `Datei nicht lesbar: ${toRel(orte(ctx), abs)} (${(e as Error).message})` }
    }
    const lines = splitLines(text)
    const total = lines.length
    const rel = toRel(orte(ctx), abs)
    let startArg = args.start_line
    let endArg = args.end_line
    let symNote = ''
    if (typeof args.symbol === 'string' && args.symbol.trim()) {
      const sym = args.symbol.trim()
      const cleanForSym = lines.map((l) => l.replace(/\r$/, ''))
      const found = findSymbolRange(cleanForSym, sym, langOf(rel))
      if (found.kind === 'not_found') {
        const outline = outlineOf(text, langOf(rel), READ_DIET_OUTLINE_MAX)
        return {
          ok: false,
          output: [`Symbol „${sym}“ nicht in ${rel} gefunden. Verfügbare Deklarationen:`, ...(outline.length ? outline : ['(keine erkannt)'])].join('\n')
        }
      }
      if (found.kind === 'ambiguous') {
        return {
          ok: false,
          output: `Symbol „${sym}“ ist in ${rel} mehrdeutig:\n${found.candidates.map((c) => `  Zeile ${c.line}: ${c.signature}`).join('\n')}\nÜbergib start_line/end_line oder Klasse.methode.`
        }
      }
      startArg = found.span.start
      endArg = found.span.end
      if (found.span.end - found.span.start + 1 > READ_MAX_LINES) {
        symNote = `\n(Symbol „${sym}“ geht bis Zeile ${found.span.end}; Rest ab Zeile ${found.span.start + READ_MAX_LINES} lesbar.)`
      }
    }
    const explicitRange = startArg != null || endArg != null
    if (!explicitRange && total > READ_DIET_LINES) {
      // Lese-Diaet: kein Hash-Cache (es wurde kein Inhalt geliefert, edit_file darf nicht "gelesen" annehmen)
      const outline = outlineOf(text, langOf(rel), READ_DIET_OUTLINE_MAX)
      const out = [`${rel} (${total} Zeilen) – Umriss statt Volltext:`, ...(outline.length ? outline : ['(keine Deklarationen erkannt)']), readDietNote(total)]
      ctx.readLedger?.countRead(abs)
      return { ok: true, output: out.join('\n') + kodNote }
    }
    ctx.readCache?.set(abs, hashText(text))
    const start = Math.max(1, Number(startArg ?? 1) || 1)
    // ohne Bereich (kleine Datei, <= READ_DIET_LINES): ganz; sonst Standard READ_DEFAULT_LINES, hoechstens READ_MAX_LINES
    const dflt = explicitRange ? start + READ_DEFAULT_LINES - 1 : total
    let end = Number(endArg ?? dflt) || dflt
    end = Math.min(end, start + READ_MAX_LINES - 1, total)
    if (start > total) return { ok: false, output: `${rel}: Datei hat nur ${total} Zeilen` }
    const clean = lines.map((l) => l.replace(/\r$/, ''))
    // Zeichen-Grenze: am Ende kuerzen (mindestens eine Zeile)
    let chars = 0
    for (let n = start; n <= end; n++) {
      chars += Math.min(clean[n - 1].length, 300) + String(end).length + 2
      if (chars > charLimit && n > start) {
        end = n - 1
        break
      }
    }
    if (ctx.readLedger) {
      const output = ctx.readLedger.renderRead({ abs, rel, lines: clean, start, end, total, fileHash: hashText(text), hashOf: hashLines, outline: () => outlineOf(text, langOf(rel), READ_DIET_OUTLINE_MAX) })
      return { ok: true, output: output + symNote + kodNote }
    }
    const slice = clean.slice(start - 1, end)
    const width = String(end).length
    const body = slice.map((l, i) => `${String(start + i).padStart(width, '0')}|${l}`)
    const out = [`${rel} (Zeilen ${start}-${end} von ${total})`, `hash(${start}-${end})=${hashLines(slice)}`, ...body]
    if (end < total) out.push(`… (${total - end} weitere Zeilen folgen)`)
    return { ok: true, output: out.join('\n') + symNote + kodNote }
}
