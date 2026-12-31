import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { KuerzZaehler } from '../werkzeug-zahlen'
// Kuerzen/Filtern von Tool-Ausgaben (SPEC 3.4)
const ERROR_RE = /error|fehler|fail|exception|warning|✗|×|FAILED|Error:|TS\d{4}|panic|Traceback/i
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
export const MAX_OUTPUT_CHARS = 12000
/** Welle 27: run_command-Ausgaben sind knapper (Build-/Testlogs wachsen sonst schnell den Kontext zu). */
export const RUN_COMMAND_MAX_CHARS = 8000
/** Welle 27: grep (mit Kontextzeilen) hat eine eigene Zeichen-Grenze. */
export const GREP_MAX_CHARS = 6000
/** Welle 13b: Hinweis bei gekuerzter Ausgabe - wie das Modell den Rest gezielt holt (statt alles erneut auszugeben). */
export const TRIM_HINT = 'gezielt nachlesen: read_file mit start_line/end_line oder grep nach dem gesuchten Begriff'

/** ganzeZeilen (Welle 87): Zeilen ueber 300 Zeichen bleiben ganz (use_skill, mcp) - Zeilenzahl und Gesamtgrenze gelten weiter.
 *  zaehle (Welle 88): meldet nur, WIE OFT gekuerzt wurde (Zahlen) - die Ausgabe bleibt Byte fuer Byte gleich. */
export function trimOutput(raw: string, maxLines: number, maxChars: number = MAX_OUTPUT_CHARS, ganzeZeilen = false, zaehle?: KuerzZaehler): string {
  let lines = raw
    .replace(ANSI_RE, '')
    .replace(/\r/g, '')
    .split('\n')
  let gekappt = 0
  if (!ganzeZeilen) lines = lines.map((l) => (l.length > 300 ? (gekappt++, l.slice(0, 299) + '…') : l))
  if (gekappt) zaehle?.('zeile', gekappt)
  if (lines.length > maxLines) {
    zaehle?.('zeilen', 1)
    const keep = new Set<number>()
    for (let i = 0; i < Math.min(20, lines.length); i++) keep.add(i)
    for (let i = Math.max(0, lines.length - 30); i < lines.length; i++) keep.add(i)
    for (let i = 0; i < lines.length; i++) {
      if (ERROR_RE.test(lines[i])) {
        keep.add(i)
        keep.add(i + 1)
        keep.add(i + 2)
      }
    }
    const out: string[] = []
    let skipped = 0
    for (let i = 0; i < lines.length; i++) {
      if (keep.has(i)) {
        if (skipped > 0) {
          out.push(`… (${skipped} Zeilen ausgelassen) …`)
          skipped = 0
        }
        out.push(lines[i])
      } else skipped++
    }
    if (skipped > 0) out.push(`… (${skipped} Zeilen ausgelassen) …`)
    out.push(`[Ausgabe gekürzt – ${TRIM_HINT}]`)
    lines = out
  }
  let text = lines.join('\n')
  if (text.length > maxChars) {
    zaehle?.('zeichen', 1)
    const tailLen = Math.min(2400, Math.floor(maxChars * 0.3))
    const head = text.slice(0, maxChars - tailLen - 100)
    const tail = text.slice(-tailLen)
    text = head + `\n… (gekürzt – ${TRIM_HINT}) …\n` + tail
  }
  return text
}

// ---- Welle 33 B2: grosse Befehlsausgaben in eine Datei ----
// Ueber der Grenze (gleiche Rechnung wie trimOutput) landet die VOLLE Ausgabe in <Projekt>/.forge/tmp/<id>.log; im Kontext bleiben
// Kopf, Ende und Fehlerzeilen plus Pfad und Hinweis auf read_file mit Bereich. .forge/tmp bekommt eine .gitignore mit "*" (nie
// versioniert); hoechstens LOG_KEEP Dateien, aeltere werden geloescht. Schreiben scheitert -> stiller Rueckfall (nur gekuerzt).

export const LOG_DIR = '.forge/tmp'
export const LOG_KEEP = 20
/** Hoechstens so viele Zeichen gehen als volle Ausgabe an die Oberflaeche (Tool-Karte/Terminal), nie ans Modell. */
export const UI_FULL_MAX_CHARS = 200_000

/** Ausgabe ohne ANSI-Farben und CR (wie trimOutput, aber ungekuerzt). */
export function cleanOutput(raw: string): string {
  return raw.replace(ANSI_RE, '').replace(/\r/g, '')
}

/** Kuerzt trimOutput diese Ausgabe? (gleiche Grenzen) */
export function exceedsLimit(raw: string, maxLines: number, maxChars: number = MAX_OUTPUT_CHARS): boolean {
  const c = cleanOutput(raw)
  return c.split('\n').length > maxLines || c.length > maxChars
}

