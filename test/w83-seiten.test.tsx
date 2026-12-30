// @vitest-environment happy-dom
// Welle 83, uebrige Seiten am PC: Hinweis unten in Einstellungen und Gedaechtnis, Kreuz zurueck zum Chat, „Das braucht dich“ im Doktor, weicher
// Rand der Reiterzeile, Schalter auf „Aus“. Echtes DOM, Mock-API, nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { DoctorBody, offenePunkte } from '../src/renderer/src/components/DoctorDialog'
import { randBreite, rolleZu } from '../src/renderer/src/components/panel/reiterzeile'
import { closePanel, closeTab, dismissToast, getState, openDoctor, openMemory, openPanel, openSettings, setStateForTests, toast } from '../src/renderer/src/state/store'
import { serverItem } from '../src/main/doctor'
import type { DoctorItem, DoctorLevel, DoctorReport, ServerStatus } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const lies = (p: string): string => readFileSync(join(import.meta.dirname, '..', p), 'utf8')
const CSS = (n: string): string => lies(`src/renderer/src/styles/${n}.css`)

let root: Root, host: HTMLElement
const tut = async (f: () => unknown): Promise<void> => { await act(async () => { await f() }) }
const $ = (q: string): HTMLElement | null => document.querySelector<HTMLElement>(q)
const alle = (q: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(q)]
const klick = (e: Element): Promise<void> => tut(() => e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))

