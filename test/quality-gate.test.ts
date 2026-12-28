// Welle 12a: Qualitaet am Abschluss - Kritiker-Runde (1), Test-Waechter (3), erst reproduzieren rot->gruen (2).
// Nur erfundene Testdaten, Modell = Mock-Server.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX } from '@core/index'
import { REJECTED_BY_USER } from '@core/agent'
import type { ChatMessage, RunEvent, RunOptions } from '@core/types'
import {
  CRITIC_MAX_ROUNDS, HARNESS_CRITIC_FINDING_PREFIX, HARNESS_CRITIC_PREFIX, HARNESS_REPRO_PREFIX, HARNESS_TEST_GUARD_PREFIX, REPRO_MAX_REJECTIONS, SettingsSchema
} from '@core/types'
import { buildChangeDiff, criticPrompt, diffRedFlags, parseCriticVerdict, unifiedDiff } from '@core/review/critic'
import {
  checkTestGuard, countTestCases, deletedTestFilesByCommand, isTestFile, mergeBaseline, parseTestCount, scanTestChanges, userAllowsTestRemoval
} from '@core/verify/testguard'
import { isFixIntent, REPRO_NOTE, ReproTracker } from '@core/verify/repro'
import { parseDirectives } from '@core/prompts/directives'
import { isHarnessMessage, visibleUserText } from '@core/prompts/harness-display'

// ---------------------------------------------------------------------------
// Reine Funktionen
// ---------------------------------------------------------------------------
describe('Kritiker: Diff und Urteil', () => {
  it('unifiedDiff zeigt Zeilen raus/rein mit Kopf und Hunk', () => {
    const d = unifiedDiff('src/a.ts', 'eins\nzwei\ndrei\n', 'eins\nZWEI\ndrei\nvier\n')
    expect(d).toContain('--- a/src/a.ts')
    expect(d).toContain('+++ b/src/a.ts')
    expect(d).toMatch(/^@@ -1,3 \+1,4 @@$/m)
    expect(d).toContain('-zwei')
    expect(d).toContain('+ZWEI')
    expect(d).toContain('+vier')
    expect(unifiedDiff('x', 'gleich\n', 'gleich\n')).toBe('')
    expect(unifiedDiff('neu.ts', null, 'a\n')).toContain('--- /dev/null')
  })
  it('buildChangeDiff kuerzt mit Vermerk', () => {
    const big = Array.from({ length: 2000 }, (_, i) => `zeile ${i}`).join('\n')
    const d = buildChangeDiff([{ path: 'g.txt', before: null, after: big }], 500)
    expect(d.length).toBeLessThan(700)
    expect(d).toContain('Diff gekürzt')
  })
  it('diffRedFlags findet TODO/Platzhalter und grosse Loeschungen', () => {
    const before = Array.from({ length: 40 }, (_, i) => `x${i}`).join('\n')
    const flags = diffRedFlags([
      { path: 'a.ts', before: 'a\n', after: 'a\n// TODO: später\n' },
      { path: 'b.ts', before, after: 'x0\n' }
    ])
    expect(flags.some((f) => f.startsWith('a.ts') && f.includes('TODO'))).toBe(true)
    expect(flags.some((f) => f.startsWith('b.ts') && f.includes('entfernt'))).toBe(true)
  })
  it('parseCriticVerdict: OK, Maengel, unklar', () => {
    expect(parseCriticVerdict('KRITIK OK')).toEqual({ ok: true, findings: '' })
    expect(parseCriticVerdict('**KRITIK OK**\nAlles erledigt.').ok).toBe(true)
    const f = parseCriticVerdict('KRITIK: MÄNGEL\n- a.txt: Zeile vier fehlt\n- b.ts: Randfall leer')
    expect(f.ok).toBe(false)
    expect(f.findings).toBe('- a.txt: Zeile vier fehlt\n- b.ts: Randfall leer')
    expect(parseCriticVerdict('Kurz geprüft.\nKRITIK: MAENGEL\n- x').ok).toBe(false)
    expect(parseCriticVerdict('Sieht gut aus.')).toMatchObject({ ok: true, unclear: true })
  })
  it('criticPrompt enthaelt Aufgabe, Diff, Pruefauftrag und Antwortformat', () => {
    const p = criticPrompt('Baue X', '+neu', ['a.ts: TODO'], 1, 2)
    expect(p.startsWith(`${HARNESS_CRITIC_PREFIX} 1/2`)).toBe(true)
    expect(p).toContain('Baue X')
    expect(p).toContain('```diff\n+neu\n```')
    expect(p).toContain('- a.ts: TODO')
    expect(p).toContain('KRITIK OK')
    expect(p).toContain('KRITIK: MÄNGEL')
  })
})

