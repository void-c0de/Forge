// Benchmark "durch Forge": laesst die ECHTE App (Electron, wie scripts/smoke.mjs) eine Benchmark-Aufgabe
// (SPEC.md) loesen und prueft danach mit den VERSTECKTEN Tests, wie viel richtig ist.
//
//   node scripts/bench-forge.mjs --task bench-tasks/kernel_multi [--seed 1] [--mock] [--timeout 2400] [--off reflection,notes]
//   --off: Welle-12-Bausteine einzeln abschalten (BENCH_SWITCHES), um vorher/nachher zu messen; steht in results.jsonl (off).
//
//   node scripts/bench-forge.mjs --task <ordner> --compare [criticReview,reflection] [--repeat 3]
//   --compare: Vergleich - erst "alle an", dann je Baustein ein Lauf mit genau diesem Baustein aus (ohne Liste: alle
//   Qualitaets-Schalter aus COMPARE_DEFAULT). --repeat N wiederholt jede Variante N-mal (Mittelwert, echte Modelle streuen).
//   Ausgabe: Tabelle (bestanden, Differenz zu "alle an", verify-Runden, Dauer, Tokens) auf der Konsole und als
//   bench-out/vergleich-<task>-<zeit>.md; jede Einzelmessung steht zusaetzlich in results.jsonl (Feld variant).
//   Dauert Variantenzahl x Wiederholungen x Laufzeit - mit echtem Modell also Stunden. Nur auf einem PC mit echtem Modell sinnvoll.
//
// Ablauf:
//   1. bench-out/<task>/projekt wird leer angelegt; forge.json zeigt auf einen verify-Befehl, der NUR prueft,
//      ob jede in SPEC.md geforderte Header-Datei vorhanden ist und mit g++ -fsyntax-only kompiliert
//      (automatisch erzeugter Include-Test). Die versteckten Tests sieht der Agent nie.
//   2. SPEC.md geht als Auftrag an Forge (Modus Auto). Eigener Datenordner bench-out/<task>/data - deine
//      echten Sitzungen/Einstellungen bleiben unberuehrt.
//   3. Nach done/incomplete/Timeout: BENCH_PROJ=<projekt> python -m pytest <task>/hidden_test.py
//   4. Ergebnis als JSON-Zeile nach bench-out/results.jsonl + lesbare Zusammenfassung.
//
// --mock: Harness-Pruefung ohne Modell (Mock schreibt Dateien, verify rot, fixt, verify gruen). Nie ein Modell starten.
//
// Welle 92 - Messreihe (alle kleinen Aufgaben unter bench-tasks/ mit aufgabe.json; Ablauf und Regeln in scripts/bench-reihe.mjs):
//   node scripts/bench-forge.mjs --reihe [--label vorher] [--repeat 3] [--nur f06_crlf,k01_ts_mittelwert] [--mock] [--neu]
//   Kurz:  npm run messen      (Anleitung: docs/messreihe.md)
//   Nutzt den schon laufenden Modell-Server, startet nie einen. Abbrechen mit Strg+C, derselbe Befehl setzt fort.
//
// Aufgaben-Varianten (Welle 8, z. B. bench-tasks/kernel_multi): liegt im Aufgabenordner ein `seed/`, wird er ins Projekt kopiert
// (vorhandene Header, die main.cpp einbinden muss); liegt ein `verify.mjs`, ist das der Pruefbefehl (bekommt BENCH_PROJ) statt
// des Include-Tests; liegt ein `solution/`, schreibt der Mock diese Dateien (erst eine kaputt -> rot -> Fix -> gruen).
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, writeFile, readFile, rm, appendFile, cp } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const GXX = process.env.BENCH_GXX || (process.platform === 'win32' ? 'C:\\mingw64\\bin\\g++.exe' : 'g++')

// Welle 12: Qualitaets-/Denk-Bausteine, die der Bench einzeln abschalten kann (--off reflection,critic ...) -> settings.agent.<name> = false
export const BENCH_SWITCHES = ['criticReview', 'testGuard', 'reproFirst', 'effortHints', 'reflection', 'notes', 'tieredVerify', 'repoMap', 'knownFixes', 'gitCheckpoints']
// Standardliste fuer --compare: alle Schalter, die das Ergebnis beeinflussen koennen (git-Checkpoints aendern am Code nichts).
export const COMPARE_DEFAULT = BENCH_SWITCHES.filter((k) => k !== 'gitCheckpoints')

