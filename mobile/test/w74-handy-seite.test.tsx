// @vitest-environment happy-dom
// Bedienbare Webseite am Handy (blatt/Vorschau.tsx, lib/seite.ts): Verbindung, Vorhersage beim Wischen und die Oberflaeche gegen einen
// gespielten PC. Der PC selbst: test/w74-handy-bedienen-e2e.test.ts (im echten Electron).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeitenFeld, SeitenStand, SeitenTat } from '../../src/core/handy-seite'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, createImageBitmap: async () => ({ width: 930, height: 1300, close: () => undefined }) })
import { App } from '../src/App'
import { blattFenster } from '../src/blatt/Datei'
import '../src/lib/mock'
import { Nachlauf, SeitenVerbindung } from '../src/lib/seite'
import { CH } from '../src/lib/types'
import { getClient, getState, resetForTests } from '../src/state/store'
import { uiStand, uiVergessen } from '../src/state/ui'
import { oeffneChat } from '../src/ui/gehen'

describe('Nachlauf: das Bild folgt dem Finger, bis das nächste da ist', () => {
  const wisch = (n: Nachlauf, von: number, bis: number, nr = 0): number => { for (let f = von, i = 0; f !== bis; i++) { f += Math.sign(bis - f) * Math.min(12, Math.abs(bis - f)); if (n.zug(100, f) || true) n.gesendet(nr + i, f) } return n.sicht }
  it('Seite rollt: sofort dabei, jedes Bild bestätigt, am Ende genau der echte Stand', () => {
    const n = new Nachlauf()
    n.grenze(1000)
    n.ab(100, 500)
    expect(wisch(n, 500, 440)).toBeGreaterThan(40) // 60 Punkte gezogen, noch kein Bild da
    n.bild(21, 2) // Bild nach der dritten Bewegung (36 Punkte, 15 verschluckt)
    expect(n.folgt).toBe(true)
    expect(n.sicht).toBeGreaterThan(40) // springt nicht zurueck
    n.auf()
    n.bild(48, 4)
    const vor = n.sicht
    n.bild(70, 4) // Schwung ueberholt den Finger: ab jetzt zeigt jedes Bild sich selbst
    expect(vor).toBeLessThanOrEqual(70)
    expect(n.sicht).toBe(70)
    n.bild(90, 4)
    expect(n.sicht).toBe(90)
  })
  it('Karussell, Schieber: die Seite rollt nicht, das Bild bleibt stehen - beim nächsten Mal gleich', () => {
    const n = new Nachlauf()
    n.grenze(1000)
    n.ab(100, 500)
    wisch(n, 500, 440)
    n.bild(0, 4) // neues Bild, gleicher Rollstand
    expect(n.folgt).toBe(false)
    expect(n.sicht).toBe(0)
    n.auf(); n.ruhe()
    n.ab(100, 500)
    expect(wisch(n, 500, 440)).toBe(0)
    n.bild(20, 9) // rollt diesmal doch
    expect(n.sicht).toBeGreaterThan(20)
  })
  it('bleibt in den Grenzen der Seite, waagerecht gar nicht, und kehrt ohne neues Bild zurück', () => {
    const n = new Nachlauf()
    n.grenze(30)
    n.ab(100, 500)
    expect(wisch(n, 500, 400)).toBe(30)
    n.auf(); n.ruhe()
    expect(n.sicht).toBe(0)
    n.ab(100, 500); n.zug(100, 520); n.zug(100, 560)
    expect(n.sicht).toBe(0)
    n.neueSeite(); n.grenze(500); n.ab(100, 500); n.zug(40, 495); n.zug(10, 440)
    expect(n.sicht).toBe(0)
  })
})

