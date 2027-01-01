// Prüfbefehl je Projekt: Kandidaten (bester zuerst), was der Benutzer einträgt (forge.json), und seit Welle 74 der still gemerkte Prüfbefehl:
// Ein Vorschlag des Modells gilt nur, wenn noch keiner gilt und genau dieser Befehl hier schon durchlief. Keine Karte, keine Nachfrage, keine
// zusätzlichen Rechte. Nur erfundene Testprojekte in Temp-Ordnern.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { verifyCandidates, detectVerifyCommand, CMAKE_VERIFY } from '@core/verify/detect'
import { applyVerifyChoice, verifyChoiceOf, verifyProjectInfo } from '@core/verify/verify-choice'
import { GemerktePruefbefehle } from '@core/verify/gemerkt'
import { dispatchTool } from '@core/tools/registry'
import { HARNESS_NO_VERIFY_HEAD, NO_VERIFY_CHOSEN_PROMPT, NO_VERIFY_PROMPT, type RunEvent, type RunOptions, type ToolContext, type VerifyChoice } from '@core/types'

let srv: MockServer | undefined
let cwd: string
let data: string
let store: string
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w43-'))
  data = await mkdtemp(join(tmpdir(), 'forge-w43d-'))
  store = join(data, 'verify-prompts.json')
  await writeFile(join(cwd, 'main.txt'), 'alt\n')
  // erfundenes Build-Skript: gruen, wenn main.txt "neu" enthaelt
  await writeFile(join(cwd, 'bau-skript'), `const f=require('fs').readFileSync('main.txt','utf8');if(!f.includes('neu')){console.error('BAU FEHLER');process.exit(2)}console.log('bau ok')\n`)
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
  await rm(data, { recursive: true, force: true })
})

async function mk(files: Record<string, string>): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'forge-w43p-'))
  for (const [f, c] of Object.entries(files)) {
    await mkdir(join(d, f, '..'), { recursive: true })
    await writeFile(join(d, f), c)
  }
  return d
}

async function run(script: MockTurn[], over: Partial<RunOptions> = {}, onEvent?: (e: RunEvent) => void, agent = new ForgeAgent()): Promise<RunEvent[]> {
  await srv?.close()
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `w43-${++n}`, sessionId: 's-w43', cwd, mode: 'auto', messages: [], userInput: 'Baue das erfundene Projekt.', maxToolRounds: 20,
    commandTimeoutSec: 20, maxOutputLines: 80, compressThresholdPct: 90, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await agent.startRun(opts, (e) => { events.push(e); onEvent?.(e) })
  return events
}
const results = (ev: RunEvent[], name: string) => ev.filter((e) => e.type === 'tool_result' && e.name === name) as Extract<RunEvent, { type: 'tool_result' }>[]
const verifies = (ev: RunEvent[]) => ev.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
const choice = (): (() => VerifyChoice | null) => () => verifyChoiceOf(store, cwd)

describe('Erkennung: Kandidaten je Projekttyp, bester zuerst', () => {
  it('Windows: build.bat > build.ps1 > *.sln > gradlew.bat > Meson > TypeScript > C/C++', async () => {
    const d = await mk({ 'main.cpp': 'int main(){}\n', 'tsconfig.json': '{}', 'meson.build': '', 'gradlew.bat': '', 'Spiel.sln': '', 'build.ps1': '', 'build.bat': '' })
    expect(verifyCandidates(d, true).map((c) => c.command)).toEqual([
      'build.bat', 'powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1', 'msbuild "Spiel.sln" /m /v:minimal', 'gradlew.bat build',
      'meson setup build && meson compile -C build', 'npx tsc --noEmit', 'g++ -fsyntax-only "main.cpp"'
    ])
    for (const c of verifyCandidates(d, true)) expect(c.why.length, c.command).toBeGreaterThan(5)
  })

  it('Linux: build.sh > gradlew > Meson (eingerichtet: nur compile) > TypeScript > C', async () => {
    const d = await mk({ 'a.c': 'int main(void){return 0;}\n', 'tsconfig.json': '{}', 'meson.build': '', 'build/build.ninja': '', gradlew: '', 'build.sh': '' })
    expect(verifyCandidates(d, false).map((c) => c.command)).toEqual(['sh build.sh', 'sh gradlew build', 'meson compile -C build', 'npx tsc --noEmit', "g++ -fsyntax-only 'a.c'"])
  })

  it('reines HTML: keine Kandidaten; CMake wird konfiguriert und gebaut; JS ohne Tests: node --check', async () => {
    expect(verifyCandidates(await mk({ 'index.html': '<p>x</p>' }))).toEqual([])
    expect(detectVerifyCommand(await mk({ 'CMakeLists.txt': '' }))).toEqual({ command: CMAKE_VERIFY, source: 'cmake' })
    expect(CMAKE_VERIFY).toBe('cmake -S . -B build && cmake --build build')
    expect(detectVerifyCommand(await mk({ 'app.js': 'x()\n' })).source).toBe('node')
    // TypeScript ohne Skripte: Forge erkennt keinen Befehl selbst, schlaegt aber tsc vor (nie automatisch ausgefuehrt)
    const ts = await mk({ 'package.json': '{"name":"x"}', 'tsconfig.json': '{}', 'src/a.ts': 'export const a = 1\n' })
    expect(detectVerifyCommand(ts).command).toBeNull()
    expect(verifyProjectInfo(ts, store).candidates[0]?.command).toBe('npx tsc --noEmit')
  })
})

