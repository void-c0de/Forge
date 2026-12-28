// Welle 14 (Android-App): Steuern waehrend des Laufs (wartende Nachrichten je Lauf), Plan-Karte, "Immer erlauben in diesem
// Projekt" nur fuer Befehle. Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import { initialState, reduceEvent, withSteer, type State } from '../src/state/reducer'
import type { RunEvent, Session } from '../src/lib/types'
import { CH } from '../src/lib/types'
import { commandOfCall, looksLikePlan, planStepCount, PLAN_IMPLEMENT_TEXT } from '../src/lib/steer'
import { isHarnessMessage, splitUserContent } from '../src/lib/harness'

const session: Session = { id: 's1', title: 'T', cwd: '/p', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [], stats: null }
function base(): State {
  return { ...initialState, session, activeRunId: 'r1', runs: [{ runId: 'r1', sessionId: 's1', title: 'Lauf', status: 'running', startedAt: 0, verifyGreen: false }] }
}
function run(s: State, ...events: RunEvent[]): { s: State; fx: ReturnType<typeof reduceEvent>['effects'][] } {
  const fx = []
  for (const e of events) { const r = reduceEvent(s, e, 1000); s = { ...s, ...r.patch }; fx.push(r.effects) }
  return { s, fx }
}

describe('Welle 14: Steuern in der App', () => {
  it('pending -> Liste, injected -> weg, Nachricht erscheint als Nutzer-Text (Harness-Block unsichtbar)', () => {
    let { s } = run(base(), { type: 'steer', runId: 'r1', id: 'a', text: 'Nimm Tabs.', state: 'pending' })
    expect(s.steering.r1).toEqual([{ id: 'a', text: 'Nimm Tabs.' }])
    s = run(s, { type: 'steer', runId: 'r1', id: 'a', text: 'Nimm Tabs.', state: 'pending' }).s
    expect(s.steering.r1).toHaveLength(1)
    const content = 'Nimm Tabs.\n\n[Harness] Nachricht während des Laufs – berücksichtige sie ab jetzt.'
    s = run(s, { type: 'message', runId: 'r1', message: { role: 'user', content, createdAt: 2 } }, { type: 'steer', runId: 'r1', id: 'a', text: 'Nimm Tabs.', state: 'injected' }).s
    expect(s.steering.r1).toBeUndefined()
    const m = s.session!.messages.at(-1)!
    expect(isHarnessMessage(m)).toBe(false)
    expect(splitUserContent(m.content).text).toBe('Nimm Tabs.')
  })

  it('deferred -> Hinweis; Laufende raeumt die Liste; withSteer bleibt unveraendert bei Dubletten', () => {
    let r = run(base(), { type: 'steer', runId: 'r1', id: 'a', text: 'x', state: 'pending' }, { type: 'steer', runId: 'r1', id: 'b', text: 'y', state: 'pending' })
    expect(r.s.steering.r1).toHaveLength(2)
    r = run(r.s, { type: 'done', runId: 'r1', status: 'success', finalMessage: '', verifyGreen: true })
    expect(r.s.steering.r1).toBeUndefined()
    const d = run(r.s, { type: 'steer', runId: 'r1', id: 'a', text: 'x', state: 'deferred' })
    expect(d.fx[0].toast?.text).toContain('als neuer Auftrag')
    const st = { r1: [{ id: 'a', text: 'x' }] }
    expect(withSteer(st, 'r1', { id: 'a', text: 'x' })).toBe(st)
    expect(CH.RUN_STEER).toBe('run:steer')
  })
})

describe('Welle 14: Plan und Freigaben in der App', () => {
  it('Plan erkennt nummerierte Schritte (nicht in Code-Bloecken); Knopf-Text ohne Stichwort "Plan"', () => {
    expect(looksLikePlan('## Plan\n1. lesen\n2. schreiben')).toBe(true)
    expect(looksLikePlan('Nur eine Antwort.')).toBe(false)
    expect(looksLikePlan('```\n1. a\n2. b\n```')).toBe(false)
    expect(PLAN_IMPLEMENT_TEXT).not.toMatch(/plan/i)
  })
  it('"Immer erlauben in diesem Projekt" nur fuer Befehle', () => {
    expect(commandOfCall({ name: 'run_command', arguments: { command: ' npm  test ' } })).toBe('npm test')
    expect(commandOfCall({ name: 'run_background', arguments: { command: 'npm run dev' } })).toBe('npm run dev')
    expect(commandOfCall({ name: 'write_file', arguments: { path: 'a' } })).toBeNull()
  })
})

describe('Pruefung Welle 14 (App)', () => {
  it('mehrzeiliger Befehl: kein "Immer erlauben in diesem Projekt"', () => {
    expect(commandOfCall({ name: 'run_command', arguments: { command: 'npm test\nrm -rf erfunden' } })).toBeNull()
    expect(commandOfCall({ name: 'run_command', arguments: { command: 'npm\ttest' } })).toBe('npm test')
    expect(commandOfCall({ name: 'run_command', arguments: { command: `node -e "${'x'.repeat(600)}"` } })).toBeNull()
  })
  it('Plan-Karte wie am PC: auch Aufzaehlungs- und Checkbox-Plaene, Unterpunkte zaehlen nicht', () => {
    expect(planStepCount('- Datei lesen\n- Zeile ergänzen')).toBe(2)
    expect(planStepCount('- [ ] Anlegen\n- [ ] Prüfen')).toBe(2)
    expect(planStepCount('### Schritt 1: Lesen\n### Schritt 2: Schreiben')).toBe(2)
    expect(planStepCount('1. Ändern\n   1. Unterpunkt A\n   2. Unterpunkt B\n2. Testen')).toBe(2)
    expect(looksLikePlan('1. Nur ein Schritt\n   1. Unterpunkt')).toBe(false)
  })
})

describe('Welle 14 Teil 2: Hinweis vom PC in der App', () => {
  it('nur ein Teil der Aenderungsbloecke angenommen -> eigene Hinweiszeile (nicht "Lese-Budget")', async () => {
    const { loopNoteText } = await import('../src/state/reducer')
    expect(loopNoteText('partial', 'a.txt: 1 von 2 Änderungsblöcken übernommen')).toBe('Teilweise übernommen: a.txt: 1 von 2 Änderungsblöcken übernommen')
  })
})
