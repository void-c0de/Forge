// Gegenpruefung F1/F10: C/C++-Standard und Flags des Projekts fuer Syntaxpruefung, einbindende Dateien und Prueftests.
// Reihenfolge: build/compile_commands.json (bzw. compile_commands.json in der Wurzel) -> CMakeLists.txt (CMAKE_CXX_STANDARD,
// cxx_std_XX, CMAKE_C_STANDARD, c_std_XX) -> Standard (C++17 bzw. C11). Nur Standard, -D/-U, -I/-isystem/-iquote/-include werden
// uebernommen (keine -W/-O/-f-Flags: die Syntaxpruefung soll nicht wegen Warnungen oder Optimierung rot werden).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep, extname } from 'node:path'
import { isWindows } from '../platform'

export interface CxxFlags {
  /** z. B. "-std=c++20" */
  std: string
  /** zusaetzliche Flags (schon fuer die Shell gequotet) */
  extra: string[]
  source: 'compile_commands' | 'cmake' | 'standard'
  /** Kurztext fuer Meldungen, z. B. "-std=c++20 (aus build/compile_commands.json, +3 Flags)" */
  label: string
}

const COMPILE_DB_MAX_BYTES = 20_000_000
const CXX_EXT = new Set(['.cc', '.cpp', '.cxx', '.c++', '.hpp', '.hh', '.hxx'])

