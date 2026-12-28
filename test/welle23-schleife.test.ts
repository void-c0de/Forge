// Welle 23: Schleifen-Bremse auch bei erfolgreichen Wiederholungen. task9 nachgebildet: das Modell fuehrt abwechselnd
// readelf -S /bin/ls | grep "[ 2]" und xxd -s 0xb421b8 -l 64 /bin/ls aus, immer mit derselben gruenen Ausgabe. Nur erfundene
// Testdaten: im Agenten-Test ersetzen kleine Skripte "readelf" und "xxd" (eigener Ordner vorne im PATH) die echten Programme und
// geben feste, erfundene Ausgaben aus. Modell = Mock-Server.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, chmod, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '../src/core/agent'
import {
  LoopBrake, LOOP_REPEAT_TEXT, LOOP_BRAKE_TEXT, HARNESS_LOOP_BRAKE_PREFIX, loopRepeatNote, loopRepeatStopNote, loopOutputKey, type LoopObservation
} from '../src/core/review/loop-brake'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'

const WIN = process.platform === 'win32'
const READELF = 'readelf -S /bin/ls | grep "[ 2]"'
const XXD = 'xxd -s 0xb421b8 -l 64 /bin/ls'
// erfundene Ausgaben (gruen)
const OUT_READELF = 'exit 0 in 12ms\n  [ 2] .note.gnu.property NOTE 0000000000000338 00000338\n  [12] .init PROGBITS 0000000000004000 00004000'
const OUT_XXD = 'exit 0 in 9ms\n00b421b8: 2e73 6873 7472 7461 6200 2e69 6e74 6572  .shstrtab..inter'

let srv: MockServer | null = null
let cwd = ''
let n = 0
afterEach(async () => {
  await srv?.close()
  srv = null
  if (cwd) await rm(cwd, { recursive: true, force: true })
  cwd = ''
})

const obs = (round: number, command: string, output: string, extra: Partial<LoopObservation> = {}): LoopObservation => ({ round, name: 'run_command', args: { command }, ok: !output.startsWith('exit 1'), output, ...extra })
/** task9-Folge: A-B-A-B … (gleiche gruene Ausgaben; die Laufzeit aendert sich, das zaehlt nicht). */
const task9 = (k: number): LoopObservation => obs(k + 1, k % 2 ? XXD : READELF, (k % 2 ? OUT_XXD : OUT_READELF).replace(/in \d+ms/, `in ${400 + k}ms`))

