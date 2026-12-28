// Welle 19 Punkte 3-6: Schiedsrichter (Weichen code_falsch/test_falsch/mehrdeutig, max. 3 Runden, Schleifen-Bremse),
// Vertrauensbericht, Prueftests als Regressionsschutz im verify, Ausloeser (Stichwoerter, Knopf, automatisch), SearXNG-Wiederholung.
// Nur erfundene Mini-Projekte in Temp-Ordnern; das Modell ist der Mock-Server bzw. eine eingespeiste Funktion.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildTrustReport, codeSitesFor, discardPrueferTest, edgeCasesOf, fixInstruction, parseRefereeVerdict, refereeMessages, runPrueferFlow, type PrueferFlowDeps } from '../src/core/verify/referee'
import { writeBlindTests } from '../src/core/verify/blind-tester'
import { readManifest } from '../src/core/verify/pruefer-guard'
import { findTool } from '../src/core/verify/project-profile'
import { runPrueferRegression, runPrueferTests, type RunEnv } from '../src/core/verify/pruefer-run'
import { detectProjectProfile } from '../src/core/verify/project-profile'
import { verifyTool } from '../src/core/tools/verify'
import { webSearchTool, SEARX_RETRY, formatUnresponsive } from '../src/core/tools/web_search'
import { parseDirectives } from '../src/core/prompts/directives'
import { RULES } from '../src/core/prompts/directive-patterns'
import { runBlindCheck, blindCompleter } from '../src/main/pruefer'
import { PrueferManager, autoTriggerDue, taskFromMessages, triggerOnly, type PrueferManagerDeps } from '../src/main/pruefer-flow'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'
import { startMockServer } from './mock-server'
import type { ChatMessage, PrueferFileResult, PrueferResult, PrueferState, ProjectProfile, ToolContext, TrustReport } from '../src/core/types'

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

function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w19b-'))
  dirs.push(d)
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(d, ...p.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(d, ...p.split('/')), c)
  }
  return d
}

const realEnv: RunEnv = { win: process.platform === 'win32', find: (n) => findTool(n) }
const profile = (o: Partial<ProjectProfile> = {}): ProjectProfile => ({ languages: ['javascript'], primary: 'javascript', buildSystems: [], testFrameworks: [], kind: 'bibliothek', entryPoints: [], testStyle: null, missingTools: [], ...o })
const res = (file: string, status: PrueferFileResult['status'], output = '', reason?: string): PrueferFileResult => ({ file, status, steps: output ? [{ label: 'Tests', command: 'node --test x', code: status === 'gruen' ? 0 : 1, timedOut: false, output, durationMs: 5 }] : [], ...(reason ? { reason } : {}) })
const check = (results: PrueferFileResult[], o: Partial<PrueferResult> = {}): PrueferResult => ({ profile: profile(), testFiles: results.map((r) => r.file), cases: [{ name: 'leere Liste', expectation: 'liefert 0' }], checklist: [], results, ...o })
const T1 = '.forge/pruefer/t1.pruefer.mjs'
const T2 = '.forge/pruefer/t2.pruefer.mjs'

/** Projekt mit zwei Prueftests im Manifest (fuer Verwerfen). */
function prueferProject(): string {
  const d = project({ 'src/a.js': 'export const a = 1\n' })
  writeBlindTests(d, 'Aufgabe', [{ name: 't1.pruefer.mjs', content: '// t1\n' }, { name: 't2.pruefer.mjs', content: '// t2\n' }])
  return d
}

function deps(d: string, o: Partial<PrueferFlowDeps>): PrueferFlowDeps {
  return {
    cwd: d,
    task: 'Schreibe eine Funktion summe(liste), die die Zahlen addiert.',
    check: async () => check([res(T1, 'rot', 'AssertionError: 0 !== 3')]),
    rerun: async () => [res(T1, 'gruen', 'ok')],
    judge: async () => '{"urteil": "code_falsch", "begruendung": "summe([1,2]) muss 3 sein."}',
    fix: async () => ({ ok: true }),
    ask: async () => ({ choice: 'skip' }),
    win: false,
    ...o
  }
}

