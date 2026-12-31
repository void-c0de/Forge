// Welle 88 (Schritt 11), Gegenprobe: Was hinausgreift oder ins Netz geht, fragt weiter - in beiden Frage-Modi - und bleibt im Modus plan
// gesperrt. Nichts davon laeuft hier wirklich: Die Frage wird mit Nein beantwortet.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, RunEvent, RunOptions, ToolCall } from '@core/types'
import { startMockServer, type MockServer } from './mock-server'

let cwd: string
let srv: MockServer
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w88-gegen-')) })
afterEach(async () => { await srv?.close(); await rm(cwd, { recursive: true, force: true }) })

const WEITER = ['cat ../x', 'npm view x', 'type C:\\Windows\\win.ini', 'npm test']

async function lauf(mode: RunOptions['mode']): Promise<{ fragen: string[]; ausgaben: string[] }> {
  srv = await startMockServer([{ toolCalls: WEITER.map((command) => ({ name: 'run_command', arguments: { command } })) }, { content: 'Fertig.' }])
  const events: RunEvent[] = []
  const fragen: string[] = []
  await new ForgeAgent().startRun({
    runId: 'r-w88g', sessionId: 's-w88g', cwd, mode, messages: [], userInput: 'Aufgabe.', maxToolRounds: 4, commandTimeoutSec: 10, maxOutputLines: 60, autoVerify: false,
    askPermission: async (c: ToolCall) => { fragen.push(String(c.arguments.command)); return false },
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, maxTokens: 512 }
  }, (e) => events.push(e))
  return { fragen, ausgaben: events.flatMap((e) => (e.type === 'message' && e.message.role === 'tool' ? [(e.message as ChatMessage).content] : [])) }
}

describe('w88 Gegenprobe: diese Befehle fragen weiter', () => {
  for (const mode of ['manual', 'accept_edits'] as const) {
    it(`Modus ${mode}: je Befehl eine Frage`, async () => { expect((await lauf(mode)).fragen).toEqual(WEITER) })
  }
  it('Modus plan: gesperrt wie bisher, ohne Frage', async () => {
    const { fragen, ausgaben } = await lauf('plan')
    expect(fragen).toEqual([])
    expect(ausgaben).toHaveLength(WEITER.length)
    for (const a of ausgaben) expect(a).toMatch(/^Gesperrt: Dieser Auftrag darf nur lesen/)
  })
})
