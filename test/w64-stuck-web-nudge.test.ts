// Welle 64: Einmaliger Feststeck-Web-Stupser mitten im Lauf (auch ohne verify).
import { describe, it, expect } from 'vitest'
import { stuckWebNudge, HARNESS_STUCK_WEB_PREFIX } from '@core/verify/web-assist'

describe('Welle 64: Feststeck-Web-Stupser (stuckWebNudge)', () => {
  it('stupst nach >= 2 fehlgeschlagenen run_command-Aufrufen an', () => {
    expect(stuckWebNudge({ enabled: true, alreadyNudged: false, webUsed: false, cmdFailStreak: 1, loopHint: false, roundsWithoutProgress: 2 })).toBe('')
    const msg = stuckWebNudge({ enabled: true, alreadyNudged: false, webUsed: false, cmdFailStreak: 2, loopHint: false, roundsWithoutProgress: 2 })
    expect(msg).toContain(HARNESS_STUCK_WEB_PREFIX)
    expect(msg).toContain('2× Befehlsfehler')
    expect(msg).toContain('web_search')
    expect(msg).toContain('GitHub Issues')
  })

  it('stupst bei Schleifen-Bremse-Hinweis oder >= 6 Runden ohne Fortschritt an', () => {
    const loop = stuckWebNudge({ enabled: true, alreadyNudged: false, webUsed: false, cmdFailStreak: 0, loopHint: true, roundsWithoutProgress: 3 })
    expect(loop).toContain('Wiederholung erkannt')

    const long = stuckWebNudge({ enabled: true, alreadyNudged: false, webUsed: false, cmdFailStreak: 0, loopHint: false, roundsWithoutProgress: 6 })
    expect(long).toContain('6 Runden')
  })

  it('spamt nie: hoechstens 1x pro Lauf, gar nicht wenn web_search schon genutzt oder aus', () => {
    expect(stuckWebNudge({ enabled: true, alreadyNudged: true, webUsed: false, cmdFailStreak: 4, loopHint: true, roundsWithoutProgress: 10 })).toBe('')
    expect(stuckWebNudge({ enabled: true, alreadyNudged: false, webUsed: true, cmdFailStreak: 4, loopHint: true, roundsWithoutProgress: 10 })).toBe('')
    expect(stuckWebNudge({ enabled: false, alreadyNudged: false, webUsed: false, cmdFailStreak: 4, loopHint: true, roundsWithoutProgress: 10 })).toBe('')
  })
})
