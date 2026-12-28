// Welle 32: Qwen 4 liest pro Runde nicht mehr ~2k Tokens neu ein. Denktext frueherer Antworten im Verlauf (model.keepReasoning),
// props-Probe blockiert nicht, wenn n_ctx gemerkt ist, ehrliche Prognose beim Checkpoint-Ruecksprung, Grund fuer "Modell geladen".
// Nur erfundene Testdaten, Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { requestSegments, toOpenAiMessages } from '../src/core/llm/openai-client'
import { fetchEngineInfo, keepReasoningFor, preserveReasoningFromProps, resetEngineRegistry, setEngineInfo } from '../src/core/llm/engine'
import { checkpointReason, predictCache, judgeCache, promptSegments, resetKvRegistry, type SentPrompt } from '../src/core/llm/kvcache'
import { isHybridModel } from '../src/core/llm/model-caps'
import { modelLoadReason, phaseLabel } from '../src/core/llm/wait-watch'
import { dropToolOutputs } from '../src/core/context/compressor'
import { estimateMessageTokens, estimateMessagesTokens } from '../src/core/context/tokens'
import { markLabel, waitText } from '../src/renderer/src/lib/waitphases'
import { ModelConfigSchema, type ChatMessage, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let dir = ''
let cwd = ''
let n = 0
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-w32-'))
  cwd = join(dir, 'projekt')
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, 'a.txt'), 'erfundener Inhalt\n')
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(dir, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen4-35B-A3B', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return { runId: `w32-${++n}`, sessionId: 's32', cwd, mode: 'auto', messages: [], userInput: 'Hey', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: 'node -e "process.exit(0)"', model: cfg(url), ...over }
}
async function runWith(o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun(o, (e) => ev.push(e))
  return ev
}
const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const sentMsgs = (s: MockServer): string[][] => s.requests.map((r) => (r.body.messages ?? []).map((m) => JSON.stringify(m)))
const isPrefix = (a: string[], b: string[]): boolean => a.length <= b.length && a.every((x, i) => x === b[i])