describe('Test-Waechter: Testanzahl aus verify-Ausgaben', () => {
  it('vitest, jest, pytest, cargo, ctest, mocha, go', () => {
    expect(parseTestCount(' Test Files  3 passed (3)\n      Tests  1 failed | 11 passed | 2 skipped (14)\n')).toEqual({ runner: 'vitest', total: 14, passed: 11, failed: 1, skipped: 2 })
    expect(parseTestCount('\u001b[2m      Tests \u001b[22m 5 passed (5)')).toMatchObject({ runner: 'vitest', total: 5 })
    expect(parseTestCount('Tests:       1 failed, 2 skipped, 11 passed, 14 total')).toEqual({ runner: 'jest', total: 14, passed: 11, failed: 1, skipped: 2 })
    expect(parseTestCount('===== 12 passed, 1 skipped in 0.52s =====')).toEqual({ runner: 'pytest', total: 13, passed: 12, failed: 0, skipped: 1 })
    expect(parseTestCount('3 failed, 9 passed in 1.20s')).toMatchObject({ runner: 'pytest', total: 12, failed: 3 })
    expect(parseTestCount('test result: ok. 4 passed; 0 failed; 1 ignored; 0 measured\ntest result: ok. 2 passed; 0 failed; 0 ignored;')).toEqual({ runner: 'cargo', total: 7, passed: 6, failed: 0, skipped: 1 })
    expect(parseTestCount('100% tests passed, 0 tests failed out of 12')).toMatchObject({ runner: 'ctest', total: 12, failed: 0 })
    expect(parseTestCount('  12 passing (30ms)\n  1 pending\n')).toMatchObject({ runner: 'mocha', total: 13, skipped: 1 })
    expect(parseTestCount('--- PASS: TestA (0.00s)\n--- SKIP: TestB (0.00s)')).toMatchObject({ runner: 'go', total: 2, skipped: 1 })
    expect(parseTestCount('Build ok\nexit 0')).toBeNull()
  })
  it('mergeBaseline: groesste Anzahl, wenigste Skips', () => {
    const a = { runner: 'vitest', total: 10, passed: 10, failed: 0, skipped: 1 }
    const b = { runner: 'vitest', total: 8, passed: 8, failed: 0, skipped: 3 }
    expect(mergeBaseline(mergeBaseline(null, a), b)).toMatchObject({ total: 10, skipped: 1 })
  })
})

