// Benchmark-Harness (scripts/bench-forge.mjs) im --mock-Modus: echte App gegen Mock-Server, kein Modell.
// Mini-Aufgabe im Temp-Ordner (SPEC.md mit 2 Headern + hidden_test.py), damit kein F:-Laufwerk noetig ist.
import { describe, it, expect } from 'vitest'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')

interface BenchResult { task: string; passed: number; failed: number; steps: number; verifyRounds: number; verifyGreen: boolean; status: string; durationSec: number }
interface BenchModule {
  parseArgs(argv: string[]): { task: string; seed: number; mock: boolean; timeout: number; out: string }
  requiredHeaders(spec: string): string[]
  parsePytest(out: string): { passed: number; failed: number }
  runBench(args: ReturnType<BenchModule['parseArgs']>): Promise<BenchResult>
}

interface CompareArgs { task: string; seed: number; mock: boolean; out: string; off: string[]; compare: string[] | null; repeat: number }
interface CompareModule {
  BENCH_SWITCHES: string[]
  COMPARE_DEFAULT: string[]
  parseArgs(argv: string[]): CompareArgs
  compareVariants(list: string[], baseOff?: string[]): { name: string; off: string[] }[]
  runCompare(args: CompareArgs, run: (a: CompareArgs & { variant: string }) => Promise<Record<string, unknown>>): Promise<{ table: string; mdPath: string }>
}

const SPEC = '# Aufgabe: Mini\n\nErstelle exakt diese Dateien:\n\n- `a/x.h`\n- `b/y.h`\n\n## a/x.h\nirgendwas\n'
const HIDDEN = [
  'import os',
  'def test_x(): assert os.path.isfile(os.path.join(os.environ["BENCH_PROJ"], "a/x.h"))',
  'def test_y(): assert os.path.isfile(os.path.join(os.environ["BENCH_PROJ"], "b/y.h"))',
  'def test_inhalt(): assert "nicht da" in open(os.path.join(os.environ["BENCH_PROJ"], "a/x.h")).read()'
].join('\n')

