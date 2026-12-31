// Smalltalk ("Hi!") erzeugt IMMER eine sichtbare Antwort; zweiter Lauf derselben Sitzung behaelt den Praefix (KV-Cache).
// Nur erfundene Testdaten, Modell = Mock-Server.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '../src/core/agent'
import { splitUserContent, isHarnessMessage } from '../src/core/prompts/harness-display'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'

let srv: MockServer | null = null
let cwd = ''
afterEach(async () => { await srv?.close(); srv = null; if (cwd) await rm(cwd, { recursive: true, force: true }); cwd = '' })

async function talk(script: MockTurn[], input = 'Hi!', messages: ChatMessage[] = []): Promise<{ events: RunEvent[]; agent: ForgeAgent; opts: RunOptions }> {
  if (!cwd) cwd = await mkdtemp(join(tmpdir(), 'forge-small-'))
  if (!srv) srv = await startMockServer([])
  srv.push(...script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts = {
    runId: `r-${Math.random()}`, sessionId: 's-small', cwd, mode: 'auto', messages, userInput: input, maxToolRounds: 10, commandTimeoutSec: 5, maxOutputLines: 100,
    compressThresholdPct: 90, verifyCommand: 'node -e "0"', criticReview: true, testGuard: true, reproFirst: true, reflection: true, effortHints: true, notes: true,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 32768, temperature: 0.2, maxTokens: 512 }
  } as unknown as RunOptions
  await agent.startRun(opts, (e) => events.push(e))
  return { events, agent, opts }
}
const visibleAnswer = (ev: RunEvent[]): string =>
  ev.filter((e) => e.type === 'message' && e.message.role === 'assistant' && !isHarnessMessage(e.message)).map((e) => (e as { message: ChatMessage }).message.content).join('\n').trim()

describe('Smalltalk: immer sichtbare Antwort', () => {
  it('(a) Welle 85: ein Gruß sperrt keine Werkzeuge - das Modell darf nachsehen und antwortet dann sichtbar', async () => {
    const { events } = await talk([{ toolCalls: [{ name: 'list_files', arguments: {} }] }, { content: 'Hallo! Der Ordner ist noch leer.' }])
    expect(events.filter((e) => e.type === 'tool_result').map((e) => (e as { ok: boolean }).ok)).toEqual([true])
    expect(visibleAnswer(events)).toBe('Hallo! Der Ordner ist noch leer.')
  })
  it('(b) normale Antwort bleibt sichtbar (Anzeige-Filter versteckt nur den Harness-Block)', async () => {
    const { events } = await talk([{ content: 'Hallo! Wie kann ich helfen?' }])
    expect(visibleAnswer(events)).toBe('Hallo! Wie kann ich helfen?')
    const user = events.find((e) => e.type === 'message' && e.message.role === 'user') as { message: ChatMessage }
    expect(splitUserContent(user.message.content).text).toBe('Hi!')
  })
  it('(c) Antwort nur im Denkteil -> ein zweiter Versuch ohne Nachdenken (Praefix gleich), sonst sichtbarer Hinweis (Denktext bleibt im Denkteil)', async () => {
    const r1 = await talk([{ reasoning: 'nur gedacht', content: '' }, { content: 'Hallo!' }])
    expect(visibleAnswer(r1.events)).toBe('Hallo!')
    const [a, b] = srv!.requests.slice(-2).map((r) => r.body)
    expect(JSON.stringify(b.messages)).toBe(JSON.stringify(a.messages))
    expect((b.chat_template_kwargs as Record<string, unknown>).enable_thinking).toBe(false)
    const r2 = await talk([{ reasoning: 'Hallo aus dem Denkteil', content: '' }, { reasoning: 'wieder nur Denken', content: '' }])
    // Welle 13b: der Denktext wird nicht zur Antwort - sichtbar ist ein Hinweis, das Denken steht im aufklappbaren Teil
    expect(visibleAnswer(r2.events)).toContain('Das Modell hat keine Antwort geliefert. Bitte die Nachricht noch einmal senden.')
    const last = r2.events.filter((e) => e.type === 'message' && e.message.role === 'assistant').map((e) => (e as { message: ChatMessage }).message).find((m) => m.content.startsWith('Das Modell hat keine Antwort'))!
    expect(last.reasoning).toBe('wieder nur Denken')
  })
  it('(d) Kritiker/Reflexion/Repro/Denkweise greifen bei Smalltalk nicht', async () => {
    const { events } = await talk([{ content: 'Hi zurück!' }])
    expect(events.filter((e) => e.type === 'loop_guard')).toEqual([])
    expect(srv!.requests.length).toBe(1)
    expect((events.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
  })
  it('zweiter Lauf derselben Sitzung: Verlauf von Lauf 1 ist Praefix von Lauf 2 (Cache nutzbar)', async () => {
    const r1 = await talk([{ content: 'Hallo!' }])
    const hist = r1.events.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
    const req1 = srv!.requests[0].body.messages as unknown[]
    await talk([{ content: 'Ja, ich bin da.' }], 'hallo?', hist)
    const req2 = srv!.requests[1].body.messages as unknown[]
    expect(JSON.stringify(req2.slice(0, req1.length))).toBe(JSON.stringify(req1))
    expect(JSON.stringify(srv!.requests[1].body.tools)).toBe(JSON.stringify(srv!.requests[0].body.tools))
  })
})