export function parseArgs(argv) {
  const a = { task: '', seed: 1, mock: false, timeout: 2400, out: join(root, 'bench-out'), memoryFrom: '', off: [], compare: null, repeat: 0, reihe: false, label: 'vorher', nur: null, neu: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--task') a.task = argv[++i]
    else if (k === '--compare') {
      // optionale Liste direkt dahinter (ohne Liste: COMPARE_DEFAULT)
      const next = argv[i + 1]
      a.compare = next && !next.startsWith('--') ? String(argv[++i]).split(',').map((x) => x.trim()).filter(Boolean) : [...COMPARE_DEFAULT]
    } else if (k === '--repeat') a.repeat = Math.max(1, Math.floor(Number(argv[++i]) || 1))
    else if (k === '--seed') a.seed = Number(argv[++i])
    else if (k === '--mock') a.mock = true
    else if (k === '--timeout') a.timeout = Number(argv[++i])
    else if (k === '--out') a.out = argv[++i]
    else if (k === '--memory-from') a.memoryFrom = resolve(argv[++i]) // Lernspeicher (memory-Ordner) eines frueheren Laufs uebernehmen
    // Welle 92: Messreihe
    else if (k === '--reihe') a.reihe = true
    else if (k === '--label') a.label = String(argv[++i] ?? '')
    else if (k === '--nur') a.nur = String(argv[++i] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
    else if (k === '--neu') a.neu = true
    else if (k === '--off') a.off.push(...String(argv[++i] ?? '').split(',').map((x) => x.trim()).filter(Boolean)) // Bausteine einzeln aus
  }
  const bad = a.off.filter((x) => !BENCH_SWITCHES.includes(x))
  if (bad.length) throw new Error(`--off: unbekannt ${bad.join(', ')} (erlaubt: ${BENCH_SWITCHES.join(', ')})`)
  const badC = (a.compare ?? []).filter((x) => !BENCH_SWITCHES.includes(x))
  if (badC.length) throw new Error(`--compare: unbekannt ${badC.join(', ')} (erlaubt: ${BENCH_SWITCHES.join(', ')})`)
  a.out = resolve(a.out) // ein Ordner relativ zum Aufrufort galt in Forge sonst nicht als ganzer Pfad
  // Welle 92: ohne --repeat gilt 1, in der Messreihe 3 (echte Modelle streuen)
  if (!a.repeat) a.repeat = a.reihe ? 3 : 1
  if (a.reihe) {
    if (!/^[\w-]{1,40}$/.test(a.label)) throw new Error('--label: nur Buchstaben, Ziffern, „-“ und „_“ (höchstens 40), z. B. --label nachher')
    return a
  }
  if (!a.task) throw new Error('Aufruf: node scripts/bench-forge.mjs --task <ordner mit SPEC.md + hidden_test.py> [--seed 1] [--mock] [--timeout 2400]   oder   node scripts/bench-forge.mjs --reihe')
  a.task = resolve(a.task)
  return a
}

// Geforderte Header aus SPEC.md: Zeilen wie  - `math/vec.h`
export function requiredHeaders(spec) {
  const set = new Set()
  for (const m of spec.matchAll(/^\s*[-*]\s+`([\w./-]+\.(?:h|hpp))`\s*$/gm)) set.add(m[1])
  return [...set]
}

// verify-Skript (liegt AUSSERHALB des Projektordners): Include-Test je Header, nur Syntaxpruefung.
export function verifyScriptSource(headers, proj) {
  return `// Automatisch erzeugt von scripts/bench-forge.mjs - prueft nur: Datei vorhanden + kompiliert (g++ -fsyntax-only).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const proj = ${JSON.stringify(proj)}
const gxx = ${JSON.stringify(GXX)}
const headers = ${JSON.stringify(headers)}
let fail = 0
const tmp = mkdtempSync(join(tmpdir(), 'forge-verify-'))
for (const h of headers) {
  if (!existsSync(join(proj, h))) { console.error('FEHLT ' + h + ' - Datei muss im Projektordner angelegt werden'); fail++; continue }
  const cpp = join(tmp, h.replace(/[\\\\/]/g, '_') + '.cpp')
  writeFileSync(cpp, '#include "' + h + '"\\nint main() { return 0; }\\n')
  const r = spawnSync(gxx, ['-std=c++17', '-Wall', '-Wextra', '-fsyntax-only', '-I', proj, cpp], { encoding: 'utf8' })
  if (r.status !== 0) { console.error('FEHLER ' + h + ':\\n' + (r.stderr || r.stdout).slice(0, 4000)); fail++ }
  else console.log('OK ' + h)
}
rmSync(tmp, { recursive: true, force: true })
if (fail) { console.error(fail + ' Header fehlerhaft oder fehlend'); process.exit(1) }
console.log(headers.length + ' Header kompilieren')
`
}

// Welle 12b: nach verify rot verlangt der Harness Hypothese/Beleg/Aenderung vor der naechsten Aenderung (Einstellung agent.reflection)
const MOCK_REFLECTION = 'verify ist rot, ich korrigiere.\nHypothese: Funktionsdeklaration ist unvollstaendig (Klammer fehlt).\nBeleg: Syntaxfehler in der verify-Ausgabe.\nÄnderung: Datei mit vollstaendiger Signatur neu schreiben.'

// Mock fuer Aufgaben mit solution/: erste Datei kaputt -> rot -> alle Loesungsdateien -> gruen -> Fertig.
function mockScriptFromSolution(files) {
  const [first, ...rest] = files
  return [
    { toolCalls: [{ name: 'outline', arguments: { path: 'sched/scheduler.h' } }] },
    { toolCalls: [{ name: 'write_file', arguments: { path: first.path, content: first.content.replace(/int main\(\)/, 'int main(') } }] },
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { content: MOCK_REFLECTION, toolCalls: [{ name: 'write_file', arguments: { path: first.path, content: first.content } }] },
    ...rest.map((f) => ({ toolCalls: [{ name: 'write_file', arguments: { path: f.path, content: f.content } }] })),
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { content: 'Unvollstaendige Funktionsdeklaration (fehlende Klammer) erzeugt Syntaxfehler; Signatur vollstaendig schreiben.' },
    { content: '## Fertig\n- Geändert: ' + files.map((f) => f.path).join(', ') + '\n- Prüfbefehl: verify → grün\n- Ergebnis: Dateien angelegt.' }
  ]
}

async function readTree(dir, rel = '') {
  const { readdir } = await import('node:fs/promises')
  const out = []
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name
    if (e.isDirectory()) out.push(...(await readTree(dir, r)))
    else out.push({ path: r, content: await readFile(join(dir, r), 'utf8') })
  }
  return out
}

