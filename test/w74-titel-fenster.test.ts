// Welle 74 (Fenster): „Titel neu finden“ und das eine Ereignis fuer Titelwechsel - Leiste und Kopf im selben Schritt. Store gegen die Mock-API,
// nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { abortRun, bootstrap, getState, newSession, retitleChat, send, setStateForTests } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'

const api = getApi()
const inLeiste = (id: string): string | undefined => getState().sessions.find((s) => s.id === id)?.title

describe('Titelwechsel im Fenster', () => {
  beforeEach(async () => { await bootstrap() })
  afterEach(async () => {
    for (const r of await api.runs.list()) if (r.status === 'running' || r.status === 'queued') await api.runs.abort(r.runId)
    if (getState().activeRunId) await abortRun()
    setStateForTests({ activeRunId: null })
  })
  it('selbst umbenannt, dann „Titel neu finden“: der neue Titel steht sofort in Leiste und Kopf', async () => {
    await newSession()
    await send('das sieht irgendwie kacke aus mach mal die farben anders')
    const id = getState().session!.id
    expect([inLeiste(id), getState().session!.title]).toEqual(['Farben ändern', 'Farben ändern'])
    await api.sessions.rename(id, 'Mein Name')
    setStateForTests({ session: { ...getState().session!, title: 'Mein Name', titleManual: true } })
    await retitleChat(id)
    expect([inLeiste(id), getState().session!.title]).toEqual(['Farben ändern', 'Farben ändern'])
    expect(getState().toasts.some((t) => /nächsten Antwort|kein Thema/.test(t.text))).toBe(false)
  })
  it('leerer Chat: ruhiger Hinweis statt Unsinn', async () => {
    const s = await api.sessions.create({ cwd: '/erfunden/projekt', mode: 'auto' } as never)
    await retitleChat(s.id)
    expect(getState().toasts.at(-1)!.text).toBe('Dieser Chat hat noch kein Thema.')
  })
})
