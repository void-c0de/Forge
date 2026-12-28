// @vitest-environment happy-dom
// Welle 74, Zitieren am Handy: Nichts Geschriebenes geht verloren (keine Verbindung, Anhalten, Android beendet die App), Gelöschtes bleibt nicht
// liegen, und „Zitieren“ in der Leiste von Android wirkt nur auf Text im Verlauf. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nativ = vi.hoisted(() => ({ an: false, stand: [] as boolean[], hoerer: {} as Record<string, () => void> }))
vi.mock('../mobile/node_modules/@capacitor/core', async (echt) => ({
  ...(await echt<object>()),
  Capacitor: { getPlatform: () => (nativ.an ? 'android' : 'web'), isPluginAvailable: () => nativ.an, isNativePlatform: () => false },
  registerPlugin: (name: string) => name === 'ForgeZitat' ? {
    setze: async (o: { an: boolean }) => { nativ.stand.push(o.an) },
    addListener: async (ev: string, cb: () => void) => { nativ.hoerer[ev] = cb; return { remove: async () => { nativ.hoerer[ev] = () => undefined } } }
  } : new Proxy({}, { get: () => async () => ({}) })
}))
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Chat } from '../mobile/src/screens/Chat'
import { Meldung, Menue } from '../mobile/src/ui/Schwebend'
import { attachClient, getState, handleEvent, openSession, queueLater, set } from '../mobile/src/state/store'
import { stromVerbinden } from '../mobile/src/state/laufend'
import { trennen } from '../mobile/src/state/verbindung'
import { loeschen } from '../mobile/src/state/taten'
import { ladeZitateNeu, legeZitat, zitateVon } from '../mobile/src/lib/zitat'
import { ladeOffene } from '../mobile/src/lib/offen'
import { draftOf, setDraft } from '../mobile/src/lib/entwurf'
import { leereNachzueglerFuerTests } from '../src/core/nachzuegler'
import { mitZitaten, type Zitat } from '../src/core/zitat'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: ReturnType<typeof createRoot>
const rufe: [string, Record<string, unknown>][] = []
let start: () => Promise<unknown>
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms = 0): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: Element | null | undefined): Promise<void> => act(async () => { (e as HTMLElement).click() })
const feld = (): HTMLTextAreaElement => $('#feld') as HTMLTextAreaElement
const tippe = (t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(feld(), t)
  feld().dispatchEvent(new Event('input', { bubbles: true }))
})
const markiere = async (sel: string, wort: string, ms = 140): Promise<void> => {
  await act(async () => {
    const w = document.createTreeWalker($(sel)!, NodeFilter.SHOW_TEXT)
    let n = w.nextNode() as Text | null
    while (n && !n.data.includes(wort)) n = w.nextNode() as Text | null
    const i = n!.data.indexOf(wort)
    window.getSelection()!.setBaseAndExtent(n!, i, n!, i + wort.length)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await warte(ms)
}
const abwaehlen = (): Promise<void> => act(async () => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')) })
const Z: Zitat = { id: 'z1', art: 'antwort', text: 'jede volle Stunde' }
const chat = (id: string): Record<string, unknown> => ({ id, title: 'Erfunden', cwd: '/p', model: 'm', mode: 'auto', createdAt: 1, updatedAt: 1, messages: [
  { role: 'user', content: 'Was macht der Zähler?', createdAt: 1000 },
  { role: 'assistant', content: 'Er zählt **jede volle Stunde** mit.', createdAt: 1001 }
] })
const zeige = async (): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div><h2 id="kopf">Titel im Kopf einer Seite</h2>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(React.createElement('div', null, React.createElement(Chat), React.createElement(Meldung), React.createElement(Menue))) })
}

beforeEach(async () => {
  nativ.an = false; nativ.stand.length = 0; rufe.length = 0
  localStorage.clear(); ladeZitateNeu(); leereNachzueglerFuerTests(); ladeOffene()
  for (const id of ['s1', 's2']) setDraft(id, '')
  start = async () => ({ runId: 'r1', title: '' })
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: new Map() })
  const client = { state: 'connected', on: () => () => undefined, onEvent: () => () => undefined, onState: () => () => undefined, onReady: () => () => undefined, connect: () => undefined, close: () => undefined,
    call: async (ch: string, o: Record<string, unknown>) => { rufe.push([ch, o]); return ch === 'run:start' ? start() : ch === 'run:steer' ? { ok: true, id: 'st1' } : ch === 'session:get' ? chat(String(o)) : [] } }
  attachClient(client as never, { mock: true })
  set({ session: chat('s1') as never, screen: 'chat', activeRunId: null, queued: {}, steering: {}, toasts: [], runs: [], sessionLoading: false, sessions: [{ id: 's1' }, { id: 's2' }] as never })
  await zeige()
  rufe.length = 0
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals() })
const gesendet = (ch: string): Record<string, unknown>[] => rufe.filter(([c]) => c === ch).map(([, o]) => o)
const wechsel = async (): Promise<void> => {
  await act(async () => { await openSession('s2') })
  expect($$('.nz')).toHaveLength(0)
  await act(async () => { await openSession('s1') })
  await warte(5)
}
/** Android hat die App beendet: nur was im App-Speicher steht, ist noch da. */
const neustart = async (): Promise<void> => { await act(async () => { set({ queued: {}, steering: {}, activeRunId: null }); leereNachzueglerFuerTests(); ladeOffene(); ladeZitateNeu() }) }

