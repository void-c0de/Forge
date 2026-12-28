// Welle 35: KV-Cache- und Harness-Fixes (keepReasoning fuer alle Familien mit preserveReasoning, Kritiker-Faltung + criticSkipGreen,
// prewarmSession mit onlyIfCold, stabiles Sitzungs-Praefix bei Wissensquellen und Stichwoertern, gruenes verify als 1 Zeile, Systemprompt).
// Ausschliesslich erfundene Testdaten; Modell = lokaler Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent, runDirectiveOpts } from '../src/core/agent'
import { foldsIntoToolResult, toOpenAiMessages } from '../src/core/llm/openai-client'
import { keepReasoningFor, resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { stableAdditiveLines } from '../src/core/memory/project'
import { prefixDirectiveSig } from '../src/core/prompts/directive-patterns'
import { buildSystemPrompt } from '../src/core/prompts/system'
import { dispatchTool } from '../src/core/tools/registry'
import {
  HARNESS_CONTEXT_PREFIX,
  HARNESS_CRITIC_PREFIX,
  HARNESS_TEST_GUARD_PREFIX,
  SettingsSchema,
  TASKS_TOOL,
  type ChatMessage,
  type ModelConfig,
  type RunEvent,
  type RunOptions,
  type ToolContext
} from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let seq = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w35-'))
  await writeFile(join(cwd, 'beispiel.js'), 'function rechne(a, b) { return a + b }\nmodule.exports = { rechne }\n')
  resetKvRegistry()
  resetEngineRegistry()
})

afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  baseUrl: url,
  apiKey: 'local',
  model: 'Qwen3.8-27B-lokal',
  contextWindow: 98304,
  temperature: 0,
  maxTokens: 512,
  ...over
})

