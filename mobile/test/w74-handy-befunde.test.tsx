// @vitest-environment happy-dom
// Handy, Befunde der Gegenprüfung: Hinweise ans Modell bleiben aus, getippte Regeln gehen nie still verloren, eine Notiz auf einer Unterseite führt
// dorthin, und springt die Seite beim Schreiben weiter, bleibt nichts liegen. Erfundene Daten.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }), loadUpdatePrefs: async () => ({ token: '', autoCheck: false }), saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
import type { SeitenFeld, SeitenStand, SeitenTat } from '../../src/core/handy-seite'
import { App } from '../src/App'
import { blattFenster } from '../src/blatt/Datei'
import '../src/lib/mock'
import { notizSeite, SeitenVerbindung } from '../src/lib/seite'
import { CH, type RunEvent } from '../src/lib/types'
import { reduceEvent, type State } from '../src/state/reducer'
import { getClient, getState, go, resetForTests, set } from '../src/state/store'
import { fensterZu, uiStand, uiVergessen } from '../src/state/ui'
import { verlaufVon } from '../src/state/verlauf'
import { oeffneChat } from '../src/ui/gehen'

let root: Root
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s)
const alle = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tipp = async (e: HTMLElement | null | undefined): Promise<void> => { await act(async () => { if (!e) throw new Error('nichts zum Antippen'); e.click() }); await warte(5) }
const bis = async (f: () => unknown, ms = 1500): Promise<void> => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await warte(20) }
const mit = (s: string, t: string): HTMLElement | undefined => alle(s).find((e) => e.textContent?.includes(t))
const tippe = (e: HTMLElement | null, t: string): Promise<void> => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')!.set!.call(e, t); e!.dispatchEvent(new Event('input', { bubbles: true })) })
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

it('Hinweise ans Modell stehen nur im Verlauf, wenn sie am PC eingeschaltet sind; Syntaxfehler immer', async () => {
  await act(async () => { oeffneChat('s1') }); await bis(() => getState().session)
  const dazu = (s: State, e: unknown): State => ({ ...s, ...reduceEvent(s, { runId: 'r1', ...(e as object) } as unknown as RunEvent).patch })
  const mitNotiz = dazu(dazu({ ...getState(), activeRunId: 'r1', pcSettings: { ui: { showHarnessMessages: false } } }, { type: 'loop_guard', kind: 'think', detail: 'leicht (kleine Aufgabe)' }), { type: 'syntax_check', path: 'src/a.ts', ok: false, output: 'x' })
  expect(mitNotiz.loopNotes['r1']).toHaveLength(1)
  const zeilen = (s: State): string => JSON.stringify(verlaufVon(s))
  expect(zeilen(mitNotiz)).not.toContain('leicht (kleine Aufgabe)')
  expect(zeilen(mitNotiz)).toContain('Syntaxfehler')
  expect(zeilen({ ...mitNotiz, pcSettings: { ui: { showHarnessMessages: true } } })).toContain('leicht (kleine Aufgabe)') // gilt sofort
  expect(zeilen({ ...mitNotiz, pcSettings: null })).not.toContain('leicht (kleine Aufgabe)')
})

