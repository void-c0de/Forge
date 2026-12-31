// @vitest-environment happy-dom
// Handy, Welle 91 „/komprimieren zeigt, was geschieht“: Sofort steht im Chat die Zeile „Fasst den Verlauf zusammen …“, danach an derselben Stelle
// das Ergebnis mit denselben Worten und Zahlen wie am PC (src/core/kuerzung.ts). Die Zeile ist keine Nachricht. Nur erfundene Daten, Mock-PC.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import type { Kuerzung } from '../../src/core/kuerzung'
import { App } from '../src/App'
import '../src/lib/mock'
import { stuecke } from '../src/lib/stuecke'
import { CH, type ChatMessage } from '../src/lib/types'
import { getClient, getState, resetForTests } from '../src/state/store'
import { verkleinern } from '../src/state/taten'
import { uiStand, uiVergessen } from '../src/state/ui'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const bis = (f: () => unknown): Promise<void> => vi.waitFor(async () => { await warte(5); if (!f()) throw new Error('noch nicht so weit') }, { timeout: 8000, interval: 10 })
const feld = (): HTMLTextAreaElement => q<HTMLTextAreaElement>('#feld')!
const schreib = (t: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(feld(), t)
  feld().dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 5))
})
const sende = async (t: string): Promise<void> => { await schreib(t); await act(async () => { q('.chat .go')!.click(); await new Promise((r) => setTimeout(r, 20)) }) }
/** Antwort des PCs auf das Zusammenfassen austauschen. */
function pc(f: (a: Record<string, unknown>) => Promise<unknown>): Record<string, unknown>[] {
  const c = getClient()!, echt = c.call.bind(c), rufe: Record<string, unknown>[] = []
  c.call = (<T,>(ch: string, ...a: unknown[]): Promise<T> => { if (ch !== CH.CONTEXT_COMPRESS) return echt<T>(ch, ...a); rufe.push(a[0] as Record<string, unknown>); return f(a[0] as Record<string, unknown>) as Promise<T> }) as typeof c.call
  return rufe
}
const seite = (): string => (q('.chat')?.textContent ?? '').replace(/\s+/g, ' ')
const K = (x: Partial<Kuerzung>): Kuerzung => ({ id: 'k1', method: 'summarize', at: 1000, nach: 2, stand: 'fertig', ...x })
const VERLAUF: ChatMessage[] = [
  { role: 'user', content: 'Erfundene erste Frage', createdAt: 1, runId: 'a' }, { role: 'assistant', content: 'Erfundene erste Antwort', createdAt: 2 },
  { role: 'user', content: 'Erfundene zweite Frage', createdAt: 3, runId: 'b' }, { role: 'assistant', content: 'Erfundene zweite Antwort', createdAt: 4 }
]

beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1&screen=chat')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await vi.waitFor(async () => { await warte(100); expect(feld() && getState().session).toBeTruthy() }, { timeout: 9000 })
})
afterEach(async () => { await act(async () => { root.unmount() }) })