/** Schreibt die volle Ausgabe nach <cwd>/.forge/tmp/<prefix>-<id>.log; relativer Pfad oder null (nicht schreibbar). */
export function spillOutputLog(cwd: string, full: string, prefix = 'ausgabe'): string | null {
  try {
    const dir = join(cwd, '.forge', 'tmp')
    mkdirSync(dir, { recursive: true })
    const gi = join(dir, '.gitignore')
    if (!existsSync(gi)) writeFileSync(gi, '# Von Forge angelegt: Zwischendateien (volle Befehlsausgaben) - nie versionieren\n*\n', 'utf8')
    const name = `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}.log`
    writeFileSync(join(dir, name), full, 'utf8')
    pruneLogs(dir)
    return `${LOG_DIR}/${name}`
  } catch {
    return null
  }
}

function pruneLogs(dir: string): void {
  try {
    const logs = readdirSync(dir).filter((f) => f.endsWith('.log')).map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t || (a.f < b.f ? 1 : -1))
    for (const l of logs.slice(LOG_KEEP)) unlinkSync(join(dir, l.f))
  } catch { /* Aufraeumen ist nur eine Hilfe */ }
}

/** Hinweiszeile fuer das Modell: wo die volle Ausgabe liegt und wie es gezielt nachliest. */
export function logNote(rel: string, lines: number): string {
  return `[Volle Ausgabe (${lines} Zeilen): ${rel} – bei Bedarf gezielt lesen: read_file path="${rel}" mit start_line/end_line, oder grep in dieser Datei]`
}

// ---- Welle 87: Werkzeuge, deren lange Zeilen ganz ankommen (ToolDefinition.ganzeZeilen: use_skill, mcp) ----

/**
 * Einzeiliges JSON (Liste oder Objekt) umbrechen: je Eintrag bzw. Schluessel eine Zeile. So greifen Zeilengrenze und read_file mit Bereich
 * auch bei einer MCP-Antwort, die in einer einzigen Zeile kommt. Alles andere bleibt, wie es ist. Der Text wird nur an den Kommas der
 * obersten Ebene getrennt und NICHT neu geschrieben: grosse Zahlen (Kennungen ueber 2^53), die Reihenfolge der Schluessel und die
 * Schreibweise bleiben Zeichen fuer Zeichen; nur Leerraum zwischen den Eintraegen faellt weg.
 */
export function jsonUmbrechen(text: string): string {
  const t = text.trim()
  if (t.includes('\n') || !/^[[{][\s\S]*[\]}]$/.test(t)) return text
  try { JSON.parse(t) } catch { return text }
  const teile: string[] = []
  let tiefe = 0
  let inText = false
  let ab = 1
  for (let i = 1; i < t.length - 1; i++) {
    const c = t[i]
    if (inText) {
      if (c === '\\') i++
      else if (c === '"') inText = false
    } else if (c === '"') inText = true
    else if (c === '[' || c === '{') tiefe++
    else if (c === ']' || c === '}') tiefe--
    else if (c === ',' && tiefe === 0) { teile.push(t.slice(ab, i).trim()); ab = i + 1 }
  }
  const letzter = t.slice(ab, -1).trim()
  if (!letzter && !teile.length) return text // leer: [] bzw. {}
  teile.push(letzter)
  return `${t[0]}\n${teile.join(',\n')}\n${t.at(-1)}`
}

/**
 * Ausgabe eines Werkzeugs mit ganzen Zeilen: nichts wird je Zeile gekappt. Ueber der Gesamtgrenze (12.000 Zeichen bzw. maxLines) liegt die
 * volle Ausgabe in .forge/tmp/<prefix>-<id>.log, im Text stehen Kopf, Ende und der Pfad (wie bei Befehlen, Welle 33). spill false bzw.
 * nicht schreibbar = nur gekuerzt.
 */
export function ganzeAusgabe(raw: string, maxLines: number, cwd: string, prefix: string, spill = true, zaehle?: KuerzZaehler): string {
  if (!exceedsLimit(raw, maxLines)) return trimOutput(raw, maxLines, MAX_OUTPUT_CHARS, true, zaehle)
  const clean = cleanOutput(raw)
  const log = spill ? spillOutputLog(cwd, clean, prefix) : null
  // 8 Zeichen Luft: der Vermerk „gekürzt“ in trimOutput ist etwas laenger als dort eingerechnet
  if (!log) return trimOutput(raw, maxLines, MAX_OUTPUT_CHARS - 8, true, zaehle)
  zaehle?.('datei', 1)
  const note = logNote(log, clean.split('\n').length)
  return `${trimOutput(raw, maxLines, MAX_OUTPUT_CHARS - note.length - 9, true, zaehle)}\n${note}`
}
