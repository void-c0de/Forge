// @vitest-environment happy-dom
// Welle 74 „Ausgabe": laufender Text im Chat - an React vorbei, vollstaendig, je Auftrag gemerkt. Grobe Bremse gegen Rueckschritte: gezaehlt
// werden Zeichnungen und Taktschlaege, nie die Geschwindigkeit des Rechners. Nur erfundene Texte.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act, Profiler } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { langerChat } from './fixtures/langer-chat'

const h = vi.hoisted(() => ({ hoerer: [] as ((e: unknown) => void)[], chats: {} as Record<string, unknown> }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.hoerer.push(cb as (e: unknown) => void); return () => undefined }
  const get = api.sessions.get
  api.sessions.get = (id) => (h.chats[id] ? Promise.resolve(structuredClone(h.chats[id]) as never) : get(id))
  return { getApi: () => api, isMock: () => true }
})
import ChatView, { chatRenderStats } from '../src/renderer/src/components/ChatView'
import { bootstrap, getState, newSession, openSession, setStateForTests, storeSetCountForTests } from '../src/renderer/src/state/store'
import { stromAlles, stromAn, stromText } from '../src/renderer/src/lib/strom'
import { taktLaeuft, taktStand } from '../src/renderer/src/lib/takt'
import { DEFAULT_SETTINGS } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ev = (e: unknown): void => h.hoerer.forEach((f) => f(e))
const tok = (text: string, channel = 'content', runId = 'r1'): void => ev({ type: 'token', runId, text, channel })
const chat = (id: string, messages: unknown[]): unknown => ({ id, title: 'Erfundener Chat', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages, stats: null })
const lauf = (runId: string, sessionId: string): unknown => ({ runId, sessionId, title: 't', status: 'running', startedAt: 1, verifyGreen: false })
const klar = (el: Element | null): string => { const k = el?.cloneNode(true) as HTMLElement | undefined; k?.querySelectorAll('.cur, .cur-rest').forEach((x) => x.remove()); return (k?.textContent ?? '').trim() }

