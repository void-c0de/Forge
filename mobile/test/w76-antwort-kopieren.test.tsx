// @vitest-environment happy-dom
// Handy: jede Antwort laesst sich wieder kopieren - im Fenster der Schritte, die zu ihr gehoeren, und unter „Teilen“ aus der Liste. Als
// Markdown, nicht als markierter Text. Fehler stehen einmal da. Erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import '../src/lib/mock'
import { antworten, antwortZu, stuecke } from '../src/lib/stuecke'
import type { ChatMessage } from '../src/lib/types'
import { initialState, reduceEvent } from '../src/state/reducer'
import { getState, resetForTests, set } from '../src/state/store'
import { uiVergessen } from '../src/state/ui'

const m = (role: ChatMessage['role'], content: string, x: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1_760_000_000_000, ...x })
const lesen = (id: string): ChatMessage => m('assistant', '', { toolCalls: [{ id, name: 'read_file', arguments: { path: 'src/zeit.ts' } }] })
const erg = (id: string): ChatMessage => m('tool', '1\tx', { toolCallId: id, toolName: 'read_file', ok: true })
const CHAT: ChatMessage[] = [
  m('user', 'Erste Frage', { runId: 'r1' }), lesen('a'), erg('a'), m('assistant', 'Zwischenstand'), lesen('b'), erg('b'), m('assistant', '**Erste** Antwort mit `Code`'),
  m('user', 'Nur plaudern', { runId: 'r2' }), m('assistant', 'Zweite Antwort'),
  m('user', 'Und noch', { runId: 'r3' }), m('assistant', 'Dritte Antwort'), lesen('c'), erg('c')
]

let root: Root
let kopiert: string[] = []
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const mit = (t: string, s = 'button'): HTMLElement | undefined => alle(s).filter((e) => e.textContent?.includes(t)).at(-1)
const tipp = (e: HTMLElement | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 20)) })
beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen(); kopiert = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { kopiert.push(t) } } })
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (q: string) => ({ matches: q.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1&screen=chat')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.querySelector('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1500)
  await act(async () => { set((s) => ({ activeRunId: null, session: { ...s.session!, messages: CHAT, runRecords: {} } })) })
})
afterEach(async () => { await act(async () => { root.unmount() }) })

describe('Antwort kopieren', () => {
  it('Schritte gehoeren zum Text danach, am Ende eines Auftrags zu seinem letzten Text', () => {
    const l = stuecke({ messages: CHAT })
    const g = l.filter((s) => s.art === 'gruppe').map((s) => antwortZu(l, s.key)?.text)
    expect(g).toEqual(['Zwischenstand', '**Erste** Antwort mit `Code`', 'Dritte Antwort'])
    expect(antworten(l).map((a) => a.text)).toEqual(['Dritte Antwort', 'Zweite Antwort', '**Erste** Antwort mit `Code`'])
  })
  it('im Fenster der Schritte: ein Knopf, kopiert Markdown', async () => {
    await tipp(alle('.chat .ln')[1])
    await tipp(mit('Antwort kopieren'))
    expect(kopiert).toEqual(['**Erste** Antwort mit `Code`'])
  })
  it('unter „Teilen“: aus der Liste, auch eine Antwort ganz ohne Schritte', async () => {
    await tipp(alle('.chat [aria-label="Mehr"]')[0])
    await tipp(mit('Teilen', '.pop button'))
    await tipp(mit('Frühere Antwort kopieren'))
    await warte(300)
    expect(alle('.kg .zwei').map((e) => e.textContent)).toEqual(['Dritte Antwort', 'Zweite Antwort', 'Erste Antwort mit Code'])
    await tipp(mit('Zweite Antwort', '.kg button'))
    expect(kopiert).toEqual(['Zweite Antwort'])
  })
})

describe('Fehler des Modell-Servers', () => {
  it('Karte mit Einzelheiten statt Karte und Hinweis mit demselben Satz', () => {
    const s = { ...initialState, session: { ...getState().session!, id: 's' }, activeRunId: 'r', runs: [{ runId: 'r', sessionId: 's', title: 't', status: 'running' as const, startedAt: 1, verifyGreen: false }] }
    const r = reduceEvent(s, { type: 'error', runId: 'r', message: 'Der Speicher der Grafikkarte reicht nicht.', detail: 'HTTP 500: {}', fatal: true, canContinue: true })
    expect(r.effects.toast).toBeUndefined()
    expect(r.patch.continueOffer).toEqual({ s: { runId: 'r', message: 'Der Speicher der Grafikkarte reicht nicht.', detail: 'HTTP 500: {}' } })
    expect(reduceEvent(s, { type: 'error', runId: 'r', message: 'Anderer Fehler', fatal: true }).effects.toast?.text).toBe('Anderer Fehler')
  })
})