// Mock-Skript: erste Datei mit Syntaxfehler -> verify rot -> alle Header korrekt (Stubs) -> verify gruen -> Fertig.
function mockScript(headers) {
  const stub = (h) => `#pragma once\n// Stub fuer ${h}\nnamespace bench { inline int ${basename(h, '.h').replace(/\W/g, '_')}() { return 1; } }\n`
  const [first, ...rest] = headers
  return [
    { toolCalls: [{ name: 'write_file', arguments: { path: first, content: '#pragma once\nnamespace bench { int kaputt( }\n' } }] },
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { content: MOCK_REFLECTION, toolCalls: [{ name: 'write_file', arguments: { path: first, content: stub(first) } }] },
    ...rest.map((h) => ({ toolCalls: [{ name: 'write_file', arguments: { path: h, content: stub(h) } }] })),
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    // Lernspeicher: nach rot -> fix -> gruen holt der Kern eine Regel (Zusatzaufruf ohne Tools)
    { content: 'Unvollstaendige Funktionsdeklarationen (fehlende Parameterliste/Klammer) erzeugen Syntaxfehler; Signatur vollstaendig schreiben.' },
    { content: '## Fertig\n- Geändert: ' + headers.join(', ') + '\n- Prüfbefehl: verify → grün\n- Ergebnis: Header angelegt.' }
  ]
}

export function parsePytest(out) {
  const passed = Number((/(\d+) passed/.exec(out) || [0, 0])[1])
  const failed = Number((/(\d+) failed/.exec(out) || [0, 0])[1]) + Number((/(\d+) error/.exec(out) || [0, 0])[1])
  return { passed, failed }
}