describe('Verbindung zur Seite', () => {
  const warte = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const bau = (o: { langsam?: boolean } = {}) => {
    const rufe: { ch: string; o: Record<string, unknown> }[] = []
    let weiter: ((s: Partial<SeitenStand> | Error) => void) | null = null
    let frei: () => void = () => undefined
    const ruf = (<T,>(ch: string, a: Record<string, unknown>): Promise<T> => {
      rufe.push({ ch, o: a })
      if (ch === CH.REMOTE_SEITE_AUF) return Promise.resolve({ id: `h${rufe.filter((r) => r.ch === ch).length}`, adresse: 'index.html', seiten: ['index.html'] } as T)
      if (ch === CH.REMOTE_SEITE_BILD) return new Promise<T>((ok, nein) => { weiter = (s) => (s instanceof Error ? nein(s) : ok({ nr: 1, adresse: 'index.html', ...s } as T)) })
      if (ch === CH.REMOTE_SEITE_TUN && o.langsam) return new Promise<T>((ok) => { frei = () => ok(true as T) })
      return Promise.resolve(true as T)
    }) as never
    const h = { offen: vi.fn(), stand: vi.fn(), pause: vi.fn(), zuAlt: vi.fn() }
    const v = new SeitenVerbindung(ruf, 's1', () => ({ breite: 372, hoehe: 500, dichte: 2 }), () => true, h, (e) => (e as Error).message, (e) => /Nicht erlaubt/.test((e as Error).message))
    return { v, h, rufe, sage: (s: Partial<SeitenStand> | Error) => weiter!(s), frei: () => frei(), taten: () => rufe.filter((r) => r.ch === CH.REMOTE_SEITE_TUN).map((r) => r.o as { nr: number; taten: SeitenTat[] }) }
  }
  it('fragt immer genau einmal nach dem Neuesten, nennt den letzten Stand und macht nach dem Hintergrund an derselben Stelle weiter', async () => {
    const x = bau()
    x.v.start(); await warte()
    expect(x.rufe.map((r) => r.ch)).toEqual([CH.REMOTE_SEITE_AUF, CH.REMOTE_SEITE_BILD])
    expect(x.rufe[1]!.o).toEqual({ id: 'h1', nach: -1 })
    x.sage({ nr: 7, adresse: 'zwei.html' }); await warte()
    expect(x.rufe.at(-1)!.o).toEqual({ id: 'h1', nach: 7 })
    x.v.stop()
    expect(x.rufe.at(-1)).toEqual({ ch: CH.REMOTE_SEITE_ZU, o: { id: 'h1' } })
    x.sage({ nr: 8 }); await warte(20)
    expect(x.h.stand).toHaveBeenCalledTimes(1) // nach dem Ende kommt nichts mehr an, und es fragt niemand weiter
    const n = x.rufe.length
    await warte(30)
    expect(x.rufe).toHaveLength(n)
    x.v.start(); await warte()
    expect(x.rufe.at(-2)!.o).toMatchObject({ adresse: 'zwei.html', breite: 372 })
    x.v.stop()
  })
  it('langsame Leitung: vom Weg des Fingers und vom Text zählt das Neueste, Anfang und Ende gehen nie verloren', async () => {
    const x = bau({ langsam: true })
    x.v.start(); await warte()
    x.v.tu({ a: 'ab', x: 1, y: 1 })
    for (let i = 1; i <= 9; i++) x.v.tu({ a: 'zug', x: 1, y: i * 10 })
    x.v.tu({ a: 'auf', x: 1, y: 90 }, { a: 'text', wert: 'a' }, { a: 'text', wert: 'ab' }, { a: 'taste', taste: 'Enter' })
    expect(x.taten()).toEqual([{ id: 'h1', nr: 0, taten: [{ a: 'ab', x: 1, y: 1 }] }])
    x.frei(); await warte()
    expect(x.taten()[1]).toEqual({ id: 'h1', nr: 1, taten: [{ a: 'zug', x: 1, y: 90 }, { a: 'auf', x: 1, y: 90 }, { a: 'text', wert: 'ab' }, { a: 'taste', taste: 'Enter' }] })
    // Eine Antwort wartet nicht dahinter: die Seite steht ja still
    void x.v.antworte({ a: 'antwort', ok: true })
    expect(x.taten().at(-1)).toMatchObject({ nr: 5, taten: [{ a: 'antwort', ok: true }] })
    x.v.stop()
  })
  it('PC zu alt: Bescheid statt endlosem Versuchen; kurz weg: neu öffnen', async () => {
    const x = bau()
    x.v.start(); await warte()
    x.sage(new Error('Die Seite ist zu.')); await warte()
    expect(x.h.pause).toHaveBeenCalledWith('Die Seite ist zu.')
    x.v.stop()
    const y = bau()
    y.v.start(); await warte()
    y.sage(new Error('Nicht erlaubt über Fernzugriff')); await warte()
    expect(y.h.zuAlt).toHaveBeenCalledTimes(1)
    y.v.stop()
  })
})