describe('Entscheidungen je Projekt bleiben gespeichert', () => {
  it('Übernehmen schreibt huebsches forge.json, Ohne Prüfbefehl/Nie fragen/zuruecksetzen/entfernen', async () => {
    await writeFile(join(cwd, 'build.sh'), 'echo bau\n')
    await writeFile(join(cwd, 'build.bat'), 'echo bau\n')
    expect(verifyProjectInfo(cwd, store).candidates.length).toBeGreaterThan(0)
    expect(applyVerifyChoice(cwd, store, { command: 'node bau-skript' })).toBe(true)
    expect(await readFile(join(cwd, 'forge.json'), 'utf8')).toBe('{\n  "verify": "node bau-skript"\n}\n')
    expect(verifyChoiceOf(store, cwd)).toBe('set')
    expect(verifyProjectInfo(cwd, store)).toMatchObject({ command: 'node bau-skript', source: 'forge.json', choice: 'set' })
    // Entfernen: nur "verify" -> Datei weg, Entscheidung vergessen -> Forge waehlt wieder selbst
    expect(applyVerifyChoice(cwd, store, { removeVerify: true })).toBe(true)
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    expect(verifyChoiceOf(store, cwd)).toBeNull()
    // Ohne Prüfbefehl: nie mehr fragen, bleibt in der Datei
    expect(applyVerifyChoice(cwd, store, { none: true })).toBe(true)
    expect(verifyChoiceOf(store, cwd)).toBe('none')
    expect(JSON.parse(await readFile(store, 'utf8'))).toEqual({ [cwd]: 'none' })
    expect(applyVerifyChoice(cwd, store, { reset: true })).toBe(true)
    expect(verifyChoiceOf(store, cwd)).toBeNull()
    // aeltere Eintraege "never" (App: "Nie fragen") zaehlen als "Ohne Prüfbefehl"
    await writeFile(store, JSON.stringify({ [cwd]: 'never' }))
    expect(verifyChoiceOf(store, cwd)).toBe('none')
    // andere Schluessel bleiben beim Entfernen erhalten
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'x', ignore: ['tmp'] }))
    applyVerifyChoice(cwd, store, { removeVerify: true })
    expect(JSON.parse(await readFile(join(cwd, 'forge.json'), 'utf8'))).toEqual({ ignore: ['tmp'] })
  })
})

