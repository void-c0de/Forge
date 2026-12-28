// @vitest-environment happy-dom
// Welle 74, Zitieren am Handy im echten DOM gegen die Mock-Verbindung der App: markieren, ein Tipp, Karte am Eingabefeld, senden, einreihen,
// Rückgängig, Neustart, Eintrag in der Auswahl-Leiste von Android. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nativ = vi.hoisted(() => ({ an: false, stand: [] as boolean[], hoerer: {} as Record<string, () => void> }))
vi.mock('../mobile/node_modules/@capacitor/core', async (echt) => ({
  ...(await echt<object>()),
  Capacitor: { getPlatform: () => (nativ.an ? 'android' : 'web'), isPluginAvailable: () => nativ.an, isNativePlatform: () => false },
  registerPlugin: (name: string) => name === 'ForgeZitat' ? {
    setze: async (o: { an: boolean }) => { nativ.stand.push(o.an) },
    addListener: async (ev: string, cb: () => void) => { nativ.hoerer[ev] = cb; return { remove: async () => { delete nativ.hoerer[ev] } } }
  } : new Proxy({}, { get: () => async () => ({}) })
}))
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Chat } from '../mobile/src/screens/Chat'
import { Meldung, Menue } from '../mobile/src/ui/Schwebend'
import { attachClient, getState, set } from '../mobile/src/state/store'
import { ladeZitateNeu, zitateVon } from '../mobile/src/lib/zitat'
import { mitZitaten } from '../src/core/zitat'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: ReturnType<typeof createRoot>
const rufe: [string, Record<string, unknown>][] = []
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
    const r = document.createRange()
    const i = n!.data.indexOf(wort)
    r.setStart(n!, i); r.setEnd(n!, i + wort.length)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(r)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await warte(ms)
}
const session = { id: 's1', title: 'Erfunden', cwd: '/p', model: 'm', mode: 'auto', createdAt: 1, updatedAt: 1, messages: [
  { role: 'user', content: 'Was macht der Zähler?', createdAt: 1000 },
  { role: 'assistant', content: 'Er zählt **jede volle Stunde** mit.', createdAt: 1001 }
] }

beforeEach(async () => {
  nativ.an = false; nativ.stand.length = 0; rufe.length = 0
  localStorage.clear(); ladeZitateNeu()
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: new Map() })
  const client = { state: 'connected', on: () => () => undefined, onEvent: () => () => undefined, onState: () => () => undefined, onReady: () => () => undefined, connect: () => undefined, close: () => undefined,
    call: async (ch: string, o: Record<string, unknown>) => { rufe.push([ch, o]); return ch === 'run:start' ? { runId: 'r1', title: '' } : ch === 'run:steer' ? { ok: true, id: 'st1' } : [] } }
  attachClient(client as never, { mock: true })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  set({ session: structuredClone(session) as never, screen: 'chat', activeRunId: null, queued: {}, steering: {}, toasts: [], runs: [], sessionLoading: false })
  await act(async () => { root.render(React.createElement('div', null, React.createElement(Chat), React.createElement(Meldung), React.createElement(Menue))) })
  rufe.length = 0
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals() })
const gesendet = (ch: string): Record<string, unknown>[] => rufe.filter(([c]) => c === ch).map(([, o]) => o)

