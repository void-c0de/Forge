// Welle 12c: gestufte Pruefung (4), Repo-Karte + find_symbol (7), Fehler-Fingerabdruck -> bekannte Loesung (8).
// Nur erfundene Testdaten, Modell = Mock-Server.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm, unlink } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX } from '@core/index'
import type { ChatMessage, MemoryApi, MemoryPoint, RunEvent, RunOptions, ToolContext } from '@core/types'
import { FIND_SYMBOL_TOOL, HARNESS_KNOWN_FIX_PREFIX, REPOMAP_MIN_FILES, SettingsSchema, VERIFY_TIERS_GREEN } from '@core/types'
import { readForgeConfig } from '@core/verify/detect'
import { affectedTests, detectTiers, expandVerifyText, runTiers, testStem } from '@core/verify/tiers'
import { RepoMap, repoMapBlock, symbolFromSignature, symbolsOf } from '@core/context/repomap'
import { findSymbolTool } from '@core/tools/find_symbol'
import { coreSimilarity, errorFingerprints, findKnownFix, fixDate, knownFixNote, storedCore } from '@core/memory/fingerprint'
import { coreErrorText, errorKey, ERROR_TAG_PREFIX, LEARN_TAG } from '@core/memory/learn'
import { isHarnessMessage } from '@core/prompts/harness-display'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-12c-'))
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

const put = async (rel: string, text: string): Promise<void> => {
  await mkdir(dirname(join(cwd, rel)), { recursive: true })
  await writeFile(join(cwd, rel), text)
}
const toolCtx = (over: Partial<ToolContext> = {}): ToolContext => ({ cwd, commandTimeoutSec: 20, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, ...over })