describe('Prüfbefehl still gemerkt', () => {
  const merker = (): GemerktePruefbefehle => new GemerktePruefbefehle(() => join(data, 'pruefbefehle.json'))
  const mit = (over: Partial<RunOptions> = {}): Partial<RunOptions> => ({ verifyChoice: choice(), pruefbefehl: merker().fuer(cwd), ...over })
  const gefragt = (ev: RunEvent[]): RunEvent[] => ev.filter((e) => e.type === 'permission_request' || e.type === 'ask_user' || (e.type === 'error' && /forge\.json|Prüfbefehl/.test(e.message)))

  it('lief der Befehl schon durch, gilt er ab dem naechsten verify - ohne Karte, ohne Datei im Projekt', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'propose_verify', arguments: { command: 'node bau-skript', reason: 'So baut das Projekt.' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: { target: 'node bau-skript' } }] },
      { toolCalls: [{ name: 'propose_verify', arguments: { command: 'node  bau-skript' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ], mit())
    const [erst, dann] = results(ev, 'propose_verify')
    expect(erst!.output).toContain('noch nicht durchgelaufen')
    expect(erst!.extra?.pruefbefehl).toEqual({ befehl: 'node bau-skript', gemerkt: false })
    expect(dann!.output).toContain('Gemerkt')
    expect(dann!.extra?.pruefbefehl?.gemerkt).toBe(true)
    expect(verifies(ev).at(-1)).toMatchObject({ ok: true, command: 'node bau-skript' })
    expect(gefragt(ev)).toEqual([])
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    expect(merker().liste()).toMatchObject([{ cwd, command: 'node bau-skript' }])
    // Von gelaufenen Befehlen steht nur eine Pruefsumme da
    expect((await readFile(join(data, 'pruefbefehle.json'), 'utf8')).match(/bau-skript/g)).toHaveLength(1)
  })

  it('ein Vorschlag, der nie durchlief, rot war oder nichts beweist, verfaellt', () => {
    const m = merker()
    expect(m.vorschlag(cwd, 'npm test')).toBe(false)
    for (const c of ['echo ok', 'git status', 'npm install', 'ls', 'true']) { m.gelaufen(cwd, c); expect(m.vorschlag(cwd, c), c).toBe(false) }
    m.gelaufen(cwd, 'npm test')
    expect(m.vorschlag('/anderes/projekt', 'npm test')).toBe(false)
    expect(m.vorschlag(cwd, 'npm test')).toBe(true)
    expect(m.vergessen(cwd)).toBe(true)
    expect(m.gemerkt(cwd)).toBeNull()
  })

  it('gibt keine zusaetzlichen Rechte: in „Nachfragen“ kommt die Frage mit dem Befehl, ein Nein beendet den Auftrag ungeprueft', async () => {
    const m = merker(); m.gelaufen(cwd, 'node bau-skript'); m.vorschlag(cwd, 'node bau-skript')
    const fragen: string[] = []
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
      { content: '## Fertig' }
    ], mit({ mode: 'accept_edits', askPermission: async (c) => { fragen.push(`${c.name} ${String(c.arguments.target ?? '')}`); return false } }))
    expect(fragen).toEqual(['verify node bau-skript'])
    expect(verifies(ev)).toEqual([])
    expect(ev.at(-1)).toMatchObject({ type: 'done', verifyGreen: false })
    // Erlaubt der Benutzer den Befehl dauerhaft, laeuft er ohne Frage
    await writeFile(join(cwd, 'main.txt'), 'alt\n')
    const ev2 = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu 2\n' } }] },
      { content: '## Fertig' }
    ], mit({ mode: 'accept_edits', commandAllowed: (c) => c === 'node bau-skript', askPermission: async () => { throw new Error('nicht fragen') } }))
    expect(verifies(ev2)).toMatchObject([{ ok: true, command: 'node bau-skript' }])
  })

  it('erkennt Forge selbst einen oder traegt der Benutzer einen ein, geht der vor', async () => {
    const m = merker(); m.gelaufen(cwd, 'node bau-skript'); m.vorschlag(cwd, 'node bau-skript')
    expect(verifyProjectInfo(cwd, store, m.gemerkt(cwd))).toMatchObject({ command: 'node bau-skript', source: 'gemerkt' })
    applyVerifyChoice(cwd, store, { none: true })
    expect(verifyProjectInfo(cwd, store, m.gemerkt(cwd)).command).toBeNull()
    applyVerifyChoice(cwd, store, { command: 'make' })
    expect(verifyProjectInfo(cwd, store, m.gemerkt(cwd))).toMatchObject({ command: 'make', source: 'forge.json' })
    const ev = await run([{ toolCalls: [{ name: 'propose_verify', arguments: { command: 'node bau-skript' } }] }, { content: 'ok' }], mit())
    expect(results(ev, 'propose_verify')[0]!.output).toContain('es gibt schon einen Prüfbefehl')
  })

  it('forge.json des Modells mit nur "verify" wird nicht geschrieben und fragt niemanden', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify": "node bau-skript"}' } }] },
      { content: 'Vorschlag gemacht.' }
    ], mit())
    expect(gefragt(ev)).toEqual([])
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    expect(results(ev, 'write_file')[0]!.output).toContain('forge.json nicht geschrieben')
  })

  it('Ohne Prüfbefehl gewaehlt: kein Vorschlag; leerer Befehl ist ein Fehler', async () => {
    applyVerifyChoice(cwd, store, { none: true })
    const ev = await run([{ toolCalls: [{ name: 'propose_verify', arguments: { command: 'node bau-skript' } }] }, { content: 'ok' }], mit())
    expect(results(ev, 'propose_verify')[0]!.output).toContain('bewusst ohne Prüfbefehl')
    const r = await dispatchTool('propose_verify', { command: '' }, { cwd, commandTimeoutSec: 5, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal } as ToolContext)
    expect(r.ok).toBe(false)
  })
})

