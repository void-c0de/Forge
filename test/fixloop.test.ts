// Fix-Loop-Durchsetzung im Harness (Linse: kann das Modell "fertig" melden, ohne gruenes verify?)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX, HARNESS_SAME_ERROR } from '@core/index'
import type { RunEvent, RunOptions, ChatMessage } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-fixloop-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; done: Promise<void> }> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `fl-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Aufgabe.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 40,
    verifyCommand: VERIFY_DREI,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: over.model?.contextWindow ?? 98304, temperature: 0, maxTokens: 512 }
  }
  const done = agent.startRun(opts, (e) => events.push(e))
  return { events, done }
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)

describe('Fix-Loop-Durchsetzung', () => {
  it('Dateiaenderung per run_command + Abschluss ohne verify wird zurueckgewiesen', async () => {
    const { events, done } = await run([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'echo drei>> a.txt' } }] },
      { content: '## Fertig\n- Geändert: a.txt' }, // kein verify -> muss abgelehnt werden
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Prüfbefehl: grün' }
    ], { autoVerify: false }) // Welle 7: prueft die klassische Zurueckweisung - Auto-Verify (Standard an) ist in test/autoverify.test.ts abgedeckt
    await done
    expect(userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(1)
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toContain('drei')
  })

  it('rein lesender run_command (dir/git status) erzwingt kein verify', async () => {
    const { events, done } = await run([{ toolCalls: [{ name: 'run_command', arguments: { command: 'dir' } }] }, { content: 'Es gibt a.txt.' }], { userInput: 'Welche Dateien gibt es im Ordner?' })
    await done
    expect(userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(0)
    expect(doneEv(events).status).toBe('success')
  })

  it('verify gruen, danach Aenderung -> Abschluss abgelehnt, bis verify erneut gruen', async () => {
    await writeFile(join(cwd, 'a.txt'), 'eins\ndrei\n')
    const { events, done } = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'y' } }] }, // erneut geaendert
      { content: '## Fertig' },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig' }
    ], { autoVerify: false }) // Welle 7: prueft die klassische Zurueckweisung - Auto-Verify (Standard an) ist in test/autoverify.test.ts abgedeckt
    await done
    const rej = userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('grün, aber danach erneut geändert')
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('edit_file mit falschem Hash auf ungelesener Datei aendert nichts und gilt nicht als Aenderung', async () => {
    await writeFile(join(cwd, 'a.txt'), 'eins\ndrei\n')
    const { events, done } = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: 'deadbeef', new_content: 'kaputt' } }] },
      { content: '## Fertig' }
    ])
    await done
    const conflict = toolMsgs(events).find((m) => m.toolName === 'edit_file')!
    // Neuer Vertrag: Datei nie per read_file gelesen -> Ablehnung mit klarer Anweisung (kein Hash-Konflikt-Text mehr).
    expect(conflict.content).toContain('zuerst read_file')
    expect(conflict.content).toContain('noch nicht gelesen')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\ndrei\n')
    expect(userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(0)
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('Ansatzwechsel-Hinweis zerreisst keine Tool-Runde (tool-Nachrichten bleiben hinter dem Assistant)', async () => {
    const v = { toolCalls: [{ name: 'verify', arguments: {} }, { name: 'read_file', arguments: { path: 'a.txt' } }] }
    const { events, done } = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'c.txt', content: 'x' } }] }, v, v, v, { content: 'gebe auf' }], {
      verifyCommand: `node -e "console.error('error: kaputt');process.exit(1)"`
    })
    await done
    expect(userMsgs(events).filter((c) => c === HARNESS_SAME_ERROR)).toHaveLength(1)
    // Jeder Request an das Modell: nach einem assistant mit tool_calls folgen genau so viele tool-Nachrichten.
    for (const req of srv.requests) {
      const ms = req.body.messages as { role: string; tool_calls?: unknown[] }[]
      for (let i = 0; i < ms.length; i++) {
        const k = ms[i].tool_calls?.length ?? 0
        for (let j = 1; j <= k; j++) expect(ms[i + j]?.role, `Request ${srv.requests.indexOf(req)} Nachricht ${i + j}`).toBe('tool')
        if (k) expect(ms[i + k + 1]?.role ?? 'ende').not.toBe('tool')
      }
    }
    // Der Hinweis geht hinter allen tool-Nachrichten der Runde an das Modell (Welle 20: an die letzte tool-Nachricht angehaengt).
    const withHint = srv.requests.find((r) => JSON.stringify(r.body.messages).includes(HARNESS_SAME_ERROR))!
    expect(withHint.body.messages!.at(-1)).toMatchObject({ role: 'tool' })
    expect(String(withHint.body.messages!.at(-1)!.content).endsWith(`\n\n${HARNESS_SAME_ERROR}`)).toBe(true)
  })

  it('Tool-Ausgaben werden im Verlauf gekuerzt (maxOutputLines)', async () => {
    const { events, done } = await run(
      [
        { toolCalls: [{ name: 'run_command', arguments: { command: `node -e "for(let i=0;i<500;i++)console.log('z'+i)"` } }] },
        { toolCalls: [{ name: 'verify', arguments: {} }] },
        { content: 'ok' }
      ],
      { verifyCommand: `node -e "for(let i=0;i<400;i++)console.log('v'+i);console.error('error: x');process.exit(1)"` }
    )
    await done
    const [cmd, ver] = toolMsgs(events)
    expect(cmd.content).toContain('Zeilen ausgelassen')
    expect(cmd.content.split('\n').length).toBeLessThan(80)
    expect(ver.content.startsWith('VERIFY ROT')).toBe(true)
    expect(ver.content).toContain('error: x')
    expect(ver.content.split('\n').length).toBeLessThan(80)
  })

  it('Kompression ab Schwellwert: erst drop_tool_outputs, Tool-Ausgaben alter Runden ersetzt', async () => {
    // Grosse Datei: Tool-Ausgaben dominieren den Verlauf, drop_tool_outputs muss zuerst genuegen.
    await writeFile(join(cwd, 'a.txt'), Array.from({ length: 150 }, (_, i) => `zeile ${i} ${'x'.repeat(30)}`).join('\n') + '\n')
    const rf = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    const { events, done } = await run([rf, rf, rf, rf, rf, rf, rf, rf, { content: '## Fertig' }], {
      compressThresholdPct: 40,
      loopGuard: false, // Welle 8: sonst faengt der Waechter die identischen Lesungen ab und nichts waechst
      model: { baseUrl: '', apiKey: 'local', model: 'm', contextWindow: 20000, temperature: 0, maxTokens: 512 }
    })
    await done
    const comp = events.filter((e) => e.type === 'compressed') as Extract<RunEvent, { type: 'compressed' }>[]
    expect(comp.length).toBeGreaterThan(0)
    expect(comp[0].method).toBe('drop_tool_outputs')
    expect(comp[0].removedTokens).toBeGreaterThan(0)
    expect(srv.requests.some((r) => JSON.stringify(r.body.messages).includes('Fasse den bisherigen Verlauf'))).toBe(false)
    const anyDropped = srv.requests.some((r) => /Früher gelesen \(Inhalt gekürzt/.test(JSON.stringify(r.body.messages)))
    expect(anyDropped).toBe(true)
    expect(doneEv(events).status).toBe('success')
  })
})
