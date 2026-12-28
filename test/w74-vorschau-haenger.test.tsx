// @vitest-environment happy-dom
// Haengende und laermende Seiten in der Vorschau, ohne Electron: Waechter im Hauptprozess, Bremse in der Seite, Zeile im Reiter,
// erfundene Quellangaben. Der ganze Weg im echten Electron: w74-vorschau-haenger-e2e.test.ts.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FRIST_MS, Haenger, LAERM_MAX, NACH_MS } from '../src/main/preview-haenger'
import { SeitenFragen } from '../src/main/preview-fragen'
import { liesHoechstens, originalZeile } from '../src/main/preview-quelle'
import { richteEin } from '../src/preload/seite-welt'
import { Haengt } from '../src/renderer/src/components/vorschau/Meldung'
import { setzeVorschau, useVorschauStart, vorschauStand } from '../src/renderer/src/state/vorschau'
import type { VorschauEreignis } from '../src/core/vorschau-types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Wächter für hängende Seiten', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const aufbau = (o: { lebt?: boolean; ruht?: boolean } = {}) => { // eslint-disable-line @typescript-eslint/explicit-function-return-type
    const z = { lebt: o.lebt ?? true, ruht: o.ruht ?? false, taten: [] as string[], fragen: 0, warten: [] as (() => void)[] }
    const h = new Haenger({
      frage: () => { z.fragen++; return z.lebt ? Promise.resolve() : new Promise<void>((ok) => z.warten.push(ok)) },
      ruht: () => z.ruht, beende: async () => { z.taten.push('beende') }, lade: (u) => { z.taten.push(`lade ${u}`) }, melde: (s) => { z.taten.push(s) }
    })
    return { z, h }
  }
  const zeit = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  it('schweigt der Prozess beim Wechsel, wird er beendet und die neue Adresse geladen', async () => {
    const { z, h } = aufbau({ lebt: false })
    h.wechselt('http://localhost/zwei')
    await zeit(FRIST_MS - 50); expect(z.taten).toEqual([])
    await zeit(100); expect(z.taten).toEqual(['geholt', 'beende', 'lade http://localhost/zwei'])
  })
  it('langsamer Server, offene Frage oder abgestürzte Seite: nichts wird beendet, und irgendwann ist mit dem Nachsehen Schluss', async () => {
    const { z, h } = aufbau()
    h.wechselt('x'); await zeit(120_000)
    expect(z.taten).toEqual([]); expect(z.fragen).toBeLessThanOrEqual(10)
    const b = aufbau({ lebt: false, ruht: true })
    b.h.wechselt('x'); await zeit(120_000); b.h.siehNach(); await zeit(60_000); b.h.stumm()
    expect(b.z.taten).toEqual([])
    expect(await b.h.beendeWennStumm()).toBe(false)
  })
  it('hängt sie erst, während der Server noch überlegt, wird sie trotzdem geholt', async () => {
    const { z, h } = aufbau()
    h.wechselt('x'); await zeit(FRIST_MS / 2)
    z.lebt = false; await zeit(FRIST_MS * 3)
    expect(z.taten).toEqual(['geholt', 'beende', 'lade x'])
  })
  it('nach dem Laden wird einmal nachgesehen; meldet sie sich doch, geht der Hinweis weg; danach fragt niemand mehr', async () => {
    const { z, h } = aufbau({ lebt: false })
    h.da(); await zeit(NACH_MS * 2 + 10)
    expect(z.taten).toEqual(['ja']); expect(h.haengt).toBe(true)
    for (const f of z.warten) f()
    await zeit(0)
    expect(z.taten).toEqual(['ja', 'nein'])
    const n = z.fragen
    await zeit(600_000); expect(z.fragen).toBe(n)
  })
  it('hängt sie bekanntlich, wartet das Neuladen nicht noch einmal; die Antwort der alten Seite zählt für die neue nicht', async () => {
    const { z, h } = aufbau({ lebt: false })
    h.stumm(); h.wechselt('x'); await zeit(1)
    expect(z.taten).toEqual(['ja', 'geholt', 'beende', 'lade x'])
    z.ruht = true; h.wechselt('x'); z.ruht = false; h.da(); h.stumm()
    z.warten[0]!(); await zeit(0)
    expect(h.haengt).toBe(true)
  })
  it('niemand sieht die Seite: eine hängende wird beendet, eine gesunde nicht', async () => {
    const a = aufbau(); expect(await a.h.beendeWennStumm()).toBe(false); expect(a.z.taten).toEqual([])
    const b = aufbau({ lebt: false })
    const p = b.h.beendeWennStumm(); await zeit(FRIST_MS + 10)
    expect(await p).toBe(true); expect(b.z.taten).toEqual(['beendet', 'beende'])
  })
  it('Konsolenzeilen: viele auf einmal sind in Ordnung, Dauerfeuer beendet die Seite genau einmal, lange Texte zählen mehr', async () => {
    const a = aufbau()
    for (let s = 0; s < 5; s++) { for (let i = 0; i < 1500; i++) a.h.zeile(80); await zeit(1000) }
    expect(a.z.taten).toEqual([])
    for (let i = 0; i < LAERM_MAX * 3; i++) a.h.zeile(80)
    await zeit(0); expect(a.z.taten).toEqual(['laerm', 'beende'])
    const b = aufbau(); for (let i = 0; i < 20; i++) b.h.zeile(1_000_000)
    expect(b.z.taten[0]).toBe('laerm')
  })
})

