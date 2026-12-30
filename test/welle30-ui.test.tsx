// Welle 30 (PC-Oberflaeche): ehrliche Wartezeile in Phasen - "Wartet auf: <Halter>" mit Frage "Prüfung pausieren und weiterarbeiten?"
// bzw. "Vorziehen", "Vorbereitung (…)", "Modell wird geladen", "Der Modell-Server arbeitet noch an einem anderen Auftrag", danach
// "Liest den Verlauf ein, … %"; Untertitel mit der Dauer je Phase; Kontext-Dialog zeigt die Phasen je Runde; Store uebernimmt Meldungen,
// die vor der Lauf-ID kamen. Store gegen die Mock-API, nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { WaitingLine } from '../src/renderer/src/components/ChatView'
import { CacheRounds } from '../src/renderer/src/components/ContextMeter'
import { closeMarks, marksSummary, nextWait, waitText, yieldOffer, WAIT_END, type WaitMark, type WaitState } from '../src/renderer/src/lib/waitphases'
import { WAIT_PHASE_END, type ContextStats, type RunEvent } from '../src/core/types'
import { bootstrap, getState, send, setStateForTests } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'

const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const base: ContextStats = { contextWindow: 98304, usedTokens: 1000, usedPct: 1, lastPromptTokens: 0, lastCompletionTokens: 0, tokensPerSecond: 0, lastResponseMs: 0, compressThresholdPct: 80 }

describe('Phasen-Texte und Untertitel', () => {
  it('jede Phase hat ihren Text; Einlesen erst danach; fertig eingelesen = denkt nach', () => {
    expect(waitText({ phase: 'gpu_wait', holder: 'Prüfer', detail: 'den unabhängigen Prüfer' })).toBe('Wartet auf: den unabhängigen Prüfer')
    expect(waitText({ phase: 'prep', detail: 'props-Probe' })).toBe('Vorbereitung (props-Probe)')
    expect(waitText({ phase: 'model_loading' })).toBe('Modell wird geladen')
    expect(waitText({ phase: 'prep', detail: 'Server-Start' })).toBe('Modell-Server startet')
    expect(waitText({ phase: 'gpu_wait' })).toBe('Wartet, bis das Modell frei ist')
    expect(waitText({ phase: 'server_busy', processed: 4200 })).toBe('Der Modell-Server arbeitet noch an einem anderen Auftrag (4,2 Tsd. Token eingelesen)')
    expect(waitText({ phase: 'slot_check' })).toContain('Prüft, ob der Server frei ist')
    expect(waitText({ phase: 'prompt', processed: 500, total: 1000 })).toContain('Liest den Verlauf ein, 50 %')
    expect(waitText({ phase: 'prompt', processed: 1000, total: 1000 })).toBe('Alles eingelesen, denkt nach …')
    expect(WAIT_END).toBe(WAIT_PHASE_END) // gleiche Kennung in Kern und Oberflaeche
  })

  it('nextWait: neue Phase schliesst die vorige ab, gleiche Phase behaelt den Beginn, Ende-Meldung faellt zurueck', () => {
    let st: { progress: WaitState | null; marks: WaitMark[] } = { progress: null, marks: [] }
    st = nextWait(st, { phase: 'gpu_wait', holder: 'Lernen', detail: 'Lernen aus Dateien' }, 1000)
    st = nextWait(st, { phase: 'prep', detail: 'Wissenssuche' }, 13_000)
    st = nextWait(st, { phase: 'model_loading' }, 16_000)
    st = nextWait(st, { phase: 'model_loading' }, 18_000)
    expect(st.progress?.at).toBe(16_000)
    st = nextWait(st, { phase: 'model_loading', detail: WAIT_END }, 56_000)
    expect(st.progress).toBeNull()
    st = nextWait(st, { phase: 'prompt', processed: 10, total: 100 }, 57_000)
    const marks = closeMarks(st.marks, 60_000)
    expect(marksSummary(marks)).toBe('Wartete auf Lernen aus Dateien 12 s · Vorbereitung (Wissenssuche) 3 s · Modell geladen 40 s · Verlauf eingelesen 3 s')
    expect(yieldOffer({ phase: 'gpu_wait', preemptible: true, ask: true })).toBe('ask')
    expect(yieldOffer({ phase: 'gpu_wait', preemptible: true })).toBe('button')
    expect(yieldOffer({ phase: 'gpu_wait', preemptible: false })).toBeNull()
  })
})