describe('Test-Waechter: Diff-Scan', () => {
  const orig = "describe('m', () => {\n  it('addiert', () => { expect(add(1, 2)).toBe(3) })\n  it('subtrahiert', () => { expect(sub(3, 1)).toBe(2) })\n})\n"
  it('erkennt Testdateien', () => {
    for (const p of ['src/a.test.ts', 'b.spec.js', 'test_x.py', 'x_test.go', 'tests/foo.rs', 'src/__tests__/a.tsx', 'FooTest.java', 'tests/math_test.cpp']) expect(isTestFile(p), p).toBe(true)
    for (const p of ['src/a.ts', 'testing.py', 'contest.ts', 'docs/test.md']) expect(isTestFile(p), p).toBe(false)
  })
  it('.skip, .only, xit, @pytest.mark.skip, #[ignore] -> abgelehnt', () => {
    expect(scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace("it('subtrahiert'", "it.skip('subtrahiert'") }])[0]).toContain('skip')
    expect(scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace("it('addiert'", "it.only('addiert'") }])).toHaveLength(1)
    expect(scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace("it('addiert'", "xit('addiert'") }])).toHaveLength(1)
    expect(scanTestChanges([{ path: 'test_m.py', before: 'def test_a():\n    assert f() == 1\n', after: '@pytest.mark.skip\ndef test_a():\n    assert f() == 1\n' }])).toHaveLength(1)
    expect(scanTestChanges([{ path: 'tests/m.rs', before: '#[test]\nfn a() {}\n', after: '#[test]\n#[ignore]\nfn a() {}\n' }])).toHaveLength(1)
  })
  it('weniger Testfaelle, auskommentierte asserts, geloeschte Testdatei -> abgelehnt', () => {
    const fewer = scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace(/  it\('subtrahiert'.*\n/, '') }])
    expect(fewer.join(' ')).toContain('entfernt')
    const commented = scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace('{ expect(sub(3, 1)).toBe(2) }', '{\n    // expect(sub(3, 1)).toBe(2)\n  }') }])
    expect(commented.join(' ')).toContain('auskommentiert')
    expect(scanTestChanges([{ path: 'm.test.ts', before: orig, after: null }])[0]).toContain('gelöscht')
  })
  it('neue Tests, Nicht-Testdateien und neu angelegte Testdateien sind ok', () => {
    expect(scanTestChanges([{ path: 'm.test.ts', before: orig, after: orig.replace('})\n', "  it('neu', () => { expect(1).toBe(1) })\n})\n") }])).toEqual([])
    expect(scanTestChanges([{ path: 'src/m.ts', before: 'a', after: 'describe.skip(x)' }])).toEqual([])
    expect(scanTestChanges([{ path: 'neu.test.ts', before: null, after: orig }])).toEqual([])
    expect(countTestCases(orig)).toBe(2)
  })
  it('Loeschen per Befehl', () => {
    expect(deletedTestFilesByCommand('rm -f src/a.test.ts')).toEqual(['src/a.test.ts'])
    expect(deletedTestFilesByCommand('npm run build && git rm tests/test_x.py')).toEqual(['tests/test_x.py'])
    expect(deletedTestFilesByCommand('del /q b.spec.js')).toEqual(['b.spec.js'])
    expect(deletedTestFilesByCommand('rm -rf dist build')).toEqual([])
    expect(deletedTestFilesByCommand('npm test')).toEqual([])
  })
  it('checkTestGuard: weniger Tests laut verify-Ausgabe', () => {
    const base = { runner: 'vitest', total: 12, passed: 12, failed: 0, skipped: 0 }
    const r = checkTestGuard({ baseline: base, current: { ...base, total: 11, passed: 11 }, changes: [], deletedByCommand: [] })
    expect(r.ok).toBe(false)
    expect(r.reasons[0]).toContain('vorher 12, jetzt 11')
    expect(checkTestGuard({ baseline: base, current: base, changes: [], deletedByCommand: [] }).ok).toBe(true)
  })
  it('Benutzer verlangt selbst das Loeschen/Ueberspringen -> Waechter aus', () => {
    expect(userAllowsTestRemoval('lösche den veralteten Test für den Export')).toBe(true)
    expect(userAllowsTestRemoval('skip the flaky tests')).toBe(true)
    expect(userAllowsTestRemoval('die Tests sind rot, behebe den Fehler')).toBe(false)
  })
})

