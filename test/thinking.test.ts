// Welle 8: adaptives Denken - erste Runde denkt, danach enable_thinking=false; nach "Ansatz wechseln" wieder denken;
// nach Abschnitt am Token-Limit laeuft die naechste Runde ohne Nachdenken.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import type { RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let cwd = ''
let srv: MockServer | null = null
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-think-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

async function run(script: MockTurn[], thinking: 'auto' | 'adaptive' | 'off', over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `th-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Aufgabe.',
    maxToolRounds: 10,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 90,
    verifyCommand: 'node -e "process.exit(0)"',
    loopGuard: false,
    stages: false,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, thinking }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const thinkFlags = (): (boolean | undefined)[] =>
  srv!.requests.map((r) => {
    const k = r.body.chat_template_kwargs as { enable_thinking?: boolean } | undefined
    return k?.enable_thinking
  })

describe('adaptives Denken', () => {
  it('adaptive: erste Runde denkt, Folge-Runden nach Tool-Ergebnissen nicht', async () => {
    await run(
      [{ toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }, { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] }, { toolCalls: [{ name: 'verify', arguments: {} }] }, { content: '## Fertig' }],
      'adaptive'
    )
    expect(thinkFlags()).toEqual([undefined, false, false, false])
  })
  it('auto: nie enable_thinking=false; off: immer', async () => {
    await run([{ toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }, { content: '## Fertig' }], 'auto')
    expect(thinkFlags()).toEqual([undefined, undefined])
    await srv!.close()
    await run([{ toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }, { content: '## Fertig' }], 'off')
    expect(thinkFlags()).toEqual([false, false])
  })
  it('adaptive: nach Abschnitt am Token-Limit laeuft die naechste Runde ohne Nachdenken', async () => {
    await run([{ content: 'denke denke', finishReason: 'length' }, { content: '## Fertig' }], 'adaptive')
    expect(thinkFlags()).toEqual([undefined, false])
  })
})
