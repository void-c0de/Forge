// Welle 21 (Oberflaeche PC + App-Reducer): Karte mit Antwort-Auswahl (Radio/Checkbox, Beschreibung, Empfohlen, Sonstiges immer,
// Reiter bei mehreren Fragen, Tasten-Hinweise), Store reagiert auf ask_user / ask:resolved / Laufende, Antwort geht an die API,
// Schiedsrichter-Frage und Schleifen-Karte nutzen dieselbe Karte, App-Reducer (Sheet, Push, Aufraeumen). Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AskQuestion, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  onEvent: null as ((e: unknown) => void) | null,
  onResolved: null as ((p: { runId: string; askId: string }) => void) | null,
  replies: [] as Record<string, unknown>[],
  started: [] as Record<string, unknown>[]
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => { h.started.push(o as Record<string, unknown>); return { runId: `r-21-${h.started.length}` } }
  api.asks.reply = async (o) => { h.replies.push(o as Record<string, unknown>); return true }
  api.asks.onResolved = (cb) => { h.onResolved = cb; return () => undefined }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, replyAsk, continueWith } from '../src/renderer/src/state/store'
import AskCard from '../src/renderer/src/components/AskCard'
import { AskUserCard } from '../src/renderer/src/components/eingabe/Karten'
import PrueferCard from '../src/renderer/src/components/PrueferCard'
import { refereeChoice, loopAction } from '../src/renderer/src/lib/ask-cards'
import { reduceEvent, reduceAskResolved, initialState } from '../mobile/src/state/reducer'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const QS: AskQuestion[] = [
  { header: 'Datenbank', question: 'Welche Datenbank für die erfundene Demo?', multiSelect: false, recommended: 1, options: [{ label: 'SQLite', description: 'Eine Datei, ohne Server' }, { label: 'PostgreSQL', description: 'Server, viele Nutzer' }] },
  { header: 'Funktionen', question: 'Welche Funktionen?', multiSelect: true, options: [{ label: 'Export' }, { label: 'Suche' }, { label: 'Sortieren' }] }
]
const session = { id: 's-erfunden-21', title: 'Erfunden', cwd: '/tmp/erfunden-21', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }

let booted = false
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.replies.length = 0
  h.started.length = 0
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: 'r-21', runs: [{ runId: 'r-21', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], asks: [], toasts: [], continueOffer: {} })
})

