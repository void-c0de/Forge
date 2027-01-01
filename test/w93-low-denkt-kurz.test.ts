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
  it('medium wie bisher, high doppelt so viel (Welle 94), nach rotem Prüflauf und bei eigener Vorgabe keine Grenze von Forge', () => {
    expect([b({ ...lage, reasoningEffort: 'medium' }), b({ ...lage, reasoningEffort: 'medium', hasEdited: true })]).toEqual([4096, 8192])
    expect([b({ ...lage, reasoningEffort: 'high' }), b({ ...lage, reasoningEffort: 'high', hasEdited: true })]).toEqual([8192, 16384])
    expect(b({ ...lage, reasoningEffort: 'low', verifyRedStreak: 1 })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'low', baseBudget: 6000 })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'xhigh' })).toBeUndefined()
    expect(b({ ...lage, reasoningEffort: 'low', enabled: false })).toBeUndefined()
  })
})
