// Welle 19 Punkt 0: Projekt-Profil fuer den unabhaengigen Pruefer.
// Erkennt Sprache(n), Build-System, Test-Framework und Projektart aus Build-Dateien, Endungen und Einstiegspunkten.
// Rein lesend (keine Prozesse). Werkzeug-Suche ueber PATH (Windows mit PATHEXT), damit fehlende Werkzeuge mit
// Installationsbefehl je Plattform gemeldet werden statt still uebersprungen.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { delimiter, extname, join } from 'node:path'
import type { MissingTool, ProjectKind, ProjectLang, ProjectProfile } from '../types'
import { isWindows } from '../platform'
import { detectCxxFlags } from '../tools/cxx-flags'

const EXT_LANG: Record<string, ProjectLang> = {
  '.c': 'c', '.h': 'c',
  '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp', '.ino': 'cpp',
  '.py': 'python',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'typescript',
  '.go': 'go', '.rs': 'rust', '.java': 'java', '.cs': 'csharp',
  '.sh': 'bash', '.bash': 'bash'
}
const CONFIG_EXTS = ['.yml', '.yaml', '.toml', '.ini', '.conf', '.cfg', '.json', '.env', '.properties']
const CONFIG_NAMES = /^(dockerfile|docker-compose\.ya?ml|nginx\.conf|\.?env|caddyfile|compose\.ya?ml)$/i
const SOURCE_EXTS = Object.keys(EXT_LANG)

const WALK_SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', '.forge', 'target', 'obj', 'vendor', 'coverage'])

/** Dateien mit diesen Endungen (relativ, '/'-getrennt, sortiert), bis `depth` Ebenen tief (Maven: src/main/java/...),
 *  ohne Abhaengigkeits-/Build-Ordner und versteckte Ordner (.forge, .git). */
