// @vitest-environment happy-dom
// Welle 47: langer Chat friert nicht mehr ein. Erfundene Unterhaltung mit 2000 Nachrichten (750 Tool-Ergebnisse) und 5000
// gestreamten Tokens: Tokens werden gebuendelt (wenige set()), alte Zeilen zeichnen nicht neu, nur ein Ausschnitt steht im DOM.
// Nur erfundene Testdaten (CLAUDE.md 5a); die Preload-API ist ein Mock, Ereignisse werden direkt eingespeist.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { langerChat } from './fixtures/langer-chat'

const h = vi.hoisted(() => ({ onEvent: null as ((e: unknown) => void) | null }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  return { getApi: () => api, isMock: () => true }
})
import ChatView, { CHAT_START, CHAT_WINDOW, chatRenderStats, stabilizeItems, buildChatItems } from '../src/renderer/src/components/ChatView'
import { bootstrap, setStateForTests, getState, storeSetCountForTests } from '../src/renderer/src/state/store'
import { stromAlles, stromText } from '../src/renderer/src/lib/strom'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const RUN = 'r-erfunden-lang'
const messages = langerChat(2000)
const session = { id: 's-erfunden-lang', title: 'Erfundener langer Chat', cwd: '/tmp/erfunden-lang', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages, stats: null }
const ev = (e: unknown): void => h.onEvent!(e)

describe('Welle 47: langer Chat (2000 Nachrichten, 5000 Tokens)', () => {
  let host: HTMLDivElement
  let root: Root
  beforeAll(async () => {
    await bootstrap()
    setStateForTests({ session: session as never, activeRunId: RUN, runs: [{ runId: RUN, sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }] as never })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterAll(() => { act(() => root.unmount()) })

  it('Einblenden: nur der Ausschnitt im DOM, Knopf für ältere Nachrichten', async () => {
    const t = performance.now()
    await act(async () => { root.render(<ChatView />) })
    const ms = performance.now() - t
    const rows = host.querySelectorAll('[data-mi]').length
    expect(rows).toBe(CHAT_START)
    expect(host.textContent).toContain('Ältere Nachrichten anzeigen')
    expect(ms).toBeLessThan(10_000) // grosszuegig (vorher: alle ≈ 750 Eintraege, ≈ 13 700 DOM-Knoten)
  })

  it('5000 Tokens: gebuendelt, alte Zeilen zeichnen nicht neu, Text vollständig', async () => {
    chatRenderStats.rows = 0
    chatRenderStats.byKey.clear()
    const sets0 = storeSetCountForTests()
    const t = performance.now()
    // 500 Bilder zu je 10 Tokens (≈ 600 Tokens/s bei 60 Bildern/s)
    for (let f = 0; f < 500; f++) {
      await act(async () => {
        for (let i = 0; i < 10; i++) ev({ type: 'token', runId: RUN, text: i === 0 && f % 50 === 0 ? '\n\nAbsatz ' : 'wort ', channel: f < 50 ? 'reasoning' : 'content' })
        stromAlles()
      })
    }
    const ms = performance.now() - t
    const sets = storeSetCountForTests() - sets0
    expect(sets).toBeLessThanOrEqual(5 + Math.ceil(ms / 450)) // nur „Gedanke läuft“, „Antwort läuft“ und das Tempo zweimal je Sekunde
    expect(chatRenderStats.rows).toBe(0) // keine Zeile des Verlaufs zeichnet wegen Tokens neu
    expect(stromText(RUN, 'content').length + stromText(RUN, 'reasoning').length).toBeGreaterThan(5000 * 4)
    expect(host.querySelector('.msg.assistant.live')?.textContent).toContain('Absatz')
    expect(ms).toBeLessThan(30_000) // grosszuegig; vorher ≈ 180 ms je Token (≈ 15 min fuer 5000)
  })

  it('neue Nachricht: nur die neue/letzte Zeile zeichnet, nicht der Verlauf', async () => {
    chatRenderStats.rows = 0
    chatRenderStats.byKey.clear()
    const t = performance.now()
    await act(async () => { ev({ type: 'message', runId: RUN, message: { role: 'assistant', content: 'Erfundene neue Antwort', createdAt: Date.now() } }) })
    expect(performance.now() - t).toBeLessThan(2_000)
    expect(chatRenderStats.rows).toBeLessThanOrEqual(3)
    expect(stromText(RUN, 'content')).toBe('') // Nachricht ersetzt den Live-Text
    expect(host.querySelector('.msg.assistant.live')).toBeNull()
  })

  it('Ältere Nachrichten anzeigen: Ausschnitt wächst um CHAT_WINDOW', async () => {
    const btn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Ältere Nachrichten anzeigen'))!
    await act(async () => { btn.click() })
    expect(host.querySelectorAll('[data-mi]').length).toBe(CHAT_START + CHAT_WINDOW + 1) // + die neue Antwort von eben
  })

  it('Ende des Laufs: Neu geladener Verlauf mit gleichem Inhalt zeichnet keine alten Zeilen neu', async () => {
    chatRenderStats.rows = 0
    const copy = JSON.parse(JSON.stringify(getState().session))
    await act(async () => { setStateForTests({ session: copy }) })
    expect(chatRenderStats.rows).toBe(0)
  })
})

describe('Welle 47: Eintraege stabil', () => {
  it('gleicher Inhalt -> gleiche Objekte, geaenderte Nachricht -> neues Objekt', () => {
    const msgs = langerChat(60)
    const a = stabilizeItems(new Map(), buildChatItems(msgs))
    const b = stabilizeItems(a.map, buildChatItems(JSON.parse(JSON.stringify(msgs))))
    expect(b.items.every((it, i) => it === a.items[i])).toBe(true)
    const changed = msgs.map((m, i) => (i === 59 ? { ...m, content: m.content + ' geändert' } : m))
    const c = stabilizeItems(b.map, buildChatItems(changed))
    expect(c.items.filter((it, i) => it !== b.items[i]).length).toBe(1)
  })
})