describe('1. Erkennung: Befehl + Ausgabe-Hash, 3-mal in den letzten 10 Schritten', () => {
  it('task9-Folge A-B-A-B (grün, gleiche Ausgaben): Hinweis bei 3, Anhalten bei 6', () => {
    const b = new LoopBrake()
    const v = Array.from({ length: 12 }, (_, k) => b.observe(task9(k)))
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'none', 'none', 'none', 'hint', 'hint', 'hint', 'hint', 'hint', 'hint', 'stop'])
    expect(v[5]).toMatchObject({ count: 3, kind: 'repeat' })
    expect(v[11]).toMatchObject({ count: 6, kind: 'repeat', label: XXD })
    expect(v[5].detail).toBe(`3× derselbe Schritt mit demselben Ergebnis: ${XXD}`)
  })

  it('Ausgabe-Hash ohne Laufzeiten und Uhrzeiten, aber mit allen übrigen Zahlen', () => {
    expect(loopOutputKey('exit 0 in 429ms\nfertig nach 1.2s um 12:01:33')).toBe(loopOutputKey('exit 0 in 17ms\nfertig nach 3.4s um 08:59:02'))
    expect(loopOutputKey('exit 0 in 4ms\nok\n[Harness] Hinweis')).toBe(loopOutputKey('exit 0 in 5ms\nok'))
    expect(loopOutputKey('exit 0 in 4ms\n00b421b8: 2e73')).not.toBe(loopOutputKey('exit 0 in 4ms\n00b421c8: 2e73'))
    expect(loopOutputKey('exit 0 in 4ms\nok')).not.toBe(loopOutputKey('exit 1 in 4ms\nok'))
  })

  it('auch rot: derselbe Befehl mit demselben Fehler zählt (ohne den fehlgeschlagenen Hinweis zu verdoppeln)', () => {
    const b = new LoopBrake()
    const v = [1, 2, 3].map((r) => b.observe(obs(r, 'cat /tmp/fehlt.txt', 'exit 1 in 3ms\ncat: /tmp/fehlt.txt: No such file or directory', { ignore: true, repeatIgnore: false })))
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'hint'])
    expect(v[2].kind).toBe('repeat')
  })

  it('gleiche Befehle mit unterschiedlicher Ausgabe lösen nicht aus', () => {
    const b = new LoopBrake()
    const v = Array.from({ length: 12 }, (_, k) => b.observe(obs(k + 1, k % 2 ? XXD : READELF, `exit 0 in 5ms\nZeile ${k}`)))
    expect(v.every((x) => x.action === 'none' && x.count === 0)).toBe(true)
  })

  it('selten wiederholt (weniger als 3-mal in 10 Schritten) zählt nicht', () => {
    const b = new LoopBrake()
    const v: string[] = []
    for (let k = 0; k < 14; k++) {
      const cmd = k % 6 === 0 ? READELF : `echo schritt-${k}`
      v.push(b.observe(obs(k + 1, cmd, cmd === READELF ? OUT_READELF : `exit 0 in 1ms\nschritt-${k}`)).action)
    }
    expect(v.every((a) => a === 'none')).toBe(true)
  })

  it('Lese-Tools bleiben beim Lese-Wächter (repeatIgnore), Ablehnungen zählen nicht', () => {
    const b = new LoopBrake()
    const read = (r: number): LoopObservation => ({ round: r, name: 'read_file', args: { path: 'a.ts' }, ok: true, output: 'inhalt', repeatIgnore: true })
    expect([1, 2, 3, 4].map((r) => b.observe(read(r)).action)).toEqual(['none', 'none', 'none', 'none'])
    const rej = (r: number): LoopObservation => obs(r, READELF, 'vom Benutzer abgelehnt', { ignore: true })
    expect([5, 6, 7].map((r) => b.observe(rej(r)).count)).toEqual([0, 0, 0])
  })
})

