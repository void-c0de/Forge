// Welle 57: verify gegen den AUSGANGSSTAND (Baseline) statt „alles muss gruen sein".
// Bekannte rote Tests (Alter Bestand / andere Plattform / wackelig) sind nicht neu rot.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createVerifyBaseline, fingerprintOf, parseRedsFromOutput, type BaselineRecord } from '../src/core/verify/baseline'

const tmpDirs: string[] = []
const project = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'w57-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

const head = (commit: string): (() => string) => () => commit

/** vitest/jest JSON-Bericht mit roten (failed) und gruenen (passed) Tests. */
const report = (reds: string[], passed: string[] = []): string =>
  JSON.stringify({
    testResults: [{
      name: '/x/test/a.test.ts',
      assertionResults: [
        ...reds.map((n) => ({ status: 'failed', fullName: n })),
        ...passed.map((n) => ({ status: 'passed', fullName: n }))
      ]
    }]
  })

/** Baseline-Record wie nach einem Ausgangsstand (nur fuer evaluate-Tests). */
const record = (reds: string[], mode: 'tests' | 'fingerprint' = 'tests', fingerprint?: string): BaselineRecord => ({
  commit: 'c', platform: 'win32', mode, reds,
  ...(fingerprint !== undefined ? { fingerprint } : {}),
  history: Object.fromEntries((mode === 'fingerprint' ? ['__ausgabe__'] : reds).map((t) => [t, { red: 0, green: 0 }])),
  updatedAt: 0
})

describe('parseRedsFromOutput', () => {
  it('vitest/jest JSON-Bericht: rote und gruenene Tests namesweise', () => {
    const p = parseRedsFromOutput(report(['a > rot1', 'a > rot2'], ['a > gruen1']))
    expect(p.mode).toBe('tests')
    expect(p.reds).toEqual(['a > rot1', 'a > rot2'])
    expect(p.passed).toEqual(['a > gruen1'])
  })
  it('pytest: FAILED-Zeilen', () => {
    const p = parseRedsFromOutput('FAILED test_x.py::t_a - AssertionError\nFAILED test_x.py::t_b - ValueError\n1 failed, 2 passed')
    expect(p.mode).toBe('tests')
    expect(p.reds).toEqual(['test_x.py::t_a', 'test_x.py::t_b'])
  })
  it('vitest Default-Reporter: FAIL- und ×-Zeilen', () => {
    const p = parseRedsFromOutput(' FAIL  test/a.test.ts > Suite > ein Test\n × test/a.test.ts > anderer Test\nTests  1 failed | 2 passed')
    expect(p.mode).toBe('tests')
    expect(p.reds).toContain('test/a.test.ts > Suite > ein Test')
    expect(p.reds.some((r) => r.includes('anderer Test'))).toBe(true)
  })
  it('unbekanntes Format: ganze normalisierte Ausgabe als Fingerabdruck (Zeiten werden zu T)', () => {
    const p = parseRedsFromOutput('irgendein Fehler\nDauer: 42 ms\nexit code 1')
    expect(p.mode).toBe('fingerprint')
    expect(p.fingerprint).toContain('Dauer: T')
    expect(p.fingerprint).not.toContain('42 ms')
    expect(fingerprintOf('42ms und 1.5s')).toBe('T und T')
  })
})

