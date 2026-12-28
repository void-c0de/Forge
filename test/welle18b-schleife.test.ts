// Welle 18b: Schleifen-Bremse (task8-Schleife nachgebildet) und Vorwaermen eines leeren Chats. Modell = Mock-Server, nur erfundene
// Testdaten. Die Befehle arbeiten im eigenen Testordner unter dem System-Temp (z. B. /tmp/forge-schleife-…/t_core.cpp).
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, PREWARM_PLACEHOLDER, runEndText } from '../src/core/agent'
import { chatCompletion } from '../src/core/llm/openai-client'
import {
  LOOP_BRAKE_TEXT, LOOP_END_TAIL, LOOP_RETRY_NOTE, LOOP_RETRY_TEXT, LOOP_SKIPPED, HARNESS_LOOP_BRAKE_PREFIX, LoopBrake, loopBrakeNote,
  loopStopNote, callSignature, similarCall, commandHead, commandTarget, commandWrites, stripHeredocs, loopThoughts, loopErrorKey,
  textSimilarity, isLoopRetryInput, groupRepeatedCalls, repeatLabel
} from '../src/core/review/loop-brake'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'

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

/** Erfundenes Projekt: t_core.cpp (Test mit Erwartung 0x0807) und check.js, das wie das gebaute Testprogramm immer rot meldet. */
async function project(): Promise<string> {
  cwd = await mkdtemp(join(tmpdir(), 'forge-schleife-'))
  await writeFile(join(cwd, 't_core.cpp'), '#include <cassert>\nint main() { unsigned char buf[2] = {0x07, 0x08}; assert(read_u16(buf) == 0x0807); }\n')
  await writeFile(join(cwd, 'check.js'), [
    "const fs = require('fs'); const path = require('path')",
    "const f = path.join(__dirname, 't_core.cpp')",
    "const want = process.argv[2] || (/read_u16\\(buf\\) == (0x[0-9a-f]+)/i.exec(fs.readFileSync(f, 'utf8')) || [])[1] || '?'",
    "if (want === process.env.FORGE_TEST_OK || want === '0xffff') process.exit(0)",
    "console.error('t_core: ' + f + ':1: int main(): Assertion `read_u16(buf) == ' + want + \"' failed.\")",
    'process.exit(134)'
  ].join('\n'))
  await writeFile(join(cwd, 'core.txt'), 'erfundener Code\n')
  return cwd
}

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; opts: RunOptions }> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `schleife-${++n}`, sessionId: `s-schleife-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Schreibe einen Test für read_u16 und mach ihn grün.',
    maxToolRounds: 30, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', syntaxCheck: false,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await agent.startRun(opts, (e) => events.push(e))
  return { events, opts }
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const allMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const loopGuards = (ev: RunEvent[]) => (ev.filter((e) => e.type === 'loop_guard') as Extract<RunEvent, { type: 'loop_guard' }>[]).filter((g) => g.kind === 'loop')
const cmdTurn = (command: string, content = ''): MockTurn => ({ ...(content ? { content } : {}), toolCalls: [{ name: 'run_command', arguments: { command } }] })

// task8: dieselbe Gedankenzeile (Werte vertauscht), Test-Erwartung per sed hin und her, dazwischen der Test neu per cat-Heredoc
const thought = (a: string, b: string): string => `Der Test erwartet ${a}, aber read_u16 liefert ${b} – ich drehe die Erwartung in t_core.cpp um.`
const T1 = thought('0x0807', '0x0708')
const T2 = thought('0x0708', '0x0807')
const CAT = (d: string): string => `cat > ${d}/t_core.cpp << 'EOF'\n#include <cassert>\nint main() { unsigned char buf[2] = {0x07, 0x08}; assert(read_u16(buf) == 0x0807); }\nEOF\nnode ${d}/check.js`
const SED1 = (d: string): string => `sed -i 's/0x0807/0x0708/' ${d}/t_core.cpp && node ${d}/check.js`
const SED2 = (d: string): string => `sed -i 's/0x0708/0x0807/' ${d}/t_core.cpp && node ${d}/check.js`
const task8 = (d: string): MockTurn[] => [cmdTurn(CAT(d), T1), cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2), cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2), cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2), { content: '## Fertig' }]