describe('Punkt 1: Denktext im Verlauf (keepReasoning)', () => {
  const hist: ChatMessage[] = [
    { role: 'user', content: 'Erfundene Frage', createdAt: 1 },
    { role: 'assistant', content: 'Erfundene Antwort', reasoning: 'Erfundener Denktext', createdAt: 2, toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.txt' } }] },
    { role: 'tool', content: 'erfundener Inhalt', toolCallId: 'c1', createdAt: 3 },
    { role: 'assistant', content: 'Fertig', reasoning: 'Noch ein erfundener Gedanke', createdAt: 4 }
  ]

  it('Einstellung: Standard auto, Hilfe-Werte on/off', () => {
    expect(ModelConfigSchema.parse({}).keepReasoning).toBe('auto')
    expect(ModelConfigSchema.parse({ keepReasoning: 'on' }).keepReasoning).toBe('on')
  })

  it('aus (Qwen 3.8 / Standard): Body byte-gleich wie bisher, kein reasoning_content', () => {
    const before = JSON.stringify(toOpenAiMessages(hist))
    expect(before).not.toContain('reasoning_content')
    expect(JSON.stringify(toOpenAiMessages(hist, { keepReasoning: false }))).toBe(before)
  })

  it('an: jede assistant-Nachricht traegt reasoning_content genau wie erzeugt; ohne Denktext kein Feld', () => {
    const out = toOpenAiMessages([...hist, { role: 'assistant', content: 'ohne Denken', createdAt: 5 }], { keepReasoning: true }) as Record<string, unknown>[]
    expect(out[1]).toMatchObject({ role: 'assistant', content: 'Erfundene Antwort', reasoning_content: 'Erfundener Denktext' })
    expect(out[3]).toMatchObject({ reasoning_content: 'Noch ein erfundener Gedanke' })
    expect('reasoning_content' in out[4]!).toBe(false)
  })

  it('KV-Hash und Token-Schaetzung zaehlen den Denktext nur, wenn er mitgeschickt wird', () => {
    const off = requestSegments({ model: cfg('http://x'), messages: hist })
    const on = requestSegments({ model: cfg('http://x', { reasoningKept: true }), messages: hist })
    expect(on[on.length - 1]!.hash).not.toBe(off[off.length - 1]!.hash)
    expect(on.reduce((s, x) => s + x.tokens, 0)).toBeGreaterThan(off.reduce((s, x) => s + x.tokens, 0))
    expect(estimateMessageTokens(hist[3]!, { reasoning: true })).toBeGreaterThan(estimateMessageTokens(hist[3]!))
    expect(estimateMessagesTokens(hist)).toBe(hist.reduce((s, m) => s + estimateMessageTokens(m), 0))
  })

  it('Kompression (dropToolOutputs) entfernt den Denktext weiter - nur dort', () => {
    const many: ChatMessage[] = []
    for (let i = 0; i < 6; i++) {
      many.push({ role: 'assistant', content: '', reasoning: `erfundener Gedanke ${i}`, toolCalls: [{ id: `t${i}`, name: 'read_file', arguments: { path: 'a.txt' } }], createdAt: i })
      many.push({ role: 'tool', content: 'x', toolCallId: `t${i}`, createdAt: i })
    }
    const d = dropToolOutputs(many)
    expect(d[0]!.reasoning).toBeUndefined()
    expect(d[d.length - 2]!.reasoning).toBe('erfundener Gedanke 5')
  })

  it('Engine: supports_preserve_reasoning aus /props; auto gilt fuer jede Familie, wenn der Server es meldet', async () => {
    expect(preserveReasoningFromProps({ chat_template_caps: { supports_preserve_reasoning: true } })).toBe(true)
    expect(preserveReasoningFromProps({})).toBeUndefined()
    expect(keepReasoningFor('auto', 'qwen4', { preserveReasoning: true })).toBe(true)
    expect(keepReasoningFor('auto', 'qwen4', { preserveReasoning: false })).toBe(false)
    expect(keepReasoningFor('auto', 'qwen4', undefined)).toBeUndefined()
    expect(keepReasoningFor('auto', 'default', { preserveReasoning: true })).toBe(true) // Welle 35: auch Qwen 3.8, wenn Server es meldet
    expect(keepReasoningFor('auto', 'default', { preserveReasoning: false })).toBe(false)
    expect(keepReasoningFor('auto', 'default', undefined)).toBeUndefined()
    expect(keepReasoningFor('on', 'default', undefined)).toBe(true)
    expect(keepReasoningFor('off', 'qwen4', { preserveReasoning: true })).toBe(false)
    srv = await startMockServer([])
    srv.setEngine({ running: { running: [{ model: 'Qwen4-35B-A3B', state: 'ready' }] }, upstream: true, preserveReasoning: true })
    const info = await fetchEngineInfo(cfg(srv.url))
    expect(info?.preserveReasoning).toBe(true)
  })

  it('Agent mit Qwen 4 + an: Runde N ist Praefix von N+1 inklusive Denktext - auch ueber zwei Nachrichten hinweg', async () => {
    srv = await startMockServer([
      { reasoning: 'Erfundener Gedanke eins', toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { reasoning: 'Erfundener Gedanke zwei', content: '## Fertig\n- a.txt gelesen' },
      { reasoning: 'Erfundener Gedanke drei', content: '## Fertig\n- weiter wie besprochen' }
    ] as MockTurn[])
    const model = cfg(srv.url, { wireFamily: 'qwen4', reasoningKept: true })
    const ev1 = await runWith(baseOpts(srv.url, { model, userInput: 'Lies a.txt' }))
    const ev2 = await runWith(baseOpts(srv.url, { model, userInput: 'okay', messages: msgsOf(ev1) }))
    expect(msgsOf(ev2).length).toBeGreaterThan(0)
    const sent = sentMsgs(srv)
    expect(sent.length).toBe(3)
    expect(isPrefix(sent[0]!, sent[1]!)).toBe(true)
    expect(isPrefix(sent[1]!, sent[2]!)).toBe(true)
    const asst = srv.requests[2]!.body.messages!.filter((m) => m.role === 'assistant')
    expect(asst.map((m) => m.reasoning_content)).toEqual(['Erfundener Gedanke eins', 'Erfundener Gedanke zwei'])
  })

  it('Qwen 3.8 (Standard, aus): kein reasoning_content im Body', async () => {
    srv = await startMockServer([{ reasoning: 'Erfundener Gedanke', content: 'Hallo!' }, { content: 'Okay.' }] as MockTurn[])
    const model = cfg(srv.url, { model: 'Qwen3.8-27B-lokal' })
    const ev1 = await runWith(baseOpts(srv.url, { model }))
    await runWith(baseOpts(srv.url, { model, userInput: 'okay', messages: msgsOf(ev1) }))
    for (const r of srv.requests) expect(JSON.stringify(r.body.messages)).not.toContain('reasoning_content')
  })
})

describe('Punkt 2: props-Probe blockiert nicht, wenn n_ctx gemerkt ist', () => {
  it('gemerkt: erster Request sofort, Pruefung im Hintergrund, Wert gemerkt', async () => {
    srv = await startMockServer([{ content: 'Hallo!' }])
    srv.setEngine({ upstream: true, propsDelayMs: 1500 })
    const measured: number[] = []
    const t0 = Date.now()
    const ev = await runWith(baseOpts(srv.url, { model: cfg(srv.url, { contextWindow: 0 }), rememberedContextWindow: 81920, onContextWindowMeasured: (x) => measured.push(x) }))
    expect(srv.requests[0]!.at - t0).toBeLessThan(1200)
    expect(srv.propsRequests.length).toBeGreaterThan(0)
    expect(ev.some((e) => e.type === 'wait_progress' && e.phase === 'prep' && e.detail === 'props-Probe')).toBe(false)
    // Die Hintergrund-Pruefung liefert n_ctx des Servers (nach der ersten Antwort abgeholt, genau eine Probe)
    expect(srv.propsRequests.length).toBe(1)
    const stats = ev.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: { contextWindow?: number } }).stats.contextWindow)
    expect(stats[0]).toBe(81920)
    expect(measured).toEqual([98304])
  })

  it('nichts gemerkt: Probe wartet wie bisher', async () => {
    srv = await startMockServer([{ content: 'Hallo!' }])
    srv.setEngine({ upstream: true, propsDelayMs: 800 })
    const t0 = Date.now()
    const measured: number[] = []
    await runWith(baseOpts(srv.url, { model: cfg(srv.url, { contextWindow: 0 }), onContextWindowMeasured: (x) => measured.push(x) }))
    expect(srv.requests[0]!.at - t0).toBeGreaterThanOrEqual(700)
    expect(measured).toEqual([98304])
  })
})

