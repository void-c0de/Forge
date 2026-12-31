// Welle 86: Die Schleifen-Bremse zählt eine Antwort nur einmal. Schickt das Modell in EINER Antwort mehrere ähnliche Aufrufe, die
// alle am selben Grund scheitern (z. B. sechs Testdateien, das Testprogramm fehlt), ist das ein Versuch und keine Schleife.
// Über mehrere Runden bleibt alles wie bisher: Hinweis bei 3, Anhalten bei 6. Nur erfundene Testdaten, Modell = Mock-Server.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '../src/core/agent'
import { LoopBrake, LOOP_SKIPPED, type LoopObservation, type LoopVerdict } from '../src/core/review/loop-brake'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'

const KEIN_PYTEST = 'exit 1 in 40ms\n/usr/bin/python3: No module named pytest'
const pytest = (round: number, i: number): LoopObservation => ({ round, name: 'run_command', args: { command: `python3 -m pytest -q tests/test_modul_${'abcdef'[i]}.py` }, ok: false, output: KEIN_PYTEST })
const edit = (round: number, i: number): LoopObservation => ({ round, name: 'edit_file', args: { path: 'src/a.ts', old_text: `zeile${i}`, new_text: `neu${i}` }, ok: false, output: 'old_text nicht gefunden in src/a.ts' })
/** Derselbe Befehl mit derselben grünen Ausgabe (Welle 23: "gleicher Schritt, gleiches Ergebnis"). */
const gleich = (round: number): LoopObservation => ({ round, name: 'run_command', args: { command: 'git status --short' }, ok: true, output: 'exit 0 in 3ms\n M src/a.ts' })
const lauf = (schritte: LoopObservation[]): LoopVerdict[] => { const b = new LoopBrake(); return schritte.map((s) => b.observe(s)) }
const sechs = [0, 1, 2, 3, 4, 5]

describe('Fehlgeschlagene, fast gleiche Schritte: gezählt werden Runden, nicht Aufrufe', () => {
  it('6 gleich scheiternde Aufrufe in EINER Runde: kein Hinweis, kein Anhalten', () => {
    for (const mk of [pytest, edit]) {
      const v = lauf(sechs.map((i) => mk(1, i)))
      expect(v.map((x) => x.action)).toEqual(['none', 'none', 'none', 'none', 'none', 'none'])
      expect(v.map((x) => x.count)).toEqual([1, 1, 1, 1, 1, 1])
    }
  })

  it('dieselben 6 in 6 Runden: Hinweis bei 3, Anhalten bei 6 (wie bisher)', () => {
    for (const mk of [pytest, edit]) {
      const v = lauf(sechs.map((i) => mk(i + 1, i)))
      expect(v.map((x) => x.action)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
      expect(v.map((x) => x.count)).toEqual([1, 2, 3, 4, 5, 6])
    }
  })

  it('je Runde zwei Aufrufe: nach 3 Runden Hinweis (3), nach 6 Runden Anhalten (6) – nicht schon nach 3 Runden', () => {
    const v = lauf(sechs.flatMap((r) => [pytest(r + 1, 0), pytest(r + 1, 1)]))
    expect(v.map((x) => x.count)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6])
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'none', 'none', 'hint', 'hint', 'hint', 'hint', 'hint', 'hint', 'stop', 'stop'])
  })
})

describe('Gleicher Schritt mit gleichem Ergebnis: derselbe Schlüssel zählt je Runde einmal', () => {
  it('6-mal derselbe Befehl in EINER Runde: kein Hinweis, kein Anhalten', () => {
    const v = lauf(sechs.map(() => gleich(1)))
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'none', 'none', 'none', 'none'])
  })

  it('derselbe Befehl in 6 Runden: Hinweis bei 3, Anhalten bei 6 (wie bisher)', () => {
    const v = lauf(sechs.map((i) => gleich(i + 1)))
    expect(v.map((x) => x.action)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
    expect(v[5]).toMatchObject({ count: 6, kind: 'repeat' })
  })

  it('je Runde doppelt: gezählt wird die Runde (3 Runden = 3, 6 Runden = 6)', () => {
    const v = lauf(sechs.flatMap((r) => [gleich(r + 1), gleich(r + 1)]))
    expect(v.filter((_, k) => k % 2 === 1).map((x) => x.action)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
  })
})

