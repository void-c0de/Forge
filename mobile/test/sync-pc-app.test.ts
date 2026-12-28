// Sync-Fix PC/App (Android-App): App und PC zeigen denselben Auftrag. Die App nimmt den LAUFENDEN Auftrag des Chats (nicht einen
// wartenden), eine Nachricht bei laufendem Auftrag am PC wird eingespeist statt eines zweiten Auftrags, und „Stopp“ stoppt den
// Auftrag, der am PC wirklich laeuft (bzw. meldet, dass dort nichts mehr laeuft). Attrappen statt Netz, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-sync' }))

import { initialState, liveRunFor, reduceEvent } from '../src/state/reducer'
import { abortRun, applySnapshot, attachClient, getState, resetForTests, send, set } from '../src/state/store'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type RunSummary, type Session } from '../src/lib/types'

const session: Session = { id: 's1', title: 'Erfundener Chat', cwd: '/erfunden/workspace', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [{ role: 'user', content: 'Baue die erfundene App', createdAt: 1 }], stats: null }
const row = (runId: string, status: RunSummary['status'], startedAt: number, sessionId = 's1'): RunSummary => ({ runId, sessionId, title: 'Erfunden', status, startedAt, verifyGreen: false })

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

describe('Welcher Auftrag ist der aktive?', () => {
  it('Laufliste neueste zuerst: der laufende gewinnt vor einem neueren wartenden', () => {
    const runs = [row('r-wartet', 'queued', 30), row('r-anderer-chat', 'running', 25, 's9'), row('r-laeuft', 'running', 20), row('r-alt', 'success', 10)]
    expect(liveRunFor(runs, 's1')?.runId).toBe('r-laeuft')
    expect(liveRunFor([row('r-q2', 'queued', 30), row('r-q1', 'queued', 20)], 's1')?.runId).toBe('r-q1')
    expect(liveRunFor([row('r-alt', 'success', 10)], 's1')).toBeUndefined()
  })

  it('Snapshot nach dem Neuverbinden: App folgt dem laufenden Auftrag - seine Ereignisse erscheinen im Chat', () => {
    set({ ...initialState, session })
    applySnapshot({ runs: [row('r-wartet', 'queued', 30), row('r-laeuft', 'running', 20)], permissions: [], live: { 'r-laeuft': { content: '', reasoning: 'Ich lege die Dateien an', step: null } } })
    const s = getState()
    expect(s.activeRunId).toBe('r-laeuft')
    expect(s.liveReasoning).toBe('Ich lege die Dateien an')
    const after = reduceEvent(s, { type: 'tool_pending', runId: 'r-laeuft', index: 0, name: 'write_file', path: 'src/erfunden.ts' }).patch
    expect(after.liveStep).toEqual({ name: 'write_file', path: 'src/erfunden.ts' })
  })
})

describe('Senden, waehrend am PC in diesem Chat schon ein Auftrag laeuft (App hatte es verpasst)', () => {
  it('PC speist die Nachricht ein (steered): kein zweiter Auftrag, App uebernimmt den laufenden, keine doppelte Nachricht', async () => {
    const c = new FakeClient()
    c.replies[CH.RUN_START] = () => ({ runId: 'r-pc', title: 'Erfunden', steered: true })
    c.replies[CH.RUN_LIST] = () => [row('r-pc', 'running', 20)]
    attachClient(c)
    set({ session, activeRunId: null, runs: [] })
    await send('Nimm bitte erfundene Farben')
    const s = getState()
    expect(s.activeRunId).toBe('r-pc')
    expect(s.session?.messages.map((m) => m.content)).toEqual(['Baue die erfundene App'])
    expect(c.calls.filter((x) => x.ch === CH.RUN_START)).toHaveLength(1)
  })
})

describe('Stopp aus der App', () => {
  it('PC bestaetigt (ok) -> nichts lokal als beendet markiert; erst das done/aborted-Ereignis beendet den Lauf', async () => {
    const c = new FakeClient()
    c.replies[CH.RUN_ABORT] = () => ({ ok: true, status: 'running' })
    attachClient(c)
    set({ session, activeRunId: 'r1', runs: [row('r1', 'running', 20)] })
    await abortRun()
    expect(c.calls.map((x) => x.ch)).toEqual([CH.RUN_ABORT])
    expect(getState().activeRunId).toBe('r1')
    const done = reduceEvent(getState(), { type: 'done', runId: 'r1', status: 'aborted', finalMessage: '', verifyGreen: false })
    expect(done.patch.activeRunId).toBeNull()
    expect(done.effects.toast?.text).toBe('Angehalten')
  })

  it('App kannte eine veraltete ID: PC meldet ok:false -> App stoppt den Auftrag, der am PC wirklich laeuft', async () => {
    const c = new FakeClient()
    c.replies[CH.RUN_ABORT] = (id) => (id === 'r-echt' ? { ok: true, status: 'running' } : { ok: false, status: 'success' })
    c.replies[CH.RUN_LIST] = () => [row('r-echt', 'running', 30), row('r-veraltet', 'success', 10)]
    attachClient(c)
    set({ session, activeRunId: 'r-veraltet', runs: [row('r-veraltet', 'running', 10)] })
    await abortRun()
    expect(c.calls.filter((x) => x.ch === CH.RUN_ABORT).map((x) => x.args[0])).toEqual(['r-veraltet', 'r-echt'])
    expect(getState().activeRunId).toBe('r-echt')
  })

  it('am PC laeuft nichts mehr: App zeigt das (kein ewiger Stopp-Knopf) und laedt den Chat neu', async () => {
    const c = new FakeClient()
    c.replies[CH.RUN_ABORT] = () => ({ ok: false, status: 'success' })
    c.replies[CH.RUN_LIST] = () => [row('r1', 'success', 10)]
    c.replies[CH.SESSION_GET] = () => session
    c.replies[CH.PRUEFER_STATE] = () => null
    attachClient(c)
    set({ session, activeRunId: 'r1', liveReasoning: 'alter Stand', runs: [row('r1', 'running', 10)] })
    await abortRun()
    const s = getState()
    expect(s.activeRunId).toBeNull()
    expect(s.liveReasoning).toBe('')
    expect(s.toasts.some((t) => /kein Auftrag mehr/.test(t.text))).toBe(true)
  })

  it('aelterer PC antwortet ohne Ergebnis: wie bisher auf das Laufende warten', async () => {
    const c = new FakeClient()
    c.replies[CH.RUN_ABORT] = () => null
    attachClient(c)
    set({ session, activeRunId: 'r1', runs: [row('r1', 'running', 10)] })
    await abortRun()
    expect(c.calls.map((x) => x.ch)).toEqual([CH.RUN_ABORT])
    expect(getState().activeRunId).toBe('r1')
  })

  it('verworfene Steuer-Nachricht (state dropped) verschwindet aus „wartet“', () => {
    const s0 = { ...initialState, session, activeRunId: 'r1', runs: [row('r1', 'running', 10)], steering: { r1: [{ id: 'x1', text: 'erfunden' }] } }
    expect(reduceEvent(s0, { type: 'steer', runId: 'r1', id: 'x1', text: 'erfunden', state: 'dropped' }).patch.steering).toEqual({})
  })
})