describe('Nichts geht verloren', () => {
  it('kurz keine Verbindung: Nachricht und Zitat stehen nach Chatwechsel und Neustart noch da; noch einmal senden mit derselben Kennung', async () => {
    start = async () => { throw new Error('keine Verbindung') }
    await act(async () => { legeZitat('s1', Z) })
    await tippe('Bitte beheben')
    await tipp($('.go'))
    await warte(5)
    expect($$('.nz')).toHaveLength(1)
    await wechsel()
    expect($$('.nz')).toHaveLength(1)
    await neustart()
    await wechsel()
    expect($$('.nz')).toHaveLength(1)
    expect($('.nz')!.closest('.me')!.textContent).toContain('jede volle Stunde')
    start = async () => ({ runId: 'r2', title: '' })
    await tipp($('.nz button'))
    await warte(5)
    const [a, b] = gesendet('run:start')
    expect(b!.userInput).toBe(a!.userInput)
    expect(b!.sendeId).toBe(a!.sendeId)
    expect(b!.zitate).toMatchObject({ liste: [{ id: 'z1' }] })
    expect(localStorage.getItem('forge.offen')).toBe('{}')
  })
  it('kam sie doch an, steht sie nur einmal da (auch wenn die Uhren nicht ganz gleich gehen)', async () => {
    const m = mitZitaten([Z], 'Bitte beheben')
    localStorage.setItem('forge.offen', JSON.stringify({ s1: [{ text: m.text, zitate: m.zitate, at: 60_000 }] }))
    await neustart()
    set({ session: null })
    attachClient({ state: 'connected', on: () => () => undefined, onEvent: () => () => undefined, onState: () => () => undefined, onReady: () => () => undefined, connect: () => undefined, close: () => undefined,
      call: async (ch: string) => (ch === 'session:get' ? { ...chat('s1'), messages: [{ role: 'user', content: m.text, zitate: m.zitate, createdAt: 55_000 }] } : []) } as never, { mock: true })
    await act(async () => { await openSession('s1') })
    expect(getState().session!.messages).toHaveLength(1)
  })
  it('Anhalten: was noch wartete, steht wieder im Eingabefeld', async () => {
    await act(async () => { set({ activeRunId: 'r1' }); legeZitat('s1', Z) })
    await tippe('Andere Richtung')
    await tipp($('.go'))
    await warte(5)
    expect(feld().value).toBe('')
    const { text } = getState().steering['r1']![0]!
    await act(async () => { handleEvent({ type: 'steer', runId: 'r1', id: 'st1', text, state: 'dropped' }) })
    await warte(20)
    expect(feld().value).toBe('Andere Richtung')
    expect($$('.zk')).toHaveLength(1)
    // Nachrichten anderer Geräte kommen nicht ins eigene Feld
    await act(async () => { handleEvent({ type: 'steer', runId: 'r1', id: 'vom-pc', text: 'Vom PC', state: 'pending' }); handleEvent({ type: 'steer', runId: 'r1', id: 'vom-pc', text: 'Vom PC', state: 'dropped' }) })
    await warte(20)
    expect(feld().value).toBe('Andere Richtung')
  })
  it('Anhalten, solange der Auftrag selbst noch wartet: der Text steht wieder im Feld, nichts bleibt als „Nicht zugestellt“ im Chat', async () => {
    await tippe('Wartet hinter einem anderen Chat')
    await tipp($('.go'))
    await warte(20)
    expect($$('.me')).toHaveLength(2)
    await act(async () => { handleEvent({ type: 'done', runId: 'r1', status: 'aborted', finalMessage: '', verifyGreen: false } as never) })
    await warte(20)
    expect(feld().value).toBe('Wartet hinter einem anderen Chat')
    expect($$('.me')).toHaveLength(1)
    expect(document.body.textContent).not.toContain('Nicht zugestellt')
  })
  it('Eingereiht und die App beendet: sie steht danach im Chat und geht nicht von selbst hinaus', async () => {
    const m = mitZitaten([Z], 'Danach das')
    await act(async () => { set({ activeRunId: 'r1' }); queueLater('s1', m.text, m.zitate) })
    await neustart()
    await wechsel()
    expect(gesendet('run:start')).toHaveLength(0)
    expect($('.nz')!.closest('.me')!.textContent).toContain('Danach das')
    await tipp($('.nz button'))
    await warte(5)
    expect(gesendet('run:start')[0]).toMatchObject({ zitate: { liste: [{ id: 'z1' }] } })
  })
})

