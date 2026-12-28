// Welle 15 Punkt 8 (Oberflaeche Desktop): Hinweis bei fehlender Modell-ID (Toast einmal je Paar, Titelleiste zeigt das genutzte
// Modell, Chip mit Warnung und Erklaerung), "geschätzt" beim Kontextfenster (Ring, Kontext-Dialog mit Erklaerung). Preload-API ist
// ein Mock (Ereignisse werden direkt eingespeist). Nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContextStats, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({ onEvent: null as ((e: unknown) => void) | null }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests } from '../src/renderer/src/state/store'
import { ContextDialog } from '../src/renderer/src/components/ContextMeter'
import { ModellMenue } from '../src/renderer/src/components/eingabe/Menues'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { modelFallbackText } from '../src/core/model-fallback'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const stats = (over: Partial<ContextStats> = {}): ContextStats => ({
  contextWindow: 77_824, usedTokens: 12_000, usedPct: 15, lastPromptTokens: 11_000, lastCompletionTokens: 40, tokensPerSecond: 20, lastResponseMs: 900,
  compressThresholdPct: 74.3, compressAtTokens: 57_824, warnAtTokens: 50_824, newChatAtTokens: 59_824, ...over
})
const session = (st: ContextStats | null) => ({
  id: 's-erfunden-w15p', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-w15p', mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }], stats: st
})

describe('Modell-ID fehlt auf dem Server', () => {
  it('Ereignis model_fallback: Toast einmal je Paar, Titelleiste/Sitzung zeigen das genutzte Modell; fremde Unterhaltung aendert nichts', async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    const s = session(null)
    setStateForTests({ session: s as never, activeRunId: 'r-w15p', model: 'Qwen3.8-27B-lokal', toasts: [], runs: [{ runId: 'r-w15p', sessionId: s.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }] })
    const ev = (e: RunEvent): void => h.onEvent!(e)
    const txt = modelFallbackText('Qwen3.8-27B-lokal', 'qwen-linux-erfunden')
    ev({ type: 'model_fallback', runId: 'r-w15p', wanted: 'Qwen3.8-27B-lokal', used: 'qwen-linux-erfunden', text: txt })
    expect(getState().toasts.map((t) => t.text)).toEqual([txt])
    expect(getState().model).toBe('qwen-linux-erfunden')
    expect(getState().session?.model).toBe('qwen-linux-erfunden')
    ev({ type: 'model_fallback', runId: 'r-w15p', wanted: 'Qwen3.8-27B-lokal', used: 'qwen-linux-erfunden', text: txt })
    expect(getState().toasts).toHaveLength(1) // nicht bei jedem Auftrag erneut
    // Lauf einer anderen Unterhaltung: Hinweis (neues Paar) ja, Modell der offenen Unterhaltung bleibt
    setStateForTests({ activeRunId: null, runs: [{ runId: 'r-anders', sessionId: 's-anders', title: 't', status: 'running', startedAt: 1, verifyGreen: false }] })
    ev({ type: 'model_fallback', runId: 'r-anders', wanted: 'anderes', used: 'qwen-linux-erfunden', text: modelFallbackText('anderes', 'qwen-linux-erfunden') })
    expect(getState().toasts).toHaveLength(2)
    expect(getState().model).toBe('qwen-linux-erfunden')
  })

  it('Modell-Knopf am Eingabefeld: farbig und Erklaerung, solange das eingestellte Modell fehlt', () => {
    setStateForTests({
      model: 'Qwen3.8-27B-lokal', modelsLoading: false,
      modelsInfo: { status: 'ok', models: [{ id: 'qwen-linux-erfunden', loaded: true }], current: 'Qwen3.8-27B-lokal', fromCache: false, fetchedAt: 1, fallback: { wanted: 'Qwen3.8-27B-lokal', used: 'qwen-linux-erfunden' } }
    })
    const html = renderToStaticMarkup(<ModellMenue />)
    expect(html).toContain('pl modell warn')
    expect(html).toContain('Modell „Qwen3.8-27B-lokal“ gibt es auf dem Modell-Server nicht – Forge nutzt „qwen-linux-erfunden“')
    setStateForTests({ modelsInfo: { status: 'ok', models: [{ id: 'Qwen3.8-27B-lokal' }], current: 'Qwen3.8-27B-lokal', fromCache: false, fetchedAt: 1 } })
    const ok = renderToStaticMarkup(<ModellMenue />)
    expect(ok).not.toContain('warn')
    expect(ok).toMatch(/title="Qwen3\.8-27B-lokal\n/)
  })
})

describe('Kontextfenster "geschätzt"', () => {
  it('Kontext-Dialog: Zahl mit "geschätzt" und Erklaerung (Server meldet n_ctx nicht); vom Server ohne Zusatz; Einstellung benannt', () => {
    setStateForTests({ settings: DEFAULT_SETTINGS, contextOpen: true, activeRunId: null, runs: [], session: session(stats({ contextWindowSource: 'estimated' })) as never })
    let t = text(renderToStaticMarkup(<ContextDialog />))
    expect(t).toContain('Kontextfenster 77.824 (geschätzt)')
    expect(t).toMatch(/Geschätzt: Der Modell-Server hat seine Kontextgröße \(n_ctx\) nicht gemeldet/)
    setStateForTests({ session: session(stats({ contextWindow: 98_304, contextWindowSource: 'server' })) as never })
    t = text(renderToStaticMarkup(<ContextDialog />))
    expect(t).toContain('Kontextfenster 98.304')
    expect(t).not.toContain('98.304 (geschätzt)')
    expect(t).not.toContain('Geschätzt:')
    setStateForTests({ session: session(stats({ contextWindow: 40_000, contextWindowSource: 'settings' })) as never })
    expect(text(renderToStaticMarkup(<ContextDialog />))).toContain('Kontextfenster 40.000 (aus der Einstellung)')
    // alte Sitzung ohne Quelle: wie bisher, ohne Zusatz
    setStateForTests({ session: session(stats()) as never })
    expect(text(renderToStaticMarkup(<ContextDialog />))).not.toContain('77.824 (geschätzt)')
  })
})
