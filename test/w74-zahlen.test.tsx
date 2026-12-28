// @vitest-environment happy-dom
// Welle 74: gemeinsame Bausteine - rollende Ergebniszahlen und Zieh-Griffe (docs/design/DESIGN.md)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Ergebnis, PlusMinus, spalten, zahlenVergessen } from '../src/renderer/src/components/ui/Zahl'
import { Griff, griffMass } from '../src/renderer/src/components/ui/Griff'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root
let sichtbar: ((els: Element[]) => void) | null = null
const beobachtet = new Set<Element>()

beforeEach(() => {
  vi.useFakeTimers()
  zahlenVergessen()
  beobachtet.clear()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (e: { isIntersecting: boolean; target: Element }[]) => void) { sichtbar = (els) => cb(els.map((target) => ({ isIntersecting: true, target }))) }
    observe(e: Element): void { beobachtet.add(e) }
    unobserve(e: Element): void { beobachtet.delete(e) }
    disconnect(): void { beobachtet.clear() }
  })
  document.documentElement.dataset.anim = 'on'
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals() })
const zeig = (n: React.ReactNode): void => act(() => root.render(n))

describe('Ergebniszahlen', () => {
  it('Weg der Ziffern: neu von leer, Aenderung vom alten Wert, Ziel stimmt immer', () => {
    for (const [ziel, alt, runter] of [[22, undefined, false], [1, undefined, true], [55, 39, false], [39, 55, true], [100, 99, false], [7, 7000, true], [49, undefined, false]] as const) {
      const cols = spalten(ziel, alt, runter)
      expect(cols.map((c) => c.ziffern[c.bis]).join('')).toBe(String(ziel))
      if (alt === undefined) expect(cols.every((c) => c.ziffern[c.von] === '')).toBe(true)
    }
    expect(spalten(55, 39, false).map((c) => c.ziffern[c.von]).join('')).toBe('39')
  })

  it('vor dem Sichtbarwerden steht nichts da, danach rollt es hinein und ist am Ende normaler Text', () => {
    zeig(<Ergebnis text="+22 −8" />)
    const z = [...host.querySelectorAll('.zahl')]
    expect(z.map((e) => e.className)).toEqual(['zahl plus rollt leer', 'zahl minus rollt leer'])
    expect(host.textContent).toBe('+22 −8') // echter Text ist immer da (Vorleser, Tests)
    act(() => { sichtbar?.(z); vi.advanceTimersByTime(80) })
    expect(host.querySelector('.leer')).toBeNull()
    expect(host.querySelectorAll('.zahl-rolle').length).toBe(2)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(host.querySelector('.zahl-rolle')).toBeNull()
    expect(host.innerHTML).toContain('<span class="zahl plus">+22</span>')
  })

  it('gleicher Wert an derselben Stelle steht still, neuer Wert rollt', () => {
    const durch = (): void => act(() => { sichtbar?.([...beobachtet]); vi.advanceTimersByTime(2500) })
    zeig(<PlusMinus plus={39} minus={13} merken="kopf" />)
    durch()
    zeig(null)
    zeig(<PlusMinus plus={39} minus={13} merken="kopf" />)
    expect(host.querySelector('.rollt')).toBeNull()
    zeig(<PlusMinus plus={55} minus={13} merken="kopf" />)
    expect(host.querySelector('.zahl.plus')?.className).toBe('zahl plus rollt')
    expect(host.querySelector('.zahl.minus')?.className).toBe('zahl minus')
    durch()
    expect(host.textContent).toBe('+55 −13')
  })

  it('erkennt genau die Ergebniszahlen; Zeiten, Zeilen, Treffer und Aufloesung bleiben Text', () => {
    for (const t of ['49 grün', '1 rot, wie erwartet', '49 Tests grün', '3 Dateien geändert', '1 Datei geändert', '+148', '−3', '+14 −8']) { zeig(<Ergebnis key={t} text={t} />); expect(host.querySelector('.zahl'), t).not.toBeNull(); expect(host.textContent).toBe(t) }
    for (const t of ['6 Sek.', '148 Zeilen', '4 Treffer', '1280 × 720', 'Fehler 6', '']) { zeig(<Ergebnis key={t} text={t} />); expect(host.querySelector('.zahl'), t).toBeNull(); expect(host.textContent).toBe(t) }
  })

  it('Animationen aus: sofort fertig', () => {
    document.documentElement.dataset.anim = 'off'
    zeig(<Ergebnis text="49 grün" />)
    expect(host.querySelector('.rollt')).toBeNull()
    expect(host.textContent).toBe('49 grün')
  })
})

describe('Griff', () => {
  it('begrenzt, klappt am Rand ein, Doppelklick und Pfeiltasten', () => {
    expect(griffMass(9999, 200, 460)).toBe(460)
    expect(griffMass(10, 200, 460)).toBe(200)
    let w = 252
    const rufe: string[] = []
    zeig(<Griff name="Chats" kante="rechts" ist={() => w} min={200} max={() => 460} zuUnter={130} setze={(n) => { w = n }} norm={() => rufe.push('norm')} schliess={() => rufe.push('zu')} />)
    const g = host.querySelector<HTMLElement>('.griff')!
    const zeiger = (t: string, x: number): void => act(() => { g.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, button: 0, pointerId: 1 })) })
    zeiger('pointerdown', 250); zeiger('pointermove', 350); expect(w).toBe(352); zeiger('pointerup', 350); expect(rufe).toEqual([])
    zeiger('pointerdown', 350); zeiger('pointermove', 60); expect(w).toBe(200); zeiger('pointerup', 60); expect(rufe).toEqual(['zu'])
    act(() => { g.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    expect(rufe).toEqual(['zu', 'norm'])
    act(() => { g.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(w).toBe(216)
  })
})