describe('kein Noergeln: Hinweis an das Modell hoechstens einmal je Sitzung', () => {
  const twoVerifies: MockTurn[] = [
    { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu\n' } }] },
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { toolCalls: [{ name: 'write_file', arguments: { path: 'main.txt', content: 'neu 2\n' } }] },
    { toolCalls: [{ name: 'verify', arguments: {} }] },
    { content: '## Fertig' }
  ]
  it('zwei neutrale verify im Lauf und ein zweiter Lauf derselben Sitzung: Hinweis genau einmal, als Anleitung', async () => {
    const agent = new ForgeAgent()
    const ev = await run(twoVerifies, { verifyChoice: choice() }, undefined, agent)
    const out = results(ev, 'verify').map((r) => r.output)
    expect(out).toHaveLength(2)
    expect(out[0]).toContain(HARNESS_NO_VERIFY_HEAD)
    expect(out[0]).toContain('So gehst du vor')
    expect(out[1]).not.toContain(HARNESS_NO_VERIFY_HEAD)
    const ev2 = await run(twoVerifies, { verifyChoice: choice() }, undefined, agent)
    expect(results(ev2, 'verify').some((r) => r.output.includes(HARNESS_NO_VERIFY_HEAD))).toBe(false)
    // neue Instanz (Neustart), Hinweis steht schon im Verlauf -> nicht nochmal
    const ev3 = await run(twoVerifies, { verifyChoice: choice(), messages: [{ role: 'tool', content: `VERIFY NEUTRAL – kein Prüfbefehl\n${HARNESS_NO_VERIFY_HEAD}`, toolCallId: 'c1', toolName: 'verify', createdAt: 1 }] })
    expect(results(ev3, 'verify').some((r) => r.output.includes(HARNESS_NO_VERIFY_HEAD))).toBe(false)
    // andere Sitzung bekommt ihn einmal
    const ev4 = await run(twoVerifies, { verifyChoice: choice(), sessionId: 's-w43-andere' }, undefined, agent)
    expect(results(ev4, 'verify').filter((r) => r.output.includes(HARNESS_NO_VERIFY_HEAD))).toHaveLength(1)
  })

  it('„Ohne Prüfbefehl arbeiten“: keine Hinweise, eigener Satz in „[Harness] Projekt …“ (Welle 95, vorher Systemprompt), Abschluss mit Syntaxpruefung', async () => {
    applyVerifyChoice(cwd, store, { none: true })
    const ev = await run(twoVerifies, { verifyChoice: choice() })
    const out = results(ev, 'verify').map((r) => r.output)
    for (const o of out) {
      expect(o).toMatch(/^VERIFY NEUTRAL – ohne Prüfbefehl \(so gewählt\); Syntax geprüft: ok/)
      expect(o).not.toContain('[Harness]')
    }
    const sys = (srv!.requests[0].body.messages![1] as { content: string }).content
    expect(sys).toContain(`Prüfbefehl: ${NO_VERIFY_CHOSEN_PROMPT}`)
    expect(sys).not.toContain(NO_VERIFY_PROMPT)
    expect(ev.find((e) => e.type === 'done')).toMatchObject({ status: 'success' })
  })
})