describe('Punkt 3: Grund fuer "Modell geladen"', () => {
  it('Wechsel von X bzw. entladen nach ttl', () => {
    expect(modelLoadReason([{ model: 'Qwen3.8-27B-lokal', state: 'ready' }], 'Qwen4-35B-A3B')).toBe('Wechsel von Qwen3.8-27B-lokal')
    expect(modelLoadReason([], 'Qwen4-35B-A3B', 1800)).toBe('war entladen – ttl 1800 s Leerlauf bzw. Neustart')
    expect(modelLoadReason([], 'Qwen4-35B-A3B')).toBe('war entladen – ttl bzw. Neustart')
    expect(modelLoadReason([{ model: 'Qwen4-35B-A3B', state: 'starting' }], 'Qwen4-35B-A3B')).toBe('')
  })
  it('Wartezeile und Untertitel nennen den Grund', () => {
    expect(markLabel({ phase: 'model_loading', detail: 'Wechsel von Erfunden-7B' })).toBe('Modell geladen (Wechsel von Erfunden-7B)')
    expect(markLabel({ phase: 'model_loading' })).toBe('Modell geladen')
    expect(waitText({ phase: 'model_loading', detail: 'war entladen – ttl bzw. Neustart' })).toBe('Modell wird geladen (war entladen – ttl bzw. Neustart)')
    expect(phaseLabel('model_loading', 'Wechsel von X')).toContain('Wechsel von X')
  })
  it('Agent fragt nur mit der Modell-ID des Laufs (props, running, chat)', async () => {
    srv = await startMockServer([{ reasoning: 'erfunden', content: 'Hallo!' }])
    srv.setEngine({ upstream: true, running: { running: [{ model: 'Qwen4-35B-A3B', state: 'ready' }] } })
    await runWith(baseOpts(srv.url, { model: cfg(srv.url, { contextWindow: 0 }), rememberedContextWindow: 81920, waitWatch: true }))
    await new Promise((r) => setTimeout(r, 100))
    for (const r of srv.requests) expect(r.body.model).toBe('Qwen4-35B-A3B')
    for (const p of srv.propsRequests) expect(p.url === '/props' || p.url === `/upstream/${encodeURIComponent('Qwen4-35B-A3B')}/props`).toBe(true)
  })
})