describe('Im Agenten (Mock-Modell)', () => {
  let srv: MockServer | null = null
  let cwd = ''
  afterEach(async () => {
    await srv?.close()
    srv = null
    if (cwd) await rm(cwd, { recursive: true, force: true })
    cwd = ''
  })

  it('eine Antwort mit 6 gleich scheiternden Befehlen: alle laufen, der Auftrag wird nicht angehalten', async () => {
    cwd = await mkdtemp(join(tmpdir(), 'forge-w86-'))
    await writeFile(join(cwd, 'check.js'), "console.error('pruefung: Programm fehlt (erfunden)'); process.exit(1)\n")
    const turn: MockTurn = { toolCalls: sechs.map((i) => ({ name: 'run_command', arguments: { command: `node check.js modul_${'abcdef'[i]}` } })) }
    srv = await startMockServer([turn, { content: '## Fertig' }])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w86-runde', sessionId: 's-w86-runde', cwd, mode: 'auto', messages: [], userInput: 'Prüfe die sechs Module.',
      maxToolRounds: 30, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', syntaxCheck: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const tools = events.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message).filter((m) => m.toolName === 'run_command')
    expect(tools).toHaveLength(6)
    expect(tools.some((m) => m.content === LOOP_SKIPPED)).toBe(false)
    expect(tools.every((m) => m.content.includes('Programm fehlt'))).toBe(true)
    expect(events.filter((e) => e.type === 'loop_guard' && e.kind === 'loop')).toHaveLength(0)
    const done = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(done.reason).not.toBe('loop')
  })
})

// Gegenprobe Welle 86: Das Fenster darf eine echte Schleife nicht verlieren, nur weil jede Antwort mehrere Aufrufe hat. Vorher fasste es
// 12 Schritte bzw. 10 Einträge - bei drei und mehr Aufrufen je Runde reichte das nie für sechs Runden, die Bremse hielt dann nie an.
describe('Echte Schleife mit mehreren Aufrufen je Runde wird weiter nach 6 Runden angehalten', () => {
  const erste = (v: LoopVerdict[], je: number): string[] => v.filter((_, k) => k % je === 0).map((x) => x.action)
  for (const je of [3, 6, 15]) {
    it(`${je} gleich scheiternde Aufrufe je Runde, 6 Runden: Hinweis in Runde 3, Anhalten in Runde 6`, () => {
      const v = lauf(sechs.flatMap((r) => Array.from({ length: je }, (_, i) => pytest(r + 1, i % 6))))
      expect(erste(v, je)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
      expect(v.slice(0, je).every((x) => x.action === 'none')).toBe(true) // die erste Runde allein ist nie eine Schleife
    })
  }

  it('derselbe Befehl zwölfmal je Runde mit gleichem Ergebnis, 6 Runden: Hinweis in Runde 3, Anhalten in Runde 6', () => {
    const v = lauf(sechs.flatMap((r) => Array.from({ length: 12 }, () => gleich(r + 1))))
    expect(erste(v, 12)).toEqual(['none', 'none', 'hint', 'hint', 'hint', 'stop'])
    expect(v[60]).toMatchObject({ count: 6, kind: 'repeat' })
  })

  it('ein anderer Fehler oder eine geänderte Datei dazwischen setzt weiter zurück', () => {
    const v = lauf([...[1, 2, 3].flatMap((r) => [pytest(r, 0), pytest(r, 1), pytest(r, 2)]), { ...pytest(4, 0), output: 'exit 2 in 9ms\nSyntaxError: erfundener anderer Fehler' }, ...[5, 6, 7].flatMap((r) => [pytest(r, 0), pytest(r, 1), pytest(r, 2)])])
    expect(v.some((x) => x.action === 'stop')).toBe(false)
  })
})
