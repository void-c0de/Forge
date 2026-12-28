// @vitest-environment happy-dom
// Zitieren aus den Fenstern der App (Schritte, Gedanken, Dateien, Änderungen) und Bilder an Zitaten. Erfundene Daten (MockClient).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { mitZitaten, type Zitat } from '../../src/core/zitat'
import { App } from '../src/App'
import { dateiFenster } from '../src/blatt/Datei'
import '../src/lib/mock'
import { holeZitate, ladeZitateNeu, zitateVon } from '../src/lib/zitat'
import { getState, resetForTests, set } from '../src/state/store'
import { uiStand, uiVergessen } from '../src/state/ui'
import { oeffneChat } from '../src/ui/gehen'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })
async function markiere(kasten: HTMLElement | null, wort: string): Promise<void> {
  await act(async () => {
    const w = document.createTreeWalker(kasten!, NodeFilter.SHOW_TEXT)
    let n = w.nextNode() as Text | null
    while (n && !n.data.includes(wort)) n = w.nextNode() as Text | null
    if (!n) throw new Error(`„${wort}“ steht hier nicht: ${kasten!.textContent!.slice(0, 200)}`)
    const r = document.createRange(), i = n.data.indexOf(wort)
    r.setStart(n, i); r.setEnd(n, i + wort.length)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await warte(150)
}
/** Auf den Zustand warten, nicht auf die Uhr. */
const bis = async (f: () => boolean, ms = 4000): Promise<void> => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await warte(30) }
const id = (): string => getState().session!.id
beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen(); ladeZitateNeu()
  vi.stubGlobal('CSS', { escape: (x: string) => x, supports: () => false, highlights: new Map() })
  vi.stubGlobal('Highlight', class { r: Range[]; constructor(...r: Range[]) { this.r = r } })
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '?mock=1')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1100)
  await act(async () => { oeffneChat('s1') })
  await warte(400)
})
afterEach(async () => { await act(async () => { root.unmount() }); vi.unstubAllGlobals() })
const blick = (): string => ((CSS as unknown as { highlights: Map<string, { r: Range[] }> }).highlights.get('zitat-blick')?.r ?? []).map(String).join('')
const gemalt = (): string => ((CSS as unknown as { highlights: Map<string, { r: Range[] }> }).highlights.get('zitat')?.r ?? []).map(String).join('|')

describe('aus Schritten und Gedanken', () => {
  it('Ausgabe eines Befehls: der Knopf liegt über dem Fenster, danach ist es zu, die Karte liegt am Feld; Antippen zeigt den Schritt wieder', async () => {
    const gruppe = alle('.vl .ln, .sc .ln').find((e) => /Befehl/.test(e.textContent ?? ''))
    await tipp(gruppe)
    const zeile = alle('.fe .st').find((e) => /ausgeführt|geprüft/.test(e.textContent ?? ''))!
    const name = zeile.querySelector('.t')!.textContent!
    await tipp(zeile)
    const co = alle('.fe .co').at(-1)!
    const wort = co.textContent!.trim().split(/\s+/).find((x) => x.length > 3)!
    await markiere(co, wort)
    const knopf = q('.zh')!
    expect(knopf.parentElement!.classList.contains('ph')).toBe(true) // nicht unter dem Fenster
    await tipp(knopf)
    const z = zitateVon(id())[0]!
    expect(z).toMatchObject({ text: wort, art: 'schritt', name })
    const m = getState().session!.messages.find((x) => x.createdAt === z.stelle!.n)!
    expect(m.role).toBe('assistant')
    expect(uiStand().seiten).toHaveLength(0)
    expect(document.activeElement!.id).toBe('feld')
    expect(q('.zk-t')!.textContent).toBe(wort)
    await tipp(q('.zk-a')); await bis(() => !!blick())
    expect(uiStand().seiten).toHaveLength(2) // Schritte und darin dieser
    expect(q('.fe h2')!.textContent).toBe(name)
    expect(blick()).toBe(wort)
    expect(gemalt()).toContain(wort)
  })
  it('Gedanke: Herkunft „aus deinem Nachdenken“, Sprung öffnet ihn', async () => {
    const m = getState().session!.messages
    const i = m.findIndex((x) => !!x.reasoning)
    await tipp(alle('.sc .ln')[0])
    await tipp(alle('.fe .st').find((e) => /Nachgedacht/.test(e.textContent ?? '')))
    await markiere(q('.fe .gedanke'), 'springt die Uhr')
    await tipp(q('.zh'))
    const z = zitateVon(id())[0]!
    expect(z).toMatchObject({ text: 'springt die Uhr', art: 'gedanke' })
    expect(z.stelle!.n).toBe(m[i]!.createdAt)
    expect(mitZitaten([z], 'Wie?').text).toBe('Aus deinem Nachdenken:\n> springt die Uhr\n\nWie?')
    await tipp(q('.zk-a')); await bis(() => !!blick())
    expect(q('.fe .gedanke')).toBeTruthy()
    expect(blick()).toBe('springt die Uhr')
  })
  it('Datei: mit Pfad und Zeilen', async () => {
    await act(async () => { dateiFenster('src/zeit.ts') }); await bis(() => !!q('.fe .co.datei'))
    await markiere(q('.fe .co.datei'), 'toLocaleDateString')
    await tipp(q('.zh'))
    expect(zitateVon(id())[0]).toMatchObject({ text: 'toLocaleDateString', art: 'datei', name: 'src/zeit.ts', von: 3, bis: 3 })
  })
})

describe('Bilder an Zitaten (vom PC)', () => {
  const z: Zitat = { id: 'z1', text: 'Die Kurve ist zu flach', art: 'antwort', notiz: 'So wie hier', bilder: ['mock-1.png', 'mock-2.png'], stelle: { ab: 0, lang: 3, kopf: 'Die', fuss: 'ach' } }
  it('klein an der Karte und in der Nachricht, dort antippbar; beim Senden gehen sie mit', async () => {
    await act(async () => { holeZitate(id(), [z]) }); await bis(() => alle('.zk-n img').length === 2)
    expect(q('.zk-n')!.textContent).toBe('So wie hier')
    expect(alle('.zk-n img')).toHaveLength(2)
    const m = mitZitaten([z], 'Bitte steiler')
    await act(async () => { set((s) => ({ session: { ...s.session!, messages: [...s.session!.messages, { role: 'user', content: m.text, createdAt: 9e12, zitate: m.zitate }] } })) }); await warte(200)
    const bilder = alle('.me .zq-i button')
    expect(bilder).toHaveLength(2)
    await tipp(bilder[1])
    expect(uiStand().gross).toMatchObject({ i: 1, bilder: [{ datei: 'mock-1.png' }, { datei: 'mock-2.png' }] })
    expect(m.zitate!.liste[0]!.bilder).toEqual(['mock-1.png', 'mock-2.png'])
  })
})
