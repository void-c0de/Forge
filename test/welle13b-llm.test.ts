// Welle 13b (Engine-Handoff): return_progress + Zwei-Phasen-Watchdog, Neuversuche nur vor dem Einlesen, Fehler-Chunks, Stream ohne
// Ende, Server-Vorgaben (Temperatur/Denk-Budget/max_tokens), n_ctx per /upstream/<id>/props + 77824 Rueckfall, Schwellen aus n_ctx,
// echte Tokenzahl. Nur erfundene Testdaten, Modell = Mock-Server (test/mock-openai-server.mjs).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import {
  chatCompletion, chatCompletionWithRetry, isRetryableLlmError, LLM_WATCHDOG, LlmHttpError, LlmStreamError, llmBusy, nCtxFromProps, onLlmActivity,
  probeContextWindow, probeContextWindowPatient, probeContextWindowStrict, retryDelayMs, type PromptProgress
} from '@core/llm/openai-client'
import { ForgeAgent, progressEmitter } from '@core/agent'
import {
  contextLimits, CONTEXT_RESERVE_TOKENS, DEFAULT_CONTEXT_WINDOW, DEFAULT_SETTINGS, migrateSettings, SettingsSchema, SETTINGS_VERSION,
  type ChatMessage, type ContextStats, type ModelConfig, type RunEvent, type RunOptions
} from '@core/types'
import { estimateMessageTokens, estimateMessagesTokens } from '@core/context/tokens'
import { mergeCompressed } from '@core/context/compressor'
import { effortNote } from '@core/prompts/effort'

let srv: MockServer | null = null
let cwd = ''
const saved = { ...LLM_WATCHDOG }

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 77824, maxTokens: 512, ...over })
const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: 1 })

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w13b-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  Object.assign(LLM_WATCHDOG, saved)
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