describe('bench-forge', () => {
  it('parst Header und pytest-Ausgabe', async () => {
    const m = (await import(pathToFileURL(join(root, 'scripts', 'bench-forge.mjs')).href)) as BenchModule
    expect(m.requiredHeaders(SPEC)).toEqual(['a/x.h', 'b/y.h'])
    expect(m.parsePytest('..F\n1 failed, 2 passed in 0.1s')).toEqual({ passed: 2, failed: 1 })
    expect(m.parsePytest('3 passed in 0.1s')).toEqual({ passed: 3, failed: 0 })
    expect(() => m.parseArgs([])).toThrow(/--task/)
    // Welle 12b: Bausteine einzeln aus (vorher/nachher messen)
    expect((m.parseArgs(['--task', 'x', '--off', 'reflection,notes', '--off', 'criticReview']) as unknown as { off: string[] }).off).toEqual(['reflection', 'notes', 'criticReview'])
    expect(() => m.parseArgs(['--task', 'x', '--off', 'gibtsnicht'])).toThrow(/unbekannt/)
  })

  it('--compare: Varianten "alle an" + je ein Baustein aus, Tabelle mit Differenz, ohne Electron (Laeufer ersetzt)', async () => {
    const m = (await import(pathToFileURL(join(root, 'scripts', 'bench-forge.mjs')).href)) as unknown as CompareModule
    // ohne Liste: alle Qualitaets-Schalter (git-Checkpoints aendern am Code nichts und fehlen darum)
    const all = m.parseArgs(['--task', 'x', '--compare', '--mock'])
    expect(all.compare).toEqual(m.COMPARE_DEFAULT)
    expect(all.compare).not.toContain('gitCheckpoints')
    expect(m.BENCH_SWITCHES).toContain('gitCheckpoints')
    expect(all.mock).toBe(true)
    const some = m.parseArgs(['--task', 'x', '--compare', 'criticReview,reflection', '--repeat', '2'])
    expect(some.compare).toEqual(['criticReview', 'reflection'])
    expect(some.repeat).toBe(2)
    expect(() => m.parseArgs(['--task', 'x', '--compare', 'gibtsnicht'])).toThrow(/unbekannt/)
    expect(m.compareVariants(['notes', 'repoMap'], ['knownFixes'])).toEqual([
      { name: 'alle an', off: ['knownFixes'] },
      { name: 'ohne notes', off: ['knownFixes', 'notes'] },
      { name: 'ohne repoMap', off: ['knownFixes', 'repoMap'] }
    ])

    const out = await mkdtemp(join(tmpdir(), 'forge-bench-cmp-'))
    const calls: { off: string[]; variant: string; seed: number }[] = []
    // erfundene Ergebnisse: ohne criticReview 2 Tests weniger, ohne reflection 1 mehr
    const fake = async (a: { off: string[]; variant: string; seed: number }): Promise<Record<string, unknown>> => {
      calls.push({ off: a.off, variant: a.variant, seed: a.seed })
      const passed = a.off.includes('criticReview') ? 40 : a.off.includes('reflection') ? 43 : 42
      return { task: 'mini', passed, failed: 48 - passed, status: 'success', verifyRounds: 2, durationSec: 10, tokens: 500, steps: 4, verifyGreen: true, error: null }
    }
    const r = await m.runCompare({ ...some, task: join(out, 'mini'), out }, fake)
    expect(calls.map((c) => c.variant)).toEqual(['alle an', 'alle an', 'ohne criticReview', 'ohne criticReview', 'ohne reflection', 'ohne reflection'])
    expect(calls[1].seed).toBe(calls[0].seed + 1) // Wiederholung mit naechstem Seed
    expect(r.table).toMatch(/\| alle an \| 2 \| 42\/48 \| – \|/)
    expect(r.table).toMatch(/\| ohne criticReview \| 2 \| 40\/48 \| -2 \|/)
    expect(r.table).toMatch(/\| ohne reflection \| 2 \| 43\/48 \| \+1 \|/)
    expect(await readFile(r.mdPath, 'utf8')).toContain('Vergleich der Welle-12-Bausteine')
  })

  it('--mock: Datei schreiben, verify rot, fixen, verify gruen, versteckte Tests laufen, results.jsonl', async () => {
    if (!existsSync(join(root, 'out/main/index.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })
    const task = await mkdtemp(join(tmpdir(), 'forge-bench-task-'))
    const out = await mkdtemp(join(tmpdir(), 'forge-bench-out-'))
    await writeFile(join(task, 'SPEC.md'), SPEC)
    await writeFile(join(task, 'hidden_test.py'), HIDDEN)
    const m = (await import(pathToFileURL(join(root, 'scripts', 'bench-forge.mjs')).href)) as BenchModule
    const r = await m.runBench(m.parseArgs(['--task', task, '--mock', '--timeout', '90', '--out', out]))
    expect(r.status).toBe('success')
    expect(r.verifyGreen).toBe(true)
    expect(r.verifyRounds).toBe(2) // einmal rot, einmal gruen
    expect(r.steps).toBe(5) // write, verify rot, write(fix), write, verify gruen
    expect(r.passed).toBe(2)
    expect(r.failed).toBe(1)
    const lines = (await readFile(join(out, 'results.jsonl'), 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]).task).toBe(r.task)
    // verify-Skript liegt ausserhalb des Projektordners, forge.json zeigt darauf; keine versteckten Tests im Projekt
    const fj = JSON.parse(await readFile(join(out, r.task, 'projekt', 'forge.json'), 'utf8')) as { verify: string }
    expect(fj.verify).toContain('verify.mjs')
    expect(existsSync(join(out, r.task, 'projekt', 'hidden_test.py'))).toBe(false)
    expect(await readFile(join(out, r.task, 'projekt', 'a', 'x.h'), 'utf8')).toContain('#pragma once')
  }, 180000)
})
