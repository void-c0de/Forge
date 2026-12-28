import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, extname } from 'node:path'
import { ForgeProjectConfigSchema, ForgeHooksSchema, FORGE_JSON_VERIFY_FORMAT, type ForgeProjectConfig, type VerifyCandidate } from '../types'
import { isWindows } from '../platform'

export type VerifySource = 'forge.json' | 'package.json' | 'pytest' | 'cargo' | 'cmake' | 'make' | 'node' | 'python' | 'gemerkt' | 'none'

/** Platzhalter-Testskript von "npm init" (zaehlt nicht als Pruefbefehl). */
const PLACEHOLDER_TEST = /no test specified|^\s*exit 1\s*$/i
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', '.forge', 'target'])
const SCAN_MAX = 40

/** Dateien mit diesen Endungen (relativ, '/'-getrennt, sortiert), hoechstens 2 Ebenen tief, ohne node_modules/venv/dist. */
export function listSourceFiles(cwd: string, exts: readonly string[], max = SCAN_MAX): string[] {
  const out: string[] = []
  const walk = (rel: string, depth: number): void => {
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
        if (depth < 2 && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(r, depth + 1)
      } else if (exts.includes(extname(e.name).toLowerCase())) out.push(r)
    }
  }
  walk('', 0)
  return out
}