describe('Streaming: return_progress und Zwei-Phasen-Watchdog', () => {
  it('sendet return_progress, meldet den Einlese-Fortschritt, Fortschritt zaehlt nicht als erstes Token', async () => {
    srv = await startMockServer([{ progress: [[512, 2048, 256], [1024, 2048, 256], [2048, 2048, 256]], content: 'fertig' }])
    const seen: PromptProgress[] = []
    const r = await chatCompletion({ model: cfg(srv.url), messages: [user('x')] }, { onProgress: (p) => seen.push(p) })
    expect(srv.requests[0].body.return_progress).toBe(true)
    expect(seen.map((p) => p.processed)).toEqual([512, 1024, 2048])
    expect(seen[0]).toEqual({ processed: 512, total: 2048, cache: 256 })
    expect(r.content).toBe('fertig')
  })

  it('Einlesephase: kein Abbruch, solange Fortschritt kommt (laenger als der Watchdog)', async () => {
    // 10 Fortschritts-Chunks mit je 40 ms Abstand = 400 ms > Watchdog 250 ms
    srv = await startMockServer([{ progress: Array.from({ length: 10 }, (_, i) => [i * 100, 1000] as [number, number]), progressDelayMs: 40, content: 'ok' }])
    const r = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], promptStallMs: 250, idleMs: 250 })
    expect(r.content).toBe('ok')
  })

  it('Einlesephase: 300-s-Regel (hier verkuerzt) ohne jeden Fortschritt -> prompt_stall, Neuversuch erlaubt', async () => {
    srv = await startMockServer([{ stallMs: -1, content: 'nie' }])
    const e = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], promptStallMs: 120 }).catch((x) => x)
    expect(e).toBeInstanceOf(LlmStreamError)
    expect((e as LlmStreamError).kind).toBe('prompt_stall')
    expect((e as LlmStreamError).promptIngested).toBe(false)
    expect(isRetryableLlmError(e)).toBe(true)
    expect((e as Error).message).toContain('Einlese-Fortschritt')
  })

  it('Generierphase: Leerlauf nach dem ersten Token -> idle, Prompt eingelesen -> KEIN Neuversuch', async () => {
    srv = await startMockServer([{ content: 'Ich beginne …', hangAfterTokens: true }])
    const e = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], idleMs: 120, promptStallMs: 5000 }).catch((x) => x)
    expect((e as LlmStreamError).kind).toBe('idle')
    expect((e as LlmStreamError).promptIngested).toBe(true)
    expect(isRetryableLlmError(e)).toBe(false)
  })

  it('Fortschritt 100 % und dann Stillstand -> eingelesen, kein Neuversuch', async () => {
    srv = await startMockServer([{ progress: [[100, 100]], hangAfterProgress: true }])
    const e = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], promptStallMs: 120 }).catch((x) => x)
    expect((e as LlmStreamError).kind).toBe('prompt_stall')
    expect((e as LlmStreamError).promptIngested).toBe(true)
    expect(isRetryableLlmError(e)).toBe(false)
  })

  it('Pruefung 13b: llama.cpp-Fortschritts-Chunk (delta role + content:null) ist KEIN erstes Token - Haenger bei 50 % bleibt neu versuchbar', async () => {
    srv = await startMockServer([{ progress: [[0, 4000], [2000, 4000]], hangAfterProgress: true }])
    const e = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], promptStallMs: 150, idleMs: 60_000 }).catch((x) => x)
    expect(e).toBeInstanceOf(LlmStreamError)
    expect((e as LlmStreamError).kind).toBe('prompt_stall') // nicht 'idle' (Einlesephase dauert an)
    expect((e as LlmStreamError).promptIngested).toBe(false)
    expect(isRetryableLlmError(e)).toBe(true)
  })

  it('Pruefung 13b: erste-Token-Zeit zaehlt ab dem ersten echten Token, nicht ab dem Fortschritt; Neuversuch nach Haenger mitten im Einlesen', async () => {
    srv = await startMockServer([
      { progress: [[0, 1000], [500, 1000], [1000, 1000]], progressDelayMs: 40, content: 'fertig' },
      { progress: [[0, 1000], [400, 1000]], hangAfterProgress: true },
      { progress: [[0, 1000], [1000, 1000]], content: 'zweiter Versuch' }
    ])
    const r = await chatCompletion({ model: cfg(srv.url), messages: [user('x')] })
    expect(r.content).toBe('fertig')
    expect(r.firstTokenMs).toBeGreaterThanOrEqual(100) // 3 Fortschritts-Chunks je 40 ms vor dem ersten Token
    const retries: number[] = []
    const r2 = await chatCompletionWithRetry({ model: cfg(srv.url), messages: [user('x')], promptStallMs: 150 }, {}, (i) => retries.push(i.attempt))
    expect(r2.content).toBe('zweiter Versuch')
    expect(retries).toEqual([1])
  })

  it('Fehler-Chunk im Stream (data: {"error"} und llama.cpp "error:") und Stream ohne Ende werden erkannt', async () => {
    srv = await startMockServer([
      { errorChunk: { code: 500, message: 'slot crashed' } },
      { errorChunk: { code: 500, message: 'kaputt', asEvent: true } },
      { errorChunk: { code: 400, message: 'exceeds the available context size' } },
      { content: 'halb', noEnd: true }
    ])
    const m = { model: cfg(srv.url), messages: [user('x')] }
    const e1 = (await chatCompletion(m).catch((x) => x)) as LlmStreamError
    expect(e1.kind).toBe('sse_error')
    expect(e1.message).toContain('slot crashed')
    expect(isRetryableLlmError(e1)).toBe(true) // kein Token -> Neuversuch erlaubt
    const e2 = (await chatCompletion(m).catch((x) => x)) as LlmStreamError
    expect(e2.kind).toBe('sse_error')
    expect(e2.message).toContain('kaputt')
    const e3 = (await chatCompletion(m).catch((x) => x)) as LlmStreamError
    expect(e3.retryable).toBe(false) // Client-Fehler (zu gross): Neuversuch sinnlos
    const e4 = (await chatCompletion(m).catch((x) => x)) as LlmStreamError
    expect(e4.kind).toBe('no_end')
    expect(e4.promptIngested).toBe(true)
  })

  it('Verbindungsfehler (niemand lauscht) -> network, Neuversuch erlaubt; Abbruch durch den Benutzer bleibt ein Abbruch', async () => {
    const e = await chatCompletion({ model: cfg('http://127.0.0.1:9'), messages: [user('x')] }).catch((x) => x)
    expect((e as LlmStreamError).kind).toBe('network')
    expect(isRetryableLlmError(e)).toBe(true)
    srv = await startMockServer([{ stallMs: -1 }])
    const ctl = new AbortController()
    setTimeout(() => ctl.abort(), 50)
    const a = await chatCompletion({ model: cfg(srv.url), messages: [user('x')], signal: ctl.signal, promptStallMs: 5000 }).catch((x) => x)
    expect(a).not.toBeInstanceOf(LlmStreamError)
    expect(isRetryableLlmError(a)).toBe(false)
  })

  it('onLlmActivity: busy waehrend des Aufrufs (auch Nebenaufrufe), danach frei', async () => {
    srv = await startMockServer([{ content: 'ok', delayMs: 30 }])
    const seen: boolean[] = []
    const off = onLlmActivity((b) => seen.push(b))
    const p = chatCompletion({ model: cfg(srv.url), messages: [user('x')], cacheTag: 'Lernen' })
    expect(llmBusy()).toBe(true)
    await p
    off()
    expect(llmBusy()).toBe(false)
    expect(seen).toEqual([true, false])
  })
})

