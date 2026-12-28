// Welle 9 (CORE-A): Syntaxpruefung einer einzelnen Datei direkt nach write_file/edit_file (Sekunden statt ganzer Build).
// Nur Syntax, keine Typen. Fehlende Werkzeuge (kein g++, kein python) oder fremde Endungen -> skipped, nie ein Fehler.
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdtemp, rm, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { runShell, type CommandResult } from './run_command'
import { isWindows } from '../platform'
import { detectCxxFlags } from './cxx-flags'

export interface SyntaxResult {
  ok: boolean
  output: string
  skipped?: boolean
  tool: 'g++' | 'clang++' | 'esbuild' | 'python' | 'json' | 'keins'
  // Welle 17: gekuerzte Meldung fuer das Modell (erste 3 Fehler mit Codezeile + Caret); output bleibt das volle Log (UI-Karte)
  brief?: string
  // Welle 17: Header - direkt einbindende .c/.cpp mitgeprueft (checked = relativ), red = davon rot, more = nicht geprueft (Limit/Zeit)
  dependents?: { checked: string[]; red: string[]; total: number; more: number }
  // Gegenpruefung F1: verwendeter Standard/Flags (nur C/C++), z. B. "-std=c++20 (aus CMakeLists.txt)"
  flags?: string
}

export interface SyntaxOptions {
  /** Welle 17: bei Headern die einbindenden Quelldateien mitpruefen (Standard aus). */
  dependents?: boolean
}

export const SYNTAX_TIMEOUT_MS = 15_000

const C_SOURCES = new Set(['.c', '.cc', '.cpp', '.cxx', '.c++'])
const C_HEADERS = new Set(['.h', '.hpp', '.hh', '.hxx'])
// .js/.mjs/.cjs als jsx pruefen (Obermenge: JSX in .js-Dateien ist in React-Projekten ueblich)
const TS_LIKE: Record<string, 'ts' | 'tsx' | 'js' | 'jsx'> = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.js': 'jsx', '.mjs': 'jsx', '.cjs': 'jsx', '.jsx': 'jsx' }
// JSON mit Kommentaren/Trailing Commas (JSONC) - JSON.parse waere Falsch-Rot
const JSONC_NAMES = /^(tsconfig(\..*)?\.json|jsconfig\.json|\.eslintrc\.json|\.babelrc|\.prettierrc|\.swcrc|.*\.jsonc)$/i
const JSONC_DIRS = /(^|[\\/])\.vscode[\\/]/
/** Werkzeug fehlt (sh 127, cmd 9009 "Python was not found"/"nicht gefunden"/"is not recognized")? */
function toolMissing(code: number | null, output: string, name: string): boolean {
  return code === 127 || code === 9009 || new RegExp(`${name}[^\\n]{0,30}(not found|was not found|nicht gefunden|is not recognized)`, 'i').test(output) || /Der Befehl .* ist entweder falsch/i.test(output)
}

