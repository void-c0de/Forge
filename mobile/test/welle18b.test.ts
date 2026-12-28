// Welle 18b (Android-App): Schleifen-Bremse - Karte "Schleife erkannt" (Weiter / Anders versuchen / Stopp), gleiche rote Schritte als
// "N× derselbe Befehl (rot)" (aufklappbar), Endgrund/Hinweiszeile 'loop'. Nur erfundene Testdaten; der PC ist eine Attrappe.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined, loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-18b' }))

import { initialState, reduceEvent, loopNoteText, loopNoteTone, runEndToast, type State } from '../src/state/reducer'
import { attachClient, getState, resetForTests, set, retryDifferent, stopAfterLoop, continueRun } from '../src/state/store'
import { gruppenSatz, schrittErgebnis, stuecke } from '../src/lib/stuecke'
import { LOOP_RETRY_TEXT, groupRepeatedCalls, repeatLabel, callSignature, similarCall } from '../src/lib/loop'
import { CH, type ChatMessage, type RunEvent, type Session, type ToolCall } from '../src/lib/types'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'

const session: Session = { id: 's1', title: 'T', cwd: '/p', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [], stats: null }
function base(): State {
  return { ...initialState, session, activeRunId: 'r1', runs: [{ runId: 'r1', sessionId: 's1', title: 'Lauf', status: 'running', startedAt: 0, verifyGreen: false }] }
}
const SED1 = "sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp && g++ -o /tmp/t_core /tmp/t_core.cpp && /tmp/t_core"
const SED2 = "sed -i 's/0x0708/0x0807/' /tmp/t_core.cpp && g++ -o /tmp/t_core /tmp/t_core.cpp && /tmp/t_core"
const call = (id: string, command: string): ToolCall => ({ id, name: 'run_command', arguments: { command } })
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** PC-Attrappe: zeichnet Aufrufe auf, RUN_START liefert eine Lauf-ID. */
class FakePc implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  calls: { ch: string; args: unknown[] }[] = []
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    this.calls.push({ ch, args })
    if (ch === CH.RUN_START) return { runId: 'r-neu' } as T
    if (ch === CH.RUN_LIST) return [] as T
    return undefined as T
  }
  on(): () => void { return () => undefined }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
}

beforeEach(() => resetForTests())

describe('Welle 18b: Endgrund "Schleife erkannt"', () => {
  it('done mit Grund loop -> Angebot mit loop und Benachrichtigung, kein zweiter Hinweis; anderer Grund unveraendert', () => {
    const r = reduceEvent(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: '', verifyGreen: false, reason: 'loop', canContinue: true })
    expect(r.patch.continueOffer?.s1).toEqual({ runId: 'r1', message: runEndToast('loop'), loop: true })
    expect(r.effects.toast).toBeUndefined() // der Satz steht in der Karte
    expect(r.effects.notify?.title).toContain('Mehrmals kam fast dasselbe, ohne Fortschritt.')
    const other = reduceEvent(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: '', verifyGreen: false, reason: 'round_limit', canContinue: true })
    expect(other.patch.continueOffer?.s1).toEqual({ runId: 'r1', message: runEndToast('round_limit') })
  })

  it('Hinweiszeile der Bremse (Warnung)', () => {
    const r = reduceEvent(base(), { type: 'loop_guard', runId: 'r1', kind: 'loop', detail: '3× fast derselbe fehlgeschlagene Schritt: sed -i …' } as RunEvent)
    expect(r.patch.loopNotes?.r1?.[0].kind).toBe('loop')
    expect(loopNoteText('loop', '3× fast derselbe fehlgeschlagene Schritt: sed -i …')).toBe('Schleifen-Bremse: 3× fast derselbe fehlgeschlagene Schritt: sed -i …')
    expect(loopNoteTone('loop')).toBe('warn')
  })


  it('"Anders versuchen" schickt den festen Text an den PC, "Weiter" schickt "weiter", "Stopp" nichts', async () => {
    const pc = new FakePc()
    attachClient(pc, { pcName: 'BEISPIEL-PC' })
    set({ session, activeRunId: null, continueOffer: { s1: { runId: 'r1', message: 'x', loop: true } } })
    await retryDifferent('s1')
    expect(getState().continueOffer.s1).toBeUndefined()
    expect(pc.calls.find((c) => c.ch === CH.RUN_START)?.args[0]).toMatchObject({ sessionId: 's1', userInput: LOOP_RETRY_TEXT })
    set({ activeRunId: null, continueOffer: { s1: { runId: 'r1', message: 'x', loop: true } } })
    await continueRun('s1')
    expect(pc.calls.filter((c) => c.ch === CH.RUN_START).at(-1)?.args[0]).toMatchObject({ userInput: 'weiter' })
    set({ activeRunId: null, continueOffer: { s1: { runId: 'r1', message: 'x', loop: true } } })
    const n = pc.calls.length
    stopAfterLoop('s1')
    expect(getState().continueOffer.s1).toBeUndefined()
    expect(pc.calls.length).toBe(n)
  })
})