// ---- Welle 88: Messlatte - die Ergebniszeile nennt immer dieselben Felder (fehlt ein Wert: null, nie ein fehlendes Feld) ----
/** Felder, die seit Welle 88 hinten an jeder Ergebniszeile stehen. */
export const MESS_FELDER = ['cacheHitPct', 'cachedTokens', 'newTokens', 'rereadTokens', 'serverStand', 'denkstufe', 'forgeBuild', 'commit', 'zahlen']
const zahlOderNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const kurzOderNull = (v) => (typeof v === 'string' && v ? v.slice(0, 40) : null)

/**
 * Ergebniszeile: bisherige Felder unveraendert, dahinter die Messwerte. lauf = Feld "lauf" aus dem Ergebnis von Forge (Cache-Werte und
 * die vier Kennungen des Lauf-Eintrags), zahlen = Zaehler des Laufs aus <Datenordner>/werkzeug-zahlen.json ("letzter"; nur Zahlen),
 * commitErsatz = Commit des Arbeitsbaums, falls Forge keinen meldet (lokal gebaut).
 */
export function ergebnisZeile(basis, lauf, zahlen, commitErsatz = null) {
  const l = lauf && typeof lauf === 'object' ? lauf : {}
  return {
    ...basis,
    cacheHitPct: zahlOderNull(l.cacheHitPct), cachedTokens: zahlOderNull(l.cachedTokens), newTokens: zahlOderNull(l.newTokens), rereadTokens: zahlOderNull(l.rereadTokens),
    serverStand: kurzOderNull(l.serverStand), denkstufe: kurzOderNull(l.denkstufe), forgeBuild: kurzOderNull(l.forgeBuild), commit: kurzOderNull(l.commit) ?? kurzOderNull(commitErsatz),
    zahlen: zahlen && typeof zahlen === 'object' ? zahlen : null
  }
}

/** Zaehler des juengsten Laufs aus dem Datenordner des Benchmarks (null = Datei fehlt oder ist kaputt). */
export function leseLaufZahlen(datenOrdner) {
  try {
    return JSON.parse(readFileSync(join(datenOrdner, 'werkzeug-zahlen.json'), 'utf8')).letzter ?? null
  } catch {
    return null
  }
}

export function arbeitsbaumCommit() {
  try {
    const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 10000 })
    return r.status === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}

/** Laufendes Forge dieses Skripts (hoechstens eines - nie parallel, GPU-Regel). Endet das Skript, endet auch Forge. */
let laufendesForge = null
function beendeForge() {
  const c = laufendesForge
  if (!c || c.exitCode !== null) return
  // Windows: Forge samt seinen Kindprozessen beenden (kill() allein trifft dort nur den einen Prozess)
  if (process.platform === 'win32') { try { spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }) } catch { /* gleich kill() */ } }
  try { c.kill() } catch { /* schon weg */ }
}
process.on('exit', beendeForge)
/** Welle 92: von aussen (Strg+C in der Messreihe) das laufende Forge beenden. */
export const stoppeForge = beendeForge

/**
 * Startet die echte App (wie scripts/smoke.mjs) mit der E2E-Konfiguration cfgPath und eigenem Datenordner data und wartet auf ihr Ende.
 * Baut vorher, falls out/ fehlt. Startet nie einen Modellserver. Welle 92: aus runBench herausgezogen (die Messreihe nutzt dasselbe).
 */