export function walkFiles(cwd: string, exts: readonly string[], max = 400, depth = 7): string[] {
  const out: string[] = []
  const walk = (rel: string, lvl: number): void => {
    let ents: import('node:fs').Dirent[]
    try {
      ents = readdirSync(join(cwd, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      return
    }
    for (const e of ents) {
      if (out.length >= max) return
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (lvl < depth && !WALK_SKIP.has(e.name) && !e.name.startsWith('.')) walk(r, lvl + 1)
      } else if (exts.includes(extname(e.name).toLowerCase())) out.push(r)
    }
  }
  walk('', 0)
  return out
}

/** Datei lesen (hoechstens 200 KB), Fehler -> ''. */
function readSafe(p: string, max = 200_000): string {
  try {
    if (statSync(p).size > max) return readFileSync(p, 'utf8').slice(0, max)
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

/** Testdateien des Projekts selbst (nicht Grundlage fuer Projektart/Einstiegspunkte). */
export function isTestFile(rel: string): boolean {
  return /(^|\/)(tests?|__tests__|spec)\//i.test(rel) || /(^|\/)test_[^/]*\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.(java|cs)$/i.test(rel)
}

// ---- Werkzeuge ----

/** Installationsbefehle je Werkzeug (Ubuntu/Debian: apt, Windows: winget). */
export const TOOL_INSTALL: Record<string, { apt: string; winget: string }> = {
  gcc: { apt: 'sudo apt install build-essential', winget: 'winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT' },
  'g++': { apt: 'sudo apt install build-essential', winget: 'winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT' },
  cmake: { apt: 'sudo apt install cmake', winget: 'winget install -e --id Kitware.CMake' },
  make: { apt: 'sudo apt install make', winget: 'winget install -e --id ezwinports.make' },
  python3: { apt: 'sudo apt install python3', winget: 'winget install -e --id Python.Python.3.12' },
  python: { apt: 'sudo apt install python3', winget: 'winget install -e --id Python.Python.3.12' },
  mypy: { apt: 'sudo apt install mypy', winget: 'python -m pip install mypy' },
  pytest: { apt: 'sudo apt install python3-pytest', winget: 'python -m pip install pytest' },
  node: { apt: 'sudo apt install nodejs', winget: 'winget install -e --id OpenJS.NodeJS.LTS' },
  tsc: { apt: 'sudo npm install -g typescript', winget: 'npm install -g typescript' },
  go: { apt: 'sudo apt install golang-go', winget: 'winget install -e --id GoLang.Go' },
  cargo: { apt: 'sudo apt install cargo', winget: 'winget install -e --id Rustlang.Rustup' },
  'cargo-clippy': { apt: 'rustup component add clippy', winget: 'rustup component add clippy' },
  javac: { apt: 'sudo apt install default-jdk', winget: 'winget install -e --id EclipseAdoptium.Temurin.21.JDK' },
  java: { apt: 'sudo apt install default-jdk', winget: 'winget install -e --id EclipseAdoptium.Temurin.21.JDK' },
  dotnet: { apt: 'sudo apt install dotnet-sdk-8.0', winget: 'winget install -e --id Microsoft.DotNet.SDK.8' },
  bash: { apt: 'sudo apt install bash', winget: 'winget install -e --id Git.Git' },
  shellcheck: { apt: 'sudo apt install shellcheck', winget: 'winget install -e --id koalaman.shellcheck' },
  esbuild: { apt: 'npm install --save-dev esbuild', winget: 'npm install --save-dev esbuild' }
}

export function missingTool(tool: string, purpose: string): MissingTool {
  const i = TOOL_INSTALL[tool] ?? { apt: `sudo apt install ${tool}`, winget: `winget search ${tool}` }
  return { tool, purpose, apt: i.apt, winget: i.winget }
}

/** Satz fuer den Bericht: "konnte nicht ausgefuehrt werden, weil X fehlt" + Installationsbefehl der Plattform. */
export function missingToolText(m: MissingTool, win = isWindows()): string {
  return `konnte nicht ausgeführt werden, weil „${m.tool}“ fehlt (${m.purpose}). Installieren: ${win ? m.winget : m.apt}`
}

export type ToolFinder = (name: string) => string | null

// ---- Welle 22: Spezifikationsdateien, C++-Standard und header-only C++ ----

/** Namen von Spezifikations-/Aufgabendateien in der Projektwurzel (AUFGABE.md, SPEC.md, README*, TASK*.md, ...). */
export const SPEC_NAME = /^(aufgabe|aufgaben|angabe|spec|specs|specification|spezifikation|task|tasks|requirements|anforderungen?|readme|usage|pflichtenheft)([._ -][\w -]*)?(\.(md|markdown|txt|rst|adoc))?$/i
const SPEC_EXT = /\.(md|markdown|txt|rst|adoc)$/i

/** Spezifikationsdateien des Projekts (relativ, '/'-getrennt): Wurzel-Dateien nach Name, docs/*.md und alle in der Aufgabe
 *  genannten Textdateien (nur innerhalb des Projekts, keine Quelltexte). Reihenfolge: in der Aufgabe genannt, Wurzel, docs/. */
export function specFiles(cwd: string, task = ''): string[] {
  const out: string[] = []
  const push = (rel: string): void => {
    const r = rel.replace(/\\/g, '/').replace(/^\.\//, '')
    if (!r || r.split('/').some((p) => p === '..' || p.startsWith('.')) || /^([a-z]:|\/)/i.test(r)) return
    if (out.some((x) => x.toLowerCase() === r.toLowerCase())) return
    try {
      if (statSync(join(cwd, ...r.split('/'))).isFile()) out.push(r)
    } catch {
      /* gibt es nicht */
    }
  }
  for (const m of task.matchAll(/[\w./\\-]+\.(?:md|markdown|txt|rst|adoc)\b/gi)) push(m[0])
  for (const m of task.matchAll(/\b(AUFGABE|ANGABE|SPEC|TASK|README)\b/g)) for (const ext of ['.md', '.txt', '']) push(m[1]! + ext)
  try {
    for (const n of readdirSync(cwd).sort((a, b) => a.localeCompare(b))) if (SPEC_NAME.test(n) && (SPEC_EXT.test(n) || !extname(n))) push(n)
  } catch {
    /* kein Ordner */
  }
  for (const d of ['docs', 'doc', 'spec']) for (const f of walkFiles(join(cwd, d), ['.md', '.txt', '.rst'], 20, 1)) push(`${d}/${f}`)
  return out
}

const STD_ALIAS: Record<string, string> = { '0x': '11', '1y': '14', '1z': '17', '2a': '20', '2b': '23', '2c': '26', '03': '03', '98': '98' }

/** C++-Standard aus einem Text ("C++17", "c++ 20", "-std=c++2a", "/std:c++latest") -> "-std=c++NN"; sonst null. Erste Nennung zaehlt. */
export function cxxStdFromText(text: string): string | null {
  const m = text.match(/-std=(?:c|gnu)\+\+(\w{2})\b|\/std:c\+\+(\w+)|\bC\+\+\s?-?(98|03|0x|11|14|1y|17|1z|20|2a|23|2b|26|2c)(?![\w.])/i)
  if (!m) return null
  const v = (m[1] ?? m[2] ?? m[3] ?? '').toLowerCase()
  if (v === 'latest') return '-std=c++2b'
  const n = STD_ALIAS[v] ?? v
  return /^(98|03|11|14|17|20|23|26)$/.test(n) ? `-std=c++${n}` : null
}

/** Merkmale, an denen ein .h-Header als C++ erkannt wird (namespace, std::, template, class, constexpr, nullptr, C++-Header). */
export const CPP_HEADER_SIGNAL = /\bnamespace\s+[A-Za-z_]\w*\s*\{|\bstd::|\btemplate\s*<|^\s*class\s+[A-Za-z_]\w*\s*[{:]|\bconstexpr\b|\bnullptr\b|\busing\s+namespace\b|#\s*include\s*<(vector|string|string_view|cstdint|cstddef|cstdio|cstdlib|cstring|cassert|cmath|climits|array|map|unordered_map|set|unordered_set|optional|memory|algorithm|iostream|sstream|fstream|span|utility|tuple|functional|limits|type_traits|bit|variant|stdexcept|numeric|iomanip|deque|list|queue|stack|chrono|bitset)>/m

/** Welches Merkmal macht diesen Header-Text zu C++? (fuer die Begruendung im Profil) */
export function cppSignalOf(text: string): string | null {
  const m = text.match(CPP_HEADER_SIGNAL)
  return m ? m[0].trim().replace(/\s*\{$/, '').slice(0, 40) : null
}

/** Werkzeug im PATH suchen (ohne Prozess). Windows: Endungen aus PATHEXT. Rueckgabe: voller Pfad oder null. */
export function findTool(name: string, env: Record<string, string | undefined> = process.env, win = isWindows()): string | null {
  const path = env.PATH ?? env.Path ?? ''
  const exts = win ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : ['']
  for (const dir of path.split(win ? ';' : delimiter)) {
    if (!dir) continue
    for (const e of exts) {
      const p = join(dir.replace(/^"|"$/g, ''), name + e)
      try {
        if (existsSync(p) && statSync(p).isFile()) return p
      } catch {
        /* weiter */
      }
    }
  }
  return null
}

/** Python-Befehl der Plattform (Windows "python", sonst "python3"). */
export function pythonCmd(win = isWindows()): string {
  return win ? 'python' : 'python3'
}

// ---- Erkennung ----

function pkgJson(cwd: string): Record<string, unknown> | null {
  const t = readSafe(join(cwd, 'package.json'))
  if (!t) return null
  try {
    return JSON.parse(t) as Record<string, unknown>
  } catch {
    return null
  }
}

function deps(pkg: Record<string, unknown> | null): Set<string> {
  const s = new Set<string>()
  for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const d = pkg?.[k]
    if (d && typeof d === 'object') for (const n of Object.keys(d as object)) s.add(n)
  }
  return s
}

const uniq = <T>(a: T[]): T[] => [...new Set(a)]

export interface ProfileOptions {
  find?: ToolFinder
  win?: boolean
  /** Welle 22: Original-Aufgabe (Sprache/Standard daraus, z. B. "C++17"; darin genannte Spezifikationsdateien). */
  task?: string
}

/** Projekt-Profil eines Ordners. */
export function detectProjectProfile(cwd: string, o: ProfileOptions = {}): ProjectProfile {
  const win = o.win ?? isWindows()
  const find = o.find ?? ((n: string) => findTool(n, process.env, win))
  const has = (f: string): boolean => existsSync(join(cwd, f))
  const all = walkFiles(cwd, [...SOURCE_EXTS, ...CONFIG_EXTS, '.bats'])
  const src = all.filter((f) => SOURCE_EXTS.some((e) => f.toLowerCase().endsWith(e)))
  const prod = src.filter((f) => !isTestFile(f))
  const text = (f: string): string => readSafe(join(cwd, f), 60_000)

  // Sprachen: Anzahl Dateien je Sprache (Build-Dateien zaehlen mit)
  const count = new Map<ProjectLang, number>()
  const add = (l: ProjectLang, n = 1): void => void count.set(l, (count.get(l) ?? 0) + n)
  for (const f of src) {
    const ext = f.slice(f.lastIndexOf('.')).toLowerCase()
    add(EXT_LANG[ext]!)
  }
  const pkg = pkgJson(cwd)
  const d = deps(pkg)
  if (has('tsconfig.json') || d.has('typescript')) add('typescript', 3)
  if (has('Cargo.toml')) add('rust', 3)
  if (has('go.mod')) add('go', 3)
  if (has('pom.xml') || has('build.gradle') || has('build.gradle.kts')) add('java', 3)
  if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) add('python', 3)
  const csproj = walkFiles(cwd, ['.csproj'], 5, 3)
  if (csproj.length) add('csharp', 3)
  // .h allein (ohne .c) bei C++-Projekten nicht als C zaehlen. Welle 22: header-only C++ (nur .h) erkennen - am Inhalt
  // (namespace, std::, template, class, constexpr, nullptr, <vector> ...) oder an der Angabe in Aufgabe/AUFGABE.md/README ("C++17").
  const task = o.task ?? ''
  const specs = specFiles(cwd, task)
  const specTexts = specs.map((f) => ({ f, t: readSafe(join(cwd, f), 60_000) }))
  const specCpp = /\bC\+\+/.test(task) ? 'Aufgabe' : specTexts.find((s) => /\bC\+\+/.test(s.t))?.f ?? null
  let langNote: string | undefined
  if (count.get('c') && !src.some((f) => f.toLowerCase().endsWith('.c'))) {
    const hdr = prod.filter((f) => /\.h$/i.test(f)).map((f) => ({ f, s: cppSignalOf(text(f)) })).find((x) => x.s)
    if (count.get('cpp') || hdr || specCpp) {
      add('cpp', count.get('c')!)
      count.delete('c')
      if (!count.get('cpp') || hdr || specCpp) langNote = hdr ? `C++ (header-only, erkannt an „${hdr.s}“ in ${hdr.f})` : `C++ laut ${specCpp}`
    }
  }
  const cfgFiles = all.filter((f) => !f.endsWith('.bats') && CONFIG_EXTS.some((e) => f.toLowerCase().endsWith(e)) && !/^(package(-lock)?|tsconfig|composer)\.json$/i.test(f))
  const rootCfg = (() => {
    try {
      return readdirSync(cwd).filter((n) => CONFIG_NAMES.test(n))
    } catch {
      return []
    }
  })()
  let languages = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l)
  // JS + TS: TS gewinnt, JS bleibt als Nebensprache
  if (languages.includes('typescript') && languages.includes('javascript') && (count.get('typescript') ?? 0) >= 3) {
    languages = ['typescript', ...languages.filter((l) => l !== 'typescript')]
  }
  if (!languages.length && (cfgFiles.length || rootCfg.length)) languages = ['config']

  // Build-Systeme
  const buildSystems: string[] = []
  if (has('CMakeLists.txt')) buildSystems.push('cmake')
  if (has('Makefile') || has('makefile')) buildSystems.push('make')
  if (pkg) buildSystems.push('npm')
  if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) buildSystems.push('pip')
  if (has('Cargo.toml')) buildSystems.push('cargo')
  if (has('go.mod')) buildSystems.push('go')
  if (has('pom.xml')) buildSystems.push('maven')
  if (has('build.gradle') || has('build.gradle.kts')) buildSystems.push('gradle')
  if (csproj.length || walkFiles(cwd, ['.sln'], 2, 2).length) buildSystems.push('dotnet')

  // Test-Frameworks
  const tf: string[] = []
  for (const n of ['vitest', 'jest', 'mocha', 'ava']) if (d.has(n)) tf.push(n)
  const scripts = (pkg?.scripts ?? {}) as Record<string, string>
  if (/node\s+--test/.test(scripts.test ?? '')) tf.push('node:test')
  const pyproject = readSafe(join(cwd, 'pyproject.toml'))
  const reqs = readSafe(join(cwd, 'requirements.txt')) + readSafe(join(cwd, 'requirements-dev.txt'))
  if (has('pytest.ini') || /pytest/i.test(pyproject) || /^pytest\b/im.test(reqs) || has('conftest.py')) tf.push('pytest')
  else if (src.some((f) => f.endsWith('.py') && isTestFile(f) && /import unittest|from unittest/.test(text(f)))) tf.push('unittest')
  if (has('Cargo.toml')) tf.push('cargo-test')
  if (has('go.mod') || src.some((f) => f.endsWith('_test.go'))) tf.push('go-test')
  const pom = readSafe(join(cwd, 'pom.xml')) + readSafe(join(cwd, 'build.gradle')) + readSafe(join(cwd, 'build.gradle.kts'))
  if (/junit/i.test(pom)) tf.push('junit')
  const csText = csproj.map((f) => text(f)).join('\n')
  if (/xunit/i.test(csText)) tf.push('xunit')
  if (/nunit/i.test(csText)) tf.push('nunit')
  if (/MSTest/i.test(csText)) tf.push('mstest')
  const cmake = readSafe(join(cwd, 'CMakeLists.txt'))
  if (/enable_testing\s*\(|add_test\s*\(/i.test(cmake)) tf.push('ctest')
  if (all.some((f) => f.endsWith('.bats'))) tf.push('bats')

  // Einstiegspunkte + Projektart
  const entry: string[] = []
  const bin = pkg?.bin
  if (typeof bin === 'string') entry.push(bin.replace(/^\.\//, ''))
  else if (bin && typeof bin === 'object') for (const v of Object.values(bin as Record<string, string>)) entry.push(String(v).replace(/^\.\//, ''))
  const prodText = new Map<string, string>()
  const t = (f: string): string => {
    if (!prodText.has(f)) prodText.set(f, text(f))
    return prodText.get(f)!
  }
  for (const f of prod) {
    const s = t(f)
    if (f.endsWith('.py') && /if\s+__name__\s*==\s*['"]__main__['"]/.test(s)) entry.push(f)
    else if (/\.(c|cc|cpp|cxx|ino)$/i.test(f) && /\bint\s+main\s*\(|void\s+setup\s*\(\s*\)/.test(s)) entry.push(f)
    else if (f.endsWith('.go') && /^package\s+main\b/m.test(s) && /func\s+main\s*\(/.test(s)) entry.push(f)
    else if (/(^|\/)src\/main\.rs$|(^|\/)src\/bin\/[^/]+\.rs$/.test(f)) entry.push(f)
    else if (f.endsWith('.java') && /public\s+static\s+void\s+main\s*\(/.test(s)) entry.push(f)
    else if (f.endsWith('.cs') && /static\s+(async\s+)?(void|int|Task)\s+Main\s*\(/.test(s)) entry.push(f)
    else if (/\.(sh|bash)$/.test(f)) entry.push(f)
  }
  const pyScripts = /\[project\.scripts\]|\[tool\.poetry\.scripts\]|entry_points/.test(pyproject + readSafe(join(cwd, 'setup.py')))
  const joined = (re: RegExp, filter: (f: string) => boolean = () => true): boolean => prod.filter(filter).some((f) => re.test(t(f)))
  const isPy = (f: string): boolean => f.endsWith('.py')
  const isJs = (f: string): boolean => /\.[cm]?[jt]sx?$/.test(f)

  const web =
    ['express', 'fastify', 'koa', '@hapi/hapi', 'next', 'hono', '@nestjs/core'].some((n) => d.has(n)) ||
    /\b(flask|fastapi|django|aiohttp|starlette|bottle|tornado)\b/i.test(reqs + pyproject) ||
    joined(/^\s*(from|import)\s+(flask|fastapi|django|aiohttp|bottle|tornado|http\.server)\b/m, isPy) ||
    joined(/\b(http|https)\.createServer\s*\(|\.listen\s*\(\s*(process\.env\.PORT|\d{2,5})/, isJs) ||
    joined(/http\.ListenAndServe|gin\.Default\(|echo\.New\(|fiber\.New\(/, (f) => f.endsWith('.go')) ||
    /\b(actix-web|axum|rocket|warp|hyper)\b/.test(readSafe(join(cwd, 'Cargo.toml'))) ||
    /spring-boot|javalin|micronaut/.test(pom) ||
    /Microsoft\.NET\.Sdk\.Web/.test(csText)
  const gui =
    ['electron', 'react-native', 'phaser', 'three', 'pixi.js', 'johnny-five', 'serialport'].some((n) => d.has(n)) ||
    joined(/^\s*(from|import)\s+(pygame|tkinter|PyQt[56]|PySide[26]|kivy|arcade|pyglet|RPi\.GPIO|gpiozero|serial|wx)\b/m, isPy) ||
    /find_package\s*\(\s*(SDL2|Qt[56]?|raylib|SFML|glfw3|OpenGL)/i.test(cmake) ||
    joined(/#include\s*[<"](SDL2?\/|SDL\.h|raylib\.h|SFML\/|QApplication|QtWidgets|GLFW\/|Arduino\.h|windows\.h)/, (f) => /\.(c|cc|cpp|cxx|h|hpp|ino)$/i.test(f)) ||
    src.some((f) => f.endsWith('.ino')) ||
    /\b(bevy|ggez|macroquad|winit|eframe|egui|iced|tauri)\b/.test(readSafe(join(cwd, 'Cargo.toml'))) ||
    /\b(fyne|ebiten|gioui)\b/.test(readSafe(join(cwd, 'go.mod'))) ||
    /UseWindowsForms|UseWPF|Avalonia|MonoGame/i.test(csText) ||
    /javafx|libgdx|swing/i.test(pom) ||
    has('project.godot') || has('ProjectSettings/ProjectVersion.txt')
  const cliSignals =
    entry.length > 0 ||
    pyScripts ||
    joined(/\bargparse\b|\bclick\b|\btyper\b|sys\.argv/, isPy) ||
    joined(/process\.argv|commander|yargs/, isJs)

  let kind: ProjectKind
  const onlyShell = languages.length > 0 && languages.every((l) => l === 'bash')
  if (!prod.length && !src.length) kind = 'config'
  else if (gui) kind = 'gui'
  else if (web) kind = 'web-server'
  else if (onlyShell) kind = 'skript'
  else if (has('src/lib.rs') && !has('src/main.rs')) kind = 'bibliothek'
  else if (cliSignals && (entry.length || pyScripts)) kind = 'cli'
  else if (prod.length <= 2 && languages[0] === 'python' && !has('pyproject.toml') && !has('setup.py')) kind = joined(/\bargparse\b|sys\.argv/, isPy) ? 'cli' : 'skript'
  else kind = 'bibliothek'

  const primary = languages.find((l) => l !== 'config') ?? (languages[0] ?? null)
  // Welle 22: C++-Standard aus der Aufgabe, dann aus den Spezifikationsdateien; sonst compile_commands.json/CMake/C++17 (F1)
  let cxxStd: string | undefined
  if (languages.includes('cpp')) {
    const fromTask = cxxStdFromText(task)
    const fromSpec = fromTask ? null : specTexts.map((s) => ({ f: s.f, std: cxxStdFromText(s.t) })).find((x) => x.std)
    const std = fromTask ?? fromSpec?.std ?? null
    if (std) {
      cxxStd = std
      const src2 = fromTask ? 'der Aufgabe' : fromSpec!.f
      langNote = `${langNote ? langNote + '; ' : ''}Standard ${std.replace('-std=c++', 'C++')} laut ${src2}`
    }
  }
  const profile: ProjectProfile = {
    languages,
    primary,
    buildSystems,
    testFrameworks: uniq(tf),
    kind,
    entryPoints: uniq(entry).slice(0, 12),
    testStyle: testStyleFor(primary, kind, tf, find, win),
    missingTools: [],
    ...(cxxStd ? { cxxStd } : {}),
    ...(langNote ? { langNote } : {})
  }
  if (primary === 'cpp' && profile.testStyle) {
    const std = cxxStd ?? detectCxxFlags(cwd, null, false, win).std
    profile.testStyle = { ...profile.testStyle, hint: `${profile.testStyle.hint} Das Projekt ist C++ (${std.replace('-std=c++', 'C++')}): Testdatei IMMER mit Endung .cpp und C++-Headern (<cassert>, <cstdint>, std::); gebaut wird mit g++/clang++ ${std}, nie als C.` }
  }
  profile.missingTools = requiredTools(profile, find, win)
  return profile
}

/** Testsprache und Werkzeug des Blind-Testers je Hauptsprache. Ohne Framework: Standardwerkzeug der Sprache. */
export function testStyleFor(primary: ProjectLang | null, kind: ProjectKind, tf: string[], find: ToolFinder, win: boolean): ProjectProfile['testStyle'] {
  switch (primary) {
    case 'c':
      return { ext: '.c', framework: 'assert.h (eigenständiges Testprogramm)', hint: 'Projektcode per #include "<pfad relativ zum Projekt>" einbinden (Kompilierung im Projektordner mit -I.). Hat die Projektdatei eine main(): vor dem #include `#define main projekt_main`, danach `#undef main`.' }
    case 'cpp':
      return { ext: '.cpp', framework: 'cassert (eigenständiges Testprogramm)', hint: 'Projektcode per #include "<pfad relativ zum Projekt>" einbinden (Kompilierung im Projektordner mit -I.). Hat die Projektdatei eine main(): vor dem #include `#define main projekt_main`, danach `#undef main`.' }
    case 'python':
      return tf.includes('pytest') && find('pytest')
        ? { ext: '.py', framework: 'pytest', hint: 'Dateiname test_<thema>.py. Projektmodule direkt importieren (PYTHONPATH = Projektordner und src/).' }
        : { ext: '.py', framework: 'unittest', hint: 'Dateiname test_<thema>.py, am Ende `if __name__ == "__main__": unittest.main()`. Projektmodule direkt importieren (PYTHONPATH = Projektordner und src/).' }
    case 'javascript':
      return { ext: '.pruefer.mjs', framework: 'node:test + node:assert/strict', hint: 'Dateiname <thema>.pruefer.mjs (kein .test.-Name, damit vitest/jest des Projekts sie nicht einsammeln). Importe relativ zur Testdatei in .forge/pruefer/, also "../../<pfad>" mit Endung.' }
    case 'typescript':
      return { ext: '.pruefer.ts', framework: 'node:test + node:assert/strict (Node mit --experimental-strip-types)', hint: 'Dateiname <thema>.pruefer.ts (kein .test.-Name, damit vitest/jest des Projekts sie nicht einsammeln). Importe relativ zur Testdatei in .forge/pruefer/, also "../../<pfad>.ts" mit Endung .ts. Nur Typ-Annotationen, keine enums/namespaces.' }
    case 'go':
      return { ext: '_test.go', framework: 'go test (testing)', hint: 'Erste Zeile `// forge-ziel: <ordner relativ zum Projekt>` (Paketordner, "." = Wurzel), dann `package <paketname>` dieses Ordners. Die Datei wird zum Testen dorthin kopiert.' }
    case 'rust':
      return { ext: '.rs', framework: 'cargo test (Integrationstest)', hint: 'Wird als tests/<name>.rs ausgeführt: öffentliche API über `use <crate_name>::...` ansprechen; bei reinem Binärprojekt das Programm über std::process::Command (env!("CARGO_BIN_EXE_<name>")) starten.' }
    case 'java':
      return { ext: '.java', framework: 'eigenständige Klasse mit main() und assert/Exceptions (Ausführung mit java -ea)', hint: 'Klassenname = Dateiname, ohne package-Zeile. Projektklassen per import ansprechen. Bei Fehler mit Exit-Code ≠ 0 enden (throw oder System.exit(1)).' }
    case 'csharp':
      return { ext: '.cs', framework: 'Konsolenprogramm mit Top-Level-Anweisungen (eigenes Prüfprojekt mit Verweis auf das Projekt)', hint: 'Bei Fehler mit Exit-Code ≠ 0 enden (throw oder Environment.Exit(1)).' }
    case 'bash':
      return { ext: '.sh', framework: 'bash mit set -euo pipefail', hint: `Temporären Ordner aus $FORGE_PRUEFER_TMP verwenden, Skripte des Projekts über "$FORGE_PROJEKT/<pfad>" aufrufen.${win ? ' Unter Windows läuft das über Git Bash.' : ''}` }
    case 'config':
      return { ext: kind === 'config' && find(pythonCmd(win)) ? '.py' : '.sh', framework: kind === 'config' && find(pythonCmd(win)) ? 'unittest (Syntax und Pflichtwerte der Konfiguration)' : 'bash mit set -euo pipefail', hint: 'Konfigurationsdateien parsen (json/tomllib/configparser bzw. yaml nur wenn installiert), Pflichtschlüssel und Wertebereiche prüfen, Trockenlauf wenn ein Programm einen Prüfmodus hat.' }
    default:
      return null
  }
}

/** Werkzeuge, die Tests und strengste Pruefungen dieses Profils brauchen, und die davon fehlen. */
export function requiredTools(p: ProjectProfile, find: ToolFinder, win: boolean): MissingTool[] {
  const out: MissingTool[] = []
  const need = (tool: string, purpose: string, alt: string[] = []): void => {
    if (find(tool) || alt.some((a) => find(a))) return
    out.push(missingTool(tool, purpose))
  }
  const py = pythonCmd(win)
  for (const l of p.languages) {
    if (l === 'c') need('gcc', 'C-Tests kompilieren', ['clang'])
    if (l === 'cpp') need('g++', 'C++-Tests kompilieren', ['clang++'])
    if (l === 'python') {
      need(py, 'Python-Tests ausführen', win ? ['py'] : [])
      need('mypy', 'strenge Typprüfung von Python')
    }
    if (l === 'javascript' || l === 'typescript') need('node', 'JavaScript-/TypeScript-Tests ausführen')
    if (l === 'typescript') need('tsc', 'TypeScript-Typprüfung')
    if (l === 'go') need('go', 'Go-Tests ausführen')
    if (l === 'rust') {
      need('cargo', 'Rust-Tests ausführen')
      if (find('cargo')) need('cargo-clippy', 'strenge Rust-Prüfung (clippy)')
    }
    if (l === 'java') need('javac', 'Java-Tests kompilieren')
    if (l === 'csharp') need('dotnet', 'C#-Build und Tests')
    if (l === 'bash') need('bash', 'Shell-Skripte prüfen')
    if (l === 'config' && p.testStyle?.ext === '.py') need(py, 'Konfiguration prüfen')
  }
  if (p.buildSystems.includes('cmake')) need('cmake', 'CMake-Projekt bauen')
  if (p.testFrameworks.includes('pytest') && p.languages.includes('python')) need('pytest', 'pytest-Tests ausführen')
  // gleiche Werkzeuge nur einmal
  return out.filter((m, i) => out.findIndex((x) => x.tool === m.tool) === i)
}

/** Kurzbeschreibung fuer Prompt und Bericht (deutsch). */
export function profileSummary(p: ProjectProfile): string {
  const kindLabel: Record<ProjectKind, string> = {
    bibliothek: 'Bibliothek/Modul',
    cli: 'Kommandozeilenprogramm (CLI)',
    'web-server': 'Web-Server/API',
    skript: 'Skript',
    config: 'Konfiguration',
    gui: 'GUI/Spiel/Hardware'
  }
  return [
    `Sprachen: ${p.languages.join(', ') || 'keine erkannt'}`,
    p.langNote ? `Sprache/Standard: ${p.langNote}` : '',
    `Build: ${p.buildSystems.join(', ') || 'keins'}`,
    `Test-Framework im Projekt: ${p.testFrameworks.join(', ') || 'keins'}`,
    `Projektart: ${kindLabel[p.kind]}`,
    p.entryPoints.length ? `Einstiegspunkte: ${p.entryPoints.join(', ')}` : ''
  ].filter(Boolean).join('\n')
}