describe('Welle 18b: "N× derselbe Befehl (rot)" in der App', () => {
  it('Gruppen: gleiche rote Schritte hintereinander, verschiedene bleiben einzeln', () => {
    // Welle 20: nur wirklich identische Befehle (Leerraum egal) werden zusammengefasst; SED1/SED2 sind verschiedene Schritte
    const calls = [call('a', 'ls'), call('b', SED1), call('c', SED1.replace(' && ', '   && ')), call('d', SED1), call('e', 'node anderes.js'), call('f', SED2), call('g', SED1)]
    const red = new Set(['b', 'c', 'd', 'e', 'f', 'g'])
    expect(groupRepeatedCalls(calls, (c) => red.has(c.id)).map((r) => [r.repeated, r.calls.map((c) => c.id).join('')])).toEqual([[false, 'a'], [true, 'bcd'], [false, 'e'], [false, 'f'], [false, 'g']])
    expect(similarCall(callSignature('run_command', { command: SED1 }), callSignature('run_command', { command: SED2 }))).toBe(true)
    expect(repeatLabel(6, 'run_command')).toBe('6× derselbe Befehl (rot)')
  })

  it('Schrittgruppe: Zusammenfassung nennt die Wiederholung', () => {
    const calls = [call('c1', SED1), call('c2', SED1), call('c3', SED1), call('c4', SED1), call('c5', SED1), call('c6', SED1)]
    const results = new Map<string, ChatMessage>(calls.map((c) => [c.id, { role: 'tool', content: 'exit 134 in 9ms\nAssertion failed', toolCallId: c.id, ok: false, createdAt: 1 }]))
    const gruppe = (cs: ToolCall[], r: Map<string, ChatMessage>) => { const g = stuecke({ messages: [{ role: 'user', content: 'x', createdAt: 1 }, { role: 'assistant', content: '', createdAt: 1, toolCalls: cs }, ...r.values()] }).find((x) => x.art === 'gruppe'); return g?.art === 'gruppe' ? g.schritte : [] }
    const g = gruppe(calls, results)
    expect(g).toHaveLength(1) // eine Zeile statt sechs
    expect(schrittErgebnis(g[0]!).text).toContain('6× derselbe Befehl')
    expect(gruppenSatz(g).text).toBe('6 Befehle ausgeführt (6 fehlgeschlagen)')
    // Welle 20: verschiedene sed-Korrekturen (echter Fortschritt) werden nicht zusammengefasst
    const diff = [call('d1', SED1), call('d2', SED2), call('d3', SED1)]
    const r2 = new Map<string, ChatMessage>(diff.map((c) => [c.id, { role: 'tool', content: 'exit 134 in 9ms\nAssertion failed', toolCallId: c.id, ok: false, createdAt: 1 }]))
    expect(gruppe(diff, r2)).toHaveLength(3)
  })
})
