// @vitest-environment happy-dom
// Welle 74, Zitieren: Nichts, was der Benutzer geschrieben hat, geht verloren - Senden schlägt fehl, Stopp, Start im Hintergrund scheitert, Forge
// wird mit wartender Nachricht oder offener Blase geschlossen. Echtes DOM gegen die Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { abortRun, enqueue, getState, openSession, setStateForTests, steerActiveRun, undoSend } from '../src/renderer/src/state/store'
import { legeZitat, leereZitateFuerTests, setzeEntwuerfe, zitateVon } from '../src/renderer/src/state/zitate'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { leereNachzueglerFuerTests, merkeUnterwegs, mitNichtZugestellten, setzeOffene, unterwegsNach } from '../src/core/nachzuegler'
import { mitZitaten, type Zitat } from '../src/core/zitat'
import type { ChatMessage, Entwuerfe, Entwurf, Session } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let SID = ''
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms = 0): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const klick = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click() })
const feld = (): HTMLTextAreaElement => $('.composer .feld textarea') as HTMLTextAreaElement
const notiz = (): HTMLTextAreaElement => $('.zn textarea') as HTMLTextAreaElement
const tippe = (f: HTMLTextAreaElement, t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, t)
  f.setSelectionRange(t.length, t.length)
  f.dispatchEvent(new Event('input', { bubbles: true }))
})
const taste = (e: Element, key: string, o: KeyboardEventInit = {}): Promise<void> => act(async () => { e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) })
/** Text im ersten passenden Knoten markieren und die Maus loslassen. */
const markiere = (sel: string, wort: string): Promise<void> => act(async () => {
  for (const e of $$(sel)) {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const i = n.data.indexOf(wort)
      if (i < 0) continue
      const r = document.createRange()
      r.setStart(n, i)
      r.setEnd(n, i + wort.length)
      const s = window.getSelection()!
      s.removeAllRanges()
      s.addRange(r)
      const p = new Event('pointerup', { bubbles: true }) as Event & { button: number }
      Object.defineProperty(p, 'button', { value: 0 })
      e.dispatchEvent(p)
      await new Promise((x) => setTimeout(x, 5))
      return
    }
  }
  throw new Error(`nicht gefunden: ${wort}`)
})
let gemalt: Map<string, { r: Range[] }>