describe('Fragen-Schleife beim Verlassen', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('wird abgewiesen, ohne wieder zu erscheinen; platzt der Wechsel, darf die Seite wieder fragen', () => {
    const e: VorschauEreignis[] = []
    const f = new SeitenFragen((x) => e.push(x))
    const a = vi.fn()
    f.kommt('confirm', 'Noch einmal?', '', a); expect(f.wartet).toBe(true)
    f.wechselt(true); expect(a).toHaveBeenCalledWith(false, ''); expect(f.wartet).toBe(false)
    e.length = 0
    for (let i = 0; i < 30; i++) f.kommt('confirm', 'Noch einmal?', '', a)
    // was gebremst noch wartet, kommt erst nach dem Wechsel an: gehoert zur alten Seite
    f.alleAb(true); vi.advanceTimersByTime(2000)
    expect(e).toEqual([]); expect(a).toHaveBeenCalledTimes(31)
    f.wechselt(true); f.wechselt(false)
    f.kommt('confirm', 'Weiter?', '', a); expect(e).toHaveLength(1)
  })
})

describe('Bremse in der Seite', () => {
  const alt = { ...console }
  let zeilen: string[] = []
  beforeEach(() => {
    zeilen = []
    for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) (console as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => { zeilen.push(`${k}:${a.join(' ')}`) }
    vi.useFakeTimers({ toFake: ['performance'] })
  })
  afterEach(() => { vi.useRealTimers(); for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) Object.defineProperty(console, k, { configurable: true, enumerable: true, writable: true, value: alt[k] }) })
  it('lässt 100 Zeilen je Sekunde durch, Fehler gehen im Lärm nicht unter, eigene Umhüllungen der Seite bleiben', () => {
    const drucken = vi.fn()
    richteEin((t, v) => `${t}|${v}`, drucken)
    vi.advanceTimersByTime(5000)
    const gemerkt = console.log
    for (let i = 0; i < 5000; i++) { console.log('laut', i); gemerkt('gemerkt'); console.info('i') }
    expect(zeilen).toHaveLength(100)
    for (let i = 0; i < 500; i++) console.error('Fehler', i)
    expect(zeilen.filter((z) => z.startsWith('error:'))).toHaveLength(100)
    vi.advanceTimersByTime(1000)
    console.warn('wieder'); console.error('auch')
    expect(zeilen.slice(-2)).toEqual(['warn:wieder', 'error:auch'])
    const eigene = vi.fn(); console.error = eigene
    for (let i = 0; i < 300; i++) console.error('x')
    expect(eigene).toHaveBeenCalledTimes(300)
    // Fragen und Drucken, auch aus einem leeren Rahmen, den die Seite selbst baut
    expect(window.prompt('Wie?', 'so')).toBe('Wie?|so')
    window.print(); expect(drucken).toHaveBeenCalledTimes(1)
  })
})