function q(p: string): string {
  return isWindows() ? `"${p}"` : `'${p.replace(/'/g, `'\\''`)}'`
}

/**
 * C/C++-Syntaxlauf: g++ zuerst. Linux/macOS: fehlt g++, wird clang++ versucht (gleiche Flags, macOS/Fedora-Minimal
 * haben oft nur clang). Windows unveraendert nur g++ (MinGW/MSYS2).
 */
async function runCxx(flags: string, root: string, timeoutSec: number, signal?: AbortSignal): Promise<{ tool: 'g++' | 'clang++'; r: CommandResult }> {
  const r = await runShell(`g++ ${flags}`, root, timeoutSec, signal)
  if (isWindows() || !toolMissing(r.code, r.output, 'g\\+\\+')) return { tool: 'g++', r }
  const c = await runShell(`clang++ ${flags}`, root, timeoutSec, signal)
  if (toolMissing(c.code, c.output, 'clang\\+\\+')) return { tool: 'g++', r }
  return { tool: 'clang++', r: c }
}

function skipped(tool: SyntaxResult['tool'], why: string): SyntaxResult {
  return { ok: true, skipped: true, tool, output: why }
}

let esbuildMod: { transformSync(code: string, o: Record<string, unknown>): unknown } | null | undefined
function loadEsbuild(): typeof esbuildMod {
  if (esbuildMod !== undefined) return esbuildMod
  try {
    const req = typeof require === 'function' ? require : createRequire(import.meta.url)
    esbuildMod = req('esbuild') as NonNullable<typeof esbuildMod>
  } catch {
    esbuildMod = null
  }
  return esbuildMod
}

/** Prueft NUR die Syntax von absPath. Rueckgabe nie eine Ausnahme: Fehler der Pruefung selbst -> skipped. */
export async function syntaxCheck(absPath: string, cwd: string, timeoutMs = SYNTAX_TIMEOUT_MS, signal?: AbortSignal, o: SyntaxOptions = {}): Promise<SyntaxResult> {
  try {
    const r = await check(absPath, cwd, timeoutMs, signal)
    if (!o.dependents || !C_HEADERS.has(extname(absPath).toLowerCase())) return r
    // Header selbst rot: dessen Fehler reichen; kein Compiler: die einbindenden Dateien gingen genauso wenig
    if (!r.ok || (r.skipped && r.output === missingCompilerHint())) return r
    return await withDependents(r, absPath, cwd, timeoutMs, signal)
  } catch (e) {
    return skipped('keins', `Syntaxprüfung übersprungen: ${(e as Error).message}`)
  }
}

async function check(absPath: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<SyntaxResult> {
  const ext = extname(absPath).toLowerCase()
  const rel = relative(resolve(cwd), absPath).split(sep).join('/')
  const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000))

  if (C_SOURCES.has(ext) || C_HEADERS.has(ext)) {
    const root = resolve(cwd)
    const inc = includeFlags(root)
    // Header: C-Projekt (nur .c-Quellen, keine .cpp) -> als C pruefen, sonst C++17
    const isC = ext === '.c' || (C_HEADERS.has(ext) && (await looksLikeCProject(root)))
    // Gegenpruefung F1: Standard/Flags des Projekts (compile_commands.json, CMake), sonst C++17/C11
    const fl = detectCxxFlags(root, absPath, isC)
    const std = `${fl.std}${isC ? ' -x c' : ''}${fl.extra.length ? ' ' + fl.extra.join(' ') : ''}`
    const withFlags = (x: SyntaxResult): SyntaxResult => (x.skipped ? x : { ...x, flags: fl.label })
    if (C_SOURCES.has(ext)) {
      const { tool, r } = await runCxx(`${std} -fsyntax-only ${inc} ${q(absPath)}`, root, timeoutSec, signal)
      return withFlags(finishShell(tool, r, rel))
    }
    // Header: temporaere .cpp, die den Header einbindet (Include-Pfad = Ordner des Headers)
    const dir = await mkdtemp(join(tmpdir(), 'forge-syntax-'))
    const tmp = join(dir, 'hdr_check.cpp')
    try {
      await writeFile(tmp, `#include "${absPath.replace(/\\/g, '/')}"\n`, 'utf8')
      const { tool, r } = await runCxx(`${std} -fsyntax-only ${inc} -I${q(resolve(absPath, '..'))} ${q(tmp)}`, root, timeoutSec, signal)
      return withFlags(finishShell(tool, r, rel, [tmp, 'hdr_check.cpp']))
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  if (ext in TS_LIKE) {
    const es = loadEsbuild()
    if (!es) return skipped('esbuild', 'Syntaxprüfung übersprungen: esbuild nicht gefunden')
    const code = await readFile(absPath, 'utf8')
    try {
      es.transformSync(code, { loader: TS_LIKE[ext], sourcefile: rel, logLevel: 'silent', target: 'esnext', format: 'esm' })
      return { ok: true, tool: 'esbuild', output: `${rel}: Syntax ok` }
    } catch (e) {
      const err = e as { errors?: { text: string; location?: { line: number; column: number; lineText?: string } | null }[]; message?: string }
      const lines = (err.errors ?? []).map((x) => {
        const loc = x.location
        const where = loc ? `${rel}:${loc.line}:${loc.column + 1}` : rel
        return `${where}: error: ${x.text}${loc?.lineText ? `\n  ${loc.lineText.trim()}` : ''}`
      })
      return { ok: false, tool: 'esbuild', output: lines.length ? lines.join('\n') : `${rel}: error: ${err.message ?? String(e)}` }
    }
  }

  if (ext === '.py' || ext === '.pyw') {
    const py = isWindows() ? 'python' : 'python3'
    // ast.parse statt py_compile: legt kein __pycache__ im Projekt an
    const r = await runShell(`${py} -c "import ast,sys;ast.parse(open(sys.argv[1],encoding='utf-8').read(),sys.argv[1])" ${q(absPath)}`, resolve(cwd), timeoutSec, signal)
    if (toolMissing(r.code, r.output, 'python')) {
      return skipped('python', 'Syntaxprüfung übersprungen: python nicht gefunden')
    }
    const out = r.output.split(absPath).join(rel).trim()
    if (r.code === 0 && !r.timedOut) return { ok: true, tool: 'python', output: `${rel}: Syntax ok` }
    return { ok: false, tool: 'python', output: r.timedOut ? `${rel}: Syntaxprüfung nach ${timeoutSec}s abgebrochen` : out || `${rel}: python meldet Exit ${r.code}` }
  }

  if (ext === '.json' || ext === '.jsonc') {
    if (JSONC_NAMES.test(basename(absPath)) || JSONC_DIRS.test(absPath) || ext === '.jsonc') return skipped('json', `Syntaxprüfung übersprungen: ${rel} ist JSON mit Kommentaren (JSONC)`)
    const text = await readFile(absPath, 'utf8')
    try {
      JSON.parse(text)
      return { ok: true, tool: 'json', output: `${rel}: Syntax ok` }
    } catch (e) {
      return { ok: false, tool: 'json', output: `${rel}: error: ${(e as Error).message}` }
    }
  }

  return skipped('keins', `Syntaxprüfung übersprungen: keine Prüfung für ${ext || basename(absPath)}`)
}

