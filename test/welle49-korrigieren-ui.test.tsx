// Welle 49 (Oberflaeche Desktop): falsch gesendet? - wartende Nachricht zurueckziehen (✕) / bearbeiten (✎), "Bearbeiten" an der
// Nachricht des laufenden Auftrags (stoppt, kuerzt, Text ins Eingabefeld) und "Rückgängig" direkt nach dem Senden.
// Nur erfundene Testdaten; Preload-API = Mock.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage, EditRunMessageResult, RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  onEvent: null as ((e: unknown) => void) | null,
  started: [] as Record<string, unknown>[],
  cancel: [] as Record<string, unknown>[],
  edit: [] as Record<string, unknown>[],
  editMsg: [] as Record<string, unknown>[],
  ok: true,
  editResult: null as unknown
}))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.runs.onEvent = (cb) => { h.onEvent = cb as (e: unknown) => void; return () => undefined }
  api.runs.start = async (o) => { h.started.push(o as Record<string, unknown>); return { runId: `r-start-${h.started.length}` } }
  api.runs.list = async () => []
  api.runs.steerCancel = async (o) => { h.cancel.push(o); return h.ok ? { ok: true } : { ok: false, error: 'Die Nachricht ist schon beim Modell angekommen.' } }
  api.runs.steerEdit = async (o) => { h.edit.push(o); return h.ok ? { ok: true } : { ok: false, error: 'Die Nachricht ist schon beim Modell angekommen.' } }
  api.runs.editMessage = async (o) => { h.editMsg.push(o); return h.editResult as EditRunMessageResult }
  api.sessions.list = async () => []
  return { getApi: () => api, isMock: () => true }
})
import { bootstrap, getState, setStateForTests, send, steerCancelQueued, steerEditQueued, editDuringRun, undoSend, STEER_TOO_LATE } from '../src/renderer/src/state/store'
import { SteerList } from '../src/renderer/src/components/Composer'
import { UserActions, runEditFrom, RunEditBox } from '../src/renderer/src/components/MessageActions'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const msgs: ChatMessage[] = [
  { role: 'user', content: 'Frühere erfundene Aufgabe', createdAt: 1 },
  { role: 'assistant', content: '## Fertig', createdAt: 2 },
  { role: 'user', content: 'Benenne alles um (falsch)', createdAt: 3 }
]
const session = { id: 's-erfunden-48', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden-48', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: msgs, stats: null }
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const ev = (e: RunEvent): void => h.onEvent!(e)
const result = (over: Partial<EditRunMessageResult> = {}): EditRunMessageResult => ({
  session: { ...session, messages: msgs.slice(0, 2) } as never, restored: [], conflicts: [], errors: [], text: 'Benenne alles um (falsch)', runIds: ['r-1'], ...over
})

let booted = false
beforeEach(async () => {
  if (!booted) {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    await bootstrap()
    vi.unstubAllGlobals()
    booted = true
  }
  h.started.length = 0
  h.cancel.length = 0
  h.edit.length = 0
  h.editMsg.length = 0
  h.ok = true
  h.editResult = result()
  setStateForTests({ settings: DEFAULT_SETTINGS, session: session as never, activeRunId: null, runs: [], steering: {}, queued: {}, toasts: [], mode: 'auto', model: 'm', permissions: [], composerInsert: null })
})

describe('Welle 49: wartende Nachricht zurueckziehen / bearbeiten', () => {
  it('Liste zeigt ✎ Bearbeiten und ✕ Zurückziehen mit Hilfetext', () => {
    setStateForTests({ activeRunId: 'r-1', steering: { 'r-1': [{ id: 'a', text: 'Falscher Hinweis' }] } })
    const html = renderToStaticMarkup(<SteerList />)
    expect(html).toContain('aria-label="Bearbeiten"')
    expect(html).toContain('aria-label="Zurückziehen"')
    expect(html).toMatch(/title="Zurückziehen: Die Nachricht geht nicht an das Modell/)
    expect(visibleText(html)).toContain('Falscher Hinweis')
  })

  it('Zurückziehen ok -> weg aus der Liste; ein spaeteres pending/injected derselben id bringt sie nicht zurueck', async () => {
    setStateForTests({ activeRunId: 'r-1', steering: { 'r-1': [{ id: 'a', text: 'Falsch' }, { id: 'b', text: 'Gut' }] } })
    expect(await steerCancelQueued('r-1', 'a')).toBe(true)
    expect(h.cancel).toEqual([{ runId: 'r-1', id: 'a' }])
    expect(getState().steering['r-1']).toEqual([{ id: 'b', text: 'Gut' }])
    ev({ type: 'steer', runId: 'r-1', id: 'a', text: 'Falsch', state: 'cancelled' })
    ev({ type: 'steer', runId: 'r-1', id: 'a', text: 'Falsch', state: 'pending' }) // verspaetete Meldung
    expect(getState().steering['r-1']).toEqual([{ id: 'b', text: 'Gut' }])
  })

  it('schon eingespeist -> ok false: Hinweis "schon beim Modell angekommen", Liste unveraendert', async () => {
    h.ok = false
    setStateForTests({ activeRunId: 'r-1', steering: { 'r-1': [{ id: 'a', text: 'Falsch' }] } })
    expect(await steerCancelQueued('r-1', 'a')).toBe(false)
    expect(await steerEditQueued('r-1', 'a', 'Neu')).toBe(false)
    expect(getState().toasts.map((t) => t.text)).toEqual([STEER_TOO_LATE, STEER_TOO_LATE])
    expect(getState().steering['r-1']).toEqual([{ id: 'a', text: 'Falsch' }])
  })

  it('Bearbeiten ok -> neuer Text; dasselbe Ereignis vom anderen Geraet aktualisiert ebenfalls', async () => {
    setStateForTests({ activeRunId: 'r-1', steering: { 'r-1': [{ id: 'e1', text: 'Falsch' }, { id: 'e2', text: 'Zwei' }] } })
    expect(await steerEditQueued('r-1', 'e1', ' Richtig ')).toBe(true)
    expect(h.edit).toEqual([{ runId: 'r-1', id: 'e1', text: ' Richtig ' }])
    expect(getState().steering['r-1']).toEqual([{ id: 'e1', text: 'Richtig' }, { id: 'e2', text: 'Zwei' }])
    ev({ type: 'steer', runId: 'r-1', id: 'e2', text: 'Zwei (vom Handy geändert)', state: 'pending' })
    expect(getState().steering['r-1']![1]).toEqual({ id: 'e2', text: 'Zwei (vom Handy geändert)' })
  })
})

describe('Welle 49: Bearbeiten waehrend des Laufs', () => {
  it('Knopf "Bearbeiten" ist waehrend des Laufs an Nachrichten des Auftrags aktiv (sonst gesperrt)', () => {
    const on = renderToStaticMarkup(<UserActions content="x" disabled editInRun onEdit={() => undefined} />)
    const off = renderToStaticMarkup(<UserActions content="x" disabled onEdit={() => undefined} />)
    expect(on).toMatch(/<button[^>]*title="Falsch gesendet\?[^"]*"[^>]*>Bearbeiten/)
    expect(on).not.toMatch(/disabled=""[^>]*>Bearbeiten/)
    expect(off).toMatch(/disabled=""[^>]*>Bearbeiten/)
    expect(runEditFrom(msgs, 2)).toBe(2)
    expect(runEditFrom(msgs)).toBe(2)
    expect(runEditFrom([{ role: 'assistant', content: 'a', createdAt: 1 }])).toBe(-1)
  })

  it('Rückfrage: Dateien bleiben standardmaessig (Haken aus), Knopf "Stoppen und bearbeiten"', () => {
    const html = renderToStaticMarkup(<RunEditBox sessionId={session.id} messageIndex={2} msg={msgs[2]} runId="r-1" onDone={() => undefined} />)
    expect(visibleText(html)).toContain('Stoppen und bearbeiten')
    expect(html).not.toMatch(/type="checkbox" checked=""/)
  })

  it('stoppt per run:edit-message, uebernimmt den gekuerzten Verlauf, Text ins Eingabefeld, Lauf nicht mehr aktiv', async () => {
    setStateForTests({ activeRunId: 'r-1', liveText: true })
    const r = await editDuringRun(session.id, { messageIndex: 2, createdAt: 3, text: 'Benenne alles um (falsch)', runId: 'r-1' })
    expect(r).not.toBeNull()
    expect(h.editMsg).toEqual([{ sessionId: session.id, messageIndex: 2, createdAt: 3, text: 'Benenne alles um (falsch)', runId: 'r-1', files: false, keepCopy: false }])
    const s = getState()
    expect(s.activeRunId).toBeNull()
    expect(s.liveText).toBe(false)
    expect(s.session?.messages).toHaveLength(2)
    expect(s.composerInsert?.text).toBe('Benenne alles um (falsch)')
    expect(h.started).toHaveLength(0) // kein neuer Auftrag von selbst
  })
})

describe('Welle 49: Rückgängig senden', () => {
  it('nach dem Start eines neuen Auftrags: Hinweis mit "Rückgängig" (5 s); Klick stoppt, kuerzt und stellt den Text zurueck', async () => {
    setStateForTests({ session: { ...session, messages: msgs.slice(0, 2) } as never })
    await send('Ups, falscher Chat')
    expect(h.started).toHaveLength(1)
    const t = getState().toasts.find((x) => x.key === 'undo-send')
    expect(t?.action?.label).toBe('Rückgängig')
    expect(t?.ms).toBe(5000)
    h.editResult = result({ text: 'Ups, falscher Chat', runIds: ['r-start-1'] })
    expect(await undoSend(session.id, 'r-start-1', 'Ups, falscher Chat')).toBe(true)
    expect(h.editMsg).toEqual([{ sessionId: session.id, messageIndex: 0, runId: 'r-start-1', files: false, keepCopy: false }])
    expect(getState().activeRunId).toBeNull()
    expect(getState().composerInsert?.text).toBe('Ups, falscher Chat')
    expect(getState().session?.messages).toHaveLength(2)
  })

  it('Steuern waehrend eines Laufs bietet kein "Rückgängig" (das geht ueber ✕ an der wartenden Nachricht)', async () => {
    setStateForTests({ activeRunId: 'r-9' })
    await send('Hinweis')
    expect(getState().toasts.some((x) => x.key === 'undo-send')).toBe(false)
  })
})
