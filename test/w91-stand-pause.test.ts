// Welle 91: Hat ein Ordner ohne Repository die Grenzen gerissen (zu viele Dateien, zu groß) oder die Zeit überschritten, merkt Forge
// sich das je Ordner und geht ihn nicht vor jedem Auftrag neu durch. Die Frist wächst (10 Minuten, dann doppelt, höchstens 6 Stunden);
// kam beim Aufnehmen in Teilen etwas dazu, gibt es keine Frist - der nächste Auftrag macht dort weiter.
// Nur erfundene Testdaten, kein Netz, kein Modell.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { ablageBaum, ablageOrt, pauseLesen, pauseMerken, type AblageLauf } from '../src/core/git/ablage'
import { beginOhneRepo } from '../src/core/git/checkpoint'
import { ABLAGE_PAUSE_MAX_MS, ABLAGE_PAUSE_MS } from '../src/core/types'
import { ohneStandText } from '../src/renderer/src/components/ChangesPanel'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

const alle: string[] = []
const temp = (name: string): string => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `forge-w91-pause-${name}-`)))
  alle.push(d)
  return d
}
afterAll(() => { for (const d of alle) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } } })
const dateien = (dir: string, wie: number): void => { for (let i = 0; i < wie; i++) writeFileSync(join(dir, `datei-${i}.txt`), `Inhalt ${i}\n`) }
const KLEIN = { dateien: 5, bytes: 1024 * 1024, dateiBytes: 1024 * 1024 }
const MIN = 60_000

describe('Welle 91: Frist nach „kein Stand“ (ohne git prüfbar)', () => {
  it('zu viele Dateien: 10 Minuten, dann doppelt so lange, höchstens 6 Stunden; nach der Frist wird neu versucht', () => {
    const ablage = temp('frist')
    const t0 = 1_700_000_000_000
    expect(pauseLesen(ablage, t0)).toBeNull()
    pauseMerken(ablage, 'zu-viele', false, t0)
    expect(pauseLesen(ablage, t0 + 1)).toEqual({ grund: 'zu-viele', neuAb: t0 + ABLAGE_PAUSE_MS })
    expect(pauseLesen(ablage, t0 + ABLAGE_PAUSE_MS)).toBeNull()
    pauseMerken(ablage, 'zu-gross', false, t0 + ABLAGE_PAUSE_MS)
    expect(pauseLesen(ablage, t0 + ABLAGE_PAUSE_MS + 1)).toEqual({ grund: 'zu-gross', neuAb: t0 + 3 * ABLAGE_PAUSE_MS })
    let t = t0
    for (let i = 0; i < 12; i++) pauseMerken(ablage, 'zu-viele', false, (t += 24 * 60 * MIN))
    expect(pauseLesen(ablage, t + 1)).toEqual({ grund: 'zu-viele', neuAb: t + ABLAGE_PAUSE_MAX_MS })
  })

  it('zu langsam: der nächste Auftrag versucht es noch einmal (der Ordner ist dann schon einmal gelesen), erst danach gilt eine Frist', () => {
    const ablage = temp('langsam')
    const t0 = 1_700_000_000_000
    pauseMerken(ablage, 'zu-langsam', false, t0)
    expect(pauseLesen(ablage, t0 + 1)).toBeNull()
    pauseMerken(ablage, 'zu-langsam', false, t0 + 1)
    expect(pauseLesen(ablage, t0 + 2)).toEqual({ grund: 'zu-langsam', neuAb: t0 + 1 + ABLAGE_PAUSE_MS })
  })

  it('zu langsam, aber beim Aufnehmen in Teilen kam etwas dazu: keine Frist, und es zählt wieder von vorn', () => {
    const ablage = temp('weiter')
    const t0 = 1_700_000_000_000
    pauseMerken(ablage, 'zu-langsam', false, t0)
    pauseMerken(ablage, 'zu-langsam', false, t0 + 1)
    pauseMerken(ablage, 'zu-langsam', true, t0 + 2)
    expect(pauseLesen(ablage, t0 + 3)).toBeNull()
    pauseMerken(ablage, 'zu-langsam', false, t0 + 4)
    expect(pauseLesen(ablage, t0 + 5)).toBeNull()
  })

  it('andere Gründe (Fehler, git fehlt) werden nicht gemerkt; eine verstellte Uhr sperrt den Ordner nicht auf Dauer', () => {
    const ablage = temp('andere')
    const t0 = 1_700_000_000_000
    pauseMerken(ablage, 'fehler', false, t0)
    pauseMerken(ablage, 'git-fehlt', false, t0)
    expect(pauseLesen(ablage, t0 + 1)).toBeNull()
    pauseMerken(ablage, 'zu-viele', false, t0 + 365 * 24 * 60 * MIN) // Uhr stand ein Jahr vor
    expect(pauseLesen(ablage, t0)).toBeNull()
  })

  it('ablageBaum meldet, ob beim Aufnehmen in Teilen etwas dazukam, bevor die Zeit um war', async () => {
    const dir = temp('teile')
    dateien(dir, 2100)
    let teile = 0
    const lauf = (schaffen: number): AblageLauf => async (args) => {
      if (args[0] === 'ls-files') return { code: 0, stdout: '', stderr: '' }
      if (args[0] === 'update-index' && args.includes('--add') && !args.includes('--remove')) return ++teile <= schaffen ? { code: 0, stdout: '', stderr: '' } : { code: -1, stdout: '', stderr: '' }
      return { code: -1, stdout: '', stderr: '' } // der Rest ist am Zeitlimit gescheitert
    }
    expect(await ablageBaum(lauf(1), dir, Date.now() + 60_000)).toMatchObject({ weiter: true })
    teile = 0
    expect(await ablageBaum(lauf(0), dir, Date.now() + 60_000)).not.toHaveProperty('weiter')
  })

  it('im Fenster „Änderungen“ steht, dass der Grund von früher stammt und ab wann Forge neu prüft', () => {
    const ab = new Date(2026, 0, 5, 14, 30).getTime()
    const text = ohneStandText('zu-viele', ab)
    expect(text).toContain('Das hat Forge bei einem früheren Auftrag in diesem Ordner festgestellt und prüft es ab 14:30 Uhr neu.')
    expect(ohneStandText('zu-viele')).not.toContain('früheren Auftrag')
    expect(ohneStandText('zu-viele', ab).replace(' Das hat Forge bei einem früheren Auftrag in diesem Ordner festgestellt und prüft es ab 14:30 Uhr neu.', '')).toBe(ohneStandText('zu-viele'))
  })
})