// ---------------------------------------------------------------------------
// Baustein 4: gestufte Pruefung - reine Funktionen
// ---------------------------------------------------------------------------
describe('Gestufte Prüfung: Erkennung', () => {
  it('expandVerifyText loest npm-Skripte auf (zwei Ebenen)', async () => {
    await put('package.json', JSON.stringify({ scripts: { build: 'npm run typecheck && vite build', typecheck: 'tsc -p tsconfig.json', test: 'vitest run' } }))
    const v = expandVerifyText(cwd, 'npm run build && npm test')
    expect(v).toContain('tsc -p tsconfig.json')
    expect(v).toContain('vitest run')
  })

  it('testStem und betroffene Tests (gleicher Stamm + Import), JS und Python', async () => {
    expect(testStem('src/rechner.test.ts')).toBe('rechner')
    expect(testStem('tests/test_rechner.py')).toBe('rechner')
    expect(testStem('pkg/rechner_test.go')).toBe('rechner')
    await put('src/rechner.ts', 'export const add = (a: number, b: number) => a + b\n')
    await put('src/rechner.test.ts', "import { add } from './rechner'\n")
    await put('test/nutzung.test.ts', "import { add } from '../src/rechner'\n")
    await put('test/fremd.test.ts', "import { x } from '../src/anderes'\n")
    await put('src/ui/index.ts', 'export {}\n')
    await put('test/ui.test.ts', "import '../src/ui'\n")
    expect(affectedTests(cwd, ['src/rechner.ts'], 'js')).toEqual(['src/rechner.test.ts', 'test/nutzung.test.ts'])
    expect(affectedTests(cwd, ['src/ui/index.ts'], 'js')).toEqual(['test/ui.test.ts'])
    expect(affectedTests(cwd, ['test/fremd.test.ts'], 'js')).toEqual(['test/fremd.test.ts']) // geaenderter Test selbst
    await put('app/rechner.py', 'def add(a, b):\n    return a + b\n')
    await put('tests/test_rechner.py', 'from app.rechner import add\n')
    await put('tests/test_main.py', 'from app import rechner\n')
    await put('tests/test_fremd.py', 'import os\n')
    expect(affectedTests(cwd, ['app/rechner.py'], 'py')).toEqual(['tests/test_main.py', 'tests/test_rechner.py'])
  })

  it('TS-Projekt: Typecheck (tsc) + betroffene Tests (vitest) nur, wenn verify sie ausfuehrt', async () => {
    await put('package.json', JSON.stringify({ scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' } }))
    await put('tsconfig.json', '{}')
    await put('node_modules/typescript/bin/tsc', '')
    await put('node_modules/vitest/vitest.mjs', '')
    await put('src/rechner.ts', 'export const add = 1\n')
    await put('src/rechner.test.ts', "import { add } from './rechner'\n")
    const tiers = detectTiers(cwd, 'npm run build && npm test', ['src/rechner.ts'])
    expect(tiers.map((t) => t.kind)).toEqual(['typecheck', 'tests'])
    expect(tiers[0].command).toBe('node "node_modules/typescript/bin/tsc" --noEmit -p "tsconfig.json" --pretty false')
    expect(tiers[1].command).toBe('node "node_modules/vitest/vitest.mjs" run "src/rechner.test.ts" --passWithNoTests')
    expect(tiers[1].label).toContain('vitest, 1 Datei')
    // verify ohne tsc/vitest -> keine Stufen (Schnellstufe muss Teil des vollen verify sein)
    expect(detectTiers(cwd, 'node check.js', ['src/rechner.ts'])).toEqual([])
    // keine geaenderten Dateien -> keine Stufen
    expect(detectTiers(cwd, 'npm run build && npm test', [])).toEqual([])
    // Werkzeug nicht installiert -> keine Stufe (nie npx/Netz)
    await rm(join(cwd, 'node_modules'), { recursive: true })
    expect(detectTiers(cwd, 'npm run build && npm test', ['src/rechner.ts'])).toEqual([])
  })

  it('Python: Windows "python", Linux "python3"/venv; pytest-Exit 5 gilt als gruen', async () => {
    await put('app/rechner.py', 'x = 1\n')
    await put('tests/test_rechner.py', 'from app.rechner import x\n')
    const win = detectTiers(cwd, 'python -m pytest -q && python -m mypy app', ['app/rechner.py'], true)
    expect(win.map((t) => t.command)).toEqual(['python -m mypy "app/rechner.py"', 'python -m pytest -q "tests/test_rechner.py"'])
    expect(win[1].okExitCodes).toEqual([5])
    const lin = detectTiers(cwd, 'python3 -m pytest -q', ['app/rechner.py'], false)
    expect(lin.map((t) => t.command)).toEqual(['python3 -m pytest -q "tests/test_rechner.py"'])
    await put('.venv/bin/python', '')
    expect(detectTiers(cwd, 'python3 -m pytest -q', ['app/rechner.py'], false)[0].command).toBe('.venv/bin/python -m pytest -q "tests/test_rechner.py"')
  })

  it('Go, Rust und forge.json "tiers" mit {files}', async () => {
    expect(detectTiers(cwd, 'go vet ./... && go test ./...', ['pkg/a/x.go', 'pkg/a/y.go', 'main.go']).map((t) => t.command)).toEqual(['go vet "./pkg/a" "."', 'go test "./pkg/a" "."'])
    await put('Cargo.toml', '[package]\n')
    expect(detectTiers(cwd, 'cargo build && cargo test', ['src/lib.rs']).map((t) => t.command)).toEqual(['cargo check --quiet'])
    await put('forge.json', JSON.stringify({ verify: 'make', tiers: { typecheck: 'clang-tidy {files}', tests: 'ctest -R schnell' } }))
    const t = detectTiers(cwd, 'make', ['src/a.cpp', 'src/b.h'])
    expect(t.map((x) => x.command)).toEqual(['clang-tidy "src/a.cpp" "src/b.h"', 'ctest -R schnell'])
  })
})

describe('Gestufte Prüfung: Ausfuehrung', () => {
  it('erste rote Stufe beendet, Kopfzeile VERIFY ROT (Stufe …); gruen -> VERIFY STUFEN GRÜN', async () => {
    const red = await runTiers([
      { kind: 'typecheck', label: 'Typecheck (fake)', command: `node -e "console.error('a.ts(1,1): error TS1: kaputt');process.exit(2)"` },
      { kind: 'tests', label: 'Tests (fake)', command: `node -e "require('fs').writeFileSync('lief.txt','x')"` }
    ], toolCtx(), 'npm test')
    expect(red.ok).toBe(false)
    expect(red.output.split('\n')[0]).toBe('VERIFY ROT (Stufe 1/2: Typecheck (fake), exit 2)')
    expect(red.output).toContain('error TS1: kaputt')
    expect(red.output).toContain('volle verify (npm test) wurde übersprungen')
    expect(red.failed?.label).toBe('Typecheck (fake)')
    expect(existsSync(join(cwd, 'lief.txt'))).toBe(false)
    const green = await runTiers([
      { kind: 'typecheck', label: 'A', command: 'node -e "0"' },
      { kind: 'tests', label: 'B', command: 'node -e "process.exit(5)"', okExitCodes: [5] }
    ], toolCtx(), 'npm test')
    expect(green.ok).toBe(true)
    expect(green.output.startsWith(`${VERIFY_TIERS_GREEN}: A ✓`)).toBe(true)
    expect(green.output).toContain('B ✓')
    expect(green.ran).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// Agent-Schleife gegen den Mock-Server
// ---------------------------------------------------------------------------
const QUICK = `const fs=require('fs');for(const f of process.argv.slice(2)){if(fs.readFileSync(f,'utf8').includes('BUG')){console.error(f+':1: error: BUG gefunden');process.exit(1)}}console.log('schnell ok')`
const FULL = `const fs=require('fs');fs.appendFileSync('full.log','x');if(fs.readFileSync('a.js','utf8').includes('BUG')){console.error('error: BUG im vollen verify');process.exit(1)}console.log('voll ok')`
const fullRuns = (): number => (existsSync(join(cwd, 'full.log')) ? readFileSync(join(cwd, 'full.log'), 'utf8').length : 0)

let n = 0
async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `t12c-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Schreibe a.js mit einer Funktion add.',
    maxToolRounds: 20,
    commandTimeoutSec: 20,
    maxOutputLines: 80,
    compressThresholdPct: 90,
    verifyCommand: 'node full.js',
    stages: false,
    autoLearn: false,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const msgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const toolOuts = (ev: RunEvent[], name: string) => ev.filter((e) => e.type === 'tool_result' && e.name === name).map((e) => (e as { output: string }).output)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind) as Extract<RunEvent, { type: 'loop_guard' }>[]
const verifies = (ev: RunEvent[]) => ev.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
function expectStablePrefix(): void {
  const sys = JSON.stringify((srv!.requests[0].body.messages as unknown[])[0])
  const tools = JSON.stringify(srv!.requests[0].body.tools)
  // nur Agenten-Anfragen (mit Tool-Liste); der Lernspeicher-Aufruf (learnFromFix) ist eine eigene Anfrage ohne Tools
  for (const r of srv!.requests.filter((x) => x.body.tools)) {
    expect(JSON.stringify((r.body.messages as unknown[])[0])).toBe(sys)
    expect(JSON.stringify(r.body.tools)).toBe(tools)
  }
}
const write = (content: string, path = 'a.js'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const fertig: MockTurn = { content: '## Fertig\n- a.js' }

describe('Gestufte Prüfung (Agent)', () => {
  beforeEach(async () => {
    await put('quick.js', QUICK)
    await put('full.js', FULL)
    await put('forge.json', JSON.stringify({ tiers: { typecheck: 'node quick.js {files}' } }))
  })

  it('Schnellstufe rot -> volles verify uebersprungen; gruen -> volles verify erst beim Abschluss (Auto-Verify)', async () => {
    const ev = await run([write('// BUG\n'), verify, write('module.exports.add = (a, b) => a + b\n'), verify, fertig], { tieredVerify: true })
    const outs = toolOuts(ev, 'verify')
    expect(outs[0].split('\n')[0]).toBe('VERIFY ROT (Stufe 1/1: Typecheck/Lint (forge.json), exit 1)')
    expect(outs[0]).toContain('BUG gefunden')
    expect(outs[1].startsWith(VERIFY_TIERS_GREEN)).toBe(true)
    expect(outs[2].startsWith('VERIFY GRÜN')).toBe(true) // Auto-Verify beim Abschluss = volles verify
    expect(fullRuns()).toBe(1)
    // rote Schnellstufe zaehlt als rotes verify, gruene nicht
    expect(verifies(ev).map((v) => v.ok)).toEqual([false, true])
    expect(guards(ev, 'tiered').map((g) => g.detail)).toEqual([
      expect.stringContaining('Schnellprüfung rot'),
      expect.stringContaining('Schnellprüfung grün')
    ])
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv!.requests).toHaveLength(5)
    expectStablePrefix()
  })

  it('verify ohne weitere Aenderung nach gruener Schnellstufe -> volles verify', async () => {
    const ev = await run([write('module.exports.add = 1\n'), verify, verify, fertig], { tieredVerify: true })
    const outs = toolOuts(ev, 'verify')
    expect(outs.map((o) => o.split('\n')[0].split(':')[0])).toEqual([VERIFY_TIERS_GREEN, 'VERIFY GRÜN'])
    expect(fullRuns()).toBe(1)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('ohne Auto-Verify: Abschluss nach nur gruener Schnellstufe wird mit klarem Stand abgelehnt', async () => {
    const ev = await run([write('module.exports.add = 1\n'), verify, fertig, verify, fertig], { tieredVerify: true, autoVerify: false })
    const reject = msgs(ev).find((m) => m.role === 'user' && m.content.startsWith(HARNESS_REJECT_PREFIX))
    expect(reject?.content).toContain('nur die Schnellprüfung ist grün')
    expect(isHarnessMessage(reject!)).toBe(true)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(fullRuns()).toBe(1)
  })

  it('Schalter aus: verify des Modells ist sofort das volle verify', async () => {
    const ev = await run([write('module.exports.add = 1\n'), verify, fertig])
    expect(toolOuts(ev, 'verify')[0].startsWith('VERIFY GRÜN')).toBe(true)
    expect(guards(ev, 'tiered')).toHaveLength(0)
    expect(fullRuns()).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Baustein 7: Repo-Karte + find_symbol
// ---------------------------------------------------------------------------
describe('Repo-Karte: Symbole aus dem Umriss', () => {
  it('Namen und Arten je Sprache', () => {
    expect(symbolFromSignature('export async function ladeDaten(x: string) {', 'ts')).toEqual({ name: 'ladeDaten', kind: 'function' })
    expect(symbolFromSignature('export default class Spiel {', 'ts')).toEqual({ name: 'Spiel', kind: 'class' })
    expect(symbolFromSignature('export interface Punkt {', 'ts')).toEqual({ name: 'Punkt', kind: 'interface' })
    expect(symbolFromSignature('const rechne = (a: number) => {', 'ts')).toEqual({ name: 'rechne', kind: 'const' })
    expect(symbolFromSignature('  private async speichere(n: number): Promise<void> {', 'ts')).toEqual({ name: 'speichere', kind: 'method' })
    expect(symbolFromSignature('export { a, b }', 'ts')).toBeNull()
    expect(symbolFromSignature('    def zug(self, n):', 'py')).toEqual({ name: 'zug', kind: 'method' })
    expect(symbolFromSignature('def main():', 'py')).toEqual({ name: 'main', kind: 'def' })
    expect(symbolFromSignature('int Brett::setze(int x, int y) {', 'c')).toEqual({ name: 'setze', kind: 'method' })
    expect(symbolFromSignature('class Brett {', 'c')).toEqual({ name: 'Brett', kind: 'class' })
    expect(symbolFromSignature('#include <vector>', 'c')).toBeNull()
    expect(symbolFromSignature('pub fn neu() -> Self {', 'rust')).toEqual({ name: 'neu', kind: 'function' })
    expect(symbolFromSignature('impl Display for Brett {', 'rust')).toEqual({ name: 'Brett', kind: 'impl' })
    expect(symbolFromSignature('func (b *Brett) Setze(x int) {', 'go')).toEqual({ name: 'Setze', kind: 'method' })
    expect(symbolFromSignature('type Brett struct {', 'go')).toEqual({ name: 'Brett', kind: 'struct' })
  })
  it('symbolsOf liefert Datei:Zeile', () => {
    const s = symbolsOf('// Kopf\nexport function a() {\n  return 1\n}\nexport class B {\n  lauf(x: number): void {\n  }\n}\n', 'src/m.ts')
    expect(s.map((x) => `${x.name}@${x.line}:${x.kind}`)).toEqual(['a@2:function', 'B@5:class', 'lauf@6:method'])
    expect(s[0].file).toBe('src/m.ts')
  })
})

describe('Repo-Karte: Index, inkrementell, Karte', () => {
  it('baut einmal, liest danach nur Geaendertes, entfernt Geloeschtes', async () => {
    await put('src/rechner.ts', 'export function add(a: number, b: number) {\n  return a + b\n}\n')
    await put('src/app.ts', "import { add } from './rechner'\nexport class App {\n  start(): void {\n    add(1, 2)\n  }\n}\n")
    await put('node_modules/x/index.ts', 'export function add() {}\n')
    const m = new RepoMap(cwd)
    expect(await m.refresh()).toEqual({ files: 2, parsed: 2 })
    expect(await m.refresh()).toEqual({ files: 2, parsed: 0 })
    expect(m.find('add').map((s) => `${s.file}:${s.line}`)).toEqual(['src/rechner.ts:1'])
    expect(m.find('ADD')).toHaveLength(1) // ohne Gross/Klein, wenn exakt nichts passt
    expect(m.find('App.start').map((s) => s.name)).toEqual(['start'])
    await put('src/rechner.ts', '// neu\nexport function add(a: number, b: number) {\n  return a + b\n}\n')
    m.markDirty('src/rechner.ts')
    expect((await m.refresh()).parsed).toBe(1)
    expect(m.find('add')[0].line).toBe(2)
    await unlink(join(cwd, 'src/app.ts'))
    expect((await m.refresh()).files).toBe(1)
    expect(m.find('App')).toEqual([])
    expect(m.suggest('ad').length).toBe(0) // zu kurz
  })

  it('kompakte Karte: viel benutzte Module zuerst; erst ab REPOMAP_MIN_FILES im Kontext', async () => {
    await put('src/kern.ts', 'export function kernFunktion() {}\nexport class KernKlasse {}\n')
    await put('src/rand.ts', 'export function randFunktion() {}\n')
    for (let i = 0; i < 4; i++) await put(`src/nutzer${i}.ts`, "import { kernFunktion, KernKlasse } from './kern'\nkernFunktion()\n")
    const m = new RepoMap(cwd)
    await m.refresh()
    const lines = m.compactMap().split('\n')
    expect(lines[0]).toBe('- src/kern.ts: kernFunktion, KernKlasse')
    expect(lines.some((l) => l.startsWith('- src/rand.ts'))).toBe(true)
    expect(m.compactMap(30).length).toBeLessThanOrEqual(30)
    expect(repoMapBlock(m, REPOMAP_MIN_FILES)).toBe('')
    expect(repoMapBlock(m, 3)).toContain('Repo-Karte – wichtigste Module (6 Quelldateien')
  })
})

describe('find_symbol (Tool)', () => {
  it('Definition + Verwendungen (ohne Definitionszeile), unbekannt -> aehnliche Namen', async () => {
    await put('src/rechner.ts', 'export function addiere(a: number, b: number) {\n  return a + b\n}\n')
    await put('src/app.ts', "import { addiere } from './rechner'\nconst x = addiere(1, 2)\nconst addiereNicht = 3\n")
    const r = await findSymbolTool.run({ name: 'addiere' }, toolCtx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Definition von „addiere“ (1):')
    expect(r.output).toContain('src/rechner.ts:1: export function addiere(a: number, b: number) {  [function]')
    expect(r.output).toContain('Verwendungen (2):')
    expect(r.output).toContain('src/app.ts:2: const x = addiere(1, 2)')
    expect(r.output).not.toContain('src/rechner.ts:1: export function addiere(a: number, b: number) {\n') // Definition nicht als Verwendung
    const miss = await findSymbolTool.run({ name: 'addier', usages: false }, toolCtx())
    expect(miss.output).toContain('Keine Definition von „addier“')
    expect(miss.output).toContain('Ähnliche Namen: addiere (src/rechner.ts:1)')
    expect((await findSymbolTool.run({ name: '' }, toolCtx())).ok).toBe(false)
  })
})

describe('Repo-Karte (Agent)', () => {
  it('Schalter an: find_symbol in der Tool-Liste (stabil), grosses Projekt -> Karte in der Kontext-Nachricht', async () => {
    for (let i = 0; i < REPOMAP_MIN_FILES; i++) await put(`src/modul${i}.ts`, `export function funktion${i}() {}\n`)
    await put('src/zentral.ts', 'export function zentral() {}\n')
    for (let i = 0; i < 3; i++) await put(`src/modul${i}.ts`, `import { zentral } from './zentral'\nexport function funktion${i}() { zentral() }\n`)
    const ev = await run([{ toolCalls: [{ name: FIND_SYMBOL_TOOL, arguments: { name: 'zentral' } }] }, { content: 'Gefunden.' }], { repoMap: true, mode: 'plan' })
    const names = srv!.requests[0].body.tools!.map((t) => t.function.name)
    expect(names).toContain(FIND_SYMBOL_TOOL)
    const ctxMsg = msgs(ev).find((m) => m.role === 'user' && m.content.includes('Repo-Karte – wichtigste Module'))
    expect(ctxMsg).toBeTruthy()
    expect(isHarnessMessage(ctxMsg!)).toBe(true)
    expect(ctxMsg!.content).toContain('- src/zentral.ts: zentral')
    expect(toolOuts(ev, FIND_SYMBOL_TOOL)[0]).toContain('src/zentral.ts:1: export function zentral() {}')
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    expectStablePrefix()
  })
  it('Schalter aus bzw. kleines Projekt: find_symbol meldet sich als aus, keine Karte', async () => {
    await put('src/a.ts', 'export function a() {}\n')
    let ev = await run([{ toolCalls: [{ name: FIND_SYMBOL_TOOL, arguments: { name: 'a' } }] }, { content: 'ok' }], { mode: 'plan' })
    expect(srv!.requests[0].body.tools!.map((t) => t.function.name)).toContain(FIND_SYMBOL_TOOL) // Welle 72: Liste immer gleich
    expect(toolOuts(ev, FIND_SYMBOL_TOOL)[0]).toContain('find_symbol ist aus: Einstellungen → Wissen & Werkzeuge')
    expect(msgs(ev).some((m) => m.role === 'user' && m.content.includes('Repo-Karte'))).toBe(false)
    await srv!.close()
    ev = await run([{ content: 'ok' }], { mode: 'plan', repoMap: true })
    expect(srv!.requests[0].body.tools!.map((t) => t.function.name)).toContain(FIND_SYMBOL_TOOL)
    expect(msgs(ev).some((m) => m.content.includes('Repo-Karte'))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Baustein 8: Fehler-Fingerabdruck -> bekannte Loesung
// ---------------------------------------------------------------------------
const RED_A = "VERIFY ROT (exit 1)\n$ g++ main.cpp\nC:/proj/src/brett.cpp:147:12: error: 'class std::initializer_list<int>' has no member named 'empty'\n"
const RED_B = "VERIFY ROT (exit 1)\n/home/x/anders/src/feld.cpp:9:3: error: 'class std::initializer_list<int>' has no member named 'empty'\n"

function point(over: Partial<MemoryPoint>): MemoryPoint {
  return { id: 'p1', title: 'initializer_list hat kein empty()', body: 'std::initializer_list hat kein empty() – size()==0 verwenden.\nFehlerkern: -', tags: ['c++', 'g++', LEARN_TAG], links: [], project: null, createdAt: 0, updatedAt: new Date(2026, 9, 3, 12).getTime(), uses: 0, ...over }
}
function fakeMemory(points: MemoryPoint[]): MemoryApi {
  return { recall: () => [], remember: (i) => point({ id: 'neu', title: i.title, body: i.body, tags: i.tags ?? [] }), list: () => points }
}

describe('Fehler-Fingerabdruck (rein)', () => {
  it('ohne Pfade/Zeilen: gleicher Fehler an anderer Stelle -> gleicher Fingerabdruck, erster = Lernspeicher-Schluessel', () => {
    const a = errorFingerprints(RED_A)
    const b = errorFingerprints(RED_B)
    expect(a[0].core).toBe(b[0].core)
    expect(a[0].key).toBe(errorKey(RED_A))
    expect(a[0].core).toBe(coreErrorText(RED_A))
    expect(a[0].core).not.toMatch(/147|brett|proj/)
    const multi = errorFingerprints('x.ts(1,2): error TS2322: Type string is not assignable to type number\ny.ts(5,1): error TS2304: Cannot find name foo\n')
    expect(multi).toHaveLength(2)
    expect(errorFingerprints('VERIFY GRÜN\nok')).toEqual([])
  })
  it('exakt ueber Tag, sonst aehnlicher Fehlerkern; schon gezeigte Punkte werden uebersprungen', () => {
    const exact = point({ id: 'e', tags: [LEARN_TAG, ERROR_TAG_PREFIX + errorKey(RED_A)] })
    expect(findKnownFix(fakeMemory([exact]), RED_B, null)).toMatchObject({ exact: true, point: { id: 'e' } })
    expect(findKnownFix(fakeMemory([exact]), RED_B, null, new Set(['e']))).toBeNull()
    const similar = point({ id: 's', body: `Regel.\nFehlerkern: ${coreErrorText(RED_A).replace("'empty'", "'front'")}` })
    expect(coreSimilarity(storedCore(similar), coreErrorText(RED_A))).toBeGreaterThanOrEqual(0.75)
    expect(findKnownFix(fakeMemory([similar]), RED_A, null)).toMatchObject({ exact: false, point: { id: 's' } })
    const fremd = point({ id: 'f', body: 'Regel.\nFehlerkern: undefined reference to vtable for fenster' })
    expect(findKnownFix(fakeMemory([fremd]), RED_A, null)).toBeNull()
    // nur gelernte Fixes (Tag compiler) zaehlen; ohne list() kein Treffer
    expect(findKnownFix(fakeMemory([{ ...exact, tags: [ERROR_TAG_PREFIX + errorKey(RED_A)] }]), RED_A, null)).toBeNull()
    expect(findKnownFix({ recall: () => [], remember: () => exact }, RED_A, null)).toBeNull()
  })
  it('Hinweistext mit Datum und Regel, ohne Fehlerkern-Zeile', () => {
    const p = point({ body: 'Nimm size()==0.\nFehlerkern: xyz' })
    const t = knownFixNote({ point: p, exact: true, fingerprint: 'abc' })
    expect(t.startsWith(`${HARNESS_KNOWN_FIX_PREFIX}: Derselbe Fehler („abc“) wurde am 03.10.2026`)).toBe(true)
    expect(t).toContain('Gelernte Lösung: Nimm size()==0.')
    expect(t).not.toContain('Fehlerkern')
    expect(fixDate(new Date(2026, 0, 5).getTime())).toBe('05.01.2026')
  })
})

describe('Bekannte Lösung (Agent)', () => {
  const VERIFY_EMPTY = `node -e "const s=require('fs').readFileSync('brett.cpp','utf8');if(s.includes('.empty()')){console.error('src/brett.cpp:3:9: error: \\'class std::initializer_list<int>\\' has no member named \\'empty\\'');process.exit(1)}console.log('ok')"`
  it('verify rot mit bekanntem Fingerabdruck -> Hinweis nach dem roten verify, je Punkt nur einmal', async () => {
    await put('brett.cpp', 'int main() {}\n')
    // Fingerabdruck wie ihn der Lernspeicher speichern wuerde (aus einer erfundenen frueheren Ausgabe)
    const p = point({ id: 'k1', tags: ['c++', LEARN_TAG, ERROR_TAG_PREFIX + errorKey(RED_A)] })
    const ev = await run([
      write('int f(std::initializer_list<int> l) { return l.empty(); }\n', 'brett.cpp'),
      verify,
      write('int f(std::initializer_list<int> l) { return l.empty() ? 0 : 1; }\n', 'brett.cpp'),
      verify,
      write('#include <initializer_list>\nint f(std::initializer_list<int> l) { return l.size() == 0; }\n', 'brett.cpp'), // Welle 17: muss kompilieren (Riegel)
      verify,
      { content: 'KEINE' }, // learnFromFix nach rot -> gruen
      { content: '## Fertig' }
    ], { knownFixes: true, memory: fakeMemory([p]), verifyCommand: VERIFY_EMPTY, userInput: 'Baue brett.cpp.' })
    const hints = msgs(ev).filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_KNOWN_FIX_PREFIX))
    expect(hints).toHaveLength(1)
    expect(hints[0].content).toContain('Derselbe Fehler')
    expect(hints[0].content).toContain('size()==0 verwenden')
    expect(isHarnessMessage(hints[0])).toBe(true)
    expect(guards(ev, 'known_fix')).toEqual([expect.objectContaining({ detail: 'initializer_list hat kein empty()' })])
    // Hinweis steht direkt nach dem roten verify in der naechsten Anfrage (Welle 20: an das verify-Ergebnis angehaengt)
    const second = srv!.requests[2].body.messages as { role: string; content: string }[]
    expect(second.some((m) => m.role === 'tool' && String(m.content).startsWith('VERIFY ROT') && String(m.content).includes(`\n\n${HARNESS_KNOWN_FIX_PREFIX}`))).toBe(true)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expectStablePrefix()
  })
  it('Schalter aus: kein Hinweis', async () => {
    await put('brett.cpp', 'int main() {}\n')
    const p = point({ id: 'k1', tags: [LEARN_TAG, ERROR_TAG_PREFIX + errorKey(RED_A)] })
    const ev = await run([
      write('int f(std::initializer_list<int> l) { return l.empty(); }\n', 'brett.cpp'), verify,
      write('int f(std::initializer_list<int> l) { return l.size() == 0; }\n', 'brett.cpp'), verify,
      { content: 'KEINE' }, { content: '## Fertig' }
    ], { memory: fakeMemory([p]), verifyCommand: VERIFY_EMPTY })
    expect(msgs(ev).some((m) => m.content.startsWith(HARNESS_KNOWN_FIX_PREFIX))).toBe(false)
    expect(guards(ev, 'known_fix')).toHaveLength(0)
  })
})

describe('Einstellungen Welle 12c', () => {
  it('Standard an', () => {
    const s = SettingsSchema.parse({})
    expect(s.agent.tieredVerify).toBe(true)
    expect(s.agent.repoMap).toBe(true)
    expect(s.agent.knownFixes).toBe(true)
  })
  it('forge.json tiers wird gelesen (zod)', async () => {
    await put('forge.json', JSON.stringify({ verify: 'make', tiers: { typecheck: 'x {files}' } }))
    expect(readForgeConfig(cwd)?.tiers).toEqual({ typecheck: 'x {files}' })
  })
})