describe('Welle 19 Punkt 3: Schiedsrichter-Urteil', () => {
  it('JSON-Schema, Schluesselwort-Rueckfall und unlesbar -> mehrdeutig', () => {
    expect(parseRefereeVerdict('<think>hm</think>{"urteil":"code_falsch","begruendung":"Grund"}', T1, 1)).toEqual({ file: T1, verdict: 'code_falsch', reason: 'Grund', round: 1 })
    expect(parseRefereeVerdict('```json\n{"urteil": "Test falsch", "begruendung": "x"}\n```', T1, 2).verdict).toBe('test_falsch')
    const m = parseRefereeVerdict('{"urteil":"mehrdeutig","begruendung":"Aufgabe offen","frage":"Soll leer 0 liefern?"}', T1, 1)
    expect(m.question).toBe('Soll leer 0 liefern?')
    expect(parseRefereeVerdict('Mein Urteil: test_falsch, weil der Import falsch ist', T1, 1).verdict).toBe('test_falsch')
    const u = parseRefereeVerdict('keine Ahnung', T1, 3)
    expect(u.verdict).toBe('mehrdeutig')
    expect(u.question).toBeTruthy()
  })

  it('Schiedsrichter sieht nur Aufgabe, Test, Fehlermeldung und die betroffene Code-Stelle', () => {
    const geheim = 'GEHEIMER_KOERPER_42'
    const lines = ['export function erstes(liste) {', '  return liste[0].name', '}', ...Array.from({ length: 40 }, () => ''), 'export function anderes() {', `  return "${geheim}"`, '}']
    const d = project({ 'src/liste.js': lines.join('\n') + '\n' })
    const out = `TypeError: Cannot read properties of undefined (reading 'name')\n    at erstes (${join(d, 'src', 'liste.js')}:2:18)\n    at TestContext.<anonymous> (${join(d, '.forge', 'pruefer', 'x.mjs')}:4:3)`
    const code = codeSitesFor(d, out)
    expect(code).toContain('src/liste.js')
    expect(code).toContain('return liste[0].name')
    expect(code).not.toContain(geheim)
    const msgs = refereeMessages('Gib das erste Element zurück, bei leerer Liste undefined.', T1, 'test("leer", ...)', out, code)
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user'])
    const sent = JSON.stringify(msgs)
    expect(sent).not.toContain(geheim)
    expect(sent).toContain('code_falsch')
    expect(sent).toContain('Gib das erste Element zurück')
  })

  it('Fix-Auftrag nennt Befunde und loest selbst keinen Pruefer aus', () => {
    const t = fixInstruction('Schreibe summe()', [{ file: T1, reason: 'summe([1,2]) liefert 0', output: 'AssertionError', note: 'leer = 0' }])
    expect(t).toContain('summe([1,2]) liefert 0')
    expect(t).toContain('Entscheidung des Benutzers: leer = 0')
    expect(t).toContain('.forge/pruefer/')
    expect(parseDirectives(t).pruefer).toBeUndefined()
  })
})

