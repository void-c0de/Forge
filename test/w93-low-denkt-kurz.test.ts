// Welle 93: „low“ begrenzt das Nachdenken wirklich (vorher dieselbe Grenze wie „high“).
import { describe, expect, it } from 'vitest'
import { adaptiveThinkingBudget as b } from '../src/core/llm/thinking-budget'

const lage = { enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0 }
describe('Denk-Grenze je Stufe', () => {
  it('low und minimal: kurz, beim Ändern etwas mehr', () => {
    for (const reasoningEffort of ['low', 'minimal'] as const) {
      expect(b({ ...lage, reasoningEffort })).toBe(1024)
      expect(b({ ...lage, reasoningEffort, hasEdited: true })).toBe(2048)
    }
  })
  it('medium und high wie bisher, nach rotem Prüflauf und bei eigener Vorgabe keine Grenze von Forge', () => {
    for (const reasoningEffort of ['medium', 'high'] as const) {
      expect(b({ ...lage, reasoningEffort })).toBe(4096)
      expect(b({ ...lage, reasoningEffort, hasEdited: true })).toBe(8192)
    }
    expect(b({ ...lage, reasoningEffort: 'low', verifyRedStreak: 1 })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'low', baseBudget: 6000 })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'xhigh' })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'low', enabled: false })).toBeUndefined()
  })
})