describe('Welle 21: Karte am PC', () => {
  it('Eine Frage: Möglichkeiten als Zeilen mit Beschreibung und „Empfohlen“, eigene Antwort; Mehrfachauswahl zum Anhaken; mehrere Fragen nacheinander', () => {
    const one = renderToStaticMarkup(<AskCard questions={[QS[0]]} onSubmit={() => undefined} />)
    expect(one).toContain(QS[0].question)
    expect(one.match(/class="ao"/g)).toHaveLength(QS[0].options.length)
    expect(one).not.toContain('role="checkbox"')
    expect(one).toContain('Eine Datei, ohne Server')
    expect(one).toMatch(/PostgreSQL(?:(?!<\/button>).)*Empfohlen/)
    expect(one).toContain('aria-label="Eigene Antwort"')
    const two = renderToStaticMarkup(<AskCard questions={[QS[1], QS[0]]} onSubmit={() => undefined} />)
    expect(two).toContain('Frage 1 von 2')
    expect(two.match(/role="checkbox"/g)).toHaveLength(QS[1].options.length)
    expect(two).toMatch(/<button[^>]*disabled=""[^>]*>Antworten/) // erst nach einer Wahl
  })

  it('Store: ask_user zeigt die Karte im Chat des Laufs, Antwort geht an die API, Karte schliesst', async () => {
    h.onEvent!({ type: 'ask_user', runId: 'r-21', askId: 'ask-1', questions: QS } satisfies RunEvent)
    h.onEvent!({ type: 'ask_user', runId: 'r-21', askId: 'ask-1', questions: QS } satisfies RunEvent) // doppelt -> einmal
    expect(getState().asks).toEqual([{ runId: 'r-21', askId: 'ask-1', questions: QS }])
    const html = renderToStaticMarkup(<AskUserCard p={getState().asks[0]} />)
    expect(html).toContain('schreib unten eine eigene Antwort')
    expect(html).toContain('Auftrag stoppen')
    await replyAsk(getState().asks[0], [{ selected: [1] }, { selected: [0], other: 'Drucken' }])
    expect(h.replies).toEqual([{ runId: 'r-21', askId: 'ask-1', answers: [{ selected: [1] }, { selected: [0], other: 'Drucken' }] }])
    expect(getState().asks).toEqual([])
  })

  it('am Handy beantwortet (ask:resolved) bzw. Laufende -> Karte weg', () => {
    h.onEvent!({ type: 'ask_user', runId: 'r-21', askId: 'ask-2', questions: QS } satisfies RunEvent)
    h.onResolved!({ runId: 'r-21', askId: 'ask-2' })
    expect(getState().asks).toEqual([])
    h.onEvent!({ type: 'ask_user', runId: 'r-21', askId: 'ask-3', questions: QS } satisfies RunEvent)
    h.onEvent!({ type: 'done', runId: 'r-21', status: 'aborted', finalMessage: '', verifyGreen: false } satisfies RunEvent)
    expect(getState().asks).toEqual([])
  })

  it('Schiedsrichter "mehrdeutig" nutzt dieselbe Karte; Antworten werden zu code/test/skip', () => {
    setStateForTests({ pruefer: { s1: { sessionId: 's1', trigger: 'knopf', phase: 'frage', progress: 'Frage', round: 1, startedAt: 1, updatedAt: 1, question: { id: '1:a', file: '.forge/pruefer/a.pruefer.mjs', question: 'Soll leer 0 liefern?', reason: 'offen', excerpt: 'test(...)' } } } })
    const html = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(html).toContain('frage pruefer-question')
    expect(html).toContain('Soll leer 0 liefern?')
    expect(html).toContain('aria-label="Eigene Antwort"')
    expect(refereeChoice([{ selected: [1] }])).toEqual({ choice: 'test', note: '' })
    expect(refereeChoice([{ selected: [2], other: '' }])).toEqual({ choice: 'skip', note: '' })
    expect(refereeChoice([{ selected: [], other: 'leer soll 0 sein' }])).toEqual({ choice: 'code', note: 'leer soll 0 sein' })
    setStateForTests({ pruefer: {} })
  })

  it('Schleifen-Karte: Sonstiges = eigene Anweisung, Forge setzt damit fort', async () => {
    expect(loopAction([{ selected: [0] }])).toEqual({ kind: 'weiter' })
    expect(loopAction([{ selected: [1] }])).toEqual({ kind: 'anders' })
    expect(loopAction([{ selected: [2] }])).toEqual({ kind: 'stopp' })
    expect(loopAction([{ selected: [], other: 'Lies zuerst die Spezifikation' }])).toEqual({ kind: 'text', text: 'Lies zuerst die Spezifikation' })
    setStateForTests({ activeRunId: null, continueOffer: { [session.id]: { runId: 'r-21', message: 'x', loop: true } } })
    await continueWith(session.id, 'Lies zuerst die Spezifikation')
    expect(getState().continueOffer[session.id]).toBeUndefined()
    expect(h.started.at(-1)).toMatchObject({ sessionId: session.id, userInput: 'Lies zuerst die Spezifikation' })
  })
})

describe('Welle 21: App-Reducer', () => {
  const run = { runId: 'r-app', sessionId: 's-app', title: 'Erfundener Auftrag', status: 'running' as const, startedAt: 1, verifyGreen: false }
  it('ask_user -> Sheet + Push (auch fuer andere Sitzungen), doppelt einmal, resolved/done raeumen auf', () => {
    const s0 = { ...initialState, runs: [run] }
    const r1 = reduceEvent(s0, { type: 'ask_user', runId: 'r-app', askId: 'a1', questions: QS })
    expect(r1.patch.asks).toEqual([{ runId: 'r-app', askId: 'a1', questions: QS }])
    expect(r1.effects.notify).toEqual({ title: 'Forge hat eine Frage', body: 'Datenbank: Welche Datenbank für die erfundene Demo?', kind: 'permission', sessionId: 's-app' }) // Antippen öffnet diesen Chat (seit Welle 65)
    const s1 = { ...s0, ...r1.patch }
    expect(reduceEvent(s1, { type: 'ask_user', runId: 'r-app', askId: 'a1', questions: QS }).patch).toEqual({})
    expect(reduceAskResolved(s1, { runId: 'r-app', askId: 'a1' })).toEqual({ asks: [] })
    expect(reduceEvent(s1, { type: 'done', runId: 'r-app', status: 'aborted', finalMessage: '', verifyGreen: false }).patch.asks).toEqual([])
    expect(reduceEvent(s1, { type: 'error', runId: 'r-app', message: 'x', fatal: true }).patch.asks).toEqual([])
  })
})