describe('ensure: Ausgangsstand einrechnen und cachen', () => {
  it('rechnet ein, cached je Projekt + Commit + Plattform', async () => {
    const d = project()
    let calls = 0
    const api = createVerifyBaseline(d, {
      run: async () => { calls++; return { code: 1, timedOut: false, output: report(['test/a.test.ts > alter Test']), durationMs: 1 } },
      head: head('c1')
    })
    const rec = await api.ensure('npm test')
    expect(rec?.reds).toEqual(['test/a.test.ts > alter Test'])
    expect(rec?.platform).toBe(process.platform)
    expect(rec?.commit).toBe('c1')
    expect(calls).toBe(1)
    // gleicher Commit + Plattform: Cache, kein erneuter Lauf
    expect(await api.ensure('npm test')).toBe(rec)
    expect(calls).toBe(1)
    // Cache liegt auf der Platte (.forge/tmp/verify-baseline.json)
    const stored = JSON.parse(readFileSync(join(d, '.forge', 'tmp', 'verify-baseline.json'), 'utf8'))
    expect(stored.reds).toEqual(['test/a.test.ts > alter Test'])
  })

  it('neuer Commit rechnet neu; anderswertige Plattform im Cache auch (neue Instanz)', async () => {
    const d = project()
    let commit = 'c1'
    let calls = 0
    const run = async (): Promise<{ code: number; timedOut: boolean; output: string; durationMs: number }> => {
      calls++
      return { code: 1, timedOut: false, output: report(['test/a.test.ts > alter Test']), durationMs: 1 }
    }
    await createVerifyBaseline(d, { run, head: () => commit }).ensure('npm test')
    expect(calls).toBe(1)
    commit = 'c2'
    await createVerifyBaseline(d, { run, head: () => commit }).ensure('npm test')
    expect(calls).toBe(2) // neuer Commit -> neu rechnen
    // Cache-Datei auf andere Plattform faelschen -> neue Instanz rechnet neu
    const cacheFile = join(d, '.forge', 'tmp', 'verify-baseline.json')
    const stored = JSON.parse(readFileSync(cacheFile, 'utf8'))
    stored.platform = stored.platform === 'win32' ? 'linux' : 'win32'
    writeFileSync(cacheFile, JSON.stringify(stored))
    await createVerifyBaseline(d, { run, head: () => commit }).ensure('npm test')
    expect(calls).toBe(3)
  })

  it('ohne Pruefbefehl: null -> altes Verhalten; Runner kaputt: null', async () => {
    const d = project()
    const api = createVerifyBaseline(d, {
      run: async () => { throw new Error('boom') },
      head: head('c1')
    })
    expect(await api.ensure('   ')).toBeNull()
    expect(await api.ensure('npm test')).toBeNull() // Runner wirft -> altes Verhalten
  })
})

describe('evaluate: nur NEUE rote Tests zaehlen', () => {
  it('nur bekannt rot -> kein neu rot, kein Bonus', () => {
    const d = project()
    const api = createVerifyBaseline(d, { head: head('c') })
    const v = api.evaluate(record(['A']), parseRedsFromOutput(report(['A'], ['B'])))
    expect(v.knownCount).toBe(1)
    expect(v.newReds).toEqual([])
    expect(v.nowGreen).toEqual([])
    expect(v.flaky).toEqual([])
  })

  it('neuer roter Test -> rot wie bisher, nur mit dem Namen des Neuen', () => {
    const d = project()
    const api = createVerifyBaseline(d, { head: head('c') })
    const v = api.evaluate(record(['A']), parseRedsFromOutput(report(['A', 'B'])))
    expect(v.knownCount).toBe(1)
    expect(v.newReds).toEqual(['B'])
    expect(v.nowGreen).toEqual([])
  })

  it('Bonus: bekannt roter Test ist jetzt gruen', () => {
    const d = project()
    const api = createVerifyBaseline(d, { head: head('c') })
    const v = api.evaluate(record(['A', 'B']), parseRedsFromOutput(report([], ['A', 'B'])))
    expect(v.knownCount).toBe(0)
    expect(v.newReds).toEqual([])
    expect([...v.nowGreen].sort()).toEqual(['A', 'B'])
  })

  it('wackelig (mal rot, mal gruen bei gleichem Code) zaehlt nicht als neu rot', () => {
    const d = project()
    const api = createVerifyBaseline(d, { head: head('c') })
    const r = record(['A'])
    // Lauf 1: B rot -> noch neu
    expect(api.evaluate(r, parseRedsFromOutput(report(['A', 'B'], ['C']))).newReds).toEqual(['B'])
    // Lauf 2: B gruen bei gleichem Code -> Wackeligkeit bemerken
    api.evaluate(r, parseRedsFromOutput(report(['A'], ['B', 'C'])))
    // Lauf 3: B wieder rot -> nicht mehr „neu rot", sondern wackelig
    const v3 = api.evaluate(r, parseRedsFromOutput(report(['A', 'B'], ['C'])))
    expect(v3.newReds).toEqual([])
    expect(v3.flaky).toContain('B')
    expect(v3.knownCount).toBe(1)
  })

  it('Fingerabdruck-Modus (unbekanntes Format): gleiche Ausgabe -> bekannt rot, anders -> neu', () => {
    const d = project()
    const api = createVerifyBaseline(d, { head: head('c') })
    const r = record([], 'fingerprint', 'FEHLER bei 42 tests')
    const same = api.evaluate(r, parseRedsFromOutput('FEHLER bei 42 tests'))
    expect(same.knownCount).toBe(1)
    expect(same.newReds).toEqual([])
    const other = api.evaluate(r, parseRedsFromOutput('ein anderer Fehler'))
    expect(other.newReds).toEqual(['ein anderer Fehler'])
  })
})