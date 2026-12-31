// Gegenpruefung Wellen 13-19, Befunde F2, F3, F4, F5, F6, F8, F9, F14 (unabhaengiger Pruefer).
// Jeder Test scheitert ohne den jeweiligen Fix. Nur erfundene Mini-Projekte in Temp-Ordnern, kein Modell (eingespeiste Funktionen).
import { describe, it, expect, afterAll, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { writeBlindTests } from '../src/core/verify/blind-tester'
import { fileIntact, readManifest, setPrueferShadowDir, shadowManifestPath, testHash } from '../src/core/verify/pruefer-guard'
import { acceptPrueferTest, listPrueferTests, resetPrueferTests, tamperedTests } from '../src/core/verify/pruefer-manage'
import { cliHelpCommands, ensureBuildDir, hasPrueferTests, planTestFile, runPrueferRegression, runPrueferTests, type RunEnv } from '../src/core/verify/pruefer-run'
import { applyBaseline, buildTrustReport, measureBaseline, runPrueferFlow, type PrueferFlowDeps } from '../src/core/verify/referee'
import { findTool } from '../src/core/verify/project-profile'
import { isContinuationText, PrueferManager, taskFromMessages, type PrueferManagerDeps, type PrueferRunFlowArgs } from '../src/main/pruefer-flow'
import { runBlindCheck } from '../src/main/pruefer'
import { planNote, planTodos } from '../src/core/prompts/plan'
import { PLAN_IMPLEMENT_TEXT, SettingsSchema } from '../src/core/types'
import type { ChatMessage, Mode, PrueferFileResult, PrueferResult, PrueferState, ProjectProfile, TrustReport } from '../src/core/types'
import type { CommandResult } from '../src/core/tools/run_command'

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* Windows: Datei noch offen */
    }
  }
})
afterEach(() => setPrueferShadowDir(null))

function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-gp-'))
  dirs.push(d)
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(d, ...p.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(d, ...p.split('/')), c)
  }
  return d
}

const profile = (o: Partial<ProjectProfile> = {}): ProjectProfile => ({ languages: ['javascript'], primary: 'javascript', buildSystems: [], testFrameworks: [], kind: 'bibliothek', entryPoints: [], testStyle: null, missingTools: [], ...o })
const res = (file: string, status: PrueferFileResult['status'], output = ''): PrueferFileResult => ({ file, status, steps: output ? [{ label: 'Pruefung', command: 'x', code: status === 'gruen' ? 0 : 1, timedOut: false, output, durationMs: 5 }] : [] })
const check = (results: PrueferFileResult[], o: Partial<PrueferResult> = {}): PrueferResult => ({ profile: profile(), testFiles: [], cases: [], checklist: [], results, ...o })
const okExec = (calls: string[]) => async (command: string): Promise<CommandResult> => (calls.push(command), { code: 0, output: '# tests 2\n# pass 2\n', timedOut: false, durationMs: 1 } as CommandResult)
const nodeEnv: RunEnv = { win: false, find: (n) => (n === 'node' ? '/x/node' : null) }
const msg = (role: ChatMessage['role'], content: string): ChatMessage => ({ role, content, createdAt: 1 })
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const TSC = '(projekt) TypeScript-Typprüfung'

function flowDeps(d: string, o: Partial<PrueferFlowDeps>): PrueferFlowDeps {
  return {
    cwd: d,
    task: 'Schreibe summe(liste).',
    check: async () => check([]),
    rerun: async () => [],
    judge: async () => '{"urteil":"code_falsch","begruendung":"x"}',
    fix: async () => ({ ok: true }),
    ask: async () => ({ choice: 'skip' }),
    win: false,
    ...o
  }
}

