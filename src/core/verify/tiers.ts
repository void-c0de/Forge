// Welle 12c Baustein 4: Gestufte Pruefung (schnell -> gruendlich).
// Reihenfolge im Lauf: Syntax je Datei (gibt es, tools/syntax.ts) -> Typecheck/Lint -> betroffene Tests -> volles verify beim Abschluss.
// Eine Schnellstufe wird nur gebaut, wenn das volle verify dasselbe Werkzeug ohnehin ausfuehrt (tsc, eslint, vitest, jest, pytest,
// mypy, ruff, cargo, go test) oder forge.json "tiers" sie vorgibt. Damit gilt: Schnellstufe rot => volles verify waere auch rot
// (schneller Abbruch statt Minuten Build), Schnellstufe gruen => volles verify laeuft trotzdem (beim Abschluss).
// Befehle laufen unter Windows (cmd.exe) und Linux (bash): Werkzeuge ueber "node <pfad in node_modules>" statt npx (kein
// Nachladen aus dem Netz), Pfade relativ mit "/" und in doppelten Anfuehrungszeichen.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { TierRunResult, ToolContext, VerifyTier } from '../types'
import { TIER_MAX_TEST_FILES, VERIFY_TIERS_GREEN } from '../types'
import { isWindows } from '../platform'
import { readForgeConfig, pytestCommand } from './detect'
import { isTestFile } from './testguard'
import { runShell, formatCommandResult } from '../tools/run_command'

const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'target', '__pycache__', '.venv', 'venv', 'coverage', '.next', 'vendor'])
const JS_RE = /\.(?:[cm]?[jt]sx?)$/i
const TS_RE = /\.(?:tsx?|mts|cts)$/i
const MAX_SCAN_FILES = 3000
const MAX_READ_TESTS = 400

const q = (p: string): string => `"${p.replace(/\\/g, '/').replace(/"/g, '')}"`
const rel = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '')

/** Text des vollen verify inklusive der npm-Skripte, die er aufruft (zwei Ebenen) - klein geschrieben. */
export function expandVerifyText(cwd: string, verifyCommand: string | null): string {
  let text = verifyCommand ?? ''
  let scripts: Record<string, string> = {}
  try {
    scripts = (JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts ?? {}) as Record<string, string>
  } catch { /* kein package.json */ }
  const seen = new Set<string>()
  for (let depth = 0; depth < 3; depth++) {
    let added = false
    for (const m of text.matchAll(/\b(?:npm|pnpm|yarn)\s+(?:run(?:-script)?\s+)?([\w:.-]+)/g)) {
      const name = m[1] === 'test' || m[1] === 't' ? 'test' : m[1]
      if (seen.has(name) || typeof scripts[name] !== 'string') continue
      seen.add(name)
      text += ` && ${scripts[name]}`
      added = true
    }
    if (!added) break
  }
  return text.toLowerCase()
}

/** Alle Dateien unter cwd (relativ, mit /), ohne Build-/Abhaengigkeitsordner; hoechstens MAX_SCAN_FILES. */
function listProjectFiles(cwd: string): string[] {
  const out: string[] = []
  const walk = (dir: string, prefix: string): void => {
    if (out.length >= MAX_SCAN_FILES) return
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (out.length >= MAX_SCAN_FILES) return
      if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
      const abs = join(dir, name)
      let isDir = false
      try { isDir = statSync(abs).isDirectory() } catch { continue }
      if (isDir) walk(abs, `${prefix}${name}/`)
      else out.push(`${prefix}${name}`)
    }
  }
  walk(cwd, '')
  return out
}

/** Name ohne Endung und ohne .test/.spec bzw. test_/_test (fuer die Zuordnung Quelle <-> Test). */
export function testStem(path: string): string {
  const b = basename(rel(path))
  return b
    .replace(/\.(?:test|spec)(?=\.[^.]+$)/i, '')
    .replace(/\.[^.]+$/, '')
    .replace(/^test_/i, '')
    .replace(/_test$/i, '')
}

/** Laedt ein Testtext die Quelldatei (import/require/from)? */
function importsModule(testText: string, src: string, lang: 'js' | 'py'): boolean {
  const stem = basename(src).replace(/\.[^.]+$/, '')
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (lang === 'py') return new RegExp(`(?:^|\\n)\\s*(?:from\\s+[\\w.]*\\b${esc(stem)}\\b|(?:from\\s+[\\w.]+\\s+)?import\\s+[\\w., ]*\\b${esc(stem)}\\b)`).test(testText)
  // index.ts wird ueber den Ordnernamen importiert
  const names = stem === 'index' ? [basename(dirname(src))] : [stem]
  return names.some((n) => new RegExp(`(?:from\\s*|require\\(\\s*|import\\(\\s*|import\\s+)['"][^'"]*[/@]${esc(n)}(?:\\.[cm]?[jt]sx?)?(?:/index)?['"]`).test(testText))
}