describe('Zeile „Die Seite hängt“', () => {
  it('erscheint, geht von selbst wieder weg, und „Neu laden“ holt die Seite', async () => {
    let melde: (e: VorschauEreignis) => void = () => undefined
    ;(window as unknown as { forge: unknown }).forge = { runs: { start: async () => ({}), list: async () => [] }, vorschau: { art: 'rahmen', stand: async () => null, onEreignis: (cb: typeof melde) => { melde = cb; return () => undefined } } }
    function Alles(): React.JSX.Element { useVorschauStart(); return <Haengt /> }
    const box = document.createElement('div'); document.body.append(box); const root = createRoot(box)
    await act(async () => root.render(<Alles />))
    expect(box.textContent).toBe('')
    await act(async () => melde({ was: 'haengt', stand: 'ja' }))
    expect(box.textContent).toContain('Die Seite hängt')
    await act(async () => melde({ was: 'haengt', stand: 'nein' })); expect(box.textContent).toBe('')
    await act(async () => melde({ was: 'haengt', stand: 'ja' }))
    const n = vorschauStand().neu
    await act(async () => box.querySelector('button')!.click())
    expect(vorschauStand().neu).toBe(n + 1); expect(box.textContent).toBe('')
    await act(async () => { setzeVorschau({ haengt: null }); root.unmount() })
  })
})

describe('Erfundene Quellangaben', () => {
  const karte = (zeile: string): string => Buffer.from(JSON.stringify({ version: 3, sources: ['App.jsx'], names: [], mappings: zeile })).toString('base64')
  const KOPF = '//# sourceMappingURL=data:application/json'
  it('viele halbe Angaben halten den Hauptprozess nicht auf, die letzte echte zählt', () => {
    const muster = [`${KOPF}\n`, `${KOPF} `, `${KOPF};charset=utf-8;base64\n`, `${KOPF};base64,!\n`, `${KOPF}${';'.repeat(90)}`]
    for (const m of muster) {
      const code = m.repeat(Math.ceil(5e6 / m.length))
      const t = performance.now()
      expect(originalZeile(code, 2, 1)).toBeNull()
      expect(performance.now() - t, m.slice(0, 60)).toBeLessThan(200)
    }
    const code = `a\nb\n${KOPF};charset=utf-8;base64,${karte(';AACA')}\n${KOPF};base64,${karte(';AAGA')}\n// ${KOPF.slice(4)} steht hier nur so`
    expect(originalZeile(code, 2, 1)).toBe(4)
    expect(originalZeile(`a\nb\n/*# sourceMappingURL=data:application/json;charset=utf-8;base64,${karte(';AACA')} */`, 2, 1)).toBe(2)
  })
  it('eine Antwort ohne Ende wird nur bis zur Grenze gelesen', async () => {
    let gegeben = 0; let ab = false
    const endlos = new ReadableStream<Uint8Array>({ pull(c) { gegeben += 65_536; c.enqueue(new Uint8Array(65_536).fill(97)) }, cancel() { ab = true } })
    expect(await liesHoechstens(new Response(endlos), 1_000_000)).toBeNull()
    expect(gegeben).toBeLessThan(2_000_000); expect(ab).toBe(true)
    expect(await liesHoechstens(new Response('kurz: ä'), 100)).toBe('kurz: ä')
  })
})