function manager(o: { messages?: ChatMessage[]; mode?: Mode; cwd?: string; flow?: PrueferManagerDeps['runFlow'] } = {}): { m: PrueferManager; events: PrueferState[]; args: PrueferRunFlowArgs[]; dir: string } {
  const dir = o.cwd ?? project({})
  const events: PrueferState[] = []
  const args: PrueferRunFlowArgs[] = []
  const report: TrustReport = buildTrustReport({ task: 't', check: check([]), results: [], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
  const m = new PrueferManager({
    stateDir: () => join(dir, '.daten-pruefer'),
    broadcast: (s) => events.push(s),
    getSession: () => ({ cwd: dir, messages: o.messages ?? [msg('user', 'Baue einen Wortzähler.')], ...(o.mode ? { mode: o.mode } : {}) }),
    runFlow: o.flow ?? (async (a) => (args.push(a), report)),
    startFix: () => ({ runId: 'fix1' }),
    waitRun: async () => ({ status: 'success' }),
    autoEnabled: () => true
  })
  return { m, events, args, dir }
}

describe('F2: Pruefer-Aufgabe bei "weiter", Plan umsetzen und Schleifen-Retry', () => {
  it('Fortsetzungen werden erkannt, die urspruengliche Aufgabe kommt aus dem Verlauf', () => {
    // Welle 85: Fortsetzung ist der Knopf (Merkmal an der Nachricht), kein Wort - ein getipptes „weiter“ ist eine normale Nachricht
    expect(isContinuationText('weiter', true)).toBe(true)
    expect(isContinuationText('weiter')).toBe(false)
    expect(isContinuationText(PLAN_IMPLEMENT_TEXT)).toBe(true)
    expect(isContinuationText('Baue einen Wortzähler.')).toBe(false)
    const msgs = [msg('user', 'Baue einen Wortzähler.'), msg('assistant', '...'), { ...msg('user', 'weiter'), fortsetzt: 'weiter' as const }, msg('assistant', '## Fertig')]
    expect(taskFromMessages(msgs)).toBe('Baue einen Wortzähler.')
    const plan = [msg('user', 'Baue einen INI-Parser.'), msg('assistant', '1. Lexer\n2. Parser'), msg('user', `${PLAN_IMPLEMENT_TEXT}\n\n${planNote(planTodos(['Lexer schreiben', 'Parser schreiben']))}`)]
    const t = taskFromMessages(plan)
    expect(t.startsWith('Baue einen INI-Parser.')).toBe(true)
    expect(t).toContain('- Lexer schreiben')
  })

  it('automatischer Start nach "weiter" und Knopf unter so einem Lauf pruefen gegen die echte Aufgabe', async () => {
    const a = manager({ messages: [msg('user', 'Baue einen Wortzähler.'), msg('assistant', '...'), { ...msg('user', 'weiter'), fortsetzt: 'weiter' as const }] })
    a.m.onRunEnd({ runId: 'r1', sessionId: 's1', userInput: 'weiter', fortsetzt: true, status: 'success', verifyGreen: true, mode: 'auto', stages: 0, files: 3 })
    await tick()
    expect(a.args.map((x) => x.task)).toEqual(['Baue einen Wortzähler.'])
    expect(a.m.start('s1', 'knopf', { runId: 'r1' }).ok).toBe(true)
    await tick()
    expect(a.args[1]!.task).toBe('Baue einen Wortzähler.')
  })
})

describe('F3: Ausgangsstand der strengen Projekt-Pruefungen', () => {
  it('schon vorher rot ohne neue Meldung -> kein Fix-Lauf, im Bericht getrennt; Ausgangsstand wird gespeichert', async () => {
    const d = project({})
    const fixes: string[] = []
    const out = 'src/alt.ts(3,5): error TS2322: Type "a" is not assignable.'
    const r = await runPrueferFlow(flowDeps(d, { check: async () => check([res(TSC, 'rot', out)]), rerun: async () => [res(TSC, 'rot', out)], fix: async (t) => (fixes.push(t), { ok: true }) }))
    expect(fixes).toEqual([])
    expect(r.preexisting).toEqual(['TypeScript-Typprüfung'])
    expect(r.summary).toContain('Schon vor dem ersten Prüfer-Lauf rot')
    expect(readManifest(d)?.baseline?.[TSC]?.red).toBe(true)
  })

  it('nur neue Meldungen zaehlen (Zeilennummern egal) und gehen an den Fix-Lauf', async () => {
    const d = project({})
    const alt = 'src/alt.ts(3,5): error TS2322: alt'
    const base = measureBaseline([res(TSC, 'rot', alt)])
    expect(applyBaseline([res(TSC, 'rot', 'src/alt.ts(9,1): error TS2322: alt')], base)[0]!.preexisting).toBe(true)
    const fixes: string[] = []
    const neu = 'src/neu.ts(1,1): error TS2551: neu'
    await runPrueferFlow(flowDeps(d, { baseline: { load: () => base, save: () => undefined }, check: async () => check([res(TSC, 'rot', `${alt}\n${neu}`)]), rerun: async () => [res(TSC, 'gruen', 'ok')], fix: async (t) => (fixes.push(t), { ok: true }) }))
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toContain('TS2551')
    expect(fixes[0]).not.toContain('TS2322')
  })
})

describe('F4: Prueftests verwalten, CRLF, manipuliert als Hinweis, Einstellung', () => {
  it('Einstellung "Prüftests bei verify mitlaufen lassen" ist Standard an', () => {
    expect(SettingsSchema.parse({}).agent.prueferRegression).toBe(true)
  })

  it('Zeilenenden zaehlen nicht fuer die Pruefsumme (git autocrlf)', () => {
    const d = project({})
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: 'const a = 1\nconst b = 2\n' }])
    writeFileSync(join(d, '.forge', 'pruefer', 'a.pruefer.mjs'), 'const a = 1\r\nconst b = 2\r\n')
    expect(fileIntact(d, 'a.pruefer.mjs', readManifest(d))).toBe(true)
    expect(testHash('x\r\n')).toBe(testHash('x\n'))
  })

  it('Liste, Uebernehmen, Zuruecksetzen', () => {
    const d = project({})
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: '// a\n' }, { name: 'b.pruefer.mjs', content: '// b\n' }])
    writeFileSync(join(d, '.forge', 'pruefer', 'a.pruefer.mjs'), '// von Hand\n')
    rmSync(join(d, '.forge', 'pruefer', 'b.pruefer.mjs'))
    expect(listPrueferTests(d).map((t) => `${t.name}:${t.state}`)).toEqual(['a.pruefer.mjs:geaendert', 'b.pruefer.mjs:fehlt'])
    acceptPrueferTest(d, '.forge/pruefer/a.pruefer.mjs')
    acceptPrueferTest(d, 'b.pruefer.mjs')
    expect(tamperedTests(d)).toEqual([])
    resetPrueferTests(d)
    expect(hasPrueferTests(d)).toBe(false)
  })

  it('Benutzer-Karte bei veraenderten Prueftests: einmal je Stand, Uebernehmen setzt die Pruefsumme neu', async () => {
    const d = project({})
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: '// a\n' }])
    writeFileSync(join(d, '.forge', 'pruefer', 'a.pruefer.mjs'), '// geaendert\n')
    const a = manager({ cwd: d })
    const end = { runId: 'r1', sessionId: 's1', userInput: 'Kleinigkeit', status: 'success' as const, verifyGreen: true, mode: 'auto' as Mode, stages: 0, files: 0 }
    a.m.onRunEnd(end)
    const card = a.events[a.events.length - 1]!
    expect(card.phase).toBe('frage')
    expect(card.question?.kind).toBe('manipuliert')
    expect(a.m.state('s1')?.phase).toBe('frage') // kein "Unterbrochen"
    const n = a.events.length
    a.m.onRunEnd({ ...end, runId: 'r2' })
    expect(a.events.length).toBe(n) // nicht bei jedem Lauf erneut
    expect(a.m.answer('s1', card.question!.id, 'uebernehmen')).toBe(true)
    expect(tamperedTests(d)).toEqual([])
    expect(a.events[a.events.length - 1]!.phase).toBe('fertig')
  })
})

