// @vitest-environment happy-dom
// Vorschau in der Oberflaeche: Namen und Selektoren des Zeige-Skripts, Pruefung seiner Meldungen, von selbst oeffnen, Notizen, Karte im Chat.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gemeint, kurzesHtml, nameVon, quelleAusAttribut, quellePruefen, selektorVon } from '../src/renderer/src/lib/zeiger'
import { Bruecke, infoPruefen, stellePruefen } from '../src/renderer/src/lib/bruecke'
import { feldPlatz } from '../src/renderer/src/components/vorschau/Notizfeld'
import { platziere } from '../src/renderer/src/components/vorschau/Ebene'
import { NotizKarte, notizVon, ScreenshotZeile, istScreenshot } from '../src/renderer/src/components/vorschau/NotizKarte'
import Faden from '../src/renderer/src/components/vorschau/Faden'
import Liste from '../src/renderer/src/components/vorschau/Liste'
import Zeitleiste from '../src/renderer/src/components/vorschau/Zeitleiste'
import { erledigeNotiz, ladeVorschau, loescheNotiz, setzeVorschau, useVorschauStart, vorschauStand, zeigenUmschalten } from '../src/renderer/src/state/vorschau'
import { ortVon } from '../src/renderer/src/components/panel/Vorschau'
import { closePanel, getState, openPanel, setStateForTests } from '../src/renderer/src/state/store'
import { SCREENSHOT_TAG } from '../src/core/prompts/harness-display'
import type { ChatMessage, Session } from '../src/core/types'
import type { NotizOp, SeitenNotiz, VorschauEreignis, VorschauStand } from '../src/core/vorschau-types'
import { notizOp } from '../src/core/notizen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const n = (o: Partial<SeitenNotiz> = {}): SeitenNotiz => ({ id: 1, n: 'Überschrift', art: 'element', sel: 'h1', doc: { x: 0, y: 0, w: 10, h: 10 }, text: 'größer und blau', st: 'fertig', at: 1, ort: '/', seite: 'localhost:5173', re: [{ t: 'Ist jetzt größer.' }], ...o })
let stand: VorschauStand
let melde: (e: VorschauEreignis) => void = () => undefined
const rufe: { op: NotizOp }[] = []
const zu = vi.fn(async () => undefined)
beforeAll(() => {
  ;(window as unknown as { forge: unknown }).forge = {
    runs: { start: async () => ({}), list: async () => [] },
    vorschau: {
      art: 'rahmen', stand: async () => stand, zu, onEreignis: (cb: typeof melde) => { melde = cb; return () => undefined },
      notiz: async (o: { op: NotizOp }) => { rufe.push(o); stand = { ...stand, notizen: notizOp(stand.notizen, 9, o.op).notizen }; return stand.notizen }
    }
  }
})
let root: Root; let box: HTMLElement
const zeichne = async (e: React.ReactNode): Promise<void> => { await act(async () => { root.render(e) }) }
beforeEach(async () => {
  document.body.innerHTML = '<div id="r"></div>'; box = document.getElementById('r')!; root = createRoot(box); rufe.length = 0; zu.mockClear()
  stand = { ziel: { art: 'server', url: 'http://localhost:5173/', label: 'localhost:5173' }, zu: false, notizen: [n(), n({ id: 2, st: 'offen', text: 'Balken grün', re: [] })], punkte: [], seiten: [] }
  setStateForTests({ session: { id: 's', messages: [], cwd: '/p', mode: 'auto', model: 'm', title: 't' } as unknown as Session, panel: null, toasts: [], settingsOpen: false })
  Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true })
  await ladeVorschau('s')
})
afterEach(async () => { await act(async () => root.unmount()) })
const knopf = (t: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find((b) => b.textContent === t || b.getAttribute('aria-label') === t)!
const klick = async (e: HTMLElement): Promise<void> => { await act(async () => { e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); e.click() }) }

