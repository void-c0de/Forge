// Welle 19 Punkt 2: Prueftests echt ausfuehren - mit Zeitlimit und den strengsten verfuegbaren Pruefungen je Sprache.
// Ergebnis NUR aus Exit-Code und Ausgabe (nie eine Modell-Einschaetzung). Vor der Ausfuehrung wird jede Testdatei gegen das
// Pruefsummen-Manifest geprueft (geaendert/untergeschoben -> "manipuliert"). Fehlt ein Werkzeug: "nicht_ausgefuehrt" mit
// Installationsbefehl, nie still ueberspringen.
//   C/C++: -Wall -Wextra, Warnungen getrennt (Gegenpruefung F10: ohne -Werror, Standard/Flags wie die Syntaxpruefung)
//          (+ -fsanitize=address,undefined ausser Windows)   Rust: cargo test + clippy -D warnings
//   Python: mypy (falls vorhanden) + python -X dev   TS: tsc --noEmit (falls vorhanden)   Go: go vet + go test -race
//   Java: javac -Xlint:all (Warnungen getrennt) + java -ea   C#: dotnet build/run mit TreatWarningsAsErrors   bash: bash -n + set -e
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import type { MissingTool, PrueferFileResult, PrueferStep, ProjectProfile } from '../types'
import { PRUEFER_DIR } from '../types'
import { isWindows } from '../platform'
import { findTool, isTestFile, missingTool, missingToolText, pythonCmd, walkFiles, type ToolFinder } from './project-profile'
import { fileIntact, prueferDir, readManifest, sha256, PRUEFER_MANIFEST } from './pruefer-guard'
import { runShell, type CommandResult } from '../tools/run_command'
import { detectCxxFlags } from '../tools/cxx-flags'

export const PRUEFER_TIMEOUT_SEC = 120
const OUTPUT_TAIL = 6000
const IGNORED = new Set([PRUEFER_MANIFEST, 'LIESMICH.txt'])

export interface PlannedStep {
  label: string
  command: string
  /** Schlaegt der Schritt fehl, laufen die folgenden nicht (Kompilieren vor Ausfuehren). */
  gate?: boolean
  /** Erkennung "keine Tests gelaufen" (sonst waere eine leere Datei gruen). */
  zeroTests?: RegExp
  /** Gegenpruefung F10: Warnungen dieses Schritts (Kompilieren) getrennt berichten. */
  warnings?: boolean
}

export interface RunPlan {
  steps: PlannedStep[]
  missing: MissingTool[]
  /** Nicht ausfuehrbar (Grund deutsch), z. B. unbekannte Endung. */
  reason?: string
  /** Vor dem Lauf kopieren (Go/Rust: Testdatei ins Paket bzw. nach tests/), danach wieder entfernen. */
  copy?: { from: string; to: string }
  /** Vor dem Lauf schreiben (C#: Pruefprojekt, Java: Quellenliste). */
  writes?: { path: string; content: string }[]
}

export interface RunEnv {
  find: ToolFinder
  win: boolean
}

export function defaultRunEnv(): RunEnv {
  const win = isWindows()
  return { win, find: (n) => findTool(n, process.env, win) }
}

const q = (p: string, win: boolean): string => (win ? `"${p}"` : `'${p.replace(/'/g, `'\\''`)}'`)
const rel = (f: string): string => `${PRUEFER_DIR}/${f}`
const stem = (name: string): string => name.replace(/(\.test)?\.[^.]+$/, '').replace(/_test$/, '').replace(/[^A-Za-z0-9_]/g, '_')

/** Lokales Werkzeug aus node_modules/.bin (tsc), sonst global. */
function nodeBin(cwd: string, name: string, env: RunEnv): string | null {
  const local = join(cwd, 'node_modules', '.bin', env.win ? `${name}.cmd` : name)
  if (existsSync(local)) return local
  return env.find(name)
}

/** node --test zaehlt eine Datei ohne test()-Aufruf als einen Test mit dem Dateinamen - das ist "kein Test gelaufen". */
export function nodeZeroTests(name: string): RegExp {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^# tests 0$|^# Subtest: (.*[\\\\/])?${esc}\\n(?:(?!^# Subtest)[\\s\\S])*^# tests 1$`, 'm')
}

/** Ziel-Ordner einer Go-Testdatei aus "// forge-ziel: <ordner>" (Standard: Projektwurzel). */
export function goTargetDir(content: string): string {
  const m = content.match(/^\s*\/\/\s*forge-ziel\s*:\s*(\S+)/m)
  const d = (m?.[1] ?? '.').replace(/\\/g, '/').replace(/^\.\/|\/$/g, '') || '.'
  if (d.split('/').some((p) => p === '..') || /^([a-z]:|\/)/i.test(d)) return '.'
  return d
}

