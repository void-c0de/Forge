// Welle 24 (Oberflaeche PC + App): Lesebestaetigung unter der eigenen Nachricht - lokal sofort "gesendet", Ereignis 'delivery'
// macht "gelesen", Fehlstart "nicht zugestellt" mit "Neu senden", Tooltips, relative Zeit. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  onEvent: null as ((e: unknown) => void) | null,
  started: [] as Record<string, unknown>[],
  failStart: false
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => {
    if (h.failStart) throw new Error('Hauptprozess nicht erreichbar (erfunden)')
    h.started.push(o as Record<string, unknown>)
    return { runId: `r-24-${h.started.length}` }
  }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, send, resendFailed } from '../src/renderer/src/state/store'
import { DeliveryStatus } from '../src/renderer/src/components/MessageActions'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const T = 1_760_000_000_000
const session = { id: 's-erfunden-24', title: 'Erfunden', cwd: '/tmp/erfunden-24', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [] as ChatMessage[], stats: null }
let booted = false
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.started.length = 0
  h.failStart = false
  setStateForTests({ settings: DEFAULT_SETTINGS, session: { ...session, messages: [] } as never, activeRunId: null, runs: [], toasts: [], continueOffer: {} })
})
const lastUser = (): ChatMessage => getState().session!.messages.filter((m) => m.role === 'user').at(-1)!

describe('Welle 24: Store am PC', () => {
  it('Senden -> sofort "gesendet"; delivery-Ereignis -> "gelesen"', async () => {
    await send('Erfundene Aufgabe')
    expect(lastUser().delivery).toBe('sent')
    const runId = getState().activeRunId!
    h.onEvent!({ type: 'delivery', runId, createdAt: lastUser().createdAt, state: 'read' } satisfies RunEvent)
    expect(lastUser().delivery).toBe('read')
  })

  it('Start-Aufruf scheitert -> "nicht zugestellt"; "Neu senden" schickt denselben Text neu', async () => {
    h.failStart = true
    await send('Erfunden, bitte neu')
    expect(lastUser().delivery).toBe('failed')
    h.failStart = false
    await resendFailed(lastUser().createdAt)
    expect(h.started.at(-1)?.userInput).toBe('Erfunden, bitte neu')
    expect(getState().session!.messages.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(lastUser().delivery).toBe('sent')
  })

  it('Fehlstart vor dem Agenten (fataler Fehler, z. B. Server startet nicht) -> "nicht zugestellt"; gelesene Nachricht bleibt', async () => {
    await send('Erfunden')
    const runId = getState().activeRunId!
    h.onEvent!({ type: 'error', runId, message: 'Modell-Server startet nicht (erfunden)', fatal: true } satisfies RunEvent)
    expect(lastUser().delivery).toBe('failed')
    await send('Zweite erfundene Aufgabe')
    const r2 = getState().activeRunId!
    h.onEvent!({ type: 'delivery', runId: r2, createdAt: lastUser().createdAt, state: 'read' } satisfies RunEvent)
    h.onEvent!({ type: 'error', runId: r2, message: 'Antwort brach ab (erfunden)', fatal: true, canContinue: true } satisfies RunEvent)
    expect(lastUser().delivery).toBe('read')
  })
})

describe('Welle 24: Anzeige', () => {
  const m = (delivery?: ChatMessage['delivery']): ChatMessage => ({ role: 'user', content: 'x', createdAt: T, ...(delivery ? { delivery } : {}) })
  it('PC: Zeit, im Tooltip genaue Zeit und Stand; Zeichen nur bei „Nicht zugestellt“ (Welle 74), mit Neu-senden-Knopf', () => {
    const read = renderToStaticMarkup(<DeliveryStatus msg={m()} now={T + 61_000} />) // alter Chat ohne Feld = gelesen
    expect(read).toContain('vor 1 Minute')
    expect(read).not.toContain('data-icon')
    expect(renderToStaticMarkup(<DeliveryStatus msg={m('sent')} now={T} />)).not.toContain('data-icon')
    expect(read).toMatch(/class="w24-time" title="\d{2}\.\d{2}\.\d{4}[^"]*Gelesen von Forge"/)
    expect(renderToStaticMarkup(<DeliveryStatus msg={m('sent')} now={T} />)).toContain('· Gesendet"')
    expect(renderToStaticMarkup(<DeliveryStatus msg={m('sent')} queued now={T} />)).toContain('· Wartet in der Warteschlange"')
    const failed = renderToStaticMarkup(<DeliveryStatus msg={m('failed')} now={T} />)
    expect(failed).toContain('Neu senden')
    expect(failed).toContain('data-icon="warn"')
    expect(failed).toMatch(/<button[^>]*title="[^"]{10,}"[^>]*>Neu senden/) // Hilfetext
  })
})