describe('Wartezeile', () => {
  it('Halter des GPU-Slots: "Wartet auf …" (gefragt wird über dem Eingabefeld, test/w74-eingabe.test.tsx)', () => {
    const html = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={26_800} stats={base} runId="r1" progress={{ phase: 'gpu_wait', holder: 'Prüfer', detail: 'den unabhängigen Prüfer', preemptible: true, ask: true, at: Date.now() - 42_000 }} />)
    const t = visibleText(html)
    expect(t).toBe('Wartet auf: den unabhängigen Prüfer 0:42')
    expect(html).not.toContain('Liest den Verlauf ein')
    expect(html).not.toContain('auert länger')
  })

  it('"fremd beschaeftigt" und "Modell lädt" werden angezeigt, Zahlen und Dauer je Phase im Hilfetext', () => {
    const marks: WaitMark[] = [{ phase: 'prep', label: 'Vorbereitung (props-Probe)', start: 0, end: 3000 }, { phase: 'model_loading', label: 'Modell geladen', start: 3000, end: 41_000 }]
    const html = renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={0} marks={marks} progress={{ phase: 'server_busy', processed: 9300, total: 10_800, at: Date.now() }} />)
    expect(visibleText(html)).toBe('Der Modell-Server arbeitet noch an einem anderen Auftrag 0:00')
    const hilfe = / title="([^"]*)"/.exec(html)![1]
    expect(hilfe).toContain('(9,3 Tsd. von 10,8 Tsd. Token eingelesen)')
    expect(hilfe).toContain('Davor: Vorbereitung (props-Probe) 3 s · Modell geladen 38 s')
    expect(visibleText(renderToStaticMarkup(<WaitingLine since={Date.now()} tokens={0} progress={{ phase: 'model_loading', at: Date.now() }} />))).toContain('Modell wird geladen')
  })

  it('Kontext-Dialog: Wartezeit je Runde', () => {
    const st: ContextStats = { ...base, cacheHistory: [{ at: Date.now(), cacheTokens: 0, promptEvalTokens: 26_800, promptEvalMs: 54_000, cacheHitPct: 0, miss: true, reason: 'Modell war entladen', phases: [{ phase: 'gpu_wait', label: 'Wartet auf den unabhängigen Prüfer', ms: 42_000 }, { phase: 'model_loading', label: 'Modell wird geladen (llama-swap)', ms: 38_000 }] }] }
    const t = visibleText(renderToStaticMarkup(<CacheRounds st={st} />))
    expect(t).toContain('Wartezeit: Wartet auf den unabhängigen Prüfer')
    expect(t).toContain('Modell wird geladen (llama-swap)')
  })
})

describe('Store', () => {
  it('Meldungen vor der Lauf-ID ("Wartet auf …" direkt beim Start) werden uebernommen; erstes Token schliesst die Phasen', async () => {
    const api = getApi()
    let handler: ((e: RunEvent) => void) | null = null
    const on = api.runs.onEvent.bind(api.runs)
    api.runs.onEvent = (cb) => { handler = cb as (e: RunEvent) => void; return on(cb) }
    await bootstrap()
    const created = await api.sessions.create({ cwd: '', mode: 'auto' })
    setStateForTests({ session: created, activeRunId: null, waitProgress: null, waitMarks: [] })
    const start = api.runs.start
    api.runs.start = async (o) => {
      const r = await start(o)
      handler!({ type: 'wait_progress', runId: r.runId, phase: 'gpu_wait', holder: 'Prüfer', detail: 'den unabhängigen Prüfer', preemptible: true, ask: true })
      return r
    }
    try { await send('Erfundener Auftrag während der Prüfung') } finally { api.runs.start = start }
    const st = getState()
    expect(st.waitProgress).toMatchObject({ phase: 'gpu_wait', holder: 'Prüfer', ask: true })
    expect(st.waitMarks.map((m) => m.phase)).toEqual(['gpu_wait'])
    handler!({ type: 'token', runId: st.activeRunId!, text: 'x', channel: 'content' })
    expect(getState().waitProgress).toBeNull()
    expect(getState().waitMarks.every((m) => m.end !== undefined)).toBe(true)
    await api.runs.abort(st.activeRunId!)
  })
})
