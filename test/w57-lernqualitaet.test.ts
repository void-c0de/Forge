// Welle 57: Lernqualitaet – Gelerntes nur als vollstaendiger, deutsch formulierter Satz;
// nie Denk-Bruchstuecke (reasoning), keine Messzeilen („exit in 1428ms"), keine Trennlinien.
import { describe, expect, it } from 'vitest'
import { buildOwnTestPoint, ownTestThought } from '../src/core/memory/own-test-learn'
import { buildReflectionPoint } from '../src/core/memory/reflection-learn'
import { errorKey, isFormulatedRule } from '../src/core/memory/learn'
import type { OwnTestWin } from '../src/core/memory/own-test-learn'
import type { ReflectionRecord } from '../src/core/memory/reflection-learn'

const kind = { language: 'typescript', projectType: 'vitest' }

const ownWin = (over: Partial<OwnTestWin> = {}): OwnTestWin => ({
  command: 'npx vitest run test/probe.test.ts',
  errorOutput: 'exit in 1428ms\nFAILED test_a.py - AssertionError: 2 != 3',
  winner: '',
  wrong: [],
  changes: [],
  ...over
})

describe('isFormulatedRule: Sprach-Gate fuer Gelerntes', () => {
  it('deutsche Regel-Saetze taugen, englische Denk-Bruchstuecke nicht', () => {
    expect(isFormulatedRule('Das Literal ist ein int. Also ist mein eigener Test falsch und nicht der Parser.')).toBe(true)
    expect(isFormulatedRule('Während der Arbeit nur die Tests der geänderten Dateien laufen lassen.')).toBe(true)
    expect(isFormulatedRule('But the second probe (test/probe.test.ts) ran normally and found 2 tests.')).toBe(false)
    expect(isFormulatedRule("No, that's not it… Actually, wait: z4 passes (line 9 only), z2 passes.")).toBe(false)
  })
  it('Messzeilen und Trennlinien sind keine Titel', () => {
    expect(isFormulatedRule('exit in 1428ms')).toBe(false)
    expect(isFormulatedRule('exit in 1506ms (2x rot, 2x gruen)')).toBe(false)
    expect(isFormulatedRule('⎯⎯⎯⎯ failed suites ⎯⎯⎯⎯⎯⎯')).toBe(false)
    expect(isFormulatedRule('error: summe liefert falschen Wert')).toBe(true) // echte Fehlerzeile: Titel-tauglich
    expect(isFormulatedRule('kurz')).toBe(false)
  })
})

describe('reasoning-Bruchstuecke werden nicht als Gelerntes uebernommen', () => {
  it('englischer Denksatz („Actually, wait …") -> kein Gedanke, deutscher Denksatz bleibt', () => {
    expect(ownTestThought('', "No, that's not it… Actually, wait: z4 passes (line 9 only), z2 passes.")).toBe('')
    expect(ownTestThought('', 'Erst lese ich die Datei genau. Das Literal ist ein int.')).toBe('Das Literal ist ein int.')
  })
  it('Lauf rot->gruen mit eigenem Test: Gewinner ist die Regel, nicht der Denksatz', () => {
    const point = buildOwnTestPoint(
      ownWin({
        winner: 'Das Literal ist ein int. Also ist mein eigener Test falsch und nicht der Parser.',
        changes: ['src/core/parser.ts Zeilen 3-5: Test erwartet int']
      }),
      kind,
      undefined
    )
    expect(point).not.toBeNull()
    expect(point!.body).toContain('Das Literal ist ein int')
    expect(point!.body).toContain('Eigener Test: npx vitest run test/probe.test.ts')
    expect(point!.title).not.toMatch(/^exit in /) // Titel ist nicht die Messzeile
    expect(point!.title).toContain('Ursache war')
    expect(point!.tags).toContain('eigentest')
  })
})

describe('Titel des Reflexions-Punkts: der Fehler selbst, nicht „exit in …“', () => {
  const rec = (output: string, over: Partial<ReflectionRecord> = {}): ReflectionRecord => ({
    hypothesis: 'Der Puffer wird nie gelesen.',
    evidence: 'Die Ausgabe endet nach 42 Tests.',
    change: 'Buffer lesen.',
    key: errorKey(output),
    ...over
  })
  it('echte Fehlerzeile als Titel', () => {
    const out = 'exit in 1428ms\nFAILED test_a.py - AssertionError: 2 != 3'
    const p = buildReflectionPoint([rec(out)], out, ['src/a.ts'], kind)
    expect(p!.title).not.toMatch(/^exit in /)
    expect(p!.title).toContain('Ursache war')
  })
  it('Messzeile ohne Fehlerzeile -> Titel „Fehler", nicht „exit in 1506ms"', () => {
    const out = 'exit in 1506ms'
    const p = buildReflectionPoint([rec(out)], out, [], kind)
    expect(p!.title).toMatch(/^Fehler: Ursache war /)
  })
  it('Trennlinie wird nicht als Titel uebernommen', () => {
    const out = '⎯⎯⎯⎯ failed suites ⎯⎯⎯⎯⎯⎯\nFAILED test_b.py - ValueError'
    const p = buildReflectionPoint([rec(out)], out, ['src/b.ts'], kind)
    expect(p!.title).not.toContain('⎯')
    expect(p!.title).toContain('Ursache war')
  })
})