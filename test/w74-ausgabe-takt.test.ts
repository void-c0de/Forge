// @vitest-environment happy-dom
// Welle 74 „Ausgabe": Takt, gleichmaessiges Herausgeben, Buendeln im Hauptprozess, Puffer je Auftrag. Nur erfundene Texte.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Ausgeber } from '../src/renderer/src/lib/ausgeber'
import { StromBuendel } from '../src/core/strom-buendel'
import type { RunEvent } from '../src/core/types'

/** Bildschirm mit fester Bildrate: requestAnimationFrame trifft das naechste Bild. */
function bildschirm(hz: number): { angefordert: () => number } {
  let n = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
  const p = 1000 / hz
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => {
    n++
    const naechstes = (Math.floor(performance.now() / p + 1e-6) + 1) * p
    return setTimeout(() => f(naechstes), naechstes - performance.now()) as unknown as number
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  return { angefordert: () => n }
}
const takt = async (): Promise<typeof import('../src/renderer/src/lib/takt')> => { vi.resetModules(); return import('../src/renderer/src/lib/takt') }

describe('Takt', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  for (const hz of [60, 144, 240]) {
    it(`Bildschirm mit ${hz} Hz: rund 60 Schläge je Sekunde, nie mehr, kein Bild zu viel angefordert`, async () => {
      const s = bildschirm(hz)
      const t = await takt()
      let n = 0
      const aus = t.taktAn(() => { n++ })
      await vi.advanceTimersByTimeAsync(500)
      n = 0
      const vorher = s.angefordert()
      await vi.advanceTimersByTimeAsync(2000)
      expect(n).toBeGreaterThanOrEqual(112)
      expect(n).toBeLessThanOrEqual(121)
      expect(s.angefordert() - vorher).toBeLessThanOrEqual(n * 1.35 + 2) // statt 480 bei 240 Hz
      aus()
    })
  }
  it('ohne Abonnenten steht alles still; der langsame Takt weckt höchstens zweimal je Sekunde', async () => {
    bildschirm(60)
    const t = await takt()
    const aus = t.taktAn(() => undefined)
    await vi.advanceTimersByTimeAsync(100)
    aus()
    expect(t.taktLaeuft()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    let n = 0
    const l = t.langsamAn(() => { n++ }, 10)
    await vi.advanceTimersByTimeAsync(3000)
    expect(n).toBeLessThanOrEqual(6)
    expect(n).toBeGreaterThanOrEqual(5)
    l()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('verdecktes Fenster: kein Schlag, kein Timer; danach geht es weiter', async () => {
    bildschirm(60)
    const t = await takt()
    let n = 0
    const aus = t.taktAn(() => { n++ })
    const l = t.langsamAn(() => undefined, 1000)
    const versteckt = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    n = 0
    await vi.advanceTimersByTimeAsync(3000)
    expect(n).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    versteckt.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(200)
    expect(n).toBeGreaterThan(5)
    aus()
    l()
    versteckt.mockRestore()
  })
})

/** Strom simulieren: Ankunft in Stuecken, Ausgabe in Bildern zu 16,7 ms. */
function lauf(ankunft: (ms: number) => number, ms: number): { je: number[]; warten: number[] } {
  const a = new Ausgeber()
  let warten = 0
  const je: number[] = []
  const w: number[] = []
  for (let t = 0; t < ms; t += 1000 / 60) {
    let n = 0
    for (let k = Math.floor(t); k < Math.floor(t + 1000 / 60); k++) n += ankunft(k)
    if (n) { a.kam(n); warten += n }
    const raus = a.schritt(warten, 1000 / 60)
    warten -= raus
    je.push(raus)
    w.push(warten)
  }
  return { je, warten: w }
}

describe('Ausgeber', () => {
  for (const [tps, takt] of [[40, 25], [100, 24], [250, 24]] as const) {
    it(`${tps} Tokens/s: fliesst gleichmäßig, bleibt nie weit zurück`, () => {
      const zeichen = (tps * 3.5 * takt) / 1000
      let rest = 0
      const { je, warten } = lauf((k) => { if (k % takt) return 0; rest += zeichen; const n = Math.floor(rest); rest -= n; return n }, 4000)
      const ruhig = je.slice(60)
      const mittel = ruhig.reduce((x, y) => x + y, 0) / ruhig.length
      expect(mittel * 60).toBeGreaterThan(tps * 3.5 * 0.95)
      expect(Math.max(...ruhig)).toBeLessThanOrEqual(Math.ceil(mittel * 1.6) + 1) // kein Schwall
      expect(Math.min(...ruhig)).toBeGreaterThanOrEqual(Math.floor(mittel * 0.4)) // keine Luecke
      expect(Math.max(...warten.slice(60)) / (tps * 3.5)).toBeLessThan(0.15) // hoechstens 150 ms hinterher
    })
  }
  it('Rückstand: nach 250 ms ist das meiste weg, ohne Sprung', () => {
    const { je, warten } = lauf((k) => (k === 0 ? 600 : 0), 1000)
    expect(warten[14]!).toBeLessThan(600 * 0.3)
    expect(warten[45]!).toBeLessThan(12)
    expect(Math.max(...je)).toBeLessThan(110)
    expect(je[0]!).toBeGreaterThan(0) // das erste Zeichen sofort
  })
  it('zum Schluss bleibt nichts liegen', () => {
    const { warten } = lauf((k) => (k < 500 && k % 20 === 0 ? 7 : 0), 2000)
    expect(warten.at(-1)).toBe(0)
  })
})

describe('StromBuendel (Hauptprozess)', () => {
  const tok = (text: string, channel: 'content' | 'reasoning' = 'content', runId = 'r'): RunEvent => ({ type: 'token', runId, text, channel })
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }) })
  afterEach(() => { vi.useRealTimers() })
  it('erstes Stück sofort, danach gebündelt, Text vollständig und in Reihenfolge', () => {
    const raus: RunEvent[] = []
    const b = new StromBuendel((e) => raus.push(e))
    b.nimm(tok('a'))
    expect(raus).toHaveLength(1)
    for (let i = 0; i < 250; i++) { b.nimm(tok(`${i},`, i < 100 ? 'reasoning' : 'content')); vi.advanceTimersByTime(4) }
    vi.advanceTimersByTime(50)
    expect(raus.length).toBeLessThan(50) // 1 s mit 250 Tokens
    const t = (c: string): string => raus.map((e) => (e.type === 'token' && e.channel === c ? e.text : '')).join('')
    expect(t('reasoning')).toBe(Array.from({ length: 100 }, (_, i) => `${i},`).join(''))
    expect(t('content')).toBe('a' + Array.from({ length: 150 }, (_, i) => `${i + 100},`).join(''))
  })
  it('jedes andere Ereignis schickt erst, was wartet - auch Ende und Abbruch; andere Aufträge bleiben unberührt', () => {
    const raus: RunEvent[] = []
    const b = new StromBuendel((e) => raus.push(e))
    b.nimm(tok('1')); b.nimm(tok('2')); b.nimm(tok('x', 'content', 'r2')); b.nimm(tok('y', 'content', 'r2'))
    b.nimm({ type: 'tool_pending', runId: 'r', index: 0, name: 'write_file' }); b.nimm({ type: 'tool_pending', runId: 'r', index: 0, name: 'write_file', path: 'a.ts' })
    b.nimm({ type: 'done', runId: 'r', status: 'aborted', finalMessage: '', verifyGreen: false })
    expect(raus.filter((e) => e.runId === 'r').map((e) => (e.type === 'token' ? e.text : e.type === 'tool_pending' ? e.path : e.type))).toEqual(['1', '2', 'a.ts', 'done'])
    vi.advanceTimersByTime(100)
    expect(raus.filter((e) => e.runId === 'r2').map((e) => (e.type === 'token' ? e.text : ''))).toEqual(['x', 'y'])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Lebenszeichen und Schreibstrich', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  it('Puls: höchstens zwei Wechsel je Sekunde, danach sind Attribute und Timer weg', async () => {
    bildschirm(240)
    await takt()
    const { pulsAn } = await import('../src/renderer/src/lib/ruhe')
    const el = document.createElement('div')
    const aus = pulsAn(el)
    const gesehen = new Set<string>()
    let wechsel = 0
    let alt = el.dataset.viertel
    for (let i = 0; i < 300; i++) { await vi.advanceTimersByTimeAsync(10); gesehen.add(el.dataset.viertel!); if (el.dataset.viertel !== alt) { wechsel++; alt = el.dataset.viertel } }
    expect(wechsel).toBeLessThanOrEqual(6)
    expect(gesehen.size).toBe(4)
    aus()
    expect(el.dataset.tick).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('Strich im Eingabefeld blinkt nur, solange jemand tippt; danach läuft kein Timer mehr', async () => {
    bildschirm(60)
    const { strichRuhe, STRICH_RUHT_MS } = await import('../src/renderer/src/lib/ruhe')
    const el = document.createElement('div')
    const aus = strichRuhe(el)
    await vi.advanceTimersByTimeAsync(STRICH_RUHT_MS - 500)
    window.dispatchEvent(new Event('keydown'))
    await vi.advanceTimersByTimeAsync(STRICH_RUHT_MS - 500)
    expect('ruhig' in el.dataset).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect('ruhig' in el.dataset).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    window.dispatchEvent(new Event('pointerdown'))
    expect('ruhig' in el.dataset).toBe(false)
    aus()
    expect(vi.getTimerCount()).toBe(0)
  })
})
