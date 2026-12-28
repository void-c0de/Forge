// Welle 30 (App): Wartezeile in Phasen wie am PC - "Wartet auf: <Halter>" mit Frage "Prüfung pausieren und weiterarbeiten?",
// "Modell wird geladen (llama-swap)", "Server rechnet noch an einem anderen Auftrag", Untertitel mit der Dauer je Phase. Meldungen
// vor der Lauf-ID werden gemerkt. Reiner Reducer + statisches Rendern, nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { initialState, reduceEvent, type State } from '../src/state/reducer'
import type { RunEvent } from '../src/lib/types'
import { warteSatz } from '../src/state/verlauf'
import { CH } from '../src/lib/types'

const apply = (s: State, e: RunEvent, now: number): State => ({ ...s, ...reduceEvent(s, e, now).patch })

describe('Welle 30: Wartezeile in der App', () => {
  it('Reducer: Phasen des aktiven Laufs, Untertitel-Marken, erstes Token schliesst; Meldungen vor der Lauf-ID werden gemerkt', () => {
    let s: State = { ...initialState, activeRunId: null }
    s = apply(s, { type: 'wait_progress', runId: 'r1', phase: 'gpu_wait', holder: 'Prüfer', detail: 'den unabhängigen Prüfer', preemptible: true, ask: true }, 1000)
    expect(s.waitEarly?.runId).toBe('r1')
    expect(s.waitProgress).toBeNull()
    s = { ...s, activeRunId: 'r1', waitProgress: s.waitEarly!.progress, waitMarks: s.waitEarly!.marks, waitEarly: null }
    s = apply(s, { type: 'wait_progress', runId: 'r1', phase: 'model_loading' }, 9000)
    expect(s.waitProgress).toMatchObject({ phase: 'model_loading', at: 9000 })
    expect(s.waitMarks.map((m) => [m.phase, m.end])).toEqual([['gpu_wait', 9000], ['model_loading', undefined]])
    s = apply(s, { type: 'token', runId: 'r1', text: 'Hallo', channel: 'content' }, 20_000)
    expect(s.waitProgress).toBeNull()
    expect(s.waitMarks.every((m) => m.end !== undefined)).toBe(true)
    // fremder Lauf, waehrend einer aktiv ist: nichts
    const before = s
    s = apply(s, { type: 'wait_progress', runId: 'anders', phase: 'prep' }, 21_000)
    expect(s.waitProgress).toBe(before.waitProgress)
  })

  it('Warten in Klartext: was es ist, wie weit, neue Token', () => {
    expect(warteSatz({ phase: 'gpu_wait', holder: 'Prüfer', detail: 'den unabhängigen Prüfer', at: 0 })).toBe('Wartet auf den unabhängigen Prüfer')
    expect(warteSatz({ phase: 'server_busy', processed: 4000, at: 0 })).toBe('Der Modell-Server rechnet noch an etwas anderem, 4,0k Token gelesen')
    expect(warteSatz({ phase: 'prompt', processed: 500, total: 1000, at: 0 })).toBe('Liest den Verlauf, 50 %')
    expect(warteSatz(null)).toBeUndefined()
    expect(CH.RUN_GPU_YIELD).toBe('run:gpuYield')
  })
})
