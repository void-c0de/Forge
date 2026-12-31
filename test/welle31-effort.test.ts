// Welle 31 Teil 1: Denkstufe je Modellfamilie (Qwen 4: low/high/xhigh/none, medium -> high; Qwen 3.8 byte-gleich wie bisher).
// Nur erfundene Testdaten; Modell = Mock-Server (qwen4Strict lehnt "medium" wie llama.cpp mit 400 ab).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { chatCompletion, familyOf, requestEffort, requestSegments, templateKey } from '../src/core/llm/openai-client'
import { modelFamily, wireEffort, qwen4Effort, familyEffortLevels } from '../src/core/llm/model-caps'
import { resetEngineRegistry, runTemplateTest, setEngineInfo, templateTestText } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { summarize } from '../src/core/context/compressor'
import { MemoryStore } from '../src/core/memory/store'
import { ModelConfigSchema, type ChatMessage, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w31e-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const Q4 = 'Qwen4-35B-A3B'
const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: Q4, contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
const F = (t = 'erledigt'): MockTurn => ({ content: `## Fertig\n- ${t}` })
const user = (c: string): ChatMessage => ({ role: 'user', content: c, createdAt: 1 })
const json = (x: unknown): string => JSON.stringify(x)
function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w31e-${++n}`, sessionId: 's31', cwd, mode: 'auto', messages: [], userInput: 'Ergänze a.txt.', maxToolRounds: 20, commandTimeoutSec: 10,
    maxOutputLines: 60, verifyCommand: 'node -e "process.exit(0)"', model: cfg(url), ...over
  }
}
async function runWith(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}

describe('Familien-Erkennung', () => {
  it('aus Modell-ID, Architektur und Einstellung', () => {
    expect(modelFamily('Qwen4-35B-A3B')).toBe('qwen4')
    expect(modelFamily('qwen-4-moe-lokal')).toBe('qwen4')
    expect(modelFamily('Qwen 4 35B')).toBe('qwen4')
    expect(modelFamily('Qwen3.8-27B-lokal')).toBe('default')
    expect(modelFamily('Qwen3-4B')).toBe('default')
    expect(modelFamily('Qwen3.8-27B-lokal', 'qwen35')).toBe('default')
    expect(modelFamily('mein-modell', 'qwen4moe')).toBe('qwen4')
    expect(modelFamily('mein-modell', 'qwen35moe')).toBe('default')
    expect(modelFamily('mein-modell', undefined, 'qwen4')).toBe('qwen4')
    expect(modelFamily('Qwen4-35B-A3B', 'qwen4', 'qwen3')).toBe('default') // Einstellung hat Vorrang
    // Einstellung: Standard auto, mit Hilfetext in den Einstellungen
    expect(ModelConfigSchema.parse({}).family).toBe('auto')
  })
  it('familyOf nutzt die zuletzt gelesene Architektur des Servers', () => {
    const c = cfg('http://127.0.0.1:1', { model: 'mein-modell' })
    expect(familyOf(c)).toBe('default')
    setEngineInfo('http://127.0.0.1:1', { cmdKnown: false, at: 1, arch: 'qwen4' })
    expect(familyOf(c)).toBe('qwen4')
    expect(familyOf({ ...c, wireFamily: 'default' })).toBe('default') // beim Laufstart aufgeloest: gilt
  })
})

describe('wireEffort', () => {
  it('Qwen 4: medium -> high, low/xhigh unveraendert, Denken aus = none ohne kwargs', () => {
    expect(qwen4Effort('medium')).toBe('high')
    expect(wireEffort('qwen4', 'medium')).toEqual({ top: 'high', kwargs: 'high' })
    expect(wireEffort('qwen4', 'low')).toEqual({ top: 'low', kwargs: 'low' })
    expect(wireEffort('qwen4', 'xhigh')).toEqual({ top: 'xhigh', kwargs: 'xhigh' })
    expect(wireEffort('qwen4', 'xhigh', true)).toEqual({ top: 'none' })
    expect(wireEffort('default', 'medium', true)).toEqual({ top: 'medium', kwargs: 'medium' })
    expect(familyEffortLevels('qwen4')).toEqual(['low', 'high', 'xhigh', 'none'])
  })
})

describe('Request-Body', () => {
  it('Qwen 3.8: Body byte-gleich wie bisher (Feldreihenfolge, Werte, enable_thinking)', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }, { content: 'ok' }])
    const q3 = cfg(srv.url, { model: 'Qwen3.8-27B-lokal' })
    const msgs = [user('x')]
    await chatCompletion({ model: q3, messages: msgs })
    await chatCompletion({ model: { ...q3, reasoningEffort: 'xhigh' }, messages: msgs, noThinking: true })
    await chatCompletion({ model: { ...q3, thinking: 'off', reasoningEffort: 'low' }, messages: msgs })
    const keys = (b: Record<string, unknown>): string[] => Object.keys(b)
    const order = ['model', 'messages', 'stream', 'max_tokens', 'temperature', 'cache_prompt', 'reasoning_effort', 'chat_template_kwargs', 'stream_options', 'return_progress']
    expect(keys(srv.requests[0].body)).toEqual(order)
    expect(json(srv.requests[0].body)).toBe(json({ model: 'Qwen3.8-27B-lokal', messages: [{ role: 'user', content: 'x' }], stream: true, max_tokens: 512, temperature: 0, cache_prompt: true, reasoning_effort: 'medium', chat_template_kwargs: { reasoning_effort: 'medium' }, stream_options: { include_usage: true }, return_progress: true }))
    expect(srv.requests[1].body.chat_template_kwargs).toEqual({ reasoning_effort: 'xhigh', enable_thinking: false })
    expect(srv.requests[1].body.reasoning_effort).toBe('xhigh')
    expect(srv.requests[2].body.chat_template_kwargs).toEqual({ reasoning_effort: 'low', enable_thinking: false })
    expect(templateKey(q3)).toBe('reasoning_effort=medium')
  })

  it('Qwen 4: medium -> high oben und in kwargs, kein enable_thinking; gegen den strengen Mock keine 400', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }, { content: 'ok' }])
    srv.setEngine({ qwen4Strict: true })
    const r = await chatCompletion({ model: cfg(srv.url), messages: [user('x')] })
    expect(r.content).toBe('ok')
    const b = srv.requests[0].body
    expect(b.reasoning_effort).toBe('high')
    expect(b.chat_template_kwargs).toEqual({ reasoning_effort: 'high' })
    await chatCompletion({ model: cfg(srv.url, { reasoningEffort: 'low' }), messages: [user('x')] })
    expect(srv.requests[1].body.reasoning_effort).toBe('low')
    await chatCompletion({ model: cfg(srv.url, { reasoningEffort: 'xhigh' }), messages: [user('x')] })
    expect(srv.requests[2].body.chat_template_kwargs).toEqual({ reasoning_effort: 'xhigh' })
    expect(templateKey(cfg(srv.url))).toBe('reasoning_effort=high')
  })

  it('Welle 72 - Qwen 4, Denken aus: Stufe bleibt stehen (KV-Cache), abgeschaltet wird mit Denk-Budget 0; "none" nur mit effortSwitchOk', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }])
    srv.setEngine({ qwen4Strict: true })
    await chatCompletion({ model: cfg(srv.url, { thinking: 'off', reasoningEffort: 'xhigh' }), messages: [user('x')], noThinking: true })
    const b = srv.requests[0].body
    expect(b.reasoning_effort).toBe('xhigh')
    expect(b.chat_template_kwargs).toEqual({ reasoning_effort: 'xhigh' })
    expect(b.reasoning_budget_tokens).toBe(0)
    expect(json(b)).not.toContain('enable_thinking')
    expect(templateKey(cfg(srv.url, { thinking: 'off' }))).toBe(templateKey(cfg(srv.url)))
    await chatCompletion({ model: cfg(srv.url, { thinking: 'off', effortSwitchOk: true }), messages: [user('x')] })
    expect(srv.requests[1].body.reasoning_effort).toBe('none')
    expect(srv.requests[1].body.chat_template_kwargs).toBeUndefined()
  })

  it('der strenge Mock lehnt "medium" ab (wie llama.cpp) - ohne Familie wuerde es scheitern', async () => {
    srv = await startMockServer([{ content: 'ok' }])
    srv.setEngine({ qwen4Strict: true })
    await expect(chatCompletion({ model: cfg(srv.url, { family: 'qwen3' }), messages: [user('x')] })).rejects.toThrow(/400/)
  })

  it('noThinking je Runde: ohne effortSwitchOk bleibt der Chat-Wert, mit effortSwitchOk "none"', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }])
    srv.setEngine({ qwen4Strict: true })
    await chatCompletion({ model: cfg(srv.url), messages: [user('x')], noThinking: true })
    expect(srv.requests[0].body.reasoning_effort).toBe('high')
    expect(srv.requests[0].body.chat_template_kwargs).toEqual({ reasoning_effort: 'high' })
    await chatCompletion({ model: cfg(srv.url, { effortSwitchOk: true }), messages: [user('x')], noThinking: true })
    expect(srv.requests[1].body.reasoning_effort).toBe('none')
    expect(srv.requests[1].body.chat_template_kwargs).toBeUndefined()
    // KV-Hash: die Stufe steht hier nicht vorne im Prompt - Runden ohne Nachdenken sind kein anderer Prompt-Anfang
    expect(requestEffort(cfg(srv.url, { effortSwitchOk: true }), true).key).toBe('reasoning_effort=high')
    expect(requestSegments({ model: cfg(srv.url), messages: [user('x')] })[0]).toBeTruthy()
  })
})

describe('Ganzer Chat: derselbe Wert in jedem Request (KV-Cache)', () => {
  const read = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
  const write = { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] }
  const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }

  it('Hauptrunden (adaptiv), Kritiker, Vorwaermen, Zusammenfassung: alle "high", keine 400 (Welle 85: ohne Lernaufruf)', async () => {
    const memDir = await mkdtemp(join(tmpdir(), 'forge-w31e-mem-'))
    try {
      const mem = new MemoryStore(() => memDir)
      srv = await startMockServer([read, write, verify, F(), { content: 'OK – nichts zu beanstanden.' }, F('nach Kritik'), { content: 'w' }, { content: 'Zusammenfassung: a.txt ergänzt.' }])
      srv.setEngine({ qwen4Strict: true })
      const agent = new ForgeAgent()
      const o = baseOpts(srv.url, { memory: mem, criticReview: true, model: cfg(srv.url, { thinking: 'adaptive' }) })
      const ev = await runWith(agent, o)
      expect(ev.some((e) => e.type === 'error' && /400/.test(e.message))).toBe(false)
      const history = ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
      await agent.prewarm(baseOpts(srv.url, { messages: history, model: cfg(srv.url, { thinking: 'adaptive' }) }))
      const conv: ChatMessage[] = Array.from({ length: 12 }, (_, i) => (i % 2 ? { role: 'assistant', content: `Erfundene Antwort ${i}`, createdAt: i } : user(`Erfundene Frage ${i}`)))
      await summarize(conv, cfg(srv.url, { thinking: 'adaptive' }))
      const kinds = srv.requests.map((r) => {
        const s = json(r.body.messages)
        return s.includes('Fasse den bisherigen Verlauf') ? 'zusammenfassung' : s.includes('[Harness] Kritiker-Runde') ? 'kritiker' : s.includes('[Harness] Lernspeicher') ? 'lernen' : r.body.max_tokens === 1 ? 'vorwaermen' : r.body.tools ? 'lauf' : 'neben'
      })
      expect(kinds).toEqual(expect.arrayContaining(['lauf', 'kritiker', 'vorwaermen', 'zusammenfassung']))
      expect(kinds).not.toContain('lernen')
      for (const r of srv.requests) {
        expect(r.body.reasoning_effort).toBe('high')
        expect(r.body.chat_template_kwargs).toEqual({ reasoning_effort: 'high' })
      }
      expect(srv.requests.every((r) => r.turn !== undefined)).toBe(true) // keine Ablehnung
    } finally {
      await rm(memDir, { recursive: true, force: true })
    }
  })

  it('adaptiv mit effortSwitchOk (Template: Stufe nicht vorne): Runden ohne Nachdenken senden "none"', async () => {
    srv = await startMockServer([read, write, verify, F()])
    srv.setEngine({ qwen4Strict: true })
    await runWith(new ForgeAgent(), baseOpts(srv.url, { model: cfg(srv.url, { thinking: 'adaptive', effortSwitchOk: true }) }))
    const vals = srv.requests.map((r) => r.body.reasoning_effort)
    expect(vals[0]).toBe('high') // erste Runde denkt
    expect(vals).toContain('none') // spaetere Runden ohne Nachdenken
    expect(srv.requests.every((r) => r.turn !== undefined)).toBe(true)
  })

  it('Qwen 3.8 adaptiv: unveraendert (Stufe bleibt, enable_thinking wechselt je Runde)', async () => {
    srv = await startMockServer([read, write, verify, F()])
    await runWith(new ForgeAgent(), baseOpts(srv.url, { model: cfg(srv.url, { model: 'Qwen3.8-27B-lokal', thinking: 'adaptive' }) }))
    expect(srv.requests.every((r) => r.body.reasoning_effort === 'medium')).toBe(true)
    expect(srv.requests.some((r) => (r.body.chat_template_kwargs as { enable_thinking?: boolean }).enable_thinking === false)).toBe(true)
  })
})

describe('Template-Selbsttest mit den Qwen-4-Stufen', () => {
  it('prueft low/high/xhigh/none, keine Ablehnung; "none" ohne kwargs', async () => {
    srv = await startMockServer([])
    srv.setEngine({ applyTemplate: true, effortEarly: true, qwen4Strict: true })
    const r = await runTemplateTest({ ...cfg(srv.url), wireFamily: 'qwen4' })
    expect(r.levels).toEqual(['low', 'high', 'xhigh', 'none'])
    expect(r.rejected).toBeUndefined()
    expect(r.effortEarly).toBe(true)
    expect(r.appendPrefix).toBe(true)
    const efforts = srv.engineRequests.map((x) => (x.body as { reasoning_effort?: string }).reasoning_effort)
    expect(efforts).not.toContain('medium')
    const none = srv.engineRequests.find((x) => (x.body as { reasoning_effort?: string }).reasoning_effort === 'none')!
    expect((none.body as { chat_template_kwargs?: unknown }).chat_template_kwargs).toBeUndefined()
    expect(templateTestText(r)).toContain('low/high/xhigh/none')
  })
  it('4xx auf eine Stufe = Befund "vom Server abgelehnt", kein Absturz', async () => {
    srv = await startMockServer([])
    srv.setEngine({ applyTemplate: true, effortEarly: false, qwen4Strict: true })
    const r = await runTemplateTest(cfg(srv.url, { model: 'Qwen3.8-27B-lokal' })) // Standard-Stufen gegen einen Qwen-4-Server
    expect(r.rejected).toEqual(['medium'])
    expect(r.effortEarly).toBe(false)
    expect(templateTestText(r)).toContain('Vom Server abgelehnt: Stufe medium')
  })
  it('Standard-Familie: Stufen wie bisher (low/medium/xhigh), Text unveraendert', async () => {
    srv = await startMockServer([])
    srv.setEngine({ applyTemplate: true, effortEarly: true })
    const r = await runTemplateTest(cfg(srv.url, { model: 'Qwen3.8-27B-lokal' }))
    expect(r.levels).toBeUndefined()
    expect(srv.engineRequests.map((x) => (x.body as { reasoning_effort?: string }).reasoning_effort).slice(0, 4)).toEqual(['low', 'medium', 'xhigh', 'medium']) // danach Welle 72: mit Denktext
    expect(templateTestText(r)).not.toContain('Geprüfte Stufen')
  })
})
