// @vitest-environment happy-dom
// Welle 74 „Ausgabe": Der Verlauf haengt am Eingabefeld (lib/halt.ts). Hoehen sind erfunden; der ResizeObserver wird von Hand ausgeloest.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Halt } from '../src/renderer/src/lib/halt'

let messen: () => void = () => undefined
let el: HTMLElement
let inhalt: HTMLElement
let fuss: HTMLElement
let hoehe = { fenster: 600, inhalt: 2000 }
let top = 0
let meldungen: boolean[] = []
let h: Halt

const polster = (): number => parseInt(fuss.style.height || '0', 10)
const gesamt = (): number => hoehe.inhalt + polster()
const scrolle = (y: number): void => { el.scrollTop = y; el.dispatchEvent(new Event('scroll')) }
const abstand = (): number => gesamt() - el.scrollTop - hoehe.fenster

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { constructor(f: () => void) { messen = f } observe(): void { /* von Hand */ } disconnect(): void { messen = () => undefined } })
  hoehe = { fenster: 600, inhalt: 2000 }
  meldungen = []
  el = document.createElement('div')
  inhalt = el.appendChild(document.createElement('div'))
  fuss = el.appendChild(document.createElement('div'))
  Object.defineProperty(el, 'clientHeight', { get: () => hoehe.fenster })
  Object.defineProperty(el, 'scrollHeight', { get: () => gesamt() })
  Object.defineProperty(inhalt, 'offsetHeight', { get: () => hoehe.inhalt })
  top = 1400
  // wie im Browser: nie ueber das Ende hinaus
  Object.defineProperty(el, 'scrollTop', { get: () => Math.min(top, Math.max(0, gesamt() - hoehe.fenster)), set: (v: number) => { top = Math.max(0, Math.min(v, gesamt() - hoehe.fenster)) } })
  h = new Halt(el, inhalt, fuss, (u) => meldungen.push(u))
})
afterEach(() => { h.ende(); vi.unstubAllGlobals() })

describe('Halt', () => {
  it('Text bricht neu um (Seitenfenster geht auf), waehrend noch ein Scroll-Ereignis unterwegs ist: der Chat bleibt unten', () => {
    hoehe.inhalt += 500
    el.dispatchEvent(new Event('scroll')) // kommt im selben Bild vor dem Messen
    messen()
    expect(abstand()).toBe(0)
    // rollt der Benutzer selbst, gilt es sofort, auch wenn gerade eine Zeile dazukommt
    hoehe.inhalt += 25
    el.dispatchEvent(new Event('wheel'))
    scrolle(900)
    messen()
    expect(el.scrollTop).toBe(900)
  })
  it('unten bleibt unten, wenn Text dazukommt', () => {
    hoehe.inhalt += 300
    messen()
    expect(abstand()).toBe(0)
  })
  it('„Zurückspulen“: passt danach alles ins Fenster, ist man unten, auch wenn man vorher weiter oben gelesen hat', () => {
    scrolle(500)
    expect(h.unten).toBe(false)
    hoehe.inhalt = 400
    messen()
    expect(h.unten).toBe(true)
    expect(meldungen).toEqual([false, true]) // der Knopf „Zum Ende springen“ verschwindet
  })
  it('„Zurückspulen“, und der Rest ist immer noch länger als das Fenster: man steht genau am Ende, also ist man unten (kein Pfeil über den letzten Zeilen)', () => {
    scrolle(500)
    hoehe.inhalt = 900
    messen()
    expect(abstand()).toBe(0)
    expect([h.unten, meldungen.at(-1)]).toEqual([true, true])
  })
  it('ist auf einmal fast alles weg, bleibt unten keine leere Flaeche stehen', () => {
    hoehe.inhalt = 520
    messen()
    expect([polster(), abstand() <= 0]).toEqual([0, true])
  })
  it('hochgescrollt und der Inhalt wird nur kuerzer: man bleibt, wo man liest', () => {
    scrolle(500)
    hoehe.inhalt -= 200
    messen()
    expect([h.unten, el.scrollTop]).toEqual([false, 500])
  })
  it('hochgescrollt: neuer Text bewegt nichts', () => {
    scrolle(500)
    expect(meldungen).toEqual([false])
    hoehe.inhalt += 300
    messen()
    expect(el.scrollTop).toBe(500)
  })
  it('Eingabefeld wächst und schrumpft: der Verlauf rückt um genau so viel - unten und hochgescrollt', () => {
    hoehe.fenster -= 120
    messen()
    expect(abstand()).toBe(0)
    hoehe.fenster += 120
    messen()
    expect(abstand()).toBe(0)
    scrolle(500)
    hoehe.fenster -= 120
    messen()
    expect(el.scrollTop).toBe(620)
    hoehe.fenster += 120
    messen()
    expect(el.scrollTop).toBe(500)
  })
  it('Schritt fertig, Inhalt wird kürzer: nichts rutscht nach unten, der Platz füllt sich mit dem nächsten Text', () => {
    const vorher = el.scrollTop
    hoehe.inhalt -= 200
    messen()
    expect(el.scrollTop).toBe(vorher)
    expect(polster()).toBe(200)
    hoehe.inhalt += 150
    messen()
    expect(el.scrollTop).toBe(vorher)
    expect(polster()).toBe(50)
    hoehe.inhalt += 100
    messen()
    expect(polster()).toBe(0)
    expect(abstand()).toBe(0)
  })
  it('das Polster verschwindet, sobald es niemand sieht, und beim nächsten Auftrag', () => {
    hoehe.inhalt -= 200
    messen()
    scrolle(600)
    expect(polster()).toBe(0)
    expect(el.scrollTop).toBe(600)
    h.vonVorn()
    hoehe.inhalt -= 100
    messen()
    expect(polster()).toBe(100)
    h.vonVorn()
    expect(polster()).toBe(0)
    expect(h.unten).toBe(true)
  })
  it('klappt der Benutzer etwas auf, bleibt die Stelle stehen', () => {
    const knopf = inhalt.appendChild(document.createElement('button'))
    const vorher = el.scrollTop
    knopf.click()
    hoehe.inhalt += 400
    messen()
    expect(el.scrollTop).toBe(vorher)
    expect(h.unten).toBe(false)
    knopf.click()
    hoehe.inhalt -= 400
    messen()
    expect(el.scrollTop).toBe(vorher)
    expect(h.unten).toBe(true)
  })
  it('Sprung ans Ende: danach zieht der Text wieder mit', () => {
    scrolle(100)
    h.zumEnde(false)
    expect(abstand()).toBe(0)
    hoehe.inhalt += 80
    messen()
    expect(abstand()).toBe(0)
  })
})
