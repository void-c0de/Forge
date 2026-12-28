// Modi-Durchsetzung (Linse FIX-LOOP+MODI): Plan schreibt/fuehrt nichts aus, Manuell fuehrt bei Ablehnung nichts aus,
// Abschluss ohne gruenes verify wird abgelehnt (auch wenn die Reparatur abgelehnt wird und verify rot bleibt).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX, REJECTED_BY_USER, hashLines } from '@core/index'
import type { RunEvent, RunOptions, ChatMessage } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-modi-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

// verify schreibt als Nebenwirkung eine Marker-Datei: so ist belegbar, ob verify ueberhaupt lief.
const VERIFY_MARK = `node -e "require('fs').writeFileSync('verify-lief.txt','1');const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `md-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Aufgabe.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 40,
    verifyCommand: VERIFY_MARK,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const executed = (ev: RunEvent[]) => ev.filter((e) => e.type === 'tool_call').map((e) => (e as { call: { name: string } }).call.name)
const rejections = (ev: RunEvent[]) =>
  ev.filter((e) => e.type === 'message' && e.message.role === 'user' && e.message.content.startsWith(HARNESS_REJECT_PREFIX))
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false)

describe('Modus plan', () => {
  it('ruft das Modell trotzdem write/edit/run/verify auf -> alles verweigert, keine Datei geaendert, nichts ausgefuehrt', async () => {
    const events = await run(
      [
        {
          toolCalls: [
            { name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } },
            { name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['zwei']), new_content: 'drei' } },
            { name: 'run_command', arguments: { command: 'echo lief> lief.txt' } },
            { name: 'verify', arguments: {} },
            { name: 'read_file', arguments: { path: 'a.txt' } }
          ]
        },
        { content: '1. a.txt lesen\n2. aendern' }
      ],
      { mode: 'plan' }
    )
    // Nur das lesende Tool wurde tatsaechlich ausgefuehrt.
    expect(executed(events)).toEqual(['read_file'])
    const msgs = toolMsgs(events)
    expect(msgs).toHaveLength(5)
    for (const m of msgs.slice(0, 4)) expect(m.content).toContain('Gesperrt: Dieser Auftrag darf nur lesen (Modus plan)')
    expect(msgs[4].content).toContain('eins')
    // Dateisystem unveraendert, verify nie gelaufen.
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\n')
    expect(await exists(join(cwd, 'neu.txt'))).toBe(false)
    expect(await exists(join(cwd, 'lief.txt'))).toBe(false)
    expect(await exists(join(cwd, 'verify-lief.txt'))).toBe(false)
    // Plan endet ohne Fix-Loop-Zwang (nichts wurde geaendert) und fragt nie nach Erlaubnis.
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: false })
    expect(events.some((e) => e.type === 'permission_request')).toBe(false)
  })
})

describe('Modus manual', () => {
  it('run_command abgelehnt -> Befehl laeuft nicht, Modell bekommt Ablehnung, Abschluss ohne Aenderung erlaubt', async () => {
    const asked: string[] = []
    const events = await run(
      [{ toolCalls: [{ name: 'run_command', arguments: { command: 'echo lief> lief.txt' } }] }, { content: 'Dann eben nicht.' }],
      { mode: 'manual', askPermission: async (c) => { asked.push(c.name); return false } }
    )
    expect(asked).toEqual(['run_command'])
    expect(executed(events)).toEqual([])
    expect(toolMsgs(events)[0].content).toBe(REJECTED_BY_USER)
    expect(await exists(join(cwd, 'lief.txt'))).toBe(false)
    expect(doneEv(events)).toMatchObject({ status: 'success' })
  })

  it('edit_file ohne askPermission-Callback gilt als abgelehnt -> Datei unveraendert', async () => {
    const events = await run(
      [{ toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['zwei']), new_content: 'drei' } }] }, { content: 'ok' }],
      { mode: 'manual', askPermission: undefined }
    )
    expect(events.filter((e) => e.type === 'permission_request')).toHaveLength(1)
    expect(executed(events)).toEqual([])
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\n')
    expect(doneEv(events).status).toBe('success')
  })

  it('erlaubte Aenderung, Abschluss ohne verify -> abgelehnt; verify wird in manual nie gefragt und laeuft', async () => {
    const asked: string[] = []
    const events = await run(
      [
        { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\ndrei\n' } }] },
        { content: '## Fertig' }, // ohne verify -> Harness lehnt ab
        { toolCalls: [{ name: 'verify', arguments: {} }] },
        { content: '## Fertig' }
      ],
      { mode: 'manual', autoVerify: false, askPermission: async (c) => { asked.push(c.name); return true } } // Welle 7: prueft die klassische Zurueckweisung - Auto-Verify (Standard an) ist in test/autoverify.test.ts abgedeckt
    )
    expect(asked).toEqual(['write_file'])
    expect(rejections(events)).toHaveLength(1)
    expect(await exists(join(cwd, 'verify-lief.txt'))).toBe(true)
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('Aenderung erlaubt, verify rot, Modell will trotzdem fertig sein -> 3 Ablehnungen, dann incomplete, nie success', async () => {
    const events = await run(
      [
        { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] },
        { toolCalls: [{ name: 'verify', arguments: {} }] }, // rot (drei fehlt)
        { content: '## Fertig' },
        { content: '## Fertig' },
        { content: '## Fertig' },
        { content: '## Fertig' }
      ],
      { mode: 'manual', askPermission: async (c) => c.name === 'write_file' }
    )
    expect(rejections(events)).toHaveLength(3)
    const first = rejections(events)[0] as Extract<RunEvent, { type: 'message' }>
    expect(first.message.content).toContain('Stand: VERIFY ROT')
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', verifyGreen: false })
  })
})
