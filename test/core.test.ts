import { describe, it, expect } from 'vitest'
import { estimateTokens } from '@core/index'
import { DEFAULT_SETTINGS, SettingsSchema } from '@core/types'

describe('Einstellungen: Denk-Budget und Denk-Aufwand', () => {
  it('Standardwerte (Welle 13b: Server-Vorgaben) 0 / medium, 32768 Tokens, keine Temperatur; Validierung', () => {
    expect(DEFAULT_SETTINGS.model.reasoningBudget).toBe(0)
    expect(DEFAULT_SETTINGS.model.maxTokens).toBe(32768)
    expect(DEFAULT_SETTINGS.model.temperature).toBeUndefined()
    expect(DEFAULT_SETTINGS.agent.compressThresholdPct).toBeUndefined()
    expect(DEFAULT_SETTINGS.model.reasoningEffort).toBe('medium')
    const s = SettingsSchema.parse({ model: { reasoningBudget: 4096, reasoningEffort: 'low' } })
    expect(s.model.reasoningBudget).toBe(4096)
    expect(s.model.reasoningEffort).toBe('low')
    expect(() => SettingsSchema.parse({ model: { reasoningEffort: 'ul tra' } })).toThrow() // Welle 81: jedes Wort eines Modells geht, Unsinn nicht
    expect(() => SettingsSchema.parse({ model: { reasoningBudget: -1 } })).toThrow()
  })
})

describe('estimateTokens', () => {
  it('schaetzt Zeichen/3.5', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('a'.repeat(35))).toBe(10)
  })
})

// Welle 8 Fix: /komprimieren mit riesigem Verlauf -> stueckweise Zusammenfassung, jeder Aufruf passt ins Kontextfenster
import { summarize, summaryChunkChars, SUMMARY_PREFIX as SP } from '../src/core/context/compressor'
import type { ChatMessage } from '../src/core/types'
import { startMockServer as startMock } from './mock-server'
describe('summarize stueckweise', () => {
  it('teilt einen Verlauf ueber dem Kontextfenster in mehrere Aufrufe und fasst am Ende zusammen', async () => {
    const srv = await startMock([{ content: 'Teil A: a.txt gelesen.' }, { content: 'Teil B: b.txt geschrieben.' }, { content: 'Teil C: c.txt.' }, { content: 'Gesamt: a gelesen, b geschrieben, c.' }])
    try {
      const model = { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3' as const, contextWindow: 4096, temperature: 0, maxTokens: 512 }
      const limit = summaryChunkChars(model)
      const big = 'x'.repeat(3000)
      const msgs: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 1 }]
      for (let i = 0; i < 12; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${big}`, createdAt: i + 2 })
      const out = await summarize(msgs, model)
      expect(srv.requests.length).toBeGreaterThan(2)
      for (const r of srv.requests) {
        const body = r.body.messages as { content: string }[]
        expect(body[1].content.length).toBeLessThan(limit + 500)
        expect(r.body.chat_template_kwargs).toMatchObject({ enable_thinking: false })
      }
      expect(out[1].content.startsWith(SP)).toBe(true)
      expect(out[1].content).toContain('Gesamt')
      expect(out.length).toBe(1 + 1 + 6)
    } finally {
      await srv.close()
    }
  })
})