function includeFlags(root: string): string {
  return `-I${q(root)} -I${q(join(root, 'include'))} -I${q(join(root, 'src'))}`
}

// ---------------------------------------------------------------------------------------------------------------------------
// Welle 17 Punkt 1: abhaengige Dateien eines Headers. Ein Fehler im Header (z. B. initializer_list mit operator[]) zeigt sich oft
// erst, wenn eine .cpp ihn einbindet und benutzt - die Einzelpruefung des Headers (leere .cpp mit #include) ist dann gruen.
export const DEPENDENTS_MAX = 10
/** Gesamtzeit fuer alle abhaengigen Dateien eines Headers (danach: Rest "nicht geprueft"). */
export const DEPENDENTS_BUDGET_MS = 60_000
const DEP_CONCURRENCY = 3
const DEP_SCAN_ENTRIES_MAX = 20_000 // Verzeichniseintraege (grosse Projekte: Suche bricht ab, statt Minuten zu laufen)
const DEP_SCAN_SOURCES_MAX = 4_000 // gelesene Quelldateien
const DEP_READ_MAX_BYTES = 1_000_000
const DEP_DEPTH_MAX = 24
/** Ausgelassen: node_modules, build*, .git (und andere Punkt-Ordner), third_party. */
function skipDepDir(name: string): boolean {
  return name === 'node_modules' || name === 'third_party' || name.startsWith('.') || /^build/i.test(name)
}
const INCLUDE_RE = /^[ \t]*#[ \t]*include[ \t]*(["<])([^">\r\n]+)[">]/gm
/** Pfad-Schluessel zum Vergleich: '/'-getrennt, Windows ohne Gross/Klein. */
function pathKey(p: string): string {
  const k = resolve(p).split(sep).join('/')
  return isWindows() ? k.toLowerCase() : k
}
/** Testdateien zuerst (test/, tests/, test_*, *_test.*, *.test.*), sonst alphabetisch. */
function isTestPath(rel: string): boolean {
  return /(^|\/)(tests?|unittests?)\//i.test(rel) || /(^|\/)(test_[^/]*|[^/]*_test\.[^/]+|[^/]*\.test\.[^/]+|test[^/]*\.[^/]+)$/i.test(rel)
}

