// Welle 20: Feinschliff aus dem echten task8-Lauf. Nur erfundene Testdaten; Modell = Mock-Server (simuliert einen Cache-Platz und
// optional eine Qwen-Chat-Vorlage mit Denkbloecken). Befehle laufen im eigenen Testordner unter dem System-Temp.
//   1. Zusammenfassen nur identischer Befehle; Bremse zaehlt aehnliche Schritte nur mit gleichem Fehler-Fingerabdruck
//   2. Testprogramme im Projekt: Systemprompt-Regel, Hinweis an der Tool-Ausgabe, Liste + "Aufräumen"
//   3. KV-Cache-Diagnose: Ursache (Harness-Hinweis als Benutzer-Nachricht -> Chat-Vorlage rendert neu) nachgestellt und behoben,
//      keine Server-Flag-Tipps mehr
//   4. Gewinner-Gedanke mit Fehlpfad auch fuer eigene Tests und ueber Etappen hinweg
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '../src/core/agent'
import { toOpenAiMessages } from '../src/core/llm/openai-client'
import { judgeCache, promptSegments, templateRerender, TIP_PREFIX, REASON_TEMPLATE_PREFIX, type SentPrompt } from '../src/core/llm/kvcache'
import { LoopBrake, groupRepeatedCalls, exactCallKey, LOOP_BRAKE_TEXT } from '../src/core/review/loop-brake'
import { HARNESS_STRAY_PREFIX, isExecutableMagic, isBinaryName, newStrayBinaries, listProjectFiles } from '../src/core/tools/stray-binaries'
import { buildSystemPrompt } from '../src/core/prompts/system'
import { OwnTestTracker, ownTestThought, buildOwnTestPoint, OWN_TEST_TAG } from '../src/core/memory/own-test-learn'
import { detectProjectKind } from '../src/core/memory/learn'
import { recordStrayFiles, cleanStrayFiles, strayFilesOf } from '../src/main/stray-files'
import { REFLECT_REQUEST } from '../src/core/review/reflection'
import { TASKS_TOOL, type ChatMessage, type ContextStats, type MemoryPoint, type RunEvent, type RunOptions } from '../src/core/types'

const WIN = process.platform === 'win32'
let srv: MockServer | null = null
let cwd = ''
let n = 0

afterEach(async () => {
  await srv?.close()
  srv = null
  if (cwd) await rm(cwd, { recursive: true, force: true })
  cwd = ''
})

async function project(prefix = 'forge-w20-'): Promise<string> {
  cwd = await mkdtemp(join(tmpdir(), prefix))
  return cwd
}

