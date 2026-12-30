// @vitest-environment happy-dom
// Welle 83: Wartezeile kurz (was, Prozent, Zeit), alles andere im Hilfetext - auch mit Tab erreichbar. „Noch einmal“ in der Signalfarbe nur, wenn das
// Modell wirklich etwas liest, das es in diesem Chat schon gelesen hatte. Erfundene Zahlen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { CachePrediction, ContextStats } from '../src/core/types'
import { describeRequest, predictCache, REASON_STAGE, type PromptSeg, type SentPrompt } from '../src/core/llm/kvcache'
import { nochEinmal, warumGelesen } from '../src/renderer/src/lib/cache'
import { waitKurz, type WaitMark } from '../src/renderer/src/lib/waitphases'
import { WaitingLine } from '../src/renderer/src/components/ChatView'
import TooltipHost, { TIP_DELAY_MS } from '../src/renderer/src/components/ui/Tooltip'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const seg = (hash: string, tokens: number, index: number): PromptSeg => ({ kind: 'msg', index, hash, tokens })
const verlauf = (n: number): PromptSeg[] => Array.from({ length: n }, (_, i) => seg(`n${i}`, 1000, i))
const sent = (tag: string, segs: PromptSeg[], x: Partial<SentPrompt> = {}): SentPrompt => ({ tag, segs, at: 1, ...x })
const base = { contextWindow: 100_000, usedTokens: 40_000, usedPct: 40, lastPromptTokens: 40_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000, compressThresholdPct: 75 } as ContextStats

describe('Prognose: was davon war schon gelesen?', () => {
  const cur = [...verlauf(40), seg('neu', 500, 40)]
  it('nur angehängt: nichts noch einmal', () => {
    const p = predictCache({ tag: 'main:a', cur, prevOwn: sent('main:a', verlauf(40)), prevSlot: sent('main:a', verlauf(40)) })
    expect(p.bekannt).toEqual({ ganz: 40_000, doppelt: 0 })
  })
  it('ein anderer Chat dazwischen: der ganze Verlauf noch einmal, so viele Token wie in der Analyse', () => {
    const o = { tag: 'main:a', cur, prevOwn: sent('main:a', verlauf(40)), prevSlot: sent('main:b', [seg('fremd', 9000, 0)]) }
    const p = predictCache(o)
    expect(p.bekannt).toEqual({ ganz: 40_000, doppelt: 40_000 })
    expect(p.bekannt!.doppelt).toBe(describeRequest({ ...o, mainTag: 'main:a', timings: null }).rereadTokens)
  })
  it('Modell entladen, aber ein ganz neuer Chat: zum ersten Mal gelesen ist nicht „noch einmal“', () => {
    const p = predictCache({ tag: 'main:neu', cur: verlauf(3), modelCold: 'Modell war entladen' })
    expect(p.bekannt).toBeUndefined()
    expect(nochEinmal(p)).toBe(0)
  })
  it('neue Etappe mit leerem Gespräch: gewollt und neu, keine Signalfarbe; der Grund bleibt im Hilfetext', () => {
    const anfang = [seg('system', 6000, 0)]
    const p = predictCache({ tag: 'main:a', cur: [...anfang, seg('auftrag', 3000, 1)], prevOwn: sent('main:a', [...anfang, ...verlauf(30).map((s) => ({ ...s, hash: `x${s.hash}` }))]), prevSlot: sent('main:a', anfang), hint: 'stage' })
    expect(p.reason).toBe(REASON_STAGE)
    expect(nochEinmal(p)).toBe(0)
    expect(warumGelesen(p)).toContain('neue Etappe')
  })
  it('erster Aufruf nach dem Start von Forge: erst der Fortschritt des Servers entscheidet', () => {
    const p = predictCache({ tag: 'main:a', cur, historyCount: 40 })
    expect(p.bekannt).toEqual({ ganz: 40_000 })
    expect(nochEinmal(p)).toBe(0)
    expect(nochEinmal(p, { phase: 'prompt', total: 40_500, cache: 40_000 })).toBe(0)
    expect(nochEinmal(p, { phase: 'prompt', total: 40_500, cache: 0 })).toBe(40_000)
    expect(warumGelesen(p, { phase: 'prompt', total: 40_500, cache: 0 })).toContain('neu gestartet')
  })
  it('der Server hat trotz guter Prognose alles verworfen: „noch einmal“ mit passendem Grund', () => {
    const p: CachePrediction = { reuseTokensEst: 40_000, newTokensEst: 500, bekannt: { ganz: 40_000, doppelt: 0 } }
    expect(nochEinmal(p, { phase: 'prompt', total: 40_500, cache: 0 })).toBe(40_000)
    expect(warumGelesen(p, { phase: 'prompt', total: 40_500, cache: 0 })).toContain('Gedächtnis verworfen')
  })
  it('eine Schätzung, die ein paar Prozent daneben liegt, macht daraus kein „noch einmal“', () => {
    const p: CachePrediction = { reuseTokensEst: 40_000, newTokensEst: 500, bekannt: { ganz: 40_000, doppelt: 0 } }
    expect(nochEinmal(p, { phase: 'prompt', total: 37_000, cache: 36_540 })).toBe(0)
  })
})

