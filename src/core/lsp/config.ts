// Welle 34: Sprachserver ohne Handarbeit. Forge stellt clangd, typescript-language-server und pyright automatisch ein und
// schreibt dafuer NICHTS ins Projekt des Benutzers:
// - clangd: echte compile_commands.json (Wurzel, build*/, out/) bzw. compile_flags.txt wird bevorzugt; sonst erzeugt Forge eine
//   compile_commands.json unter <Datenordner>/lsp/<projekt-hash>/ und startet clangd mit --compile-commands-dir=<dort>.
// - typescript-language-server: ohne tsconfig/jsconfig ein abgeleitetes Projekt per initializationOptions/Einstellungen.
// - pyright: Suchpfade (., src) und erkannte venv per Einstellungen.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { cmakeStandard } from '../tools/cxx-flags'
import { isWindows } from '../platform'

/** Was ein Server je Projekt zusaetzlich bekommt. */
export interface LspProjectSetup {
  /** zusaetzliche Startargumente (z. B. --compile-commands-dir=...) */
  args: string[]
  initializationOptions?: Record<string, unknown>
  /** Einstellungen fuer workspace/configuration bzw. workspace/didChangeConfiguration */
  settings?: Record<string, unknown>
  /** Kurztext fuer Doktor/Kontext, z. B. "Flags automatisch erzeugt (c++17, 3 Include-Pfade)" */
  note: string
  /** clangd mit erzeugter Datenbank: Ordner und Dateien darin (fuer Aktualisierung ohne Neustart) */
  generated?: GeneratedCompileDb
  /** false = Server fuer dieses Projekt nicht nutzen (clangd ohne Datenbank und ohne Datenordner) */
  usable: boolean
}

export interface GeneratedCompileDb {
  dir: string
  file: string
  std: string
  includes: string[]
  files: string[]
  entries: CompileEntry[]
}

export interface CompileEntry { directory: string; file: string; arguments: string[] }

const SKIP_DIRS = new Set(['.git', '.hg', '.svn', 'node_modules', '.venv', 'venv', '__pycache__', '.forge', 'dist', 'out', '.cache', '.vs', '.vscode', '.idea', 'third_party_cache'])
const SRC_EXT = new Set(['.c', '.cc', '.cpp', '.cxx', '.c++'])
const HDR_EXT = new Set(['.h', '.hh', '.hpp', '.hxx', '.h++', '.inl'])
const MAX_FILES = 2000
const MAX_DEPTH = 8
const MAX_SCAN_BYTES = 512 * 1024

function normKey(p: string, win: boolean): string {
  const k = resolve(p).split(sep).join('/')
  return win ? k.toLowerCase() : k
}

/** Kurzer, stabiler Name je Projekt (Windows: ohne Gross-/Kleinschreibung). */
export function projectHash(cwd: string, win: boolean = isWindows()): string {
  return createHash('sha1').update(normKey(cwd, win)).digest('hex').slice(0, 16)
}

/** Echte Compile-Datenbank des Projekts: Ordner mit compile_commands.json (Wurzel, build*, out) oder 'flags' fuer compile_flags.txt. */
export function findRealCompileDb(cwd: string): { kind: 'db'; dir: string; rel: string } | { kind: 'flags' } | null {
  if (existsSync(join(cwd, 'compile_commands.json'))) return { kind: 'db', dir: resolve(cwd), rel: '.' }
  if (existsSync(join(cwd, 'compile_flags.txt'))) return { kind: 'flags' }
  let names: string[] = []
  try { names = readdirSync(cwd) } catch { /* leer */ }
  const cands = names.filter((n) => /^build/i.test(n) || n === 'out').sort((a, b) => (a === 'build' ? -1 : b === 'build' ? 1 : a.localeCompare(b)))
  for (const n of cands) {
    const p = join(cwd, n, 'compile_commands.json')
    try { if (existsSync(p) && statSync(p).isFile()) return { kind: 'db', dir: resolve(cwd, n), rel: n } } catch { /* weiter */ }
  }
  return null
}

/** Quell- und Headerdateien des Projekts (relativ, mit /), ohne Abhaengigkeits-/Build-Ordner. */
export function scanCxxFiles(cwd: string): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (out.length >= MAX_FILES || depth > MAX_DEPTH) return
    let ents: import('node:fs').Dirent[] = []
    try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return }
    ents.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of ents) {
      if (out.length >= MAX_FILES) return
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || /^build/i.test(e.name) || e.name.startsWith('.')) continue
        walk(join(dir, e.name), depth + 1)
      } else if (e.isFile()) {
        const x = extname(e.name).toLowerCase()
        if (SRC_EXT.has(x) || HDR_EXT.has(x)) out.push(relative(cwd, join(dir, e.name)).split(sep).join('/'))
      }
    }
  }
  walk(cwd, 0)
  return out
}

