// Etappen-Fix (Android-App): die Etappen-Anzeige zeigt denselben Stand wie der PC, folgt live, holt verpasste Ereignisse nach
// dem Neuverbinden/Aufwachen ueber den Snapshot nach und verschwindet nach dem Laufende (kurz "Alle Etappen fertig").
// Kopplung/Preferences sind Attrappen, kein Netz. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-etappen' }))

import { initialState, reduceEvent, type State } from '../src/state/reducer'
import { STAGES_LINGER_MS, mergeSnapshotStages, stageView, stagesDoneText } from '../src/lib/stages'
import { applySnapshot, attachClient, getState, resetForTests, resyncOnResume, set } from '../src/state/store'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type RemoteSnapshot, type RunEvent, type RunSummary, type RunTask, type Session } from '../src/lib/types'

const session: Session = { id: 's1', title: 'Demo', cwd: '/erfunden/projekt', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [], stats: null }
const runRow = (status: RunSummary['status'] = 'running'): RunSummary => ({ runId: 'r1', sessionId: 's1', title: 'Parser bauen', status, startedAt: 10, verifyGreen: false })

/** Sechs erfundene Etappen; die ersten `done` erledigt, die naechste laeuft. */
function stages(done: number, total = 6): RunTask[] {
  return Array.from({ length: total }, (_, i) => ({
    id: `t${i + 1}`, title: `Etappe ${i + 1}`, files: [`src/datei${i + 1}.ts`],
    status: i < done ? 'done' as const : i === done ? 'running' as const : 'open' as const
  }))
}
const base = (): State => ({ ...initialState, session, activeRunId: 'r1', runs: [runRow()] })
function feed(s: State, events: RunEvent[], now = 1000): State {
  for (const e of events) s = { ...s, ...reduceEvent(s, e, now).patch }
  return s
}
const view = (s: State, now = 1000) => stageView(s, 's1', now)
const doneCount = (s: State): string | undefined => { const v = view(s); return v ? `${v.tasks.filter((t) => t.status === 'done').length}/${v.tasks.length}` : undefined }

describe('Etappen live', () => {
  it('Fortschritt 1 -> 6: jedes tasks-Ereignis aktualisiert die Anzeige', () => {
    let s = base()
    for (let i = 0; i <= 5; i++) {
      s = feed(s, [{ type: 'tasks', runId: 'r1', tasks: stages(i) }])
      expect(doneCount(s)).toBe(`${i}/6`)
      expect(view(s)?.tasks[i].status).toBe('running')
      expect(view(s)?.finished).toBe(false)
    }
    s = feed(s, [{ type: 'tasks', runId: 'r1', tasks: stages(6) }])
    expect(doneCount(s)).toBe('6/6')
  })

  it('Laufende (success): kurz "Alle Etappen fertig", danach keine Anzeige mehr', () => {
    let s = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(6) }, { type: 'done', runId: 'r1', status: 'success', verifyGreen: true, finalMessage: '' }], 5000)
    s = { ...s, runs: [runRow('success')] }
    const v = view(s, 5000 + 100)
    expect(v?.finished).toBe(true)
    expect(stagesDoneText(v!.tasks, v!.todo)).toBe('Alle Etappen fertig')
    expect(view(s, 5000 + STAGES_LINGER_MS + 1)).toBeNull()
  })

  it('Abbruch: laufende Etappe wird abgeschlossen, Anzeige verschwindet', () => {
    let s = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(2) }, { type: 'done', runId: 'r1', status: 'aborted', verifyGreen: false, finalMessage: '' }], 5000)
    s = { ...s, runs: [runRow('aborted')] }
    expect(s.tasks.r1.some((t) => t.status === 'running')).toBe(false)
    expect(stagesDoneText(view(s, 5001)!.tasks, false)).toBe('Etappen beendet – 2/6 erledigt')
    expect(view(s, 5000 + STAGES_LINGER_MS)).toBeNull()
  })

  it('fataler Fehler beendet die Anzeige ebenso; Lauf einer anderen Sitzung schliesst seine Etappen ab', () => {
    let s = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(1) }, { type: 'error', runId: 'r1', message: 'kaputt (erfunden)', fatal: true }], 5000)
    expect(view(s, 5000 + STAGES_LINGER_MS)).toBeNull()
    s = { ...initialState, session, runs: [{ ...runRow(), runId: 'r2', sessionId: 's9' }] }
    s = feed(s, [{ type: 'tasks', runId: 'r2', tasks: stages(3) }, { type: 'done', runId: 'r2', status: 'success', verifyGreen: true, finalMessage: '' }], 7000)
    expect(s.tasksEnded.r2).toBe(7000)
    expect(s.tasks.r2.some((t) => t.status === 'running')).toBe(false)
  })

  it('alter, beendeter Lauf zeigt beim neuen Lauf ohne Etappen nichts mehr (frueher: stand ewig da)', () => {
    let s = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(6) }, { type: 'done', runId: 'r1', status: 'success', verifyGreen: true, finalMessage: '' }], 5000)
    s = { ...s, activeRunId: 'r2', runs: [runRow('success'), { ...runRow(), runId: 'r2', startedAt: 20 }] }
    expect(view(s, 60_000)).toBeNull()
  })
})