/**
 * Betroffene Testdateien zu geaenderten Dateien: geaenderte Testdateien selbst, Testdateien mit gleichem Stamm
 * (foo.ts -> foo.test.ts / test_foo.py) und Testdateien, die die Quelldatei importieren. lang waehlt JS/TS oder Python.
 */
export function affectedTests(cwd: string, changed: string[], lang: 'js' | 'py', files: string[] = listProjectFiles(cwd)): string[] {
  const isLang = (p: string): boolean => (lang === 'js' ? JS_RE.test(p) : /\.py$/i.test(p))
  const tests = files.filter((f) => isLang(f) && isTestFile(f))
  const out = new Set<string>()
  const sources: string[] = []
  for (const c of changed.map(rel)) {
    if (!isLang(c)) continue
    if (isTestFile(c)) { if (existsSync(join(cwd, c))) out.add(c) } else sources.push(c)
  }
  if (sources.length) {
    const stems = new Set(sources.map((s) => testStem(s)).filter((s) => s && s !== 'index'))
    for (const t of tests) if (stems.has(testStem(t))) out.add(t)
    let read = 0
    for (const t of tests) {
      if (out.has(t) || read >= MAX_READ_TESTS) continue
      read++
      let text = ''
      try { text = readFileSync(join(cwd, t), 'utf8') } catch { continue }
      if (sources.some((s) => importsModule(text, s, lang))) out.add(t)
    }
  }
  return [...out].sort()
}

const nodeBin = (cwd: string, p: string): string | null => (existsSync(join(cwd, p)) ? `node ${q(p)}` : null)

/**
 * Pruefung Welle 12: Pfade, die das volle verify dem Werkzeug mitgibt (z. B. "eslint src" -> ["src"]); leer = ganzes Projekt.
 * Nur Argumente, die im Projekt existieren (Optionswerte wie ".ts,.tsx" fallen so heraus).
 */