describe('F5: Modus manuell und Plan-Modus', () => {
  it('Plan-Modus: kein Fix-Lauf, nur berichten', async () => {
    const d = project({})
    const fixes: string[] = []
    const r = await runPrueferFlow(flowDeps(d, { reportOnly: true, check: async () => check([res('.forge/pruefer/t.mjs', 'rot', 'AssertionError')]), fix: async (t) => (fixes.push(t), { ok: true }) }))
    expect(fixes).toEqual([])
    expect(r.stopped).toBe('nur_bericht')
    const a = manager({ mode: 'plan' })
    a.m.start('s1', 'knopf')
    await tick()
    expect(a.args[0]!.reportOnly).toBe(true)
    expect(a.args[0]!.approve).toBeUndefined()
  })

  it('Modus manuell: eine Freigabe-Karte mit Befehlsliste; abgelehnt = nichts ausgefuehrt', async () => {
    const a = manager({
      mode: 'manual',
      flow: async (f) => {
        const ok = await f.approve!(['node --test x'])
        expect(ok).toBe(false)
        return buildTrustReport({ task: f.task, check: check([]), results: [], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
      }
    })
    a.m.start('s1', 'knopf')
    await tick()
    const q = a.events.find((e) => e.question?.kind === 'freigabe')!.question!
    expect(q.commands).toEqual(['node --test x'])
    expect(a.m.answer('s1', q.id, 'ablehnen')).toBe(true)
    await tick()
    const d = project({ 'main.py': 'import argparse\n' })
    const calls: string[] = []
    const r = await runBlindCheck(d, 'Aufgabe', { complete: async () => '### DATEI: t.pruefer.mjs\n```js\nimport test from "node:test"\ntest("x", () => {})\n```', env: nodeEnv, exec: okExec(calls), approve: async () => false })
    expect(calls).toEqual([])
    expect(r.declined).toBe(true)
  })

  it('--help nur bei Kommandozeilen-Programmen', () => {
    const d = project({ 'main.py': 'import argparse\n' })
    const env: RunEnv = { win: false, find: () => '/x' }
    expect(cliHelpCommands(d, profile({ kind: 'gui', entryPoints: ['main.py'] }), env)).toEqual([])
    expect(cliHelpCommands(d, profile({ kind: 'cli', entryPoints: ['main.py'] }), env)).toHaveLength(1)
  })
})

const forgeEsbuild = resolve(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild')
const nodeMajor = Number(process.versions.node.split('.')[0])

describe('F6: TS-Prueftests mit Importen ohne Endung (esbuild)', () => {
  it.skipIf(!existsSync(forgeEsbuild) || !findTool('node'))('Import ./summe (ohne Endung) und ./summe.js -> summe.ts laufen gruen', async () => {
    const d = project({ 'package.json': '{"type":"module"}', 'src/summe.ts': 'export function summe(l: number[]): number { return l.reduce((a, b) => a + b, 0) }\n', 'src/index.ts': "export { summe } from './summe.js'\n" })
    writeBlindTests(d, 'summe', [{ name: 'summe.test.ts', content: "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { summe } from '../../src/summe'\nimport { summe as s2 } from '../../src/index'\ntest('summe', () => { assert.equal(summe([1, 2]), 3); assert.equal(s2([2]), 2) })\n" }])
    const env: RunEnv = { win: process.platform === 'win32', find: (n) => (n === 'esbuild' ? forgeEsbuild : findTool(n)) }
    const r = await runPrueferTests(d, profile({ languages: ['typescript'], primary: 'typescript' }), { env, projectChecks: false })
    expect(r[0]!.steps[0]!.label).toBe('Bündeln (esbuild)')
    expect(r[0]!.status).toBe('gruen')
  }, 60_000)
  void nodeMajor
})

describe('F8: Pruefsummen-Kopie im Forge-Datenordner', () => {
  it('"cd .forge && rm -rf pruefer" schaltet den Regressionsschutz nicht still ab', async () => {
    const data = project({})
    setPrueferShadowDir(() => join(data, 'pruefer-pruefsummen'))
    const d = project({})
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: '// a\n' }])
    expect(existsSync(shadowManifestPath(d)!)).toBe(true)
    rmSync(join(d, '.forge', 'pruefer'), { recursive: true, force: true })
    expect(hasPrueferTests(d)).toBe(true)
    const r = await runPrueferTests(d, profile(), { env: nodeEnv, exec: okExec([]), projectChecks: false })
    expect(r.map((x) => x.status)).toEqual(['manipuliert'])
    expect(r[0]!.reason).toContain('gelöscht')
  })

  it('Test und Projekt-Manifest zusammen umgeschrieben -> manipuliert', async () => {
    const data = project({})
    setPrueferShadowDir(() => join(data, 'pp'))
    const d = project({})
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: '// a\n' }])
    const p = join(d, '.forge', 'pruefer')
    writeFileSync(join(p, 'a.pruefer.mjs'), '// immer gruen\n')
    writeFileSync(join(p, 'manifest.json'), JSON.stringify({ task: 'x', createdAt: 1, files: { 'a.pruefer.mjs': testHash('// immer gruen\n') } }))
    const r = await runPrueferTests(d, profile(), { env: nodeEnv, exec: okExec([]), projectChecks: false })
    expect(r[0]!.status).toBe('manipuliert')
  })
})