describe('Oberfläche', () => {
  let root: Root
  const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
  const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
  let taten: SeitenTat[] = []
  let stand: SeitenStand
  let weck: (() => void) | null = null
  const zeig = async (p: Partial<SeitenStand>): Promise<void> => { stand = { ...stand, ...p, nr: stand.nr + 1 }; weck?.(); await warte(15) }
  const feld = (p: Partial<SeitenFeld> = {}): SeitenFeld => ({ art: 'text', name: 'E-Mail', wert: '', nr: 1, oben: 10, hoehe: 40, ...p })
  const schreib = (e: HTMLInputElement | null, t: string): Promise<void> => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')!.set!.call(e, t); e!.dispatchEvent(new Event('input', { bubbles: true })) })
  const knopf = (t: string): Promise<void> => act(async () => { const b = [...document.querySelectorAll<HTMLElement>('.seite button')].find((x) => x.textContent === t || x.getAttribute('aria-label') === t); if (!b) throw new Error(`kein Knopf ${t}`); b.click(); await Promise.resolve() })
  const finger = (typ: string, x: number, y: number): Promise<void> => act(async () => { q('.web-in')!.dispatchEvent(new PointerEvent(typ, { pointerId: 1, clientX: x, clientY: y, bubbles: true })) })

  beforeEach(async () => {
    localStorage.clear(); resetForTests(); uiVergessen()
    taten = []
    stand = { nr: 1, bild: 'data:image/jpeg;base64,AA==', y: 0, yMax: 900, tat: 0, adresse: 'http://localhost:5173/', titel: 'Probe', laedt: false, zurueck: false, feld: null, frage: null, hinweis: null }
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (m: string) => ({ matches: m.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) })
    history.replaceState(null, '', '?mock=1')
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(q('#root')!)
    await act(async () => { root.render(<App />) })
    await warte(1100)
    await act(async () => { oeffneChat('s1') })
    for (let i = 0; i < 100 && !getState().session; i++) await warte(20)
    const c = getClient()!
    const echt = c.call.bind(c)
    vi.spyOn(c, 'call').mockImplementation(((ch: string, a: Record<string, unknown>) => {
      if (ch === CH.REMOTE_SEITE_AUF) return Promise.resolve({ id: 'h1', adresse: stand.adresse, seiten: [stand.adresse, 'index.html'] })
      if (ch === CH.REMOTE_SEITE_BILD) return (async () => { if (stand.nr <= Number(a['nach'])) await new Promise<void>((ok) => { weck = ok }); return stand })()
      if (ch === CH.REMOTE_SEITE_TUN) { taten.push(...(a['taten'] as SeitenTat[])); return Promise.resolve(true) }
      if (ch === CH.REMOTE_SEITE_ZU) { taten.push({ a: 'fertig' }); return Promise.resolve(true) }
      return echt(ch, a)
    }) as never)
    await act(async () => { blattFenster('vorschau', 'wetter-app') })
    for (let i = 0; i < 100 && !q('.web-l .ad .cut')?.textContent?.includes('localhost'); i++) await warte(20)
    taten = []
  })
  afterEach(async () => { weck?.(); await act(async () => { root.unmount() }); vi.restoreAllMocks() })

  it('zeigt die Seite mit Adresse; der Finger geht als Finger zum PC, neu laden und Seitenwahl gehen', async () => {
    expect(q('.web-l .ad')!.textContent).toBe('localhost:5173')
    await finger('pointerdown', 30, 40); await finger('pointermove', 30, 20); await finger('pointerup', 30, 20)
    expect(taten.map((t) => t.a)).toEqual(['ab', 'zug', 'auf'])
    await knopf('Seite neu laden')
    expect(taten.at(-1)).toEqual({ a: 'neu' })
    expect(q<HTMLButtonElement>('[aria-label="Eine Seite zurück"]')!.disabled).toBe(true)
    await zeig({ zurueck: true }); await knopf('Eine Seite zurück')
    expect(taten.at(-1)).toEqual({ a: 'zurueck' })
    await act(async () => { q('.web-l .ad')!.click() })
    const m = uiStand().menue!.punkte
    expect(m.map((p) => p?.text)).toEqual(['localhost:5173', 'index.html', undefined, 'Ganze Seite als Bild', 'Adresse kopieren'])
    m[1]!.tun()
    expect(taten.at(-1)).toEqual({ a: 'gehe', adresse: 'index.html' })
  })
  it('steht der Zeiger in einem Feld, kommt die Schreibzeile: jede Änderung geht hin, eigenes Echo stört nicht, fremde Änderung kommt an', async () => {
    await zeig({ feld: feld({ tastatur: 'email' }) })
    const f = (): HTMLInputElement => q<HTMLInputElement>('.schreibt input')!
    expect(f().getAttribute('aria-label')).toBe('E-Mail')
    expect(f().inputMode).toBe('email')
    expect(document.activeElement).toBe(f())
    await schreib(f(), 'a'); await schreib(f(), 'an'); await schreib(f(), 'ann')
    expect(taten).toEqual([{ a: 'text', wert: 'a', nr: 1, vor: '' }, { a: 'text', wert: 'an', nr: 1, vor: 'a' }, { a: 'text', wert: 'ann', nr: 1, vor: 'an' }])
    await zeig({ feld: feld({ tastatur: 'email', wert: 'a' }) }); await warte(560)
    expect(f().value).toBe('ann') // verspaetetes Echo
    await zeig({ feld: feld({ tastatur: 'email', wert: 'ANN' }) }); await warte(560)
    expect(f().value).toBe('ANN') // die Seite schreibt selbst gross
    await act(async () => { f().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(taten.at(-1)).toEqual({ a: 'taste', taste: 'Enter' })
    await knopf('Fertig mit Schreiben')
    expect(taten.at(-1)).toEqual({ a: 'fertig' })
    await zeig({ feld: null })
    expect(q('.schreibt')).toBeNull()
  })
  it('Kennwort verdeckt, Auswahl als Liste der App, Datum mit der Auswahl des Handys', async () => {
    await zeig({ feld: feld({ geheim: true, nr: 2, name: 'Kennwort' }) })
    expect(q<HTMLInputElement>('.schreibt input')!.type).toBe('password')
    await zeig({ feld: feld({ art: 'auswahl', nr: 3, name: 'Farbe', punkte: [{ t: 'Rot', an: true }, { t: 'Blau' }] }) })
    expect(q('.schreibt')).toBeNull()
    await act(async () => { [...document.querySelectorAll<HTMLElement>('.web-f [role=option]')][1]!.click() })
    expect(taten.slice(-2)).toEqual([{ a: 'wahl', i: [1], nr: 3 }, { a: 'fertig' }])
    await zeig({ feld: feld({ art: 'date', nr: 4, wert: '2026-01-02' }) })
    expect(q<HTMLInputElement>('.schreibt input')!.type).toBe('date')
  })
  it('Fragen der Seite: Text, Eingabe und Knöpfe; draußen liegende Adresse mit „Im Browser öffnen“; Fehler mit „Noch einmal“', async () => {
    await zeig({ frage: { art: 'eingabe', text: 'Wie heißt du?', vorgabe: 'Anna' } })
    expect(q('.web-f p')!.textContent).toBe('Wie heißt du?')
    await schreib(q<HTMLInputElement>('.web-f input'), 'Bea'); await knopf('OK')
    expect(taten.at(-1)).toEqual({ a: 'antwort', ok: true, text: 'Bea' })
    await zeig({ frage: { art: 'janein', text: 'Wirklich?' } }); await knopf('Abbrechen')
    expect(taten.at(-1)).toEqual({ a: 'antwort', ok: false })
    await zeig({ frage: null, hinweis: { nr: 1, text: 'Diese Adresse liegt nicht auf deinem PC', url: 'https://beispiel.invalid/x' } })
    const auf = vi.spyOn(window, 'open').mockReturnValue(null)
    await knopf('Im Browser öffnen')
    expect(auf).toHaveBeenCalledWith('https://beispiel.invalid/x', '_blank', 'noreferrer')
    expect(q('.web-f')).toBeNull()
    await zeig({ fehler: '„x“ antwortet gerade nicht.' })
    await knopf('Noch einmal')
    expect(taten.at(-1)).toEqual({ a: 'neu' })
  })
  it('zu heißt zu: Reiter gewechselt oder App im Hintergrund, der PC wird sofort entlastet', async () => {
    await act(async () => { [...document.querySelectorAll<HTMLElement>('.sg button')][1]!.click() })
    expect(taten).toEqual([{ a: 'fertig' }]) // steht hier fuer remote:seite-zu
  })
})