const V: ChatMessage[] = [
  { role: 'user', content: 'Was macht der Zähler im Beispiel?', createdAt: 1000 },
  { role: 'assistant', content: 'Er zählt **jede volle Stunde** mit.\n\nDanach beginnt er von vorn.', reasoning: 'Erst überlegen, dann antworten.', createdAt: 1001 },
  { role: 'user', content: 'Und nachts?', createdAt: 1002 },
  { role: 'assistant', content: 'Nachts zählt er auch.', createdAt: 1003 }
]
const chat = (id: string, messages: ChatMessage[]): Session => ({ ...getState().session!, id, title: 'Erfunden', messages: messages.map((m) => ({ ...m })) })

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  gemalt = new Map()
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: gemalt })
  vi.stubGlobal('Highlight', class { r: Range[]; constructor(...r: Range[]) { this.r = r } })
  localStorage.clear()
  leereZitateFuerTests()
  leereNachzueglerFuerTests()
  setStateForTests({ settings: DEFAULT_SETTINGS, drafts: {}, asks: [], permissions: [], toasts: [], steering: {}, queued: {}, tasks: {}, runNotes: {}, activeRunId: null, waitProgress: null, continueOffer: {} })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  SID = getState().sessions.find((s) => !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(SID) })
  await act(async () => { setStateForTests({ session: chat(SID, V), toasts: [], runs: [], hooksPrompt: null }) })
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const Z: Zitat = { id: 'z1', art: 'antwort', text: 'jede volle Stunde', notiz: 'Auch nachts?' }
/** Was gerade auf der Platte stuende (alles Gemerkte sofort schreiben, wie beim Schliessen). */
let platte: Entwuerfe = {}
const schliessen = async (): Promise<void> => { await act(async () => { window.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pageshow')) }) }
/** Forge neu gestartet: Speicher leer, die Entwuerfe von der Platte. */
const neustart = async (): Promise<void> => {
  await schliessen()
  const da = structuredClone(platte)
  leereZitateFuerTests()
  leereNachzueglerFuerTests()
  await act(async () => { setStateForTests({ queued: {}, steering: {}, activeRunId: null, drafts: Object.fromEntries(Object.entries(da).flatMap(([id, e]) => (e.text ? [[id, e.text]] : []))) }); setzeEntwuerfe(da); setzeOffene(da, new Set()) })
  await wechsel()
}
/** Anderen Chat oeffnen und zurueck (der Verlauf kommt dabei neu vom Hauptprozess). */
const wechsel = async (): Promise<void> => {
  const anderer = getState().sessions.find((s) => s.id !== SID && !s.id.startsWith('demo'))!.id
  await act(async () => { await openSession(anderer) })
  expect(document.body.textContent).not.toContain('Nicht zugestellt')
  await act(async () => { await openSession(SID) })
  await warte(5)
}
const fehlt = (): HTMLElement[] => $$('.chat [data-delivery="failed"]')
beforeEach(() => {
  platte = {}
  ;(getApi() as { drafts?: unknown }).drafts = { load: async () => ({}), save: async ({ id, ...e }: Entwurf & { id: string }) => { platte[id] = structuredClone(e) } }
})

describe('Senden schlägt fehl', () => {
  const sende = async (): Promise<void> => {
    await act(async () => { legeZitat(Z) })
    await tippe(feld(), 'Bitte beheben')
    await taste(feld(), 'Enter')
    await warte(10)
  }
  it('Nachricht, Zitat und Notiz stehen nach Chatwechsel und Neustart noch da; „Neu senden“ schickt alles', async () => {
    const start = vi.spyOn(getApi().runs, 'start').mockRejectedValue(new Error('keine Verbindung'))
    await sende()
    expect(fehlt()).toHaveLength(1)
    await wechsel()
    expect(fehlt()).toHaveLength(1)
    await neustart()
    expect(fehlt()).toHaveLength(1)
    const zeile = fehlt()[0]!.closest('[data-mi]')!
    expect(zeile.textContent).toContain('jede volle Stunde')
    expect(zeile.textContent).toContain('Auch nachts?')
    expect(zeile.textContent).toContain('Bitte beheben')
    start.mockResolvedValue({ runId: 'r9', title: '' } as never)
    await klick(zeile.querySelector('.w24-resend'))
    await warte(5)
    expect(start.mock.calls.at(-1)![0]).toMatchObject({ sessionId: SID, zitate: { liste: [{ id: 'z1', notiz: 'Auch nachts?' }] } })
    expect(start.mock.calls.at(-1)![0].userInput).toContain('Bitte beheben')
    await schliessen()
    expect(platte[SID]!.offen).toMatchObject([{ lauf: 'r9' }]) // unterwegs, bis sie im Verlauf steht
  })
  it('„Bearbeiten“ holt sie ins Eingabefeld zurück, samt Anhängen; danach ist sie im Verlauf weg', async () => {
    vi.spyOn(getApi().runs, 'start').mockRejectedValue(new Error('keine Verbindung'))
    await sende()
    await klick([...fehlt()[0]!.closest('.w7-msg-foot')!.querySelectorAll('button')].find((b) => b.textContent!.includes('Bearbeiten')))
    await warte(10)
    expect(fehlt()).toHaveLength(0)
    expect(feld().value).toBe('Bitte beheben')
    expect($('.composer .zk-n')!.textContent).toBe('Auch nachts?')
    await wechsel()
    expect(fehlt()).toHaveLength(0)
    expect(feld().value).toBe('Bitte beheben')
  })
  it('kam sie doch an, steht sie nicht doppelt da', async () => {
    const m = mitZitaten([Z], 'Bitte beheben')
    await act(async () => { setzeOffene({ [SID]: { offen: [{ text: m.text, zitate: m.zitate, at: 5000 }] } }, new Set()) })
    vi.spyOn(getApi().sessions, 'get').mockImplementation(async (id) => chat(id, id === SID ? [...V, { role: 'user', content: `${m.text}\n\n[Harness] Hinweis`, zitate: m.zitate, createdAt: 5010, runId: 'r1' }] : V))
    await wechsel()
    expect(fehlt()).toHaveLength(0)
    expect($$('.chat .msg.user').filter((e) => e.textContent!.includes('Bitte beheben'))).toHaveLength(1)
  })
  it('neuer Chat lässt sich nicht anlegen: Text und Zitat stehen wieder im Feld', async () => {
    await act(async () => { setStateForTests({ session: null }) })
    vi.spyOn(getApi().sessions, 'create').mockRejectedValue(new Error('Platte voll'))
    await sende()
    await warte(10)
    expect(feld().value).toBe('Bitte beheben')
    expect($$('.composer .zk')).toHaveLength(1)
  })
})

describe('Unterwegs', () => {
  const n = { text: 'Erfunden', at: 7000 }
  const da = (): number => mitNichtZugestellten(chat('x', V)).messages.length - V.length
  it('scheitert oder stoppt der Auftrag vor der Nachricht, bleibt sie; ist sie im Verlauf, nicht', () => {
    merkeUnterwegs('r1', 'x', n)
    unterwegsNach({ type: 'message', runId: 'r1', message: { role: 'user', content: 'Erfunden', createdAt: 7001, runId: 'r1' } })
    unterwegsNach({ type: 'error', runId: 'r1', message: 'aus', fatal: true })
    expect(da()).toBe(0)
    merkeUnterwegs('r2', 'x', n)
    expect(da()).toBe(0)
    unterwegsNach({ type: 'error', runId: 'r2', message: 'Server startet nicht', fatal: true })
    expect(da()).toBe(1)
  })
})

describe('Im Hintergrund starten schlägt fehl', () => {
  it.each([['Strg Enter', 'Text im Hintergrund'], ['/bg', '/bg Text im Hintergrund']])('%s: Text, Zitat und Notiz sind wieder da', async (wie, text) => {
    vi.spyOn(getApi().bgTasks!, 'start').mockRejectedValue(new Error('geht nicht'))
    await act(async () => { legeZitat(Z) })
    await tippe(feld(), text)
    await taste(feld(), 'Enter', wie === 'Strg Enter' ? { ctrlKey: true } : {})
    await warte(10)
    expect(feld().value).toBe(text)
    expect($('.composer .zk-n')!.textContent).toBe('Auch nachts?')
  })
})

describe('Wartende Nachrichten', () => {
  it('Stopp: was noch auf den laufenden Auftrag wartete, steht wieder im Eingabefeld', async () => {
    await tippe(feld(), 'Los')
    await taste(feld(), 'Enter')
    await warte(5)
    await act(async () => { legeZitat(Z) })
    await tippe(feld(), 'Andere Richtung')
    await taste(feld(), 'Enter')
    await warte(5)
    expect(feld().value).toBe('')
    expect(Object.values(getState().steering).flat()).toHaveLength(1)
    await act(async () => { await abortRun() })
    await warte(700)
    expect(feld().value).toBe('Andere Richtung')
    expect($('.composer .zk-n')!.textContent).toBe('Auch nachts?')
    expect(getState().toasts.some((t) => t.text.includes('wartende Nachricht'))).toBe(true)
    expect(Object.values(getState().steering).flat()).toHaveLength(0)
  })
  it('Stopp, während ein anderer Chat offen ist: sie bleibt in ihrem Chat', async () => {
    await tippe(feld(), 'Los')
    await taste(feld(), 'Enter')
    await warte(5)
    const lauf = getState().activeRunId!
    const m = mitZitaten([Z], 'Andere Richtung')
    await act(async () => { await steerActiveRun(m.text, [], false, m.zitate) })
    await act(async () => { await openSession(getState().sessions.find((s) => s.id !== SID && !s.id.startsWith('demo'))!.id); await abortRun(lauf) })
    await warte(700)
    expect(feld().value).toBe('')
    await act(async () => { await openSession(SID) })
    expect(fehlt()[0]!.closest('[data-mi]')!.textContent).toContain('Andere Richtung')
  })
  it('Eingereiht und Forge geschlossen: sie steht danach als „Nicht zugestellt“ im Chat und geht nicht von selbst hinaus', async () => {
    await act(async () => { setStateForTests({ activeRunId: 'r1' }) })
    const m = mitZitaten([Z], 'Danach das')
    await act(async () => { enqueue(SID, m.text, ['/p/plan.md'], m.zitate) })
    const start = vi.spyOn(getApi().runs, 'start').mockResolvedValue({ runId: 'r2', title: '' } as never)
    await neustart()
    expect(start).not.toHaveBeenCalled()
    expect(fehlt()[0]!.closest('[data-mi]')!.textContent).toContain('Danach das')
    await klick(fehlt()[0]!.querySelector('.w24-resend'))
    await warte(5)
    expect(start.mock.calls[0]![0]).toMatchObject({ attachments: ['/p/plan.md'], zitate: { liste: [{ id: 'z1' }] } })
  })
  it('„Rückgängig“ legt den Text zurück ins Feld seines Chats, auch wenn inzwischen ein anderer offen ist', async () => {
    const m = mitZitaten([Z], 'Senden rückgängig')
    ;(getApi().runs as { editMessage?: unknown }).editMessage = async () => ({ session: chat(SID, V), text: m.text, zitate: m.zitate, runIds: ['r1'], restored: [], conflicts: [], errors: [] })
    await act(async () => { await openSession(getState().sessions.find((s) => s.id !== SID && !s.id.startsWith('demo'))!.id) })
    await act(async () => { await undoSend(SID, 'r1', m.text) })
    expect(feld().value).toBe('')
    await act(async () => { await openSession(SID) })
    await warte(5)
    expect(feld().value).toBe('Senden rückgängig')
    expect($$('.composer .zk')).toHaveLength(1)
  })
})

describe('Offene Blase', () => {
  it('Forge wird mit angefangener Notiz geschlossen: danach steht die Karte am Eingabefeld', async () => {
    await markiere('.chat .md', 'jede volle Stunde')
    await klick($('.zl button'))
    await tippe(notiz(), 'meine Notiz')
    expect($$('.composer .zk')).toHaveLength(0)
    await schliessen()
    expect(platte[SID]!.zitate).toMatchObject([{ text: 'jede volle Stunde', notiz: 'meine Notiz' }])
    // geschlossen ohne Anhaengen: nichts bleibt zurueck
    await taste(notiz(), 'Escape')
    await schliessen()
    expect(platte[SID]!.zitate).toEqual([])
    expect(zitateVon(SID)).toEqual([])
  })
})