describe('Regeln gehen nie still verloren', () => {
  const global = async (): Promise<string> => (await getClient()!.call<{ content: string }>(CH.RULES_GLOBAL_GET)).content
  const auf = async (): Promise<void> => {
    await act(async () => { go('mem') }); await bis(() => mit('[data-ebene="mem"] .kg button', 'Regeln')?.querySelector('.v'))
    await tipp(mit('[data-ebene="mem"] .kg button', 'Regeln')); await bis(() => mit('.fe .kg button', 'Überall')?.querySelector('.v')?.textContent)
  }
  const aendern = async (): Promise<void> => { await tipp(mit('.fe .kg button', 'Überall')); await bis(() => mit('.fe .pi', 'Ändern')); await tipp(mit('.fe .pi', 'Ändern')) }
  it('am PC geändert, getippt und gleich zugemacht: Bescheid mit „Öffnen“, der Text ist noch da', async () => {
    await auf(); await aendern()
    await getClient()!.call(CH.RULES_GLOBAL_SET, { content: '- Vom PC.', expectCurrent: await global() })
    await tippe(q('.feld.regeln'), '- Vom Handy.')
    await act(async () => { fensterZu() }); await bis(() => uiStand().meldung?.knopf)
    expect(uiStand().meldung).toMatchObject({ text: 'Regeln nicht gespeichert', knopf: 'Öffnen' })
    expect(await global()).toBe('- Vom PC.')
    await act(async () => { uiStand().meldung!.tun!() }); await bis(() => q('.fe [role=alert]'))
    expect(q<HTMLTextAreaElement>('.feld.regeln')!.value).toBe('- Vom Handy.')
    expect(q('.fe [role=alert]')!.textContent).toContain('inzwischen geändert')
    await tipp(mit('.fe .pi', 'Meine Fassung behalten')); await bis(() => !q('.fe [role=alert]'))
    expect(await global()).toBe('- Vom Handy.')
    await act(async () => { fensterZu() }); await warte(60)
    await auf(); await tipp(mit('.fe .kg button', 'Überall')); await bis(() => mit('.fe .pi', 'Ändern'))
    expect(q('.feld.regeln')).toBeNull() // kein Rest mehr
  })
  it('keine Verbindung beim Zumachen: beim nächsten Öffnen wird nachgeholt', async () => {
    await auf(); await aendern()
    const c = getClient()!, echt = c.call.bind(c)
    let weg = true
    vi.spyOn(c, 'call').mockImplementation(((ch: string, o: unknown) => (weg && /rules/i.test(ch) ? Promise.reject(new Error('Keine Verbindung zum PC')) : echt(ch, o))) as never)
    await tippe(q('.feld.regeln'), '- Unterwegs geschrieben.')
    await act(async () => { fensterZu() }); await bis(() => uiStand().meldung?.knopf)
    expect(uiStand().meldung!.text).toBe('Regeln nicht gespeichert')
    // noch immer keine Verbindung: der Text ist trotzdem zu sehen
    await act(async () => { uiStand().meldung!.tun!() }); await bis(() => q('.feld.regeln'))
    expect(q<HTMLTextAreaElement>('.feld.regeln')!.value).toBe('- Unterwegs geschrieben.')
    await act(async () => { fensterZu() }); await warte(30)
    weg = false
    await auf()
    expect(mit('.fe .kg button', 'Überall')!.querySelector('.v')!.textContent).toBe('Nicht gespeichert')
    await tipp(mit('.fe .kg button', 'Überall')); await bis(() => mit('.fe .note', 'Gespeichert'))
    expect(await global()).toBe('- Unterwegs geschrieben.')
  })
  it('weitergetippt, während das Sichern noch läuft, und gleich zu: beides kommt an', async () => {
    await auf(); await aendern()
    const c = getClient()!, echt = c.call.bind(c)
    let sichert = 0
    vi.spyOn(c, 'call').mockImplementation((async (ch: string, o: unknown) => { const r = await echt(ch, o); if (ch === CH.RULES_GLOBAL_SET) { sichert++; await new Promise((ok) => setTimeout(ok, 900)) } return r }) as never)
    await tippe(q('.feld.regeln'), '- Eins.'); await bis(() => sichert)
    await tippe(q('.feld.regeln'), '- Eins.\n- Zwei.')
    await act(async () => { fensterZu() }); await bis(() => uiStand().meldung?.knopf, 3000)
    expect(uiStand().meldung).toMatchObject({ text: 'Regeln gespeichert', knopf: 'Rückgängig' })
    expect(await global()).toBe('- Eins.\n- Zwei.')
  })
})