function q(p: string, win: boolean): string {
  return win ? `"${p}"` : `'${p.replace(/'/g, `'\\''`)}'`
}

function key(p: string, win: boolean): string {
  const k = resolve(p).split(sep).join('/')
  return win ? k.toLowerCase() : k
}

/** Befehlszeile in Woerter (einfache/doppelte Anfuehrungszeichen, Backslash-Escape ausser unter Windows-Pfaden). */
export function splitCommandLine(cmd: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let has = false
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && (cmd[i + 1] === '"' || cmd[i + 1] === '\\')) cur += cmd[++i]
      else cur += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue }
    if (ch === '\\' && (cmd[i + 1] === '"' || cmd[i + 1] === "'" || cmd[i + 1] === ' ')) { cur += cmd[++i]; has = true; continue }
    if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false; continue }
    cur += ch
    has = true
  }
  if (cur || has) out.push(cur)
  return out
}

interface DbEntry { directory?: string; file?: string; command?: string; arguments?: string[] }

function readCompileDb(root: string): { entries: DbEntry[]; rel: string } | null {
  for (const rel of ['build/compile_commands.json', 'compile_commands.json']) {
    const p = join(root, ...rel.split('/'))
    try {
      if (!existsSync(p) || statSync(p).size > COMPILE_DB_MAX_BYTES) continue
      const data = JSON.parse(readFileSync(p, 'utf8')) as unknown
      if (Array.isArray(data) && data.length) return { entries: data as DbEntry[], rel }
    } catch {
      /* kaputte Datenbank: naechste Quelle */
    }
  }
  return null
}

/** Flags aus einer Eintrags-Befehlszeile: Standard und -D/-U/-I/-isystem/-iquote/-include (Pfade absolut). */
function flagsFromEntry(e: DbEntry, win: boolean): { std: string | null; extra: string[] } {
  const args = Array.isArray(e.arguments) ? e.arguments.map(String) : splitCommandLine(String(e.command ?? ''))
  const dir = typeof e.directory === 'string' ? e.directory : ''
  const abs = (p: string): string => (isAbsolute(p) || !dir ? p : resolve(dir, p))
  let std: string | null = null
  const extra: string[] = []
  for (let i = 1; i < args.length; i++) {
    const a = args[i]
    let m: RegExpMatchArray | null
    if ((m = a.match(/^-std=(.+)$/))) std = `-std=${m[1]}`
    else if ((m = a.match(/^[/-]std:(c\+\+\w+|c\d+)$/i))) std = `-std=${m[1].toLowerCase().replace('c++latest', 'c++2b')}`
    else if (a === '-D' || a === '-U') { if (args[i + 1] !== undefined) extra.push(`${a}${q(args[++i], win)}`) }
    else if (/^-[DU]./.test(a)) extra.push(`${a.slice(0, 2)}${q(a.slice(2), win)}`)
    else if (a === '-I' || a === '-isystem' || a === '-iquote' || a === '-include') {
      if (args[i + 1] !== undefined) extra.push(a === '-I' ? `-I${q(abs(args[++i]), win)}` : `${a} ${q(abs(args[++i]), win)}`)
    } else if (/^-I./.test(a)) extra.push(`-I${q(abs(a.slice(2)), win)}`)
    else if ((m = a.match(/^-(isystem|iquote)(.+)$/))) extra.push(`-${m[1]} ${q(abs(m[2]), win)}`)
  }
  return { std, extra }
}

/** Standard aus CMakeLists.txt (Wurzel und src/). Mehrere cxx_std_XX: der hoechste. */
export function cmakeStandard(root: string, lang: 'c' | 'cxx'): number | null {
  let best: number | null = null
  for (const f of [join(root, 'CMakeLists.txt'), join(root, 'src', 'CMakeLists.txt')]) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    t = t.replace(/#[^\n]*/g, '')
    const varRe = lang === 'cxx' ? /CMAKE_CXX_STANDARD\s+"?(\d+)"?/gi : /CMAKE_C_STANDARD\s+"?(\d+)"?/gi
    const featRe = lang === 'cxx' ? /\bcxx_std_(\d+)\b/g : /\bc_std_(\d+)\b/g
    for (const re of [varRe, featRe]) for (const m of t.matchAll(re)) {
      const n = Number(m[1])
      const order = (x: number): number => (x >= 90 ? x - 100 : x) // 98 -> -2, 99 -> -1, 11 -> 11, 20 -> 20
      if (best === null || order(n) > order(best)) best = n
    }
  }
  return best
}

/**
 * Flags fuer eine Datei (absPath kann Header, Quelle oder Prueftest sein). Eintrag derselben Datei aus compile_commands.json,
 * sonst der erste Eintrag derselben Sprache; sonst CMake-Standard; sonst C++17/C11.
 */
export function detectCxxFlags(cwd: string, absPath: string | null, isC: boolean, win: boolean = isWindows()): CxxFlags {
  const root = resolve(cwd)
  const dflt = isC ? '-std=c11' : '-std=c++17'
  const db = readCompileDb(root)
  if (db) {
    const want = absPath ? key(absPath, win) : null
    const entryFile = (e: DbEntry): string => (typeof e.file === 'string' ? (isAbsolute(e.file) || !e.directory ? e.file : resolve(e.directory, e.file)) : '')
    const sameLang = (e: DbEntry): boolean => {
      const ext = extname(entryFile(e)).toLowerCase()
      return isC ? ext === '.c' : CXX_EXT.has(ext)
    }
    const e = (want ? db.entries.find((x) => entryFile(x) && key(entryFile(x), win) === want) : undefined) ?? db.entries.find(sameLang)
    if (e) {
      const f = flagsFromEntry(e, win)
      const std = f.std ?? (cmakeStd(root, isC) ?? dflt)
      return { std, extra: f.extra, source: 'compile_commands', label: `${std} (aus ${db.rel}${f.extra.length ? `, +${f.extra.length} Flags` : ''})` }
    }
  }
  const c = cmakeStd(root, isC)
  if (c) return { std: c, extra: [], source: 'cmake', label: `${c} (aus CMakeLists.txt)` }
  return { std: dflt, extra: [], source: 'standard', label: `${dflt} (Standard, kein compile_commands.json/CMake-Standard gefunden)` }
}

function cmakeStd(root: string, isC: boolean): string | null {
  const n = cmakeStandard(root, isC ? 'c' : 'cxx')
  if (n === null) return null
  return isC ? `-std=c${n}` : `-std=c++${n}`
}