describe('Welle 19 Punkt 3: Ablauf mit Weichen und Runden', () => {
  it('code_falsch -> Fix-Lauf mit Befund, danach alle Prueftests erneut -> belegt, 1 gefunden, 1 behoben', async () => {
    const d = prueferProject()
    const fixes: string[] = []
    let reruns = 0
    let warm = 0
    const r = await runPrueferFlow(deps(d, { fix: async (t) => (fixes.push(t), { ok: true }), rerun: async () => (reruns++, [res(T1, 'gruen', 'ok')]), afterJudging: () => warm++ }))
    expect(fixes).toHaveLength(1)
    expect(fixes[0]).toContain('summe([1,2]) muss 3 sein.')
    expect(reruns).toBe(1)
    expect(warm).toBe(1)
    expect(r.level).toBe('belegt')
    expect(r.found).toBe(1)
    expect(r.fixed).toBe(1)
    expect(r.rounds).toBe(1)
    expect(r.verdicts[0]!.verdict).toBe('code_falsch')
  })

  it('test_falsch -> Test verworfen (Datei weg, Manifest), Begruendung im Bericht, kein Fix', async () => {
    const d = prueferProject()
    let fixed = 0
    const r = await runPrueferFlow(deps(d, {
      check: async () => check([res(T1, 'rot', 'falscher Import'), res(T2, 'gruen', 'ok')]),
      judge: async () => '{"urteil":"test_falsch","begruendung":"Der Test importiert eine Funktion, die die Aufgabe nicht verlangt."}',
      fix: async () => (fixed++, { ok: true }),
      rerun: async () => runPrueferTests(d, profile(), { env: { win: false, find: () => null }, projectChecks: false })
    }))
    expect(fixed).toBe(0)
    expect(existsSync(join(d, '.forge', 'pruefer', 't1.pruefer.mjs'))).toBe(false)
    const m = readManifest(d)!
    expect(m.files['t1.pruefer.mjs']).toBeUndefined()
    expect(m.discarded?.['t1.pruefer.mjs']).toContain('nicht verlangt')
    expect(r.discarded).toEqual([{ file: T1, reason: expect.stringContaining('Schiedsrichter') }])
    expect(r.files.map((f) => f.file)).not.toContain(T1)
  })

  it('mehrdeutig -> Frage an den Benutzer; "Code anpassen" fuehrt zum Fix mit der Antwort, "Test ist falsch" verwirft', async () => {
    const d = prueferProject()
    const asked: string[] = []
    const fixes: string[] = []
    const judge = async (): Promise<string> => '{"urteil":"mehrdeutig","begruendung":"Die Aufgabe sagt nichts zu leeren Listen.","frage":"Soll summe([]) 0 liefern?"}'
    const r1 = await runPrueferFlow(deps(d, { judge, ask: async (q) => (asked.push(q.question), { choice: 'code', note: 'Ja, 0.' }), fix: async (t) => (fixes.push(t), { ok: true }) }))
    expect(asked).toEqual(['Soll summe([]) 0 liefern?'])
    expect(fixes[0]).toContain('Entscheidung des Benutzers: Ja, 0.')
    expect(r1.level).toBe('belegt')
    const r2 = await runPrueferFlow(deps(d, { judge, ask: async () => ({ choice: 'test', note: 'leer ist ein Fehler' }), rerun: async () => [] }))
    expect(r2.discarded[0]!.reason).toContain('Benutzer: Test ist falsch – leer ist ein Fehler')
  })

  it('hoechstens 3 Runden (immer andere Fehlermeldung) -> max_runden', async () => {
    const d = prueferProject()
    let n = 0
    let fixes = 0
    const variants = ['TypeError: liste ist undefined in summe', 'RangeError: maximum call stack size exceeded beim Addieren', 'AssertionError: erwartet drei, bekommen null bei leerer Eingabe']
    const r = await runPrueferFlow(deps(d, { rerun: async () => [res(T1, 'rot', variants[n++ % 3]!)], fix: async () => (fixes++, { ok: true }) }))
    expect(fixes).toBe(3)
    expect(r.rounds).toBe(3)
    expect(r.stopped).toBe('max_runden')
    expect(r.level).not.toBe('belegt')
    expect(r.red).toBe(1)
    expect(r.found).toBe(1)
    expect(r.fixed).toBe(0)
  })

  it('Schleifen-Bremse: derselbe Fehler nach dem Fix -> Abbruch nach Runde 1', async () => {
    const d = prueferProject()
    let fixes = 0
    const same = 'AssertionError: 0 !== 3 (dauerte 12 ms)'
    const r = await runPrueferFlow(deps(d, { check: async () => check([res(T1, 'rot', same)]), rerun: async () => [res(T1, 'rot', same.replace('12 ms', '15 ms'))], fix: async () => (fixes++, { ok: true }) }))
    expect(fixes).toBe(1)
    expect(r.stopped).toBe('schleife')
    expect(r.summary).toContain('Schleifen-Bremse')
  })

  it('rote strenge Projekt-Pruefung (tsc) gilt ohne Schiedsrichter als Code-Fehler', async () => {
    const d = prueferProject()
    let judged = 0
    const fixes: string[] = []
    // Gegenpruefung F3: Ausgangsstand gruen -> die rote Pruefung ist neu und gilt als Code-Fehler
    await runPrueferFlow(deps(d, { baseline: { load: () => ({ '(projekt) TypeScript-Typprüfung': { red: false, lines: [] } }), save: () => undefined }, check: async () => check([res('(projekt) TypeScript-Typprüfung', 'rot', 'a.ts(1,1): error TS2322')]), judge: async () => (judged++, ''), fix: async (t) => (fixes.push(t), { ok: true }), rerun: async () => [] }))
    expect(judged).toBe(0)
    expect(fixes[0]).toContain('TS2322')
  })

  it('Abbruch (Stopp) beendet den Ablauf und meldet "abgebrochen"', async () => {
    const d = prueferProject()
    const ctrl = new AbortController()
    const r = await runPrueferFlow(deps(d, { judge: async () => { ctrl.abort(); return '{"urteil":"code_falsch","begruendung":"x"}' }, signal: ctrl.signal }))
    expect(r.stopped).toBe('abgebrochen')
  })
})