function memoryMock(): { api: RunOptions['memory']; points: MemoryPoint[] } {
  const points: MemoryPoint[] = []
  const api = {
    recall: () => [],
    list: () => points,
    remember: (p: { title: string; body: string; tags: string[]; project?: string | null }) => {
      const point = { id: `p${points.length + 1}`, title: p.title, body: p.body, tags: p.tags, createdAt: 1, updatedAt: 1, uses: 0 } as unknown as MemoryPoint
      points.push(point)
      return point
    }
  }
  return { api: api as unknown as RunOptions['memory'], points }
}

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; opts: RunOptions }> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `w20-${++n}`, sessionId: `s-w20-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Schreibe einen Test und mach ihn grün.',
    maxToolRounds: 30, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', syntaxCheck: false,
    stages: false, autoLearn: false, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
  await agent.startRun(opts, (e) => events.push(e))
  return { events, opts }
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const loopGuards = (ev: RunEvent[], kind: string) => (ev.filter((e) => e.type === 'loop_guard') as Extract<RunEvent, { type: 'loop_guard' }>[]).filter((g) => g.kind === kind)
const cmdTurn = (command: string, content = '', reasoning = ''): MockTurn => ({ ...(content ? { content } : {}), ...(reasoning ? { reasoning } : {}), toolCalls: [{ name: 'run_command', arguments: { command } }] })
const measured = (ev: RunEvent[]): ContextStats[] => ev.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: ContextStats }).stats).filter((s) => !s.pendingCache && typeof s.cacheHitPct === 'number')

// ---------------------------------------------------------------------------------------------------------------------------
// 1. Zusammenfassen und Schleifen-Bremse
// ---------------------------------------------------------------------------------------------------------------------------
// task8-Folge: jede Runde eine ANDERE sed-Korrektur derselben Datei, danach Kompilieren/Testen; die Fehler wechseln (A, B, A, B, C),
// zum Schluss TEST_OK. Das ist echter Fortschritt - weder Hinweis noch Anhalten.
const SEDS = ["s/read_u16le/read_u16/", "s/uint16_t v/uint32_t v/", "s/>> 8/<< 8/", "s/buf\\[1\\]/buf[0]/", "s/return v;/return v \\& 0xffff;/", "s/OK_A/OK/"]
const ERR = {
  A: "t_bytes.cpp:12:5: error: 'read_u16le' was not declared in this scope",
  B: 't_bytes.cpp:20: main: Assertion `bt::read_u16(buf) == 0x0201` failed.',
  C: 't_bytes.cpp:31:9: error: no match for operator== (operand types are bt::Hex and int)'
}

describe('1. Nur identische Befehle zusammenfassen, Bremse mit Fehler-Fingerabdruck', () => {
  it('Anzeige: verschiedene sed-Korrekturen bleiben einzeln, nur wirklich identische (Leerraum egal) werden zusammengefasst', () => {
    const c = (id: string, command: string) => ({ id, name: 'run_command', arguments: { command } })
    const calls = SEDS.map((s, i) => c(`s${i}`, `sed -i '${s}' /tmp/t_bytes.cpp && g++ -std=c++17 -o /tmp/t_bytes /tmp/t_bytes.cpp && /tmp/t_bytes`))
    const runs = groupRepeatedCalls(calls, () => true)
    expect(runs.every((r) => !r.repeated)).toBe(true)
    expect(runs).toHaveLength(SEDS.length)
    const same = [c('a', 'g++ -o /tmp/t /tmp/t.cpp && /tmp/t'), c('b', 'g++  -o /tmp/t   /tmp/t.cpp &&\t/tmp/t'), c('c', 'g++ -o /tmp/t /tmp/t.cpp && /tmp/t'), c('d', 'g++ -o /tmp/t2 /tmp/t.cpp && /tmp/t2')]
    expect(groupRepeatedCalls(same, () => true).map((r) => [r.repeated, r.calls.map((x) => x.id).join('')])).toEqual([[true, 'abc'], [false, 'd']])
    expect(exactCallKey('edit_file', { path: 'a.ts', old_string: 'x  y' })).toBe(exactCallKey('edit_file', { old_string: 'x y', path: 'a.ts' }))
    expect(exactCallKey('edit_file', { path: 'a.ts', old_string: '0x0807' })).not.toBe(exactCallKey('edit_file', { path: 'a.ts', old_string: '0x0708' }))
  })

  it('Bremse: ähnlicher Befehl zählt nur mit gleichem Fehler – wechselnde Fehler (A, B, A, B, C) sind Fortschritt', () => {
    const b = new LoopBrake()
    const seq: (keyof typeof ERR)[] = ['A', 'B', 'A', 'B', 'C']
    const verdicts = seq.map((k, i) => b.observe({ round: i + 1, name: 'run_command', args: { command: `sed -i '${SEDS[i]}' t_bytes.cpp && g++ -o /tmp/t t_bytes.cpp && /tmp/t` }, ok: false, output: `exit 1 in 40ms\n${ERR[k]}` }))
    expect(verdicts.map((v) => v.action)).toEqual(['none', 'none', 'none', 'none', 'none'])
    expect(verdicts.map((v) => v.count)).toEqual([1, 1, 1, 2, 1])
    // derselbe Fehler bleibt eine Schleife
    const s = new LoopBrake()
    expect([1, 2, 3].map((r) => s.observe({ round: r, name: 'run_command', args: { command: `sed -i 's/${r}/x/' t.cpp && ./t` }, ok: false, output: `exit 1\n${ERR.B}` }).action)).toEqual(['none', 'none', 'hint'])
  })

  it.skipIf(WIN)('task8-Folge im Agenten (echte sed-Befehle, Mock-Modell): kein Hinweis, kein Anhalten, Ende grün', async () => {
    const d = await project()
    await writeFile(join(d, 't_bytes.cpp'), 'TOKEN_A\n')
    // check.js meldet je nach Inhalt einen anderen Fehler: A, B, A, B, C, dann TEST_OK
    await writeFile(join(d, 'check.js'), [
      "const fs = require('fs'); const t = fs.readFileSync(__dirname + '/t_bytes.cpp', 'utf8').trim()",
      `const map = ${JSON.stringify({ TOKEN_A: ERR.A, TOKEN_B: ERR.B, TOKEN_A2: ERR.A, TOKEN_B2: ERR.B, TOKEN_C: ERR.C })}`,
      "if (t === 'TOKEN_OK') { console.log('TEST_OK'); process.exit(0) }",
      "console.error(map[t] || 'unbekannt'); process.exit(1)"
    ].join('\n'))
    const steps = ['TOKEN_A', 'TOKEN_B', 'TOKEN_A2', 'TOKEN_B2', 'TOKEN_C', 'TOKEN_OK']
    const script: MockTurn[] = [cmdTurn(`node ${d}/check.js`, 'Ich teste zuerst.')]
    for (let i = 1; i < steps.length; i++) script.push(cmdTurn(`sed -i 's/${steps[i - 1]}/${steps[i]}/' ${d}/t_bytes.cpp && node ${d}/check.js`, `Korrektur ${i}: nächster Fehler.`))
    script.push({ content: '## Fertig\n- Geändert: t_bytes.cpp\n- Prüfbefehl: node check.js → grün\n- Ergebnis: TEST_OK' })
    const { events } = await run(script)
    const outs = toolMsgs(events).map((m) => m.content)
    expect(outs.some((o) => o.includes('TEST_OK'))).toBe(true)
    expect(outs.some((o) => o.includes(LOOP_BRAKE_TEXT))).toBe(false)
    expect(loopGuards(events, 'loop')).toHaveLength(0)
    expect(doneEv(events).status).toBe('success')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// 2. Testprogramme im Projekt
// ---------------------------------------------------------------------------------------------------------------------------
const ELF = (file: string): string => `node -e "require('fs').writeFileSync(process.argv[1], Buffer.from([0x7f,0x45,0x4c,0x46,2,1,1]))" ${JSON.stringify(file)}`

describe('2. Testprogramme gehören nach /tmp bzw. .forge/tmp', () => {
  it('Systemprompt hat die Regel (einmalige Präfix-Änderung), plattformneutral', () => {
    const p = buildSystemPrompt('/tmp/erfunden', 'npm test')
    expect(p).toContain('6b. Eigene Test- und Probeprogramme')
    expect(p).toContain('/tmp (Windows: %TEMP%) oder .forge/tmp/')
    expect(buildSystemPrompt('/tmp/erfunden', 'npm test')).toBe(p) // deterministisch -> KV-Präfix stabil
  })

  it('Erkennung: Name bzw. ELF/PE/Mach-O-Kopf; Text bleibt unberührt', () => {
    expect(['a.out', 'x.o', 'Y.OBJ', 't.exe'].every(isBinaryName)).toBe(true)
    expect(['a.cpp', 'out.txt', 'readme.o.md'].some(isBinaryName)).toBe(false)
    expect(isExecutableMagic(Uint8Array.from([0x7f, 0x45, 0x4c, 0x46]))).toBe(true)
    expect(isExecutableMagic(Uint8Array.from([0x4d, 0x5a, 0, 0]))).toBe(true)
    expect(isExecutableMagic(Uint8Array.from([0xcf, 0xfa, 0xed, 0xfe]))).toBe(true)
    expect(isExecutableMagic(Buffer.from('#inc'))).toBe(false)
  })

  it('neue Binärdateien im Projekt, nicht in build/ oder node_modules, git-ignorierte nicht', async () => {
    const d = await project()
    await mkdir(join(d, 'build'))
    await mkdir(join(d, 'src'))
    await writeFile(join(d, 'src', 'core.h'), '#pragma once\n')
    const before = await listProjectFiles(d)
    await writeFile(join(d, 'a.out'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1]))
    await writeFile(join(d, 'src', 'probe'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1])) // ohne Endung, ELF-Kopf
    await writeFile(join(d, 'build', 'x.o'), 'obj')
    await writeFile(join(d, 'notizen.txt'), 'Text\n')
    expect(await newStrayBinaries(d, before)).toEqual(['a.out', 'src/probe'])
    if (spawnSync('git', ['--version']).status === 0) {
      spawnSync('git', ['init', '-q'], { cwd: d })
      await writeFile(join(d, '.gitignore'), 'a.out\n')
      expect(await newStrayBinaries(d, before)).toEqual(['src/probe'])
    }
  })

  it.skipIf(WIN)('Agent: a.out im Projekt -> Hinweis an der Tool-Ausgabe + Ereignis stray_files; /tmp bleibt still', async () => {
    const d = await project()
    const outside = join(tmpdir(), `forge-w20-probe-${process.pid}-${n}`)
    const { events } = await run([
      cmdTurn(ELF(join(d, 'a.out'))),
      cmdTurn(ELF(outside)),
      cmdTurn(`node -e "require('fs').writeFileSync('notiz.txt','x')"`),
      { content: '## Fertig\n- Geändert: -\n- Prüfbefehl: node → grün\n- Ergebnis: ok' }
    ])
    await rm(outside, { force: true })
    const outs = toolMsgs(events).map((m) => m.content)
    expect(outs[0]).toContain(HARNESS_STRAY_PREFIX)
    expect(outs[0]).toContain('a.out')
    expect(outs[0]).toContain('/tmp oder .forge/tmp/')
    expect(outs[1]).not.toContain(HARNESS_STRAY_PREFIX)
    expect(outs[2]).not.toContain(HARNESS_STRAY_PREFIX)
    const stray = events.filter((e) => e.type === 'stray_files') as Extract<RunEvent, { type: 'stray_files' }>[]
    expect(stray.map((e) => e.paths)).toEqual([['a.out']])
    expect(existsSync(join(d, 'a.out'))).toBe(true) // nie automatisch geloescht
    // Systemprompt des Laufs enthaelt die Regel
    expect(JSON.stringify(srv!.requests[0].body.messages?.[0])).toContain('6b. Eigene Test- und Probeprogramme')
  })

  it('Aufräumen (Hauptprozess): nur gemeldete, noch binäre Dateien im Projekt; nichts außerhalb', async () => {
    const d = await project()
    await writeFile(join(d, 'a.out'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1]))
    await writeFile(join(d, 't.o'), 'objekt')
    await writeFile(join(d, 'jetzt-text'), 'inzwischen Text\n')
    await writeFile(join(d, 'bleibt.cpp'), 'int main(){}\n')
    recordStrayFiles('run-w20-clean', d, ['a.out', 't.o', 'jetzt-text', '../draussen.o', 'fehlt.o'])
    expect(strayFilesOf('run-w20-clean')).toHaveLength(5)
    const r = await cleanStrayFiles('run-w20-clean')
    expect(r.removed.sort()).toEqual(['a.out', 't.o'])
    expect(r.kept.sort()).toEqual(['../draussen.o', 'fehlt.o', 'jetzt-text'])
    expect(existsSync(join(d, 'a.out'))).toBe(false)
    expect(existsSync(join(d, 'jetzt-text'))).toBe(true)
    expect(existsSync(join(d, 'bleibt.cpp'))).toBe(true)
    expect(strayFilesOf('run-w20-clean')).toEqual([])
    expect(await cleanStrayFiles('unbekannt')).toEqual({ removed: [], kept: [] })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// 3. KV-Cache-Diagnose
// ---------------------------------------------------------------------------------------------------------------------------
const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`
const writeA = (content: string, text = ''): MockTurn => ({ ...(text ? { content: text } : {}), toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content } }], thinkTemplate: true })
const verifyTurn: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }], thinkTemplate: true }

