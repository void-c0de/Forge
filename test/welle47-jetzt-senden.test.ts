// Welle 47 "Jetzt senden": eine wartende Steuer-Nachricht sofort einspeisen. Unterbricht NUR die laufende Modellanfrage (nicht den
// Lauf, nicht ein laufendes Tool); die unterbrochene Antwort bleibt markiert im Verlauf (nur angehaengt -> KV-Praefix bleibt).
// Nur Mock-Server und erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_INTERRUPTED_NOTE, HARNESS_STEER_NOTE, type RunEvent, type RunOptions, type SteerMessage } from '@core/types'
import { ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

let srv: MockServer | null = null
let cwd = ''
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w47-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w47-${++n}`, sessionId: 's-w47', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die erfundene Zeile drei.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"',
    stages: true, autoLearn: false, projectMemory: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
}
function steerQueue(): { src: NonNullable<RunOptions['steer']>; push: (text: string) => void } {
  const q: SteerMessage[] = []
  let k = 0
  return { push: (text) => { q.push({ id: `st${++k}`, text }) }, src: { pending: () => q.length > 0, take: () => q.splice(0) } }
}
type Msg = { role: string; content: string }
const reqMsgs = (i: number): Msg[] => srv!.requests[i].body.messages as Msg[]

describe('Welle 47: Jetzt senden (Agent)', () => {
  it('waehrend des Streamens: Antwort wird unterbrochen, Nachricht in der naechsten Runde eingespeist, Lauf laeuft weiter', async () => {
    const agent = new ForgeAgent()
    const st = steerQueue()
    // Antwort 1 streamt und bliebe dann haengen (wie ein langer Text) - nur "Jetzt senden" beendet sie
    const script: MockTurn[] = [
      { content: 'Ich erkläre zuerst ausführlich die erfundene Datei a.txt und schreibe dann', hangAfterTokens: true, chunkDelayMs: 5 },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] },
      { content: '## Fertig\n- Geändert: a.txt' }
    ]
    srv = await startMockServer(script)
    const o = opts(srv.url, { steer: st.src })
    const ev: RunEvent[] = []
    let fired = false
    await agent.startRun(o, (e) => {
      ev.push(e)
      if (e.type === 'token' && e.channel === 'content' && !fired) {
        fired = true
        st.push('Keine Erklärung, schreib direkt.')
        expect(agent.interrupt(o.runId)).toBe(true)
      }
    })
    const done = ev.filter((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>[]
    expect(done).toHaveLength(1)
    expect(done[0].status).toBe('success')
    expect(ev.filter((e) => e.type === 'error')).toEqual([]) // der Benutzer wollte genau das: kein Warndreieck
    expect(srv.requests).toHaveLength(3)
    const r1 = reqMsgs(0)
    const r2 = reqMsgs(1)
    expect(r2.slice(0, r1.length)).toEqual(r1) // nur angehaengt -> KV-Praefix bleibt gueltig
    const partial = r2.at(-2)!
    expect(partial.role).toBe('assistant')
    expect(partial.content.startsWith('Ich')).toBe(true)
    expect(partial.content.endsWith(HARNESS_INTERRUPTED_NOTE)).toBe(true)
    expect(r2.at(-1)).toMatchObject({ role: 'user', content: `Keine Erklärung, schreib direkt.\n\n${HARNESS_STEER_NOTE}` })
    const steer = ev.filter((e) => e.type === 'steer') as Extract<RunEvent, { type: 'steer' }>[]
    expect(steer.map((s) => s.state)).toEqual(['injected'])
    // Lauf lief weiter: das Tool der naechsten Runde wurde ausgefuehrt
    expect(ev.some((e) => e.type === 'tool_result' && e.name === 'write_file' && e.ok)).toBe(true)
  })

  it('waehrend eines Tools: nichts wird abgebrochen, die Nachricht geht direkt nach dem Tool hinein', async () => {
    const agent = new ForgeAgent()
    const st = steerQueue()
    srv = await startMockServer([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "setTimeout(()=>console.log(\'erfunden fertig\'),300)"' } }] },
      { content: '## Fertig\n- Befehl lief' }
    ])
    const o = opts(srv.url, { steer: st.src, userInput: 'Führe den erfundenen Befehl aus.' })
    const ev: RunEvent[] = []
    await agent.startRun(o, (e) => {
      ev.push(e)
      if (e.type === 'tool_call' && e.call.name === 'run_command') {
        st.push('Danach bitte kurz zusammenfassen.')
        expect(agent.interrupt(o.runId)).toBe(true)
      }
    })
    expect((ev.filter((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>[]).map((d) => d.status)).toEqual(['success'])
    const tr = ev.find((e) => e.type === 'tool_result' && e.name === 'run_command') as Extract<RunEvent, { type: 'tool_result' }>
    expect(tr.ok).toBe(true)
    expect(tr.output).toContain('erfunden fertig')
    expect(srv.requests).toHaveLength(2)
    const r2 = reqMsgs(1)
    expect(r2.at(-2)!.role).toBe('tool')
    expect(r2.at(-1)!.content.startsWith('Danach bitte kurz zusammenfassen.')).toBe(true)
    expect(r2.some((m) => m.role === 'assistant' && String(m.content).includes(HARNESS_INTERRUPTED_NOTE))).toBe(false)
  })

  // Welle 75: das Modell schrieb nur einen Werkzeug-Aufruf (kein Text, kein Gedanke) - die Anzeige muss trotzdem erfahren, dass diese
  // Runde weg ist, sonst bleibt der halbe Schritt unter der neuen Nachricht stehen
  it('waehrend das Modell nur einen Werkzeug-Aufruf schreibt: die Anzeige verwirft den halben Schritt vor der neuen Nachricht', async () => {
    const agent = new ForgeAgent()
    const st = steerQueue()
    srv = await startMockServer([
      { toolCalls: [{ name: 'propose_verify', arguments: { command: 'node --check erfunden.js' } }], hangAfterTokens: true, chunkDelayMs: 5 },
      { content: '## Fertig\n- Nichts geändert' }
    ])
    const o = opts(srv.url, { steer: st.src, userInput: 'Schau dir a.txt an.' })
    const ev: RunEvent[] = []
    let fired = false
    await agent.startRun(o, (e) => {
      ev.push(e)
      if (e.type === 'tool_pending' && !fired) {
        fired = true
        st.push('Halt, erst erklären.')
        expect(agent.interrupt(o.runId)).toBe(true)
      }
    })
    const halb = ev.findIndex((e) => e.type === 'tool_pending')
    const weg = ev.findIndex((e) => e.type === 'round_restart')
    const neu = ev.findIndex((e) => e.type === 'message' && e.message.role === 'user' && e.message.content.startsWith('Halt, erst'))
    expect(halb).toBeGreaterThanOrEqual(0)
    expect(weg).toBeGreaterThan(halb)
    expect(neu).toBeGreaterThan(weg)
    // nach dem Verwerfen kommt vom abgebrochenen Aufruf nichts mehr nach
    expect(ev.slice(weg, neu).some((e) => e.type === 'tool_pending' || e.type === 'tool_text' || e.type === 'token')).toBe(false)
    // im Verlauf steht keine leere Antwort, der Anfang bleibt gleich (nur angehaengt)
    expect(reqMsgs(1).slice(0, reqMsgs(0).length)).toEqual(reqMsgs(0))
    expect(reqMsgs(1).slice(reqMsgs(0).length).map((m) => m.role)).toEqual(['user'])
    expect((ev.filter((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>[])).toHaveLength(1)
  })

  it('unbekannter Lauf: interrupt liefert false', () => {
    expect(new ForgeAgent().interrupt('gibt-es-nicht')).toBe(false)
  })

  it('Fernzugriff: run:steer-now ist fuer die App freigegeben', () => {
    expect(IPC.RUN_STEER_NOW).toBe('run:steer-now')
    expect(ALLOWED_CALLS.has(IPC.RUN_STEER_NOW)).toBe(true)
  })
})
