// Welle 13a: "vorgewärmt" als kleiner Punkt am Ring (Text nur im Panel/Dialog) und Knopf "Verlauf vorab einlesen" im Kontext-Dialog.
// Nur erfundene Testdaten; die Preload-API ist ein Mock (zeichnet run:prewarm-Aufrufe auf).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PrewarmResult } from '../src/core/types'

const h = vi.hoisted(() => ({ calls: [] as unknown[], result: { ok: true, promptTokens: 12_345 } as PrewarmResult, fail: null as Error | null, gate: null as Promise<void> | null }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.prewarm = async (o) => {
    h.calls.push(o)
    if (h.gate) await h.gate
    if (h.fail) throw h.fail
    return h.result
  }
  return { getApi: () => api, isMock: () => true }
})
import { ContextDialog } from '../src/renderer/src/components/ContextMeter'
import { entwurfLeeren, setzeEntwurfOrdner } from '../src/renderer/src/state/ordner'
import { getState, setStateForTests, prewarmKey, prewarmNow, prewarmSkipText, applyRunList, anyRunActive, PREWARM_DEBOUNCE_MS } from '../src/renderer/src/state/store'
import type { RunSummary } from '../src/core/types'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const session = {
  id: 's-erfunden-13a', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Frage', createdAt: 1 }],
  stats: { contextWindow: 100_000, usedTokens: 12_000, usedPct: 12, lastPromptTokens: 12_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000, compressThresholdPct: 80 }
}

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, '').trim()
/** Der Knopf "Verlauf vorab einlesen" als Markup-Ausschnitt (bis zum schliessenden Tag). */
const warmButton = (html: string): string => html.match(/<button[^>]*ctx-warm-btn[^>]*>[^<]*<\/button>/)?.[0] ?? ''

function base(over: Record<string, unknown> = {}): void {
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], liveTps: 0, prewarmed: null, contextOpen: false, toasts: [], mode: 'auto', model: 'm', ...over })
}
/** Erfundener Lauf in einer ANDEREN Unterhaltung (z. B. vom Handy gestartet). */
const fremderLauf = (status: RunSummary['status']): RunSummary => ({ runId: 'r-erfunden-x', sessionId: 's-erfunden-andere', title: 'Erfunden', status, startedAt: 1, verifyGreen: false })
function warmNowState(over: Record<string, unknown> = {}): void {
  base(over)
  setStateForTests({ prewarmed: { key: prewarmKey()!, at: 1, promptTokens: 12_345 } })
}

beforeEach(() => {
  h.calls.length = 0
  h.result = { ok: true, promptTokens: 12_345 }
  h.fail = null
  h.gate = null
  base()
})
afterEach(() => { vi.useRealTimers() })

/** Zeile „Vorab eingelesen“ im Fenster „Kontext“. */
const warmText = (): string => { setStateForTests({ contextOpen: true }); return /Vorab eingelesen\s*(ja[^V]*|nein|Auftrag läuft|ausgeschaltet)/.exec(visibleText(renderToStaticMarkup(<ContextDialog />)).replace(/\s+/g, ' '))?.[1]?.trim() ?? '' }

describe('Vorgewärmt steht im Fenster „Kontext“', () => {
  it('gilt nur für genau diesen Stand und nie, während etwas läuft', () => {
    warmNowState()
    expect(warmText()).toMatch(/^ja/)
    setStateForTests({ prewarmed: { key: 'anderer-stand', at: 1 } })
    expect(warmText()).toBe('nein')
    warmNowState({ activeRunId: 'laeuft' })
    expect(warmText()).toBe('Auftrag läuft')
  })
})