describe('Erst reproduzieren: Absicht und Nachweis', () => {
  it('nur fix/broken/debug', () => {
    expect(isFixIntent(parseDirectives('behebe den Fehler im Login').intents)).toBe(true)
    expect(isFixIntent(parseDirectives('der Build geht nicht').intents)).toBe(true)
    expect(isFixIntent(parseDirectives('das Programm stürzt ab').intents)).toBe(true)
    expect(isFixIntent(parseDirectives('füge einen Export-Knopf hinzu').intents)).toBe(false)
    expect(isFixIntent(parseDirectives('erkläre mir die Architektur').intents)).toBe(false)
  })
  it('ReproTracker: rot -> Aenderung -> gruen', () => {
    const t = new ReproTracker()
    t.onTarget('node t.js', true) // gruen ohne rot zaehlt nicht
    expect(t.satisfied()).toBe(false)
    t.onTarget('node t.js', false)
    t.onTarget('node  t.js ', true) // gruen ohne Aenderung dazwischen zaehlt nicht
    expect(t.satisfied()).toBe(false)
    t.onTarget('node t.js', false)
    t.onChange()
    t.onTarget('node t.js', true)
    expect(t.satisfied()).toBe(true)
  })
  it('ReproTracker: volles verify rot vor der ersten Aenderung, danach gruen', () => {
    const t = new ReproTracker()
    t.onFullVerify(false, false)
    t.onChange()
    t.onFullVerify(true, true)
    expect(t.satisfied()).toBe(true)
    const u = new ReproTracker()
    u.onChange()
    u.onFullVerify(false, true) // rot erst NACH einer Aenderung -> kein Nachweis des urspruenglichen Fehlers
    u.onFullVerify(true, true)
    expect(u.satisfied()).toBe(false)
  })
})

