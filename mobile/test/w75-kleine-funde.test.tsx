// @vitest-environment happy-dom
// Handy, kleine Funde: Kopieren-Knoepfe einer Seite, Anruf und E-Mail, Adressen mit ? und #, „⋮“ in den Einstellungen.
// Erfundene Daten; der PC ist gespielt. Der PC selbst: test/w75-handy-funde-e2e.test.ts (im echten Electron).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import type { SeitenStand, SeitenTat } from '../../src/core/handy-seite'
import { App } from '../src/App'
import { blattFenster } from '../src/blatt/Datei'
import '../src/lib/mock'
import { CH } from '../src/lib/types'
import { getClient, getState, go, resetForTests, set } from '../src/state/store'
import { uiStand, uiVergessen } from '../src/state/ui'
import { oeffneChat } from '../src/ui/gehen'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const bis = async (f: () => unknown, ms = 1500): Promise<void> => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await warte(20) }
const tipp = async (e: HTMLElement | null | undefined): Promise<void> => { await act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click() }); await warte(5) }
const knopf = (t: string): Promise<void> => tipp(alle('.seite .pi').find((e) => e.textContent === t))
beforeEach(async () => {
  localStorage.clear(); resetForTests(); uiVergessen()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: () => undefined }))
  history.replaceState(null, '', '?mock=1')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(1100)
})
afterEach(async () => { await act(async () => { root.unmount() }); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Vorschau', () => {
  let taten: SeitenTat[] = [], stand: SeitenStand, weck: (() => void) | null = null
  const seiten = ['index.html', 'seite2.html']
  const zeig = async (p: Partial<SeitenStand>): Promise<void> => { const { kopie: _k, ...rest } = stand; stand = { ...rest, ...p, nr: stand.nr + 1 }; weck?.(); await warte(15) }
  const oeffne = async (stelle?: { seite: string; sel: string }): Promise<void> => {
    await act(async () => { oeffneChat('s1') }); await bis(() => getState().session)
    const c = getClient()!, echt = c.call.bind(c)
    vi.spyOn(c, 'call').mockImplementation(((ch: string, a: Record<string, unknown>) => {
      if (ch === CH.REMOTE_SEITE_AUF) return Promise.resolve({ id: 'h1', adresse: stand.adresse, seiten })
      if (ch === CH.REMOTE_SEITE_BILD) return (async () => { if (stand.nr <= Number(a['nach'])) await new Promise<void>((ok) => { weck = ok }); return stand })()
      if (ch === CH.REMOTE_SEITE_TUN) { taten.push(...(a['taten'] as SeitenTat[])); return Promise.resolve(true) }
      if (ch === CH.REMOTE_SEITE_ZU) return Promise.resolve(true)
      return echt(ch, a)
    }) as never)
    if (stelle) {
      await act(async () => { set((s) => ({ session: { ...s.session!, messages: [...s.session!.messages, { role: 'user', content: `Größer bitte\n\n[Anhang: Notiz 2 – Preis.txt]\n\`\`\`\nSeite: ${stelle.seite}\n| Selektor: ${stelle.sel}\n\`\`\``, attachments: ['Notiz 2 – Preis.txt'], createdAt: 9e12 }] } })) }); await warte(50)
      await tipp(alle('.me').at(-1)!.querySelector<HTMLElement>('.nh'))
    } else await act(async () => { blattFenster('vorschau', 'wetter-app') })
    await bis(() => q('.web-l .ad .cut')?.textContent?.includes('.html'))
  }
  beforeEach(() => {
    taten = []
    stand = { nr: 1, bild: 'data:image/jpeg;base64,AA==', y: 0, yMax: 900, tat: 0, adresse: 'seite2.html?artikel=7#unten', titel: 'Probe', laedt: false, zurueck: false, feld: null, frage: null, hinweis: null }
  })
  afterEach(() => weck?.())

  it('Die Seite will etwas kopieren: erst nach dem Tippen liegt es in der Zwischenablage des Handys, auch wenn inzwischen neue Bilder kamen', async () => {
    const ablage: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { ablage.push(t) } } })
    await oeffne()
    await zeig({ kopie: { nr: 2, text: 'npm install\nnpm start' } }); await zeig({ y: 5 })
    expect(q('.web-f p')!.textContent).toBe('Die Seite möchte etwas kopierennpm install\nnpm start')
    expect(ablage).toEqual([])
    await knopf('Kopieren')
    expect(ablage).toEqual(['npm install\nnpm start'])
    expect(q('.web-f')).toBeNull()
    expect(uiStand().meldung!.text).toBe('Kopiert')
    await zeig({ kopie: { nr: 4, text: 'zweites' } }); await knopf('Schließen')
    expect([ablage.length, q('.web-f')]).toEqual([1, null])
  })
  it('Anruf und E-Mail öffnet das Handy', async () => {
    const auf = vi.spyOn(window, 'open').mockReturnValue(null)
    await oeffne()
    await zeig({ hinweis: { nr: 1, text: 'Diese Nummer anrufen', url: 'tel:+49301234' } })
    expect(q('.web-f p')!.textContent).toBe('Diese Nummer anrufen+49301234')
    await knopf('Öffnen')
    expect(auf).toHaveBeenLastCalledWith('tel:+49301234', '_blank', 'noreferrer')
    await zeig({ hinweis: { nr: 2, text: 'Eine E-Mail schreiben', url: 'mailto:anna@beispiel.invalid?subject=Hallo%20du' } })
    expect(q('.web-f small')!.textContent).toBe('anna@beispiel.invalid')
    await knopf('Öffnen')
    expect(auf).toHaveBeenLastCalledWith('mailto:anna@beispiel.invalid?subject=Hallo%20du', '_blank', 'noreferrer')
  })
  it('Adresse mit ? und #: ganz zu sehen, in der Liste ist ihre Datei angehakt, eine Notiz auf dieser Datei lädt sie nicht neu', async () => {
    await oeffne({ seite: 'seite2.html', sel: 'iframe.karte >>> h2' }); await bis(() => taten.length)
    expect(taten).toEqual([{ a: 'zeige', sel: 'iframe.karte >>> h2' }])
    expect(q('.web-l .ad')!.textContent).toBe('seite2.html?artikel=7#unten')
    await tipp(q('.web-l .ad'))
    expect(uiStand().menue!.punkte.slice(0, 2).map((p) => [p?.text, p?.symbol])).toEqual([['index.html', 'file'], ['seite2.html', 'check']])
  })
})

it('Einstellungen: „⋮“ wie auf der Startseite, mit neuem Chat und Archiv', async () => {
  await act(async () => { go('set') }); await bis(() => q('[data-ebene="set"] h1'))
  const m = alle('[aria-label="Mehr"]').find((e) => e.closest('header')?.nextElementSibling?.textContent === 'Einstellungen')
  await tipp(m)
  expect(uiStand().menue!.punkte.map((p) => p?.text)).toEqual(['Neuer Chat', 'Archivierte Chats'])
  await act(async () => { uiStand().menue!.punkte[1]!.tun() })
  expect(uiStand().seiten.at(-1)?.name).toBe('Archiv')
  const vor = getState().session?.id
  await tipp(m); await act(async () => { uiStand().menue!.punkte[0]!.tun() }); await bis(() => getState().session && getState().session!.id !== vor)
  expect(getState().screen).toBe('chat')
})