describe('Neuversuche', () => {
  it('5xx -> neuer Versuch mit Backoff (Tests: FORGE_LLM_RETRY_MS), dann Erfolg', async () => {
    expect(retryDelayMs(1)).toBe(5)
    srv = await startMockServer([{ status: 503 }, { content: 'zweiter Versuch' }])
    const infos: number[] = []
    const r = await chatCompletionWithRetry({ model: cfg(srv.url), messages: [user('x')] }, {}, (i) => infos.push(i.attempt))
    expect(r.content).toBe('zweiter Versuch')
    expect(infos).toEqual([1])
    expect(srv.requests).toHaveLength(2)
  })

  it('hoechstens 2 Neuversuche; 4xx nie', async () => {
    srv = await startMockServer([{ status: 500 }, { status: 500 }, { status: 500 }, { content: 'zu spaet' }])
    const e = await chatCompletionWithRetry({ model: cfg(srv.url), messages: [user('x')] }).catch((x) => x)
    expect(e).toBeInstanceOf(LlmHttpError)
    expect(srv.requests).toHaveLength(3)
    await srv.close()
    srv = await startMockServer([{ status: 400 }, { content: 'nie' }])
    await expect(chatCompletionWithRetry({ model: cfg(srv.url), messages: [user('x')] })).rejects.toBeInstanceOf(LlmHttpError)
    expect(srv.requests).toHaveLength(1)
  })

  it('kein Neuversuch, wenn der Prompt schon eingelesen war (erstes Token erhalten)', async () => {
    srv = await startMockServer([{ content: 'halbe Antw', hangAfterTokens: true }, { content: 'nie gesendet' }])
    const e = await chatCompletionWithRetry({ model: cfg(srv.url), messages: [user('x')], idleMs: 100 }).catch((x) => x)
    expect((e as LlmStreamError).promptIngested).toBe(true)
    expect(srv.requests).toHaveLength(1)
  })
})