/**
 * Quelldateien (.c/.cc/.cpp/.cxx/.c++) im Projekt, die headerAbs DIREKT per #include einbinden. Aufgeloest wird "x.h" relativ zur
 * Datei, zum Projekt, zu include/ und src/; <x.h> relativ zum Projekt, include/ und src/. Rueckgabe: absolute Pfade, Tests zuerst.
 */
export async function findDependents(headerAbs: string, cwd: string): Promise<string[]> {
  const root = resolve(cwd)
  const want = pathKey(headerAbs)
  const base = basename(headerAbs)
  const sameBase = (incPath: string): boolean => {
    const b = incPath.split(/[\\/]/).pop() ?? ''
    return isWindows() ? b.toLowerCase() === base.toLowerCase() : b === base
  }
  const found: string[] = []
  let entries = 0
  let sources = 0
  const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }]
  while (stack.length) {
    const { dir, depth } = stack.pop()!
    let ents: import('node:fs').Dirent[]
    try { ents = await readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const e of ents) {
      if (++entries > DEP_SCAN_ENTRIES_MAX) { stack.length = 0; break }
      const abs = join(dir, e.name)
      // isDirectory() ist bei Symlinks false -> keine Zyklen ueber verlinkte Ordner
      if (e.isDirectory()) {
        if (depth < DEP_DEPTH_MAX && !skipDepDir(e.name)) stack.push({ dir: abs, depth: depth + 1 })
        continue
      }
      if (!e.isFile() || !C_SOURCES.has(extname(e.name).toLowerCase())) continue
      if (++sources > DEP_SCAN_SOURCES_MAX) { stack.length = 0; break }
      let text: string
      try {
        if ((await stat(abs)).size > DEP_READ_MAX_BYTES) continue
        text = await readFile(abs, 'utf8')
      } catch { continue }
      INCLUDE_RE.lastIndex = 0
      for (let m = INCLUDE_RE.exec(text); m; m = INCLUDE_RE.exec(text)) {
        const inc = m[2].trim()
        if (!sameBase(inc)) continue
        const bases = m[1] === '"' ? [dirname(abs), root, join(root, 'include'), join(root, 'src')] : [root, join(root, 'include'), join(root, 'src')]
        if (bases.some((b) => pathKey(join(b, inc)) === want)) { found.push(abs); break }
      }
    }
  }
  const rel = (p: string): string => relative(root, p).split(sep).join('/')
  return found.sort((a, b) => Number(isTestPath(rel(b))) - Number(isTestPath(rel(a))) || rel(a).localeCompare(rel(b)))
}