describe('3. Fortschritt setzt zurück', () => {
  it('Datei geändert, neue Ausgabe, Nachricht des Benutzers (reset)', () => {
    const b = new LoopBrake()
    for (let k = 0; k < 5; k++) b.observe(task9(k))
    expect(b.observe(task9(5)).action).toBe('hint')
    // Datei geaendert
    b.observe({ round: 7, name: 'write_file', args: { path: 'notiz.md' }, ok: true, output: 'geschrieben', writes: ['notiz.md'] })
    expect([7, 8, 9, 10].map((k) => b.observe(task9(k)).action)).toEqual(['none', 'none', 'none', 'none'])
    expect(b.observe(task9(11)).action).toBe('hint')
    // neue Ausgabe (gleicher Befehl, anderes Ergebnis)
    b.observe(obs(13, READELF, 'exit 0 in 3ms\n  [ 2] .interp PROGBITS'))
    expect([12, 13, 14, 15].map((k) => b.observe(task9(k)).action)).toEqual(['none', 'none', 'none', 'none'])
    // Nachricht des Benutzers
    b.reset()
    expect([16, 17, 18, 19, 20].map((k) => b.observe(task9(k)).action)).toEqual(['none', 'none', 'none', 'none', 'none'])
  })

  it('task8-Folge (verschiedene sed-Korrekturen, wechselnde Fehler A, B, A, B, C) bleibt still', () => {
    const ERR = ["t_bytes.cpp:12:5: error: 'read_u16le' was not declared in this scope", 't_bytes.cpp:20: main: Assertion `bt::read_u16(buf) == 0x0201` failed.']
    const SEDS = ['s/read_u16le/read_u16/', 's/uint16_t v/uint32_t v/', 's/>> 8/<< 8/', 's/buf\\[1\\]/buf[0]/', 's/return v;/return v \\& 0xffff;/']
    const b = new LoopBrake()
    const seq = [0, 1, 0, 1, 0]
    const v = seq.map((e, i) => b.observe({ round: i + 1, name: 'run_command', args: { command: `sed -i '${SEDS[i]}' t_bytes.cpp && g++ -o /tmp/t t_bytes.cpp && /tmp/t` }, ok: false, output: `exit 1 in 40ms\n${ERR[e]}`, writes: ['t_bytes.cpp'] }))
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'none', 'none', 'none'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// 2. + 4. Im Agenten: Hinweis an der Tool-Ausgabe ab 3, Anhalten bei 6 (Grund loop -> Rückfragen-Karte), KV-Präfix unverändert
// ---------------------------------------------------------------------------------------------------------------------------
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const cmdTurn = (command: string): MockTurn => ({ toolCalls: [{ name: 'run_command', arguments: { command } }] })

describe.skipIf(WIN)('task9-Schleife im Agenten (erfundene readelf/xxd, Mock-Modell)', () => {
  it('Hinweis ab 3 an der Tool-Ausgabe, Anhalten bei 6, Präfix byte-gleich, Hinweise nur in tool-Nachrichten', async () => {
    cwd = await mkdtemp(join(tmpdir(), 'forge-w23-'))
    const bin = join(cwd, 'bin')
    await mkdir(bin)
    await writeFile(join(bin, 'readelf'), "#!/bin/sh\nprintf '  [ 2] .note.gnu.property NOTE 0000000000000338 00000338\\n  [12] .init PROGBITS 0000000000004000 00004000\\n'\n")
    await writeFile(join(bin, 'xxd'), "#!/bin/sh\nprintf '00b421b8: 2e73 6873 7472 7461 6200 2e69 6e74 6572  .shstrtab..inter\\n'\n")
    await chmod(join(bin, 'readelf'), 0o755)
    await chmod(join(bin, 'xxd'), 0o755)
    const oldPath = process.env.PATH
    process.env.PATH = `${bin}${delimiter}${oldPath ?? ''}`
    try {
      const script: MockTurn[] = []
      for (let k = 0; k < 14; k++) script.push(cmdTurn(k % 2 ? XXD : READELF))
      script.push({ content: '## Fertig' })
      srv = await startMockServer(script)
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: `w23-${++n}`, sessionId: `s-w23-${n}`, cwd, mode: 'auto', messages: [], userInput: 'Finde den Abschnitt [ 2] in /bin/ls.',
        maxToolRounds: 30, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', syntaxCheck: false,
        stages: false, autoLearn: false,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const outs = toolMsgs(events).map((m) => m.content)
      expect(outs).toHaveLength(12)
      expect(outs[0]).toContain('[ 2] .note.gnu.property')
      expect(outs[1]).toContain('.shstrtab')
      const marks = outs.map((o) => (o.includes(LOOP_REPEAT_TEXT) ? (o.includes('hält den Auftrag jetzt an') ? 'stop' : 'hint') : '-'))
      expect(marks).toEqual(['-', '-', '-', '-', '-', 'hint', 'hint', 'hint', 'hint', 'hint', 'hint', 'stop'])
      expect(outs[5].endsWith(loopRepeatNote(3))).toBe(true)
      expect(outs[11].endsWith(loopRepeatStopNote(6))).toBe(true)
      expect(outs.some((o) => o.includes(LOOP_BRAKE_TEXT))).toBe(false)
      expect(LOOP_REPEAT_TEXT).toBe('Du führst dieselben Befehle mit demselben Ergebnis wiederholt aus – die Antwort ändert sich nicht. Nutze das Ergebnis und mach mit dem nächsten Schritt weiter.')
      // angehalten: Grund loop -> am PC/in der App erscheint die Rueckfragen-Karte "Schleife erkannt" (Weiter / Anders / Stopp)
      expect(doneEv(events)).toMatchObject({ status: 'incomplete', reason: 'loop', canContinue: true })
      expect(srv.requests).toHaveLength(12)
      // KV-Praefix: jeder Request setzt den vorigen byte-gleich fort; Hinweise nur in tool-Nachrichten
      const reqs = srv.requests.map((r) => r.body)
      for (let i = 1; i < reqs.length; i++) {
        const prev = reqs[i - 1].messages as unknown[]
        expect(JSON.stringify((reqs[i].messages as unknown[]).slice(0, prev.length))).toBe(JSON.stringify(prev))
        expect(JSON.stringify(reqs[i].tools)).toBe(JSON.stringify(reqs[0].tools))
      }
      const sent = reqs.at(-1)!.messages as { role: string; content: string }[]
      expect(sent.filter((m) => m.content?.includes(HARNESS_LOOP_BRAKE_PREFIX)).every((m) => m.role === 'tool')).toBe(true)
      expect(sent[0].content).not.toContain(LOOP_REPEAT_TEXT)
    } finally {
      process.env.PATH = oldPath
    }
  })
})