describe('Einstellungen Welle 12a', () => {
  it('Standard an', () => {
    const s = SettingsSchema.parse({})
    expect(s.agent.criticReview).toBe(true)
    expect(s.agent.testGuard).toBe(true)
    expect(s.agent.reproFirst).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Agent-Schleife gegen den Mock-Server
// ---------------------------------------------------------------------------
let srv: MockServer
let cwd: string
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-quality-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`
const CHECK_DREI = VERIFY_DREI // gleicher Befehl als gezielter Nachweis

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `q-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Ergänze in a.txt die Zeilen drei und vier.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 90,
    verifyCommand: VERIFY_DREI,
    stages: false,
    autoLearn: false,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const msgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const userMsgs = (ev: RunEvent[]) => msgs(ev).filter((m) => m.role === 'user').map((m) => m.content)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind) as Extract<RunEvent, { type: 'loop_guard' }>[]
const lastContent = (i: number): string => {
  const ms = srv.requests[i].body.messages as { content: string }[]
  return String(ms[ms.length - 1].content)
}
function expectValidHistory(): void {
  for (const req of srv.requests) {
    const ms = req.body.messages as { role: string; tool_calls?: unknown[] }[]
    for (let i = 0; i < ms.length; i++) {
      const k = ms[i].tool_calls?.length ?? 0
      for (let j = 1; j <= k; j++) expect(ms[i + j]?.role).toBe('tool')
    }
  }
}
/** KV-Cache: Systemprompt und Tool-Liste in allen Anfragen byte-identisch. */
function expectStablePrefix(): void {
  const sys = JSON.stringify((srv.requests[0].body.messages as unknown[])[0])
  const tools = JSON.stringify(srv.requests[0].body.tools)
  for (const r of srv.requests) {
    expect(JSON.stringify((r.body.messages as unknown[])[0])).toBe(sys)
    expect(JSON.stringify(r.body.tools)).toBe(tools)
  }
}

const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const verifyTarget = (target: string): MockTurn => ({ toolCalls: [{ name: 'verify', arguments: { target } }] })
const fertig = (t = '## Fertig\n- Geändert: a.txt'): MockTurn => ({ content: t })

describe('Kritiker-Runde (Agent)', () => {
  it('findet absichtlich unvollstaendigen Diff -> neue Arbeitsrunde -> Abschluss nach KRITIK OK', async () => {
    const ev = await run([
      write('eins\nzwei\ndrei\n'), // "vier" fehlt absichtlich, verify prueft nur "drei"
      verify,
      fertig(),
      { content: 'KRITIK: MÄNGEL\n- a.txt: Zeile vier fehlt' },
      write('eins\nzwei\ndrei\nvier\n'),
      verify,
      fertig('## Fertig\n- Geändert: a.txt (drei, vier)'),
      { content: 'KRITIK OK' }
    ], { criticReview: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true, finalMessage: '## Fertig\n- Geändert: a.txt (drei, vier)' })
    expect(srv.requests).toHaveLength(8)
    // Kritiker-Anfrage: letzte Nachricht = Pruefauftrag mit Aufgabe und Diff
    const crit = lastContent(3)
    expect(crit.startsWith(`${HARNESS_CRITIC_PREFIX} 1/${CRITIC_MAX_ROUNDS}`)).toBe(true)
    expect(crit).toContain('Ergänze in a.txt die Zeilen drei und vier.')
    // Welle 72: die Aenderung steht noch oben im Verlauf -> nur der Dateiname statt des Diffs
    expect(crit).toContain('- a.txt (+1/−0)')
    expect(crit).not.toContain('+drei')
    expect(crit).not.toContain('+vier')
    // Befund steht im Verlauf, das Modell arbeitet weiter
    expect(lastContent(4).startsWith(HARNESS_CRITIC_FINDING_PREFIX)).toBe(true)
    expect(lastContent(4)).toContain('Zeile vier fehlt')
    // zweite Kritik sieht beide Zeilen (Welle 72: als Kurzangabe je Datei)
    expect(lastContent(7)).toContain('- a.txt (+2/−0)')
    expect(guards(ev, 'critic')).toHaveLength(2)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\nvier\n')
    // Harness-Nachrichten sind im Chat unsichtbar
    expect(msgs(ev).filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_CRITIC_PREFIX)).every((m) => isHarnessMessage(m))).toBe(true)
    expectValidHistory()
    expectStablePrefix()
  })

  it('KRITIK OK beim ersten Mal: Abschluss, nichts am Verlauf angehaengt', async () => {
    const ev = await run([write('eins\nzwei\ndrei\nvier\n'), verify, fertig(), { content: 'KRITIK OK' }], { criticReview: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv.requests).toHaveLength(4)
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_CRITIC_PREFIX))).toBe(false)
    expect(guards(ev, 'critic')[0].detail).toContain('keine Mängel')
  })

  it('Rundenbegrenzung: hoechstens CRITIC_MAX_ROUNDS Kritiken, danach Abschluss', async () => {
    const ev = await run([
      write('eins\nzwei\ndrei\n'), verify,
      fertig(), { content: 'KRITIK: MÄNGEL\n- a.txt: vier fehlt' },
      fertig(), { content: 'KRITIK: MÄNGEL\n- a.txt: vier fehlt immer noch' },
      fertig('## Fertig – vier war nicht verlangt')
    ], { criticReview: true })
    expect(CRITIC_MAX_ROUNDS).toBe(2)
    expect(srv.requests).toHaveLength(7)
    expect(guards(ev, 'critic')).toHaveLength(2)
    expect(doneEv(ev)).toMatchObject({ status: 'success', finalMessage: '## Fertig – vier war nicht verlangt' })
    expectValidHistory()
  })

  it('Tool-Aufruf statt Urteil zaehlt als kein Befund; ohne criticReview keine Kritik', async () => {
    let ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig(), { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }], { criticReview: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    expect(guards(ev, 'critic')[0].detail).toContain('kein eindeutiges Urteil')
    await srv.close()
    ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig()])
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    expect(srv.requests).toHaveLength(3)
    expect(guards(ev, 'critic')).toHaveLength(0)
  })

  it('auch nach Auto-Verify gruen (Kritiker-Auftrag an Tool-Ergebnis gefaltet)', async () => {
    const ev = await run([write('eins\nzwei\ndrei\nvier\n'), fertig(), { content: 'KRITIK OK' }], { criticReview: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(lastContent(2)).toContain(HARNESS_CRITIC_PREFIX)
    const lastMsg = (srv.requests[2].body.messages as { role: string }[]).at(-1)!
    expect(lastMsg.role).toBe('tool')
  })
})

