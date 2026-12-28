// Welle 74: Eine Nachricht vom Handy startet hoechstens einen Auftrag (sendeId, "Neu senden"). Erfundene Daten.
import { describe, expect, it } from 'vitest'
import { SendeMerker } from '../src/main/sende-merker'

describe('Dieselbe Nachricht noch einmal', () => {
  it('gleiche sendeId: ein Start, dieselbe Antwort; ohne Kennung (alte App, PC-Fenster) wie bisher', async () => {
    let t = 0
    let n = 0
    const m = new SendeMerker<{ runId: string }>(() => t)
    const start = (): { runId: string } => ({ runId: `r${++n}` })
    const [a, b] = await Promise.all([m.einmal('x', start), m.einmal('x', start)])
    expect(a).toEqual({ runId: 'r1' })
    expect(b).toEqual({ runId: 'r1', wiederholt: true })
    expect(await m.einmal(undefined, start)).toEqual({ runId: 'r2' })
    expect(await m.einmal(undefined, start)).toEqual({ runId: 'r3' })
    t = 11 * 60_000 // nach 10 Minuten vergessen
    expect(await m.einmal('x', start)).toEqual({ runId: 'r4' })
  })
  it('Start schlug fehl: der naechste Versuch zaehlt als neu', async () => {
    const m = new SendeMerker<{ runId: string }>()
    await expect(m.einmal('x', () => { throw new Error('Modell-Server aus') })).rejects.toThrow('Modell-Server aus')
    expect(await m.einmal('x', () => ({ runId: 'r1' }))).toEqual({ runId: 'r1' })
  })
})
