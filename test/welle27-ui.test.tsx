// Welle 27 Punkte 1, 5, 6, 7: Oberflaeche (vorgewärmt-Punkt nach fremdem Aufruf, Entwurf beim Vorwaermen, Grund je Runde mit
// cache_n) und Pruefer-Ablaufsteuerung (geaenderte Dateien fuer den Fix-Auftrag). Nur erfundene Testdaten; API = Mock.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PrewarmResult, PrueferState, TrustReport } from '../src/core/types'

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], result: { ok: true, promptTokens: 1000 } as PrewarmResult }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.prewarm = async (o) => {
    h.calls.push(o as Record<string, unknown>)
    return h.result
  }
  return { getApi: () => api, isMock: () => true }
})
import { CacheRounds } from '../src/renderer/src/components/ContextMeter'
import { getState, setStateForTests, prewarmKey, prewarmNow, onSlotDisplaced } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { PrueferManager } from '../src/main/pruefer-flow'

const session = {
  id: 's-erfunden-27', title: 'Erfunden', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Frage', createdAt: 1 }],
  stats: { contextWindow: 100_000, usedTokens: 12_000, usedPct: 12, lastPromptTokens: 12_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000, compressThresholdPct: 80 }
}
function base(): void {
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], prewarmed: null, contextOpen: false, toasts: [], mode: 'auto', model: 'm' })
}
beforeEach(() => {
  h.calls.length = 0
  base()
})

describe('Punkt 6: vorgewärmt-Punkt nach fremdem Aufruf loeschen', () => {
  it('fremder Absender (Pruefer, anderer Chat) loescht, eigener Chat nicht', () => {
    setStateForTests({ prewarmed: { key: prewarmKey()!, at: 1 } })
    onSlotDisplaced({ tag: `main:${session.id}` })
    expect(getState().prewarmed).not.toBeNull()
    onSlotDisplaced({ tag: 'Prüfer' })
    expect(getState().prewarmed).toBeNull()
    setStateForTests({ prewarmed: { key: prewarmKey()!, at: 1 } })
    onSlotDisplaced({ tag: 'main:anderer-chat' })
    expect(getState().prewarmed).toBeNull()
  })
})

describe('Punkt 5 / Welle 72: der Entwurf aendert das Vorwaermen nie', () => {
  it('Knopf: kein Entwurf im Aufruf, Schluessel haengt nur an Chat, Verlauf, Modus und Modell', async () => {
    const k0 = prewarmKey()
    setStateForTests({ drafts: { [session.id]: 'Analysiere den Parser, nur lesen' } })
    expect(prewarmKey()).toBe(k0)
    await prewarmNow()
    expect(Object.keys(h.calls.at(-1)!).sort()).toEqual(['mode', 'model', 'sessionId'])
  })
})

describe('Punkt 7: Kontext-Dialog - je Runde "neu eingelesen wegen …" mit cache_n', () => {
  it('Spalten aus Cache / neu eingelesen / Grund', () => {
    const st = { ...session.stats, cacheHistory: [{ at: 1_700_000_000_000, cacheTokens: 12_345, promptEvalTokens: 23_456, promptEvalMs: 46_000, cacheHitPct: 34, miss: true, reason: 'Forge-Zwischenaufruf (Unabhängiger Prüfer) hat den einzigen Cache-Platz (--parallel 1) belegt – RAM-Cache 2 GB zu klein für 50k' }] }
    const html = renderToStaticMarkup(<CacheRounds st={st as never} />)
    expect(html).toContain('aus Cache')
    expect(html).toContain('neu eingelesen wegen …')
    expect(html).toMatch(/12[.\s]?345/)
    expect(html).toContain('RAM-Cache 2 GB zu klein für 50k')
  })
})

describe('Punkt 1: Pruefer bekommt die geaenderten Dateien des Laufs (Fix-Auftrag mit Umriss)', () => {
  it('onRunEnd merkt Dateien, Fix-Laeufe ergaenzen; runFlow erhaelt sessionId + changedFiles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w27ui-'))
    const args: { sessionId?: string; files: string[] }[] = []
    const report = { task: 't', at: 1, level: 'belegt', levelText: '', summary: 'ok', tests: 0, green: 0, red: 0, cases: 0, edgeCases: [], found: 0, fixed: 0, rounds: 0, verdicts: [], discarded: [], notChecked: [], checklist: [], files: [] } as unknown as TrustReport
    const events: PrueferState[] = []
    const m = new PrueferManager({
      stateDir: () => join(dir, 'pruefer'),
      broadcast: (s) => events.push(s),
      getSession: () => ({ cwd: dir, messages: [{ role: 'user', content: 'Baue summe().', createdAt: 1 }] }),
      runFlow: async (a) => {
        args.push({ sessionId: a.sessionId, files: a.changedFiles?.() ?? [] })
        return report
      },
      startFix: () => ({ runId: 'fix1' }),
      waitRun: async () => ({ status: 'success' }),
      autoEnabled: () => true
    })
    m.onRunEnd({ runId: 'r1', sessionId: 's1', userInput: 'Baue summe() in drei Dateien.', status: 'success', verifyGreen: true, mode: 'auto', stages: 0, files: 3, changedFiles: ['a.js', 'b.js', 'c.js'] })
    await new Promise((r) => setTimeout(r, 20))
    expect(args).toEqual([{ sessionId: 's1', files: ['a.js', 'b.js', 'c.js'] }])
  })
})
