// Welle 9 (CORE-A): Fehlerstellen aus Compiler-/Test-Ausgaben ziehen (Datei:Zeile) und mit Kontext an das Modell geben.
// Ziel: bei verify rot muss das Modell nicht suchen und lesen, sondern bekommt die +-20 Zeilen um jede Stelle direkt.
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ERROR_CONTEXT_LINES, ERROR_CONTEXT_MAX_SITES, HARNESS_ERROR_CONTEXT_PREFIX } from '../types'
import { splitLines } from '../tools/hash'

export interface ErrorSite {
  file: string // absoluter Pfad (unter cwd)
  line: number // 1-basiert
  col?: number
  message: string
}

export const ERROR_CONTEXT_MAX_CHARS = 6000

// Zeilenmuster. Reihenfolge = Prioritaet je Zeile (erste Treffer gewinnt). Gruppen: file, line, col?, msg?
const PATTERNS: { re: RegExp; file: number; line: number; col?: number; msg?: number }[] = [
  // tsc: a.ts(12,5): error TS2304: ...
  { re: /^\s*(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+:.*)$/, file: 1, line: 2, col: 3, msg: 5 },
  // tsc pretty: a.ts:12:5 - error TS2304: ...
  { re: /^\s*(.+?):(\d+):(\d+)\s+-\s+(error|warning)\s*(.*)$/, file: 1, line: 2, col: 3, msg: 5 },
  // MSVC: a.cpp(12): error C2065: ...   (auch mit Spalte: a.cpp(12,5): ...)
  { re: /^\s*(.+?)\((\d+)(?:,(\d+))?\)\s*:\s*((?:fatal )?error|warning)\s+(C\d+|LNK\d+|MSB\d+)?\s*:?\s*(.*)$/, file: 1, line: 2, col: 3, msg: 6 },
  // gcc/clang: a.cpp:12:5: error: ...   oder a.cpp:12: error: ...
  { re: /^\s*(.+?):(\d+)(?::(\d+))?:\s*((?:fatal )?error|warning|note|Error|Fehler):\s*(.*)$/, file: 1, line: 2, col: 3, msg: 5 },
  // Python-Traceback: File "a.py", line 12, in f
  { re: /^\s*File "(.+?)", line (\d+)(?:, in (.*))?$/, file: 1, line: 2, msg: 3 },
  // Rust: --> src/a.rs:12:5
  { re: /^\s*-->\s*(.+?):(\d+):(\d+)\s*$/, file: 1, line: 2, col: 3 },
  // Node-Stack: at f (a.js:12:5)   oder   at a.js:12:5
  { re: /^\s*at\s+(?:.*?\()?(?:file:\/\/)?(.+?):(\d+):(\d+)\)?\s*$/, file: 1, line: 2, col: 3 },
  // pytest/Go/Allgemein: a.py:12: AssertionError    a.go:12:5: undefined: x
  { re: /^\s*(.+?):(\d+)(?::(\d+))?:\s*(.*)$/, file: 1, line: 2, col: 3, msg: 4 }
]

// Dateien, die nach einem Treffer-Muster aussehen, aber keine Quelldateien sind (Zeiten, URLs, Protokollzeilen).
const NOT_A_FILE = /^(https?|file|\d+|[A-Za-z]:)$|^\s*$/