describe('Zeige-Skript: verständliche Namen, haltbare Selektoren', () => {
  const seite = (h: string): void => { box.innerHTML = h }
  it('nennt Dinge beim Namen, nie beim Selektor', () => {
    seite('<h2>Kapitel</h2><button aria-label="Menü öffnen"><svg><path d="M0"/></svg></button><a href="#">Kontakt</a><p>Lang <b>fett</b></p><img alt="Logo"><input placeholder="Suche"><div aria-label="Stundenverlauf"><i></i></div><ul><li>x</li></ul><div>23 Grad</div>')
    const q = (s: string): Element => box.querySelector(s)!
    expect(['h2', 'button', 'a', 'p', 'img', 'input', 'div', 'ul', 'li', 'div:last-child'].map((s) => nameVon(q(s)))).toEqual(['Überschrift', 'Knopf „Menü öffnen“', 'Link „Kontakt“', 'Absatz', 'Bild „Logo“', 'Eingabefeld „Suche“', 'Stundenverlauf', 'Liste', 'Listenpunkt', 'Text „23 Grad“'])
    expect(gemeint(q('path'))).toBe(q('button')) // das Symbol gehoert zum Knopf
    expect(gemeint(q('b'))).toBe(q('p')) // ein fettes Wort zum Absatz
    expect(gemeint(document.body)).toBeNull()
    q('h2').insertAdjacentHTML('afterend', '<h2>Zweites</h2>')
    expect(nameVon(q('h2'))).toBe('Überschrift „Kapitel“') // mehrere: dann mit Text
  })
  it('Selektor ist eindeutig, nutzt id und Klassen, meidet erzeugte Namen und Zustände', () => {
    seite('<main id="inhalt"><div class="karte active css-1x2y3"><p>a</p></div><div class="karte"><p>b</p><p>c</p></div></main>')
    for (const e of box.querySelectorAll('*')) { const s = selektorVon(e); expect(document.querySelectorAll(s).length, s).toBe(1); expect(document.querySelector(s)).toBe(e); expect(s).not.toMatch(/active|css-/) }
    expect(selektorVon(box.querySelector('main')!)).toBe('#inhalt')
  })
  it('HTML gekürzt und ohne Skripte; Quellangabe nur als kurzer Text und Zahl', () => {
    seite(`<div><script>boese()</script><img src="data:image/png;base64,${'A'.repeat(500)}"><span data-v-inspector="src/App.vue:12:3">x</span></div>`)
    const h = kurzesHtml(box.firstElementChild!)
    expect(h).not.toContain('boese'); expect(h.length).toBeLessThan(300)
    expect(quelleAusAttribut(box.querySelector('span')!)).toEqual({ datei: 'src/App.vue', zeile: 12 })
    expect(quellePruefen({ datei: 'a.tsx', zeile: '7', extra: 1 })).toEqual({ datei: 'a.tsx', zeile: 7 })
    for (const x of [null, 'x', { datei: 5 }, { datei: '' }, { datei: 'x'.repeat(2000) }]) expect(quellePruefen(x)).toBeUndefined()
  })
})

describe('Brücke: eine fremde Seite kann nichts Falsches melden', () => {
  it('kürzt, wirft Unbekanntes weg und rechnet den Zoom um', async () => {
    expect(stellePruefen({ n: 'x'.repeat(999), art: 'boese', doc: { x: 'NaN', y: Infinity, w: -5, h: 2 }, __proto__: { polluted: 1 }, onclick: 'x' })).toEqual({ n: 'x'.repeat(200), art: 'element', doc: { x: 0, y: 0, w: 0, h: 2 } })
    expect(stellePruefen('x')).toBeNull()
    expect(infoPruefen({ text: 5, html: 'h'.repeat(9999), stile: { color: 'red', x: {} }, quelle: { datei: 'a', zeile: 2.4 } })).toEqual({ html: 'h'.repeat(4000), stile: { color: 'red' }, quelle: { datei: 'a', zeile: 2 } })
    const raus: { k: string; nr?: number; x?: number }[] = []
    const b = new Bruecke((f) => raus.push(f as never), () => 800)
    expect(await b.treffer(10, 10)).toBeNull() // noch nicht bereit
    for (const m of [null, 5, { k: 'lage' }, { k: 'antwort', nr: 99 }, { k: 'fremd' }]) b.empfange(m)
    b.empfange({ k: 'bereit', vw: 400, vh: 300 })
    const p = b.treffer(100, 50)
    expect(raus.at(-1)).toMatchObject({ k: 'treffer', x: 50, y: 25 })
    b.empfange({ k: 'antwort', nr: raus.at(-1)!.nr, treffer: { n: 'Knopf', sel: 'button', doc: {}, r: { x: 10, y: 20, w: 30, h: 40 } } })
    expect(await p).toMatchObject({ r: { x: 20, y: 40, w: 60, h: 80 }, stelle: { n: 'Knopf', sel: 'button' } })
    const q = b.treffer(1, 1); b.weg(); expect(await q).toBeNull() // neu geladen: niemand wartet ewig
  })
})

