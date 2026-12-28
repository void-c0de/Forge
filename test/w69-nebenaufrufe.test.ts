// Welle 69: Zusammenfassung ohne leeren Text, Denk-Budget unter dem Feldnamen, den llama.cpp liest, kein unnoetiges Neu-Einlesen.
// Nur erfundene Testdaten; Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chatCompletion } from '../src/core/llm/openai-client'
import { adaptiveThinkingBudget, THINKING_BUDGET_EDIT, THINKING_BUDGET_EXPLORE } from '../src/core/llm/thinking-budget'
import { summarize } from '../src/core/context/compressor'
import { deriveRule } from '../src/core/memory/learn'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { type ChatMessage, type ModelConfig } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

let srv: MockServer | null = null
beforeEach(() => { resetKvRegistry(); resetEngineRegistry() })
afterEach(async () => { await srv?.close(); srv = null })

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen4-35B-A3B', contextWindow: 65536, temperature: 0, maxTokens: 8192, ...over })
const user = (content: string, i = 1): ChatMessage => ({ role: 'user', content, createdAt: i })
const verlauf = (): ChatMessage[] => [
  { role: 'system', content: 'System', createdAt: 0 },
  ...Array.from({ length: 12 }, (_, i): ChatMessage => (i % 2 ? { role: 'assistant', content: `Antwort ${i}`, createdAt: i + 1 } : user(`Auftrag ${i}`, i + 1)))
]

describe('Denk-Budget: Feldname des Servers', () => {
  it('sendet reasoning_budget_tokens (llama.cpp liest reasoning_budget nicht)', async () => {
    srv = await startMockServer([{ content: 'ok' }])
    await chatCompletion({ model: cfg(srv.url, { reasoningBudget: 2048 }), messages: [user('x')] })
    expect(srv.requests[0].body.reasoning_budget_tokens).toBe(2048)
    expect(srv.requests[0].body).not.toHaveProperty('reasoning_budget')
  })
  it('Qwen 4: Budget 0 im Request schaltet das Denken ab, ohne die Denkstufe (Prompt-Anfang) zu aendern', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }])
    await chatCompletion({ model: cfg(srv.url), messages: [user('x')] })
    await chatCompletion({ model: cfg(srv.url), messages: [user('x')], noThinking: true, reasoningBudget: 0 })
    const [normal, ohne] = srv.requests.map((r) => r.body)
    expect(normal).not.toHaveProperty('reasoning_budget_tokens')
    expect(ohne.reasoning_budget_tokens).toBe(0)
    expect(ohne.reasoning_budget_message).toBe('')
    expect(ohne.reasoning_effort).toBe(normal.reasoning_effort)
  })
  it('Budgets lassen genug Platz und „gründlich nachdenken" bleibt ungebremst', () => {
    expect(THINKING_BUDGET_EXPLORE).toBeGreaterThanOrEqual(4096)
    expect(THINKING_BUDGET_EDIT).toBeGreaterThanOrEqual(8192)
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0, thinkHard: true })).toBeUndefined()
  })
})

describe('Zusammenfassung', () => {
  it('Qwen 4: ohne Nachdenken und mit genug Platz fuer die Antwort', async () => {
    srv = await startMockServer([{ content: 'Kurzfassung des Verlaufs.' }])
    const r = await summarize(verlauf(), cfg(srv.url))
    expect(srv.requests[0].body.reasoning_budget_tokens).toBe(0)
    expect(srv.requests[0].body.max_tokens).toBe(4096)
    expect(r.some((m) => m.content.includes('Kurzfassung des Verlaufs.'))).toBe(true)
  })
  it('leere Antwort -> Fehler statt stillschweigend geloeschtem Verlauf', async () => {
    srv = await startMockServer([{ content: '', reasoning: 'nur nachgedacht' }])
    await expect(summarize(verlauf(), cfg(srv.url))).rejects.toThrow(/leer/i)
  })
  it('leere Fortsetzung -> eigener Prompt springt ein', async () => {
    srv = await startMockServer([{ content: '', reasoning: 'nur nachgedacht' }, { content: 'Zweiter Versuch klappt.' }])
    const v = verlauf()
    const r = await summarize(v, cfg(srv.url), undefined, { conversation: { prefix: v } })
    expect(r.some((m) => m.content.includes('Zweiter Versuch klappt.'))).toBe(true)
  })
})

describe('Prompt-Anfang bleibt stabil', () => {
  it('Lernen als Fortsetzung schickt die Bilder des Verlaufs unveraendert mit, sonst Platzhalter', async () => {
    srv = await startMockServer([{ content: 'KEINE' }, { content: 'KEINE' }])
    const model = cfg(srv.url, { visionOk: true })
    const bild = { ...user('Bild'), images: [{ name: 'b.png', file: 'fehlt.png', w: 8, h: 8, tokens: 10 }] } as unknown as ChatMessage
    const input = { errorOutput: 'Fehler', changes: ['+ x'] } as Parameters<typeof deriveRule>[1]
    await deriveRule(model, input, undefined, { prefix: [bild] })
    expect(JSON.stringify(srv.requests[0].body.messages)).toContain('Datei fehlt') // Bild-Zweig (hier ohne Datei), nicht "nicht gesendet"
    expect(srv.requests[0].body.reasoning_budget_tokens).toBe(0)
  })
})