describe('Laufende Antwort', () => {
  it('Markiertes bleibt markiert, während Text dazukommt, und auch, wenn die Antwort fertig ist; der nächste Text erscheint wieder', async () => {
    const aus = stromVerbinden()
    const laufend = (): string => $$('.mk').at(-1)!.textContent!
    const text = 'Absatz eins steht hier.\n\nAbsatz zwei'
    await act(async () => { set({ activeRunId: 'r1', liveContent: text }) })
    await warte(400)
    expect(laufend()).toContain('Absatz eins steht hier.')
    await act(async () => {
      const w = document.createTreeWalker($$('.mk').at(-1)!, NodeFilter.SHOW_TEXT)
      const n = w.nextNode() as Text
      window.getSelection()!.setBaseAndExtent(n, 7, n, 18)
    })
    const markiert = (): string => window.getSelection()!.toString()
    expect(markiert()).toBe('eins steht ')
    await act(async () => { set({ liveContent: `${text} wächst weiter.` }) })
    await warte(600)
    expect(laufend()).toContain('wächst')
    expect(markiert()).toBe('eins steht ')
    await act(async () => { handleEvent({ type: 'message', runId: 'r1', message: { role: 'assistant', content: `${text} wächst weiter.`, createdAt: 2000 } as never }) })
    expect(window.getSelection()!.anchorNode!.parentElement!.closest('[data-mi="2"]')).not.toBeNull()
    expect(markiert()).toBe('eins steht ')
    await act(async () => { set({ liveContent: 'Noch etwas.' }) })
    await warte(400)
    expect(laufend().trim()).toBe('Noch etwas.')
    aus()
  })
})

describe('Gelöscht ist gelöscht', () => {
  const fuelle = (): void => {
    for (const id of ['s1', 's2']) { legeZitat(id, { ...Z, text: `geheim ${id}` }); setDraft(id, `geheim ${id}`) }
    localStorage.setItem('forge.offen', JSON.stringify({ s1: [{ text: 'geheim s1', at: 1 }], s2: [{ text: 'geheim s2', at: 1 }] }))
    leereNachzueglerFuerTests()
    ladeOffene()
  }
  const speicher = (): string => ['forge.zitate', 'forge.offen', 'forge.entwuerfe'].map((k) => localStorage.getItem(k) ?? '').join('')
  it('ein gelöschter Chat nimmt Text, Zitate und Wartendes mit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await act(async () => { fuelle(); const weg = loeschen({ id: 's2' } as never); await vi.advanceTimersByTimeAsync(9000); await weg })
      expect(speicher()).toContain('geheim s2') // Welle 79: zehn Sekunden lang „Rückgängig“, so lange bleibt auch das Angefangene
      await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
    } finally { vi.useRealTimers() }
    expect(speicher()).toContain('geheim s1')
    expect(speicher()).not.toContain('geheim s2')
  })
  it('beim Trennen bleibt nichts zurück', async () => {
    await act(async () => { fuelle(); await trennen() })
    await warte(450)
    expect(speicher()).not.toContain('geheim')
    expect(draftOf('s1')).toBe('')
  })
})

describe('Eintrag in der Leiste von Android', () => {
  const neu = async (): Promise<void> => { await act(async () => { root.unmount() }); nativ.an = true; await zeige() }
  it('außerhalb des Verlaufs markiert: der Eintrag ist aus, und antippen hängt keine frühere Stelle an', async () => {
    await neu()
    await markiere('.mk', 'jede volle Stunde', 0)
    await act(async () => { nativ.hoerer.leiste!() })
    expect(nativ.stand.at(-1)).toBe(true)
    await markiere('#kopf', 'Titel im Kopf', 200)
    expect(nativ.stand.at(-1)).toBe(false)
    await act(async () => { nativ.hoerer.zitieren!() })
    expect(zitateVon('s1')).toEqual([])
    await markiere('.mk', 'jede volle', 0)
    expect(nativ.stand.at(-1)).toBe(true)
  })
  it('die aufgehobene Markierung gilt nur einen Augenblick', async () => {
    await neu()
    await markiere('.mk', 'jede volle Stunde', 0)
    await abwaehlen()
    await act(async () => { nativ.hoerer.zitieren!() })
    expect(zitateVon('s1')).toHaveLength(1)
    await markiere('.mk', 'Er zählt', 0)
    await abwaehlen()
    await warte(1050)
    await act(async () => { nativ.hoerer.zitieren!() })
    expect(zitateVon('s1')).toHaveLength(1)
  })
})
