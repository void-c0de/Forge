// Welle 26b (Renderer): beim Senden steht der automatische Titel sofort am offenen Chat UND am Eintrag der Seitenleiste
// (state.sessions) - auch beim Entwurf (Strg+N), der erst beim ersten Senden zur Sitzung wird; umbenannte Chats bleiben.
// Store gegen die Mock-API. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { getState, setStateForTests, newSession, send, abortRun, setSessionMeta } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { DEFAULT_SETTINGS } from '../src/core/types'

const api = getApi()
const entry = (id: string): string | undefined => getState().sessions.find((s) => s.id === id)?.title

describe('Welle 26b: Titel sofort in der Seitenleiste', () => {
  beforeEach(async () => {
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, activeRunId: null, sessions: await api.sessions.list() })
  })
  afterEach(async () => {
    for (const r of await api.runs.list()) if (r.status === 'running' || r.status === 'queued') await api.runs.abort(r.runId)
    if (getState().activeRunId) await abortRun()
    setStateForTests({ activeRunId: null })
  })

  it('Entwurf: erstes Senden -> Sitzung und Listeneintrag tragen sofort den Titel', async () => {
    await newSession()
    const p = send('Ich will ein Tool, mit dem ich PDF-Dateien analysieren kann')
    await p
    const s = getState().session!
    expect(s.title).toBe('Tool: PDF-Dateien analysieren')
    expect(entry(s.id)).toBe('Tool: PDF-Dateien analysieren')
  })
  it('optimistisch: der Listeneintrag ändert sich, bevor die Antwort von runs.start da ist', async () => {
    const created = await api.sessions.create({ cwd: '', mode: 'auto' })
    setStateForTests({ session: created, sessions: await api.sessions.list() })
    expect(entry(created.id)).toBe('Neue Unterhaltung')
    const start = api.runs.start
    let seen: string | undefined
    api.runs.start = async (o) => { seen = entry(created.id); return start(o) }
    try { await send('Fix den Bug in parser.ts wo es hakt') } finally { api.runs.start = start }
    expect(seen).toBe('Bug in parser.ts beheben')
  })
  it('umbenannter Chat behält seinen Titel', async () => {
    const created = await api.sessions.create({ cwd: '', mode: 'auto' })
    setStateForTests({ session: created, sessions: await api.sessions.list() })
    await setSessionMeta(created.id, { title: 'Mein Name' })
    setStateForTests({ session: await api.sessions.get(created.id) })
    await send('Wie funktioniert der Planer?')
    expect(getState().session?.title).toBe('Mein Name')
    expect(entry(created.id)).toBe('Mein Name')
  })
})