describe('Test-Waechter (Agent)', () => {
  // Erfundenes Mini-Projekt: m.test.js mit zwei Tests, verify zaehlt sie und druckt eine vitest-artige Zusammenfassung.
  const TESTS = "it('addiert', () => {})\nit('subtrahiert', () => {})\n"
  const CHECK = `node -e "const s=require('fs').readFileSync('m.test.js','utf8');const all=(s.match(/\\bit(\\.skip)?\\(/g)||[]).length;const sk=(s.match(/it\\.skip\\(/g)||[]).length;console.log(' Tests  '+(all-sk)+' passed'+(sk?' | '+sk+' skipped':'')+' ('+all+')')"`
  beforeEach(async () => { await writeFile(join(cwd, 'm.test.js'), TESTS) })

  it('lehnt .skip ab; nach Wiederherstellen Abschluss', async () => {
    const ev = await run([
      verify,
      write(TESTS.replace("it('subtrahiert'", "it.skip('subtrahiert'"), 'm.test.js'),
      verify,
      fertig('## Fertig'),
      write(TESTS, 'm.test.js'),
      verify,
      fertig('## Fertig – Tests unverändert')
    ], { verifyCommand: CHECK, testGuard: true, userInput: 'Mach die Tests grün.' })
    const rej = userMsgs(ev).filter((c) => c.startsWith(HARNESS_TEST_GUARD_PREFIX))
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('skip')
    expect(rej[0]).toContain('übersprungene') // auch die Testanzahl aus der verify-Ausgabe
    expect(guards(ev, 'test_guard')).toHaveLength(1)
    expect(doneEv(ev)).toMatchObject({ status: 'success', finalMessage: '## Fertig – Tests unverändert' })
  })

  it('lehnt weniger Tests ab (geloeschter Testfall)', async () => {
    const ev = await run([
      verify,
      write("it('addiert', () => {})\n", 'm.test.js'),
      verify,
      fertig('## Fertig')
    ], { verifyCommand: CHECK, testGuard: true, userInput: 'Mach die Tests grün.' })
    const rej = userMsgs(ev).filter((c) => c.startsWith(HARNESS_TEST_GUARD_PREFIX))
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('vorher 2, jetzt 1')
    expect(rej[0]).toContain('entfernt')
    // Skript erschoepft -> Lauf endet mit Fehler, aber nie als success
    expect(doneEv(ev)?.status).not.toBe('success')
  })

  it('besteht das Modell darauf, endet der Lauf als incomplete (nicht success)', async () => {
    const ev = await run([
      verify,
      write("it('addiert', () => {})\n", 'm.test.js'),
      verify,
      fertig(), fertig(), fertig(), fertig()
    ], { verifyCommand: CHECK, testGuard: true, userInput: 'Mach die Tests grün.' })
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expect(doneEv(ev).finalMessage).toContain(HARNESS_TEST_GUARD_PREFIX)
  })

  it('Benutzer will den Test loeschen -> kein Einspruch; ohne testGuard ebenso', async () => {
    let ev = await run([verify, write("it('addiert', () => {})\n", 'm.test.js'), verify, fertig()], { verifyCommand: CHECK, testGuard: true, userInput: 'Lösche den Test subtrahiert.' })
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    await srv.close()
    await writeFile(join(cwd, 'm.test.js'), TESTS)
    ev = await run([verify, write("it('addiert', () => {})\n", 'm.test.js'), verify, fertig()], { verifyCommand: CHECK, userInput: 'Mach die Tests grün.' })
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    expect(guards(ev, 'test_guard')).toHaveLength(0)
  })
})