/** C-Compiler bzw. C++-Compiler (gcc/g++ bevorzugt, sonst clang). */
function cCompiler(cpp: boolean, env: RunEnv): string | null {
  for (const c of cpp ? ['g++', 'clang++'] : ['gcc', 'clang']) if (env.find(c)) return c
  return null
}

/** Plan fuer eine Testdatei. */
export function planTestFile(cwd: string, name: string, profile: ProjectProfile, env: RunEnv = defaultRunEnv()): RunPlan {
  const file = rel(name)
  const content = (() => {
    try {
      return readFileSync(join(prueferDir(cwd), name), 'utf8')
    } catch {
      return ''
    }
  })()
  const { win } = env
  const lower = name.toLowerCase()
  const buildDir = `${PRUEFER_DIR}/build`
  const exe = (s: string): string => `${buildDir}/${s}${win ? '.exe' : ''}`

  if (/\.(c|cc|cpp|cxx)$/.test(lower)) {
    const cpp = !lower.endsWith('.c')
    const cc = cCompiler(cpp, env)
    if (!cc) return { steps: [], missing: [missingTool(cpp ? 'g++' : 'gcc', cpp ? 'C++-Tests kompilieren' : 'C-Tests kompilieren')] }
    const inc = ['-I.', ...['src', 'include'].filter((d) => existsSync(join(cwd, d))).map((d) => `-I${d}`)]
    const san = win ? [] : ['-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-fno-omit-frame-pointer']
    const out = exe(`${stem(name)}_${cpp ? 'cpp' : 'c'}`)
    // Gegenpruefung F10: ohne -Werror (eine unbenutzte Variable im Test ist kein Fehler des Codes), Standard/Flags des Projekts
    const fl = detectCxxFlags(cwd, null, !cpp, win)
    // Welle 22: Standard aus Aufgabe/Spezifikation (z. B. "C++17" in AUFGABE.md) vor compile_commands/CMake; Marke im Test
    // ("// forge-std: c++20", technische Reparatur) vor allem anderen
    const mark = content.match(/^\s*\/\/\s*forge-std\s*:\s*((?:c|gnu)(?:\+\+)?\d\w)\s*$/im)?.[1]
    const std = mark && mark.includes('+') === cpp ? `-std=${mark}` : cpp && profile.cxxStd ? profile.cxxStd : fl.std
    const flags = [std, ...fl.extra, '-Wall', '-Wextra', '-g', ...san, ...inc]
    return {
      missing: [],
      steps: [
        { label: `Kompilieren (${cc} ${[std, ...flags.filter((f) => /^-W|^-fsan/.test(f))].join(' ')})`, command: `${cc} ${flags.join(' ')} ${q(file, win)} -o ${q(out, win)}${cpp ? '' : ' -lm'}`, gate: true, warnings: true },
        { label: 'Ausführen', command: win ? q(out.replace(/\//g, '\\'), win) : q('./' + out, win) }
      ]
    }
  }

  if (lower.endsWith('.py')) {
    const py = pythonCmd(win)
    if (!env.find(py) && !(win && env.find('py'))) return { steps: [], missing: [missingTool(py, 'Python-Tests ausführen')] }
    const steps: PlannedStep[] = []
    const missing: MissingTool[] = []
    if (env.find('mypy')) steps.push({ label: 'Typprüfung (mypy)', command: `mypy --ignore-missing-imports --no-error-summary ${q(file, win)}` })
    else missing.push(missingTool('mypy', 'strenge Typprüfung von Python'))
    const usesPytest = /^\s*import\s+pytest|^\s*from\s+pytest\s+import/m.test(content) || (profile.testFrameworks.includes('pytest') && !/import\s+unittest/.test(content))
    if (usesPytest) {
      if (!env.find('pytest') && !/import\s+unittest/.test(content)) return { steps: [], missing: [...missing, missingTool('pytest', 'pytest-Tests ausführen')] }
      steps.push({ label: 'Tests (pytest, python -X dev)', command: `${py} -X dev -m pytest -q -p no:cacheprovider ${q(file, win)}` })
    } else if (/import\s+unittest|from\s+unittest\s+import/.test(content)) {
      // discover statt Direktaufruf: auch ohne unittest.main() laufen die Tests; 0 Tests -> Exit 5 (Python >= 3.12) bzw. Erkennung
      steps.push({ label: 'Tests (unittest, python -X dev)', command: `${py} -X dev -m unittest discover -s ${q(PRUEFER_DIR, win)} -t ${q(PRUEFER_DIR, win)} -p ${q(name, win)} -v`, zeroTests: /^Ran 0 tests/m })
    } else steps.push({ label: 'Testskript (python -X dev)', command: `${py} -X dev ${q(file, win)}` })
    return { steps, missing }
  }

  if (/\.(test\.)?(mjs|cjs|js)$/.test(lower)) {
    if (!env.find('node')) return { steps: [], missing: [missingTool('node', 'JavaScript-Tests ausführen')] }
    return { missing: [], steps: [{ label: 'Tests (node --test)', command: `node --test --test-reporter=tap ${q(file, win)}`, zeroTests: nodeZeroTests(name) }] }
  }

  if (/\.(test\.)?(ts|mts)$/.test(lower)) {
    if (!env.find('node')) return { steps: [], missing: [missingTool('node', 'TypeScript-Tests ausführen')] }
    // Gegenpruefung F6: node --experimental-strip-types loest Importe ohne Endung bzw. ./x.js -> x.ts nicht auf (Vite, tsc
    // "bundler"). Deshalb zuerst mit esbuild buendeln (Projekt-Pakete bleiben extern und kommen aus node_modules); ohne esbuild
    // das tsx des Projekts; erst zuletzt Node allein.
    const esbuild = nodeBin(cwd, 'esbuild', env)
    if (esbuild) {
      const out = `${buildDir}/${stem(name)}_ts.mjs`
      return {
        missing: [],
        steps: [
          { label: 'Bündeln (esbuild)', command: `${q(esbuild, win)} ${q(file, win)} --bundle --platform=node --format=esm --packages=external --sourcemap=inline --log-level=warning --outfile=${q(out, win)}`, gate: true },
          { label: 'Tests (node --test, gebündelt)', command: `node --enable-source-maps --test --test-reporter=tap ${q(out, win)}`, zeroTests: nodeZeroTests(`${stem(name)}_ts.mjs`) }
        ]
      }
    }
    const tsx = nodeBin(cwd, 'tsx', env)
    if (tsx) return { missing: [], steps: [{ label: 'Tests (tsx --test)', command: `${q(tsx, win)} --test --test-reporter=tap ${q(file, win)}`, zeroTests: nodeZeroTests(name) }] }
    return { missing: [missingTool('esbuild', 'TypeScript-Tests mit Importen bündeln')], steps: [{ label: 'Tests (node --experimental-strip-types --test)', command: `node --experimental-strip-types --no-warnings --test --test-reporter=tap ${q(file, win)}`, zeroTests: nodeZeroTests(name) }] }
  }

  if (lower.endsWith('_test.go')) {
    if (!env.find('go')) return { steps: [], missing: [missingTool('go', 'Go-Tests ausführen')] }
    const dir = goTargetDir(content)
    const target = `${dir === '.' ? '' : dir + '/'}zz_forge_pruefer_${stem(name)}_test.go`
    const pkg = dir === '.' ? '.' : `./${dir}`
    // -race braucht cgo (gcc) - ohne gcc nur go test, im Bericht vermerkt
    const race = env.find('gcc') || env.find('clang') ? ' -race' : ''
    const steps: PlannedStep[] = [
      { label: 'go vet', command: `go vet ${pkg}`, gate: true },
      { label: `Tests (go test${race})`, command: `go test${race} -count=1 -v ${pkg}`, zeroTests: /no test files|testing: warning: no tests to run/ }
    ]
    return { steps, missing: race ? [] : [missingTool('gcc', 'Go-Race-Detektor (-race braucht cgo)')], copy: { from: file, to: target } }
  }

  if (lower.endsWith('.rs')) {
    if (!env.find('cargo')) return { steps: [], missing: [missingTool('cargo', 'Rust-Tests ausführen')] }
    if (!existsSync(join(cwd, 'Cargo.toml'))) return { steps: [], missing: [], reason: 'Rust-Test ohne Cargo.toml im Projekt – kann nicht als Integrationstest laufen.' }
    const t = `forge_pruefer_${stem(name)}`
    return { missing: [], copy: { from: file, to: `tests/${t}.rs` }, steps: [{ label: 'Tests (cargo test)', command: `cargo test --test ${t}`, zeroTests: /running 0 tests/ }] }
  }

  if (lower.endsWith('.java')) {
    if (!env.find('javac') || !env.find('java')) return { steps: [], missing: [missingTool('javac', 'Java-Tests kompilieren')] }
    const sources = walkFiles(cwd, ['.java'], 400).filter((f) => !isTestFile(f))
    const list = `${buildDir}/java-${stem(name)}.txt`
    const out = `${buildDir}/java-${stem(name)}`
    const content2 = [...sources, file].map((f) => `"${f.replace(/\\/g, '/')}"`).join('\n') + '\n'
    return {
      missing: [],
      writes: [{ path: list, content: content2 }],
      steps: [
        { label: 'Kompilieren (javac -Xlint:all)', command: `javac -Xlint:all -encoding UTF-8 -d ${q(out, win)} @${q(list, win)}`, gate: true, warnings: true },
        { label: 'Ausführen (java -ea)', command: `java -ea -cp ${q(out, win)} ${basename(name, '.java')}` }
      ]
    }
  }

  if (lower.endsWith('.cs')) {
    if (!env.find('dotnet')) return { steps: [], missing: [missingTool('dotnet', 'C#-Tests bauen und ausführen')] }
    const proj = walkFiles(cwd, ['.csproj'], 5, 3)[0]
    const tf = (proj ? readFileSync(join(cwd, proj), 'utf8').match(/<TargetFramework>([^<]+)</)?.[1] : null) ?? 'net8.0'
    const dir = `${buildDir}/cs-${stem(name)}`
    const csproj = [
      '<Project Sdk="Microsoft.NET.Sdk">',
      `  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>${tf}</TargetFramework><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings><TreatWarningsAsErrors>true</TreatWarningsAsErrors><EnableDefaultCompileItems>false</EnableDefaultCompileItems></PropertyGroup>`,
      `  <ItemGroup><Compile Include="${join(cwd, ...file.split('/'))}" /></ItemGroup>`,
      proj ? `  <ItemGroup><ProjectReference Include="${join(cwd, ...proj.split('/'))}" /></ItemGroup>` : '',
      '</Project>'
    ].filter(Boolean).join('\n')
    return {
      missing: [],
      writes: [{ path: `${dir}/Pruefer.csproj`, content: csproj + '\n' }],
      steps: [{ label: 'Bauen und ausführen (dotnet run, Warnungen = Fehler)', command: `dotnet run --project ${q(`${dir}/Pruefer.csproj`, win)}` }]
    }
  }

  if (/\.(sh|bash)$/.test(lower)) {
    if (!env.find('bash')) return { steps: [], missing: [missingTool('bash', 'Shell-Tests ausführen')] }
    return {
      missing: [],
      steps: [
        { label: 'Syntax (bash -n)', command: `bash -n ${q(file, win)}`, gate: true },
        { label: 'Ausführen (bash -eu)', command: `bash -eu ${q(file, win)}` }
      ]
    }
  }

  return { steps: [], missing: [], reason: `Unbekannte Testart (${name}) – keine Ausführung möglich.` }
}

/** Strengste Projekt-Pruefungen (einmal je Lauf, unabhaengig von den Tests). */
export function planProjectChecks(cwd: string, profile: ProjectProfile, env: RunEnv = defaultRunEnv()): { label: string; plan: RunPlan }[] {
  const out: { label: string; plan: RunPlan }[] = []
  const { win } = env
  if (profile.languages.includes('typescript') && existsSync(join(cwd, 'tsconfig.json'))) {
    const tsc = nodeBin(cwd, 'tsc', env)
    out.push({ label: 'TypeScript-Typprüfung', plan: tsc ? { missing: [], steps: [{ label: 'tsc --noEmit', command: `${q(tsc, win)} --noEmit -p .` }] } : { steps: [], missing: [missingTool('tsc', 'TypeScript-Typprüfung')] } })
  }
  if (profile.languages.includes('rust') && existsSync(join(cwd, 'Cargo.toml')) && env.find('cargo')) {
    out.push({ label: 'Rust clippy', plan: env.find('cargo-clippy') ? { missing: [], steps: [{ label: 'cargo clippy -D warnings', command: 'cargo clippy --all-targets -- -D warnings' }] } : { steps: [], missing: [missingTool('cargo-clippy', 'strenge Rust-Prüfung (clippy)')] } })
  }
  if (profile.languages.includes('go') && existsSync(join(cwd, 'go.mod')) && env.find('go')) {
    out.push({ label: 'go vet', plan: { missing: [], steps: [{ label: 'go vet ./...', command: 'go vet ./...' }] } })
  }
  if (profile.languages.includes('csharp')) {
    const proj = walkFiles(cwd, ['.csproj', '.sln'], 5, 3)[0]
    if (proj) out.push({ label: 'C#-Build mit Warnungen', plan: env.find('dotnet') ? { missing: [], steps: [{ label: 'dotnet build -warnaserror', command: `dotnet build -warnaserror ${q(proj, win)}` }] } : { steps: [], missing: [missingTool('dotnet', 'C#-Build')] } })
  }
  if (profile.languages.includes('bash')) {
    const scripts = walkFiles(cwd, ['.sh', '.bash'], 40).filter((f) => !isTestFile(f))
    if (scripts.length) out.push({ label: 'Shell-Prüfung (shellcheck)', plan: env.find('shellcheck') ? { missing: [], steps: [{ label: 'shellcheck', command: `shellcheck ${scripts.map((s) => q(s, win)).join(' ')}` }] } : { steps: [], missing: [missingTool('shellcheck', 'strenge Shell-Prüfung')] } })
  }
  return out
}

/** Testdateien im Prueferordner (ohne Manifest/Hinweis/Unterordner), sortiert. */
export function listPrueferFiles(cwd: string): string[] {
  try {
    return readdirSync(prueferDir(cwd)).filter((n) => !IGNORED.has(n) && statSync(join(prueferDir(cwd), n)).isFile()).sort()
  } catch {
    return []
  }
}

export interface RunPrueferOptions {
  timeoutSec?: number
  signal?: AbortSignal
  env?: RunEnv
  /** Ausfuehrung austauschbar (Tests). */
  exec?: (command: string, cwd: string, timeoutSec: number, signal?: AbortSignal, env?: Record<string, string>) => Promise<CommandResult>
  /** Fortschritt (deutsch). */
  onProgress?: (text: string) => void
  /** false = nur die Prueftests, ohne tsc/clippy/go vet ... (Regressionsschutz im verify, Welle 19 Punkt 4). */
  projectChecks?: boolean
  /** Gegenpruefung F9: Ergebnis je Testdatei zwischenspeichern (Test + Projektdateien unveraendert -> nicht neu ausfuehren). */
  cache?: boolean
}

// ---- Gegenpruefung F9: Ergebnis-Zwischenspeicher je (Testdatei + Stand der Projektdateien) ----

const CACHE_FILE = 'ergebnisse.json'
const CACHE_SKIP_DIRS = new Set(['.git', '.forge', 'node_modules', 'dist', 'build', 'out', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache', '.next', '.cache', 'coverage'])
const CACHE_MAX_FILES = 20000

/** Fingerabdruck der Projektdateien (Pfad, Groesse, Aenderungszeit; ohne .forge, node_modules, Build-Ordner). */
export function projectFingerprint(cwd: string): string {
  const parts: string[] = []
  const walk = (dir: string, relDir: string, depth: number): void => {
    if (depth > 12 || parts.length >= CACHE_MAX_FILES) return
    let ents: import('node:fs').Dirent[]
    try {
      ents = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const e of ents) {
      if (parts.length >= CACHE_MAX_FILES) return
      const r = relDir ? `${relDir}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!CACHE_SKIP_DIRS.has(e.name)) walk(join(dir, e.name), r, depth + 1)
      } else if (e.isFile()) {
        try {
          const st = statSync(join(dir, e.name))
          parts.push(`${r}\t${st.size}\t${Math.floor(st.mtimeMs)}`)
        } catch {
          /* gerade geloescht */
        }
      }
    }
  }
  walk(cwd, '', 0)
  return sha256(parts.join('\n'))
}

type ResultCache = Record<string, { key: string; result: PrueferFileResult }>

function cachePath(cwd: string): string {
  return join(prueferDir(cwd), 'build', CACHE_FILE)
}

function readCache(cwd: string): ResultCache {
  try {
    const c = JSON.parse(readFileSync(cachePath(cwd), 'utf8')) as ResultCache
    return c && typeof c === 'object' ? c : {}
  } catch {
    return {}
  }
}

function writeCache(cwd: string, c: ResultCache): void {
  try {
    ensureBuildDir(cwd)
    writeFileSync(cachePath(cwd), JSON.stringify(c), 'utf8')
  } catch {
    /* nur Tempo */
  }
}

/** Gegenpruefung F14: Build-Ordner der Prueftests anlegen, mit .gitignore "*" (Kompilate gehoeren nicht in git-Checkpoints). */
export function ensureBuildDir(cwd: string): string {
  const dir = join(prueferDir(cwd), 'build')
  mkdirSync(dir, { recursive: true })
  const gi = join(dir, '.gitignore')
  if (!existsSync(gi)) writeFileSync(gi, '*\n', 'utf8')
  return dir
}

const tail = (s: string): string => (s.length > OUTPUT_TAIL ? '…' + s.slice(-OUTPUT_TAIL) : s)

async function execPlan(cwd: string, file: string, plan: RunPlan, o: Required<Pick<RunPrueferOptions, 'exec'>> & RunPrueferOptions, timeoutSec: number): Promise<PrueferFileResult> {
  const win = o.env?.win ?? isWindows()
  if (plan.reason) return { file, status: 'nicht_ausgefuehrt', steps: [], reason: plan.reason }
  if (!plan.steps.length) {
    return { file, status: 'nicht_ausgefuehrt', steps: [], missing: plan.missing, reason: plan.missing.map((m) => missingToolText(m, win)).join(' ') || 'Kein Prüfschritt.' }
  }
  const tmp = mkdtempSync(join(tmpdir(), 'forge-pruefer-'))
  const env: Record<string, string> = {
    FORGE_PROJEKT: cwd,
    FORGE_PRUEFER_TMP: tmp,
    PYTHONPATH: [cwd, join(cwd, 'src'), process.env.PYTHONPATH].filter(Boolean).join(delimiter),
    MYPYPATH: [cwd, join(cwd, 'src')].join(delimiter),
    PYTHONDONTWRITEBYTECODE: '1',
    ASAN_OPTIONS: 'detect_leaks=1:abort_on_error=0:halt_on_error=1',
    UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1',
    NO_COLOR: '1'
  }
  const created: string[] = []
  const steps: PrueferStep[] = []
  let status: PrueferFileResult['status'] = 'gruen'
  let reason: string | undefined
  const warnings: string[] = []
  try {
    ensureBuildDir(cwd)
    for (const w of plan.writes ?? []) {
      mkdirSync(join(cwd, ...w.path.split('/').slice(0, -1)), { recursive: true })
      writeFileSync(join(cwd, ...w.path.split('/')), w.content, 'utf8')
    }
    if (plan.copy) {
      const to = join(cwd, ...plan.copy.to.split('/'))
      const parent = join(to, '..')
      if (!existsSync(parent)) {
        mkdirSync(parent, { recursive: true })
        created.push(parent)
      }
      copyFileSync(join(cwd, ...plan.copy.from.split('/')), to)
      created.unshift(to)
    }
    for (const s of plan.steps) {
      if (o.signal?.aborted) {
        status = 'nicht_ausgefuehrt'
        reason = 'abgebrochen'
        break
      }
      o.onProgress?.(`${file}: ${s.label}`)
      const r = await o.exec(s.command, cwd, timeoutSec, o.signal, env)
      steps.push({ label: s.label, command: s.command, code: r.code, timedOut: r.timedOut, output: tail(r.output), durationMs: r.durationMs, ...(s.gate ? { build: true } : {}) })
      if (r.timedOut) {
        status = 'zeitlimit'
        reason = `Zeitlimit von ${timeoutSec} s überschritten (${s.label}).`
        break
      }
      if (s.warnings && r.code === 0) warnings.push(...compilerWarnings(r.output))
      if (r.code !== 0) {
        status = 'rot'
        reason ??= `${s.label}: Exit-Code ${r.code}`
        if (s.gate) break
        continue
      }
      if (s.zeroTests?.test(r.output)) {
        status = 'rot'
        reason ??= `${s.label}: es wurde kein einziger Test ausgeführt.`
      }
    }
  } catch (e) {
    status = 'nicht_ausgefuehrt'
    reason = `Vorbereitung fehlgeschlagen: ${(e as Error).message}`
  } finally {
    for (const c of created) {
      try {
        if (statSync(c).isDirectory()) rmdirSync(c)
        else rmSync(c, { force: true })
      } catch {
        /* Ordner nicht leer oder schon weg */
      }
    }
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* Windows: Datei noch offen */
    }
  }
  const res: PrueferFileResult = { file, status, steps }
  if (reason) res.reason = reason
  if (plan.missing.length) res.missing = plan.missing
  if (warnings.length) res.warnings = warnings
  return res
}

/** Gegenpruefung F10: Warnzeilen (gcc/clang "file:1:2: warning: ...", javac "X.java:3: warning: [..] ..."), hoechstens 20. */
export function compilerWarnings(output: string): string[] {
  return output
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => /(^|:\d+(:\d+)?:)\s*warning\b|^warning:/i.test(l))
    .map((l) => (l.length > 300 ? l.slice(0, 300) + '…' : l.trim()))
    .slice(0, 20)
}

/** Alle Prueftests (auch aeltere: Regressionsschutz) und die Projekt-Pruefungen ausfuehren. */
export async function runPrueferTests(cwd: string, profile: ProjectProfile, o: RunPrueferOptions = {}): Promise<PrueferFileResult[]> {
  const env = o.env ?? defaultRunEnv()
  const timeoutSec = o.timeoutSec ?? PRUEFER_TIMEOUT_SEC
  const opts = { ...o, env, exec: o.exec ?? runShell }
  const manifest = readManifest(cwd)
  const results: PrueferFileResult[] = []
  const cache = o.cache ? readCache(cwd) : null
  const fp = cache ? projectFingerprint(cwd) : ''
  let cacheDirty = false
  for (const c of o.projectChecks === false ? [] : planProjectChecks(cwd, profile, env)) {
    const r = await execPlan(cwd, `(projekt) ${c.label}`, c.plan, opts, Math.max(timeoutSec, 300))
    results.push(r)
  }
  const names = new Set([...Object.keys(manifest?.files ?? {}), ...listPrueferFiles(cwd)])
  for (const name of [...names].sort()) {
    const file = rel(name)
    if (!fileIntact(cwd, name, manifest)) {
      const known = !!manifest?.files[name]
      const exists = existsSync(join(prueferDir(cwd), name))
      results.push({
        file,
        status: 'manipuliert',
        steps: [],
        reason: (!known ? 'Datei stammt nicht vom Prüfer (nicht im Prüfsummen-Manifest) – wird nicht ausgeführt.' : !exists ? 'Prüftest wurde gelöscht.' : 'Prüftest wurde nach dem Anlegen verändert (Prüfsumme stimmt nicht).') +
          (known && manifest?.changedBy?.[name] ? ` Verändert durch: ${manifest.changedBy[name]}.` : '')
      })
      continue
    }
    if (cache) {
      const key = `${manifest?.files[name] ?? ''}:${fp}:${env.win ? 'w' : 'u'}`
      const hit = cache[name]
      if (hit && hit.key === key) {
        results.push({ ...hit.result, cached: true })
        continue
      }
      const r = await execPlan(cwd, file, planTestFile(cwd, name, profile, env), opts, timeoutSec)
      // Nur eindeutige Ergebnisse merken (Zeitlimit, Abbruch und fehlende Werkzeuge werden beim naechsten Mal neu versucht)
      if ((r.status === 'gruen' || r.status === 'rot') && !o.signal?.aborted) {
        cache[name] = { key, result: { ...r, steps: r.steps.map((st) => ({ ...st, output: st.output.slice(-2000) })) } }
        cacheDirty = true
      }
      results.push(r)
      continue
    }
    results.push(await execPlan(cwd, file, planTestFile(cwd, name, profile, env), opts, timeoutSec))
  }
  if (cache && cacheDirty) {
    for (const k of Object.keys(cache)) if (!names.has(k)) delete cache[k]
    writeCache(cwd, cache)
  }
  return results
}

/** Gegenpruefung F5: alle Befehle, die eine Pruefung ausfuehren wuerde (Projekt-Pruefungen + Schritte je Prueftest) - fuer die
 *  Freigabe im Modus "manuell". */
export function plannedCommands(cwd: string, profile: ProjectProfile, env: RunEnv = defaultRunEnv()): string[] {
  const out: string[] = []
  for (const c of planProjectChecks(cwd, profile, env)) for (const st of c.plan.steps) out.push(st.command)
  const manifest = readManifest(cwd)
  for (const name of listPrueferFiles(cwd)) {
    if (!fileIntact(cwd, name, manifest)) continue
    for (const st of planTestFile(cwd, name, profile, env).steps) out.push(st.command)
  }
  return [...new Set(out)]
}

// ---- CLI-Hilfe fuer den Blind-Tester (oeffentliche Schnittstelle) ----

/** Befehle, die die --help-Ausgabe der Einstiegspunkte liefern (nur wo das Programm --help sicher behandelt). */
export function cliHelpCommands(cwd: string, profile: ProjectProfile, env: RunEnv = defaultRunEnv()): string[] {
  const out: string[] = []
  const { win } = env
  const read = (f: string): string => {
    try {
      return readFileSync(join(cwd, f), 'utf8').slice(0, 200_000)
    } catch {
      return ''
    }
  }
  // Gegenpruefung F5: --help nur bei Kommandozeilen-Programmen (sonst startet z. B. "python main.py" ein Fenster oder einen Server)
  if (profile.kind !== 'cli') return out
  for (const e of profile.entryPoints) {
    const s = read(e)
    if (/\.[cm]?js$/.test(e) && env.find('node') && /--help|commander|yargs|parseArgs/.test(s)) out.push(`node ${q(e, win)} --help`)
    else if (e.endsWith('.py') && /\bargparse\b|\bclick\b|\btyper\b|--help/.test(s)) out.push(`${pythonCmd(win)} ${q(e, win)} --help`)
    else if (/\.(sh|bash)$/.test(e) && env.find('bash') && /--help|usage|Aufruf|Verwendung/i.test(s)) out.push(`bash ${q(e, win)} --help`)
    else if (e === 'main.go' && env.find('go') && /flag\.|cobra|--help/.test(s)) out.push('go run . --help')
    else if (e === 'src/main.rs' && env.find('cargo') && /clap|--help/.test(s)) out.push('cargo run -q -- --help')
    if (out.length >= 4) break
  }
  return out
}

/** --help der Einstiegspunkte einsammeln (Zeitlimit je Befehl, Exit-Code egal). */
export async function collectCliHelp(cwd: string, profile: ProjectProfile, o: { timeoutSec?: number; signal?: AbortSignal; env?: RunEnv; exec?: RunPrueferOptions['exec'] } = {}): Promise<{ command: string; output: string }[]> {
  const exec = o.exec ?? runShell
  const out: { command: string; output: string }[] = []
  for (const c of cliHelpCommands(cwd, profile, o.env)) {
    const r = await exec(c, cwd, c.startsWith('cargo') || c.startsWith('go ') ? 120 : (o.timeoutSec ?? 15), o.signal)
    if (r.output.trim()) out.push({ command: c, output: r.output.trim().slice(0, 3000) })
  }
  return out
}

// ---- Welle 19 Punkt 4: Regressionsschutz - gespeicherte Prueftests laufen bei jedem vollen verify mit ----

/** Gibt es gespeicherte Prueftests (Manifest mit mindestens einer Datei)? */
export function hasPrueferTests(cwd: string): boolean {
  const m = readManifest(cwd)
  return !!m && Object.keys(m.files).length > 0
}

/** Hinweis bei manipulierten Prueftests (kein Rot, Gegenpruefung F4): der Benutzer entscheidet, nicht der Agent. */
export const PRUEFER_TAMPER_NOTE = 'Hinweis: Mindestens ein Prüftest wurde von außen geändert oder gelöscht – er läuft nicht mit und zählt nicht als Rot. Das ist KEIN Fehler im Code und nicht deine Aufgabe: Fass .forge/pruefer/ nicht an. Der Benutzer entscheidet in Forge (Karte im Chat bzw. Einstellungen → Verhalten → Tests und zweite Prüfung).'

/** Prueftests als Teil des verify ausfuehren. null = keine Prueftests. ok = alle gruen (rot und Zeitlimit = rot; manipuliert ist
 *  ein eigener Hinweis, kein Rot (F4); nicht ausfuehrbar wegen fehlendem Werkzeug zaehlt nicht als rot, steht aber in der Ausgabe).
 *  Ergebnisse werden je Testdatei zwischengespeichert (F9, abschaltbar mit cache: false). */
export async function runPrueferRegression(cwd: string, o: { timeoutSec?: number; signal?: AbortSignal; env?: RunEnv; exec?: RunPrueferOptions['exec']; profile?: ProjectProfile; cache?: boolean } = {}): Promise<{ ok: boolean; output: string } | null> {
  if (!hasPrueferTests(cwd)) return null
  const env = o.env ?? defaultRunEnv()
  const { detectProjectProfile } = await import('./project-profile')
  const profile = o.profile ?? detectProjectProfile(cwd, { find: env.find, win: env.win })
  const results = await runPrueferTests(cwd, profile, { env, exec: o.exec, timeoutSec: o.timeoutSec ?? PRUEFER_TIMEOUT_SEC, signal: o.signal, projectChecks: false, cache: o.cache !== false })
  if (!results.length) return null
  const bad = results.filter((r) => r.status === 'rot' || r.status === 'zeitlimit')
  const tampered = results.some((r) => r.status === 'manipuliert')
  const lines = results.map((r) => {
    const mark = r.status === 'gruen' ? 'grün' : r.status === 'nicht_ausgefuehrt' ? 'nicht ausgeführt' : r.status === 'manipuliert' ? 'manipuliert (Hinweis, kein Rot)' : r.status
    const w = r.warnings?.length ? ` (${r.warnings.length} Warnung${r.warnings.length === 1 ? '' : 'en'}, kein Fehler: ${r.warnings[0]})` : ''
    const c = r.cached ? ' (unverändert seit dem letzten Lauf, Ergebnis aus dem Zwischenspeicher)' : ''
    return `- ${r.file}: ${mark}${r.reason && r.status !== 'gruen' ? ` – ${r.reason}` : ''}${w}${c}`
  })
  const details = bad
    .map((r) => {
      const step = r.steps.find((s) => s.code !== 0 || s.timedOut) ?? r.steps[r.steps.length - 1]
      return step ? `--- ${r.file}: ${step.label} ---\n${step.output.slice(-1500)}` : ''
    })
    .filter(Boolean)
  const counted = results.filter((r) => r.status !== 'manipuliert').length
  const head = bad.length ? `PRÜFER-TESTS ROT (${bad.length} von ${counted})` : `PRÜFER-TESTS GRÜN (${counted})`
  return {
    ok: !bad.length,
    output: [`${head} – unabhängige Tests in ${PRUEFER_DIR}/ (Regressionsschutz, gesperrt: Code anpassen, nicht die Tests)`, ...lines, ...details, ...(tampered ? [PRUEFER_TAMPER_NOTE] : [])].join('\n')
  }
}