export async function starteForge({ cfgPath, data, proj, timeoutSec }) {
  if (!existsSync(join(root, 'out', 'main', 'index.js'))) {
    const b = spawnSync('npm', ['run', 'build'], { cwd: root, shell: true, stdio: 'inherit' })
    if (b.status !== 0) throw new Error('npm run build fehlgeschlagen')
  }
  const require = createRequire(join(root, 'package.json'))
  const electronBin = require('electron')
  const env = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data, BENCH_PROJ: proj }
  delete env.ELECTRON_RUN_AS_NODE
  const t0 = Date.now()
  // Linux-Container als root: Chromium verweigert ohne --no-sandbox den Start (betrifft Windows nicht).
  const extra = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []
  const child = spawn(electronBin, [join(root, 'out', 'main', 'index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  laufendesForge = child
  let stdout = '', stderr = ''
  child.stdout.on('data', (d) => (stdout += d))
  child.stderr.on('data', (d) => (stderr += d))
  const killer = setTimeout(beendeForge, (timeoutSec + 120) * 1000)
  const code = await new Promise((r) => child.on('exit', r))
  clearTimeout(killer)
  laufendesForge = null
  return { stdout, stderr, code, durationSec: Math.round((Date.now() - t0) / 10) / 100 }
}

export async function runBench(args) {
  const taskName = basename(args.task)
  const spec = await readFile(join(args.task, 'SPEC.md'), 'utf8')
  const taskVerify = join(args.task, 'verify.mjs')
  const seedDir = join(args.task, 'seed')
  const solutionDir = join(args.task, 'solution')
  const headers = existsSync(taskVerify) ? [] : requiredHeaders(spec)
  if (!headers.length && !existsSync(taskVerify)) throw new Error('Keine Header-Dateien in SPEC.md gefunden (erwartet Zeilen wie "- `math/vec.h`") und kein verify.mjs in der Aufgabe')
  const base = join(args.out, taskName)
  const proj = join(base, 'projekt')
  const data = join(base, 'data')
  const shots = join(base, 'screenshots')
  await rm(base, { recursive: true, force: true })
  await mkdir(join(data, 'Forge'), { recursive: true })
  await mkdir(proj, { recursive: true })
  await mkdir(shots, { recursive: true })
  if (args.memoryFrom) {
    if (!existsSync(join(args.memoryFrom, 'index.json'))) throw new Error('--memory-from: kein index.json in ' + args.memoryFrom)
    await cp(args.memoryFrom, join(data, 'Forge', 'memory'), { recursive: true })
  }
  if (existsSync(seedDir)) await cp(seedDir, proj, { recursive: true })
  const verifyPath = join(base, 'verify.mjs')
  if (existsSync(taskVerify)) await cp(taskVerify, verifyPath)
  else await writeFile(verifyPath, verifyScriptSource(headers, proj))
  await writeFile(join(proj, 'forge.json'), JSON.stringify({ verify: `node "${verifyPath}"` }, null, 2))

  let srv = null
  let baseUrl = 'http://127.0.0.1:8080'
  if (args.mock) {
    const { startMockServer } = await import(pathToFileURL(join(root, 'test', 'mock-openai-server.mjs')).href)
    srv = await startMockServer(existsSync(solutionDir) ? mockScriptFromSolution(await readTree(solutionDir)) : mockScript(headers))
    baseUrl = srv.url
  } else {
    const appData = process.env.APPDATA || join(process.env.HOME || '', '.config')
    const p = join(appData, 'Forge', 'settings.json')
    if (existsSync(p)) { try { baseUrl = JSON.parse(readFileSync(p, 'utf8')).model?.baseUrl || baseUrl } catch { /* Standard */ } }
  }

  const userInput =
    'Loese die folgende Aufgabe. Erstelle die Dateien im Projektordner (Pfade exakt wie angegeben), verify muss gruen sein. ' +
    'Seed: ' + args.seed + '\n\n' + spec
  const cfg = {
    baseUrl, cwd: proj, screenshotDir: shots,
    runTimeoutMs: args.timeout * 1000,
    agent: { maxToolRounds: 80, commandTimeoutSec: 300, ...Object.fromEntries(args.off.map((k) => [k, false])) },
    model: { maxTokens: 16384 },
    steps: [{ userInput, mode: 'auto' }]
  }
  const cfgPath = join(data, 'bench.json')
  await writeFile(cfgPath, JSON.stringify(cfg))

  console.log(`Forge Benchmark\n  Aufgabe:       ${taskName} (${headers.length ? headers.length + ' Header' : 'eigener Pruefbefehl'}${existsSync(seedDir) ? ', mit Seed-Dateien' : ''})\n  Modell-Server: ${baseUrl}${args.mock ? ' (Mock)' : ''}\n  Projekt:       ${proj}\n  Timeout:       ${args.timeout} s\n`)
  const { stdout, stderr, code, durationSec } = await starteForge({ cfgPath, data, proj, timeoutSec: args.timeout })
  if (srv) await srv.close()

  const line = stdout.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  let status = 'error', steps = 0, verifyRounds = 0, tokens = 0, verifyGreen = false, error = null
  let rounds = 0, reasoningTokens = 0, memory = [], lauf = null
  if (!line) error = 'Kein Ergebnis von Forge (Exit ' + code + '): ' + stderr.slice(-1500)
  else {
    const r = JSON.parse(line.slice('FORGE_E2E_RESULT '.length))
    if (!r.ok) error = r.error
    else {
      const s = r.steps[0]
      steps = s.toolCards.length
      verifyRounds = s.toolCards.filter((t) => /^verify/.test(t)).length
      tokens = s.stats?.usedTokens ?? 0
      rounds = s.stats?.rounds ?? 0
      reasoningTokens = s.stats?.reasoningTokensTotal ?? 0
      memory = r.memory ?? []
      lauf = r.lauf ?? null
      status = s.runs[0]?.status ?? 'running'
      if (status === 'running') status = 'timeout'
      verifyGreen = !!s.runs[0]?.verifyGreen
    }
  }

  // Versteckte Tests - unabhaengig vom Agent-Status, damit Teilloesungen zaehlen.
  const py = spawnSync('python', ['-m', 'pytest', '-q', '--no-header', '-p', 'no:cacheprovider', join(args.task, 'hidden_test.py')],
    { cwd: args.task, env: { ...process.env, BENCH_PROJ: proj }, encoding: 'utf8', timeout: 600000 })
  const pyOut = (py.stdout || '') + (py.stderr || '')
  const { passed, failed } = parsePytest(pyOut)
  await writeFile(join(base, 'hidden_test.log'), pyOut)

  const result = ergebnisZeile(
    { task: taskName, variant: args.variant ?? null, seed: args.seed, mock: args.mock, off: args.off, passed, failed, steps, verifyRounds, verifyGreen, durationSec, tokens, rounds, reasoningTokens, memory, memoryFrom: args.memoryFrom || null, status, error, at: new Date().toISOString() },
    lauf, leseLaufZahlen(join(data, 'Forge')), arbeitsbaumCommit())
  await mkdir(args.out, { recursive: true })
  await appendFile(join(args.out, 'results.jsonl'), JSON.stringify(result) + '\n')

  console.log(`Status:         ${status}${error ? ' - ' + error : ''}`)
  console.log(`Versteckte Tests: ${passed} bestanden, ${failed} fehlgeschlagen`)
  console.log(`Schritte:       ${steps} (verify-Runden: ${verifyRounds}, zuletzt gruen: ${verifyGreen})`)
  console.log(`Dauer:          ${durationSec} s · Tokens: ${tokens} · Runden: ${rounds} · Denk-Tokens: ${reasoningTokens}`)
  console.log(`Messwerte:      Cache ${result.cacheHitPct ?? '?'} % · unnötig neu gelesen ${result.rereadTokens ?? '?'} Tokens · Denkstufe ${result.denkstufe ?? '?'} · Server ${result.serverStand ?? '?'} · Forge ${result.forgeBuild ?? '?'} (${result.commit ?? '?'})`)
  console.log(`Lernspeicher:   ${memory.length} Wissenspunkt(e)` + (memory.length ? ' - ' + memory.map((m) => `"${m.title}" (uses ${m.uses})`).join('; ') : ''))
  console.log(`Ergebniszeile:  ${join(args.out, 'results.jsonl')}`)
  console.log(`Testprotokoll:  ${join(base, 'hidden_test.log')}`)
  return result
}

// ---- Welle 12d: Vergleich "alle an" gegen "je ein Baustein aus" ----

/** Varianten fuer --compare: zuerst "alle an", dann je Schalter genau dieser aus (zusaetzlich zu einem festen --off). */
export function compareVariants(list, baseOff = []) {
  const uniq = [...new Set(list)].filter((k) => !baseOff.includes(k))
  return [{ name: 'alle an', off: [...baseOff] }, ...uniq.map((k) => ({ name: 'ohne ' + k, off: [...baseOff, k] }))]
}

const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0)
const fmtNum = (x, d = 1) => (Number.isInteger(x) ? String(x) : x.toFixed(d))

/** Zeilen je Variante aus den Einzelergebnissen (Mittelwert ueber Wiederholungen). */
export function summarizeCompare(variants, results) {
  return variants.map((v) => {
    const rs = results.filter((r) => r.variant === v.name)
    const total = (r) => r.passed + r.failed
    return {
      name: v.name,
      runs: rs.length,
      passed: avg(rs.map((r) => r.passed)),
      total: avg(rs.map(total)),
      success: rs.filter((r) => r.status === 'success').length,
      verifyRounds: avg(rs.map((r) => r.verifyRounds)),
      durationSec: avg(rs.map((r) => r.durationSec)),
      tokens: avg(rs.map((r) => r.tokens)),
      errors: rs.filter((r) => r.error).length
    }
  })
}

/** Markdown-Tabelle: Differenz "bestanden" gegen "alle an" (positiv = ohne den Baustein besser -> Baustein schadet hier). */
export function formatCompareTable(rows) {
  const base = rows.find((r) => r.name === 'alle an')
  const head = '| Variante | Läufe | bestanden (Ø) | Δ zu „alle an“ | fertig | verify-Runden (Ø) | Dauer s (Ø) | Tokens (Ø) | Fehler |'
  const sep = '|---|---:|---:|---:|---:|---:|---:|---:|---:|'
  const lines = rows.map((r) => {
    const d = base && r !== base ? r.passed - base.passed : null
    const delta = d === null ? '–' : (d > 0 ? '+' : '') + fmtNum(d)
    return `| ${r.name} | ${r.runs} | ${fmtNum(r.passed)}/${fmtNum(r.total)} | ${delta} | ${r.success}/${r.runs} | ${fmtNum(r.verifyRounds)} | ${fmtNum(r.durationSec, 0)} | ${fmtNum(r.tokens, 0)} | ${r.errors} |`
  })
  return [head, sep, ...lines].join('\n')
}

/** Alle Varianten nacheinander (nie parallel - nur ein Modellserver, GPU-Regel). run ist austauschbar (Tests ohne Electron). */
export async function runCompare(args, run = runBench) {
  const variants = compareVariants(args.compare ?? COMPARE_DEFAULT, args.off)
  const results = []
  console.log(`Vergleich: ${variants.length} Varianten x ${args.repeat} Wiederholung(en) = ${variants.length * args.repeat} Läufe\n`)
  for (const v of variants) {
    for (let i = 0; i < args.repeat; i++) {
      console.log(`--- ${v.name} (${i + 1}/${args.repeat}) ---`)
      const r = await run({ ...args, compare: null, off: v.off, variant: v.name, seed: args.seed + i })
      results.push({ ...r, variant: v.name })
    }
  }
  const table = formatCompareTable(summarizeCompare(variants, results))
  const md = `# Forge-Benchmark: Vergleich der Welle-12-Bausteine\n\nAufgabe: ${basename(args.task)} · Seed ab ${args.seed} · ${args.repeat} Wiederholung(en)${args.mock ? ' · Mock (ohne Modell)' : ''} · ${new Date().toISOString()}\n\n` +
    'Δ = bestandene versteckte Tests gegenüber „alle an“. Negativ = ohne den Baustein schlechter (er hilft). Positiv = ohne ihn besser (prüfen, ob er hier schadet).\n\n' + table + '\n'
  await mkdir(args.out, { recursive: true })
  const mdPath = join(args.out, `vergleich-${basename(args.task)}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`)
  await writeFile(mdPath, md)
  console.log('\n' + table + '\n\nTabelle gespeichert: ' + mdPath)
  return { variants, results, table, mdPath }
}

const isCli = process.argv[1] && /bench-forge\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (isCli) {
  const a = parseArgs(process.argv.slice(2))
  if (a.reihe) {
    const { runReihe } = await import('./bench-reihe.mjs')
    // die Helfer mitgeben: diese Datei ist hier noch nicht fertig geladen, die Reihe kann sie nicht selbst einbinden
    const r = await runReihe(a, { forge: { starteForge, stoppeForge, ergebnisZeile, leseLaufZahlen, arbeitsbaumCommit } })
    process.exit(r.abgebrochen ? 130 : r.blockiert ? 3 : 0)
  }
  if (a.compare) {
    await runCompare(a)
    process.exit(0)
  }
  const r = await runBench(a)
  process.exit(r.status === 'success' ? 0 : 2)
}
