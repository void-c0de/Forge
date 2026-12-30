// Welle 13b (Oberflaeche): Wartezeile mit Einlese-Fortschritt / "Modell wird geladen", Karte "Weiter" nach Abbruch der Antwort,
// Banner "Neuen Chat beginnen", Ring gelb mit Hinweis ab der Warnung, Komprimieren waehrend eines Laufs gesperrt, llm:busy.
// Nur erfundene Testdaten; die Preload-API ist ein Mock (Ereignisse werden direkt eingespeist).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({ onEvent: null as ((e: unknown) => void) | null, onBusy: null as ((b: boolean) => void) | null, compressCalls: 0, started: [] as unknown[], compressImpl: null as (() => Promise<unknown>) | null }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.server.onLlmBusy = (cb) => { h.onBusy = cb; return () => undefined }
  api.context.compress = (async () => { if (h.compressImpl) return h.compressImpl(); h.compressCalls++; throw new Error('nicht erwartet') }) as typeof api.context.compress
  api.runs.start = async (o) => { h.started.push(o); return { runId: 'r-weiter' } }
  return { getApi: () => api, isMock: () => true }
})
import { WaitingLine, progressText } from '../src/renderer/src/components/ChatView'
import { ContinueCard } from '../src/renderer/src/components/eingabe/Karten'
import { Hinweis } from '../src/renderer/src/components/eingabe/Hinweise'
import { ContextDialog, loadClass, loadHint } from '../src/renderer/src/components/ContextMeter'
import { bootstrap, getState, setStateForTests, compress, continueRun, tokenLimits, statsOrDefault } from '../src/renderer/src/state/store'
import { DEFAULT_SETTINGS } from '../src/preload/api'
import { zahlLesen } from '../src/renderer/src/components/einstellungen/Zeilen'
import { ServerFenster } from '../src/renderer/src/components/ServerZeile'

const session = {
  id: 's-erfunden-13b', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-13b', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }],
  stats: { contextWindow: 77_824, usedTokens: 52_000, usedPct: 67, lastPromptTokens: 51_000, lastCompletionTokens: 50, tokensPerSecond: 20, lastResponseMs: 1000, compressThresholdPct: 74.3, compressAtTokens: 57_824, warnAtTokens: 50_824, newChatAtTokens: 59_824 }
}
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('Wartezeile', () => {
  it('Einlese-Fortschritt in Prozent, "Modell wird geladen", Neuversuch', () => {
    expect(progressText({ phase: 'prompt', processed: 21_000, total: 50_000, cache: 20_000, at: 1 })).toBe('Liest den Verlauf ein, 42 % (21 Tsd. von 50 Tsd. Token, 20 Tsd. aus dem Cache)')
    expect(progressText({ phase: 'model_loading', at: 1 })).toBe('Modell wird geladen') // Welle 30
    expect(progressText({ phase: 'retry', attempt: 1, maxAttempts: 2, at: 1 })).toContain('Neuer Versuch 1/2')
    expect(progressText(null)).toBeNull()
    const html = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={50_000} progress={{ phase: 'prompt', processed: 21_000, total: 50_000, at: 1 }} />)
    expect(visibleText(html)).toMatch(/^Liest den Verlauf ein, 42 % \d+:\d\d$/)
    expect(html).toContain('21 Tsd. von 50 Tsd. Token gelesen') // Hilfetext
    const loading = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={0} progress={{ phase: 'model_loading', at: 1 }} />)
    expect(visibleText(loading)).toContain('Modell wird geladen')
    // ohne Fortschritt: dieselbe kurze Zeile, die Groesse steht im Hilfetext
    const ohne = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={1200} />)
    expect(visibleText(ohne)).toBe('Liest den Verlauf ein 0:00')
    expect(ohne).toContain('Verlauf: 1,2 Tsd. Token')
  })
})

describe('Weiter und neuer Chat', () => {
  it('Karte "Weiter" zeigt die Meldung und den Knopf', () => {
    const html = renderToStaticMarkup(<ContinueCard sessionId="s" message="Die Antwort des Modells ist 120 s lang stehen geblieben." />)
    expect(visibleText(html)).toContain('stehen geblieben')
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Weitermachen/)
  })
  it('Hinweis auf einen neuen Chat erst ab der Schwelle (≈ 60k), nie während ein Auftrag läuft', () => {
    const mit = (usedTokens: number, activeRunId: string | null = null): string => {
      setStateForTests({ settings: DEFAULT_SETTINGS, toasts: [], runs: [], activeRunId, waitProgress: null, session: { ...session, stats: { ...session.stats, usedTokens } } as never })
      return visibleText(renderToStaticMarkup(<Hinweis />))
    }
    expect(mit(52_000)).toBe('')
    expect(mit(61_000)).toContain('Dieser Chat ist sehr lang (61 Tsd. Token)')
    expect(mit(61_000)).toContain('Neuer Chat')
    expect(mit(61_000, 'r-läuft')).toBe('')
  })
})