describe('Signatur und Ähnlichkeit (rein)', () => {
  it('Heredoc-Körper, Zahlen und Hex-Werte zählen nicht; Befehlsanfang und Zieldatei', () => {
    expect(stripHeredocs("cat > /tmp/t_core.cpp << 'EOF'\nint x = 0x0807;\nEOF\ng++ -o /tmp/t /tmp/t_core.cpp")).toBe('cat > /tmp/t_core.cpp <<EOF\ng++ -o /tmp/t /tmp/t_core.cpp')
    expect(stripHeredocs('cat > f <<EOF\nnie beendet')).toBe('cat > f <<EOF')
    expect(stripHeredocs('cat <<<"x" && echo y')).toBe('cat <<<"x" && echo y')
    expect(commandHead("sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp && g++ x.cpp")).toBe('sed -i')
    expect(commandHead('cd build && make test')).toBe('make test')
    expect(commandHead('FOO=1 timeout 10 npm test -- a')).toBe('npm test')
    expect(commandTarget("sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp && g++ x.cpp")).toBe('/tmp/t_core.cpp')
    expect(commandTarget("cat > /tmp/t_core.cpp << 'EOF'\nx\nEOF")).toBe('/tmp/t_core.cpp')
    expect(commandTarget('g++ -std=c++17 -o /tmp/t_core /tmp/t_core.cpp src/core.cpp 2>&1')).toBe('/tmp/t_core.cpp')
    expect(commandWrites("sed -i 's/a/b/' src/core.cpp && cat x.txt > out.log 2>/dev/null && cp a.txt b.txt")).toEqual(['src/core.cpp', 'out.log', 'b.txt'])
    const a = callSignature('run_command', { command: SED1('/tmp') })
    const b = callSignature('run_command', { command: SED2('/tmp') })
    expect(a.text).toBe(b.text) // 0x0807/0x0708 normalisiert
    expect(similarCall(a, b)).toBe(true)
    // gleicher Befehlsanfang + gleiche Zieldatei, sonst verschieden
    expect(similarCall(callSignature('run_command', { command: 'sed -i "s/foo/bar/" src/a.cpp' }), callSignature('run_command', { command: "sed -i '/^#include/d;s/x/y/g' src/a.cpp" }))).toBe(true)
    expect(similarCall(callSignature('run_command', { command: 'sed -i "s/foo/bar/" src/a.cpp' }), callSignature('run_command', { command: 'sed -i "s/foo/bar/" src/b.cpp' }))).toBe(true) // > 80 % gleicher Text
    expect(similarCall(callSignature('run_command', { command: 'node lint.js --fix' }), callSignature('run_command', { command: 'python3 -m pytest -q tests/test_api.py' }))).toBe(false)
    expect(similarCall(callSignature('run_command', { command: CAT('/tmp') }), callSignature('run_command', { command: SED1('/tmp') }))).toBe(false)
    expect(textSimilarity('abc', 'abc')).toBe(1)
  })

  it('Gedankensätze und Fehler-Fingerabdruck ohne Zahlen/Hex/Pfade', () => {
    expect(loopThoughts(T1)).toEqual(loopThoughts(T2))
    expect(loopThoughts('ok.')).toEqual([])
    expect(loopThoughts('```\ncode im block wird ignoriert, ganz sicher\n```')).toEqual([])
    const e1 = "exit 134 in 41ms\nt_core: /tmp/a/t_core.cpp:1: int main(): Assertion `read_u16(buf) == 0x0807' failed.\n"
    const e2 = "exit 134 in 97ms\nt_core: /tmp/b/t_core.cpp:1: int main(): Assertion `read_u16(buf) == 0x0708' failed.\n\n[Harness] Schleifen-Bremse …"
    expect(loopErrorKey(e1)).toBe(loopErrorKey(e2))
    expect(loopErrorKey(e1)).not.toBe(loopErrorKey('exit 1 in 3ms\nerror: undefined reference to main'))
  })

  it('"Weiter – anders versuchen" wird erkannt (Knopf und getippt)', () => {
    expect(isLoopRetryInput(LOOP_RETRY_TEXT)).toBe(true)
    expect(isLoopRetryInput('anders versuchen')).toBe(true)
    expect(isLoopRetryInput('weiter')).toBe(false)
    expect(isLoopRetryInput('Versuche es anders mit Tabs')).toBe(false)
  })

  it('Bremse: 3 -> Hinweis, 6 -> Anhalten; Fortschritt (andere Datei, grün, der rote Befehl läuft, neuer Fehler) setzt zurück', () => {
    const red = (round: number, command: string, output = 'exit 1 in 5ms\nFAIL erwartet 0x0807'): ReturnType<LoopBrake['observe']> => b.observe({ round, name: 'run_command', args: { command }, ok: false, output })
    let b = new LoopBrake()
    expect([1, 2, 3, 4, 5, 6].map((r) => red(r, `node check.js 0x080${r}`).action)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
    b = new LoopBrake()
    red(1, 'node check.js 1'); red(2, 'node check.js 2')
    expect(b.observe({ round: 3, name: 'write_file', args: { path: 'src/core.cpp' }, ok: true, output: 'ok', writes: ['src/core.cpp'] }).reset).toBe('file')
    expect(red(4, 'node check.js 3').count).toBe(1)
    // dieselbe Datei noch einmal geaendert ist kein Fortschritt
    b.observe({ round: 5, name: 'edit_file', args: { path: 'src/core.cpp' }, ok: true, output: 'ok', writes: ['src/core.cpp'] })
    expect(red(6, 'node check.js 4').count).toBe(2)
    expect(b.observe({ round: 7, name: 'verify', args: {}, ok: true, output: 'VERIFY GRÜN', green: true }).reset).toBe('green')
    expect(red(8, 'node check.js 5').count).toBe(1)
    expect(red(9, 'node check.js 6').count).toBe(2)
    expect(b.observe({ round: 10, name: 'run_command', args: { command: 'node check.js 7' }, ok: true, output: 'exit 0 in 4ms' }).reset).toBe('passed')
    expect(red(11, 'node check.js 8').count).toBe(1)
    expect(red(12, 'node check.js 9', 'exit 1 in 5ms\nSyntaxError: Unexpected token').reset).toBe('error')
    expect(red(13, 'node check.js 10', 'exit 1 in 5ms\nSyntaxError: Unexpected token').count).toBe(2)
    // Welle 20: gezaehlt wird nur mit gleichem Fehler-Fingerabdruck - Pendeln zwischen zwei Fehlern zaehlt je Fehler getrennt
    expect(red(14, 'node check.js 11').count).toBe(1)
    expect(red(15, 'node check.js 12', 'exit 1 in 5ms\nSyntaxError: Unexpected token').count).toBe(3)
    // abgelehnt/ignoriert zaehlt nicht
    expect(b.observe({ round: 16, name: 'run_command', args: { command: 'node check.js 12' }, ok: false, output: 'vom Benutzer abgelehnt', ignore: true }).count).toBe(0)
  })

  it('Anzeige: gleiche rote Schritte hintereinander -> "N× derselbe Befehl (rot)"', () => {
    const c = (id: string, command: string) => ({ id, name: 'run_command', arguments: { command } })
    // Welle 20: nur wirklich identische Befehle (Leerraum egal); SED1/SED2 sind verschiedene Schritte
    const calls = [c('a', 'ls'), c('b', SED1('/tmp')), c('c', SED1('/tmp').replace(' && ', '  &&  ')), c('d', SED1('/tmp')), c('e', 'node other.js'), c('f', SED2('/tmp')), c('g', SED1('/tmp'))]
    const red = new Set(['b', 'c', 'd', 'e', 'f', 'g'])
    const runs = groupRepeatedCalls(calls, (x) => red.has(x.id))
    expect(runs.map((r) => [r.repeated, r.calls.map((x) => x.id).join('')])).toEqual([[false, 'a'], [true, 'bcd'], [false, 'e'], [false, 'f'], [false, 'g']])
    expect(repeatLabel(3, 'run_command')).toBe('3× derselbe Befehl (rot)')
    expect(repeatLabel(2, 'edit_file')).toBe('2× derselbe Schritt (rot)')
  })
})

describe.skipIf(WIN)('task8-Schleife (echte Befehle sed/cat, Mock-Modell)', () => {
  it('Hinweis ab der 3. Wiederholung an der Tool-Ausgabe, Anhalten bei der 6. mit Grund loop; Präfix bleibt byte-gleich', async () => {
    const d = await project()
    const { events } = await run(task8(d))
    const outs = toolMsgs(events).map((m) => m.content)
    expect(outs).toHaveLength(6)
    expect(outs[0]).toContain('Assertion `read_u16(buf) == 0x0807')
    expect(outs[1]).toContain('Assertion `read_u16(buf) == 0x0708') // sed hat wirklich getauscht
    expect(outs.slice(0, 2).some((o) => o.includes(LOOP_BRAKE_TEXT))).toBe(false)
    expect(outs[2].endsWith(loopBrakeNote(3))).toBe(true)
    expect(outs[3].endsWith(loopBrakeNote(4))).toBe(true)
    expect(outs[4].endsWith(loopBrakeNote(5))).toBe(true)
    expect(outs[5].endsWith(loopStopNote(6))).toBe(true)
    expect(LOOP_BRAKE_TEXT).toBe('Du drehst dich im Kreis. Hör auf, diesen Test zu reparieren. Prüfe, ob dein Test selbst falsch ist, lies die Spezifikation erneut und mach mit dem nächsten Schritt weiter.')
    // Lauf angehalten: Grund loop, "Weiter" moeglich, keine weitere Modellrunde
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', reason: 'loop', canContinue: true, verifyGreen: false })
    expect(srv!.requests).toHaveLength(6)
    expect(srv!.remaining()).toBe(2)
    expect(loopGuards(events).map((g) => g.detail.split(':')[0])).toEqual(['3× fast derselbe fehlgeschlagene Schritt', '4× fast derselbe fehlgeschlagene Schritt', '5× fast derselbe fehlgeschlagene Schritt', '6× fast derselbe fehlgeschlagene Schritt'])
    const end = allMsgs(events).at(-1)!
    expect(end.role).toBe('assistant')
    expect(end.content).toContain('## Nicht abgeschlossen')
    expect(end.content).toContain(runEndText('loop').split(':')[0])
    expect(end.content).toContain(LOOP_END_TAIL)
    // KV-Praefix: jeder Request setzt den vorigen byte-gleich fort (System, Tools, Verlauf); Hinweise nur in tool-Nachrichten
    const reqs = srv!.requests.map((r) => r.body)
    for (let i = 1; i < reqs.length; i++) {
      const prev = reqs[i - 1].messages as unknown[]
      expect(JSON.stringify((reqs[i].messages as unknown[]).slice(0, prev.length))).toBe(JSON.stringify(prev))
      expect(JSON.stringify(reqs[i].tools)).toBe(JSON.stringify(reqs[0].tools))
    }
    const sent = reqs.at(-1)!.messages as { role: string; content: string }[]
    expect(sent.filter((m) => m.content?.includes(HARNESS_LOOP_BRAKE_PREFIX)).every((m) => m.role === 'tool')).toBe(true)
    expect(sent.filter((m) => m.content?.includes(HARNESS_LOOP_BRAKE_PREFIX))).toHaveLength(3)
  })

  it('"Weiter – anders versuchen": setzt den Verlauf byte-gleich fort, Hinweis nur an der neuen Nutzer-Nachricht', async () => {
    const d = await project()
    const first = await run(task8(d))
    const history = allMsgs(first.events)
    const lastSent = srv!.requests.at(-1)!.body.messages as unknown[]
    await srv!.close()
    srv = await startMockServer([{ content: '## Fertig\nDie Spezifikation verlangt little-endian – der Test war falsch, die Erwartung ist jetzt fest.' }])
    const events: RunEvent[] = []
    await new ForgeAgent().startRun({ ...first.opts, runId: 'schleife-weiter', messages: history, userInput: LOOP_RETRY_TEXT, model: { ...first.opts.model, baseUrl: srv.url } }, (e) => events.push(e))
    const req = srv.requests[0].body.messages as { role: string; content: string }[]
    expect(JSON.stringify(req.slice(0, lastSent.length))).toBe(JSON.stringify(lastSent))
    const user = req.at(-1)!
    expect(user.role).toBe('user')
    expect(user.content.startsWith(LOOP_RETRY_TEXT)).toBe(true)
    expect(user.content).toContain(LOOP_RETRY_NOTE)
    expect(doneEv(events).status).toBe('success')
  })

  it('verschiedene Befehle (auch mit demselben Fehler) zählen nicht', async () => {
    const d = await project()
    await writeFile(join(d, 'fail.js'), "console.error('Fehler: Erwartung stimmt nicht (erfunden)'); process.exit(1)\n")
    // alle melden denselben Fehler (fail.js), sind aber verschiedene Befehle mit verschiedenen Gedankensaetzen
    const cmds = ['node fail.js', 'ls > liste.txt; node fail.js --grund liste', 'mkdir -p build && cd build && node ../fail.js tests', 'echo vorbereitet > notiz.md; node fail.js -v', 'cp core.txt core.bak && node fail.js core.bak', "bash -c 'node fail.js'", 'sleep 0 && node fail.js --warten']
    const says = ['Zuerst starte ich das Prüfskript direkt.', 'Jetzt sehe ich mir die Dateiliste genauer an.', 'Vielleicht hilft ein eigener Build-Ordner weiter.', 'Ich lege eine Notiz für die Vorbereitung an.', 'Eine Sicherung von core.txt schadet sicher nicht.', 'Probieren wir es in einer frischen Shell.', 'Mit einer kurzen Pause davor könnte es klappen.']
    for (let i = 0; i < cmds.length; i++) for (let j = i + 1; j < cmds.length; j++) expect(similarCall(callSignature('run_command', { command: cmds[i] }), callSignature('run_command', { command: cmds[j] })), `${cmds[i]} ~ ${cmds[j]}`).toBe(false)
    const { events } = await run([...cmds.map((c, i) => cmdTurn(c, says[i])), { content: '## Fertig' }])
    const outs = toolMsgs(events).map((m) => m.content)
    expect(outs.every((o) => o.includes('Fehler: Erwartung stimmt nicht (erfunden)'))).toBe(true)
    expect(loopGuards(events)).toHaveLength(0)
    expect(outs.some((o) => o.includes(HARNESS_LOOP_BRAKE_PREFIX))).toBe(false)
    expect(doneEv(events).status).toBe('success')
  })

  it('Fortschritt setzt den Zähler zurück: andere Datei geändert, verify grün, neuer Fehler', async () => {
    const d = await project()
    const { events } = await run([
      cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2),
      { toolCalls: [{ name: 'write_file', arguments: { path: 'core.txt', content: 'erfundener Code, Versuch 2\n' } }] }, // andere Datei
      cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2),
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
      cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2),
      cmdTurn(`node -e "console.error('SyntaxError: erfunden'); process.exit(1)"`, T1), // neuer Fehler (gleicher Gedankensatz)
      cmdTurn(SED1(d), T1),
      { content: '## Fertig' }
    ])
    expect(loopGuards(events)).toHaveLength(0)
    expect(toolMsgs(events).some((m) => m.content.includes(HARNESS_LOOP_BRAKE_PREFIX))).toBe(false)
    expect(doneEv(events)).toMatchObject({ status: 'success' })
  })

  it('ohne Fortschritt dazwischen greift der Hinweis schon beim 3. Mal (Gegenprobe)', async () => {
    const d = await project()
    const { events } = await run([cmdTurn(SED1(d), T1), cmdTurn(SED2(d), T2), { toolCalls: [{ name: 'read_file', arguments: { path: 't_core.cpp' } }] }, cmdTurn(SED1(d), T1), { content: '## Fertig' }])
    expect(loopGuards(events).map((g) => g.detail.split(':')[0])).toEqual(['3× fast derselbe fehlgeschlagene Schritt'])
    expect(toolMsgs(events).at(-1)!.content.endsWith(loopBrakeNote(3))).toBe(true)
  })
})

