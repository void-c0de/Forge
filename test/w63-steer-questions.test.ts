// Welle 63: Zwischenfragen waehrend eines laufenden Auftrags - Modell antwortet kurz im normalen Text
// und bleibt im selben Schritt im laufenden Flow (mit Anker auf den letzten Arbeitsschritt).
import { describe, it, expect } from 'vitest'
import { isSteerQuestion, isSteerMessage, steerMessage } from '@core/agent'
import { HARNESS_STEER_NOTE, HARNESS_STEER_QUESTION_NOTE, HARNESS_STEER_PREFIX } from '@core/types'

describe('Welle 63: Zwischenfragen im Lauf (Steer-Flow)', () => {
  it('erkennt Zwischenfragen zuverlaessig und trennt sie von reinen Arbeits-Anweisungen', () => {
    expect(isSteerQuestion('Warum nutzt du hier Map statt Set?')).toBe(true)
    expect(isSteerQuestion('was machst du gerade')).toBe(true)
    expect(isSteerQuestion('Kannst du kurz erklaeren wo der Fehler lag')).toBe(true)
    expect(isSteerQuestion('Why did that test fail')).toBe(true)

    expect(isSteerQuestion('Lege bitte auch b.txt an.')).toBe(false)
    expect(isSteerQuestion('Keine Erklärung, schreib direkt.')).toBe(false)
    expect(isSteerQuestion('Nimm bitte Tabs statt Leerzeichen.')).toBe(false)
  })

  it('steerMessage gibt bei Zwischenfragen den Antwort+Flow-Hinweis samt letztem Schritt mit', () => {
    const q = steerMessage({ id: 'q1', text: 'Was änderst du da genau?' }, 'edit_file src/core/agent.ts')
    expect(isSteerMessage(q.content)).toBe(true)
    expect(q.content).toContain(HARNESS_STEER_PREFIX)
    expect(q.content).toContain(HARNESS_STEER_QUESTION_NOTE)
    expect(q.content).toContain('Laufender Stand: edit_file src/core/agent.ts')
  })

  it('steerMessage nutzt bei reinen Anweisungen weiter HARNESS_STEER_NOTE', () => {
    const cmd = steerMessage({ id: 'c1', text: 'Lege bitte auch b.txt an.' }, 'read_file a.txt')
    expect(cmd.content).toBe(`Lege bitte auch b.txt an.\n\n${HARNESS_STEER_NOTE}`)
  })
})