describe('Erst reproduzieren rot -> gruen (Agent)', () => {
  const FIX = 'Behebe den Fehler: in a.txt fehlt drei.'

  it('Fix-Absicht mit rot -> gruen-Nachweis: Hinweis unsichtbar, keine Ablehnung', async () => {
    const ev = await run([
      verifyTarget(CHECK_DREI), // rot
      write('eins\nzwei\ndrei\n'),
      verifyTarget(CHECK_DREI), // gruen
      verify,
      fertig()
    ], { reproFirst: true, userInput: FIX })
    const first = userMsgs(ev)[0]
    expect(first).toContain(REPRO_NOTE)
    expect(visibleUserText(first)).toBe(FIX)
    const outs = ev.filter((e) => e.type === 'tool_result').map((e) => (e as { output: string }).output.split('\n')[0])
    expect(outs[0]).toMatch(/^VERIFY ZIEL ROT \(exit 1\)/)
    expect(outs[2]).toMatch(/^VERIFY ZIEL GRÜN/)
    // gezielter Nachweis ist kein volles verify
    expect(ev.filter((e) => e.type === 'verify_result')).toHaveLength(1)
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_REPRO_PREFIX))).toBe(false)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('volles verify rot vor dem Fix reicht als Nachweis', async () => {
    const ev = await run([verify, write('eins\nzwei\ndrei\n'), verify, fertig()], { reproFirst: true, userInput: FIX })
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_REPRO_PREFIX))).toBe(false)
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
  })

  it('ohne Nachweis: Ablehnung, Rundenbegrenzung, danach Abschluss mit Warnung', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig(), fertig(), fertig()], { reproFirst: true, userInput: FIX })
    const rej = userMsgs(ev).filter((c) => c.startsWith(`${HARNESS_REPRO_PREFIX}: Abschluss nicht akzeptiert`))
    expect(rej).toHaveLength(REPRO_MAX_REJECTIONS)
    expect(guards(ev, 'repro').at(-1)!.detail).toContain('ohne rot→grün-Nachweis abgeschlossen')
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv.requests).toHaveLength(5)
  })

  it('greift nur bei Fix-Absicht (Feature: kein Hinweis, keine Ablehnung)', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig()], { reproFirst: true, userInput: 'Füge in a.txt eine Zeile drei hinzu.' })
    expect(userMsgs(ev)[0]).not.toContain(HARNESS_REPRO_PREFIX)
    expect(guards(ev, 'repro')).toHaveLength(0)
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    expect(srv.requests).toHaveLength(3)
  })

  it('reproFirst aus: Fix ohne Nachweis wird angenommen', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig()], { userInput: FIX })
    expect(userMsgs(ev)[0]).not.toContain(HARNESS_REPRO_PREFIX)
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
  })

  it('verify mit target fragt im Modus manual nach (beliebiger Befehl), verify ohne target nicht', async () => {
    const asked: string[] = []
    const ev = await run([verifyTarget('node -e "process.exit(1)"'), verify, { content: 'Ergebnis oben.' }], {
      mode: 'manual', userInput: 'Zeig mir den Stand.', askPermission: async (c) => { asked.push(`${c.name}:${String(c.arguments.target ?? '')}`); return false }
    })
    expect(asked).toEqual(['verify:node -e "process.exit(1)"'])
    const outs = ev.filter((e) => e.type === 'tool_result').map((e) => (e as { output: string }).output)
    expect(outs[0]).toBe(REJECTED_BY_USER)
    expect(outs[1]).toMatch(/^VERIFY GRÜN|^VERIFY ROT/)
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toBe(false)
  })
})