describe('F9 + F14: Zwischenspeicher und .gitignore im Build-Ordner', () => {
  it('unveraenderter Test bei unveraendertem Projekt laeuft nicht erneut; Projektaenderung -> neu', async () => {
    const d = project({ 'src/a.js': 'export const a = 1\n' })
    writeBlindTests(d, 'x', [{ name: 'a.pruefer.mjs', content: "import { test } from 'node:test'\ntest('a', () => {})\n" }])
    const calls: string[] = []
    const o = { env: nodeEnv, exec: okExec(calls) }
    expect((await runPrueferRegression(d, o))!.ok).toBe(true)
    expect(calls).toHaveLength(1)
    const second = await runPrueferRegression(d, o)
    expect(calls).toHaveLength(1)
    expect(second!.output).toContain('Zwischenspeicher')
    writeFileSync(join(d, 'src', 'a.js'), 'export const a = 22\n')
    await runPrueferRegression(d, o)
    expect(calls).toHaveLength(2)
  })

  it('Build-Ordner bekommt .gitignore mit *', () => {
    const d = project({})
    const dir = ensureBuildDir(d)
    expect(readFileSync(join(dir, '.gitignore'), 'utf8').trim()).toBe('*')
    expect(dirname(dir)).toBe(join(d, '.forge', 'pruefer'))
  })

  it('Test-Plan TS ohne esbuild/tsx faellt auf Node zurueck und meldet esbuild als fehlend', () => {
    const d = project({})
    const p = planTestFile(d, 'a.test.ts', profile(), nodeEnv)
    expect(p.missing.map((m) => m.tool)).toEqual(['esbuild'])
  })
})