describe('Stelle und Worte (ohne Oberfläche)', () => {
  const saetze = (l: Kuerzung[]): string[] => stuecke({ messages: VERLAUF, kuerzungen: l }).map((s) => (s.art === 'ich' ? `ich: ${s.text}` : s.art === 'gruppe' ? `zeile: ${s.schritte[0]!.satz}` : s.art))
  it('die Zeile steht vor der ersten eigenen Nachricht nach dem Befehl, sonst am Ende; der ganze Satz steht in der Zeile', () => {
    expect(saetze([K({ before: 42_000, after: 6_200, text: 'Erfundene Zusammenfassung' })])).toEqual(['ich: Erfundene erste Frage', 'text', 'zeile: Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer', 'ich: Erfundene zweite Frage', 'text'])
    expect(saetze([K({ nach: 4, stand: 'laeuft' })]).at(-1)).toBe('zeile: Fasst den Verlauf zusammen …')
    expect(saetze([K({ nach: 4, stand: 'fehler', grund: 'Der PC antwortet nicht.' })]).at(-1)).toBe('zeile: Zusammenfassen ging nicht: Der PC antwortet nicht.')
    expect(saetze([K({ nach: 4, stand: 'nichts' })]).at(-1)).toBe('zeile: Nichts gekürzt: Der Verlauf ist noch kurz, es gab nichts zusammenzufassen')
  })
  it('aufgetippt zeigt sie die Zusammenfassung; ein Fehlschlag ist als schlecht markiert', () => {
    const g = (k: Kuerzung): Record<string, unknown> => { const s = stuecke({ messages: VERLAUF, kuerzungen: [k] }).find((x) => x.art === 'gruppe' && x.key.startsWith('kz-')); return (s as unknown as { schritte: Record<string, unknown>[] }).schritte[0]! }
    expect(g(K({ text: 'Erfundene Zusammenfassung' }))).toMatchObject({ art: 'zusammen', text: 'Erfundene Zusammenfassung' })
    expect(g(K({ stand: 'fehler', grund: 'x' }))).toMatchObject({ schlecht: true })
  })
  it('kürzt Forge während eines Auftrags von selbst, nennt die Zeile dieselben Zahlen', () => {
    const l = stuecke({ messages: [VERLAUF[0]!, { role: 'assistant', content: 'Weiter.', createdAt: 2, extra: { compressed: { before: 52_300, after: 18_900, method: 'summarize', text: 'x' } } }] })
    expect(JSON.stringify(l)).toContain('52.300 → 18.900 Token, 64 % kürzer')
  })
})

describe('im Chat', () => {
  it('Beginn sofort, danach das Ergebnis mit Zahlen an derselben Stelle; keine Nachricht kommt dazu', async () => {
    let fertig!: (v: unknown) => void
    const rufe = pc(() => new Promise((r) => (fertig = r)))
    const id = getState().session!.id
    const vorher = getState().session!.messages.length
    await act(async () => { void verkleinern(id, 'achte auf die Tests'); await new Promise((r) => setTimeout(r, 20)) })
    expect(rufe).toEqual([{ sessionId: id, method: 'summarize', id: expect.stringMatching(/^k-/), fokus: 'achte auf die Tests' }])
    expect(getState().kuerzend[id]).toMatchObject({ stand: 'laeuft', nach: vorher })
    expect(seite()).toContain('Fasst den Verlauf zusammen …')
    await act(async () => { fertig({ removedTokens: 35_800, before: 42_000, after: 6_200, text: 'Erfundene Zusammenfassung' }); await new Promise((r) => setTimeout(r, 300)) })
    await bis(() => getState().kuerzend[id]?.stand === 'fertig')
    expect(seite()).toContain('Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer')
    expect(seite()).not.toContain('Fasst den Verlauf zusammen')
    expect(getState().session!.messages.length).toBe(vorher)
    expect(uiStand().meldung).toBeFalsy() // die Zeile sagt es, keine Meldung obendrauf
  })
  it('Fehlschlag: ein klarer Satz mit Grund in der Zeile', async () => {
    pc(async () => { throw new Error('Der Modell-Server antwortet nicht.') })
    const id = getState().session!.id
    await act(async () => { await verkleinern(id); await new Promise((r) => setTimeout(r, 20)) })
    expect(getState().kuerzend[id]).toMatchObject({ stand: 'fehler', grund: 'Der Modell-Server antwortet nicht.' })
    expect(seite()).toContain('Zusammenfassen ging nicht: Der Modell-Server antwortet nicht.')
  })
  it('ein älterer PC (antwortet ohne Zahlen): „Verlauf zusammengefasst“ steht trotzdem da', async () => {
    pc(async () => null)
    const id = getState().session!.id
    await act(async () => { await verkleinern(id); await new Promise((r) => setTimeout(r, 20)) })
    expect(seite()).toContain('Verlauf zusammengefasst')
  })
  it('läuft ein Auftrag, sagt die Meldung warum, und der getippte Text bleibt stehen', async () => {
    const rufe = pc(async () => null)
    await act(async () => { (await import('../src/state/store')).set({ activeRunId: 'r-erfunden' }) })
    await sende('/komprimieren achte auf die Tests')
    expect(feld().value).toBe('/komprimieren achte auf die Tests')
    expect(uiStand().meldung?.text).toContain('sobald der laufende Auftrag fertig ist')
    expect(rufe).toEqual([])
  })
})
