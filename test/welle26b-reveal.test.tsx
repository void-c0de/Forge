// @vitest-environment happy-dom
// Welle 26b/74: Titel eines Chats am PC (components/ui/Titel.tsx). Frueher blieb ein Titel nach einem abgebrochenen Effekt unsichtbar
// stehen. Deshalb hier: Was auch passiert (zweiter Wechsel, Chat gewechselt, Umbenennen mittendrin) - am Ende steht der richtige Titel als
// gewoehnlicher Text da, nichts bleibt haengen und GSAP schlaeft. Nur erfundene Titel. App: mobile/test/welle26b-titel.test.ts.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { gsap } from 'gsap'
import Titel, { gsapGeladen } from '../src/renderer/src/components/ui/Titel'
import { setStateForTests } from '../src/renderer/src/state/store'
import { titelLaufen } from '../src/renderer/src/lib/titel-effekt'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** Gewoehnlicher Text: kein Element darin, nichts versteckt. */
function nurText(host: HTMLElement, title: string): void {
  const e = host.querySelector<HTMLElement>('.title-text')!
  expect(e.innerHTML).toBe(title.replace(/&/g, '&amp;'))
  expect(e.getAttribute('style')).toBeNull()
  expect(e.getAttribute('aria-hidden')).toBeNull()
}
const warte = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
let host: HTMLElement, root: Root
const zeige = (title: string, vonForge = true, key = 'a'): Promise<void> => act(async () => { root.render(<Titel key={key} title={title} vonForge={vonForge} className="x" />) })
const laeuft = (): boolean => !!host.querySelector('.title-text > [aria-hidden]')

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  delete document.documentElement.dataset.anim
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 30, left: 10, right: 200, width: 190, height: 20, x: 10, y: 10, toJSON: () => '' } as DOMRect)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks() })

describe('Titel (PC)', () => {
  it('steht sofort als Text da, beim ersten Zeigen ohne Effekt', async () => {
    await zeige('Neuer Chat')
    nurText(host, 'Neuer Chat')
    expect(gsapGeladen()).toBe(false) // GSAP kommt erst mit dem ersten Wechsel
    nurText(Object.assign(document.createElement('div'), { innerHTML: renderToStaticMarkup(<Titel title="Bug beheben" />) }), 'Bug beheben')
  })
  it('wechselt Forge den Titel, laeuft der Effekt einmal, danach steht Text da und GSAP schlaeft', async () => {
    await zeige('Neuer Chat')
    await zeige('Ausgaben-App bauen')
    await warte(120)
    expect(laeuft()).toBe(true)
    // Vorlesen: der neue Titel als ganzer Text, die einzelnen Buchstaben sind ausgenommen
    expect([...host.querySelector('.title-text')!.children].filter((c) => !c.hasAttribute('aria-hidden')).map((c) => c.textContent)).toEqual(['Ausgaben-App bauen'])
    await warte(1900)
    nurText(host, 'Ausgaben-App bauen')
    expect(titelLaufen()).toBe(0)
    const bild = gsap.ticker.frame
    await warte(300)
    expect(gsap.ticker.frame).toBe(bild) // 0 Bilder in Ruhe
  })
  it('ein zweiter Wechsel mittendrin endet sauber beim letzten Titel', async () => {
    await zeige('Neuer Chat'); await zeige('Erster Versuch'); await warte(150); await zeige('a😀b'); await warte(100)
    expect(laeuft()).toBe(true)
    await warte(1700)
    nurText(host, 'a😀b')
    expect(titelLaufen()).toBe(0)
  })
  it('selbst umbenannt (auch mitten im Effekt): kein Effekt, sofort der eigene Name', async () => {
    await zeige('Neuer Chat'); await zeige('Von Forge'); await warte(150)
    await zeige('Mein Name', false)
    nurText(host, 'Mein Name')
    await warte(400)
    nurText(host, 'Mein Name')
    expect(titelLaufen()).toBe(0)
  })
  it('anderer Chat waehrend des Effekts: nichts bleibt zurueck', async () => {
    await zeige('Neuer Chat'); await zeige('Von Forge'); await warte(150)
    await zeige('Ein anderer Chat', true, 'b')
    nurText(host, 'Ein anderer Chat')
    expect(titelLaufen()).toBe(0)
  })
  it('„weniger Bewegung“, nicht zu sehen oder Fenster verdeckt: nur der neue Text', async () => {
    document.documentElement.dataset.anim = 'off'
    await zeige('Eins'); await zeige('Zwei')
    nurText(host, 'Zwei')
    delete document.documentElement.dataset.anim
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await zeige('Drei')
    nurText(host, 'Drei')
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: -90, bottom: -70, left: 0, right: 9, width: 9, height: 20, x: 0, y: -90, toJSON: () => '' } as DOMRect)
    await zeige('Vier')
    nurText(host, 'Vier')
  })
  it('waehrend das Modell schreibt, bleibt der alte Titel stehen; der Wechsel kommt beim naechsten Schritt bzw. am Ende', async () => {
    const strom = (an: 'text' | 'denkt' | null): Promise<void> => act(async () => setStateForTests({ liveText: an === 'text', liveDenkt: an === 'denkt' }))
    await zeige('Neuer Chat'); await strom('denkt'); await zeige('Erster Versuch'); await warte(120)
    expect(laeuft()).toBe(false)
    nurText(host, 'Neuer Chat')
    await strom('text'); await zeige('Ausgaben-App bauen'); await warte(120) // Gedanken fertig, jetzt der Text; Titel noch einmal geschaerft
    expect(laeuft()).toBe(false)
    expect(titelLaufen()).toBe(0)
    nurText(host, 'Neuer Chat')
    await strom(null); await warte(40); await strom('text'); await warte(150) // gleich die naechste Runde: wartet weiter
    expect(laeuft()).toBe(false)
    await strom(null); await warte(250)
    expect(laeuft()).toBe(true)
    await warte(1900)
    nurText(host, 'Ausgaben-App bauen')
    expect(titelLaufen()).toBe(0)
    // selbst umbenannt bzw. Chat gewechselt, waehrend ein Wechsel wartet: sofort richtig, und spaeter kommt nichts nach
    await strom('text'); await zeige('Von Forge'); await zeige('Mein Name', false)
    nurText(host, 'Mein Name')
    await zeige('Von Forge'); await zeige('Ein anderer Chat', true, 'b')
    await strom(null); await warte(250)
    expect(laeuft()).toBe(false)
    nurText(host, 'Ein anderer Chat')
  })
  it('lange Titel enden mit „…“', () => {
    for (const css of ['src/renderer/src/styles/base.css', 'mobile/src/styles/app.css']) expect(readFileSync(css, 'utf8')).toMatch(/\.title-text \{[^}]*text-overflow: ellipsis/)
  })
})
