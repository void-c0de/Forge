// Smoke-Test "über Forge": startet die echte App (Electron) und lässt das ECHTE lokale Modell eine kleine
// Coding-Aufgabe lösen. Ausgabe: Schritte, verify-Ergebnis, gemerkte Wissenspunkte, Screenshots.
//
//   npm run smoke            -> gegen den lokalen Server (Einstellungen: baseUrl aus %APPDATA%\Forge\settings.json, sonst 127.0.0.1:8080)
//   npm run smoke -- --mock  -> ohne Modell, gegen den Mock-Server (nur Harness-Prüfung)
//
// Nutzt einen eigenen Datenordner (smoke-out/data) - deine echten Sitzungen/Einstellungen bleiben unberührt.
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'package.json'))
const electronBin = require('electron')
const useMock = process.argv.includes('--mock')
const out = join(root, 'smoke-out')
const proj = join(out, 'projekt')
const data = join(out, 'data')
const shots = join(out, 'screenshots')

await rm(out, { recursive: true, force: true })
await mkdir(join(data, 'Forge'), { recursive: true })
await mkdir(join(proj, 'src'), { recursive: true })
await mkdir(shots, { recursive: true })

// Kleines Node-Projekt: add() vorhanden, sub() fehlt; check.js prüft Export + Verhalten.
await writeFile(join(proj, 'package.json'), JSON.stringify({ name: 'smoke', scripts: { test: 'node check.js' } }, null, 2))
await writeFile(join(proj, 'src', 'index.js'), 'function add(a, b) {\n  return a + b\n}\n\nmodule.exports = { add }\n')
await writeFile(join(proj, 'check.js'), [
  'const m = require("./src/index.js")',
  'let fail = 0',
  'function t(name, ok) { if (ok) console.log("ok   " + name); else { console.error("FAIL " + name); fail++ } }',
  't("add exportiert", typeof m.add === "function")',
  't("sub exportiert", typeof m.sub === "function")',
  't("sub(5,3) === 2", typeof m.sub === "function" && m.sub(5, 3) === 2)',
  't("sub(1,1) === 0", typeof m.sub === "function" && m.sub(1, 1) === 0)',
  'if (fail) { console.error(fail + " failed"); process.exit(1) }',
  'console.log("4 passed")'
].join('\n'))

// Basis-URL: Mock oder echte Einstellungen
let srv = null
let baseUrl = 'http://127.0.0.1:8080'
if (useMock) {
  const { startMockServer } = await import(join(root, 'test', 'mock-openai-server.mjs'))
  const hashLines = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 8)
  srv = await startMockServer([
    { toolCalls: [{ name: 'read_file', arguments: { path: 'src/index.js' } }] },
    { toolCalls: [{ name: 'edit_file', arguments: { path: 'src/index.js', start_line: 5, end_line: 5, expected_hash: hashLines(['module.exports = { add }']), new_content: 'function sub(a, b) {\n  return a - b\n}\n\nmodule.exports = { add, sub }' } }] },
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { toolCalls: [{ name: 'remember', arguments: { title: 'Neue Funktionen in src/index.js exportieren', body: 'check.js prüft typeof m.sub; ohne Export rot.', tags: ['node'] } }] },
    { content: '## Fertig\n- Geändert: src/index.js\n- Prüfbefehl: npm test → grün\n- Ergebnis: sub() ergänzt und exportiert.' }
  ])
  baseUrl = srv.url
} else {
  const appData = process.env.APPDATA || join(process.env.HOME || '', '.config')
  const p = join(appData, 'Forge', 'settings.json')
  if (existsSync(p)) { try { baseUrl = JSON.parse(readFileSync(p, 'utf8')).model?.baseUrl || baseUrl } catch { /* Standard */ } }
}

const cfg = {
  baseUrl, cwd: proj, screenshotDir: shots, runTimeoutMs: useMock ? 60000 : 15 * 60000,
  steps: [{ userInput: 'In src/index.js fehlt die Funktion sub(a, b) (Differenz). Ergänze sie, exportiere sie wie add und prüfe mit den Tests.', mode: 'auto' }]
}
const cfgPath = join(data, 'smoke.json')
await writeFile(cfgPath, JSON.stringify(cfg))

console.log(`Forge Smoke-Test\n  Modell-Server: ${baseUrl}${useMock ? ' (Mock)' : ''}\n  Projekt:       ${proj}\n  Aufgabe:       ${cfg.steps[0].userInput}\n`)
const env = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data }
delete env.ELECTRON_RUN_AS_NODE
const extra = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []
const t0 = Date.now()
const child = spawn(electronBin, [join(root, 'out', 'main', 'index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
let stdout = '', stderr = ''
child.stdout.on('data', (d) => (stdout += d))
child.stderr.on('data', (d) => (stderr += d))
const code = await new Promise((r) => child.on('exit', r))
if (srv) await srv.close()

const line = stdout.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
if (!line) {
  console.error('Kein Ergebnis von Forge (Exit ' + code + ').\n' + stderr.slice(-3000))
  process.exit(1)
}
const r = JSON.parse(line.slice('FORGE_E2E_RESULT '.length))
if (!r.ok) { console.error('Lauf fehlgeschlagen: ' + r.error); process.exit(1) }
const s = r.steps[0]
console.log(`Dauer:        ${((Date.now() - t0) / 1000).toFixed(1)} s`)
console.log(`Schritte:     ${s.toolCards.join(' → ') || '(keine Tool-Aufrufe)'}`)
console.log(`Run-Status:   ${s.runs[0]?.status} · verify grün: ${s.runs[0]?.verifyGreen}`)
console.log(`Fertig-Karte: ${s.doneCard}`)
console.log(`Kontext:      ${s.ctxLabel} · ${s.stats?.tokensPerSecond ?? '?'} t/s`)
console.log(`Gemerkt:      ${r.memory?.length ? r.memory.map((m) => `"${m.title}" [${m.tags.join(', ')}]`).join('; ') : '(nichts)'}`)
console.log(`\nDatei danach (src/index.js):\n${await readFile(join(proj, 'src', 'index.js'), 'utf8')}`)
console.log(`Screenshots:  ${shots}`)
const pass = s.runs[0]?.status === 'success' && s.runs[0]?.verifyGreen
console.log(pass ? '\nERGEBNIS: BESTANDEN' : '\nERGEBNIS: NICHT BESTANDEN')
process.exit(pass ? 0 : 2)