describe('Kurzer Text', () => {
  it('keine Klammern mit Zahlen oder Gründen; nur ein Fehler steht gleich da', () => {
    expect(waitKurz({ phase: 'prompt', processed: 12_300, total: 49_200, cache: 7800 })).toBe('Liest den Verlauf ein, 25 %')
    expect(waitKurz({ phase: 'prompt', processed: 12_300, total: 49_200 }, true)).toBe('Liest den Verlauf noch einmal ein, 25 %')
    expect(waitKurz({ phase: 'prompt', processed: 49_200, total: 49_200 }, true)).toBe('Alles eingelesen, denkt nach …')
    expect(waitKurz({ phase: 'model_loading', detail: 'war entladen' })).toBe('Modell wird geladen')
    expect(waitKurz({ phase: 'prep', detail: 'Wissenssuche' })).toBe('Vorbereitung')
    expect(waitKurz({ phase: 'prep', detail: 'Server-Start' })).toBe('Modell-Server startet')
    expect(waitKurz({ phase: 'slot_check' })).toBe('Prüft, ob der Server frei ist')
    expect(waitKurz({ phase: 'retry', attempt: 1, maxAttempts: 2, detail: 'HTTP 500: {"error":{"message":"out of memory"}}' })).toBe('Der Speicher der Grafikkarte reicht nicht – neuer Versuch 1/2 …')
    expect(waitKurz(null)).toBeNull()
  })
})

describe('Zeile und Hilfetext', () => {
  let root: Root
  let wurzel: HTMLElement
  const zeile = (): HTMLElement => document.querySelector<HTMLElement>('.msg.working')!
  const tipp = (): string => document.querySelector('.tooltip')?.textContent ?? ''
  const t0 = 1_800_000_000_000
  const marks: WaitMark[] = [{ phase: 'gpu_wait', label: 'Wartete auf einen anderen Chat', start: t0 - 15_000, end: t0 - 12_000 }, { phase: 'prep', label: 'Vorbereitung', start: t0 - 12_000, end: t0 - 10_000 }, { phase: 'prompt', label: 'Verlauf eingelesen', start: t0 - 10_000 }]
  const pending: CachePrediction = { reuseTokensEst: 7800, newTokensEst: 41_400, reason: 'Anderer Chat dazwischen – der einzige Cache-Platz wurde überschrieben', bekannt: { ganz: 45_000, doppelt: 37_200 } }
  const zeige = (processed: number): Promise<void> => act(async () => { root.render(<><WaitingLine since={t0 - 15_000} tokens={49_200} marks={marks} stats={{ ...base, pendingCache: pending }} progress={{ phase: 'prompt', processed, total: 49_200, cache: 7800, at: t0 - 10_000 }} /><TooltipHost /></>) })
  beforeEach(() => { vi.useFakeTimers({ now: t0 }); document.body.innerHTML = '<div id="root"></div>'; wurzel = document.getElementById('root')!; root = createRoot(wurzel) })
  afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers() })

  it('zeigt „noch einmal“, Prozent und Zeit in der Signalfarbe; alles Übrige steht im Hilfetext', async () => {
    await zeige(12_300)
    expect(zeile().textContent!.trim()).toBe('Liest den Verlauf noch einmal ein, 25 % 0:15')
    expect(zeile().classList.contains('cache-miss')).toBe(true)
    expect(zeile().title.split('\n\n')).toEqual([
      '12,3 Tsd. von 49,2 Tsd. Token gelesen\nNeu zu lesen: 41,4 Tsd., aus dem Cache: 7,8 Tsd.\nDavon schon einmal gelesen: etwa 37,2 Tsd.',
      expect.stringContaining('Dazwischen war ein anderer Chat dran.'),
      'Davor: Wartete auf einen anderen Chat 3 s · Vorbereitung 2 s'
    ])
  })
  it('zeigt dieselbe Sekunde wie „Arbeitet seit …“ darunter, nicht eine mehr', async () => {
    await act(async () => { root.render(<WaitingLine since={t0 - 15_500} tokens={0} progress={{ phase: 'prompt', processed: 1, total: 4, at: t0 }} />) })
    expect(document.querySelector('.wait-uhr')!.textContent).toBe('0:15')
  })
  it('mit Tab erreichbar: der Hilfetext geht auf und läuft mit den Zahlen mit', async () => {
    await zeige(12_300)
    const z = zeile()
    expect(z.tabIndex).toBe(0)
    expect(z.getAttribute('aria-label')).toBe('Liest den Verlauf noch einmal ein, 25 %')
    const echt = z.matches.bind(z)
    z.matches = (q: string) => (q === ':focus-visible' ? true : echt(q)) // happy-dom kennt es nicht
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); z.focus(); vi.advanceTimersByTime(TIP_DELAY_MS + 10) })
    expect(tipp()).toContain('12,3 Tsd. von 49,2 Tsd. Token gelesen')
    await zeige(24_600)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(tipp()).toContain('24,6 Tsd. von 49,2 Tsd. Token gelesen')
    expect(z.title).toBe(tipp()) // für Vorleser bleibt der Text am Element
  })
  it('unter der Maus läuft er auch mit, ohne dass das Kästchen des Systems dazukommt', async () => {
    await zeige(12_300)
    const wort = zeile().querySelector('.wait-text')!
    await act(async () => { wort.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 5, clientY: 5 })); vi.advanceTimersByTime(TIP_DELAY_MS + 10) })
    expect(tipp()).toContain('12,3 Tsd.')
    await zeige(24_600)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(tipp()).toContain('24,6 Tsd.')
    expect(zeile().hasAttribute('title')).toBe(false)
  })
})