describe('Welle 19 Punkt 4: Vertrauensbericht', () => {
  const base = { task: 'x', verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false }
  it('Einstufungen belegt / teilweise / nur kompiliert / ungeprueft', () => {
    expect(buildTrustReport({ ...base, check: check([]), results: [res(T1, 'gruen', 'ok')] }).level).toBe('belegt')
    expect(buildTrustReport({ ...base, check: check([]), results: [res(T1, 'gruen', 'ok'), res(T2, 'rot', 'x')] }).level).toBe('teilweise')
    expect(buildTrustReport({ ...base, check: check([]), results: [res(T1, 'rot', 'x'), res('(projekt) tsc', 'gruen', 'ok')] }).level).toBe('kompiliert')
    // Welle 22 Punkt 4: kein einziger Test gelaufen = Fehler des Pruefers; nur abgelehnte Freigabe bleibt "ungeprueft"
    expect(buildTrustReport({ ...base, check: check([]), results: [] }).level).toBe('pruefer_fehler')
    expect(buildTrustReport({ ...base, check: check([], { declined: true }), results: [], stopped: 'nicht_freigegeben' }).level).toBe('ungeprueft')
    const nicht = buildTrustReport({ ...base, check: check([]), results: [res(T1, 'gruen', 'ok'), res(T2, 'nicht_ausgefuehrt', '', 'node fehlt')] })
    expect(nicht.level).toBe('teilweise')
    expect(nicht.notChecked).toEqual([{ what: T2, why: 'node fehlt' }])
  })

  it('fehlendes Werkzeug -> "nicht geprueft" mit Installationsbefehl; GUI-Checkliste; Sonderfaelle', () => {
    const missing = { tool: 'gcc', purpose: 'C-Tests kompilieren', apt: 'sudo apt install gcc', winget: 'winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT' }
    const r = buildTrustReport({ ...base, check: check([], { profile: profile({ kind: 'gui', missingTools: [missing] }), checklist: ['Fenster öffnet sich'], cases: [{ name: 'leere Eingabe', expectation: 'Fehler' }, { name: 'Maximum 255', expectation: 'ok' }, { name: 'negativ', expectation: 'Fehler' }] }), results: [{ file: '.forge/pruefer/t.c', status: 'nicht_ausgefuehrt', steps: [], missing: [missing] }] })
    expect(r.level).toBe('pruefer_fehler') // Welle 22: Werkzeug fehlt -> Pruefer konnte nicht testen
    expect(r.cause).toContain('gcc')
    expect(r.notChecked[0]!.why).toContain('sudo apt install gcc')
    expect(r.notChecked[0]!.why).toContain('konnte nicht ausgeführt werden')
    expect(r.checklist).toEqual(['Fenster öffnet sich'])
    expect(r.edgeCases).toEqual(expect.arrayContaining(['leer', 'Maximum', 'negativ']))
    expect(edgeCasesOf([{ name: 'Datei fehlt', expectation: 'fehlende Datei -> Exit 1' }])).toContain('fehlende Datei')
  })
})