describe('Kontext-Ring und Dialog', () => {
  beforeEach(() => setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], contextOpen: true, toasts: [] }))
  it('gelb ab der Warnung mit Hinweis, rot ab der Kompressionsgrenze', () => {
    const lim = tokenLimits(statsOrDefault(session.stats as never))
    expect(lim).toMatchObject({ compressAt: 57_824, warnAt: 50_824, newChatAt: 59_824 })
    expect(loadClass(40_000, lim)).toBe('blue')
    expect(loadClass(52_000, lim)).toBe('yellow')
    expect(loadClass(58_000, lim)).toBe('red')
    expect(loadHint(52_000, lim)).toContain('Ab 57,8 Tsd. Token fasst Forge den Verlauf von selbst zusammen')
    expect(loadHint(40_000, lim)).toBeNull()
    // alte Sitzung ohne Token-Schwellen: aus dem Kontextfenster nachgerechnet (nicht aus dem alten 40-%-Standard)
    expect(tokenLimits({ ...session.stats, compressAtTokens: undefined, warnAtTokens: undefined, newChatAtTokens: undefined, compressThresholdPct: 40 } as never).compressAt).toBe(57_824)
  })
  it('Dialog: Hinweis sichtbar, Komprimieren-Knoepfe waehrend eines Laufs gesperrt', async () => {
    let html = renderToStaticMarkup(<ContextDialog />)
    expect(visibleText(html)).toContain('Ab 57,8 Tsd. fasst Forge den Verlauf von selbst zusammen')
    expect(html).toContain('ctx-load-hint yellow')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Verlauf zusammenfassen/)
    setStateForTests({ runs: [{ runId: 'r-x', sessionId: 's-andere', title: 'x', status: 'running', startedAt: 1, verifyGreen: false }] })
    html = renderToStaticMarkup(<ContextDialog />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Verlauf zusammenfassen/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Alte Ausgaben/)
    await compress('summarize')
    expect(h.compressCalls).toBe(0)
    expect(getState().toasts.at(-1)?.text).toContain('kein Auftrag mehr läuft')
  })
})

describe('Store: Ereignisse aus dem Main-Prozess', () => {
  it('wait_progress, Abbruch mit "Weiter", llm:busy', async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } }) // bootstrap setzt die Schriftgroesse
    await bootstrap()
    vi.unstubAllGlobals()
    expect(h.onEvent).toBeTypeOf('function')
    setStateForTests({ session: session as never, activeRunId: 'r-1', runs: [{ runId: 'r-1', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], continueOffer: {} })
    const ev = (e: RunEvent): void => h.onEvent!(e)
    ev({ type: 'wait_progress', runId: 'r-1', phase: 'model_loading' })
    expect(getState().waitProgress?.phase).toBe('model_loading')
    ev({ type: 'wait_progress', runId: 'r-1', phase: 'prompt', processed: 10, total: 100, cache: 0 })
    expect(getState().waitProgress).toMatchObject({ phase: 'prompt', processed: 10, total: 100 })
    ev({ type: 'token', runId: 'r-1', text: 'a', channel: 'content' })
    expect(getState().waitProgress).toBeNull()
    ev({ type: 'error', runId: 'r-1', message: 'Die Antwort des Modells ist stehen geblieben.', fatal: true, canContinue: true })
    expect(getState().activeRunId).toBeNull()
    expect(getState().continueOffer[session.id]?.message).toContain('stehen geblieben')
    // "Weiter" schickt "weiter" und schliesst die Karte
    await continueRun(session.id)
    expect(getState().continueOffer[session.id]).toBeUndefined()
    expect(h.started.at(-1)).toMatchObject({ sessionId: session.id, userInput: 'weiter' })
    // Effekte pausieren auch bei Nebenaufrufen
    h.onBusy!(true)
    expect(getState().llmBusy).toBe(true)
    h.onBusy!(false)
    expect(getState().llmBusy).toBe(false)
  })
})

describe('Pruefung 13b', () => {
  it('Komprimieren: Ergebnis ueberschreibt keine inzwischen gewechselte Unterhaltung (Zusammenfassen wartet evtl. auf den GPU-Slot)', async () => {
    let finish!: (v: unknown) => void
    h.compressImpl = () => new Promise((r) => (finish = r))
    setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], toasts: [] })
    const p = compress('summarize')
    const other = { ...session, id: 's-andere-13b', title: 'Andere erfundene Unterhaltung', messages: [] }
    setStateForTests({ session: other as never })
    finish({ removedTokens: 1000, stats: { ...session.stats, usedTokens: 9_000 } })
    await p
    h.compressImpl = null
    expect(getState().session?.id).toBe('s-andere-13b')
    expect(getState().session?.stats?.usedTokens).toBe(52_000)
  })

  it('Einstellungen: optionale Zahlenfelder begrenzen beim Tippen nicht nach unten ("5" auf dem Weg zu "50")', () => {
    const schwelle = { min: 10, max: 95, leer: 'von selbst' }
    expect(zahlLesen(schwelle, '50')).toEqual({ wert: 50 })
    expect(zahlLesen(schwelle, '')).toEqual({}) // leer = von selbst
    expect(zahlLesen(schwelle, '500').fehler).toBe('Zwischen 10 und 95.')
    expect(zahlLesen(schwelle, '5').fehler).toBe('Zwischen 10 und 95.')
    const zufall = { min: 0, max: 2, schritt: 0.1, leer: 'vom Server' }
    expect(zahlLesen(zufall, '0')).toEqual({ wert: 0 }) // Temperatur 0 ist ein gueltiger Wert (Lernaufrufe)
    expect(zahlLesen(zufall, '0,7')).toEqual({ wert: 0.7 })
    expect(zahlLesen(zufall, '-1').fehler).toBeTruthy()
    expect(zahlLesen({ min: 1, max: 9 }, '2,5').fehler).toBe('Bitte eine ganze Zahl.')
  })

  it('Server-Zeile: anderer Modellserver auf anderem Port -> Hinweis statt Startknopf', () => {
    const st = { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null }
    setStateForTests({ serverBusy: false, serverStatus: { ...st, otherModelProcesses: ['llama-server'] } as never })
    const html = renderToStaticMarkup(<ServerFenster onClose={() => undefined} />)
    expect(html).toContain('Ein anderer Modell-Server läuft (llama-server)')
    expect(html).not.toContain('>Starten<')
    setStateForTests({ serverStatus: st as never })
    expect(renderToStaticMarkup(<ServerFenster onClose={() => undefined} />)).toContain('>Starten<')
  })
})
