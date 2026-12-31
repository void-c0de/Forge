// Lernspeicher. Welle 85: nach rot -> Aenderung -> gruen leitet Forge keine Regel mehr ab (kein Zusatzaufruf); geblieben sind
// Fehlerkern, Fingerabdruck und Projektart.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, hashLines, coreErrorText, errorKey, detectProjectKind } from '@core/index'
import { MemoryStore } from '@core/memory/store'
import type { RunEvent, RunOptions } from '@core/types'

let srv: MockServer
let cwd: string
let memDir: string
let mem: MemoryStore
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-learn-'))
  memDir = await mkdtemp(join(tmpdir(), 'forge-learn-mem-'))
  mem = new MemoryStore(() => memDir)
  await writeFile(join(cwd, 'package.json'), '{}')
  await writeFile(join(cwd, 'a.ts'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
  await rm(memDir, { recursive: true, force: true })
})

const VERIFY = `node -e "const f=require('fs').readFileSync('a.ts','utf8');if(!f.includes('drei')){console.error('error TS2304: Cannot find name drei');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `ln-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Fehler beheben.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 40,
    verifyCommand: VERIFY,
    memory: mem,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0.7, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}

const fixScript = (rule: string): MockTurn[] => [
  { toolCalls: [{ name: 'verify', arguments: {} }] }, // rot
  { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.ts', start_line: 2, end_line: 2, expected_hash: hashLines(['zwei']), new_content: 'zwei\ndrei' } }] },
  { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
  { content: '## Fertig\n- Geändert: a.ts\n- Prüfbefehl: grün\n- Ergebnis: ok' },
  { content: rule } // Zusatzaufruf erst nach der Rundenschleife (belegt den Cache-Platz nicht mitten im Lauf)
]

describe('Lernspeicher', () => {
  it('Welle 85: nach rot -> fix -> gruen leitet Forge nichts mehr ab - kein Zusatzaufruf, kein Eintrag, nur die Tatsache „behoben“', async () => {
    const events = await run(fixScript('Regel: "wird nie abgefragt"'))
    const done = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('success')
    expect(srv.remaining()).toBe(1) // die vorbereitete Lern-Antwort wird nicht mehr abgeholt
    expect(srv.requests).toHaveLength(4)
    expect(events.some((e) => e.type === 'memory')).toBe(false)
    expect(mem.list()).toHaveLength(0)
    const behoben = events.filter((e) => e.type === 'behoben') as Extract<RunEvent, { type: 'behoben' }>[]
    expect(behoben).toHaveLength(1)
    expect(behoben[0].meldung).toBe('error ts2304: cannot find name drei')
    expect(behoben[0].key).toMatch(/^[0-9a-f]{8,}$/)
    expect(behoben[0].dateien).toEqual(['a.ts'])
  })

  it('lernt nicht, wenn verify von Anfang an gruen ist', async () => {
    await writeFile(join(cwd, 'a.ts'), 'eins\nzwei\ndrei\n')
    const events = await run([
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.ts', start_line: 1, end_line: 1, expected_hash: hashLines(['eins']), new_content: 'eins!' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Prüfbefehl: grün' }
    ])
    const done = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('success')
    expect(srv.remaining()).toBe(0)
    expect(srv.requests).toHaveLength(3)
    expect(mem.list()).toHaveLength(0)
    expect(events.some((e) => e.type === 'memory')).toBe(false)
  })

  it('Welle 85: früher Gelerntes steht nur als Zahl im Überblick (nachlesbar über die Suche), Systemprompt bleibt statisch', async () => {
    mem.remember({ title: 'initializer_list hat kein empty()', body: 'size()==0 verwenden.', tags: ['c++', 'g++', 'compiler'] })
    mem.remember({ title: 'Bezeichner deklarieren', body: 'TS2304 vermeiden.', tags: ['typescript', 'node', 'compiler'] })
    for (let i = 0; i < 5; i++) mem.remember({ title: `Node-Regel ${i} Modulexport`, body: 'module.exports beachten.', tags: ['typescript', 'node', 'compiler'] })
    await run([{ content: 'Alles klar.' }], { userInput: 'Bitte Projekt bauen.' })
    // KV-Cache: Gedaechtnis-Regeln stehen in der Harness-Kontext-Nachricht hinter der Aufgabe, nicht im Systemprompt
    const msgs = srv.requests[0].body.messages as { role: string; content: string }[]
    const system = String(msgs[0].content)
    expect(system).not.toContain('Bezeichner deklarieren')
    const ctxMsg = msgs.find((m) => m.role === 'user' && m.content.startsWith('[Harness] Kontext für diesen Lauf'))
    expect(ctxMsg).toBeDefined()
    expect(ctxMsg!.content).toContain('7 früher gelernte Fehlerlösungen, nur über die Suche: search_docs source="gedächtnis"')
    expect(ctxMsg!.content).not.toContain('Bezeichner deklarieren')
    expect(ctxMsg!.content).not.toContain('initializer_list')
  })

  it('Hilfsfunktionen: Kern-Fehlertext, Schluessel, Regel saeubern, Projektart', async () => {
    const out = 'VERIFY ROT (exit 1)\n$ g++ main.cpp\nC:\\proj\\src\\main.cpp:12:5: error: \'class std::initializer_list<int>\' has no member named \'empty\'\n'
    expect(coreErrorText(out)).toBe("error: 'class std::initializer_list<int>' has no member named 'empty'")
    expect(errorKey(out)).toBe(errorKey(out.replace('main.cpp:12:5', 'other.cpp:99:1')))
    const cpp = await mkdtemp(join(tmpdir(), 'forge-kind-'))
    await mkdir(join(cpp, 'src'))
    await writeFile(join(cpp, 'src', 'main.cpp'), '')
    await writeFile(join(cpp, 'src', 'util.hpp'), '')
    await writeFile(join(cpp, 'hidden_test.py'), '')
    expect(detectProjectKind(cpp, 'python cpp_harness.py')).toEqual({ language: 'c++', projectType: 'g++' })
    expect(detectProjectKind(cwd, 'npm test')).toEqual({ language: 'typescript', projectType: 'node' })
    await rm(cpp, { recursive: true, force: true })
  })
})