describe.runIf(hatGit)('Welle 91: Forge geht einen zu großen Ordner nicht vor jedem Auftrag neu durch', () => {
  it('zu viele Dateien: in der Frist kein neuer Versuch (auch wenn inzwischen aufgeräumt ist), danach klappt es', async () => {
    const daten = temp('daten')
    const projekt = temp('projekt')
    dateien(projekt, 8)
    const t0 = Date.now()
    expect(await beginOhneRepo(projekt, 'r1', daten, KLEIN, t0)).toEqual({ kein: 'zu-viele' })
    for (let i = 0; i < 5; i++) rmSync(join(projekt, `datei-${i}.txt`)) // jetzt passte der Ordner
    expect(await beginOhneRepo(projekt, 'r2', daten, KLEIN, t0 + MIN)).toEqual({ kein: 'zu-viele', neuAb: t0 + ABLAGE_PAUSE_MS })
    const r3 = await beginOhneRepo(projekt, 'r3', daten, KLEIN, t0 + ABLAGE_PAUSE_MS + 1)
    expect(r3 && 'before' in r3).toBe(true)
    // nach einem gelungenen Stand ist nichts mehr gemerkt
    expect(pauseLesen(ablageOrt(daten, projekt), t0 + ABLAGE_PAUSE_MS + 2)).toBeNull()
    expect(existsSync(join(projekt, '.git'))).toBe(false)
  })

  it('bleibt der Ordner zu groß, wächst die Frist; der Speicher nennt Grund und Zeitpunkt für das Fenster „Änderungen“', async () => {
    const daten = temp('daten2')
    const projekt = temp('projekt2')
    mkdirSync(join(projekt, 'unter'))
    dateien(projekt, 8)
    const t0 = Date.now()
    expect(await beginOhneRepo(projekt, 'r1', daten, KLEIN, t0)).toEqual({ kein: 'zu-viele' })
    const t1 = t0 + ABLAGE_PAUSE_MS + 1
    expect(await beginOhneRepo(projekt, 'r2', daten, KLEIN, t1)).toEqual({ kein: 'zu-viele' }) // neu geprüft, immer noch zu viele
    expect(await beginOhneRepo(projekt, 'r3', daten, KLEIN, t1 + 15 * MIN)).toEqual({ kein: 'zu-viele', neuAb: t1 + 2 * ABLAGE_PAUSE_MS })

    // über den Speicher (wie im Betrieb, echte Grenzen): gemerkter Grund samt Zeitpunkt
    pauseMerken(ablageOrt(daten, projekt), 'zu-gross', false, Date.now())
    const store = new GitCheckpointStore(() => join(daten, 'git-checkpoints'), () => false, undefined, () => daten)
    expect(await store.begin('lauf1', projekt)).toBe(false)
    expect(store.ohne('lauf1')).toBe('zu-gross')
    expect(store.neuAb('lauf1')).toBeGreaterThan(Date.now())
    expect(store.neuAb('gibt-es-nicht')).toBeUndefined()
  })
})