describe('Lage von Feld und Marken', () => {
  it('Feld unter der Stelle, sonst darüber, nie außerhalb; Marken decken sich nicht', () => {
    expect(feldPlatz({ x: 50, y: 40, w: 100, h: 20 }, 300, 100, 700, 600)).toEqual({ left: 50, top: 74 })
    expect(feldPlatz({ x: 650, y: 500, w: 40, h: 40 }, 300, 100, 700, 600)).toEqual({ left: 388, top: 386 })
    expect(feldPlatz({ x: 0, y: 5, w: 700, h: 590 }, 300, 100, 700, 600).top).toBe(488)
    const l = { r: { x: 10, y: 50, w: 400, h: 30 }, da: true, tb: 100 }
    const m = platziere([n(), n({ id: 2 }), n({ id: 3 })], { 1: l, 2: l, 3: { r: { x: 0, y: 900, w: 5, h: 5 }, da: true } }, 700, 600)
    expect(m.map((x) => [x.n.id, x.x, x.y])).toEqual([[1, 114, 34], [2, 86, 34]]) // Textende; daneben; ausserhalb: keine
    expect(ortVon('http://localhost:5173/a?b=1#c')).toBe('/a')
    expect(ortVon('http://localhost:5173/#/seite')).toBe('/#/seite')
  })
})

describe('Von selbst öffnen', () => {
  function Start(): null { useVorschauStart(); return null }
  const ziel = (neu = true): void => melde({ was: 'ziel', sessionId: 's', ziel: { art: 'seite', url: 'forge-seite://sx/index.html', label: 'index.html' }, neu })
  it('öffnet sich, wenn rechts frei ist; nicht über dem Chat, nicht statt eines anderen Reiters, nicht nach dem Zumachen', async () => {
    await zeichne(<Start />)
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true })
    await act(async () => ziel()); expect(getState().panel).toBeNull()
    Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true })
    await act(async () => openPanel('aenderungen')); await act(async () => ziel()); expect(getState().panel).toBe('aenderungen')
    await act(async () => closePanel()); expect(zu).not.toHaveBeenCalled()
    await act(async () => ziel()); expect(getState().panel).toBe('vorschau')
    await act(async () => closePanel()); expect(zu).toHaveBeenCalledWith({ sessionId: 's', zu: true })
    await act(async () => ziel()); expect(getState().panel).toBeNull()
  })
  it('Einstellung aus: bleibt zu; ein anderer Chat stört nicht', async () => {
    await zeichne(<Start />)
    const s = getState().settings
    await act(async () => setStateForTests({ settings: { ...s, ui: { ...s.ui, vorschauAuto: false } } })); await act(async () => ziel()); expect(getState().panel).toBeNull()
    await act(async () => setStateForTests({ settings: s }))
    await act(async () => melde({ was: 'ziel', sessionId: 'anderer', ziel: { art: 'seite', url: 'x', label: 'x' }, neu: true })); expect(getState().panel).toBeNull()
    expect(vorschauStand().ziel!.label).toBe('index.html')
  })
  it('Tasten in der Seite, die Forge meint, kommen an', async () => {
    await zeichne(<Start />)
    const gedrueckt: string[] = []
    const h = (e: KeyboardEvent): void => { gedrueckt.push(`${e.ctrlKey}${e.shiftKey}${e.key}`) }
    window.addEventListener('keydown', h)
    await act(async () => melde({ was: 'taste', key: 'C', code: 'KeyC', ctrl: true, shift: true, alt: false, meta: false }))
    window.removeEventListener('keydown', h)
    expect(gedrueckt).toEqual(['truetrueC'])
  })
})

