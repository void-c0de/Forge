// @vitest-environment happy-dom
// Welle 74, Teil „Liste“: Umordnen gleitet (lib/gleite-liste.ts) - was faehrt wie weit, und Klicks gehen dabei nicht verloren.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gleiteVon, plaetze } from '../src/renderer/src/lib/gleite-liste'

interface Fahrt { k: string; von: Keyframe; a: { playState: string; pause: () => void; play: () => void; finish: () => void } }
let fahrten: Fahrt[] = [], kasten: HTMLElement
let oben: Record<string, number> = {}
const PLATZ = 100 // so hoch ist der sichtbare Ausschnitt
beforeEach(() => {
  fahrten = []
  document.body.innerHTML = '<div id="l"><section data-k="A" data-block><i data-k="a1"></i><i data-k="a2"></i></section><section data-k="B" data-block><i data-k="b1"></i></section><section data-k="Z" data-block><div class="klapp"><i data-k="z1"></i></div></section></div>'
  kasten = document.querySelector('#l')!
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(10)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = this === kasten ? 0 : oben[(this as HTMLElement).dataset.k!] ?? 0
    return { top, bottom: top + (this === kasten ? PLATZ : 10) } as DOMRect
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, f: Keyframe[]) {
    const a = { playState: 'running', pause: () => { a.playState = 'paused' }, play: () => { a.playState = 'running' }, finish: () => { a.playState = 'finished' } }
    fahrten.push({ k: this.dataset.k!, von: f[0]!, a })
    return a as unknown as Animation
  } as typeof HTMLElement.prototype.animate
})
afterEach(() => { vi.restoreAllMocks() })
const weg = (): Record<string, string> => Object.fromEntries(fahrten.map((f) => [f.k, String(f.von.opacity === 0 ? 'neu' : f.von.transform)]))

describe('Liste gleitet an ihren neuen Platz', () => {
  it('ein Projekt fährt als Ganzes, seine Chats nur um das, was sich darin verschiebt; Neues blendet ein', () => {
    oben = { A: 0, a1: 10, a2: 20, B: 40, b1: 50, Z: 60, z1: 70 }
    const vor = plaetze(kasten)
    expect(vor.has('z1')).toBe(false) // zugeklappt
    kasten.querySelector('[data-k="B"]')!.insertAdjacentHTML('beforeend', '<i data-k="b2"></i>')
    oben = { B: 0, b2: 10, b1: 20, A: 40, a2: 50, a1: 60, Z: 80, z1: 90 }
    gleiteVon(kasten, vor)
    expect(weg()).toEqual({ A: 'translateY(-40px)', a1: 'translateY(-10px)', a2: 'translateY(10px)', B: 'translateY(40px)', b1: 'translateY(-10px)', b2: 'neu', Z: 'translateY(-20px)' })
  })
  it('was vorher und nachher nicht zu sehen ist, bewegt sich nicht; gleicher Platz auch nicht', () => {
    oben = { A: 0, a1: 10, a2: 900, B: 40, b1: 50, Z: 60 }
    const vor = plaetze(kasten)
    oben = { ...oben, a2: 700 }
    gleiteVon(kasten, vor)
    expect(weg()).toEqual({})
  })
  it('erneut umgeordnet: die alte Fahrt endet, bevor neu gemessen wird; beim Drücken halten die Zeilen an', async () => {
    oben = { A: 0, a1: 10, a2: 20, B: 40, b1: 50, Z: 60 }
    let vor = plaetze(kasten)
    oben = { ...oben, a1: 20, a2: 10 }
    gleiteVon(kasten, vor)
    const alt = fahrten.map((f) => f.a)
    vor = plaetze(kasten)
    oben = { ...oben, a1: 10, a2: 20 }
    gleiteVon(kasten, vor)
    expect(alt.every((a) => a.playState === 'finished')).toBe(true)
    const neu = fahrten.slice(alt.length).map((f) => f.a)
    kasten.dispatchEvent(new Event('pointerdown'))
    expect(neu.map((a) => a.playState)).toEqual(['paused', 'paused'])
    window.dispatchEvent(new Event('pointerup'))
    await new Promise((r) => setTimeout(r, 5))
    expect(neu.map((a) => a.playState)).toEqual(['running', 'running'])
  })
})