describe('Zitieren am Handy', () => {
  it('ein Tipp: Knopf unter der Markierung, danach Karte und Schreibmarke im Eingabefeld; mehrere sind möglich', async () => {
    await markiere('.mk', 'jede volle Stunde')
    expect($('.zh')!.textContent).toBe('Zitieren')
    await tipp($('.zh'))
    expect($('.zh')).toBeNull()
    expect($('.zk-t')!.textContent).toBe('jede volle Stunde')
    expect(document.activeElement).toBe(feld())
    expect($('.zn')).toBeNull() // keine Blase, kein Notizfeld
    await markiere('.me', 'der Zähler')
    await tipp($('.zh'))
    expect(zitateVon('s1').map((z) => [z.text, z.art, z.stelle!.n])).toEqual([['jede volle Stunde', 'antwort', 1001], ['der Zähler', 'eigene', 1000]])
  })
  it('ohne Markierung verschwindet der Knopf; im Kopf der Seite gibt es keinen', async () => {
    await markiere('.mk', 'jede volle Stunde')
    await act(async () => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')) })
    await warte(140)
    expect($('.zh')).toBeNull()
    await markiere('.hd', 'Erfunden')
    expect($('.zh')).toBeNull()
  })
  it('gemeinsam senden: das Zitat steht vorn im Text und als Daten dabei, der Block in der Nachricht', async () => {
    await markiere('.mk', 'jede volle Stunde')
    await tipp($('.zh'))
    await tippe('Auch nachts?')
    await tipp($('button[aria-label="Senden"]'))
    const o = gesendet('run:start')[0]!
    expect(o.userInput).toBe('Aus deiner Antwort:\n> jede volle Stunde\n\nAuch nachts?')
    expect(o.zitate).toMatchObject({ laenge: 'Aus deiner Antwort:\n> jede volle Stunde'.length, liste: [{ text: 'jede volle Stunde' }] })
    expect($$('.zk')).toHaveLength(0)
    const b = $$('.me').at(-1)!
    expect(b.querySelector('.zq-t')!.textContent).toBe('jede volle Stunde')
    expect(b.textContent).toContain('Auch nachts?')
    expect(b.textContent).not.toContain('Aus deiner Antwort')
  })
  it('geht ohne eigenen Text; während eines Auftrags wird eingespeist oder eingereiht', async () => {
    await act(async () => { set({ activeRunId: 'r1' }) })
    await markiere('.mk', 'jede volle Stunde')
    await tipp($('.zh'))
    expect($('button[aria-label="Gleich mitgeben"]')).not.toBeNull() // nicht mehr „Anhalten“
    await act(async () => { $('button[aria-label="Gleich mitgeben"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) }) // lange drücken
    await tipp($$('.pop button').find((b) => b.textContent!.startsWith('Danach senden')))
    expect(getState().queued.s1).toEqual(['Aus deiner Antwort:\n> jede volle Stunde'])
    expect($('.wt')!.textContent).toContain('jede volle Stunde')
    expect($('.wt')!.textContent).not.toContain('Aus deiner Antwort')
    await markiere('.mk', 'volle')
    await tipp($('.zh'))
    await tipp($('button[aria-label="Gleich mitgeben"]'))
    await warte(5)
    expect(gesendet('run:steer')[0]).toMatchObject({ text: 'Aus deiner Antwort:\n> volle', zitate: { liste: [{ text: 'volle' }] } })
  })
  it('Entfernen mit „Rückgängig“; ein Neustart der App verliert nichts', async () => {
    await markiere('.mk', 'jede volle Stunde')
    await tipp($('.zh'))
    await tipp($('.zk-x'))
    expect($$('.zk')).toHaveLength(0)
    await tipp($('.ms button'))
    expect($$('.zk')).toHaveLength(1)
    await act(async () => { ladeZitateNeu() })
    expect($('.zk-t')!.textContent).toBe('jede volle Stunde')
  })
  it('Nachricht vom PC mit Zitat wird genauso gezeigt', async () => {
    const m = mitZitaten([{ id: 'a', art: 'datei', name: 'src/zeit.ts', text: 'const a = 1', notiz: 'Hier' }], 'Bitte ändern')
    await act(async () => { set({ session: { ...structuredClone(session), messages: [...session.messages, { role: 'user', content: `${m.text}\n\n[Harness] Hinweis`, zitate: m.zitate, createdAt: 1002 }] } as never }) })
    const b = $$('.me').at(-1)!
    expect(b.querySelector('.zq-t')!.textContent).toBe('const a = 1')
    expect(b.querySelector('.zq-n')!.textContent).toBe('Hier')
    expect(b.textContent).toContain('Bitte ändern')
    expect(b.textContent).not.toContain('Aus der Datei')
  })
})

describe('Eintrag in der Auswahl-Leiste von Android', () => {
  const neu = async (): Promise<void> => { nativ.an = true; await act(async () => { root.unmount() }); document.body.innerHTML = '<div id="root"></div>'; root = createRoot($('#root')!); await act(async () => { root.render(React.createElement(Chat)) }) }
  it('steht der Eintrag, bleibt der eigene Knopf weg; antippen hängt an, auch wenn Android die Markierung schon aufgehoben hat', async () => {
    await neu()
    expect(nativ.stand.at(-1)).toBe(true)
    await markiere('.mk', 'jede volle Stunde', 0)
    await act(async () => { nativ.hoerer.leiste!() })
    await warte(560)
    expect($('.zh')).toBeNull()
    await act(async () => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); nativ.hoerer.zitieren!() })
    expect($('.zk-t')!.textContent).toBe('jede volle Stunde')
  })
  it('kommt die Leiste nicht, erscheint der Knopf nach kurzer Zeit; im Eingabefeld ist der Eintrag aus', async () => {
    await neu()
    await markiere('.mk', 'jede volle Stunde', 140)
    expect($('.zh')).toBeNull()
    await warte(420)
    expect($('.zh')).not.toBeNull()
    await act(async () => { feld().focus(); feld().dispatchEvent(new Event('focusin', { bubbles: true })) })
    expect(nativ.stand.at(-1)).toBe(false)
    await act(async () => { root.unmount() })
    expect(nativ.stand.at(-1)).toBe(false)
    root = createRoot($('#root')!)
  })
})