describe('Snapshot: Neuverbinden / verpasste Ereignisse', () => {
  it('App stand bei 2/6, PC ist bei 5/6 -> nach dem Snapshot 5/6', () => {
    const s0 = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(2) }])
    const s = { ...s0, ...mergeSnapshotStages(s0, { runs: [runRow()], stages: { r1: { tasks: stages(5) } }, notes: { r1: '- [x] erfunden' } }) }
    expect(doneCount(s)).toBe('5/6')
    expect(s.notes.r1).toBe('- [x] erfunden')
  })

  it('Neuverbinden mitten im Lauf ohne vorherige Ereignisse zeigt die aktuelle Etappe', () => {
    set({ ...initialState, session })
    applySnapshot({ runs: [runRow()], permissions: [], live: {}, stages: { r1: { tasks: stages(3) } } })
    expect(getState().activeRunId).toBe('r1')
    expect(doneCount(getState())).toBe('3/6')
  })

  it('Laufende verpasst (Handy schlief): Snapshot kennt den Lauf nicht mehr als laufend -> keine Anzeige, kein Spinner', () => {
    set({ ...base(), tasks: { r1: stages(2) } })
    applySnapshot({ runs: [runRow('success')], permissions: [], live: {}, stages: {} })
    const s = getState()
    expect(s.activeRunId).toBeNull()
    expect(s.tasks.r1.some((t) => t.status === 'running')).toBe(false)
    expect(view(s, 99_999)).toBeNull()
  })

  it('aelterer PC ohne stages im Snapshot: laufender Stand bleibt, beendeter Lauf wird abgeschlossen', () => {
    const s0 = feed(base(), [{ type: 'tasks', runId: 'r1', tasks: stages(2) }])
    expect(doneCount({ ...s0, ...mergeSnapshotStages(s0, { runs: [runRow()] }) })).toBe('2/6')
    const s1 = { ...s0, ...mergeSnapshotStages(s0, { runs: [runRow('success')] }), activeRunId: null, runs: [runRow('success')] }
    expect(view(s1)).toBeNull()
  })
})

describe('App wieder im Vordergrund (Resume) bei stehender Verbindung', () => {
  class FakeClient implements RemoteClient {
    state: ConnState = 'connected'
    hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
    lastError: string | null = null
    calls: string[] = []
    snap: RemoteSnapshot = { runs: [runRow()], permissions: [], live: {}, stages: { r1: { tasks: stages(5) } } }
    connect(): void { /* nichts */ }
    close(): void { /* nichts */ }
    async call<T>(ch: string): Promise<T> {
      this.calls.push(ch)
      if (ch === CH.REMOTE_SNAPSHOT) return this.snap as T
      throw new Error('nicht im Test: ' + ch)
    }
    on(): () => void { return () => undefined }
    onState(): () => void { return () => undefined }
    onReady(): () => void { return () => undefined }
  }

  beforeEach(() => { resetForTests() })

  it('holt den Snapshot und zieht die Etappen nach; doppeltes Resume -> nur eine Anfrage', async () => {
    const c = new FakeClient()
    attachClient(c)
    set({ session, activeRunId: 'r1', runs: [runRow()], tasks: { r1: stages(2) } })
    await Promise.all([resyncOnResume(), resyncOnResume()])
    expect(c.calls.filter((x) => x === CH.REMOTE_SNAPSHOT)).toHaveLength(1)
    expect(doneCount(getState())).toBe('5/6')
  })

  it('nicht verbunden -> keine Anfrage (afterConnect holt den Stand)', async () => {
    const c = new FakeClient()
    c.state = 'reconnecting'
    attachClient(c)
    await resyncOnResume()
    expect(c.calls).toEqual([])
  })
})