describe('Kontext-Dialog: Knopf „Verlauf vorab einlesen“', () => {
  it('steht neben "Kompression jetzt auslösen", zeigt "vorgewärmt" im Dialog und ist ohne Lauf frei', () => {
    warmNowState({ contextOpen: true })
    const html = renderToStaticMarkup(<ContextDialog />)
    const btn = warmButton(html)
    expect(btn).toContain('Verlauf vorab einlesen')
    expect(btn).not.toContain('disabled')
    expect(html.indexOf('>Verlauf zusammenfassen')).toBeLessThan(html.indexOf('>Verlauf vorab einlesen'))
    expect(visibleText(html)).toContain('ja (12,3 Tsd. Token)')
    // Hilfetext zum Knopf
    expect(btn).toMatch(/title="[^"]*schon einlesen, damit deine nächste Nachricht sofort dran ist/)
  })

  it('gesperrt, solange ein Lauf aktiv ist', () => {
    base({ contextOpen: true, activeRunId: 'laeuft' })
    const html = renderToStaticMarkup(<ContextDialog />)
    const btn = warmButton(html)
    expect(btn).toContain('disabled')
    expect(btn).toMatch(/title="Gesperrt, solange ein Auftrag läuft/)
    expect(visibleText(html)).toContain('Auftrag läuft')
  })

  it('neuer Chat ohne Ordner: geht auch (Welle 74) – mit genau dem, womit er beim Senden angelegt wird', async () => {
    base({ contextOpen: true, session: null, draftCwd: null })
    expect(warmButton(renderToStaticMarkup(<ContextDialog />))).not.toContain('disabled')
    h.calls.length = 0
    await prewarmNow()
    expect(h.calls).toEqual([{ cwd: '', mode: 'auto', model: 'm' }])
    const lose = prewarmKey()
    setzeEntwurfOrdner([{ path: '/erfunden/a', access: 'aendern' }, { path: '/erfunden/b', access: 'lesen' }])
    expect(prewarmKey()).not.toBe(lose)
    await prewarmNow()
    expect(h.calls.at(-1)).toMatchObject({ cwd: '/erfunden/a', folders: [{ path: '/erfunden/b', access: 'lesen' }] })
    entwurfLeeren()
    expect(prewarmKey()).toBe(lose)
  })
})

describe('prewarmNow (run:prewarm mit Statusmeldung wie in der App)', () => {
  it('erfolgreich -> Aufruf mit Sitzung/Modus/Modell, Stand gilt als vorgewärmt, Erfolgsmeldung', async () => {
    const r = await prewarmNow()
    expect(r?.ok).toBe(true)
    expect(h.calls).toEqual([{ sessionId: session.id, mode: 'auto', model: 'm' }])
    expect(getState().prewarmed?.key).toBe(prewarmKey())
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'success', text: 'Verlauf vorab eingelesen (12,3 Tsd. Token)' })
  })

  it('auch wenn derselbe Stand schon vorgewärmt ist (Knopf erzwingt)', async () => {
    warmNowState()
    await prewarmNow()
    expect(h.calls.length).toBe(1)
  })

  it('waehrend eines Laufs kein Aufruf, Hinweis', async () => {
    base({ activeRunId: 'laeuft' })
    expect(await prewarmNow()).toBeNull()
    expect(h.calls.length).toBe(0)
    expect(getState().toasts.at(-1)?.text).toBe('Nicht vorab eingelesen: Ein Auftrag läuft')
  })

  it('ausgelassen (Server aus) -> Hinweis, nicht als vorgewärmt markiert', async () => {
    h.result = { ok: false, skipped: 'server' }
    await prewarmNow()
    expect(getState().prewarmed).toBeNull()
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'info', text: 'Nicht vorab eingelesen: Der Modell-Server ist aus' })
  })

  it('Fehler -> Fehlermeldung', async () => {
    h.fail = new Error('Verbindung verweigert (erfunden)')
    expect(await prewarmNow()).toBeNull()
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'error', text: 'Vorab einlesen fehlgeschlagen: Verbindung verweigert (erfunden)' })
  })

  it('Meldungstexte je Grund', () => {
    expect(prewarmSkipText({ ok: false, skipped: 'busy' })).toBe('Nicht vorab eingelesen: Das Modell rechnet gerade (Auftrag, Prüfer oder Hintergrund-Aufgabe)')
    expect(prewarmSkipText({ ok: false, skipped: 'server' })).toBe('Nicht vorab eingelesen: Der Modell-Server ist aus')
    expect(prewarmSkipText({ ok: false, skipped: 'off' })).toMatch(/in den Einstellungen aus/)
    expect(prewarmSkipText({ ok: false, skipped: 'aborted' })).toMatch(/abgebrochen/)
    expect(prewarmSkipText({ ok: false, error: 'kaputt' })).toBe('Nicht vorab eingelesen: kaputt')
  })
})