export function toolTargets(cwd: string, verifyText: string, tool: string): string[] {
  const m = new RegExp(`\\b${tool}\\b(?:\\s+check\\b)?([^&|;]*)`).exec(verifyText)
  if (!m) return []
  const out: string[] = []
  for (const tok of m[1].match(/"[^"]+"|'[^']+'|\S+/g) ?? []) {
    const t = rel(tok.replace(/^["']|["']$/g, '')).replace(/\/+$/, '')
    if (!t || t.startsWith('-')) continue
    if (t === '.') return []
    if (existsSync(join(cwd, t))) out.push(t)
  }
  return out
}
/** Nur Dateien, die das Werkzeug im vollen verify auch prueft (innerhalb der Zielpfade; keine Ziele = alle). Vergleich klein geschrieben wie verifyText. */
function withinTargets(files: string[], targets: string[]): string[] {
  if (!targets.length) return files
  return files.filter((f) => targets.some((t) => f.toLowerCase() === t || f.toLowerCase().startsWith(`${t}/`)))
}

/**
 * Schnellstufen fuer die geaenderten Dateien (relativ). Leer = keine Stufe moeglich -> gleich volles verify.
 * Plattform nur fuer Python (python vs python3/venv, wie detect.ts).
 */
export function detectTiers(cwd: string, verifyCommand: string | null, changed: string[], win = isWindows()): VerifyTier[] {
  const files = changed.map(rel).filter(Boolean)
  if (!files.length) return []
  const tiers: VerifyTier[] = []
  const cfg = readForgeConfig(cwd)
  // forge.json "tiers": eigene Befehle, {files} = geaenderte Dateien bzw. betroffene Testdateien
  if (cfg?.tiers?.typecheck) tiers.push({ kind: 'typecheck', label: 'Typecheck/Lint (forge.json)', command: cfg.tiers.typecheck.replace(/\{files\}/g, files.map(q).join(' ')) })
  if (cfg?.tiers?.tests) {
    const tests = files.filter((f) => isTestFile(f))
    if (!/\{files\}/.test(cfg.tiers.tests) || tests.length) tiers.push({ kind: 'tests', label: 'betroffene Tests (forge.json)', command: cfg.tiers.tests.replace(/\{files\}/g, tests.map(q).join(' ')) })
  }
  if (cfg?.tiers) return tiers
  const v = expandVerifyText(cwd, verifyCommand)
  if (!v) return []
  const jsChanged = files.filter((f) => JS_RE.test(f))
  const pyChanged = files.filter((f) => /\.py$/i.test(f))
  // --- JS/TS ---
  if (jsChanged.length) {
    if (/\b(?:vue-)?tsc\b/.test(v) && files.some((f) => TS_RE.test(f))) {
      const tsc = nodeBin(cwd, 'node_modules/typescript/bin/tsc')
      const proj = /\btsc\b[^&|;]*?(?:-p|--project)\s+["']?([^\s"'&|;]+)/.exec(v)?.[1] ?? 'tsconfig.json'
      if (tsc && !/\btsc\b[^&|;]*\s(?:-b|--build)\b/.test(v) && existsSync(join(cwd, proj))) {
        tiers.push({ kind: 'typecheck', label: 'Typecheck (tsc)', command: `${tsc} --noEmit -p ${q(proj)} --pretty false` })
      }
    }
    // eslint nur fuer Dateien, die das volle verify auch lintet ("eslint src" -> nicht scripts/x.js), sonst waere die Stufe rot,
    // obwohl das volle verify gruen waere
    const lintFiles = /\beslint\b/.test(v) ? withinTargets(jsChanged, toolTargets(cwd, v, 'eslint')) : []
    if (lintFiles.length) {
      const eslint = nodeBin(cwd, 'node_modules/eslint/bin/eslint.js')
      if (eslint) tiers.push({ kind: 'typecheck', label: `Lint (eslint, ${lintFiles.length} ${lintFiles.length === 1 ? 'Datei' : 'Dateien'})`, command: `${eslint} ${lintFiles.map(q).join(' ')}` })
    }
    const runner = /\bvitest\b/.test(v) ? 'vitest' : /\bjest\b/.test(v) ? 'jest' : /\bmocha\b/.test(v) ? 'mocha' : /\bnode\s+--test\b/.test(v) ? 'node' : null
    const bin =
      runner === 'vitest' ? nodeBin(cwd, 'node_modules/vitest/vitest.mjs')
        : runner === 'jest' ? nodeBin(cwd, 'node_modules/jest/bin/jest.js')
          : runner === 'mocha' ? nodeBin(cwd, 'node_modules/mocha/bin/mocha.js')
            : runner === 'node' ? 'node --test' : null
    if (runner && bin) {
      const tests = affectedTests(cwd, jsChanged, 'js')
      if (tests.length && tests.length <= TIER_MAX_TEST_FILES) {
        const args = tests.map(q).join(' ')
        const command = runner === 'vitest' ? `${bin} run ${args} --passWithNoTests` : runner === 'jest' ? `${bin} ${args} --passWithNoTests` : `${bin} ${args}`
        tiers.push({ kind: 'tests', label: `betroffene Tests (${runner}, ${tests.length} ${tests.length === 1 ? 'Datei' : 'Dateien'})`, command })
      }
    }
  }
  // --- Python ---
  if (pyChanged.length) {
    const pytest = pytestCommand(cwd, win)
    const py = pytest.replace(/\s+-m\s+pytest.*$/, '')
    const pyFor = (tool: string): string[] => withinTargets(pyChanged, toolTargets(cwd, v, tool))
    const mypyFiles = /\bmypy\b/.test(v) ? pyFor('mypy') : []
    if (mypyFiles.length) tiers.push({ kind: 'typecheck', label: 'Typecheck (mypy)', command: `${py} -m mypy ${mypyFiles.map(q).join(' ')}` })
    const lintTool = /\bruff\b/.test(v) ? 'ruff' : /\bflake8\b/.test(v) ? 'flake8' : null
    const pyLint = lintTool ? pyFor(lintTool) : []
    if (lintTool && pyLint.length) tiers.push({ kind: 'typecheck', label: `Lint (${lintTool})`, command: `${py} -m ${lintTool === 'ruff' ? 'ruff check' : 'flake8'} ${pyLint.map(q).join(' ')}` })
    if (/\bpytest\b/.test(v)) {
      const tests = affectedTests(cwd, pyChanged, 'py')
      if (tests.length && tests.length <= TIER_MAX_TEST_FILES) {
        tiers.push({ kind: 'tests', label: `betroffene Tests (pytest, ${tests.length} ${tests.length === 1 ? 'Datei' : 'Dateien'})`, command: `${pytest} ${tests.map(q).join(' ')}`, okExitCodes: [5] })
      }
    }
  }
  // --- Rust: cargo check ist Teil von cargo build/test (nur Typecheck, kein Linken) ---
  if (files.some((f) => /\.rs$/i.test(f)) && /\bcargo\s+(?:build|test)\b/.test(v) && existsSync(join(cwd, 'Cargo.toml'))) {
    tiers.push({ kind: 'typecheck', label: 'Typecheck (cargo check)', command: 'cargo check --quiet' })
  }
  // --- Go: nur die Pakete der geaenderten Dateien ---
  const goChanged = files.filter((f) => /\.go$/i.test(f))
  if (goChanged.length && /\bgo\s+(?:test|vet)\b/.test(v)) {
    const pkgs = [...new Set(goChanged.map((f) => { const d = dirname(f); return d === '.' ? '.' : `./${d}` }))].slice(0, TIER_MAX_TEST_FILES)
    if (/\bgo\s+vet\b/.test(v)) tiers.push({ kind: 'typecheck', label: 'Lint (go vet)', command: `go vet ${pkgs.map(q).join(' ')}` })
    if (/\bgo\s+test\b/.test(v)) tiers.push({ kind: 'tests', label: `betroffene Tests (go test, ${pkgs.length} ${pkgs.length === 1 ? 'Paket' : 'Pakete'})`, command: `go test ${pkgs.map(q).join(' ')}` })
  }
  return tiers
}

/** Ausgabe/Exit-Code bedeuten "Werkzeug nicht vorhanden" (bash 127, cmd.exe 9009, Python "No module named ..."). */
export function toolMissing(code: number | null, output: string): boolean {
  if (code === 127 || code === 9009) return true
  return /No module named (?:mypy|ruff|flake8|pytest)\b|: (?:command )?not found|is not recognized as an internal or external command|ist entweder falsch geschrieben oder konnte nicht gefunden werden|Cannot find module '[^']*node_modules/i.test(output)
}

/** Schnellstufen nacheinander; die erste rote beendet (volles verify wird dann nicht ausgefuehrt). */
export async function runTiers(tiers: VerifyTier[], ctx: ToolContext, fullCommand: string | null): Promise<TierRunResult> {
  const ran: VerifyTier[] = []
  const parts: string[] = []
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]
    if (ctx.signal.aborted) break
    const limit = ctx.verifyTimeoutSec && ctx.verifyTimeoutSec > 0 ? ctx.verifyTimeoutSec : ctx.commandTimeoutSec
    const r = await runShell(t.command, ctx.cwd, limit, ctx.signal, undefined, undefined, ctx.onOutput)
    if (r.timedOut) {
      // Welle 13c: Zeitlimit ist kein Rot - Stufe auslassen (das volle verify entscheidet)
      parts.push(`${t.label} übersprungen (Zeitlimit ${limit} s)`)
      continue
    }
    const ok = r.code === 0 || (r.code !== null && !!t.okExitCodes?.includes(r.code))
    if (!ok && toolMissing(r.code, r.output)) {
      // Pruefung Welle 12: Werkzeug fehlt so (z. B. mypy/ruff per pipx statt im Python-Modulpfad) -> Stufe auslassen, nicht rot;
      // sonst wuerde das volle verify uebersprungen, obwohl es gruen sein koennte. ran bleibt ohne sie (leer = gleich volles verify).
      parts.push(`${t.label} übersprungen (Werkzeug nicht gefunden)`)
      continue
    }
    ran.push(t)
    if (!ok) {
      const head = `VERIFY ROT (Stufe ${i + 1}/${tiers.length}: ${t.label}, exit ${r.code})`
      const tail = `Gestufte Prüfung: Das volle verify${fullCommand ? ` (${fullCommand})` : ''} wurde übersprungen, weil schon diese schnelle Stufe rot ist. Behebe die Fehler und rufe verify erneut auf.`
      return { ok: false, output: `${head}\n${formatCommandResult(r, limit, ctx)}\n${tail}`, ran, failed: t }
    }
    parts.push(`${t.label} ✓ (${Math.round(r.durationMs / 100) / 10} s)`)
  }
  const tail = `Gestufte Prüfung: Das volle verify${fullCommand ? ` (${fullCommand})` : ''} läuft beim Abschluss automatisch – oder sofort, wenn du verify ohne weitere Änderung noch einmal aufrufst. Erst dann gilt die Aufgabe als geprüft.`
  return { ok: true, output: `${VERIFY_TIERS_GREEN}: ${parts.join(', ')}\n${tail}`, ran }
}