/** Include-Pfade: ., include/, src/ und Ordner der Header, die im Projekt per #include "..."/<...> eingebunden werden. */
export function guessIncludeDirs(cwd: string, files: string[]): string[] {
  const dirs: string[] = ['.']
  for (const d of ['include', 'src']) if (isDir(join(cwd, d))) dirs.push(d)
  const headers = files.filter((f) => HDR_EXT.has(extname(f).toLowerCase()))
  const wanted = new Set<string>()
  for (const f of files) {
    let t = ''
    try {
      const p = join(cwd, ...f.split('/'))
      if (statSync(p).size > MAX_SCAN_BYTES) continue
      t = readFileSync(p, 'utf8')
    } catch { continue }
    for (const m of t.matchAll(/^\s*#\s*include\s*["<]([^">]+)[">]/gm)) wanted.add(m[1].replace(/\\/g, '/'))
  }
  for (const inc of wanted) {
    for (const h of headers) {
      if (h !== inc && !h.endsWith('/' + inc)) continue
      const base = h.slice(0, h.length - inc.length).replace(/\/$/, '') || '.'
      if (!dirs.includes(base)) dirs.push(base)
    }
  }
  return dirs
}

function isDir(p: string): boolean {
  try { return statSync(p).isDirectory() } catch { return false }
}

/** C-Projekt = nur .c-Quellen (keine C++-Quellen/-Header). */
function isCProject(files: string[]): boolean {
  const xs = files.map((f) => extname(f).toLowerCase())
  return xs.includes('.c') && !xs.some((x) => x !== '.c' && x !== '.h' && x !== '.inl')
}

/** C++-Standard ohne Compile-Datenbank: CMakeLists.txt, dann AUFGABE.md/Inhalt (std::format/concepts -> c++20), sonst c++17. */
export function guessStd(cwd: string, files: string[], isC: boolean): string {
  const n = cmakeStandard(cwd, isC ? 'c' : 'cxx')
  if (n !== null) return isC ? `c${n}` : `c++${n}`
  if (isC) return 'c11'
  const hint = (t: string): string | null => {
    const m = /c\+\+\s?(2[03]|1[147])\b/i.exec(t)
    return m ? `c++${m[1]}` : null
  }
  try {
    const h = hint(readFileSync(join(cwd, 'AUFGABE.md'), 'utf8'))
    if (h) return h
  } catch { /* keine Aufgabe */ }
  for (const f of files.slice(0, 200)) {
    try {
      const t = readFileSync(join(cwd, ...f.split('/')), 'utf8')
      if (/#\s*include\s*<(format|ranges|concepts|span|source_location|numbers)>|\bconcept\s+\w+\s*=|\brequires\s*\(/.test(t)) return 'c++20'
    } catch { /* weiter */ }
  }
  return 'c++17'
}

/** Eintraege der erzeugten Datenbank: je Quell-/Headerdatei eine Befehlszeile (relative Pfade, directory = Projekt). */
export function buildCompileEntries(cwd: string, files: string[], std: string, includes: string[], isC: boolean): CompileEntry[] {
  const directory = resolve(cwd)
  const inc = includes.map((d) => `-I${d}`)
  return files.map((f) => {
    const hdr = HDR_EXT.has(extname(f).toLowerCase())
    const c = isC || extname(f).toLowerCase() === '.c'
    const lang = hdr ? ['-x', c ? 'c-header' : 'c++-header'] : []
    return { directory, file: join(directory, ...f.split('/')), arguments: [c ? 'clang' : 'clang++', ...lang, `-std=${std}`, ...inc, '-c', f] }
  })
}

/** Erzeugt bzw. aktualisiert <dataDir>/lsp/<hash>/compile_commands.json. Schreibt nur, wenn sich etwas geaendert hat. */
export function generateCompileDb(cwd: string, dataDir: string, win: boolean = isWindows()): GeneratedCompileDb {
  const files = scanCxxFiles(cwd)
  const isC = isCProject(files)
  const std = guessStd(cwd, files, isC)
  const includes = guessIncludeDirs(cwd, files)
  const entries = buildCompileEntries(cwd, files, std, includes, isC)
  const dir = join(dataDir, 'lsp', projectHash(cwd, win))
  const file = join(dir, 'compile_commands.json')
  const text = JSON.stringify(entries, null, 1)
  let old = ''
  try { old = readFileSync(file, 'utf8') } catch { /* neu */ }
  if (old !== text) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, text, 'utf8')
  }
  return { dir, file, std, includes, files, entries }
}

/** Kurztext "c++17, 3 Include-Pfade". */
export function compileDbNote(g: Pick<GeneratedCompileDb, 'std' | 'includes'>): string {
  return `Flags automatisch erzeugt (${g.std}, ${g.includes.length} Include-${g.includes.length === 1 ? 'Pfad' : 'Pfade'})`
}

/** Ziel/Modul fuer typescript-language-server ohne tsconfig (abgeleitetes Projekt). */
export const TS_IMPLICIT = { checkJs: false, allowJs: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext' }

/** venv des Projekts (.venv vor venv) mit Pfad zum Python-Programm (Windows: Scripts\python.exe). */
export function findVenv(cwd: string, win: boolean = isWindows()): { name: string; python: string } | null {
  for (const name of ['.venv', 'venv']) {
    const py = win ? join(cwd, name, 'Scripts', 'python.exe') : join(cwd, name, 'bin', 'python')
    if (existsSync(py) || existsSync(join(cwd, name, 'pyvenv.cfg'))) return { name, python: py }
  }
  return null
}

/**
 * Einstellungen je Server und Projekt. serverId: 'clangd' | 'typescript' | 'pyright' (andere: nichts).
 * dataDir fehlt -> clangd ohne echte Datenbank nicht nutzbar (wie Welle 33: lieber keine Diagnosen als Scheinfehler).
 */
export function lspProjectSetup(serverId: string, cwd: string, dataDir: string | null, win: boolean = isWindows()): LspProjectSetup {
  if (serverId === 'clangd') {
    const real = findRealCompileDb(cwd)
    if (real?.kind === 'flags') return { args: [], note: 'compile_flags.txt des Projekts', usable: true }
    if (real?.kind === 'db') {
      return real.rel === '.'
        ? { args: [], note: 'compile_commands.json des Projekts', usable: true }
        : { args: [`--compile-commands-dir=${real.dir}`], note: `compile_commands.json aus ${real.rel}/`, usable: true }
    }
    if (!dataDir) return { args: [], note: 'keine Compile-Datenbank', usable: false }
    const g = generateCompileDb(cwd, dataDir, win)
    return { args: [`--compile-commands-dir=${g.dir}`], note: compileDbNote(g), generated: g, usable: true }
  }
  if (serverId === 'typescript') {
    if (['tsconfig.json', 'jsconfig.json'].some((f) => existsSync(join(cwd, f)))) return { args: [], note: 'tsconfig/jsconfig des Projekts', usable: true }
    const implicit = { ...TS_IMPLICIT }
    return {
      args: [],
      initializationOptions: { implicitProjectConfiguration: implicit, preferences: {} },
      settings: { implicitProjectConfiguration: implicit, typescript: { implicitProjectConfig: implicit }, javascript: { implicitProjectConfig: implicit } },
      note: `ohne tsconfig: abgeleitetes Projekt (${implicit.target}, ${implicit.module}, allowJs)`,
      usable: true
    }
  }
  if (serverId === 'pyright') {
    if (existsSync(join(cwd, 'pyrightconfig.json'))) return { args: [], note: 'pyrightconfig.json des Projekts', usable: true }
    const extraPaths = ['.', ...(isDir(join(cwd, 'src')) ? ['src'] : [])].map((p) => resolve(cwd, p))
    const venv = findVenv(cwd, win)
    const analysis: Record<string, unknown> = { extraPaths, autoSearchPaths: true, diagnosticMode: 'openFilesOnly' }
    const python: Record<string, unknown> = { analysis, ...(venv ? { pythonPath: venv.python, venvPath: resolve(cwd), venv: venv.name } : {}) }
    return {
      args: [],
      settings: { python },
      note: `Suchpfade ${['.', ...(extraPaths.length > 1 ? ['src'] : [])].join(', ')}${venv ? ` · venv ${venv.name}` : ' · keine venv'}`,
      usable: true
    }
  }
  return { args: [], note: '', usable: true }
}

/** Wert eines Abschnitts ("python.analysis") aus verschachtelten Einstellungen; undefined -> null. */
export function settingsSection(settings: Record<string, unknown> | undefined, section: string | undefined): unknown {
  if (!settings) return null
  if (!section) return settings
  let cur: unknown = settings
  for (const k of section.split('.')) {
    if (!cur || typeof cur !== 'object') return null
    cur = (cur as Record<string, unknown>)[k]
  }
  return cur ?? null
}

/** Datei steht schon in der erzeugten Datenbank? (Windows: ohne Gross-/Kleinschreibung) */
export function inGeneratedDb(g: GeneratedCompileDb, abs: string, win: boolean = isWindows()): boolean {
  const k = normKey(abs, win)
  return g.entries.some((e) => normKey(e.file, win) === k)
}