// ---------------------------------------------------------------------------
// Adversariale Pruefung 13a: ein Modell-Platz fuer ALLE Unterhaltungen
// ---------------------------------------------------------------------------
describe('Lauf in einer anderen Unterhaltung (ein Modell-Platz)', () => {
  it('Knopf gesperrt, Zeile "Auftrag läuft", kein Punkt am Ring - obwohl die offene Unterhaltung keinen Lauf hat', () => {
    warmNowState({ contextOpen: true })
    setStateForTests({ runs: [fremderLauf('running')] })
    expect(anyRunActive()).toBe(true)
    const html = renderToStaticMarkup(<ContextDialog />)
    expect(warmButton(html)).toContain('disabled')
    expect(visibleText(html)).toContain('Auftrag läuft')
  })

  it('prewarmNow ruft nichts auf, solange irgendwo ein Lauf wartet oder laeuft', async () => {
    base({ runs: [fremderLauf('queued')] })
    expect(await prewarmNow()).toBeNull()
    expect(h.calls.length).toBe(0)
    expect(getState().toasts.at(-1)?.text).toBe('Nicht vorab eingelesen: Ein Auftrag läuft')
  })

  it('startet irgendwo ein Lauf, ist der vorgewärmte Stand weg (Cache-Platz belegt); fertige Laeufe aendern nichts', () => {
    warmNowState()
    applyRunList([fremderLauf('success')])
    expect(getState().prewarmed).not.toBeNull()
    applyRunList([fremderLauf('running')])
    expect(getState().prewarmed).toBeNull()
    expect(getState().runs.length).toBe(1)
  })
})

describe('Vorwärmen in den Einstellungen aus', () => {
  it('Knopf gesperrt mit Hinweis, wo man es einschaltet; Zeile "ausgeschaltet"', () => {
    base({ contextOpen: true, settings: { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, prewarm: false } } })
    const html = renderToStaticMarkup(<ContextDialog />)
    const btn = warmButton(html)
    expect(btn).toContain('disabled')
    expect(btn).toMatch(/title="Ausgeschaltet – einschalten unter Einstellungen → Modell/)
    expect(visibleText(html)).toContain('ausgeschaltet')
  })
})

describe('Knopf und automatisches Vorwärmen', () => {
  it('Stand aendert sich waehrend des Knopf-Aufrufs -> automatisches Vorwaermen holt den neuen Stand nach', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let open!: () => void
    h.gate = new Promise<void>((r) => { open = r })
    const p = prewarmNow()
    // waehrend der Knopf laeuft: anderes Modell gewaehlt
    setStateForTests({ model: 'm2' })
    h.gate = null
    open()
    const r = await p
    expect(r?.ok).toBe(true)
    // alter Stand gilt nicht als vorgewaermt
    expect(getState().prewarmed).toBeNull()
    expect(h.calls.length).toBe(1)
    vi.advanceTimersByTime(PREWARM_DEBOUNCE_MS + 10)
    expect(h.calls.length).toBe(2)
    expect(h.calls[1]).toMatchObject({ sessionId: session.id, model: 'm2' })
  })

  it('Welle 72: Moduswechsel aendert den Prompt-Anfang nicht -> der Chat bleibt vorgewaermt, nichts wird nachgeholt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await prewarmNow()
    setStateForTests({ mode: 'plan' })
    expect(getState().prewarmed?.key).toBe(prewarmKey())
    expect(warmText()).toMatch(/^ja/)
    vi.advanceTimersByTime(PREWARM_DEBOUNCE_MS + 10)
    expect(h.calls.length).toBe(1)
  })

  it('Stand unveraendert -> kein zusaetzliches automatisches Vorwaermen', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await prewarmNow()
    vi.advanceTimersByTime(PREWARM_DEBOUNCE_MS + 10)
    expect(h.calls.length).toBe(1)
  })
})