describe('Notiz im Faden, in der Liste und im Chat', () => {
  const faden = (x: SeitenNotiz): React.JSX.Element => <Faden n={x} anker={{ current: { pin: { x: 200, y: 100, w: 26, h: 26 }, marke: { x: 100, y: 100, w: 100, h: 30 } } }} ebene={{ current: null }} stelle="a" verschiebe={() => undefined} />
  it('fertig: Antwort, „Noch nicht ganz?“ schickt den Nachschlag; Bearbeiten heißt dann „Speichern und neu senden“', async () => {
    await zeichne(faden(n()))
    const t = document.querySelector('.nth')!.textContent!
    for (const x of ['größer und blau', 'Ist jetzt größer.', 'Geändert. Passt es so?', 'Passt so']) expect(t).toContain(x)
    const i = document.querySelector<HTMLInputElement>('.ni2')!
    i.value = 'noch blauer'
    await act(async () => { i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(rufe[0]!.op).toEqual({ op: 'nach', id: 1, text: 'noch blauer' })
    await klick(knopf('Mehr')); expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toEqual(['Bearbeiten', 'Markierung verschieben', 'Löschen'])
    await klick(knopf('Bearbeiten')); expect(knopf('Speichern und neu senden')).toBeTruthy()
    const e = document.querySelector<HTMLTextAreaElement>('.ned')!; e.value = 'kleiner'
    await klick(knopf('Speichern und neu senden')); expect(rufe[1]!.op).toEqual({ op: 'text', id: 1, text: 'kleiner' })
  })
  it('während Forge arbeitet gesperrt; nur gemerkt: „An Forge senden“; ohne Änderung sagt sie das', async () => {
    await zeichne(faden(n({ st: 'arbeitet', re: [] })))
    expect(document.querySelector('.nth')!.textContent).toContain('Forge arbeitet daran')
    for (const b of ['Erledigt', 'Mehr', 'Passt so']) expect(knopf(b)).toBeUndefined()
    await zeichne(faden(n({ st: 'offen', re: [] }))); await klick(knopf('An Forge senden')); expect(rufe[0]!.op).toEqual({ op: 'senden', ids: [1] })
    await zeichne(faden(n({ geaendert: false }))); expect(document.querySelector('.nth')!.textContent).toContain('nichts geändert')
  })
  it('Erledigt und Löschen haben „Rückgängig“', async () => {
    await act(async () => erledigeNotiz(n())); expect(stand.notizen[0]!.st).toBe('zu')
    await act(async () => getState().toasts.at(-1)!.action!.run()); expect(stand.notizen[0]!.st).toBe('fertig')
    await act(async () => { loescheNotiz(stand.notizen[0]!); await Promise.resolve() }); expect(stand.notizen.map((x) => x.id)).toEqual([2])
    await act(async () => getState().toasts.at(-1)!.action!.run()); expect(stand.notizen.map((x) => x.id)).toEqual([1, 2])
  })
  it('Liste: Zahl, senden, erledigte wieder zeigen', async () => {
    setzeVorschau({ notizen: [n(), n({ id: 2, st: 'offen' }), n({ id: 3, st: 'offen' }), n({ id: 4, st: 'zu' })] })
    const a = { current: document.body }
    await zeichne(<Liste anker={a} zu={() => undefined} ort="/" />)
    const l = document.querySelector('.nlist')!
    expect(l.textContent).toContain('3 offen'); expect(l.querySelectorAll('.nl1')).toHaveLength(3); expect(l.textContent).toContain('Überschrift · Geändert')
    await klick(knopf('1 erledigte zeigen')); expect(l.querySelectorAll('.nl1')).toHaveLength(4)
    await klick(knopf('Alle 2 an Forge senden')); expect(rufe[0]!.op).toEqual({ op: 'senden' })
  })
  it('im Chat als Karte mit dem Namen der Stelle, Seiteninhalt bleibt Text; Screenshot als Schritt-Zeile', async () => {
    const m: ChatMessage = { role: 'user', createdAt: 1, content: 'mach <b>blau</b>\n\n[Anhang: Notiz 1 – <img src=x onerror=alert(1)>.txt]\n```text\nx\n```', attachments: ['Notiz 1 – <img src=x onerror=alert(1)>.txt'], images: [{ name: 'Ausschnitt 1.png', file: 'a.png', mime: 'image/png', tokens: 1 }] }
    const nv = notizVon(m)!
    await zeichne(<NotizKarte msg={m} notiz={nv} />)
    expect(box.querySelector('b')).toBeNull(); expect(box.querySelector('img')).toBeNull()
    expect(box.querySelector('.nh')!.textContent).toContain('<img'); expect(box.textContent).toContain('mach <b>blau</b>')
    await klick(box.querySelector<HTMLElement>('.bubble.no')!); expect(getState().panel).toBe('vorschau'); expect(vorschauStand().offen).toBe(1)
    expect(notizVon({ role: 'user', content: 'Notiz 1', createdAt: 1 })).toBeNull()
    const s: ChatMessage = { role: 'user', createdAt: 1, content: `${SCREENSHOT_TAG} index.html`, images: [{ name: 'index.html', file: 'b.png', mime: 'image/png', w: 600, h: 400, tokens: 1 }] }
    expect(istScreenshot(s)).toBe(true); expect(istScreenshot({ ...s, images: [] })).toBe(false)
    await zeichne(<ScreenshotZeile msg={s} />); expect(box.textContent).toMatch(/Screenshot.*index\.html.*600 × 400/)
  })
})

describe('Zeitleiste und Pfeil', () => {
  it('ohne Schritte ruhig, danach Punkte; Zeigen springt auf „Jetzt“ zurück', async () => {
    await zeichne(<Zeitleiste />)
    expect(box.querySelector('.tn')!.textContent).toBe('Jetzt'); expect(box.querySelector('input')!.disabled).toBe(true)
    await act(async () => setzeVorschau({ punkte: ['Vorher', 'a geändert', 'b geändert'].map((t, i) => ({ id: `p${i}`, t, at: i })), punkt: 'p0' }))
    expect(box.querySelectorAll('.tw i')).toHaveLength(3); expect(box.querySelector('.tn')!.textContent).toBe('Vorher'); expect(knopf('Ab hier weiter')).toBeTruthy()
    await act(async () => zeigenUmschalten()); expect(vorschauStand()).toMatchObject({ zeigen: true, punkt: null }); expect(box.querySelector('.tn')!.textContent).toBe('Jetzt')
  })
})

describe('Seite ruht, wenn sie niemand sieht', () => {
  it('bleibt beim Wechsel des Reiters kurz da (versteckt), wird nach einer Minute entladen, sofort bei einem anderen Chat', async () => {
    const ruhe = vi.fn(async () => undefined)
    ;(window as unknown as { forge: { vorschau: Record<string, unknown> } }).forge.vorschau['ruhe'] = ruhe
    const { default: Seitenfenster } = await import('../src/renderer/src/components/panel/Seitenfenster')
    await import('../src/renderer/src/components/panel/Vorschau')
    await act(async () => openPanel('vorschau'))
    await zeichne(<Seitenfenster />)
    await vi.waitFor(async () => { await act(async () => undefined); expect(box.querySelector('.pv')).toBeTruthy() })
    const huelle = (): HTMLElement | null => box.querySelector('.pan-vorschau')
    const seite = box.querySelector('.pv-seite')
    expect(seite).toBeTruthy(); expect(huelle()!.hidden).toBe(false)
    vi.useFakeTimers()
    try {
      await act(async () => openPanel('aenderungen'))
      expect(huelle()!.hidden).toBe(true)
      expect(ruhe).toHaveBeenLastCalledWith({ an: false, zu: true })
      await act(async () => { vi.advanceTimersByTime(5000) })
      expect(ruhe).toHaveBeenLastCalledWith({ an: true, zu: true })
      await act(async () => openPanel('vorschau'))
      expect(ruhe).toHaveBeenLastCalledWith({ an: false, zu: false })
      expect(box.querySelector('.pv-seite')).toBe(seite) // dieselbe Seite, nicht neu geladen
      await act(async () => closePanel())
      await act(async () => { vi.advanceTimersByTime(400) }) // gleitet hinaus
      await act(async () => { vi.advanceTimersByTime(59_000) }); expect(huelle()).toBeTruthy()
      await act(async () => { vi.advanceTimersByTime(2000) }); expect(huelle()).toBeNull()
      await act(async () => openPanel('vorschau')); await act(async () => openPanel('aenderungen')); expect(huelle()).toBeTruthy()
      await act(async () => setStateForTests({ session: { id: 's2', messages: [], cwd: '/p', mode: 'auto', model: 'm', title: 't' } as unknown as Session }))
      expect(huelle()).toBeNull()
    } finally { vi.useRealTimers() }
  })
})