describe('Welle 19 Punkt 4: Prueftests als Regressionsschutz im verify', () => {
  const nodeOk = !!findTool('node')
  const ctx = (cwd: string, verifyCommand: string | null): ToolContext => ({ cwd, commandTimeoutSec: 60, maxOutputLines: 200, verifyCommand, signal: new AbortController().signal })
  const testFile = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { summe } from '../../src/summe.js'\ntest('1+2', () => assert.equal(summe([1, 2]), 3))\n"

  it.skipIf(!nodeOk)('rote Prueftests machen ein gruenes verify ROT, gruene stehen dabei', async () => {
    const d = project({ 'package.json': '{"type":"module"}', 'src/summe.js': 'export function summe(l) { return 0 }\n' })
    writeBlindTests(d, 'summe', [{ name: 'summe.pruefer.mjs', content: testFile }])
    const red = await verifyTool.run({}, ctx(d, 'node -e "process.exit(0)"'))
    expect(red.ok).toBe(false)
    expect(red.output).toMatch(/^VERIFY ROT \(Prüfer-Tests\)/)
    expect(red.output).toContain('PRÜFER-TESTS ROT (1 von 1)')
    writeFileSync(join(d, 'src', 'summe.js'), 'export function summe(l) { return l.reduce((a, b) => a + b, 0) }\n')
    const green = await verifyTool.run({}, ctx(d, 'node -e "process.exit(0)"'))
    expect(green.ok).toBe(true)
    expect(green.output).toContain('PRÜFER-TESTS GRÜN (1)')
    // ohne Pruefbefehl: neutral bleibt neutral, wenn gruen; rot wird echtes Rot
    writeFileSync(join(d, 'src', 'summe.js'), 'export function summe(l) { return -1 }\n')
    const neutral = await verifyTool.run({}, ctx(d, null))
    expect(neutral.ok).toBe(false)
    expect(neutral.output).toMatch(/^VERIFY ROT \(Prüfer-Tests\)/)
    // abschaltbar (prueferRegression: false) und ohne Prueftests unveraendert
    expect((await verifyTool.run({}, { ...ctx(d, 'node -e "process.exit(0)"'), prueferRegression: false })).ok).toBe(true)
    expect(await runPrueferRegression(project({ 'a.js': '' }))).toBeNull()
  }, 60_000)

  it.skipIf(!nodeOk)('manipulierter Prueftest ist ein Hinweis, kein Rot (Gegenpruefung F4)', async () => {
    const d = project({ 'package.json': '{"type":"module"}', 'src/summe.js': 'export function summe(l) { return l.reduce((a, b) => a + b, 0) }\n' })
    writeBlindTests(d, 'summe', [{ name: 'summe.pruefer.mjs', content: testFile }])
    writeFileSync(join(d, '.forge', 'pruefer', 'summe.pruefer.mjs'), "import { test } from 'node:test'\ntest('immer gruen', () => {})\n")
    const r = await runPrueferRegression(d, { env: realEnv })
    expect(r!.ok).toBe(true)
    expect(r!.output).toContain('manipuliert (Hinweis, kein Rot)')
    expect(r!.output).toContain('Einstellungen → Verhalten → Tests und zweite Prüfung')
  }, 30_000)
})

describe('Welle 19 Punkt 3: echter Ablauf mit Mock-Server (Blind-Tester, Schiedsrichter, Fix, erneute Ausfuehrung)', () => {
  it.skipIf(!findTool('node'))('roter Blind-Test -> Schiedsrichter code_falsch -> Fix -> gruen, belegt', async () => {
    const geheim = 'KOERPER_DARF_NICHT_RAUS'
    const d = project({ 'package.json': '{"type":"module","name":"liste"}', 'src/liste.js': `/** Erstes Element oder undefined bei leerer Liste. */\nexport function erstes(liste) {\n  return liste[0].name\n}\nexport function anderes() {\n  return "${geheim}"\n}\n` })
    const blind = ['### DATEI: liste.pruefer.mjs', '```js', "import { test } from 'node:test'", "import assert from 'node:assert/strict'", "import { erstes } from '../../src/liste.js'", "test('leer', () => assert.equal(erstes([]), undefined)) // weil die Aufgabe es verlangt", "test('eins', () => assert.deepEqual(erstes([{ name: 'a' }]), { name: 'a' }))", '```', '### FÄLLE', '- leere Liste: undefined (weil Aufgabe)', '- 1 Element: das Element', '### NICHT AUTOMATISCH PRÜFBAR', '- nichts'].join('\n')
    const srv = await startMockServer([{ content: blind }, { content: '{"urteil":"code_falsch","begruendung":"Bei leerer Liste verlangt die Aufgabe undefined, der Code stürzt ab."}' }])
    try {
      const model = { baseUrl: srv.url + '/v1', model: 'mock', maxTokens: 512, contextWindow: 8192 } as never
      const complete = blindCompleter(model, (fn) => fn())
      const judge = blindCompleter(model, (fn) => fn(), 'Schiedsrichter', 'Schiedsrichter')
      const task = 'Schreibe erstes(liste): liefert das erste Element, bei leerer Liste undefined.'
      const fixes: string[] = []
      const report = await runPrueferFlow({
        cwd: d,
        task,
        win: realEnv.win,
        check: () => runBlindCheck(d, task, { complete, env: realEnv, timeoutSec: 60 }),
        rerun: () => runPrueferTests(d, detectProjectProfile(d, realEnv), { env: realEnv, timeoutSec: 60 }),
        judge: (m) => judge(m),
        ask: async () => ({ choice: 'skip' }),
        fix: async (t) => {
          fixes.push(t)
          writeFileSync(join(d, 'src', 'liste.js'), '/** Erstes Element oder undefined bei leerer Liste. */\nexport function erstes(liste) {\n  return liste[0]\n}\n')
          return { ok: true }
        }
      })
      expect(srv.requests).toHaveLength(2)
      const refereeReq = JSON.stringify(srv.requests[1]!.body.messages)
      expect(srv.requests[1]!.body.tools).toBeUndefined()
      expect(refereeReq).toContain('liste.pruefer.mjs')
      expect(refereeReq).toContain(task)
      expect(refereeReq).not.toContain(geheim)
      expect(refereeReq).toContain('return liste[0].name') // betroffene Code-Stelle aus dem Stack
      expect(fixes).toHaveLength(1)
      expect(report.level).toBe('belegt')
      expect(report.found).toBe(1)
      expect(report.fixed).toBe(1)
      expect(report.cases).toBe(2)
    } finally {
      await srv.close()
    }
  }, 90_000)
})

