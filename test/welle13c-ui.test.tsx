// Welle 13c (Oberflaeche Desktop): Endgrund als Toast je Grund + Karte "Weiter" nach unvollstaendigem Lauf, verify-Zeitlimit nicht
// rot, Todo-Liste statt Etappen, neue Hinweiszeilen, Einstellungsfelder mit Hilfetext. Nur erfundene Testdaten; Preload-API = Mock.
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({ onEvent: null as ((e: unknown) => void) | null, started: [] as unknown[] }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => { h.started.push(o); return { runId: 'r-weiter-13c' } }
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, continueRun } from '../src/renderer/src/state/store'
import { loopNoteText } from '../src/renderer/src/components/TaskList'
import { Schritt } from '../src/renderer/src/components/schritte'
import { runEndToast } from '../src/core/run-end'

const session = {
  id: 's-erfunden-13c', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-13c', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1,
  messages: [{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 }], stats: null
}
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('Store: Endgrund und "Weiter"', () => {
  it('done incomplete mit Grund -> Karte mit dem Grund, kein zweiter Hinweis; "Weitermachen" schickt "weiter"', async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    setStateForTests({ session: session as never, activeRunId: 'r-1', runs: [{ runId: 'r-1', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], continueOffer: {}, toasts: [] })
    const ev = (e: RunEvent): void => h.onEvent!(e)
    ev({ type: 'done', runId: 'r-1', status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'round_limit', canContinue: true })
    expect(getState().toasts.some((t) => t.text === runEndToast('round_limit'))).toBe(false) // der Satz steht in der Karte
    expect(getState().continueOffer[session.id]?.message).toBe(runEndToast('round_limit'))
    await continueRun(session.id)
    expect(getState().continueOffer[session.id]).toBeUndefined()
    expect(h.started.at(-1)).toMatchObject({ sessionId: session.id, userInput: 'weiter' })
  })

  it('Prüfergebnisse kommen nie als Hinweisfenster (Schritt-Zeile und Endzeile genügen); Todo-Liste wird gemerkt', () => {
    setStateForTests({ session: session as never, activeRunId: 'r-2', runs: [{ runId: 'r-2', sessionId: session.id, title: 't', status: 'running', startedAt: 1, verifyGreen: false }], toasts: [], tasks: {}, todoRuns: {} })
    const ev = (e: RunEvent): void => h.onEvent!(e)
    ev({ type: 'verify_result', runId: 'r-2', ok: false, command: 'npm test', output: 'VERIFY ZEITLIMIT (nach 600 s)', durationMs: 600_000, attempt: 1, timeout: true })
    ev({ type: 'verify_result', runId: 'r-2', ok: false, command: '', output: 'VERIFY NEUTRAL', durationMs: 5, attempt: 1, neutral: true })
    expect(getState().toasts).toEqual([])
    ev({ type: 'tasks', runId: 'r-2', tasks: [{ id: 't1', title: 'Erfundener Punkt', files: [], status: 'running' }], todo: true })
    expect(getState().todoRuns['r-2']).toBe(true)
    ev({ type: 'done', runId: 'r-2', status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    expect(getState().tasks['r-2'][0].status).toBe('open') // Todo-Punkte werden am Ende nicht als fehlgeschlagen markiert
  })
})

describe('Anzeige', () => {
  it('Aufgabenliste und Etappen nennen den Stand; Hinweiszeilen nudge/todo', () => {
    const plan = (todo: boolean): string => visibleText(renderToStaticMarkup(<Schritt call={{ id: 'p', name: 'set_tasks', arguments: { todo, tasks: [{ title: 'A' }, { title: 'B' }] } }} zustand="gut" aus="ok" laufId={null}
      etappen={[{ id: 't1', title: 'A', files: [], status: 'done' }, { id: 't2', title: 'B', files: [], status: 'open' }]} />))
    expect(plan(false)).toBe('Etappen geplant 2 Etappen 1 von 2 fertig')
    expect(plan(true)).toBe('Aufgabenliste geführt 2 Punkte 1 von 2 fertig')
    expect(loopNoteText('nudge', 'Hinweis 1/3')).toBe('Nur geantwortet, nichts getan: Forge hakt nach – Hinweis 1/3')
    expect(loopNoteText('todo', 't2 B')).toBe('Offene Punkte: Abschluss abgelehnt – t2 B')
  })

  it('Prüfung mit Zeitlimit ist nicht rot', () => {
    const zeile = (aus: string): string => renderToStaticMarkup(<Schritt call={{ id: 'c1', name: 'verify', arguments: {} }} zustand="fehler" aus={aus} laufId={null} />)
    const t = zeile('VERIFY ZEITLIMIT (nach 600 s) – kein Rot, Ergebnis unbekannt\nTIMEOUT nach 600s')
    expect(visibleText(t)).toContain('Zeitlimit erreicht')
    expect(t).not.toContain('class="r err"')
    expect(zeile('VERIFY ROT (exit 1)\nexit 1 in 5ms')).toContain('class="r err"')
  })
})