describe('laufender Text im Chat', () => {
  let host: HTMLDivElement
  let root: Root
  let gezeichnet = 0
  beforeAll(async () => { await bootstrap() })
  beforeEach(async () => {
    h.chats['a'] = chat('a', [{ role: 'user', content: 'Erfundene Frage', createdAt: 5 }])
    h.chats['b'] = chat('b', [{ role: 'user', content: 'Andere Frage', createdAt: 6 }])
    setStateForTests({ settings: DEFAULT_SETTINGS, runs: [lauf('r1', 'a'), lauf('r2', 'b')] as never, activeRunId: null, session: null })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    gezeichnet = 0
    await act(async () => { await openSession('a') })
    await act(async () => { root.render(<Profiler id="chat" onRender={() => { gezeichnet++ }}><ChatView /></Profiler>) })
  })
  afterEach(async () => {
    await act(async () => { ev({ type: 'done', runId: 'r1', status: 'aborted', finalMessage: '', verifyGreen: false }); ev({ type: 'done', runId: 'r2', status: 'aborted', finalMessage: '', verifyGreen: false }) })
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })
  const live = (): Element | null => host.querySelector('.msg.assistant.live')

  it('1000 Tokens: React zeichnet nur beim Anfang, der Text ist vollständig', async () => {
    await act(async () => { tok('Los') })
    const vorher = gezeichnet
    const sets = storeSetCountForTests()
    const t = performance.now()
    await act(async () => { for (let i = 0; i < 1000; i++) tok(` wort${i}`); stromAlles() })
    const wechsel = Math.ceil((performance.now() - t) / 450) + 1 // Tempo-Anzeige zweimal je Sekunde
    expect(storeSetCountForTests() - sets).toBeLessThanOrEqual(wechsel)
    expect(gezeichnet - vorher).toBeLessThanOrEqual(wechsel)
    expect(klar(live())).toBe('Los' + Array.from({ length: 1000 }, (_, i) => ` wort${i}`).join(''))
  })

  it('Wechsel in einen anderen Chat und zurück: Text, Gedanke, Schritt und Wartezeile sind noch da - und laufen inzwischen weiter', async () => {
    await act(async () => { tok('Ich denke nach.', 'reasoning'); tok('Erster Teil'); tok('Fremder Text', 'content', 'r2') })
    await act(async () => { await openSession('b') })
    expect(klar(live())).toBe('Fremder Text')
    await act(async () => { tok(' und zweiter Teil') })
    await act(async () => { await openSession('a') })
    expect(klar(live()?.querySelector('.md') ?? null)).toBe('Erster Teil und zweiter Teil')
    expect(getState().liveDenkt).toBe(true)
    // auch ueber den leeren Startbildschirm hinweg, mit laufendem Schritt
    await act(async () => { ev({ type: 'tool_pending', runId: 'r1', index: 0, name: 'write_file', path: 'src/zeit.ts' }) })
    await act(async () => { await newSession() })
    expect(getState().liveStep).toBeNull()
    await act(async () => { await openSession('b') })
    expect(host.textContent).not.toContain('zeit.ts')
    await act(async () => { await openSession('a') })
    expect(getState().liveStep?.path).toBe('src/zeit.ts')
  })

  it('fertige Antwort ersetzt den Live-Text ohne Lücke; die nächste beginnt leer', async () => {
    await act(async () => { tok('Halbe Antw') })
    await act(async () => { ev({ type: 'message', runId: 'r1', message: { role: 'assistant', content: 'Halbe Antwort, jetzt ganz.', createdAt: 9 } }); tok('Neue Runde') })
    expect(klar(live())).toBe('Neue Runde')
    expect([...host.querySelectorAll('.msg.assistant:not(.live) .md')].at(-1)?.textContent).toBe('Halbe Antwort, jetzt ganz.\n')
  })

  // Welle 75: unterbrochen, waehrend das Modell nur einen Schritt schrieb
  const frage = (runId: string): unknown => ({ type: 'message', runId, message: { role: 'user', content: 'Halt, erst erklären.', createdAt: 9 } })
  const schritt = (runId: string): unknown => ({ type: 'tool_pending', runId, index: 0, name: 'run_command', path: 'node --check erfunden.js' })
  it('mitten im Schritt unterbrochen: der halbe Schritt ist weg, unter der neuen Nachricht steht nur die neue Runde', async () => {
    await act(async () => { ev(schritt('r1')) })
    expect(host.textContent).toContain('erfunden.js')
    await act(async () => { ev({ type: 'round_restart', runId: 'r1' }); ev(frage('r1')); tok('Neuer Gedanke', 'reasoning') })
    expect(host.textContent).not.toContain('erfunden.js')
    expect(getState().liveStep).toBeNull()
  })
  it('auch ohne eigene Meldung räumt die eingespeiste Nachricht den alten Schritt weg', async () => {
    await act(async () => { tok('Alter Gedanke', 'reasoning'); ev(schritt('r1')) })
    await act(async () => { ev(frage('r1')) })
    expect(host.textContent).not.toContain('erfunden.js')
    await act(async () => { tok('Neuer Gedanke', 'reasoning'); stromAlles() })
    expect(stromText('r1', 'reasoning')).toBe('Neuer Gedanke')
  })
  it('unterbrochen, während ein anderer Chat offen ist: beim Zurückwechseln steht der alte Schritt nicht mehr da', async () => {
    for (const weg of [{ type: 'round_restart', runId: 'r1' }, frage('r1')]) {
      await act(async () => { ev(schritt('r1')) })
      await act(async () => { await openSession('b') })
      await act(async () => { ev(weg) })
      await act(async () => { await openSession('a') })
      expect(getState().liveStep).toBeNull()
      expect(host.textContent).not.toContain('erfunden.js')
    }
  })

  it('Abbruch: was schon da war, bleibt als Nachricht stehen', async () => {
    await act(async () => { tok('Bis hierhin ') ; tok('kam ich') })
    let zeigteAmEnde = ''
    act(() => { ev({ type: 'done', runId: 'r1', status: 'aborted', finalMessage: '', verifyGreen: false }); zeigteAmEnde = getState().session!.messages.at(-1)!.content })
    expect(getState().liveText).toBe(false)
    expect(zeigteAmEnde).toBe('Bis hierhin kam ich') // danach laedt das Fenster den Verlauf neu - der Kern hat den Text gespeichert (w74-ausgabe-kern)
    expect(stromText('r1', 'content')).toBe('')
  })

  it('Code, den das Modell in eine Datei schreibt: zählt zum Tempo und läuft aufgeklappt mit', async () => {
    const roh = JSON.stringify({ path: 'src/a.ts', content: 'export const a = 1\nexport const b = 2\n' })
    await act(async () => { ev({ type: 'tool_pending', runId: 'r1', index: 0, name: 'write_file', path: 'src/a.ts' }) })
    for (let i = 0; i < roh.length; i += 6) await act(async () => { ev({ type: 'tool_text', runId: 'r1', index: 0, name: 'write_file', text: roh.slice(i, i + 6) }) })
    expect(stromText('r1', 'code')).toBe('export const a = 1\nexport const b = 2\n')
    const knopf = host.querySelector<HTMLButtonElement>('.schritt[data-schritt=entsteht]')!
    expect(knopf.getAttribute('aria-expanded')).toBe('false')
    await act(async () => { knopf.click() })
    expect(klar(host.querySelector('.live-code'))).toContain('export const b = 2')
    await act(async () => { host.querySelector<HTMLButtonElement>('.schritt[data-schritt=entsteht]')!.click() })
    await act(async () => { await new Promise((r) => setTimeout(r, 650)) })
    expect(getState().liveTps).toBeGreaterThan(0)
  })

  it('Einstellung „fließt gleichmäßig“ aus: alles Angekommene steht im nächsten Bild da', async () => {
    setStateForTests({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, smoothStreaming: false } } })
    await act(async () => { tok('x') })
    await act(async () => { tok('y'.repeat(3000)); await new Promise((r) => setTimeout(r, 60)) })
    expect(klar(live())).toBe('x' + 'y'.repeat(3000))
  })

  it('nichts zu tun: der Takt steht', async () => {
    await act(async () => { tok('Kurzer Text.'); await new Promise((r) => setTimeout(r, 900)) })
    expect(klar(live())).toBe('Kurzer Text.')
    expect(taktLaeuft()).toBe(false)
    const n = taktStand.schlaege
    await new Promise((r) => setTimeout(r, 300))
    expect(taktStand.schlaege).toBe(n)
  })

  it('Text ohne Zuschauer kostet keinen Takt', () => {
    const n = taktStand.schlaege
    for (let i = 0; i < 200; i++) tok('im Hintergrund ', 'content', 'r2')
    expect(taktLaeuft()).toBe(false)
    expect(taktStand.schlaege).toBe(n)
    let gesehen = ''
    stromAn('r2', 'content', (s) => { gesehen = s.text.slice(0, s.gezeigt) })()
    expect(gesehen.length).toBe(200 * 15)
  })

  it('großer Chat: beim Öffnen nur der letzte Teil, während des Texts zeichnet keine Zeile', async () => {
    h.chats['lang'] = chat('lang', langerChat(1500))
    setStateForTests({ runs: [lauf('r1', 'lang')] as never })
    await act(async () => { await openSession('lang') })
    expect(host.querySelectorAll('[data-mi]').length).toBeLessThanOrEqual(40)
    await act(async () => { tok('Los') })
    chatRenderStats.rows = 0
    for (let i = 0; i < 50; i++) await act(async () => { tok(` mehr${i}`); stromAlles() })
    expect(chatRenderStats.rows).toBe(0)
  })
})
