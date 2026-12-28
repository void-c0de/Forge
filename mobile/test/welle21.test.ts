// Welle 21 (Android-App): Rueckfrage mit Antwort-Auswahl - Reducer (Sheet, Push-Benachrichtigung, Aufraeumen), Antwort-Logik
// (Kopie von src/core/ask.ts), Kanaele fuer den Fernzugriff, Mock-Verbindung von Frage bis Antwort. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { initialState, reduceAskResolved, reduceEvent, type State } from '../src/state/reducer'
import type { AskQuestion, RunEvent } from '../src/lib/types'
import { CH } from '../src/lib/types'
import { askComplete, emptyAskAnswers, formatAskAnswer, setAskOther, toggleAskOption } from '../src/lib/ask'
import { loopAction, refereeChoice } from '../src/lib/ask-cards'
import { MockClient } from '../src/lib/mock'

const QS: AskQuestion[] = [
  { header: 'Speicher', question: 'Wohin speichern?', multiSelect: false, options: [{ label: 'Datei' }, { label: 'Datenbank' }] },
  { header: 'Extras', question: 'Was noch?', multiSelect: true, options: [{ label: 'Export' }, { label: 'Suche' }] }
]
function base(): State {
  return { ...initialState, activeRunId: null, runs: [{ runId: 'r9', sessionId: 'anders', title: 'Erfunden', status: 'running', startedAt: 0, verifyGreen: false }] }
}

describe('Welle 21: Rueckfrage in der App', () => {
  it('Reducer: Sheet auch fuer Laeufe anderer Sitzungen, Push mit Frage, Aufraeumen bei Antwort/Ende', () => {
    const r = reduceEvent(base(), { type: 'ask_user', runId: 'r9', askId: 'a1', questions: QS } satisfies RunEvent)
    expect(r.patch.asks).toHaveLength(1)
    expect(r.effects.notify).toMatchObject({ title: 'Forge hat eine Frage', kind: 'permission' })
    expect(r.effects.notify?.body).toContain('Wohin speichern?')
    const s = { ...base(), ...r.patch }
    expect(reduceAskResolved(s, { runId: 'r9', askId: 'a1' }).asks).toEqual([])
    expect(reduceEvent(s, { type: 'done', runId: 'r9', status: 'success', finalMessage: '', verifyGreen: true }).patch.asks).toEqual([])
  })

  it('Auswahl-Logik wie am PC: Einzel ersetzt, Mehrfach schaltet, Sonstiges, Antwort-Text', () => {
    const a = emptyAskAnswers(QS)
    a[0] = toggleAskOption(QS[0], toggleAskOption(QS[0], a[0], 0), 1)
    a[1] = setAskOther(QS[1], toggleAskOption(QS[1], a[1], 1), 'Teilen')
    expect(askComplete(QS, a)).toBe(true)
    expect(formatAskAnswer(QS, a)).toContain('Frage 1 (Speicher): Datenbank\nFrage 2 (Extras): Suche; Sonstiges: Teilen')
    expect(refereeChoice([{ selected: [0] }]).choice).toBe('code')
    expect(loopAction([{ selected: [], other: 'anders herum' }])).toEqual({ kind: 'text', text: 'anders herum' })
  })

  it('Kanaele und Mock-Verbindung: Frage kommt, Antwort ueber ask:reply, ask:resolved schliesst', async () => {
    expect(CH.ASK_REPLY).toBe('ask:reply')
    expect(CH.ASK_RESOLVED).toBe('ask:resolved')
    const c = new MockClient()
    const events: RunEvent[] = []
    const resolved: unknown[] = []
    c.on(CH.RUN_EVENT, (e) => events.push(e as RunEvent))
    c.on(CH.ASK_RESOLVED, (p) => resolved.push(p))
    const { runId } = await c.call<{ runId: string }>(CH.RUN_START, { sessionId: 's1', userInput: 'Bitte mit Rückfrage' })
    const t0 = Date.now()
    while (!events.some((e) => e.type === 'ask_user')) {
      if (Date.now() - t0 > 8000) throw new Error('Zeitueberschreitung im Test')
      await new Promise((r) => setTimeout(r, 20))
    }
    const ask = events.find((e) => e.type === 'ask_user') as Extract<RunEvent, { type: 'ask_user' }>
    expect(ask.runId).toBe(runId)
    expect(await c.call(CH.ASK_REPLY, { runId, askId: 'falsch', answers: [] })).toBe(false)
    expect(await c.call(CH.ASK_REPLY, { runId, askId: ask.askId, answers: [{ selected: [0] }, { selected: [1] }] })).toBe(true)
    expect(resolved).toEqual([{ runId, askId: ask.askId }])
    c.call(CH.RUN_ABORT, runId).catch(() => undefined)
  }, 15000)
})
