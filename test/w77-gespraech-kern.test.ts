// Welle 77 „Gespräch" (Kern): Reisst die Verbindung mitten in der Antwort ab, bleibt das Geschriebene im Verlauf (auf der Platte, im Fenster und beim
// Modell); „Stopp" mitten im Nachdenken verliert den Gedanken nicht. Nur Mock-Server und erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { STEP_STOPPED } from '../src/core/step-control'
import { HARNESS_ABRISS_NOTE, HARNESS_STOPPED_NOTE, type ChatMessage, type RunEvent, type RunOptions } from '@core/types'

let srv: MockServer | null = null
let cwd = ''
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w77-')) })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })
const opts = (o: Partial<RunOptions> = {}): RunOptions => ({
  runId: 'w77', sessionId: 's-w77', cwd, mode: 'auto', messages: [], userInput: 'Erfundener Auftrag', maxToolRounds: 6, commandTimeoutSec: 10, maxOutputLines: 60,
  compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', stages: false, autoLearn: false, projectMemory: false,
  model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }, ...o
})
const lauf = async (script: MockTurn[], o: Partial<RunOptions> = {}, dabei?: (e: RunEvent, a: ForgeAgent) => void): Promise<RunEvent[]> => {
  srv ??= await startMockServer([])
  srv.push(...script)
  const ev: RunEvent[] = []
  const a = new ForgeAgent()
  await a.startRun(opts(o), (e) => { ev.push(e); dabei?.(e, a) })
  return ev
}
const antworten = (ev: RunEvent[]): ChatMessage[] => ev.flatMap((e) => (e.type === 'message' && e.message.role === 'assistant' ? [e.message] : []))

describe('Verbindung reisst mitten in der Antwort ab', () => {
  it('Text und Gedanke bleiben als unterbrochene Antwort im Verlauf, danach erst der Fehler; das Modell bekommt sie beim Weitermachen', async () => {
    const ev = await lauf([{ reasoning: 'Ich überlege, was der Leuchtturm sieht', content: 'Der Leuchtturm steht am erfundenen Meer', noEnd: true }])
    const m = antworten(ev)
    expect(m).toHaveLength(1)
    expect(m[0]!.content).toBe(`Der Leuchtturm steht am erfundenen Meer${HARNESS_ABRISS_NOTE}`)
    expect(m[0]!.reasoning).toBe('Ich überlege, was der Leuchtturm sieht')
    const fehler = ev.findIndex((e) => e.type === 'error' && e.fatal)
    expect(ev[fehler]).toMatchObject({ canContinue: true })
    expect(ev.findIndex((e) => e.type === 'message' && e.message.role === 'assistant')).toBeLessThan(fehler)
    // Weitermachen: die halbe Antwort geht mit, nur angehaengt
    const verlauf = ev.flatMap((e) => (e.type === 'message' ? [e.message] : []))
    await lauf([{ content: 'und leuchtet.' }], { runId: 'w77b', messages: verlauf, userInput: 'weiter' })
    const letzte = srv!.requests.at(-1)!.body.messages!
    expect(letzte.some((x) => x.role === 'assistant' && String(x.content).includes('Der Leuchtturm steht am erfundenen Meer'))).toBe(true)
  })
  it('kam noch gar nichts, entsteht auch keine leere Antwort', async () => {
    const ev = await lauf([{ status: 400, errorBody: { error: { message: 'erfunden' } } }])
    expect(antworten(ev)).toEqual([])
  })
})

it('Stopp mitten im Nachdenken: der Gedanke bleibt stehen', async () => {
  let r = ''
  const ev = await lauf([{ reasoning: 'Ich vergleiche zwei erfundene Wege', content: '', hangAfterTokens: true, chunkDelayMs: 3 }], {}, (e, a) => {
    if (e.type === 'token' && e.channel === 'reasoning') { r += e.text; if (r.includes('Wege')) a.abort('w77') }
  })
  const m = antworten(ev)
  expect(m.map((x) => [x.reasoning, x.content])).toEqual([['Ich vergleiche zwei erfundene Wege', HARNESS_STOPPED_NOTE]])
  expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'aborted' })
})

it('Stopp, waehrend ein Befehl laeuft: das Ergebnis sagt, dass der Benutzer ihn angehalten hat', async () => {
  const ev = await lauf([{ toolCalls: [{ name: 'run_command', arguments: { command: 'echo erste-zeile; sleep 15; echo nie' } }] }], {}, (e, a) => { if (e.type === 'tool_output') a.abort('w77') })
  const r = ev.find((e) => e.type === 'tool_result')
  expect(r).toMatchObject({ ok: false, output: expect.stringContaining(STEP_STOPPED) })
  expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'aborted' })
}, 15_000)

it('Verlauf zu gross: der Hinweis nennt den Rohtext und gehoert damit zum Auftrag (er faellt mit der Karte weg)', async () => {
  const ev = await lauf([1, 2, 3].map(() => ({ status: 400, errorBody: { error: { message: 'the request exceeds the available context size' } } })))
  const h = ev.find((e) => e.type === 'error' && !e.fatal && e.message.startsWith('Kontext zu groß'))
  expect(h).toMatchObject({ detail: expect.stringContaining('exceeds the available context size') })
})
