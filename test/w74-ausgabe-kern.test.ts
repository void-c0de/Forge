// Welle 74 „Ausgabe" (Kern): „Stopp" mitten in der Antwort verliert nichts, und der Code eines entstehenden Werkzeug-Aufrufs kommt als eigenes
// Ereignis (Live-Code, Tok/s). Nur Mock-Server und erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_STOPPED_NOTE, type RunEvent, type RunOptions } from '@core/types'
import { TeilJson } from '../src/core/teil-json'

let srv: MockServer | null = null
let cwd = ''
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w74-')) })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })
const opts = (url: string): RunOptions => ({
  runId: 'w74-kern', sessionId: 's-w74', cwd, mode: 'auto', messages: [], userInput: 'Erfundener Auftrag', maxToolRounds: 6, commandTimeoutSec: 10, maxOutputLines: 60,
  compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', stages: false, autoLearn: false, projectMemory: false,
  model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
})

describe('Ausgabe (Kern)', () => {
  it('Stopp mitten in der Antwort: das Geschriebene bleibt als unterbrochene Nachricht im Verlauf', async () => {
    srv = await startMockServer([{ content: 'Es war einmal eine erfundene Geschichte über einen Leuchtturm', hangAfterTokens: true, chunkDelayMs: 3 }])
    const agent = new ForgeAgent()
    const ev: RunEvent[] = []
    let text = ''
    await agent.startRun(opts(srv.url), (e) => {
      ev.push(e)
      if (e.type === 'token' && e.channel === 'content') { text += e.text; if (text.includes('Leuchtturm')) agent.abort('w74-kern') }
    })
    const m = ev.filter((e) => e.type === 'message' && e.message.role === 'assistant')
    expect(m).toHaveLength(1)
    expect(m[0]!.type === 'message' && m[0]!.message.content).toBe(text + HARNESS_STOPPED_NOTE)
    expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'aborted' })
  })

  it('tool_text: der Code einer Datei kommt Stück für Stück, vor dem fertigen Aufruf', async () => {
    const inhalt = Array.from({ length: 20 }, (_, i) => `export const wert${i} = "ä${i}"`).join('\n')
    srv = await startMockServer([{ toolCalls: [{ name: 'write_file', arguments: { path: 'neu.ts', content: inhalt } }] }, { content: '## Fertig\n- Geändert: neu.ts' }])
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(opts(srv.url), (e) => ev.push(e))
    const stuecke = ev.filter((e): e is Extract<RunEvent, { type: 'tool_text' }> => e.type === 'tool_text' && e.name === 'write_file')
    const leser = new TeilJson()
    expect(stuecke.map((s) => leser.dazu(s.text)).join('')).toBe(inhalt)
    expect(ev.indexOf(stuecke[0]!)).toBeLessThan(ev.findIndex((e) => e.type === 'tool_call'))
  })
})