function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w35-${++seq}`,
    sessionId: 's-w35',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Prüfe beispiel.js.',
    maxToolRounds: 15,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    verifyCommand: 'node -e "process.exit(0)"',
    model: cfg(url),
    ...over
  }
}

async function runAgent(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}

const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)

describe('Welle 35: keepReasoning auto fuer alle Familien + Systemprompt ohne Floskeln', () => {
  it('keepReasoningFor: auto folgt engine.preserveReasoning auch bei Standard-Familie (Qwen 3.8)', () => {
    expect(keepReasoningFor('auto', 'default', { preserveReasoning: true })).toBe(true)
    expect(keepReasoningFor('auto', 'default', { preserveReasoning: false })).toBe(false)
    expect(keepReasoningFor('auto', 'default', undefined)).toBeUndefined()
  })

  it('Systemprompt enthaelt den direkten Anti-Floskel-Satz und bleibt deterministisch', () => {
    const a = buildSystemPrompt('/erfunden/projekt', 'npm test')
    const b = buildSystemPrompt('/erfunden/projekt', 'npm test')
    expect(a).toBe(b)
    expect(a).toContain('ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen')
  })
})

describe('Welle 35: Kritiker-Faltung und criticSkipGreen', () => {
  it('foldsIntoToolResult faltet HARNESS_CRITIC_PREFIX an ein vorheriges Tool-Ergebnis', () => {
    expect(foldsIntoToolResult({ role: 'user', content: `${HARNESS_CRITIC_PREFIX} 1/2: Prüfe Diff` })).toBe(true)
    const folded = toOpenAiMessages([
      { role: 'user', content: 'Erfundener Auftrag', createdAt: 1 },
      { role: 'assistant', content: '## Fertig', toolCalls: [{ id: 'v1', name: 'verify', arguments: {} }], createdAt: 2 },
      { role: 'tool', toolCallId: 'v1', content: 'VERIFY GRÜN: exit 0 in 12ms', createdAt: 3 },
      { role: 'user', content: `${HARNESS_CRITIC_PREFIX} 1/2: Aufgabe + Diff`, createdAt: 4 }
    ]) as { role: string; content: string }[]
    expect(folded).toHaveLength(3)
    expect(folded[2].role).toBe('tool')
    expect(folded[2].content).toContain('VERIFY GRÜN')
    expect(folded[2].content).toContain(HARNESS_CRITIC_PREFIX)
  })

  it('criticSkipGreen (Standard in Settings an, Welle 72): laesst Kritiker bei sauberem gruenem verify weg, greift aber bei TODO im Diff oder offenen Todos', async () => {
    expect(SettingsSchema.parse({}).agent.criticSkipGreen).toBe(true)

    // 1. Saubere Aenderung + gruenes verify -> KEIN Kritiker-Aufruf (nur 3 Requests: write, verify, Fertig)
    srv = await startMockServer([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'beispiel.js', content: 'module.exports = { ok: 1 }\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Geändert: beispiel.js' }
    ])
    const evClean = await runAgent(new ForgeAgent(), baseOpts(srv.url, { criticReview: true, criticSkipGreen: true }))
    expect(evClean.find((e) => e.type === 'done')).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv.requests).toHaveLength(3)
    expect(JSON.stringify(srv.requests)).not.toContain(HARNESS_CRITIC_PREFIX)
    await srv.close()

    // 2. Verdächtiger Platzhalter (TODO:) im Diff -> Kritiker laeuft trotz gruenem verify!
    srv = await startMockServer([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'beispiel.js', content: '// TODO: spaeter fertig bauen\nmodule.exports = {}\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Geändert: beispiel.js' },
      { content: 'KRITIK OK' }
    ])
    const evTodo = await runAgent(new ForgeAgent(), baseOpts(srv.url, { criticReview: true, criticSkipGreen: true }))
    expect(evTodo.find((e) => e.type === 'done')).toMatchObject({ status: 'success' })
    expect(srv.requests).toHaveLength(4)
    expect(JSON.stringify(srv.requests[3].body.messages)).toContain(HARNESS_CRITIC_PREFIX)
  })
})

describe('Welle 35: Gruenes verify als 1 Zeile im Modell-Kontext, volle Ausgabe fuer UI + Test-Waechter', () => {
  it('verifyTool liefert bei Gruen genau 1 Zeile in output und behaelt alle Zeilen in full', async () => {
    const cmd = 'node -e "for(let i=0;i<30;i++)console.log(\'zeile \'+i);console.log(\' Tests  5 passed (5)\')"'
    const ctx: ToolContext = { cwd, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: cmd, prueferRegression: false, signal: new AbortController().signal }
    const r = await dispatchTool('verify', {}, ctx)
    expect(r.ok).toBe(true)
    expect(r.output.split('\n')).toHaveLength(1)
    expect(r.output.split(':')[0]).toBe('VERIFY GRÜN')
    expect(r.output).toContain('5 passed (5)')
    expect(r.full).toContain('zeile 29')
  })

  it('Welle 35b: Schalter compactVerify=false liefert wie frueher das ganze Log; directStyle=false laesst den Stil-Satz weg', async () => {
    const cmd = 'node -e "for(let i=0;i<5;i++)console.log(\'zeile \'+i)"'
    const ctx: ToolContext = { cwd, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: cmd, prueferRegression: false, compactVerify: false, signal: new AbortController().signal }
    const r = await dispatchTool('verify', {}, ctx)
    expect(r.ok).toBe(true)
    expect(r.output.startsWith('VERIFY GRÜN\n')).toBe(true)
    expect(r.output).toContain('zeile 4')
    const on = buildSystemPrompt('/erfunden/projekt', 'npm test')
    const off = buildSystemPrompt('/erfunden/projekt', 'npm test', '', '', { directStyle: false })
    expect(on).toContain('gebündelt in EINER Antwort')
    expect(off).not.toContain('Moral-Floskeln')
    expect(off).not.toContain('{{style}}')
    const d = SettingsSchema.parse({}).agent
    expect([d.compactVerify, d.directStyle, d.criticSkipGreen]).toEqual([true, true, true])
  })

  it('Test-Waechter erkennt geschrumpfte Testanzahl weiterhin ueber full, obwohl das Modell nur 1 Zeile sieht', async () => {
    await writeFile(join(cwd, 'calc.test.js'), "it('eins', () => {})\nit('zwei', () => {})\n")
    const check = `node -e "const s=require('fs').readFileSync('calc.test.js','utf8');const n=(s.match(/\\bit\\(/g)||[]).length;for(let i=0;i<20;i++)console.log('rauschen '+i);console.log(' Tests  '+n+' passed ('+n+')')"`
    srv = await startMockServer([
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'calc.test.js', content: "it('eins', () => {})\n" } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'calc.test.js', content: "it('eins', () => {})\nit('zwei', () => {})\n" } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ] as MockTurn[])
    const ev = await runAgent(new ForgeAgent(), baseOpts(srv.url, { verifyCommand: check, testGuard: true }))
    // Im ans Modell gesendeten Prompt steht bei gruenem verify kein "rauschen 19"
    const toolContents = (srv.requests.at(-1)!.body.messages as { role: string; content: string }[]).filter((m) => m.role === 'tool')
    expect(toolContents.some((m) => m.content.includes('rauschen 19'))).toBe(false)
    // Der Test-Waechter hat die geschrumpfte Testanzahl trotzdem erkannt
    expect(msgsOf(ev).some((m) => m.content.startsWith(HARNESS_TEST_GUARD_PREFIX))).toBe(true)
  })
})

describe('Welle 35: Sitzungs-Praefix stabil bei neuen Wissensquellen, Stichwoertern und warmem Prewarm', () => {
  it('stableAdditiveLines haelt das Systemprompt-Praefix bei neu hinzugefuegten Wissensquellen stabil', () => {
    const snap = 'Wissensquellen:\n- Handbuch A'
    const next = 'Wissensquellen:\n- Handbuch A\n- Neue Doku B'
    const r = stableAdditiveLines(snap, next)
    expect(r.system).toBe(snap)
    expect(r.added).toEqual(['- Neue Doku B'])
    // Entfernte Quelle = bewusste Einstellungs-Aenderung -> neuer Systemprompt
    expect(stableAdditiveLines(snap, 'Wissensquellen:\n- Nur B').system).toBe('Wissensquellen:\n- Nur B')
  })

  it('Laufende Sitzung: neue Wissensquelle sowie "alles lesen" / "ohne Etappen" lassen Systemprompt und Tool-Liste byte-identisch', async () => {
    let sources = [{ id: 's1', name: 'Basis-Doku', path: '/erfunden/a', enabled: true, files: 1, chunks: 1, indexedAt: 1 }]
    const knowledge = {
      listSources: () => sources,
      search: async () => []
    }
    srv = await startMockServer([
      { content: 'Antwort 1' },
      { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 't', files: ['beispiel.js'] }] } }] },
      { content: 'Antwort 2 ohne Etappen' }
    ])
    const agent = new ForgeAgent()
    const ev1 = await runAgent(agent, baseOpts(srv.url, { knowledge: knowledge as never, userInput: 'Was steht in beispiel.js?' }))
    const history = msgsOf(ev1)
    // Zwischen Nachricht 1 und 2 kommt eine neue Wissensquelle hinzu UND der Benutzer schreibt "alles lesen, ohne Etappen"
    sources = [...sources, { id: 's2', name: 'Zusatz-Doku', path: '/erfunden/b', enabled: true, files: 2, chunks: 4, indexedAt: 2 }]
    expect(prefixDirectiveSig('Prüfe beispiel.js, alles lesen, ohne Etappen', [], { hasHistory: true })).toBe('')
    expect(runDirectiveOpts(baseOpts(srv.url), { readAll: true, stages: false })).toMatchObject({ stages: false, readBudget: 0 }) // Welle 72: wirkt nur zur Laufzeit

    const ev2 = await runAgent(agent, baseOpts(srv.url, {
      knowledge: knowledge as never,
      messages: history,
      userInput: 'Prüfe beispiel.js, alles lesen, ohne Etappen.'
    }))
    const sys0 = JSON.stringify((srv.requests[0].body.messages as unknown[])[0])
    const sys1 = JSON.stringify((srv.requests[1].body.messages as unknown[])[0])
    const tools0 = JSON.stringify(srv.requests[0].body.tools)
    const tools1 = JSON.stringify(srv.requests[1].body.tools)
    expect(sys1).toBe(sys0)
    expect(tools1).toBe(tools0)
    // Neue Quelle steht im angehaengten Aufgaben-Kontext
    expect(JSON.stringify(srv.requests[1].body.messages)).toContain(HARNESS_CONTEXT_PREFIX)
    expect(JSON.stringify(srv.requests[1].body.messages)).toContain('Zusatz-Doku')
    // Und "ohne Etappen" hat set_tasks trotzdem zur Laufzeit gesperrt
    const setTasksRes = ev2.find((e) => e.type === 'tool_result' && e.name === TASKS_TOOL) as Extract<RunEvent, { type: 'tool_result' }>
    expect(setTasksRes.ok).toBe(false)
    expect(setTasksRes.output).toContain('nicht verfügbar')
  })

  it('prewarm mit onlyIfCold: sendet keinen zweiten Request, wenn das Praefix schon warm auf dem Slot liegt', async () => {
    srv = await startMockServer([{ content: 'w' }])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = [
      { role: 'user', content: 'Erfundene Aufgabe ' + 'x'.repeat(5000), createdAt: 1 },
      { role: 'assistant', content: 'Erfundene Antwort', createdAt: 2 }
    ]
    const first = await agent.prewarm(baseOpts(srv.url, { messages: history }), undefined, { onlyIfCold: true })
    expect(first.ok).toBe(true)
    expect(first.alreadyWarm).toBeUndefined()
    expect(srv.requests).toHaveLength(1)

    const second = await agent.prewarm(baseOpts(srv.url, { messages: history }), undefined, { onlyIfCold: true })
    expect(second).toMatchObject({ ok: true, alreadyWarm: true })
    expect(srv.requests).toHaveLength(1) // kein erneuter max_tokens:1-Request!
  })
})