describe('Server-Vorgaben', () => {
  it('Temperatur nur, wenn gesetzt; Denk-Budget 0 = nichts; max_tokens 32768 als Standard', async () => {
    srv = await startMockServer([{ content: 'a' }, { content: 'b' }])
    await chatCompletion({ model: cfg(srv.url, { maxTokens: DEFAULT_SETTINGS.model.maxTokens }), messages: [user('x')] })
    const b = srv.requests[0].body
    expect('temperature' in b).toBe(false)
    expect(b.reasoning_budget).toBeUndefined()
    expect(b.max_tokens).toBe(32768)
    await chatCompletion({ model: cfg(srv.url, { temperature: 0 }), messages: [user('x')] })
    expect(srv.requests[1].body.temperature).toBe(0) // Lernaufrufe setzen 0 ausdruecklich
  })

  it('Schwierigkeit "leicht": nur reasoning_effort als Hinweis, kein Budget', () => {
    expect(effortNote({ level: 'leicht', reasons: [] })).toContain('Reasoning effort: low')
  })

  it('Migration alter Standardwerte (nur wenn unveraendert), neue Dateien bleiben', () => {
    const old = { model: { temperature: 0.2, maxTokens: 16384, reasoningBudget: 8192, model: 'x' }, agent: { compressThresholdPct: 40, maxToolRounds: 40 } }
    const m = SettingsSchema.parse(migrateSettings(old))
    expect(m.settingsVersion).toBe(SETTINGS_VERSION)
    expect(m.model.temperature).toBeUndefined()
    expect(m.model.maxTokens).toBe(32768)
    expect(m.model.reasoningBudget).toBe(0)
    expect(m.agent.compressThresholdPct).toBeUndefined()
    // vom Benutzer geaenderte Werte bleiben
    const own = SettingsSchema.parse(migrateSettings({ model: { temperature: 0.6, maxTokens: 8192, reasoningBudget: 4096 }, agent: { compressThresholdPct: 55 } }))
    expect(own.model).toMatchObject({ temperature: 0.6, maxTokens: 8192, reasoningBudget: 4096 })
    expect(own.agent.compressThresholdPct).toBe(55)
    // schon migriert: nichts mehr anfassen (z. B. Temperatur 0.2 bewusst gesetzt)
    const cur = { settingsVersion: SETTINGS_VERSION, model: { temperature: 0.2 } }
    expect(migrateSettings(cur)).toBe(cur)
  })
})