function underCwd(cwd: string, file: string): string | null {
  const root = resolve(cwd)
  let p = file.trim().replace(/^\.\//, '')
  if (!p || NOT_A_FILE.test(p)) return null
  // Windows-Pfade in Unix-Ausgaben und umgekehrt tolerieren
  p = p.replace(/\\/g, sep).replace(/\//g, sep)
  const abs = isAbsolute(p) ? resolve(p) : resolve(root, p)
  const rel = relative(root, abs)
  if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return null
  if (rel.split(sep).includes('node_modules')) return null
  try {
    if (!statSync(abs).isFile()) return null
  } catch {
    return null
  }
  return abs
}

/** Zieht Datei:Zeile-Stellen aus einer Build-/Testausgabe. Nur Dateien unter cwd, Dubletten je Datei:Zeile entfernt, Reihenfolge wie
 * in der Ausgabe, hoechstens ERROR_CONTEXT_MAX_SITES. Warnungen zaehlen nur, wenn keine Fehler gefunden wurden. */
export function parseErrorSites(output: string, cwd: string, max = ERROR_CONTEXT_MAX_SITES): ErrorSite[] {
  const errors: ErrorSite[] = []
  const others: ErrorSite[] = []
  const seen = new Set<string>()
  // Python: die letzte "File"-Zeile vor der Fehlermeldung ist die relevante; die Meldung steht in der letzten Zeile des Blocks.
  const lines = output.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\x1b\[[0-9;]*m/g, '') // ANSI-Farben entfernen
    for (const p of PATTERNS) {
      const m = p.re.exec(raw)
      if (!m) continue
      const abs = underCwd(cwd, m[p.file])
      if (!abs) continue // z. B. Zeitstempel-Prefix: nachrangige Muster duerfen die Zeile noch pruefen
      const line = Number(m[p.line])
      if (!Number.isFinite(line) || line < 1) continue
      const col = p.col && m[p.col] ? Number(m[p.col]) : undefined
      let message = (p.msg && m[p.msg] ? m[p.msg] : '').trim()
      if (p.re.source.startsWith('^\\s*File "')) {
        // Traceback: naechste nicht eingerueckte Zeile ist die Ausnahme ("NameError: x")
        for (let j = i + 1; j < lines.length && j <= i + 6; j++) {
          const l = lines[j]
          if (l && !/^\s/.test(l)) {
            message = l.trim()
            break
          }
        }
        if (!message) message = raw.trim()
      }
      if (!message) {
        // Rust/Node: Meldung steht meist in der Zeile davor ("error[E0425]: ..." bzw. "TypeError: ...")
        const prev = lines.slice(Math.max(0, i - 3), i).reverse().find((l) => /error|panicked|warning|exception/i.test(l))
        message = (prev ?? raw).trim()
      }
      // Schwere nur aus der Schweregruppe lesen ("warning: unused 'error_code'" bleibt eine Warnung)
      const sev = m.slice(1).find((g) => g && /^(fatal )?(error|warning|note|Error|Fehler)$/.test(g)) ?? ''
      const isWarning = /warning|note/i.test(sev) && !/error|fehler/i.test(sev)
      const key = `${abs}:${line}`
      if (seen.has(key)) break
      seen.add(key)
      ;(isWarning ? others : errors).push({ file: abs, line, col, message: message.slice(0, 300) })
      break
    }
  }
  const sites = errors.length ? errors : others
  // Traceback: die letzten Frames sind die eigentliche Stelle
  if (/Traceback \(most recent call last\)/.test(output)) return sites.slice(-Math.max(0, max))
  return sites.slice(0, Math.max(0, max))
}

/** Formatiert die Stellen mit +-ERROR_CONTEXT_LINES Zeilen (NNN|text, Fehlerzeile mit ">" markiert). Leer, wenn keine Stelle lesbar. */
export function formatErrorContext(sites: ErrorSite[], cwd: string, maxChars = ERROR_CONTEXT_MAX_CHARS): string {
  if (!sites.length) return ''
  const root = resolve(cwd)
  const blocks: string[] = []
  for (const s of sites) {
    let text: string
    try {
      text = readFileSync(s.file, 'utf8')
    } catch {
      continue
    }
    const lines = splitLines(text)
    if (!lines.length) continue
    const rel = relative(root, s.file).split(sep).join('/')
    const line = Math.min(s.line, lines.length)
    const from = Math.max(1, line - ERROR_CONTEXT_LINES)
    const to = Math.min(lines.length, line + ERROR_CONTEXT_LINES)
    const width = Math.max(3, String(to).length)
    const body: string[] = []
    for (let n = from; n <= to; n++) {
      const mark = n === line ? '>' : ' '
      body.push(`${mark}${String(n).padStart(width, '0')}|${lines[n - 1].replace(/\r$/, '')}`)
    }
    const head = `${rel}:${s.line}${s.col ? `:${s.col}` : ''} – ${s.message || 'Fehler'}`
    blocks.push([head, ...body].join('\n'))
  }
  if (!blocks.length) return ''
  const intro = `${HARNESS_ERROR_CONTEXT_PREFIX} (${blocks.length}): Die Fehlerstellen aus der verify-Ausgabe stehen hier mit Kontext (">" = gemeldete Zeile). Behebe genau diese Stellen mit edit_file; nicht erneut lesen.`
  let out = intro
  for (const b of blocks) {
    if (out.length + b.length + 2 > maxChars) {
      out += `\n\n… (weitere Stellen gekürzt)`
      break
    }
    out += `\n\n${b}`
  }
  return out.length > maxChars ? out.slice(0, maxChars - 1) + '…' : out
}