/** Header gruen/uebersprungen: einbindende Dateien pruefen (hoechstens DEPENDENTS_MAX, Gesamtzeit DEPENDENTS_BUDGET_MS). */
async function withDependents(r: SyntaxResult, headerAbs: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<SyntaxResult> {
  const root = resolve(cwd)
  const rel = (p: string): string => relative(root, p).split(sep).join('/')
  const hRel = rel(headerAbs)
  const all = await findDependents(headerAbs, root)
  if (!all.length) return r
  const pick = all.slice(0, DEPENDENTS_MAX)
  const deadline = Date.now() + DEPENDENTS_BUDGET_MS
  const results: ({ rel: string; res: SyntaxResult } | null)[] = new Array(pick.length).fill(null)
  let next = 0
  let tool: 'g++' | 'clang++' = r.tool === 'clang++' ? 'clang++' : 'g++'
  let noCompiler = false
  const worker = async (): Promise<void> => {
    while (next < pick.length && !noCompiler && !signal?.aborted) {
      const i = next++
      const left = deadline - Date.now()
      if (left < 1000) return
      const f = pick[i]
      const ext = extname(f).toLowerCase()
      const fl = detectCxxFlags(root, f, ext === '.c')
      const std = `${fl.std}${ext === '.c' ? ' -x c' : ''}${fl.extra.length ? ' ' + fl.extra.join(' ') : ''}`
      const sec = Math.max(1, Math.min(Math.ceil(timeoutMs / 1000), Math.floor(left / 1000)))
      const { tool: t, r: cr } = await runCxx(`${std} -fsyntax-only ${includeFlags(root)} ${q(f)}`, root, sec, signal)
      tool = t
      const res = finishShell(t, cr, rel(f), undefined, root)
      if (res.skipped && res.output === missingCompilerHint()) noCompiler = true
      results[i] = { rel: rel(f), res: res.skipped ? res : { ...res, flags: fl.label } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(DEP_CONCURRENCY, pick.length) }, worker))
  if (noCompiler) return r
  const done = results.filter((x): x is { rel: string; res: SyntaxResult } => !!x)
  const checked = done.filter((x) => !x.res.skipped)
  const red = checked.filter((x) => !x.res.ok)
  const more = all.length - done.length
  const moreNote = more > 0 ? ` (+${more} weitere einbindende Datei${more === 1 ? '' : 'en'} nicht geprüft${all.length > DEPENDENTS_MAX ? `, Limit ${DEPENDENTS_MAX}` : ''})` : ''
  const deps = { checked: checked.map((x) => x.rel), red: red.map((x) => x.rel), total: all.length, more }
  const flags = r.flags ?? red[0]?.res.flags ?? checked[0]?.res.flags
  if (!red.length) {
    if (!checked.length) return { ...r, dependents: deps }
    return { ok: true, tool: r.skipped ? tool : r.tool, output: `${hRel}: Syntax ok, eingebunden in ${checked.length} Datei${checked.length === 1 ? '' : 'en'} ok${moreNote}`, dependents: deps, ...(flags ? { flags } : {}) }
  }
  const head = `${hRel}: Fehler beim Einbinden in ${red.map((x) => x.rel).join(', ')}${moreNote}`
  const output = `${head}\n${red.map((x) => `--- ${x.rel} ---\n${x.res.output}`).join('\n')}`
  const brief = `${head}\n${red.slice(0, 3).map((x) => `--- ${x.rel} ---\n${x.res.brief ?? shortenCompilerOutput(x.res.output)}`).join('\n')}${red.length > 3 ? `\n(+${red.length - 3} weitere Dateien rot)` : ''}`
  return { ok: false, tool, output, brief, dependents: deps, ...(flags ? { flags } : {}) }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Welle 17 Punkt 4: Meldung fuer das Modell kuerzen - erste 3 Fehlerzeilen, je mit Include-Kette davor und Codezeile + Caret danach
export const BRIEF_MAX_ERRORS = 3
const ERR_LINE = /(\b(fatal )?error\b( [A-Z]+\d+)?\s*:|undefined reference to|multiple definition of|unresolved external symbol)/i
const ERR_NOISE = /ld returned \d+ exit status|^\s*make(\[\d+\])?: \*\*\*|ninja: build stopped|^\s*gmake(\[\d+\])?: \*\*\*/i
const DIAG_LINE = /:\d+(:\d+)?:\s*(note|warning|error|fatal error)\b|^In file included from|^\s+from \S|^\S[^:]*: In (member |static )?(function|constructor|destructor|instantiation)|^\S[^:]*: At global scope|\b(error|warning) [A-Z]+\d+:/i
export function shortenCompilerOutput(output: string, max = BRIEF_MAX_ERRORS): string {
  const lines = output.replace(/\r\n/g, '\n').split('\n')
  const errIdx: number[] = []
  lines.forEach((l, i) => { if (ERR_LINE.test(l) && !ERR_NOISE.test(l)) errIdx.push(i) })
  if (!errIdx.length) {
    // keine erkennbare Fehlerzeile (z. B. ld ohne Details): Anfang der Ausgabe
    const t = output.trim()
    return t.length > 2000 ? `${t.slice(0, 2000)}\n…` : t
  }
  const cut = (l: string): string => (l.length > 300 ? `${l.slice(0, 300)}…` : l)
  const blocks: string[] = []
  for (const i of errIdx.slice(0, max)) {
    const b: string[] = []
    // Include-Kette direkt davor ("In file included from a.cpp:2:" / "                 from b.h:3,")
    let s = i
    while (s > 0 && i - s < 4 && /^In file included from|^\s+from \S/.test(lines[s - 1])) s--
    for (let k = s; k < i; k++) b.push(cut(lines[k]))
    b.push(cut(lines[i]))
    // Codezeile + Caret (gcc: "   10 |   x", "      |   ^~~"; clang: Code, dann "   ^")
    for (let k = i + 1; k < lines.length && k <= i + 2; k++) {
      if (!lines[k].trim() || DIAG_LINE.test(lines[k]) || ERR_LINE.test(lines[k])) break
      b.push(cut(lines[k]))
    }
    blocks.push(b.join('\n'))
  }
  const rest = errIdx.length - Math.min(max, errIdx.length)
  return `${blocks.join('\n')}${rest > 0 ? `\n(+${rest} weitere Fehler)` : ''}`
}

// ---------------------------------------------------------------------------------------------------------------------------
// Welle 17 Punkt 3: Abschluss-Build mit Linken (CMake oder Makefile im Projektordner)
export const FINAL_BUILD_TIMEOUT_SEC = 60
export interface FinalBuildPlan {
  label: 'cmake' | 'make'
  /** Befehl, der ausgefuehrt wird (CMake ohne build/CMakeCache.txt: erst konfigurieren). */
  command: string
  /** Kernbefehl zum Vergleich mit dem Pruefbefehl (verify hat denselben Build schon gruen ausgefuehrt?). */
  core: string
}
export function finalBuildPlan(cwd: string): FinalBuildPlan | null {
  const root = resolve(cwd)
  if (existsSync(join(root, 'CMakeLists.txt'))) {
    const core = 'cmake --build build'
    // build/ ohne CMakeCache.txt (leer oder fremd) gilt als nicht konfiguriert - sonst "could not load cache" als Falsch-Rot
    return { label: 'cmake', core, command: existsSync(join(root, 'build', 'CMakeCache.txt')) ? core : `cmake -S . -B build && ${core}` }
  }
  if (['Makefile', 'makefile', 'GNUmakefile'].some((n) => existsSync(join(root, n)))) return { label: 'make', core: 'make', command: 'make' }
  return null
}
/** Pruefbefehl enthaelt den Build schon (z. B. verify = "cmake --build build && ctest")? */
export function verifyCoversBuild(verifyCommand: string | null | undefined, plan: FinalBuildPlan): boolean {
  if (!verifyCommand) return false
  const norm = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase()
  const v = norm(verifyCommand)
  const c = norm(plan.core)
  return v.split(/&&|;|\|\|/).some((part) => part.trim() === c || part.trim().startsWith(`${c} `))
}
export interface FinalBuildResult {
  status: 'ok' | 'red' | 'skipped'
  command: string
  /** volles Log (UI-Karte) */
  output: string
  /** gekuerzt fuer das Modell (nur bei red) */
  brief: string
  /** Hinweis bei skipped (Zeitlimit, Werkzeug fehlt, Fehler ohne Compiler-/Linkermeldung) */
  note: string
  durationMs: number
}
export async function runFinalBuild(cwd: string, plan: FinalBuildPlan, timeoutSec = FINAL_BUILD_TIMEOUT_SEC, signal?: AbortSignal): Promise<FinalBuildResult> {
  const r = await runShell(plan.command, resolve(cwd), timeoutSec, signal)
  const out = r.output.trim()
  const base = { command: plan.command, output: out, brief: '', durationMs: r.durationMs }
  if (r.timedOut) return { ...base, status: 'skipped', note: `Abschluss-Build (${plan.label}) nach ${timeoutSec} s abgebrochen – übersprungen, kein Fehler` }
  if (r.code === 0) return { ...base, status: 'ok', note: '' }
  if (toolMissing(r.code, out, plan.label)) return { ...base, status: 'skipped', note: `Abschluss-Build übersprungen: ${plan.label} nicht gefunden` }
  const lines = out.split('\n')
  if (!lines.some((l) => ERR_LINE.test(l) && !ERR_NOISE.test(l)) && !/ld returned|collect2|linker command failed/i.test(out)) {
    return { ...base, status: 'skipped', note: `Abschluss-Build (${plan.label}) mit exit ${r.code} ohne Compiler-/Linkerfehler – übersprungen` }
  }
  return { ...base, status: 'red', brief: shortenCompilerOutput(out), note: '' }
}

/** C-Projekt: es gibt .c-Quellen, aber keine .cpp/.cc/.cxx (flach + eine Ebene src/). */
async function looksLikeCProject(root: string): Promise<boolean> {
  let c = 0, cpp = 0
  for (const d of [root, join(root, 'src')]) {
    let names: string[] = []
    try { names = await readdir(d) } catch { continue }
    for (const n of names) {
      const e = extname(n).toLowerCase()
      if (e === '.c') c++
      else if (e === '.cpp' || e === '.cc' || e === '.cxx') cpp++
    }
  }
  return c > 0 && cpp === 0
}

/** Installationshinweis, wenn kein C++-Compiler da ist (Windows-Text unveraendert). */
export function missingCompilerHint(platform: string = process.platform): string {
  if (platform === 'win32') return 'Syntaxprüfung übersprungen: g++ nicht gefunden (MinGW/MSYS2 installieren oder Syntaxprüfung in den Einstellungen aus)'
  if (platform === 'darwin') return 'Syntaxprüfung übersprungen: weder g++ noch clang++ gefunden (xcode-select --install oder Syntaxprüfung in den Einstellungen aus)'
  return 'Syntaxprüfung übersprungen: weder g++ noch clang++ gefunden (Paket build-essential bzw. gcc-c++/base-devel installieren oder Syntaxprüfung in den Einstellungen aus)'
}

function finishShell(tool: 'g++' | 'clang++', r: { code: number | null; timedOut: boolean; output: string }, rel: string, replaceTmp?: [string, string], stripRoot?: string): SyntaxResult {
  // Kein Compiler installiert: sh meldet 127 / cmd 9009 "nicht gefunden" -> skipped mit Hinweis
  if (toolMissing(r.code, r.output, tool === 'clang++' ? 'clang\\+\\+' : 'g\\+\\+')) {
    return skipped(tool, missingCompilerHint())
  }
  if (r.timedOut) return skipped(tool, `Syntaxprüfung übersprungen: ${tool} nach ${Math.round(SYNTAX_TIMEOUT_MS / 1000)}s abgebrochen`)
  let out = r.output.trim()
  if (replaceTmp) out = out.split(replaceTmp[0]).join(rel).split(replaceTmp[1]).join(rel)
  // Welle 17: abhaengige Dateien - absolute Projektpfade kurz (relativ) melden, beide Trenner (MinGW gibt auch '/' aus)
  if (stripRoot) for (const pre of new Set([stripRoot + sep, stripRoot.split(sep).join('/') + '/'])) out = out.split(pre).join('')
  if (r.code === 0) return { ok: true, tool, output: `${rel}: Syntax ok` }
  // Externe Includes (SFML, Vulkan, SDK) kennt die Einzelpruefung nicht - das ist kein Fehler der Datei, sondern des Include-Pfads
  const errs = out.split('\n').filter((l) => /\berror\b/i.test(l))
  if (errs.length && errs.every((l) => /No such file or directory|file not found|Datei oder Verzeichnis nicht gefunden/i.test(l))) {
    return skipped(tool, `Syntaxprüfung übersprungen: Include-Pfad unbekannt (${(/['"<]([^'">]+)['">]/.exec(errs[0]) ?? [, '?'])[1]}) – verify prüft mit dem echten Build`)
  }
  // Gegenpruefung F1: Compiler kennt den Projekt-Standard/ein Flag nicht (z. B. -std=c++26 mit altem g++) - kein Fehler der Datei
  if (/unrecognized command[- ]line option|unknown argument:|invalid value '[^']*' in '-std|unrecognized option/i.test(out)) {
    return skipped(tool, `Syntaxprüfung übersprungen: ${tool} kennt ein Projekt-Flag nicht – verify prüft mit dem echten Build`)
  }
  const full = out || `${rel}: ${tool} meldet Exit ${r.code}`
  return { ok: false, tool, output: full, brief: shortenCompilerOutput(full) }
}