function quote(p: string, win: boolean): string {
  return win ? `"${p}"` : `'${p.replace(/'/g, `'\\''`)}'`
}

/** Syntaxcheck-Befehle fuer reine JS-Projekte (node --check je Datei). */
export function nodeCheckCommand(files: string[], win = isWindows()): string {
  return files.map((f) => `node --check ${quote(f, win)}`).join(' && ')
}

/** Syntaxcheck fuer Python ohne Tests (py_compile; Windows "python", sonst "python3"). */
export function pyCompileCommand(files: string[], win = isWindows()): string {
  return `${win ? 'python' : 'python3'} -m py_compile ${files.map((f) => quote(f, win)).join(' ')}`
}

export function readForgeConfig(cwd: string): ForgeProjectConfig | null {
  const p = join(cwd, 'forge.json')
  if (!existsSync(p)) return null
  try {
    return ForgeProjectConfigSchema.parse(JSON.parse(readFileSync(p, 'utf8')))
  } catch {
    return null
  }
}

/**
 * Welle 27 Punkt 5: feste Form des Pruefbefehls fuer den Systemprompt. Bei node/python haengt der echte Befehl an der Dateiliste
 * (`node --check a.js && …`) - im Praefix stuende sonst nach jeder neuen Datei ein anderer Systemprompt (alles neu einlesen).
 * Die Liste bildet Forge erst beim Ausfuehren. null = der Befehl selbst ist stabil.
 */
export function verifyPromptForm(source: VerifySource, win = isWindows()): string | null {
  if (source === 'node') return 'node --check auf alle JS-Dateien des Projekts (die Dateiliste bildet Forge beim Ausführen)'
  if (source === 'python') return `${win ? 'python' : 'python3'} -m py_compile auf alle .py-Dateien des Projekts (die Dateiliste bildet Forge beim Ausführen)`
  return null
}

/** Pruefbefehl fuer CMake-Projekte (konfiguriert bei Bedarf, dann Build). */
export const CMAKE_VERIFY = 'cmake -S . -B build && cmake --build build'

export function detectVerifyCommand(cwd: string): { command: string | null; source: VerifySource } {
  const cfg = readForgeConfig(cwd)
  if (cfg?.verify) return { command: cfg.verify, source: 'forge.json' }
  const pkg = join(cwd, 'package.json')
  if (existsSync(pkg)) {
    try {
      const scripts = (JSON.parse(readFileSync(pkg, 'utf8')).scripts ?? {}) as Record<string, string>
      const parts: string[] = []
      if (scripts.build) parts.push('npm run build')
      else if (scripts.typecheck) parts.push('npm run typecheck')
      else if (scripts.lint) parts.push('npm run lint')
      if (scripts.test && !PLACEHOLDER_TEST.test(scripts.test)) parts.push('npm test')
      if (parts.length) return { command: parts.join(' && '), source: 'package.json' }
    } catch {
      /* weiter */
    }
  }
  if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'pytest.ini')) || existsSync(join(cwd, 'tests')) || listSourceFiles(cwd, ['.py'], 200).some((f) => /(^|\/)test_[^/]*\.py$|_test\.py$/.test(f))) {
    // Linux: "python" fehlt auf vielen Distributionen (Ubuntu ohne python-is-python3), python3 gibt es immer.
    // Liegt im Projekt ein venv (.venv/venv), wird dessen Python genommen - dort ist pytest installiert.
    return { command: pytestCommand(cwd), source: 'pytest' }
  }
  if (existsSync(join(cwd, 'Cargo.toml'))) return { command: 'cargo build && cargo test', source: 'cargo' }
  // Konfigurieren + Bauen: ohne build/ (frischer Checkout) schlug "cmake --build build" mit "could not load cache" fehl.
  // cmake -S . -B build ist bei vorhandenem Cache schnell und behaelt den Generator; der Befehl bleibt stabil (Systemprompt/KV-Cache).
  if (existsSync(join(cwd, 'CMakeLists.txt'))) return { command: CMAKE_VERIFY, source: 'cmake' }
  if (existsSync(join(cwd, 'Makefile'))) return { command: 'make', source: 'make' }
  // Kein Build/Test: mindestens die Syntax pruefen (Windows und Linux). C/C++ und HTML ohne Build-Datei -> kein Befehl,
  // verify ist dann NEUTRAL und prueft die geaenderten Dateien mit dem Syntaxcheck (tools/syntax.ts).
  const py = listSourceFiles(cwd, ['.py'])
  if (py.length) return { command: pyCompileCommand(py), source: 'python' }
  const js = listSourceFiles(cwd, ['.js', '.mjs', '.cjs'])
  if (js.length) return { command: nodeCheckCommand(js), source: 'node' }
  return { command: null, source: 'none' }
}

/** Pytest-Aufruf je Plattform (Windows unveraendert "python -m pytest -q"). */
export function pytestCommand(cwd: string, win = isWindows()): string {
  if (win) return 'python -m pytest -q'
  for (const v of ['.venv', 'venv']) {
    if (existsSync(join(cwd, v, 'bin', 'python'))) return `${v}/bin/python -m pytest -q`
  }
  return 'python3 -m pytest -q'
}

/**
 * Vorschlaege fuer Einstellungen → Verhalten → Prüfbefehl (keiner erkannt), bester zuerst. Nur VORSCHLAG
 * („erkannt, bitte bestätigen“), nie automatisch ausgefuehrt (Projekt-Skripte laufen erst nach Freigabe):
 * 1. Build-Skripte im Projektordner (build.bat/.cmd/.ps1 unter Windows, build.sh sonst), 2. Visual-Studio-Loesung (*.sln, nur
 * Windows), 3. Gradle-Wrapper, 4. Meson (meson.build), 5. TypeScript ohne Build-/Test-Skript (tsconfig.json -> npx tsc --noEmit),
 * 6. C/C++ ohne Build-Datei (g++ -fsyntax-only). Makefile/CMake/Cargo/package.json/pytest erkennt detectVerifyCommand selbst.
 */
export function verifyCandidates(cwd: string, win = isWindows()): VerifyCandidate[] {
  let root: string[] = []
  try {
    root = readdirSync(cwd, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => a.localeCompare(b))
  } catch {
    /* kein Ordner */
  }
  const out: VerifyCandidate[] = []
  const add = (command: string, why: string): void => {
    if (command && !out.some((c) => c.command === command)) out.push({ command, why })
  }
  const has = (name: string): string | undefined => root.find((f) => f.toLowerCase() === name)
  if (win) {
    const bat = has('build.bat') ?? has('build.cmd')
    if (bat) add(bat, `Build-Skript ${bat} im Projektordner`)
    const ps = has('build.ps1')
    if (ps) add(`powershell -NoProfile -ExecutionPolicy Bypass -File ${ps}`, `PowerShell-Build-Skript ${ps} im Projektordner`)
    const sln = root.filter((f) => f.toLowerCase().endsWith('.sln'))
    if (sln.length === 1) add(`msbuild ${quote(sln[0], true)} /m /v:minimal`, `Visual-Studio-Lösung ${sln[0]}`)
    if (has('gradlew.bat')) add('gradlew.bat build', 'Gradle-Wrapper (gradlew.bat)')
  } else {
    const sh = has('build.sh')
    if (sh) add(`sh ${sh}`, `Build-Skript ${sh} im Projektordner`)
    if (has('gradlew')) add('sh gradlew build', 'Gradle-Wrapper (gradlew)')
  }
  if (has('meson.build')) {
    const ready = existsSync(join(cwd, 'build', 'build.ninja'))
    add(`${ready ? '' : 'meson setup build && '}meson compile -C build`, 'Meson-Projekt (meson.build)')
  }
  if (has('tsconfig.json')) add('npx tsc --noEmit', 'TypeScript-Projekt ohne Build-/Test-Skript (nur Typprüfung)')
  const c = listSourceFiles(cwd, ['.c', '.cc', '.cpp', '.cxx'])
  if (c.length) add(`g++ -fsyntax-only ${c.map((f) => quote(f, win)).join(' ')}`, `C/C++ ohne Build-Datei: Syntaxprüfung von ${c.length} Datei${c.length === 1 ? '' : 'en'}`)
  return out
}

/** Bester Vorschlag (erster Kandidat) oder leer. */
export function suggestVerifyCommand(cwd: string, win = isWindows()): string {
  return verifyCandidates(cwd, win)[0]?.command ?? ''
}

/** Sieht ein Befehl nach echtem Build/Test aus? (verify target=… zaehlt ohne Pruefbefehl dann als Nachweis, z. B. "build.bat") */
export function isBuildOrTestCommand(cmd: string): boolean {
  const c = cmd.trim()
  if (!c || /^(?:echo|true|exit|rem|::|cd|dir|ls|type|cat)\b/i.test(c)) return false
  return /\b(?:build|make|cmake|ninja|msbuild|meson|gradlew?|mvn|ant|cargo|go\s+(?:build|test|vet)|dotnet|npm|npx|pnpm|yarn|tsc|pytest|unittest|ctest|test\w*|gcc|clang|cl(?:\.exe)?|javac|rustc|py_compile|vitest|jest)\b|\bg\+\+|\bclang\+\+|node\s+--check|\.(?:bat|cmd|ps1|sh)\b/i.test(c)
}

/**
 * Alle in forge.json erlaubten Schluessel (Text fuer Fehlermeldungen; ein Test gleicht ihn mit ForgeProjectConfigSchema und dem
 * Handbuch docs/llm/forge-json.md ab).
 */
export const FORGE_JSON_SCHEMA_TEXT = [
  FORGE_JSON_VERIFY_FORMAT,
  'Weitere Schlüssel (alle optional): "ignore": ["<ordner>", …], "tiers": {"typecheck": "<befehl>", "tests": "<befehl, {files} = Testdateien>"},',
  '"hooks": {"afterEdit" | "beforeCommand" | "onFinish": ["<befehl>" oder {"command": "<befehl>", "match": "<muster>", "timeoutSec": 60}]}'
].join('\n') // mehrzeilig: trimOutput kuerzt Zeilen ueber 300 Zeichen

/**
 * Prueft den Text einer forge.json so, wie Forge sie liest (ForgeProjectConfigSchema; unbekannte Schluessel und fehlerhafte Hooks
 * = Fehler). requireVerify: ohne "verify" ungueltig (das Modell legt forge.json fuer den Pruefbefehl an). Fehlertext nennt das Format.
 */
export function checkForgeJsonText(text: string, o: { requireVerify?: boolean } = {}): { ok: true; config: ForgeProjectConfig } | { ok: false; error: string } {
  const fail = (why: string): { ok: false; error: string } => ({ ok: false, error: `forge.json ungültig: ${why}.\nExaktes Format: ${FORGE_JSON_SCHEMA_TEXT}` })
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return fail(`kein gültiges JSON (${(e as Error).message})`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('erwartet ein JSON-Objekt { … }')
  const r = ForgeProjectConfigSchema.strict().safeParse(raw)
  if (!r.success) {
    const i = r.error.issues[0] as { path?: (string | number)[]; message?: string; keys?: string[] } | undefined
    const keys = i?.keys?.length ? ` (${i.keys.map((k) => `"${k}"`).join(', ')})` : ''
    return fail(`${i?.path?.length ? `"${i.path.join('.')}"` : 'oberste Ebene'}: ${i?.message ?? 'ungültig'}${keys}`)
  }
  const hooks = (raw as Record<string, unknown>).hooks
  if (hooks !== undefined) {
    const h = ForgeHooksSchema.strict().safeParse(hooks)
    if (!h.success) {
      const i = h.error.issues[0]
      return fail(`"hooks${i?.path?.length ? '.' + i.path.join('.') : ''}": ${i?.message ?? 'ungültig'}`)
    }
  }
  if (o.requireVerify && !r.data.verify?.trim()) return fail('"verify" fehlt oder ist leer')
  return { ok: true, config: r.data }
}
