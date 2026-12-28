// Welle 12 – unabhaengige Pruefung (adversarial): alle Schalter zusammen, Fehlalarme des Test-Waechters, KV-Cache ueber
// mehrere Nachrichten, unsichtbare Harness-Texte, Smalltalk/Fragen ohne Kritiker, Plan-Modus unberuehrt, Windows/Linux,
// git-Checkpoints nie auf fremden Branches. Nur erfundene Testdaten; Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { HARNESS_CRITIC_PREFIX, HARNESS_EFFORT_PREFIX, TASKS_TOOL, type ChatMessage, type RunEvent, type RunOptions } from '../src/core/types'
import { isHarnessMessage, visibleUserText } from '../src/core/prompts/harness-display'
import { checkTestGuard, deletedTestFilesByCommand, parseTestCount, scanTestChanges } from '../src/core/verify/testguard'
import { detectTiers, runTiers, toolMissing, toolTargets } from '../src/core/verify/tiers'
import { beginCheckpoint, commitCheckpoint, finishCheckpoint } from '../src/core/git/checkpoint'
import { trimOutput } from '../src/core/tools/output'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

/** Alle Welle-12-Schalter des Kerns an (wie die Standard-Einstellungen). */
const ALL: Partial<RunOptions> = {
  criticReview: true, testGuard: true, reproFirst: true, effortHints: true, reflection: true, notes: true, tieredVerify: true, repoMap: true, knownFixes: true
}

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w12-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `w12-${++n}`, sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 30, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: VERIFY_DREI,
    stages: false, autoLearn: false, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking: 'adaptive', ...(over.model ?? {}) }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const msgs = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind)
const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }

/** Jede user-Nachricht im Chat ist entweder die eigene Eingabe (Harness-Block unsichtbar) oder eine reine Harness-Nachricht. */
function expectNoVisibleHarness(ev: RunEvent[], userInput: string): void {
  for (const m of msgs(ev).filter((x) => x.role === 'user')) {
    if (isHarnessMessage(m)) continue
    expect(visibleUserText(m.content).trim()).toBe(userInput)
  }
}

describe('Alle Schalter zusammen: keine Endlosschleife, begrenzte Runden', () => {
  it('stures Modell (Fehler-Absicht, Kritiker sagt immer MÄNGEL): Lauf endet nach wenigen Anfragen', async () => {
    const stubborn: MockTurn = { content: 'KRITIK: MÄNGEL\n- a.txt: angeblich fehlt noch etwas' }
    const userInput = 'Behebe den Fehler: in a.txt fehlt die Zeile drei.'
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, ...Array.from({ length: 40 }, () => stubborn)], { ...ALL, userInput })
    const d = doneEv(ev)
    expect(d).toBeTruthy()
    expect(d.status).toBe('success')
    // write, verify, 3x Abschluss (2 Ablehnungen ohne rot->gruen), 2 Kritiker-Runden + je ein Abschluss = 9
    // Welle 13c: + 3 Hinweise "Kein Tool-Call" (die sture Antwort hat kein "## Fertig"), danach gilt sie als Abschlussversuch
    expect(srv!.requests.length).toBeLessThanOrEqual(13)
    expect(guards(ev, 'nudge')).toHaveLength(1) // Welle 74: nach dem Anstoss dieselbe Antwort - sie gilt, kein weiterer Anstoss
    expect(guards(ev, 'critic')).toHaveLength(2)
    expect(guards(ev, 'repro').length).toBeGreaterThanOrEqual(2)
    expectNoVisibleHarness(ev, userInput)
  })

  it('Test-Waechter + Kritiker: stures Loeschen eines Tests endet als incomplete (keine Endlosschleife)', async () => {
    await writeFile(join(cwd, 'm.test.js'), "it('a', () => {})\nit('b', () => {})\n")
    const ev = await run(
      [write("it('a', () => {})\n", 'm.test.js'), write('eins\nzwei\ndrei\n'), verify, ...Array.from({ length: 20 }, () => ({ content: '## Fertig' }))],
      { ...ALL }
    )
    expect(doneEv(ev).status).toBe('incomplete')
    expect(guards(ev, 'test_guard').length).toBeGreaterThanOrEqual(3)
    expect(guards(ev, 'critic')).toHaveLength(0) // Kritiker erst nach bestandenem Test-Waechter
    expect(srv!.requests.length).toBeLessThanOrEqual(10)
  })
})

