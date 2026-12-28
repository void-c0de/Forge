// Welle 49 (Android-App): falsch gesendete Nachricht korrigieren - wartende Nachricht zurueckziehen/bearbeiten (gleiche Kanaele wie
// am PC, Anzeige bleibt mit dem PC synchron) und "Bearbeiten" der Nachricht des laufenden Auftrags (PC stoppt, kuerzt, Text zurueck).
// Attrappen statt Netz, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-w48' }))

import { initialState, reduceEvent, withSteer } from '../src/state/reducer'
import { attachClient, editDuringRun, getState, resetForTests, set, steerCancel, steerEdit } from '../src/state/store'
import { runEditFrom, STEER_TOO_LATE } from '../src/lib/steer'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type Session } from '../src/lib/types'

const session: Session = {
  id: 's48', title: 'Erfundener Chat', cwd: '/erfunden/w48', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, stats: null,
  messages: [
    { role: 'user', content: 'Frühere erfundene Aufgabe', createdAt: 1, runId: 'r-alt' },
    { role: 'assistant', content: '## Fertig', createdAt: 2 },
    { role: 'user', content: 'Lösche den erfundenen Ordner (falsch)', createdAt: 3, runId: 'r1' }
  ]
}

class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  calls: { ch: string; args: unknown[] }[] = []
  replies: Record<string, (...a: unknown[]) => unknown> = {}
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    this.calls.push({ ch, args })
    const r = this.replies[ch]
    if (!r) throw new Error('nicht im Test: ' + ch)
    return r(...args) as T
  }
  on(): () => void { return () => undefined }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
}

beforeEach(() => { resetForTests() })

describe('Welle 49 App: wartende Nachricht', () => {
  it('withSteer: dieselbe id mit neuem Text ersetzt (Reihenfolge bleibt); cancelled vom PC entfernt', () => {
    let st = withSteer({}, 'r1', { id: 'a', text: 'Falsch' })
    st = withSteer(st, 'r1', { id: 'b', text: 'Zwei' })
    st = withSteer(st, 'r1', { id: 'a', text: 'Richtig' })
    expect(st.r1).toEqual([{ id: 'a', text: 'Richtig' }, { id: 'b', text: 'Zwei' }])
    const s = { ...initialState, steering: st, activeRunId: 'r1' }
    const p = reduceEvent(s, { type: 'steer', runId: 'r1', id: 'b', text: 'Zwei', state: 'cancelled' }).patch
    expect(p.steering!.r1).toEqual([{ id: 'a', text: 'Richtig' }])
  })

  it('Zurückziehen und Bearbeiten rufen die PC-Kanaele; ok false -> Hinweis "schon angekommen", Eintrag bleibt', async () => {
    const c = new FakeClient()
    let ok = true
    c.replies[CH.RUN_STEER_CANCEL] = () => ({ ok })
    c.replies[CH.RUN_STEER_EDIT] = () => ({ ok })
    attachClient(c)
    set({ ...initialState, session, activeRunId: 'r1', steering: { r1: [{ id: 'a', text: 'Falsch' }, { id: 'b', text: 'Zwei' }] } })
    expect(await steerEdit('r1', 'a', ' Richtig ')).toBe(true)
    expect(c.calls.at(-1)).toEqual({ ch: CH.RUN_STEER_EDIT, args: [{ runId: 'r1', id: 'a', text: 'Richtig' }] })
    expect(getState().steering.r1![0]).toEqual({ id: 'a', text: 'Richtig' })
    expect(await steerCancel('r1', 'b')).toBe(true)
    expect(c.calls.at(-1)).toEqual({ ch: CH.RUN_STEER_CANCEL, args: [{ runId: 'r1', id: 'b' }] })
    expect(getState().steering.r1).toEqual([{ id: 'a', text: 'Richtig' }])
    ok = false
    expect(await steerCancel('r1', 'a')).toBe(false)
    expect(getState().steering.r1).toEqual([{ id: 'a', text: 'Richtig' }])
    expect(getState().toasts.at(-1)?.text).toBe(STEER_TOO_LATE)
  })
})

describe('Welle 49 App: Bearbeiten waehrend des Laufs', () => {
  it('runEditFrom: ab der Start-Nachricht des laufenden Auftrags (sonst die letzte eigene)', () => {
    expect(runEditFrom(session.messages, 'r1')).toBe(2)
    expect(runEditFrom(session.messages, 'r-unbekannt')).toBe(2)
    expect(runEditFrom(session.messages, null)).toBe(-1)
  })

  it('ruft run:edit-message (Dateien bleiben), uebernimmt den gekuerzten Verlauf und stellt den Text ins Eingabefeld', async () => {
    const c = new FakeClient()
    const cut: Session = { ...session, messages: session.messages.slice(0, 2) }
    c.replies[CH.RUN_EDIT_MESSAGE] = () => ({ session: cut, text: 'Lösche den erfundenen Ordner (falsch)', runIds: ['r1'], restored: [], conflicts: [], errors: [] })
    attachClient(c)
    set({ ...initialState, session, activeRunId: 'r1', liveContent: 'halb' })
    expect(await editDuringRun({ messageIndex: 2, createdAt: 3, text: 'Lösche den erfundenen Ordner (falsch)' })).toBe(true)
    expect(c.calls.at(-1)).toEqual({ ch: CH.RUN_EDIT_MESSAGE, args: [{ sessionId: 's48', messageIndex: 2, createdAt: 3, text: 'Lösche den erfundenen Ordner (falsch)', runId: 'r1', files: false, keepCopy: false }] })
    const s = getState()
    expect(s.activeRunId).toBeNull()
    expect(s.liveContent).toBe('')
    expect(s.session?.messages).toHaveLength(2)
    expect(s.composerInsert?.text).toBe('Lösche den erfundenen Ordner (falsch)')
  })

  it('PC zu alt (Kanal fehlt) -> Hinweis, nichts geaendert', async () => {
    attachClient(new FakeClient())
    set({ ...initialState, session, activeRunId: 'r1' })
    expect(await editDuringRun({ messageIndex: 2 })).toBe(false)
    expect(getState().activeRunId).toBe('r1')
    expect(getState().session?.messages).toHaveLength(3)
    expect(getState().toasts.at(-1)?.kind).toBe('error')
  })
})