beforeEach(() => {
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  setStateForTests({ toasts: [], settingsOpen: false, memoryOpen: false, doctorOpen: false, panel: null, extraTabs: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => { await tut(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const start = async (): Promise<void> => {
  await tut(() => { root.render(<App />) })
  await vi.waitFor(() => { if (!$('.app')) throw new Error('lädt noch') })
}

describe('Hinweis in Einstellungen und Gedächtnis', () => {
  const abstand = (): string => $('.main')!.style.getPropertyValue('--hinweis')
  /** So hoch ist der Hinweis (happy-dom rechnet keine Hoehen); merkt sich, wie viel Leerraum beim Messen gerade abgezogen war. */
  let hoch = 52
  const beimMessen: string[] = []
  beforeEach(() => {
    beimMessen.length = 0
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains('seiten-hinweis')) return 0
      beimMessen.push(abstand())
      return this.querySelector('.toast') ? hoch : 0
    })
  })

  it('steht unten und im DOM weiter vor der Seite: gleiche Tab-Reihenfolge, gleiche Rolle für den Vorleser, der Fokus bleibt', async () => {
    await start()
    for (const oeffne of [() => openSettings(true), () => openMemory()]) {
      await tut(oeffne)
      const feld = $('.seite input')!
      feld.focus()
      let id = 0
      await tut(() => { id = toast('Erfunden zurückgesetzt', 'info', { action: { label: 'Rückgängig', run: () => undefined } }) })
      expect([...$('.main')!.children].map((e) => e.className).slice(-2)).toEqual(['seiten-hinweis', 'view-anim'])
      expect($('.seiten-hinweis .toast')!.getAttribute('role')).toBe('status')
      expect(alle('.toast')).toHaveLength(1)
      expect(document.activeElement).toBe(feld)
      await tut(() => dismissToast(id))
      await tut(() => { id = toast('Erfundener Fehler', 'error') })
      expect($('.seiten-hinweis .toast')!.getAttribute('role')).toBe('alert')
      await tut(() => dismissToast(id))
      expect($('.toast')).toBeNull()
    }
    // nach unten kommt er allein durch das CSS, im Fluss: Er liegt nie ueber der Seite
    expect(CSS('base')).toMatch(/\.seiten-hinweis \{ order: 1; flex: none;/)
    expect(CSS('base')).not.toMatch(/\.seiten-hinweis[^}]*position:/)
    expect(CSS('base')).not.toContain('at-top')
  })

  it('nichts rutscht: Der Leerraum am Seitenende gibt genau so viel ab, wie der Hinweis braucht; ein langer Fehler macht die Seite länger, auch danach', async () => {
    await start()
    await tut(() => openSettings(true))
    expect(abstand()).toBe('0px')
    let id = 0
    hoch = 52
    await tut(() => { id = toast('Eine Zeile') })
    expect(abstand()).toBe('-52px')
    await tut(() => dismissToast(id))
    expect(abstand()).toBe('0px')
    hoch = 216 // zehn Zeilen: mehr als der Leerraum hergibt
    await tut(() => { id = toast('Langer Fehler', 'error') })
    expect(abstand()).toBe('-52px')
    hoch = 52
    beimMessen.length = 0
    await tut(() => { dismissToast(id); id = toast('Danach eine Zeile') })
    expect(abstand()).toBe('112px')
    expect(beimMessen).toEqual(['164px']) // beim Messen ist der ganze Leerraum da: sonst waere die Seite kurz zu kurz und rollte zurueck
    await tut(() => dismissToast(id))
    expect(abstand()).toBe('164px')
    expect(CSS('settings')).toContain('calc(60px + var(--hinweis, 0px))')
    // zurueck im Chat ist davon nichts uebrig, dort steht der Hinweis wie immer ueber dem Eingabefeld
    await tut(() => openSettings(false))
    expect($('.seiten-hinweis')).toBeNull()
    expect(abstand()).toBe('')
    await tut(() => { id = toast('Im Chat') })
    expect($('.composer')!.textContent).toContain('Im Chat')
    expect(alle('.main > .toast')).toHaveLength(0)
  })

  it('bei offenem Fenster steht er dort und die Seite bekommt ihren Platz zurück', async () => {
    await start()
    await tut(() => openSettings(true))
    hoch = 52
    await tut(() => { toast('Vorher', 'error') })
    await tut(() => openDoctor(true))
    expect($('.seiten-hinweis .toast')).toBeNull()
    expect(abstand()).toBe('0px')
    await tut(() => { toast('Im Fenster', 'error') })
    expect($('.dialog .toast')!.textContent).toContain('Im Fenster')
    await tut(() => openDoctor(false))
    expect(abstand()).toBe('-52px')
  })
})

describe('Kreuz zurück zum Chat', () => {
  it('steht in Einstellungen neben der Suche und im Gedächtnis oben rechts, sagt was es tut und führt zurück', async () => {
    await start()
    await tut(() => openSettings(true))
    let x = $('.set-kopf .find + .seite-zu')!
    expect([x.title, x.getAttribute('aria-label'), x.tagName]).toEqual(['Zurück zum Chat (Esc)', 'Zurück zum Chat (Esc)', 'BUTTON'])
    await klick(x)
    expect([getState().settingsOpen, !!$('.seite'), !!$('.composer')]).toEqual([false, false, true])
    await tut(() => openMemory())
    x = $('.gk')!.lastElementChild as HTMLElement
    expect([x.title, x.classList.contains('seite-zu')]).toEqual(['Zurück zum Chat (Esc)', true])
    await klick(x)
    expect([getState().memoryOpen, !!$('.composer')]).toEqual([false, true])
  })
  it('im schmalsten Chat mit sehr großer Schrift brechen die Reiter des Gedächtnisses um, statt übereinander zu liegen', () => {
    expect(/@container \(max-width: 360px\) \{ (\.gk .*) \}/.exec(CSS('settings'))![1]).toContain('.gk .tabs { flex-wrap: wrap; }')
  })
})

describe('Forge-Doktor: Das braucht dich', () => {
  const P = (id: string, group: DoctorItem['group'], level: DoctorLevel, x: Partial<DoctorItem> = {}): DoctorItem => ({ id, group, label: `Punkt ${id}`, level, detail: 'erfunden', ...x })
  const bericht = (...items: DoctorItem[]): DoctorReport => ({ at: 1, level: 'rot', summary: 'Erfunden', items })
  const abschnitte = (): string[][] => alle('.doc-group').map((g) => [g.querySelector('h4')!.textContent!, ...[...g.querySelectorAll('.doc-label')].map((l) => l.firstChild!.textContent!)])
  const zeige = (report: DoctorReport | null, busy = false, onRerun = (): void => undefined): Promise<void> => tut(() => root.render(<DoctorBody report={report} busy={busy} error={null} onRerun={onRerun} />))
  const GEMISCHT = bericht(
    P('a', 'werkzeuge', 'ok'), P('b', 'werkzeuge', 'warn', { fix: 'Nachholen.' }), P('c', 'server', 'info'),
    P('d', 'dienste', 'error', { fix: 'Beenden.', action: { kind: 'kill-orphan', label: 'Beenden', pid: 4711 } }), P('e', 'dienste', 'warn'), P('f', 'system', 'error'), P('g', 'system', 'ok'))

  it('Probleme zuerst, dann Hinweise; jeder Punkt steht genau einmal da, der Rest wie bisher', async () => {
    expect(offenePunkte(GEMISCHT).map((i) => i.id)).toEqual(['d', 'f', 'b', 'e'])
    expect(offenePunkte(null)).toEqual([])
    await zeige(GEMISCHT)
    expect(abschnitte()).toEqual([
      ['Das braucht dich', 'Punkt d', 'Punkt f', 'Punkt b', 'Punkt e'],
      ['Werkzeuge', 'Punkt a'], ['Modell-Server (llama-swap)', 'Punkt c'], ['System', 'Punkt g']
    ])
    expect($('.doc-group .doc-item.error details')!.hasAttribute('open')).toBe(true)
  })
  it('gibt es nichts zu tun oder noch kein Ergebnis, fehlt der Abschnitt', async () => {
    await zeige(null, true)
    expect(abschnitte()).toEqual([])
    await zeige(bericht(P('a', 'werkzeuge', 'ok'), P('c', 'server', 'info')))
    expect(abschnitte().map((a) => a[0])).toEqual(['Werkzeuge', 'Modell-Server (llama-swap)'])
  })
  it('beim zweiten Prüfen bleibt alles stehen, bis das Ergebnis da ist; danach ist Erledigtes wieder in seiner Gruppe', async () => {
    await zeige(GEMISCHT)
    const vorher = alle('.doc-item')
    await zeige(GEMISCHT, true)
    expect(alle('.doc-item')).toEqual(vorher)
    await zeige(bericht(...GEMISCHT.items.map((i) => (i.id === 'f' ? { ...i, level: 'ok' as const } : i))))
    expect(abschnitte()[0]).toEqual(['Das braucht dich', 'Punkt d', 'Punkt b', 'Punkt e'])
    expect(abschnitte().at(-1)).toEqual(['System', 'Punkt f', 'Punkt g'])
  })
  it('die Knöpfe gehen dort genauso: Beenden fragt nach und prüft danach neu', async () => {
    const neu = vi.fn()
    await zeige(GEMISCHT, false, neu)
    const oben = alle('.doc-group')[0]
    await klick(oben.querySelector('.doc-act button')!)
    expect(oben.textContent).toContain('PID 4711 wirklich beenden?')
    expect(neu).not.toHaveBeenCalled()
    await klick(oben.querySelector('.doc-confirm .danger')!)
    await vi.waitFor(() => expect(neu).toHaveBeenCalledTimes(1))
  })
  it('der Hinweis am Server verweist dorthin, wo der verwaiste Server jetzt steht', () => {
    const st = { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null, otherModelProcesses: ['llama-server'], orphanModelProcesses: [{ pid: 4711, name: 'llama-server' }] } as unknown as ServerStatus
    expect(serverItem(st, true)).toMatchObject({ level: 'warn', fix: expect.stringContaining('siehe oben') as string })
  })
})

describe('Reiterzeile im Seitenfenster', () => {
  it('rollt nur, wenn der Reiter nicht frei steht, und dann genau so weit, dass er neben dem weichen Rand liegt', () => {
    const frei = (links: number, reiter: number, rollt: number, sicht: number, ende = 400): number => rolleZu(links, reiter, rollt, sicht, randBreite(sicht, reiter), ende)
    expect(randBreite(300, 80)).toBe(56)
    expect(randBreite(160, 80)).toBe(32)
    expect(randBreite(120, 90)).toBe(15) // nie breiter als der Platz neben dem Reiter
    expect(randBreite(60, 90)).toBe(0)
    expect(frei(100, 80, 20, 300)).toBe(20) // steht frei
    expect(frei(140, 80, 200, 300)).toBe(84) // lag links verdeckt
    expect(frei(298, 80, 0, 300)).toBe(134) // lag rechts verdeckt
    expect(frei(200, 90, 0, 120)).toBe(185) // eng: mittig
  })

  it('fehlt zum Anfang oder Ende nur ein Stück Rand, rollt sie ganz dorthin: Dort bleibt kein Reiter für ein paar Pixel verblasst', () => {
    // fuenf Reiter in 301 px (die uebliche Breite), 78 px passen nicht hinein
    const zu = (links: number, reiter: number, rollt: number, sicht = 301, ende = 78): number => rolleZu(links, reiter, rollt, sicht, randBreite(sicht, reiter), ende)
    expect(zu(68, 87, 78)).toBe(0) // von Terminal zu Änderungen: „Vorschau“ ist ganz da (vorher 12)
    expect(zu(215, 86, 0)).toBe(78) // von Vorschau zu Hintergrund: „Terminal“ samt Kreuz ist ganz da (vorher 56)
    expect(zu(153, 62, 78)).toBe(78)
    expect(zu(298, 80, 0)).toBe(78)
    expect(zu(0, 68, 78)).toBe(0)
    // kein Platz dafuer: Der gewaehlte Reiter bleibt neben dem Rand
    expect(zu(84, 107, 200, 230, 457)).toBe(38)
    expect(zu(500, 107, 0, 230, 457)).toBe(423)
  })

  it('der Rand läuft nur dort aus, wo ein Reiter verdeckt ist; beim Rollen rechnet Forge nicht mit', async () => {
    type Melder = { ziele: Element[]; o?: IntersectionObserverInit; melde: (v: [Element, number][]) => void; aus: boolean }
    const melder: Melder[] = []
    vi.stubGlobal('IntersectionObserver', class {
      m: Melder
      constructor(f: IntersectionObserverCallback, o?: IntersectionObserverInit) {
        this.m = { ziele: [], o, aus: false, melde: (v) => f(v.map(([target, intersectionRatio]) => ({ target, intersectionRatio }) as IntersectionObserverEntry), this as unknown as IntersectionObserver) }
        melder.push(this.m)
      }
      observe(e: Element): void { this.m.ziele.push(e) }
      unobserve(): void { /* nichts */ }
      disconnect(): void { this.m.aus = true }
    })
    const hoert = vi.spyOn(HTMLElement.prototype, 'addEventListener')
    await start()
    await tut(() => openPanel('analyse'))
    const ts = $('.ts')!
    const jetzt = (): Melder => melder.filter((m) => m.o?.root === ts && !m.aus).at(-1)!
    const rand = (): boolean[] => ['data-links', 'data-rechts'].map((a) => ts.hasAttribute(a))
    expect(jetzt().ziele).toEqual([ts.firstElementChild, ts.lastElementChild])
    await tut(() => jetzt().melde([[ts.firstElementChild!, 1], [ts.lastElementChild!, 1]]))
    expect(rand()).toEqual([false, false])
    await tut(() => openPanel('terminal'))
    expect(melder.filter((m) => m.o?.root === ts && !m.aus)).toHaveLength(1)
    expect(jetzt().ziele[1].textContent).toContain('Terminal')
    await tut(() => jetzt().melde([[ts.firstElementChild!, 0], [ts.lastElementChild!, 1]]))
    expect(rand()).toEqual([true, false])
    await tut(() => jetzt().melde([[ts.lastElementChild!, 0.4]]))
    expect(rand()).toEqual([true, true])
    await tut(() => jetzt().melde([[ts.firstElementChild!, 0.995]])) // halbe Pixel bei krummem Zoom zaehlen nicht
    expect(rand()).toEqual([false, true])
    await tut(() => closeTab('terminal'))
    expect(jetzt().ziele[1].textContent).toBe('Hintergrund')
    expect(hoert.mock.calls.filter(([art], i) => art === 'scroll' && hoert.mock.contexts[i] === ts)).toEqual([])
    await tut(() => closePanel())
    await vi.waitFor(() => { if ($('.ts')) throw new Error('gleitet noch') })
    expect(melder.filter((m) => m.o?.root === ts && !m.aus)).toEqual([])
    expect(CSS('shell')).toMatch(/\.ts:is\(\[data-links\], \[data-rechts\]\) \{[^}]*mask:/)
  })

  it('der gewählte Reiter kommt ins Bild: beim Wechseln und wenn das Fenster schmaler wird', async () => {
    const groesse: { f: () => void; ziele: Element[]; aus: boolean }[] = []
    vi.stubGlobal('ResizeObserver', class {
      m = { f: () => undefined as void, ziele: [] as Element[], aus: false }
      constructor(f: () => void) { this.m.f = f; groesse.push(this.m) }
      observe(e: Element): void { this.m.ziele.push(e) }
      unobserve(): void { /* nichts */ }
      disconnect(): void { this.m.aus = true }
    })
    let sicht = 300
    const istZeile = (e: HTMLElement): boolean => e.classList.contains('ts')
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return istZeile(this) ? sicht : 0 })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return istZeile(this) ? this.children.length * 80 : 0 })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('t-huelle') ? 80 : 0 })
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('t-huelle') ? [...this.parentElement!.children].indexOf(this) * 80 : 0 })
    await start()
    await tut(() => openPanel('terminal'))
    const ts = $('.ts')!
    expect(ts.scrollLeft).toBe(5 * 80 - 300) // ganz am Ende
    await tut(() => openPanel('aenderungen'))
    expect(ts.scrollLeft).toBe(0) // davor steht nur „Vorschau“, dafuer reicht der Platz
    expect(ts.style.getPropertyValue('--rand')).toBe('56px')
    sicht = 130
    const o = groesse.filter((g) => g.ziele.includes(ts) && !g.aus)
    expect(o).toHaveLength(1)
    await tut(() => o[0].f())
    expect(ts.scrollLeft).toBe(80 - 25) // mittig zwischen zwei schmaleren Raendern
    expect(ts.style.getPropertyValue('--rand')).toBe('25px')
  })
})

describe('Schalter auf „Aus“', () => {
  const T = CSS('tokens'), B = CSS('base')
  const farbe = (n: string, dunkel: boolean): string => new RegExp(`--${n}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(T)![dunkel ? 2 : 1]
  const hell = (h: string): number => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
  it('der Knopf ist hell und dunkel heller als die Bahn, aus vorhandenen Farben', () => {
    const m = /--knopf-aus: light-dark\(var\(--([\w]+)\), var\(--([\w]+)\)\)/.exec(T)!
    expect(B).toMatch(/input\.switch::after \{[^}]*background: var\(--knopf-aus\)/)
    expect(hell(farbe(m[1], false))).toBeGreaterThan(hell(farbe('line2', false)))
    const [knopf, bahn] = [hell(farbe(m[2], true)), hell(farbe('line2', true))]
    expect((knopf + 0.05) / (bahn + 0.05)).toBeGreaterThan(3)
  })
  it('gesperrt sieht anders aus: blass und ohne den hellen Knopf', () => {
    expect(B).toMatch(/input\.switch:disabled \{ opacity: \.45;/)
    expect(B).toMatch(/input\.switch:disabled:not\(:checked\)::after \{ background: var\(--up\); \}/)
  })
})