describe('Welle 19 Punkt 5: Ausloeser', () => {
  it('Stichwoerter in der Regeltabelle', () => {
    for (const t of ['prüf das unabhängig', 'kann ich dem trauen?', 'teste das richtig', 'check nochmal', 'Bitte eine unabhängige Prüfung']) expect(parseDirectives(t).pruefer, t).toBe(true)
    for (const t of ['schreib Tests für parse()', 'nicht unabhängig prüfen', 'der Prüfer ist unabhängig', 'füge eine Prüfung hinzu']) expect(parseDirectives(t).pruefer, t).toBeUndefined()
    const rule = RULES.find((r) => r.id === 'pruefer')!
    expect(rule.help).toBeTruthy()
    for (const e of rule.examples) expect(parseDirectives(e).pruefer, e).toBe(true)
  })

  it('automatisch ab 3 Etappen oder 3 Dateien, nur gruen und nicht im Plan-Modus', () => {
    const i = { status: 'success' as const, verifyGreen: true, mode: 'auto' as const, stages: 0, files: 3 }
    expect(autoTriggerDue(i)).toBe(true)
    expect(autoTriggerDue({ ...i, files: 2 })).toBe(false)
    expect(autoTriggerDue({ ...i, files: 0, stages: 3 })).toBe(true)
    expect(autoTriggerDue({ ...i, verifyGreen: false })).toBe(false)
    expect(autoTriggerDue({ ...i, status: 'incomplete' })).toBe(false)
    expect(autoTriggerDue({ ...i, mode: 'plan' })).toBe(false)
  })

  it('Aufgabe: letzte echte Benutzernachricht, ohne Ausloese-Satz und ohne Fix-Auftrag', () => {
    const m = (role: ChatMessage['role'], content: string): ChatMessage => ({ role, content, createdAt: 1 })
    const msgs = [m('user', 'Baue einen Zähler für Wörter.'), m('assistant', '## Fertig'), m('user', fixInstruction('x', [])), m('user', 'prüf das unabhängig')]
    expect(taskFromMessages(msgs)).toBe('Baue einen Zähler für Wörter.')
    expect(triggerOnly('kann ich dem trauen?')).toBe(true)
    expect(triggerOnly('Baue einen Parser für INI-Dateien und prüf das unabhängig')).toBe(false)
  })

  function manager(o: Partial<PrueferManagerDeps> & { flow?: PrueferManagerDeps['runFlow'] } = {}): { m: PrueferManager; events: PrueferState[]; dir: string; started: { task: string }[]; fixes: string[] } {
    const dir = project({})
    const events: PrueferState[] = []
    const started: { task: string }[] = []
    const fixes: string[] = []
    const report: TrustReport = buildTrustReport({ task: 't', check: check([]), results: [res(T1, 'gruen', 'ok')], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })
    const m = new PrueferManager({
      stateDir: () => join(dir, 'pruefer'),
      broadcast: (s) => events.push(s),
      getSession: () => ({ cwd: dir, messages: [{ role: 'user', content: 'Baue summe().', createdAt: 1 }] }),
      runFlow: o.flow ?? (async (a) => (started.push({ task: a.task }), report)),
      startFix: (_s, t) => (fixes.push(t), { runId: `fix${fixes.length}` }),
      waitRun: async () => ({ status: 'success' }),
      autoEnabled: () => true,
      ...o
    })
    return { m, events, dir, started, fixes }
  }
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
  const end = (o: Partial<Parameters<PrueferManager['onRunEnd']>[0]> = {}): Parameters<PrueferManager['onRunEnd']>[0] => ({ runId: 'r1', sessionId: 's1', userInput: 'Baue summe() in drei Dateien.', status: 'success', verifyGreen: true, mode: 'auto', stages: 0, files: 3, ...o })

  it('Manager: automatisch nach groesserem Auftrag, Bericht gespeichert und gemeldet; Einstellung aus = kein Start', async () => {
    const a = manager()
    a.m.onRunEnd(end())
    await tick()
    // Welle 22: Grundlage ist der erste Benutzerauftrag des Chats, der Auftrag des Laufs kommt dazu
    expect(a.started).toEqual([{ task: 'Baue summe().\n\nAktueller Auftrag:\nBaue summe() in drei Dateien.' }])
    const last = a.events[a.events.length - 1]!
    expect(last.phase).toBe('fertig')
    expect(last.trigger).toBe('automatisch')
    expect(last.report?.level).toBe('belegt')
    expect(JSON.parse(readFileSync(join(a.dir, 'pruefer', 's1.json'), 'utf8')).phase).toBe('fertig')
    const b = manager({ autoEnabled: () => false })
    b.m.onRunEnd(end())
    await tick()
    expect(b.started).toEqual([])
    const c = manager()
    c.m.onRunEnd(end({ files: 1 }))
    await tick()
    expect(c.started).toEqual([])
  })

  it('Manager: Stichwort nimmt die vorige Aufgabe; Knopf nimmt die Aufgabe des Laufs; zweiter Start wird abgewiesen', async () => {
    const a = manager()
    a.m.onRunEnd(end({ runId: 'r0', userInput: 'Baue einen Wortzähler.', files: 0 }))
    a.m.onRunEnd(end({ runId: 'r1', userInput: 'kann ich dem trauen?', files: 0 }))
    await tick()
    expect(a.started).toEqual([{ task: 'Baue summe().' }]) // aus dem Verlauf der Sitzung (getSession)
    expect(a.m.start('s1', 'knopf', { runId: 'r0' }).ok).toBe(true)
    await tick()
    expect(a.started[1]).toEqual({ task: 'Baue summe().\n\nAktueller Auftrag:\nBaue einen Wortzähler.' })
    let release!: () => void
    const b = manager({ flow: () => new Promise<TrustReport>((r) => { release = () => r(buildTrustReport({ task: 't', check: check([]), results: [], verdicts: [], discarded: [], foundFiles: [], rounds: 0, win: false })) }) })
    expect(b.m.start('s1', 'knopf').ok).toBe(true)
    expect(b.m.start('s1', 'knopf')).toEqual({ ok: false, error: expect.stringContaining('läuft schon') })
    release()
    await tick()
    expect(b.m.isRunning('s1')).toBe(false)
  })

  it('Manager: Frage -> Antwort -> Fix-Lauf; Fix-Laeufe loesen keine neue Pruefung aus; unterbrochener Stand', async () => {
    const a = manager({
      flow: async (f) => {
        const ans = await f.ask({ id: '1:t', file: T1, question: 'Soll leer 0 liefern?', reason: 'offen', excerpt: '...' })
        expect(ans).toEqual({ choice: 'code', note: 'ja' })
        const r = await f.fix('Befund')
        expect(r.ok).toBe(true)
        return buildTrustReport({ task: f.task, check: check([]), results: [res(T1, 'gruen', 'ok')], verdicts: [], discarded: [], foundFiles: [T1], rounds: 1, win: false })
      }
    })
    expect(a.m.start('s1', 'knopf').ok).toBe(true)
    await tick()
    const q = a.events.find((e) => e.phase === 'frage')!
    expect(q.question?.question).toBe('Soll leer 0 liefern?')
    expect(a.m.answer('s1', 'falsch', 'code')).toBe(false)
    expect(a.m.answer('s1', '1:t', 'code', 'ja')).toBe(true)
    await tick()
    expect(a.fixes).toEqual(['Befund'])
    expect(a.m.isFixRun('fix1')).toBe(true)
    expect(a.events[a.events.length - 1]!.report?.fixed).toBe(1)
    const before = a.events.length
    a.m.onRunEnd(end({ runId: 'fix1', files: 5 }))
    await tick()
    expect(a.events.length).toBe(before)
    // gespeicherter "laeuft"-Stand ohne aktiven Ablauf = unterbrochen
    const b = manager()
    mkdirSync(join(b.dir, 'pruefer'), { recursive: true })
    writeFileSync(join(b.dir, 'pruefer', 's9.json'), JSON.stringify({ sessionId: 's9', trigger: 'knopf', phase: 'laeuft', progress: 'x', round: 1, startedAt: 1, updatedAt: 1 }))
    expect(b.m.state('s9')?.phase).toBe('fehler')
  })

  it('Fernzugriff: App darf starten, Stand holen, antworten, stoppen und bekommt die Aenderungen', () => {
    for (const ch of [IPC.PRUEFER_START, IPC.PRUEFER_STATE, IPC.PRUEFER_ANSWER, IPC.PRUEFER_STOP]) expect(ALLOWED_CALLS.has(ch), ch).toBe(true)
    expect(FORWARD_EVENTS.has(IPC.PRUEFER_CHANGED)).toBe(true)
  })

  it('Verwerfen eines Tests ist idempotent und haelt den Grund fest', () => {
    const d = prueferProject()
    discardPrueferTest(d, T2, 'Grund A')
    discardPrueferTest(d, T2, 'Grund B')
    expect(readManifest(d)!.discarded).toEqual({ 't2.pruefer.mjs': 'Grund B' })
  })
})