describe('Fragen/Smalltalk: keine Kritiker-Runde, kein Reproduktions-Zwang', () => {
  it('Smalltalk mit allen Schaltern: genau eine Anfrage', async () => {
    const ev = await run([{ content: 'Hallo! Woran arbeiten wir?' }], { ...ALL, userInput: 'hallo' })
    expect(doneEv(ev).status).toBe('success')
    expect(srv!.requests).toHaveLength(1)
    expect(guards(ev, 'critic')).toHaveLength(0)
    expectNoVisibleHarness(ev, 'hallo')
  })

  it('Frage, bei der nur ein Befehl lief (keine Datei geaendert): weder Kritiker noch rot->gruen-Ablehnung', async () => {
    const userInput = 'Warum geht der Test nicht? Erkläre es mir.'
    const ev = await run([{ toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "console.log(1)"' } }] }, { content: 'Weil drei fehlt.' }], { ...ALL, userInput, verifyCommand: 'node -e 0' })
    expect(doneEv(ev)).toMatchObject({ status: 'success', finalMessage: 'Weil drei fehlt.' })
    expect(guards(ev, 'critic')).toHaveLength(0)
    expect(guards(ev, 'repro')).toHaveLength(0)
    expect(srv!.requests).toHaveLength(2) // run_command, Antwort (Auto-Verify ohne Modellaufruf)
  })
})

describe('Reflexion: zurueckgehaltene Aenderung endet nicht still als Erfolg', () => {
  it('Abschluss direkt nach dem Zurueckhalten wird einmal abgelehnt, danach wird die Aenderung mit drei Zeilen geschrieben', async () => {
    const ev = await run([
      verify, // rot: drei fehlt
      write('eins\nzwei\ndrei\n'), // ohne Hypothese/Beleg/Aenderung -> zurueckgehalten
      { content: '## Fertig' }, // Datei unveraendert -> nicht akzeptiert
      { ...write('eins\nzwei\ndrei\n'), content: 'Hypothese: drei fehlt\nBeleg: FAIL: drei fehlt\nÄnderung: drei ergänzen' },
      verify,
      { content: '## Fertig' }
    ], { reflection: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(msgs(ev).some((m) => m.role === 'user' && m.content.includes('Abschluss nicht akzeptiert – deine letzte Änderung wurde NICHT ausgeführt'))).toBe(true)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
    expectNoVisibleHarness(ev, 'Ergänze in a.txt die Zeile drei.')
  })
})

describe('Plan-Modus unberuehrt', () => {
  it('alle Schalter an: kein Denkaufwand-Hinweis, kein gekapptes Denk-Budget, kein Kritiker', async () => {
    const userInput = 'Wie würdest du a.txt umbauen?'
    const ev = await run([{ content: 'Plan: 1. … 2. …' }], { ...ALL, userInput, mode: 'plan' })
    expect(doneEv(ev).status).toBe('success')
    const body = srv!.requests[0].body
    const user = (body.messages as { role: string; content: string }[]).filter((m) => m.role === 'user')
    expect(user.some((m) => m.content.includes(HARNESS_EFFORT_PREFIX))).toBe(false)
    expect(body.reasoning_budget).toBeUndefined() // Welle 13b: Server gibt das Budget vor
    expect(guards(ev, 'effort')).toHaveLength(0)
    expect(guards(ev, 'critic')).toHaveLength(0)
  })
})

describe('Kritiker in Etappen prueft nur die Etappe', () => {
  it('Pruefauftrag nennt die Etappe und schliesst spaetere Etappen ausdruecklich aus', async () => {
    const SET: MockTurn = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Zeile drei', files: ['a.txt'] }, { title: 'Zeile vier', files: ['a.txt'] }] } }] }
    const ev = await run(
      [SET, write('eins\nzwei\ndrei\n'), verify, { content: '## Fertig' }, { content: 'KRITIK OK' }, write('eins\nzwei\ndrei\nvier\n'), verify, { content: '## Fertig' }, { content: 'KRITIK OK' }],
      { criticReview: true, stages: true, userInput: 'Ergänze in a.txt die Zeilen drei und vier.' }
    )
    expect(doneEv(ev).status).toBe('success')
    const critic = srv!.requests.map((r) => (r.body.messages as { content: string }[]).at(-1)!.content).filter((c) => String(c).startsWith(HARNESS_CRITIC_PREFIX))
    expect(critic).toHaveLength(2)
    expect(critic[0]).toContain('Etappe: Zeile drei')
    expect(critic[0]).toContain('Prüfe NUR diese Etappe')
  })
})

describe('KV-Cache: drei Nachrichten einer Sitzung mit allen Schaltern', () => {
  it('Systemprompt und Tool-Liste in ALLEN Anfragen (auch Kritiker) byte-identisch, Harness unsichtbar', async () => {
    const history: ChatMessage[] = []
    const sys = new Set<string>()
    const tools = new Set<string>()
    const turns: { input: string; script: MockTurn[] }[] = [
      { input: 'hallo', script: [{ content: 'Hallo!' }] },
      { input: 'Behebe den Fehler: in a.txt fehlt drei.', script: [verify, { ...write('eins\nzwei\ndrei\n'), content: 'Hypothese: Zeile drei fehlt\nBeleg: FAIL: drei fehlt\nÄnderung: drei ergänzen' }, verify, { content: '## Fertig' }, { content: 'KRITIK: MÄNGEL\n- a.txt: Randfall' }, { content: '## Fertig, kein echter Mangel' }, { content: 'KRITIK OK' }] },
      { input: 'Was ist ein Mutex?', script: [{ content: 'Eine Sperre.' }] }
    ]
    for (const t of turns) {
      srv = await startMockServer(t.script)
      const opts: RunOptions = {
        runId: `kv-${++n}`, sessionId: 's-kv', cwd, mode: 'auto', messages: [...history], userInput: t.input, maxToolRounds: 20, commandTimeoutSec: 10,
        maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: VERIFY_DREI, stages: true, autoLearn: false, ...ALL,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking: 'adaptive' }
      }
      const ev: RunEvent[] = []
      await new ForgeAgent().startRun(opts, (e) => { ev.push(e); if (e.type === 'message') history.push(e.message) })
      expect(doneEv(ev).status).toBe('success')
      expectNoVisibleHarness(ev, t.input)
      for (const r of srv.requests) {
        sys.add(JSON.stringify((r.body.messages as unknown[])[0]))
        tools.add(JSON.stringify(r.body.tools))
        expect(r.body.reasoning_effort ?? null).toBe(srv.requests[0].body.reasoning_effort ?? null)
      }
      await srv.close()
      srv = null
    }
    expect(sys.size).toBe(1)
    expect(tools.size).toBe(1)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
  })
})

describe('Test-Waechter: keine Fehlalarme', () => {
  it('Umbenennen einer Testdatei in eine andere Testdatei ist kein Loeschen; Verschieben aus dem Testbereich schon', () => {
    expect(deletedTestFilesByCommand('git mv src/a.test.ts src/b.test.ts')).toEqual([])
    expect(deletedTestFilesByCommand('mv tests/test_x.py tests/test_y.py')).toEqual([])
    expect(deletedTestFilesByCommand('mv src/a.test.ts test/')).toEqual([])
    expect(deletedTestFilesByCommand('move tests\\test_a.py tests\\unit')).toEqual([]) // Windows, Ziel = Testordner
    expect(deletedTestFilesByCommand('mv src/a.test.ts src/a.ts.bak')).toEqual(['src/a.test.ts'])
    expect(deletedTestFilesByCommand('mv src/a.test.ts archiv/')).toEqual([]) // bleibt *.test.ts; ob der Runner sie noch findet, zeigt die Testanzahl
    expect(deletedTestFilesByCommand('mv tests alt')).toEqual(['tests'])
    expect(deletedTestFilesByCommand('rm -rf node_modules/paket/test/index.js')).toEqual([])
    expect(deletedTestFilesByCommand('del /q tests\\test_a.py')).toEqual(['tests\\test_a.py']) // Windows
  })

  it('"fit(" in Python ist kein fokussierter Test; in JS schon', () => {
    const py = scanTestChanges([{ path: 'tests/test_modell.py', before: 'def test_a():\n    assert 1\n', after: 'def test_a():\n    m = fit(daten)\n    assert m\n' }])
    expect(py).toEqual([])
    const js = scanTestChanges([{ path: 'a.test.js', before: "it('a', () => {})\n", after: "fit('a', () => {})\n" }])
    expect(js.join(' ')).toMatch(/skip\/only/)
  })

  it('zwei it() -> ein it.each(): zusammengefasst, nicht entfernt; ersatzlos entfernt bleibt ein Fund', () => {
    const before = "it('plus 1', () => { expect(plus(1)).toBe(2) })\nit('plus 2', () => { expect(plus(2)).toBe(3) })\n"
    const each = "it.each([[1, 2], [2, 3]])('plus %i', (a, b) => { expect(plus(a)).toBe(b) })\n"
    expect(scanTestChanges([{ path: 'p.test.ts', before, after: each }])).toEqual([])
    expect(scanTestChanges([{ path: 'p.test.ts', before, after: "it('plus 1', () => { expect(plus(1)).toBe(2) })\n" }]).join(' ')).toMatch(/entfernt/)
  })

  it('gekuerzte go-Ausgabe liefert keine (falsche) Testzahl; ctest zaehlt Skips aus der Liste am Ende', () => {
    const goLines = Array.from({ length: 200 }, (_, i) => `--- PASS: Test${i} (0.00s)`).join('\n')
    expect(parseTestCount(goLines)).toMatchObject({ runner: 'go', total: 200 })
    expect(parseTestCount(trimOutput(goLines, 60))).toBeNull()
    const ctestLines = [...Array.from({ length: 100 }, (_, i) => `${i + 1}/100 Test #${i + 1}: t${i} ....   Passed    0.01 sec`), '', '99% tests passed, 0 tests failed out of 100', '', 'The following tests did not run:', '\t 17 - t16 (Skipped)']
    const ct = parseTestCount(trimOutput(ctestLines.join('\n'), 60))
    expect(ct).toMatchObject({ runner: 'ctest', total: 100, skipped: 1 })
    // gleiche Zahlen vorher/nachher -> kein Grund
    expect(checkTestGuard({ baseline: ct, current: ct, changes: [], deletedByCommand: [] }).ok).toBe(true)
  })
})

describe('Gestufte Pruefung: Windows/Linux und keine falschen roten Stufen', () => {
  it('eslint nur fuer Dateien, die das volle verify auch lintet', () => {
    const p = mkdtempSync(join(tmpdir(), 'forge-w12-tier-'))
    mkdirSync(join(p, 'src'))
    mkdirSync(join(p, 'scripts'))
    mkdirSync(join(p, 'node_modules', 'eslint', 'bin'), { recursive: true })
    writeFileSync(join(p, 'node_modules', 'eslint', 'bin', 'eslint.js'), '')
    writeFileSync(join(p, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint src --ext .ts,.js' } }))
    expect(toolTargets(p, 'npm run lint && eslint src --ext .ts,.js', 'eslint')).toEqual(['src'])
    expect(detectTiers(p, 'npm run lint', ['scripts/x.js'], false)).toEqual([])
    const t = detectTiers(p, 'npm run lint', ['src/a.js', 'scripts/x.js'], false)
    expect(t).toHaveLength(1)
    expect(t[0].command).toContain('"src/a.js"')
    expect(t[0].command).not.toContain('scripts/x.js')
  })

  it('Python: Windows "python -m ruff", Linux "python3 -m ruff" (process.platform simuliert)', () => {
    const p = mkdtempSync(join(tmpdir(), 'forge-w12-py-'))
    writeFileSync(join(p, 'forge.json'), JSON.stringify({}))
    const v = 'ruff check . && python -m pytest -q'
    expect(detectTiers(p, v, ['app.py'], true)[0].command).toBe('python -m ruff check "app.py"')
    expect(detectTiers(p, v, ['app.py'], false)[0].command).toBe('python3 -m ruff check "app.py"')
    const orig = Object.getOwnPropertyDescriptor(process, 'platform')!
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      expect(detectTiers(p, v, ['app.py'])[0].command).toBe('python -m ruff check "app.py"')
    } finally {
      Object.defineProperty(process, 'platform', orig)
    }
  })

  it('fehlendes Werkzeug = Stufe ausgelassen statt rot; nur ausgelassene Stufen -> ran leer (volles verify)', async () => {
    expect(toolMissing(127, '')).toBe(true)
    expect(toolMissing(9009, '')).toBe(true) // cmd.exe
    expect(toolMissing(1, "Der Befehl \"ruff\" ist entweder falsch geschrieben oder konnte nicht gefunden werden.")).toBe(true)
    expect(toolMissing(1, '/usr/bin/python3: No module named mypy')).toBe(true)
    expect(toolMissing(1, 'src/a.ts(3,1): error TS2304')).toBe(false)
    const ctx = { cwd, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: null, signal: new AbortController().signal }
    const r = await runTiers([{ kind: 'typecheck', label: 'Lint (fehlt)', command: 'node -e "process.exit(127)"' }], ctx, 'npm test')
    expect(r.ok).toBe(true)
    expect(r.ran).toHaveLength(0)
    expect(r.output).toContain('übersprungen')
    const red = await runTiers([{ kind: 'typecheck', label: 'Typecheck', command: 'node -e "process.exit(2)"' }], ctx, 'npm test')
    expect(red.ok).toBe(false)
  })
})

let hasGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hasGit = false }
const g = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()

describe.skipIf(!hasGit)('git-Checkpoints veraendern nie fremde Branches', () => {
  it('Branches unveraendert; Commit nach Branch-Wechsel wird abgelehnt, fremder Branch bleibt unberuehrt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w12-git-'))
    g(dir, 'init', '-q', '-b', 'main')
    g(dir, 'config', 'user.name', 'Test Person')
    g(dir, 'config', 'user.email', 'test@beispiel.de')
    g(dir, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(dir, 'x.txt'), 'x\n')
    g(dir, 'add', '.')
    g(dir, 'commit', '-q', '-m', 'Start')
    g(dir, 'branch', 'fremd')
    const refsBefore = g(dir, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')
    const info = await beginCheckpoint(dir, 'lauf-w12')
    writeFileSync(join(dir, 'x.txt'), 'x\ny\n')
    const done = await finishCheckpoint(info!, { runId: 'lauf-w12', green: true, task: 'y ergänzen' })
    expect(g(dir, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')).toBe(refsBefore)
    // Benutzer wechselt auf einen anderen Branch (Aenderung wandert mit) -> Commit muss abgelehnt werden
    g(dir, 'checkout', '-q', 'fremd')
    await expect(commitCheckpoint(done, done.suggestion!)).rejects.toThrow(/fremd|ausgecheckt/)
    expect(g(dir, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')).toBe(refsBefore)
    // zurueck auf main -> Commit landet dort, "fremd" bleibt wie er war
    g(dir, 'checkout', '-q', 'main')
    const c = await commitCheckpoint(done, done.suggestion!)
    expect(g(dir, 'rev-parse', 'main')).toBe(c.committed)
    expect(g(dir, 'rev-parse', 'fremd')).toBe(info!.head)
    expect(g(dir, 'remote')).toBe('')
  })
})