describe('Vorschau', () => {
  let taten: SeitenTat[] = [], stand: SeitenStand, seiten: string[], weck: (() => void) | null = null
  const zeig = async (p: Partial<SeitenStand>): Promise<void> => { stand = { ...stand, ...p, nr: stand.nr + 1 }; weck?.(); await warte(15) }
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
    await bis(() => q('.web-l .ad .cut')?.textContent?.includes('localhost'))
  }
  beforeEach(() => {
    taten = []; seiten = ['http://localhost:5173/', 'index.html']
    stand = { nr: 1, bild: 'data:image/jpeg;base64,AA==', y: 0, yMax: 900, tat: 0, adresse: 'http://localhost:5173/', titel: 'Probe', laedt: false, zurueck: false, feld: null, frage: null, hinweis: null }
  })
  afterEach(() => weck?.())

  it('Notiz auf einer Unterseite des Servers: erst dorthin, dann zur Stelle', async () => {
    await oeffne({ seite: 'localhost:5173/preise', sel: 'h1' }); await bis(() => taten.length)
    expect(taten).toEqual([{ a: 'gehe', adresse: 'http://localhost:5173/preise' }])
    await zeig({ adresse: 'http://localhost:5173/preise', laedt: true }); expect(taten).toHaveLength(1)
    await zeig({ laedt: false }); await bis(() => taten.length > 1)
    expect(taten.slice(1)).toEqual([{ a: 'zeige', sel: 'h1' }])
  })
  it('Notiz auf der Startseite: schon dort', async () => {
    await oeffne({ seite: 'localhost:5173', sel: 'h1' }); await bis(() => taten.length)
    expect(taten).toEqual([{ a: 'zeige', sel: 'h1' }])
  })
  it('Notiz auf einer HTML-Datei: dorthin', async () => {
    await oeffne({ seite: 'index.html', sel: 'h2' }); await bis(() => taten.length)
    expect(taten).toEqual([{ a: 'gehe', adresse: 'index.html' }])
  })
  it('Notiz auf einem Server, der nicht mehr läuft: Bescheid, und nicht irgendwo ein h2 einrahmen', async () => {
    await oeffne({ seite: 'localhost:9999/preise', sel: 'h2' }); await bis(() => uiStand().meldung)
    expect(uiStand().meldung!.text).toBe('„localhost:9999/preise“ ist gerade nicht zu erreichen')
    expect(taten).toEqual([])
  })
  it('Adresse einer Notiz: gleicher Server (localhost = 127.0.0.1), nie ein anderer', () => {
    const s = ['http://127.0.0.1:5173/start', 'index.html']
    expect(notizSeite('localhost:5173/preise?a=1#b', s)).toBe('http://127.0.0.1:5173/preise?a=1#b')
    expect(notizSeite('localhost:5173//boese.example/x', s)).toBe('http://127.0.0.1:5173//boese.example/x')
    expect(notizSeite('index.html', s)).toBe('index.html')
    for (const x of ['localhost:5174/preise', 'boese.example:5173/', 'andere.html', 'unter/seite.html', '']) expect(notizSeite(x, s), x).toBeNull()
  })

  const feld = (p: Partial<SeitenFeld>): SeitenFeld => ({ art: 'text', name: 'Name', wert: '', nr: 1, tat: 0, oben: 10, hoehe: 40, ...p })
  const f = (): HTMLInputElement => q<HTMLInputElement>('.schreibt input')!
  it('jede Änderung nennt ihr Feld und was vorher dastand; springt die Seite weiter, steht das noch Unterwegs-Befindliche gleich im neuen Feld', async () => {
    await oeffne(); await zeig({ feld: feld({}) })
    await tippe(f(), 'Anna'); await tippe(f(), 'AnnaU'); await tippe(f(), 'AnnaUl')
    expect(taten).toEqual([{ a: 'text', wert: 'Anna', nr: 1, vor: '' }, { a: 'text', wert: 'AnnaU', nr: 1, vor: 'Anna' }, { a: 'text', wert: 'AnnaUl', nr: 1, vor: 'AnnaU' }])
    // Der PC hat bis zur zweiten Tat alles verarbeitet (nr 0, 1), „l“ ist noch unterwegs
    await zeig({ tat: 1, feld: feld({ nr: 2, name: 'Ort', wert: 'U', tat: 1 }) })
    expect(f().getAttribute('aria-label')).toBe('Ort')
    expect(f().value).toBe('Ul')
    await warte(560)
    expect(f().value).toBe('Ul') // das Alte vom PC ueberschreibt nichts
    await tippe(f(), 'Ulm')
    expect(taten.at(-1)).toEqual({ a: 'text', wert: 'Ulm', nr: 2, vor: 'Ul' })
    // Alles angekommen und die Seite schreibt selbst gross: das gilt
    await zeig({ tat: 3, feld: feld({ nr: 2, name: 'Ort', wert: 'ULM', tat: 3 }) }); await warte(560)
    expect(f().value).toBe('ULM')
  })
})

describe('Verbindung zur Seite', () => {
  it('langsame Leitung: zusammengefasster Text behält seinen Anfang, Text für ein anderes Feld wird nicht verschluckt, „Neu laden“ wartet auf nichts', async () => {
    const tun: { nr: number; taten: SeitenTat[] }[] = []
    let frei: () => void = () => undefined
    const ruf = (<T,>(ch: string, o: { nr: number; taten: SeitenTat[] }): Promise<T> => {
      if (ch === CH.REMOTE_SEITE_AUF) return Promise.resolve({ id: 'h', adresse: 'a', seiten: ['a'] } as T)
      if (ch === CH.REMOTE_SEITE_TUN) { tun.push(o); return new Promise<T>((ok) => { frei = () => ok(true as T) }) }
      return new Promise<T>(() => undefined)
    }) as never
    const v = new SeitenVerbindung(ruf, 's', () => ({ breite: 372, hoehe: 500, dichte: 2 }), () => true, { offen: () => undefined, stand: () => undefined, pause: () => undefined, zuAlt: () => undefined }, String, () => false)
    v.start(); await warte(5)
    v.tu({ a: 'text', wert: '1', nr: 1, vor: '' })
    v.tu({ a: 'text', wert: '12', nr: 1, vor: '1' }); v.tu({ a: 'text', wert: '123', nr: 1, vor: '12' }); v.tu({ a: 'text', wert: 'x', nr: 2, vor: '' })
    const da = { art: 'text', name: '', wert: '', oben: 0, hoehe: 0, nr: 9, tat: 0 } as SeitenFeld
    expect(v.anfang(da)).toBe('23x')
    expect(v.allesDa(da)).toBe(false)
    await act(async () => { frei(); await Promise.resolve() }); await warte(5)
    expect(tun[1]).toEqual({ id: 'h', nr: 1, taten: [{ a: 'text', wert: '123', nr: 1, vor: '1' }, { a: 'text', wert: 'x', nr: 2, vor: '' }] })
    expect([v.anfang({ ...da, tat: 1 }), v.allesDa({ ...da, tat: 2 })]).toEqual(['x', true])
    v.tu({ a: 'zurueck' }); v.tu({ a: 'neu' }) // die Antwort auf das Vorige steht noch aus
    expect(tun.at(-1)).toMatchObject({ taten: [{ a: 'neu' }] })
    expect(tun).toHaveLength(3)
    v.stop()
  })
})
