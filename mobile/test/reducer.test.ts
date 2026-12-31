import { describe, it, expect } from 'vitest'
import { initialState, reduceEvent, reducePermissionResolved, appendMessage, type State } from '../src/state/reducer'
import type { MemoryPoint, RunEvent, Session } from '../src/lib/types'

const session: Session = { id: 's1', title: 'T', cwd: 'C:\\p', mode: 'auto', model: 'm', createdAt: 0, updatedAt: 0, messages: [], stats: null }
function base(): State {
  return { ...initialState, session, activeRunId: 'r1', runs: [{ runId: 'r1', sessionId: 's1', title: 'Lauf', status: 'running', startedAt: 0, verifyGreen: false }] }
}
function run(s: State, ...events: RunEvent[]): { s: State; fx: ReturnType<typeof reduceEvent>['effects'][] } {
  const fx = []
  for (const e of events) { const r = reduceEvent(s, e, 1000); s = { ...s, ...r.patch }; fx.push(r.effects) }
  return { s, fx }
}

describe('reduceEvent', () => {
  it('Tokens sammeln, Nachricht beendet das Streaming', () => {
    const { s } = run(base(),
      { type: 'message', runId: 'r1', message: { role: 'user', content: 'Hallo', createdAt: 1 } },
      { type: 'token', runId: 'r1', text: 'Den', channel: 'reasoning' },
      { type: 'token', runId: 'r1', text: 'Hal', channel: 'content' },
      { type: 'token', runId: 'r1', text: 'lo!', channel: 'content' })
    expect(s.liveContent).toBe('Hallo!')
    expect(s.liveReasoning).toBe('Den')
    expect(s.waitSince).toBeNull()
    const r = run(s, { type: 'message', runId: 'r1', message: { role: 'assistant', content: 'Hallo!', createdAt: 2 } }).s
    expect(r.liveContent).toBe('')
    expect(r.session?.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('Welle 75: mitten im Schritt unterbrochen - die eingespeiste Nachricht raeumt den halben Schritt weg', () => {
    const { s } = run(base(),
      { type: 'token', runId: 'r1', text: 'Alter Gedanke', channel: 'reasoning' },
      { type: 'tool_pending', runId: 'r1', index: 0, name: 'propose_verify', path: 'node --check erfunden.js' },
      { type: 'message', runId: 'r1', message: { role: 'user', content: 'Halt, erst erklären.', createdAt: 3 } })
    expect(s.liveStep).toBeNull()
    expect(s.liveReasoning).toBe('')
    expect(s.waitSince).toBe(1000)
  })

  it('eigene Nutzer-Nachricht nicht doppelt', () => {
    const s0 = { ...base(), session: appendMessage(session, { role: 'user', content: 'x', createdAt: 1 }) }
    const { s } = run(s0, { type: 'message', runId: 'r1', message: { role: 'user', content: 'x', createdAt: 2 } })
    expect(s.session?.messages).toHaveLength(1)
    expect(s.waitSince).toBe(1000)
  })

  it('Tool-Ablauf: pending -> call -> result (abgelehnt)', () => {
    const { s } = run(base(),
      { type: 'tool_pending', runId: 'r1', index: 0, name: 'write_file', path: 'a.ts' },
      { type: 'tool_call', runId: 'r1', call: { id: 'c1', name: 'write_file', arguments: { path: 'a.ts' } } },
      { type: 'tool_result', runId: 'r1', callId: 'c1', name: 'write_file', ok: false, output: 'Vom Benutzer abgelehnt.', durationMs: 3 })
    expect(s.liveStep).toEqual({ name: 'write_file', path: 'a.ts' })
    expect(s.toolMeta.c1.status).toBe('denied')
    expect(s.session?.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'c1' })
    expect(s.waitSince).toBe(1000)
  })

  it('Freigabe: Anfrage sammelt, Benachrichtigung, resolved entfernt', () => {
    const { s, fx } = run(base(), { type: 'permission_request', runId: 'r1', call: { id: 'c9', name: 'run_command', arguments: { command: 'npm test' } } })
    expect(s.permissions).toHaveLength(1)
    expect(fx[0].notify?.kind).toBe('permission')
    expect(fx[0].notify?.body).toContain('npm test')
    // doppelte Anfrage (z. B. nach Snapshot) ignorieren
    expect(run(s, { type: 'permission_request', runId: 'r1', call: { id: 'c9', name: 'run_command', arguments: {} } }).s.permissions).toHaveLength(1)
    expect(reducePermissionResolved(s, { runId: 'r1', callId: 'c9' }).permissions).toHaveLength(0)
  })

  it('tasks, loop_guard, syntax_check, context_stats', () => {
    const { s } = run(base(),
      { type: 'tasks', runId: 'r1', tasks: [{ id: 't1', title: 'A', files: [], status: 'running' }] },
      { type: 'loop_guard', runId: 'r1', kind: 'reread', detail: 'a.ts zweimal' },
      { type: 'syntax_check', runId: 'r1', path: 'a.ts', ok: true, output: '', durationMs: 5 },
      { type: 'context_stats', runId: 'r1', stats: { contextWindow: 100, usedTokens: 40, usedPct: 40, lastPromptTokens: 1, lastCompletionTokens: 1, tokensPerSecond: 1, lastResponseMs: 1, compressThresholdPct: 80 } })
    expect(s.tasks.r1[0].status).toBe('running')
    expect(s.loopNotes.r1[0].detail).toBe('a.ts zweimal')
    expect(s.syntaxNotes.r1[0].ok).toBe(true)
    expect(s.session?.stats?.usedPct).toBe(40)
  })

  it('done: Rest-Stream sichern, Etappen auf failed, Effekte', () => {
    const s0 = { ...base(), liveContent: 'Teilantwort', tasks: { r1: [{ id: 't1', title: 'A', files: [], status: 'running' as const }] } }
    const { s, fx } = run(s0, { type: 'done', runId: 'r1', status: 'aborted', finalMessage: '', verifyGreen: false })
    expect(s.activeRunId).toBeNull()
    expect(s.session?.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Teilantwort' })
    expect(s.tasks.r1[0].status).toBe('failed')
    expect(fx[0]).toMatchObject({ reloadSession: 's1', refreshSessions: true })
    expect(fx[0].flushQueue).toBeUndefined() // Welle 79: angehalten heißt anhalten
    expect(run(s0, { type: 'done', runId: 'r1', status: 'success', finalMessage: '', verifyGreen: true }).fx[0]).toMatchObject({ reloadSession: 's1', flushQueue: 's1' })
    expect(fx[0].notify?.title).toBe('Auftrag angehalten')
  })

  it('fremder Lauf: nur Sitzungsliste neu laden + Benachrichtigung', () => {
    const { s, fx } = run(base(),
      { type: 'token', runId: 'x', text: 'nope', channel: 'content' },
      { type: 'done', runId: 'x', status: 'success', finalMessage: '', verifyGreen: true })
    expect(s.liveContent).toBe('')
    expect(s.activeRunId).toBe('r1')
    expect(fx[1].refreshSessions).toBe(true)
    expect(fx[1].notify?.title).toBe('Auftrag fertig')
  })

  it('fataler Fehler beendet den Lauf', () => {
    const { s, fx } = run(base(), { type: 'error', runId: 'r1', message: 'Server weg', fatal: true })
    expect(s.activeRunId).toBeNull()
    expect(fx[0].toast?.kind).toBe('error')
  })
})

describe('Nachtrag App: verify neutral, Notizblock, Waechter-Texte, Cache', () => {
  it('verify ohne Pruefbefehl ist neutral (nicht rot) und fragt nichts (der PC findet den Prüfbefehl selbst)', () => {
    const { fx } = run(base(), { type: 'verify_result', runId: 'r1', ok: true, command: '', output: '', durationMs: 5, attempt: 1, neutral: true })
    expect(fx[0].toast).toBeUndefined() // Welle 74: geprueft wird still
    expect(fx[0]).toEqual({})
    const red = run(base(), { type: 'verify_result', runId: 'r1', ok: false, command: 'npm test', output: '', durationMs: 5, attempt: 2 })
    expect(red.fx[0].toast).toBeUndefined()
  })
  it('notes landet im Zustand, auch fuer fremde Laeufe', () => {
    const { s } = run(base(), { type: 'notes', runId: 'r1', text: 'Zeile 1\nZeile 2' }, { type: 'notes', runId: 'rX', text: 'anders' })
    expect(s.notes).toEqual({ r1: 'Zeile 1\nZeile 2', rX: 'anders' })
  })
  it('eigene Texte je Waechter-Art', async () => {
    const { loopNoteText, loopNoteTone, cacheLine } = await import('../src/state/reducer')
    expect(loopNoteText('critic', 'Rand fehlt')).toBe('Kritiker-Runde: Rand fehlt')
    expect(loopNoteText('reflection', '')).toMatch(/^Reflexion/)
    expect(loopNoteText('effort', 'schwer')).toBe('Denkweise: schwer')
    expect(loopNoteText('reread', '')).toMatch(/^Schleifen-Wächter/)
    expect(loopNoteTone('critic')).toBe('info')
    expect(loopNoteTone('reread')).toBe('warn')
    expect(cacheLine({ cacheTokens: 9000, promptEvalTokens: 1000, cacheHitPct: 90 })).toBe('90 % aus dem Cache (9.0k wiederverwendet, 1.0k neu)')
    expect(cacheLine({})).toBeNull()
  })
})

describe('Welle 13c: Endgrund, "Weiter", Zeitlimit, Todo-Liste', () => {
  it('done incomplete mit Grund: Karte mit dem Grund fuer die Sitzung, Benachrichtigung mit Grund', async () => {
    const { runEndToast } = await import('../src/state/reducer')
    const { s, fx } = run(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'round_limit', canContinue: true })
    expect(fx[0].toast).toBeUndefined() // der Satz steht in der Karte „Noch nicht fertig“, nicht zusaetzlich als Hinweis
    expect(runEndToast('round_limit')).toBe('Forge hat sehr viele Schritte gebraucht und angehalten.')
    expect(fx[0].notify?.title).toContain('sehr viele Schritte')
    expect(s.continueOffer.s1).toEqual({ runId: 'r1', message: runEndToast('round_limit') })
    // ohne canContinue (z. B. Werkzeuge trotz Frage) keine Karte, Toast trotzdem je Grund
    const t = run(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'tools_refused' })
    expect(t.s.continueOffer).toEqual({})
    expect(t.fx[0].toast?.text).toContain('obwohl eines deiner Stichwörter sie für diesen Auftrag sperrt')
    // alter PC ohne Grund: bisheriger Text
    expect(run(base(), { type: 'done', runId: 'r1', status: 'incomplete', finalMessage: 'x', verifyGreen: false }).fx[0].toast?.text).toBe('Auftrag beendet, aber die Prüfung war nicht grün.')
  })
  it('Antwort brach nach dem Einlesen ab (error canContinue): Karte "Weiter" auch fuer Laeufe anderer Sitzungen', () => {
    const { s } = run(base(), { type: 'error', runId: 'r1', message: 'Verbindung weg. Mit „Weiter“ …', fatal: true, canContinue: true })
    expect(s.continueOffer.s1?.message).toContain('Verbindung weg')
    const other: State = { ...base(), runs: [...base().runs, { runId: 'r2', sessionId: 's2', title: 'B', status: 'running', startedAt: 0, verifyGreen: false }] }
    const o = run(other, { type: 'done', runId: 'r2', status: 'incomplete', finalMessage: '', verifyGreen: false, reason: 'stage_failed', canContinue: true })
    expect(o.s.continueOffer.s2).toBeTruthy()
    expect(o.s.continueOffer.s1).toBeUndefined()
  })
  it('Pruefung 13c: ein spaeteres Laufende derselben Sitzung (z. B. am PC fortgesetzt) nimmt das alte "Weiter"-Angebot zurueck', () => {
    const s0: State = { ...base(), continueOffer: { s1: { runId: 'r0', message: 'Rundenlimit erreicht' } } }
    const ok = run(s0, { type: 'done', runId: 'r1', status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    expect(ok.s.continueOffer.s1).toBeUndefined()
    // Laeufe anderer Sitzungen lassen das Angebot stehen
    const other: State = { ...s0, runs: [...s0.runs, { runId: 'r2', sessionId: 's2', title: 'B', status: 'running', startedAt: 0, verifyGreen: false }] }
    expect(run(other, { type: 'done', runId: 'r2', status: 'success', finalMessage: '', verifyGreen: true }).s.continueOffer.s1).toBeTruthy()
  })
  it('verify mit Zeitlimit ist kein Rot', () => {
    const { fx } = run(base(), { type: 'verify_result', runId: 'r1', ok: false, command: 'npm test', output: 'VERIFY ZEITLIMIT (nach 600 s)', durationMs: 600000, attempt: 1, timeout: true })
    expect(fx[0].toast).toBeUndefined() // steht im Schritt und in der Endzeile: "Prüfung nicht fertig geworden"
  })
  it('Todo-Liste: Event mit todo=true, laufende Punkte bleiben am Ende offen (nicht fehlgeschlagen); neue Waechter-Texte', async () => {
    const { loopNoteText, loopNoteTone } = await import('../src/state/reducer')
    const { s } = run(base(),
      { type: 'tasks', runId: 'r1', tasks: [{ id: 't1', title: 'A', files: [], status: 'running' }], todo: true },
      { type: 'done', runId: 'r1', status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    expect(s.todoRuns.r1).toBe(true)
    expect(s.tasks.r1[0].status).toBe('open')
    expect(loopNoteText('nudge', 'Hinweis 1/3')).toBe('Kein Tool-Call: Hinweis an das Modell – Hinweis 1/3')
    expect(loopNoteText('todo', 't1 A')).toContain('Offene Punkte')
    expect(loopNoteTone('nudge')).toBe('warn')
  })
})

describe('Welle 85: „Erinnert“ sammelt sich', () => {
  it('mehrere gelesene Einträge in einem Auftrag stehen alle da, jeder einmal, die Token zusammengezählt', () => {
    const punkt = (id: string, title: string): MemoryPoint => ({ id, title, body: '', tags: [], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 0 })
    let s = base()
    for (const [p, tokens] of [[punkt('aaaa0001', 'Erster Eintrag'), 40], [punkt('bbbb0002', 'Zweiter Eintrag'), 60], [punkt('aaaa0001', 'Erster Eintrag'), 40]] as const) {
      s = { ...s, ...reduceEvent(s, { type: 'memory_applied', runId: 'r1', points: [p], tokens }).patch }
    }
    expect(s.erinnert['r1']).toEqual({ refs: [{ id: 'aaaa0001', title: 'Erster Eintrag' }, { id: 'bbbb0002', title: 'Zweiter Eintrag' }], tokens: 140 })
  })
})