describe('Welle 19 Punkt 6: SearXNG-Wiederholung und blockierte Suchmaschinen', () => {
  const ctx = (): ToolContext => ({ cwd: process.cwd(), commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal })
  const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  afterEach(() => vi.unstubAllGlobals())
  SEARX_RETRY.delayMs = 0

  it('0 Treffer -> einmal wiederholen; zweite Antwort mit Treffern wird genommen', async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ results: [], unresponsive_engines: [['google', 'CAPTCHA']] })).mockResolvedValueOnce(json({ results: [{ title: 'T', url: 'https://e.org/1', content: 'k' }] }))
    vi.stubGlobal('fetch', f)
    const r = await webSearchTool.run({ query: 'forge' }, ctx())
    expect(f).toHaveBeenCalledTimes(2)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('1. T')
  })

  it('auch nach der Wiederholung 0 Treffer -> blockierte Suchmaschinen werden genannt', async () => {
    const f = vi.fn(async () => json({ results: [], unresponsive_engines: [['google', 'CAPTCHA'], ['bing', 'timeout'], ['google', 'CAPTCHA']] }))
    vi.stubGlobal('fetch', f)
    const r = await webSearchTool.run({ query: 'forge' }, ctx())
    expect(f).toHaveBeenCalledTimes(2)
    expect(r.output).toContain('Keine Treffer (auch nicht nach einer Wiederholung nach 3 s)')
    expect(r.output).toContain('Blockierte bzw. stumme Suchmaschinen: google (CAPTCHA), bing (timeout).')
  })

  it('keine Antwort -> Wiederholung, dann verstaendliche Meldung; Treffer mit stummen Suchmaschinen nennen sie dazu', async () => {
    const f = vi.fn(async () => { throw new TypeError('fetch failed') })
    vi.stubGlobal('fetch', f)
    const r = await webSearchTool.run({ query: 'x' }, ctx())
    expect(f).toHaveBeenCalledTimes(2)
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Auch die Wiederholung nach 3 s brachte keine Antwort.')
    vi.stubGlobal('fetch', vi.fn(async () => json({ results: [{ title: 'A', url: 'https://a.org' }], unresponsive_engines: [['duckduckgo', 'Suspended: too many requests']] })))
    const ok = await webSearchTool.run({ query: 'x' }, ctx())
    expect(ok.output).toContain('duckduckgo (Suspended: too many requests)')
    expect(formatUnresponsive(['qwant', ['brave']])).toEqual(['qwant', 'brave'])
  })

  it('Wartezeit 3 s ist der Standard (im Test auf 0 gesetzt)', async () => {
    const mod = await import('../src/core/tools/web_search')
    expect(mod.SEARX_RETRY).toBe(SEARX_RETRY)
    expect(readFileSync(join(process.cwd(), 'src', 'core', 'tools', 'web_search.ts'), 'utf8')).toContain('delayMs: 3000')
  })
})