describe('Kontextfenster und Schwellen', () => {
  let probe: Server | null = null
  afterEach(async () => {
    await new Promise<void>((r) => (probe ? probe.close(() => r()) : r()))
    probe = null
  })
  const serve = (routes: Record<string, unknown>): Promise<string> =>
    new Promise((resolve) => {
      probe = createServer((req, res) => {
        const body = routes[req.url ?? '']
        if (body === undefined) { res.writeHead(404); res.end('{}'); return }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(body))
      })
      probe.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(probe!.address() as { port: number }).port}`))
    })

  it('n_ctx zuerst per /upstream/<modell>/props (Feld n_ctx), sonst /props (default_generation_settings.n_ctx), sonst 77824', async () => {
    const both = await serve({ '/upstream/Qwen3.8-27B-lokal/props': { n_ctx: 77824 }, '/props': { default_generation_settings: { n_ctx: 4096 } } })
    expect(await probeContextWindowStrict(cfg(both, { contextWindow: 0 }))).toBe(77824)
    await new Promise<void>((r) => probe!.close(() => r()))
    const only = await serve({ '/props': { default_generation_settings: { n_ctx: 65536 } } })
    expect(await probeContextWindowStrict(cfg(only, { contextWindow: 0 }))).toBe(65536)
    expect(await probeContextWindow(cfg('http://127.0.0.1:9', { contextWindow: 0 }))).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(DEFAULT_CONTEXT_WINDOW).toBe(77824)
    expect(nCtxFromProps({ n_ctx: 0, default_generation_settings: { n_ctx: 1234 } })).toBe(1234)
    expect(await probeContextWindowPatient(cfg('http://127.0.0.1:9', { contextWindow: 0 }), { attempts: 2, timeoutMs: 200, pauseMs: 1 })).toBe(0)
  })

  it('Schwellen aus n_ctx: Kompression ab n_ctx − 20000, Warnung 7000 davor, "Neuer Chat" ≈ 60k; Prozent nur als Ueberschreibung', () => {
    const l = contextLimits(77824)
    expect(l.compressAt).toBe(77824 - CONTEXT_RESERVE_TOKENS) // 57824
    expect(l.warnAt).toBe(50824)
    expect(l.newChatAt).toBe(59824)
    expect(contextLimits(0).contextWindow).toBe(77824) // unbekannt -> Rueckfall
    expect(contextLimits(77824, 50).compressAt).toBe(38912)
    // kleines Fenster: nie unter der Haelfte
    expect(contextLimits(16384).compressAt).toBe(8192)
  })

  it('Tokenzahl: reasoning zaehlt nicht (wird nie zurueckgesendet)', () => {
    const a: ChatMessage = { role: 'assistant', content: 'kurz', createdAt: 1 }
    expect(estimateMessageTokens({ ...a, reasoning: 'x'.repeat(3500) })).toBe(estimateMessageTokens(a))
  })
})

describe('Agent (Welle 13b)', () => {
  const base = (url: string, over: Partial<RunOptions> = {}, model: Partial<ModelConfig> = {}): RunOptions => ({
    runId: `w13b-${Math.random().toString(16).slice(2)}`, sessionId: 's-w13b', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile zwei.',
    maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: 'node -e "process.exit(0)"',
    stages: false, autoLearn: false, projectMemory: false, loopGuard: false, ...over,
    model: cfg(url, model)
  })
  const run = async (script: MockTurn[], over: Partial<RunOptions> = {}, model: Partial<ModelConfig> = {}): Promise<RunEvent[]> => {
    srv = await startMockServer(script)
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(base(srv.url, over, model), (e) => ev.push(e))
    return ev
  }
  const done = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined

  it('haengender Stream (Einlesen ohne Fortschritt) -> Watchdog und Neuversuch, Lauf endet normal', async () => {
    LLM_WATCHDOG.promptStallMs = 150
    const ev = await run([{ stallMs: -1 }, { content: '## Fertig\nErledigt ohne Änderung.' }], {}, { contextWindow: 77824 })
    expect(done(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(2)
    const retry = ev.filter((e) => e.type === 'wait_progress' && e.phase === 'retry')
    expect(retry).toHaveLength(1)
    expect(ev.some((e) => e.type === 'error' && !e.fatal && /Neuer Versuch 1\/2/.test(e.message))).toBe(true)
  })

  it('5xx -> Neuversuch, Lauf endet normal', async () => {
    const ev = await run([{ status: 502 }, { content: '## Fertig\nAntwort nach Neuversuch.' }])
    expect(done(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(2)
  })

  it('Abbruch nach dem Einlesen: kein Neuversuch, fataler Fehler mit "Weiter"', async () => {
    LLM_WATCHDOG.idleMs = 120
    const ev = await run([{ content: 'Ich ändere jetzt', hangAfterTokens: true }, { content: 'nie' }])
    expect(srv!.requests).toHaveLength(1)
    const fatal = ev.find((e) => e.type === 'error' && e.fatal) as Extract<RunEvent, { type: 'error' }>
    expect(fatal.canContinue).toBe(true)
    expect(fatal.message).toContain('stehen geblieben')
    expect(fatal.message).toContain('„Weitermachen“')
    expect(done(ev)).toBeUndefined()
  })

  it('Pruefung 13b: Fehler-Chunk ohne Neuversuch (Client-Fehler) -> "Weiter", aber keine Behauptung "Neuversuche gescheitert"', async () => {
    const ev = await run([{ errorChunk: { code: 400, message: 'erfundener Client-Fehler' } }, { content: 'nie' }])
    expect(srv!.requests).toHaveLength(1)
    const fatal = ev.find((e) => e.type === 'error' && e.fatal) as Extract<RunEvent, { type: 'error' }>
    expect(fatal.canContinue).toBe(true)
    expect(fatal.message).toContain('erfundener Client-Fehler')
    expect(fatal.message).not.toContain('Neuversuche')
    expect(fatal.message).toContain('„Weitermachen“')
  })

  it('Einlese-Fortschritt als wait_progress (gedrosselt), danach normale Antwort', async () => {
    const ev = await run([{ progress: [[1000, 4000], [2000, 4000], [4000, 4000]], progressDelayMs: 800, content: '## Fertig gelesen.' }])
    const pr = ev.filter((e) => e.type === 'wait_progress' && e.phase === 'prompt') as Extract<RunEvent, { type: 'wait_progress' }>[]
    expect(pr.map((p) => p.processed)).toEqual([1000, 2000, 4000])
    expect(pr[0].total).toBe(4000)
    expect(done(ev)?.status).toBe('success')
  })

  it('echte Tokenzahl: usage.prompt_tokens + Schaetzung der neuen Nachrichten; Schwellen in den Stats', async () => {
    const ev = await run([{ content: '## Fertig\nAntwort.', usage: { prompt_tokens: 30_000, completion_tokens: 10 } }])
    const st = (ev.filter((e) => e.type === 'context_stats') as Extract<RunEvent, { type: 'context_stats' }>[]).map((e) => e.stats)
    const after = st.find((s) => !s.pendingCache && s.lastPromptTokens === 30_000) as ContextStats
    const answer = (ev.filter((e) => e.type === 'message' && e.message.role === 'assistant') as Extract<RunEvent, { type: 'message' }>[]).at(-1)!.message
    // Welle 72: die Schaetzung der neuen Nachricht ist mit dem Server-Wert kalibriert (hier Faktor 2, die Obergrenze)
    expect(after.usedTokens).toBe(30_000 + 2 * estimateMessagesTokens([answer]))
    expect(after.compressAtTokens).toBe(57824)
    expect(after.warnAtTokens).toBe(50824)
    expect(after.newChatAtTokens).toBe(59824)
    expect(after.contextWindow).toBe(77824)
  })

  it('Kompression ab n_ctx − 20000 Prompt-Tokens (nicht mehr 40 %)', async () => {
    // 3 Runden: echte Prompt-Zahl 30k (unter 57824) -> keine Kompression; 59k -> vor der naechsten Runde Kompression
    const big = 'Erfundener Beispieltext. '.repeat(400)
    await writeFile(join(cwd, 'b.txt'), big)
    const ev = await run([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'b.txt' } }], usage: { prompt_tokens: 30_000, completion_tokens: 5 } },
      { toolCalls: [{ name: 'read_file', arguments: { path: 'b.txt', start_line: 1, end_line: 1 } }], usage: { prompt_tokens: 59_000, completion_tokens: 5 } },
      { content: '## Fertig.' }
    ])
    const idx = ev.findIndex((e) => e.type === 'compressed')
    expect(idx).toBeGreaterThan(0)
    // vor der Kompression gab es genau 2 Modellrunden (die erste Runde mit 30k blieb unter der Grenze)
    expect(ev.slice(0, idx).filter((e) => e.type === 'message' && e.message.role === 'assistant')).toHaveLength(2)
    expect(srv!.requests.length).toBe(3)
    expect(done(ev)?.status).toBe('success')
  })

  it('leere Antwort: der Denktext wird nicht zum Antworttext', async () => {
    const ev = await run([{ reasoning: 'nur gedacht', content: '' }, { reasoning: 'wieder nur', content: '' }], { userInput: 'Was steht in a.txt?' })
    const last = (ev.filter((e) => e.type === 'message' && e.message.role === 'assistant') as Extract<RunEvent, { type: 'message' }>[]).at(-1)!.message
    expect(last.content).not.toContain('wieder nur')
    expect(last.reasoning).toBe('wieder nur')
  })
})

describe('progressEmitter', () => {
  it('erste Meldung sofort, dann je Prozent hoechstens alle 250 ms, 100 % immer', () => {
    const out: number[] = []
    let t = 0
    const emit = progressEmitter('r', (e) => { if (e.type === 'wait_progress') out.push(e.processed ?? -1) }, () => t)
    emit({ processed: 10, total: 100, cache: 0 })
    t = 100
    emit({ processed: 50, total: 100, cache: 0 }) // zu frueh
    t = 400
    emit({ processed: 60, total: 100, cache: 0 })
    t = 410
    emit({ processed: 100, total: 100, cache: 0 }) // Ende immer
    emit({ processed: 100, total: 100, cache: 0 }) // doppelt: nein
    expect(out).toEqual([10, 60, 100])
  })
})

describe('Manuelles Komprimieren (N6)', () => {
  it('angehaengte Nachrichten bleiben erhalten; geaenderter Anfang -> nicht ueberschreiben', () => {
    const m = (c: string, at: number): ChatMessage => ({ role: 'user', content: c, createdAt: at })
    const orig = [m('a', 1), m('b', 2), m('c', 3)]
    const comp = [m('Zusammenfassung', 9)]
    expect(mergeCompressed(orig, comp, [...orig, m('neu', 4)])).toEqual([...comp, m('neu', 4)])
    expect(mergeCompressed(orig, comp, orig)).toEqual(comp)
    expect(mergeCompressed(orig, comp, [m('x', 1), m('b', 2), m('c', 3)])).toBeNull()
    expect(mergeCompressed(orig, comp, orig.slice(0, 2))).toBeNull()
  })
})