describe('Schleifen-Bremse plattformneutral (node-Befehle)', () => {
  it('Hinweis bei 3, Anhalten bei 6; zweiter Aufruf derselben Runde wird nicht mehr ausgeführt; Schleifen-Wächter aus = keine Bremse', async () => {
    await project()
    const turn = (v: string, extra = false): MockTurn => ({ toolCalls: [{ name: 'run_command', arguments: { command: `node check.js ${v}` } }, ...(extra ? [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } }] : [])] })
    const { events } = await run([turn('0x0807'), turn('0x0708'), turn('0x0807'), turn('0x0708'), turn('0x0807'), turn('0x0708', true), { content: '## Fertig' }])
    const outs = toolMsgs(events)
    expect(outs.map((m) => (m.content.includes(LOOP_BRAKE_TEXT) ? (m.content.includes('hält den Auftrag jetzt an') ? 'stop' : 'hint') : '-'))).toEqual(['-', '-', 'hint', 'hint', 'hint', 'stop', '-'])
    expect(outs.at(-1)).toMatchObject({ toolName: 'write_file', content: LOOP_SKIPPED, ok: false })
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', reason: 'loop', canContinue: true })
    // Verlauf gueltig: auf assistant mit tool_calls folgt je Aufruf eine tool-Nachricht
    const msgs = allMsgs(events)
    msgs.forEach((m, i) => { if (m.toolCalls?.length) expect(msgs.slice(i + 1, i + 1 + m.toolCalls.length).every((x) => x.role === 'tool')).toBe(true) })
    await srv!.close()
    srv = null
    const off = await run([turn('0x0807'), turn('0x0708'), turn('0x0807'), turn('0x0708'), turn('0x0807'), turn('0x0708'), { content: '## Fertig' }], { loopGuard: false })
    expect(loopGuards(off.events)).toHaveLength(0)
    expect(doneEv(off.events).status).toBe('success')
  })

  it('lesende Befehle (grep ohne Treffer) zählen nicht', async () => {
    await project()
    const g = (p: string): MockTurn => cmdTurn(`grep -n ${p} t_core.cpp`)
    const { events } = await run([g('aaa'), g('bbb'), g('ccc'), g('ddd'), g('eee'), g('fff'), { content: '## Fertig' }])
    expect(loopGuards(events)).toHaveLength(0)
    expect(doneEv(events).status).toBe('success')
  })
})