describe('Punkt 4: ehrliche Prognose beim Checkpoint-Ruecksprung', () => {
  const seg = (msgs: object[]) => promptSegments('Qwen4-35B-A3B', 'reasoning_effort=high', msgs)
  const own = (msgs: object[]): SentPrompt => ({ tag: 'main:s', segs: seg(msgs), at: 1 } as SentPrompt)
  const m1 = [{ role: 'system', content: 'S'.repeat(7000) }, { role: 'user', content: 'Hey' }]
  const m2 = [...m1, { role: 'assistant', content: 'Hallo!' }, { role: 'user', content: 'okay' }]

  it('Hybrid-Erkennung: Qwen 4 immer, Qwen 3.8 (qwen35) per Architektur, sonst nein', () => {
    expect(isHybridModel('qwen4')).toBe(true)
    expect(isHybridModel('default', 'qwen35')).toBe(true)
    expect(isHybridModel('default', 'llama')).toBe(false)
    expect(isHybridModel('default')).toBe(false)
  })

  it('angehaengt, aber Ruecksprung: Prognose zieht ~N Tokens ab und nennt den Grund', () => {
    const prev = own(m1)
    const plain = predictCache({ tag: 'main:s', cur: seg(m2), prevOwn: prev, prevSlot: prev })
    const rb = predictCache({ tag: 'main:s', cur: seg(m2), prevOwn: prev, prevSlot: prev, checkpointRollback: 512 })
    expect(rb.newTokensEst).toBe(plain.newTokensEst + 512)
    expect(rb.reason).toBe(checkpointReason(512))
    expect(rb.reason).toContain('Checkpoint-Rücksprung ~512 Tokens')
    // fremder Eintrag auf dem Platz: kein Checkpoint-Grund (dort gilt der bisherige)
    const foreign = predictCache({ tag: 'main:s', cur: seg(m2), prevOwn: prev, prevSlot: { ...prev, tag: 'Lernen' } as SentPrompt, checkpointRollback: 512 })
    expect(foreign.reason ?? '').not.toContain('Checkpoint')
  })

  it('Deutung nach der Antwort: Ruecksprung gilt als erwartet (kein Fehltreffer), Grund genannt', () => {
    const prev = own(m1)
    const v = judgeCache({ tag: 'main:s', cur: seg(m2), prevOwn: prev, prevSlot: prev, timings: { cacheTokens: 0, promptEvalTokens: 2100, promptEvalMs: 60000 }, checkpointRollback: 2000 })
    expect(v?.miss).toBe(false)
    expect(v?.reason).toContain('Checkpoint-Rücksprung')
  })

  it('Agent: Qwen 4 ohne Denktext im Verlauf -> Prognose mit Ruecksprung; mit Denktext -> keiner', async () => {
    for (const kept of [false, true]) {
      resetKvRegistry()
      resetEngineRegistry()
      srv?.close()
      srv = await startMockServer([{ reasoning: 'erfundener Gedanke', content: 'Hallo!' }, { content: 'Okay.' }] as MockTurn[])
      setEngineInfo(srv.url, { cmdKnown: true, at: 1, checkpointMinStep: 700, loaded: true })
      const model = cfg(srv.url, { wireFamily: 'qwen4', reasoningKept: kept })
      const ev1 = await runWith(baseOpts(srv.url, { model }))
      const ev2 = await runWith(baseOpts(srv.url, { model, userInput: 'okay', messages: msgsOf(ev1) }))
      const pend = ev2.filter((e) => e.type === 'context_stats' && (e as { stats: { pendingCache?: { reason?: string } } }).stats.pendingCache).map((e) => (e as { stats: { pendingCache: { reason?: string } } }).stats.pendingCache)
      expect(pend.length).toBeGreaterThan(0)
      if (kept) expect(pend[0]!.reason ?? '').not.toContain('Checkpoint')
      else expect(pend[0]!.reason).toContain('Checkpoint-Rücksprung ~700 Tokens')
    }
  })
})
