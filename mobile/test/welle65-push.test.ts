// Welle 65: Push-Benachrichtigungen auf Android (wenn Forge fragt, mit dir redet oder fertig ist + sessionId fuer Tap-to-Open).
import { describe, it, expect } from 'vitest'
import { assistantNotifyPreview, initialState, reduceEvent } from '../src/state/reducer'
import type { RunSummary } from '../src/lib/types'

const run: RunSummary = { runId: 'r1', sessionId: 's1', status: 'running', mode: 'auto', startedAt: 1, title: 'Login-Fix', verifyGreen: false }

describe('Welle 65: Mobile Push-Benachrichtigungen', () => {
  it('assistantNotifyPreview bereinigt Markdown/Code/Titel-Tags und ueberspringt reine Fertig-Karten', () => {
    expect(assistantNotifyPreview('<titel>Test</titel>Ich habe den Fehler in `app.ts` gefunden!')).toBe('Ich habe den Fehler in app.ts gefunden!')
    expect(assistantNotifyPreview('## Fertig\n- Geändert: a.ts\n- Prüfbefehl: npm test → grün')).toBe('')
    expect(assistantNotifyPreview('[Harness] interner Hinweis')).toBe('')
    expect(assistantNotifyPreview('')).toBe('')
  })

  it('loest Push mit sessionId aus, wenn das Modell echten Text an den Benutzer schreibt', () => {
    const s = { ...initialState, runs: [run], sessions: [{ id: 's1', title: 'Login-Fix', cwd: '/proj', mode: 'auto' as const, model: 'qwen4', updatedAt: 1, messageCount: 1 }] }
    const { effects } = reduceEvent(s, {
      type: 'message',
      runId: 'r1',
      message: { role: 'assistant', content: 'Ich prüfe gerade die Token-Logik und passe sie direkt an.', createdAt: 2 }
    })
    expect(effects.notify).toEqual({
      title: 'Forge (Login-Fix)',
      body: 'Ich prüfe gerade die Token-Logik und passe sie direkt an.',
      kind: 'message',
      sessionId: 's1'
    })
  })

  it('haengt sessionId an permission_request, ask_user und done fuer Tap-to-Open an', () => {
    const s = { ...initialState, runs: [run] }
    const perm = reduceEvent(s, {
      type: 'permission_request',
      runId: 'r1',
      call: { id: 'c1', name: 'run_command', arguments: { command: 'npm test' } }
    })
    expect(perm.effects.notify?.sessionId).toBe('s1')

    const ask = reduceEvent(s, {
      type: 'ask_user',
      runId: 'r1',
      askId: 'a1',
      questions: [{ header: 'Stil', question: 'Welche Farbe?', multiSelect: false, options: [{ label: 'Blau' }, { label: 'Grün' }] }]
    })
    expect(ask.effects.notify?.sessionId).toBe('s1')

    const done = reduceEvent(s, {
      type: 'done',
      runId: 'r1',
      status: 'success',
      finalMessage: 'Fertig',
      verifyGreen: true
    })
    expect(done.effects.notify?.sessionId).toBe('s1')
  })
})
