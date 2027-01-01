import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ALL_TOOLS, ForgeAgent, HARNESS_REJECT_PREFIX, HARNESS_SAME_ERROR, REJECTED_BY_USER, hashLines } from '@core/index'
import type { RunEvent, RunOptions, ChatMessage } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-agent-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; agent: ForgeAgent; done: Promise<void>; opts: RunOptions }> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `run-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Mach a.txt besser.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 120,
    compressThresholdPct: 40,
    verifyCommand: 'node -e "const f=require(\'fs\').readFileSync(\'a.txt\',\'utf8\');if(!f.includes(\'drei\')){console.error(\'FAIL: drei fehlt\');process.exit(1)}console.log(\'ok\')"',
    ...over,
    model: Object.assign({ baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 }, over.model, { baseUrl: srv.url })
  }
  const done = agent.startRun(opts, (e) => events.push(e))
  return { events, agent, done, opts }
}

const types = (ev: RunEvent[]): string[] => ev.map((e) => (e.type === 'tool_call' ? `tool_call:${e.call.name}` : e.type === 'verify_result' ? `verify:${e.ok ? 'gruen' : 'rot'}` : e.type === 'done' ? `done:${e.status}` : e.type))
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)

describe('Agent-Schleife', () => {
  it('read -> edit -> verify rot -> edit -> verify gruen -> Abschluss; Abschluss ohne verify wird zurueckgewiesen', async () => {
    const h1 = hashLines(['zwei'])
    const { events, done } = await run([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: h1, new_content: 'zwo' } }] },
      { content: '## Fertig\n- Geändert: a.txt' }, // Abschlussversuch OHNE verify -> Zurueckweisung
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // rot: drei fehlt
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['zwo']), new_content: 'zwei\ndrei' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] }, // gruen
      { content: '## Fertig\n- Geändert: a.txt\n- Prüfbefehl: node → grün\n- Ergebnis: drei ergänzt.' }
    ], { autoVerify: false }) // Welle 7: prueft die klassische Zurueckweisung - Auto-Verify (Standard an) ist in test/autoverify.test.ts abgedeckt
    await done
    const t = types(events)
    const order = t.filter((x) => x.startsWith('tool_call') || x.startsWith('verify') || x.startsWith('done'))
    expect(order).toEqual(['tool_call:read_file', 'tool_call:edit_file', 'tool_call:verify', 'verify:rot', 'tool_call:edit_file', 'tool_call:verify', 'verify:gruen', 'done:success'])
    const rejects = userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))
    expect(rejects).toHaveLength(1)
    expect(rejects[0]).toContain('noch nie ausgeführt')
    // Zurueckweisung ging als user-Nachricht an das Modell
    const req4 = srv.requests[3].body.messages!
    expect((req4.at(-1) as { role: string; content: string }).content).toContain(HARNESS_REJECT_PREFIX)
    const d = doneEv(events)!
    expect(d.verifyGreen).toBe(true)
    expect(d.finalMessage).toContain('## Fertig')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
    expect(events.some((e) => e.type === 'context_stats')).toBe(true)
    // Denk-Aufwand kommt in jedem Request an; Denk-Budget gibt der Server vor (Welle 13b: nichts senden); Denk-Tokens getrennt in den Stats
    for (const r of srv.requests) {
      expect(r.body.reasoning_budget_tokens).toBeUndefined()
      expect(r.body.temperature).toBe(0.2) // ausdruecklich gesetzt -> gesendet
      expect(r.body.return_progress).toBe(true)
      expect(r.body.chat_template_kwargs).toEqual({ reasoning_effort: 'medium' })
      expect(r.body.cache_prompt).toBe(true)
    }
    const lastStats = [...events].reverse().find((e) => e.type === 'context_stats')
    expect(lastStats && lastStats.type === 'context_stats' && typeof lastStats.stats.lastReasoningTokens === 'number').toBe(true)
    // Tool-Ergebnis geht als role:tool mit tool_call_id zurueck
    const req2 = srv.requests[1].body.messages!
    const last = req2.at(-1) as { role: string; tool_call_id: string; content: string }
    expect(last.role).toBe('tool')
    expect(last.tool_call_id).toBe('call_mock_0')
    expect(last.content).toContain('hash(1-2)=')
  })

  it('nach 3 Zurueckweisungen done incomplete', async () => {
    const { events, done } = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] },
      // Welle 13c: Abschlussversuch = "## Fertig" (Text ohne Tool-Call und ohne "## Fertig" waere nur ein Hinweis)
      { content: '## Fertig 1' },
      { content: '## Fertig 2' },
      { content: '## Fertig 3' },
      { content: '## Fertig 4' }
    ])
    await done
    expect(userMsgs(events).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(3)
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', verifyGreen: false, reason: 'verify_red', canContinue: true })
  })

  it('reine Frage ohne Aenderung -> done success ohne verify', async () => {
    const { events, done } = await run([{ content: 'Das ist eine Textdatei.' }], { userInput: 'Was ist a.txt für eine Datei?' })
    await done
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: false, finalMessage: 'Das ist eine Textdatei.' })
  })

  it('3x gleicher Fehler -> Hinweis zum Ansatzwechsel', async () => {
    const v = { toolCalls: [{ name: 'verify', arguments: {} }] }
    const { events, done } = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'c.txt', content: 'x' } }] }, v, v, v, { content: 'gebe auf' }], {
      verifyCommand: 'node -e "console.error(\'error: kaputt in 12ms at C:\\\\x\\\\y.ts\');process.exit(1)"'
    })
    await done
    const hints = userMsgs(events).filter((c) => c === HARNESS_SAME_ERROR)
    expect(hints).toHaveLength(1)
    const idx = events.findIndex((e) => e.type === 'message' && e.message.content === HARNESS_SAME_ERROR)
    const verifiesBefore = events.slice(0, idx).filter((e) => e.type === 'verify_result').length
    expect(verifiesBefore).toBe(3)
  })

  it('Text-Fallback: Tool-Calls im content werden ausgefuehrt', async () => {
    const { events, done } = await run([
      { textToolCalls: true, content: 'Ich lese.', toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt', start_line: 1, end_line: 1 } }] },
      { content: 'Erste Zeile ist eins.' }
    ], { userInput: 'Was steht in der ersten Zeile von a.txt?' })
    await done
    const tc = events.find((e) => e.type === 'tool_call') as Extract<RunEvent, { type: 'tool_call' }>
    expect(tc.call.name).toBe('read_file')
    expect(tc.call.arguments).toEqual({ path: 'a.txt', start_line: 1, end_line: 1 })
    const a = events.find((e) => e.type === 'message' && e.message.role === 'assistant') as { message: ChatMessage }
    expect(a.message.content).toBe('Ich lese.')
    expect(a.message.toolCalls).toHaveLength(1)
    expect(doneEv(events)?.status).toBe('success')
  })

  it('abort waehrend delayMs -> done aborted', async () => {
    const { events, agent, done, opts } = await run([{ content: 'spaet', delayMs: 1500 }])
    await new Promise((r) => setTimeout(r, 200))
    agent.abort(opts.runId)
    await done
    expect(doneEv(events)?.status).toBe('aborted')
  })

  it('Modus manual: web_search fragt nach Erlaubnis; abgelehnt -> nicht ausgefuehrt', async () => {
    const asked: string[] = []
    const { events, done } = await run(
      [{ toolCalls: [{ name: 'web_search', arguments: { query: 'vitest mock fetch' } }] }, { content: 'ohne Suche weiter' }],
      { mode: 'manual', askPermission: async (c) => { asked.push(c.name); return false } }
    )
    await done
    expect(asked).toEqual(['web_search'])
    const perm = events.find((e) => e.type === 'permission_request') as Extract<RunEvent, { type: 'permission_request' }> | undefined
    expect(perm?.call.name).toBe('web_search')
    const res = events.find((e) => e.type === 'tool_result') as Extract<RunEvent, { type: 'tool_result' }>
    expect(res.ok).toBe(false)
    expect(res.output).toContain(REJECTED_BY_USER)
  })

  it('Modus manual: askPermission false -> Tool nicht ausgefuehrt', async () => {
    const asked: string[] = []
    const { events, done } = await run(
      [
        { toolCalls: [{ name: 'write_file', arguments: { path: 'nein.txt', content: 'x' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { content: '## Fertig\n- Geändert: nichts (Schreiben abgelehnt)' }
      ],
      {
        mode: 'manual',
        askPermission: async (c) => {
          asked.push(c.name)
          return false
        }
      }
    )
    await done
    expect(asked).toEqual(['write_file'])
    expect(events.some((e) => e.type === 'permission_request')).toBe(true)
    expect(events.filter((e) => e.type === 'tool_call').map((e) => (e as { call: { name: string } }).call.name)).toEqual(['read_file'])
    const toolMsg = events.find((e) => e.type === 'message' && e.message.role === 'tool') as { message: ChatMessage }
    expect(toolMsg.message.content).toBe(REJECTED_BY_USER)
    await expect(readFile(join(cwd, 'nein.txt'), 'utf8')).rejects.toThrow()
    expect(doneEv(events)?.status).toBe('success')
  })

  it('Kompression bei kleinem contextWindow -> compressed-Event', async () => {
    const big = 'x'.repeat(3000)
    const { events, done } = await run(
      [
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
        { content: 'Zusammenfassung: Ziel war a.txt zu lesen.' }, // Mock-Antwort auf den summarize-Prompt
        { content: '## Fertig\n- a.txt gelesen' }
      ],
      { model: { baseUrl: '', apiKey: 'local', model: 'm', contextWindow: 1200, temperature: 0, maxTokens: 256 }, messages: [{ role: 'user', content: big, createdAt: 1 }, { role: 'assistant', content: 'ok', createdAt: 2 }] }
    )
    await done
    const comp = events.filter((e) => e.type === 'compressed') as Extract<RunEvent, { type: 'compressed' }>[]
    expect(comp.length).toBeGreaterThan(0)
    expect(comp.some((c) => c.method === 'summarize')).toBe(true)
    const summaryReq = srv.requests.find((r) => JSON.stringify(r.body.messages).includes('Fasse den bisherigen Verlauf'))
    expect(summaryReq).toBeTruthy()
    expect(doneEv(events)?.status).toBe('success')
  })

  it('Modus plan (Welle 72): gleicher Prompt-Anfang wie sonst, der Modus steht in der Nachricht; erste Antwort beendet', async () => {
    const { events, done } = await run([{ content: '1. a.txt lesen\n2. aendern' }], { mode: 'plan' })
    await done
    // plan: lesen + Internet, nie schreiben/ausfuehren (PLAN-W2 3.6) - durchgesetzt beim Aufruf (test/w72a-plan-sperre.test.ts)
    expect(srv.requests[0].body.tools!.map((t) => t.function.name)).toEqual(ALL_TOOLS.map((t) => t.name))
    // Welle 95: zwischen Systemprompt und Nachricht steht einmal je Chat „[Harness] Projekt …“ (Ordner, Prüfbefehl)
    const [sys, projekt, user] = srv.requests[0].body.messages! as { content: string }[]
    expect(projekt!.content.startsWith('[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:')).toBe(true)
    expect(sys!.content).not.toContain('nummerierten Plan')
    expect(user!.content).toContain('[Harness] Modus: plan (nur lesen). Ändern, Befehle und verify sind gesperrt. Beantworte die Frage oder schreib einen nummerierten Plan.')
    expect(doneEv(events)).toMatchObject({ status: 'success' })
  })

  it('HTTP-Fehler -> fataler error-Event (Welle 13b: nach 2 Neuversuchen, mit "Weiter")', async () => {
    const { events, done } = await run([{ status: 500 }])
    await done
    const errs = events.filter((e) => e.type === 'error') as Extract<RunEvent, { type: 'error' }>[]
    // 5xx: zwei Neuversuche (Hinweis je Versuch), dann fatal - der Lauf laesst sich mit "Weiter" fortsetzen
    expect(errs.filter((e) => !e.fatal).map((e) => e.message.match(/Neuer Versuch \d\/\d/)?.[0])).toEqual(['Neuer Versuch 1/2', 'Neuer Versuch 2/2'])
    expect(events.filter((e) => e.type === 'wait_progress' && e.phase === 'retry')).toHaveLength(2)
    const err = errs.find((e) => e.fatal)!
    expect(err.fatal).toBe(true)
    expect(err.message).toMatch(/^Der Modell-Server meldet einen Fehler: mock script exhausted\. Auch die automatischen Neuversuche/)
    expect(err.message).not.toMatch(/HTTP|[{}]/) // Rohtext nur in den Einzelheiten
    expect(err.detail).toContain('HTTP 500')
    expect(err.canContinue).toBe(true)
    expect(srv.requests).toHaveLength(3)
  })
})

describe('Antwort am Token-Limit abgeschnitten', () => {
  it('leere Antwort mit finish_reason=length ist kein Abschluss: Hinweis, neue Runde, danach normal weiter', async () => {
    const { events, done } = await run([
      { reasoning: 'denke ... denke ... (abgeschnitten)', content: '', finishReason: 'length' },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'a.txt', start_line: 2, end_line: 2, expected_hash: hashLines(['zwei']), new_content: 'zwei\ndrei' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- drei ergänzt.' }
    ])
    await done
    const d = doneEv(events)
    expect(d?.status).toBe('success')
    expect(d?.verifyGreen).toBe(true)
    expect(types(events)).toContain('tool_call:edit_file')
    expect(userMsgs(events).some((m) => m.includes('Token-Limit'))).toBe(true)
  })

  it('viermal abgeschnitten -> incomplete statt Endlosschleife', async () => {
    const cut: MockTurn = { content: '', finishReason: 'length' }
    const { events, done } = await run([cut, cut, cut, cut, cut])
    await done
    const d = doneEv(events)
    expect(d?.status).toBe('incomplete')
    expect(d?.finalMessage).toContain('Token-Limit')
  })
})