describe('Vorwärmen eines leeren Chats', () => {
  it('die Mock-Vorlage wirft ohne Benutzer-Nachricht (wie Qwen3/Jinja)', async () => {
    srv = await startMockServer([{ content: '.', requireUser: true }])
    await expect(chatCompletion({ model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 32768, maxTokens: 1 }, messages: [{ role: 'system', content: 'S', createdAt: 1 }] })).rejects.toThrow(/No user query found in messages/)
  })

  it('ohne Benutzer-Nachricht schickt prewarm den Platzhalter; System + Tools gleichen dem echten ersten Request', async () => {
    await project()
    srv = await startMockServer([{ content: '.', requireUser: true }, { content: 'Hallo! Was soll ich tun?', requireUser: true }])
    const opts: RunOptions = {
      runId: 'pw-1', sessionId: 's-leer', cwd, mode: 'auto', messages: [], userInput: '', maxToolRounds: 5, commandTimeoutSec: 5, maxOutputLines: 60,
      compressThresholdPct: 90, verifyCommand: 'node -e "0"', model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 32768, temperature: 0, maxTokens: 256 }
    }
    const agent = new ForgeAgent()
    const r = await agent.prewarm(opts)
    expect(r.ok).toBe(true)
    const warm = srv.requests[0].body
    expect(warm.max_tokens).toBe(1)
    const wm = warm.messages as { role: string; content: string }[]
    expect(wm.map((m) => m.role)).toEqual(['system', 'user'])
    expect(wm[1].content).toBe(PREWARM_PLACEHOLDER)
    await agent.startRun({ ...opts, runId: 'pw-2', userInput: 'Hallo, wer bist du?' }, () => undefined)
    const real = srv.requests[1].body
    expect(JSON.stringify((real.messages as unknown[])[0])).toBe(JSON.stringify(wm[0]))
    expect(JSON.stringify(real.tools)).toBe(JSON.stringify(warm.tools))
    expect(JSON.stringify(real.chat_template_kwargs)).toBe(JSON.stringify(warm.chat_template_kwargs))
  })

  it('mit Benutzer-Nachricht im Verlauf kein Platzhalter; HTTP-Fehler -> ok false mit Meldung (kein Wurf)', async () => {
    await project()
    srv = await startMockServer([{ content: '.' }, { content: '.', status: 500 }])
    const base: RunOptions = {
      runId: 'pw-3', sessionId: 's-voll', cwd, mode: 'auto', messages: [{ role: 'user', content: 'Erfundene Frage', createdAt: 1 }], userInput: '', maxToolRounds: 5,
      commandTimeoutSec: 5, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "0"', model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 32768, temperature: 0, maxTokens: 256 }
    }
    const agent = new ForgeAgent()
    expect((await agent.prewarm(base)).ok).toBe(true)
    expect((srv.requests[0].body.messages as unknown[]).length).toBe(2)
    const bad = await agent.prewarm({ ...base, sessionId: 's-fehler' })
    expect(bad.ok).toBe(false)
    expect(bad.error).toBeTruthy()
  })
})