describe('3. KV-Cache: Ursache nachgestellt (Qwen-Vorlage mit Denkblöcken) und behoben', () => {
  it('Harness-Hinweis nach verify rot (Reflexion) ist keine Benutzer-Nachricht mehr -> kein Fehltreffer, kein "Engine verworfen"', async () => {
    await project('forge-w20-kv-')
    await writeFile(join(cwd, 'a.txt'), 'eins\n')
    const { events } = await run([
      writeA('eins\nzwei\n' + 'x'.repeat(16000)), // grosser Schritt nach der Benutzer-Nachricht
      verifyTurn, // rot -> Reflexion verlangt (Harness-Hinweis)
      writeA('eins\nzwei\ndrei\n', 'Hypothese: Zeile drei fehlt\nBeleg: FAIL: drei fehlt\nÄnderung: Zeile drei anhängen'),
      verifyTurn,
      { content: '## Fertig\n- Geändert: a.txt\n- Prüfbefehl: node → grün\n- Ergebnis: drei da', thinkTemplate: true }
    ], { verifyCommand: VERIFY_DREI, reflection: true, model: { thinking: 'adaptive' } as RunOptions['model'] })
    expect(doneEv(events).status).toBe('success')
    // Der Reflexions-Hinweis steht im Verlauf (Anzeige/Speicher) weiter als eigene Harness-Nachricht ...
    const msgs = events.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
    expect(msgs.some((m) => m.role === 'user' && m.content === REFLECT_REQUEST)).toBe(true)
    // ... geht im Request aber an das verify-Ergebnis (keine neue Benutzer-Nachricht mitten im Auftrag)
    const req3 = srv!.requests[2].body.messages as { role: string; content: string }[]
    expect(req3.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(req3.at(-1)!.role).toBe('tool')
    expect(req3.at(-1)!.content).toContain(REFLECT_REQUEST)
    const st = measured(events)
    expect(st.length).toBeGreaterThanOrEqual(4)
    for (const s of st.slice(1)) {
      expect(s.lastCacheMissReason, JSON.stringify(s.cacheHistory?.at(-1))).toBeUndefined()
      expect(s.cacheHitPct!).toBeGreaterThanOrEqual(70)
    }
  })

  it('toOpenAiMessages: Harness direkt nach Tool-Ergebnis wird angehängt; echte Nachrichten und Harness nach Antworten bleiben', () => {
    const m = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1, ...extra })
    const out = toOpenAiMessages([
      m('user', 'Aufgabe'),
      m('assistant', '', { toolCalls: [{ id: 'c1', name: 'verify', arguments: {} }] }),
      m('tool', 'VERIFY ROT', { toolCallId: 'c1' }),
      m('user', '[Harness] Reflexion: drei Zeilen'),
      m('user', '[Harness] Fehlerstellen: a.txt:1'),
      m('assistant', '## Fertig'),
      m('user', '[Harness] Abschluss abgelehnt'),
      m('user', 'Steuern: bitte auch b')
    ]) as { role: string; content: string }[]
    expect(out.map((x) => x.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user', 'user'])
    expect(out[2].content).toBe('VERIFY ROT\n\n[Harness] Reflexion: drei Zeilen\n\n[Harness] Fehlerstellen: a.txt:1')
  })

  it('Diagnose nennt bei neuer Benutzer-Nachricht nach Werkzeugschritten die Chat-Vorlage statt "Engine"; nie Server-Flags', () => {
    const SYS = { role: 'system', content: 'S'.repeat(4000) }
    const prevMsgs = [SYS, { role: 'user', content: 'Aufgabe' }, { role: 'assistant', content: 'x'.repeat(40000) }, { role: 'tool', content: 'ok' }]
    const prevOwn: SentPrompt = { tag: 'main:s', segs: promptSegments('m', 'k', prevMsgs), at: 1 }
    const cur = promptSegments('m', 'k', [...prevMsgs, { role: 'assistant', content: 'weiter' }, { role: 'tool', content: 'ok' }, { role: 'user', content: 'Steuern: bitte auch b' }])
    const rr = templateRerender(prevOwn.segs, cur)!
    expect(rr.fromIndex).toBe(2)
    const keep = rr.keepTokens
    const v = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: { cacheTokens: keep, promptEvalTokens: 10200, promptEvalMs: 3000 } })!
    expect(v.miss).toBe(true)
    expect(v.reason!.startsWith(REASON_TEMPLATE_PREFIX)).toBe(true)
    expect(v.tip!.startsWith(TIP_PREFIX)).toBe(true)
    // ohne neue Benutzer-Nachricht: wirklich Engine - Hinweis ohne Server-Flags
    const cur2 = promptSegments('m', 'k', [...prevMsgs, { role: 'assistant', content: 'weiter' }, { role: 'tool', content: 'ok' }])
    expect(templateRerender(prevOwn.segs, cur2)).toBeNull()
    const e = judgeCache({ tag: 'main:s', cur: cur2, prevOwn, prevSlot: prevOwn, timings: { cacheTokens: 0, promptEvalTokens: 12000, promptEvalMs: 3000 } })!
    expect(e.reason).toMatch(/^Engine hat den Cache verworfen/)
    for (const t of [v.tip!, e.tip!, e.reason!]) {
      expect(t).not.toMatch(/--cache|--parallel|ttl|llama-swap .*setzen/)
    }
    expect(e.tip!.startsWith('Server-Einstellungen nicht ändern; Ursache: ')).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// 4. Gewinner-Gedanke fuer eigene Tests (ueber Etappen)
// ---------------------------------------------------------------------------------------------------------------------------
describe('4. Lernen: eigener Test rot -> Gedanke -> grün, auch über Etappen', () => {
  it('Tracker: Gewinner = Gedanke der Änderung vor dem Grün, Fehlpfad = gescheiterter Versuch', () => {
    const t = new OwnTestTracker()
    const cmd = { command: 'g++ -std=c++17 -o /tmp/t_pe /tmp/t_pe.cpp && /tmp/t_pe' }
    const red = "exit 1 in 30ms\nt_pe.cpp:40: main: Assertion `sec.name == '.rdat'` failed."
    expect(t.observe({ name: 'run_command', args: cmd, ok: false, output: red, thought: 'Ich teste die Sections.' })).toBeNull()
    t.observe({ name: 'edit_file', args: { path: 'pe/pe.h' }, ok: true, output: 'ok', thought: 'Die Grenzprüfung in pe.h ist falsch.', change: 'pe/pe.h Zeilen 10-12 ersetzt' })
    expect(t.observe({ name: 'run_command', args: cmd, ok: false, output: red, thought: 'Wieder rot.' })).toBeNull()
    t.observe({ name: 'edit_file', args: { path: '/tmp/t_pe.cpp' }, ok: true, output: 'ok', thought: "Eigener Test falsch: '.rdat' ist ein Multi-Char-Literal, kein String – memcmp mit \".rdat\" nutzen.", change: '/tmp/t_pe.cpp Zeilen 40 ersetzt' })
    const win = t.observe({ name: 'run_command', args: cmd, ok: true, output: 'exit 0 in 20ms\nTEST_OK', thought: 'Nochmal testen.' })!
    expect(win.winner).toContain('Multi-Char-Literal')
    expect(win.wrong).toEqual(['Die Grenzprüfung in pe.h ist falsch.'])
    const p = buildOwnTestPoint(win, detectProjectKind(tmpdir(), null))!
    expect(p.body).toContain("Gewinner-Hypothese: Eigener Test falsch: '.rdat' ist ein Multi-Char-Literal")
    expect(p.body).toContain('Nicht die Ursache war: Die Grenzprüfung in pe.h ist falsch.')
    expect(p.tags).toContain(OWN_TEST_TAG)
    expect(p.tags).toContain('reflexion')
    expect(ownTestThought('', 'Hmm. Erst lese ich die Datei genau. Das Literal ist ein int. Also ist mein eigener Test falsch und nicht der Parser.')).toBe('Das Literal ist ein int. Also ist mein eigener Test falsch und nicht der Parser.')
    expect(ownTestThought('Hypothese: Test falsch\nBeleg: Zeile 40\nÄnderung: memcmp')).toBe('Test falsch')
  })

  it.skipIf(WIN)('Agent mit Etappen: rot in Etappe 1, Fehlpfad, grün in Etappe 2 -> ein Lernpunkt mit Gewinner und Fehlpfad', async () => {
    const d = await project()
    // Erfundener eigener Test: check.js ist gruen, sobald t_pe.txt "memcmp" enthaelt (der Test war falsch, nicht pe.h)
    await writeFile(join(d, 't_pe.txt'), "assert(name == '.rdat')\n")
    await writeFile(join(d, 'pe.h'), 'int x;\n')
    await writeFile(join(d, 'check.js'), [
      "const fs = require('fs'); const t = fs.readFileSync(__dirname + '/t_pe.txt', 'utf8')",
      "if (t.includes('memcmp')) { console.log('TEST_OK'); process.exit(0) }",
      "console.error(\"t_pe.cpp:40: main: Assertion `sec.name == '.rdat'` failed.\"); process.exit(1)"
    ].join('\n'))
    const test = `node ${d}/check.js`
    const mem = memoryMock()
    const { events } = await run([
      { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'PE-Parser', files: ['pe.h'] }, { title: 'Eigener Test', files: ['t_pe.txt'] }] } }] },
      // Etappe 1
      cmdTurn(test, 'Ich prüfe die Sections mit meinem Test.'),
      { content: 'Die Grenzprüfung in pe.h ist falsch.', toolCalls: [{ name: 'write_file', arguments: { path: 'pe.h', content: 'int x; // Grenze\n' } }] },
      cmdTurn(test, 'Erneut testen.'),
      { content: '## Fertig\n- Geändert: pe.h\n- Prüfbefehl: verify → grün\n- Ergebnis: Etappe 1' },
      // Etappe 2
      { content: "Eigener Test falsch: '.rdat' ist ein Multi-Char-Literal, kein String.", toolCalls: [{ name: 'write_file', arguments: { path: 't_pe.txt', content: 'assert(memcmp(name, ".rdat", 5) == 0)\n' } }] },
      cmdTurn(test, 'Test erneut ausführen.'),
      { content: '## Fertig\n- Geändert: t_pe.txt\n- Prüfbefehl: verify → grün\n- Ergebnis: Etappe 2' }
    ], { stages: true, memory: mem.api, reflectionLearn: true, projectMemory: false })
    expect(doneEv(events).status).toBe('success')
    expect(events.some((e) => e.type === 'tasks')).toBe(true)
    const own = mem.points.filter((p) => p.tags.includes(OWN_TEST_TAG))
    expect(own).toHaveLength(1)
    expect(own[0].body).toContain("Gewinner-Hypothese: Eigener Test falsch: '.rdat' ist ein Multi-Char-Literal")
    expect(own[0].body).toContain('Nicht die Ursache war: Die Grenzprüfung in pe.h ist falsch')
    expect(own[0].body).not.toContain(d) // keine absoluten Pfade
    expect(events.some((e) => e.type === 'memory')).toBe(true)
    expect(await readFile(join(d, 't_pe.txt'), 'utf8')).toContain('memcmp')
  })
})
