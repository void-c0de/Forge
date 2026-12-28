// Lernspeicher: verify rot -> Aenderung -> verify gruen => Regel ableiten (Mock liefert sie), Dedup, Recall, kein Lernen bei gruen.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, hashLines, coreErrorText, errorKey, cleanRule, detectProjectKind, ERROR_TAG_PREFIX } from '@core/index'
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
  it('leitet nach rot -> fix -> gruen eine Regel ab und merkt sie (Tags Sprache/Projekttyp/compiler)', async () => {
    const events = await run(fixScript('Regel: "Namen vor Verwendung deklarieren; TS2304 heißt, ein Bezeichner ist unbekannt."'))
    const done = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.status).toBe('success')
    expect(srv.remaining()).toBe(0)
    const memEv = events.filter((e) => e.type === 'memory') as Extract<RunEvent, { type: 'memory' }>[]
    expect(memEv).toHaveLength(1)
    const points = mem.list()
    expect(points).toHaveLength(1)
    expect(points[0].title).toBe('Namen vor Verwendung deklarieren; TS2304 heißt, ein Bezeichner ist unbekannt')
    expect(points[0].tags).toEqual(expect.arrayContaining(['typescript', 'node', 'compiler']))
    expect(points[0].tags.some((t) => t.startsWith(ERROR_TAG_PREFIX))).toBe(true)
    expect(points[0].body).toContain('Fehlerkern: error ts2304: cannot find name drei')
    // Zusatzaufruf: Temperatur 0, max. 400 Token, nicht gestreamt, gleiche Tools mit tool_choice none, ohne Denkphase
    const learnReq = srv.requests[4].body
    expect(learnReq.temperature).toBe(0)
    expect(learnReq.max_tokens).toBe(400)
    expect(learnReq.chat_template_kwargs).toMatchObject({ enable_thinking: false })
    expect(learnReq.stream).toBe(false)
    // Bewusst geaendert (KV-Cache, --parallel 1): Lernaufruf = Fortsetzung der Unterhaltung mit DERSELBEN Tool-Liste und
    // tool_choice "none" statt eigenem Prompt ohne Tools (der ueberschrieb den einzigen Cache-Platz -> naechste Nachricht 0 % Cache)
    expect(learnReq.tools).toEqual(srv.requests[0].body.tools)
    expect(learnReq.tool_choice).toBe('auto') // Welle 73: Engine der Attrappe unbekannt
    expect(String((learnReq.messages as { content: string }[]).at(-1)!.content)).toContain('Cannot find name drei')
    expect(String((learnReq.messages as { content: string }[]).at(-1)!.content)).toContain('a.ts Zeilen 2-2')
  })

  it('fuehrt doppelte Regeln zusammen (gleicher Kern-Fehlertext) und schreibt nicht KEINE-Antworten', async () => {
    await run(fixScript('Bezeichner deklarieren, bevor sie verwendet werden.'))
    expect(mem.list()).toHaveLength(1)
    await srv.close()
    await writeFile(join(cwd, 'a.ts'), 'eins\nzwei\n')
    await run(fixScript('Unbekannte Namen (TS2304) zuerst importieren oder deklarieren.'))
    const points = mem.list()
    expect(points).toHaveLength(1)
    expect(points[0].title).toBe('Bezeichner deklarieren, bevor sie verwendet werden')
    expect(points[0].body).toContain('Unbekannte Namen (TS2304)')
    await srv.close()
    await writeFile(join(cwd, 'a.ts'), 'eins\nzwei\n')
    const events = await run(fixScript('KEINE'))
    expect(mem.list()).toHaveLength(1)
    expect(events.some((e) => e.type === 'memory')).toBe(false)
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

  it('ruft passende Regeln nach Projekttyp in die Kontext-Nachricht (max. 10), Systemprompt bleibt statisch', async () => {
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
    expect(ctxMsg!.content).toContain('Bezeichner deklarieren')
    expect(ctxMsg!.content).not.toContain('initializer_list')
    expect((ctxMsg!.content.match(/^- /gm) ?? []).length).toBeLessThanOrEqual(10)
  })

  it('Hilfsfunktionen: Kern-Fehlertext, Schluessel, Regel saeubern, Projektart', async () => {
    const out = 'VERIFY ROT (exit 1)\n$ g++ main.cpp\nC:\\proj\\src\\main.cpp:12:5: error: \'class std::initializer_list<int>\' has no member named \'empty\'\n'
    expect(coreErrorText(out)).toBe("error: 'class std::initializer_list<int>' has no member named 'empty'")
    expect(errorKey(out)).toBe(errorKey(out.replace('main.cpp:12:5', 'other.cpp:99:1')))
    expect(cleanRule('<think>hm</think>\nRegel: "Erster Satz. Zweiter Satz. Dritter Satz."')).toBe('Erster Satz. Zweiter Satz.')
    expect(cleanRule('KEINE')).toBeNull()
    expect(cleanRule('In C:\\Users\\anna\\proj\\src\\a.cpp immer initialisieren.')).toBe('In immer initialisieren.')
    expect(cleanRule('Siehe /home/u/proj/x.py und initialisieren.')).toBe('Siehe und initialisieren.')
    expect(cleanRule('')).toBeNull()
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

describe('Lernspeicher ueber zwei Laeufe', () => {
  it('Regel aus Lauf 1 (rot -> gruen) landet in Lauf 2 im Systemprompt; Lauf 1 hatte sie noch nicht', async () => {
    await run(fixScript('Regel: "TS2304 bedeutet unbekannter Bezeichner; vorher deklarieren oder importieren."'))
    expect(mem.list()).toHaveLength(1)
    const system1 = String((srv.requests[0].body.messages as { content: string }[])[0].content)
    expect(system1).not.toContain('TS2304 bedeutet unbekannter Bezeichner')
    await srv.close()
    await writeFile(join(cwd, 'a.ts'), 'eins\nzwei\n')
    await run([{ content: 'Nur geschaut.' }], { userInput: 'Projekt ansehen.' })
    const system2 = String((srv.requests[0].body.messages as { content: string }[])[0].content)
    expect(system2).toContain('TS2304 bedeutet unbekannter Bezeichner')
  })
})
