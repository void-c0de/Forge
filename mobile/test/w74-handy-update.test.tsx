// @vitest-environment happy-dom
// Welle 74, Handy: App-Update in der Oberflaeche - ohne PC und ohne Kopplung suchen, jeder Zustand der Karte, Token nie zu sehen. Erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ anfragen: [] as string[], einstellung: 0 }))
vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({
    available: true, request: async (o: { url: string }) => { h.anfragen.push(o.url); throw new Error('kein Netz im Test') },
    download: async () => { throw new Error('nein') }, cancel: async () => undefined, discard: async () => undefined, cleanup: async () => ({ kept: false }),
    canInstall: async () => true, openInstallSettings: async () => { h.einstellung++ }, install: async () => undefined
  }),
  loadPendingApk: async () => null, savePendingApk: async () => undefined,
  loadUpdatePrefs: async () => ({ token: 'github_pat_ERFUNDEN_77', autoCheck: false }), saveUpdateAuto: async () => undefined, saveUpdateToken: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import { App } from '../src/App'
import { getState, mockUpdateState, resetForTests, resetUpdatesForTests, set, type VerbindungsArt } from '../src/state/store'
import { verbindungFuerTests } from '../src/state/verbindung'
import { uiVergessen } from '../src/state/ui'
import { PERMISSION_MESSAGE } from '../src/lib/updater'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).find((e) => (e.textContent ?? '').includes(t))
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = (e: HTMLElement | null | undefined): Promise<void> => act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click(); await new Promise((r) => setTimeout(r, 5)) })

beforeEach(async () => {
  localStorage.clear(); resetForTests(); resetUpdatesForTests(); uiVergessen(); verbindungFuerTests(); h.anfragen.length = 0; h.einstellung = 0
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) })
  history.replaceState(null, '', '/')
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(q('#root')!)
  await act(async () => { root.render(<App />) })
  await warte(120)
})
afterEach(async () => { await act(async () => { root.unmount() }); verbindungFuerTests() })

describe('Update ohne PC', () => {
  it('nie gekoppelt: Einstellungen, App-Update, „Jetzt suchen“ fragt GitHub, ohne auf einen PC zu warten; der Token steht nirgends', async () => {
    expect(getState().verbindung.art).toBe('nie_gekoppelt')
    expect(q('.big')!.textContent).toBe('Verbinden')
    await tipp(q('[aria-label="Einstellungen"]'))
    await tipp(mit('[data-ebene="set"] .kg button', 'App-Update'))
    expect(q('.fe')!.textContent).toContain('Diese Version')
    expect(q<HTMLInputElement>('.fe input[type=password]')!.placeholder).toBe('Neuen Token einfügen')
    await tipp(mit('.fe .kg button', 'Jetzt suchen'))
    await warte(60)
    expect(h.anfragen.length).toBeGreaterThan(0)
    expect(h.anfragen.every((u) => u.startsWith('https://api.github.com/'))).toBe(true)
    expect(document.documentElement.outerHTML).not.toContain('ERFUNDEN_77')
    expect(getState().update?.token).not.toHaveProperty('value')
    expect(document.body.textContent).not.toMatch(/nicht verbunden|Verbindung zum PC/i)
  })
  it('ohne Zugang: „Jetzt suchen“ geht immer; ist Forge noch privat, steht dort ruhig der Satz mit dem Weg zum Zugang', async () => {
    await tipp(q('[aria-label="Einstellungen"]'))
    await tipp(mit('[data-ebene="set"] .kg button', 'App-Update'))
    const zeile = (): HTMLButtonElement => mit('.fe .kg button', 'Jetzt suchen') as HTMLButtonElement
    const setze = (o: Partial<NonNullable<ReturnType<typeof getState>['update']>>): Promise<void> => act(async () => { set((s) => ({ update: { ...s.update!, token: { set: false }, message: undefined, ...o } })) })
    await setze({ lastResult: 'none' })
    expect(zeile().disabled).toBe(false)
    expect(q('.fe')!.textContent).toContain('Zugang zu GitHub (optional)')
    expect(q('.fe')!.textContent).toContain('Nur nötig, solange Forge auf GitHub nicht öffentlich ist.')
    expect(zeile().textContent).not.toContain('Zugang')
    await setze({ lastResult: 'ohne-token' })
    expect(zeile().textContent).toContain('Für Updates braucht Forge gerade noch deinen Zugang zu GitHub. Eintragen kannst du ihn hier unten.')
    expect(zeile().disabled).toBe(false)
    expect(q('.fe .schlecht')).toBeNull()
    await tipp(zeile())
    await warte(30)
    expect(h.anfragen.length).toBeGreaterThan(0)
  })
  it('die Karte steht in jedem Verbindungszustand oben auf der Startseite, auch auf „Verbinden“', async () => {
    await act(async () => { mockUpdateState('ready') })
    expect(mit('.up .pi', 'Installieren')).toBeTruthy()
    for (const art of ['sucht', 'nicht_erreichbar', 'abgelehnt', 'verbunden'] as VerbindungsArt[]) {
      await act(async () => { set((s) => ({ screen: 'sessions', verbindung: { ...s.verbindung, art, pc: 'BEISPIEL-PC' } })) })
      expect(q('.big')!.textContent, art).toBe('Chats')
      expect(mit('.up .pi', 'Installieren'), art).toBeTruthy()
    }
  })
  it('Fortschritt, fehlende Erlaubnis, Fehler: jeweils der passende Satz und der passende Knopf', async () => {
    const zeig = (p: object): Promise<void> => act(async () => { set((s) => ({ update: { ...s.update!, needsPermission: false, message: undefined, ...p } })) })
    await act(async () => { mockUpdateState('downloading') })
    await zeig({ phase: 'downloading', progress: { received: 4_900_000, total: 9_800_000 } })
    expect(q('.up [role=progressbar]')!.getAttribute('aria-valuenow')).toBe('50')
    expect(alle('.up .pi').map((b) => b.textContent)).toEqual(['Anhalten'])
    await zeig({ phase: 'ready', needsPermission: true, message: PERMISSION_MESSAGE })
    expect(q('.up')!.textContent).toContain('Android fragt einmal nach')
    expect(alle('.up .pi').map((b) => b.textContent)).toEqual(['Erlauben'])
    await tipp(q('.up .pi'))
    expect(h.einstellung).toBe(1)
    await zeig({ phase: 'error', message: 'Prüfsumme stimmt nicht, nichts wurde installiert.' })
    expect(q('.up')!.textContent).toContain('Prüfsumme stimmt nicht')
    expect(alle('.up .pi').map((b) => b.textContent)).toEqual(['Noch einmal'])
  })
  it('Neuigkeiten: Text des Updates als Text (nie als HTML), dazu der Hinweis auf aeltere Aenderungen', async () => {
    await act(async () => { mockUpdateState('idle') })
    await act(async () => { set((s) => ({ update: { ...s.update!, available: { ...s.update!.available!, news: undefined, changes: ['Erfunden <b>A</b>', 'Erfunden B'], olderOmitted: true } } })) })
    await tipp(q('.up .t'))
    expect(alle('.fe .jetzt li').map((x) => x.textContent)).toEqual(['Erfunden <b>A</b>', 'Erfunden B'])
    expect(q('.fe .jetzt b')).toBeNull()
    expect(q('.fe')!.textContent).toContain('und ältere Änderungen')
    expect(q('.fe .gz')!.textContent).toBe('Neu in Build 42Noch nicht installiert')
  })
})
