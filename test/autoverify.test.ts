// Welle 7 (CORE-B): Auto-Verify - Abschlussversuch nach Aenderungen ohne gruenes verify -> der Harness fuehrt verify selbst aus
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX, HARNESS_SAME_ERROR } from '@core/index'
import { HARNESS_AUTO_VERIFY_RED, HARNESS_VERIFY_ID } from '@core/agent'
import type { RunEvent, RunOptions, ChatMessage } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-autoverify-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `av-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Aufgabe.',
    maxToolRounds: 20,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 90,
    verifyCommand: VERIFY_DREI,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
const rejections = (ev: RunEvent[]) => userMsgs(ev).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))
const seq = (ev: RunEvent[]) =>
  ev
    .filter((e) => ['tool_call', 'verify_result', 'done'].includes(e.type))
    .map((e) => (e.type === 'tool_call' ? e.call.name : e.type === 'verify_result' ? `verify=${e.ok ? 'gruen' : 'rot'}` : e.type === 'done' ? `done=${e.status}` : e.type))
/** Jede Anfrage: nach assistant mit k tool_calls folgen genau k tool-Nachrichten (gueltiger Verlauf fuer das Chat-Template). */
function expectValidHistory(): void {
  for (const req of srv.requests) {
    const ms = req.body.messages as { role: string; tool_calls?: unknown[] }[]
    for (let i = 0; i < ms.length; i++) {
      const k = ms[i].tool_calls?.length ?? 0
      for (let j = 1; j <= k; j++) expect(ms[i + j]?.role).toBe('tool')
      if (k) expect(ms[i + k + 1]?.role ?? 'ende').not.toBe('tool')
    }
  }
}

describe('Auto-Verify', () => {
  it('Abschluss nach Aenderung ohne verify, verify gruen -> Harness prueft selbst, success ohne Zurueckweisung und ohne weitere Modellrunde', async () => {
    const events = await run([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'echo drei>> a.txt' } }] },
      { content: '## Fertig\n- Geändert: a.txt' }
    ])
    expect(seq(events)).toEqual(['run_command', 'verify', 'verify=gruen', 'done=success'])
    expect(rejections(events)).toHaveLength(0)
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true, finalMessage: '## Fertig\n- Geändert: a.txt' })
    expect(srv.requests).toHaveLength(2)
    // Der Harness-Aufruf haengt an der Abschluss-Antwort, die Tool-Nachricht folgt (Verlauf bleibt gueltig)
    const msgs = events.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
    const final = msgs.find((m) => m.role === 'assistant' && m.content.startsWith('## Fertig'))!
    expect(final.toolCalls).toEqual([{ id: `${HARNESS_VERIFY_ID}_1`, name: 'verify', arguments: {} }])
    expect(msgs.at(-1)).toMatchObject({ role: 'tool', toolCallId: `${HARNESS_VERIFY_ID}_1`, toolName: 'verify', ok: true })
    const tr = events.find((e) => e.type === 'tool_result' && e.callId === `${HARNESS_VERIFY_ID}_1`)
    expect(tr).toMatchObject({ name: 'verify', ok: true })
    expect(events.find((e) => e.type === 'verify_result')).toMatchObject({ ok: true, command: VERIFY_DREI, attempt: 1 })
  })

  it('verify rot -> Harness-Nachricht (Fix-Loop weiter), danach Fix + gruener Abschluss', async () => {
    const events = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\n' } }] },
      { content: '## Fertig' }, // Auto-Verify rot
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\ndrei\n' } }] },
      { content: '## Fertig\n- drei ergänzt' } // Auto-Verify gruen
    ])
    expect(seq(events)).toEqual(['write_file', 'verify', 'verify=rot', 'write_file', 'verify', 'verify=gruen', 'done=success'])
    const rej = rejections(events)
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('VERIFY ROT')
    expect(rej[0]).toContain(HARNESS_AUTO_VERIFY_RED)
    // Das Modell bekommt die rote Ausgabe als Tool-Ergebnis, die Harness-Nachricht haengt daran (Welle 20: keine neue
    // Benutzer-Nachricht mitten im Auftrag - sonst rendert die Chat-Vorlage die Schritte davor neu)
    const req3 = srv.requests[2].body.messages! as { role: string; content: string }[]
    expect(req3.at(-1)).toMatchObject({ role: 'tool' })
    expect(req3.at(-1)!.content).toContain('FAIL: drei fehlt')
    expect(req3.at(-1)!.content).toContain(`\n\n${HARNESS_REJECT_PREFIX}`)
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
    expectValidHistory()
  })

  it('nach rotem verify ohne neue Aenderung: kein erneutes Auto-Verify, nur Zurueckweisung; 3er-Grenze bleibt -> incomplete', async () => {
    const events = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] },
      { content: '## Fertig 1' }, // Auto-Verify rot (Ablehnung 1)
      { content: '## Fertig 2' }, // nichts geaendert -> Ablehnung 2 ohne verify
      { content: '## Fertig 3' }, // Ablehnung 3
      { content: '## Fertig 4' } // > 3 -> incomplete
    ])
    expect(seq(events)).toEqual(['write_file', 'verify', 'verify=rot', 'done=incomplete'])
    expect(rejections(events)).toHaveLength(3)
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', verifyGreen: false })
    expectValidHistory()
  })

  it('Auto-Verify zaehlt beim 3. gleichen Fehler fuer den Ansatzwechsel-Hinweis mit', async () => {
    const w = (c: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: c } }] })
    // Welle 13c: jede neue Aenderung setzt die verify-Ablehnungen zurueck - danach noch 3 Abschlussversuche ohne Aenderung bis incomplete
    const F: MockTurn = { content: '## Fertig' }
    const events = await run([w('1'), F, w('2'), F, w('3'), F, F, F, { content: '## Fertig – gebe auf' }])
    expect(seq(events).filter((s) => s === 'verify=rot')).toHaveLength(3)
    expect(userMsgs(events).filter((c) => c === HARNESS_SAME_ERROR)).toHaveLength(1)
    expect(doneEv(events)).toMatchObject({ status: 'incomplete', reason: 'verify_red' })
    expectValidHistory()
  })

  it('autoVerify:false -> altes Verhalten (Zurueckweisung, Modell muss verify selbst aufrufen)', async () => {
    const events = await run(
      [{ toolCalls: [{ name: 'run_command', arguments: { command: 'echo drei>> a.txt' } }] }, { content: '## Fertig' }, { toolCalls: [{ name: 'verify', arguments: {} }] }, { content: '## Fertig' }],
      { autoVerify: false }
    )
    expect(rejections(events)).toHaveLength(1)
    expect(rejections(events)[0]).toContain('noch nie ausgeführt')
    expect(seq(events)).toEqual(['run_command', 'verify', 'verify=gruen', 'done=success'])
  })

  it('ohne Pruefbefehl: Auto-Verify NEUTRAL (nur Syntax) und Abschluss ohne Ablehnung; ohne Aenderung und im Modus plan kein verify', async () => {
    // kein verify erkennbar (Ordner nur mit a.txt, ohne package.json/forge.json)
    const noVerify = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'x' } }] }, { content: '## Fertig' }], {
      verifyCommand: undefined, reflection: true, reproFirst: true, testGuard: true, userInput: 'Behebe den Fehler in b.txt.'
    })
    const vr = noVerify.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
    expect(vr).toHaveLength(1)
    expect(vr[0]).toMatchObject({ ok: true, neutral: true })
    expect(rejections(noVerify)).toHaveLength(0)
    expect(userMsgs(noVerify).some((c) => /Hypothese:|es fehlt der rot→grün-Nachweis|Abschluss abgelehnt/.test(c))).toBe(false)
    expect(doneEv(noVerify)).toMatchObject({ status: 'success' })
    expectValidHistory()
    await srv.close()
    const question = await run([{ content: 'Nur eine Antwort.' }], { userInput: 'Was steht in a.txt?' })
    expect(seq(question)).toEqual(['done=success'])
    await srv.close()
    const plan = await run([{ content: '1. Schritt' }], { mode: 'plan' })
    expect(seq(plan)).toEqual(['done=success'])
  })

  it('ohne Pruefbefehl: Syntaxfehler in geaenderter Datei -> kein Abschluss, keine Reflexion; nach Fix Abschluss', async () => {
    const events = await run(
      [
        { toolCalls: [{ name: 'write_file', arguments: { path: 'app.js', content: 'function f( {\n' } }] },
        { content: '## Fertig' },
        { toolCalls: [{ name: 'write_file', arguments: { path: 'app.js', content: 'function f() {}\n' } }] },
        { content: '## Fertig' }
      ],
      { verifyCommand: undefined, reflection: true }
    )
    const vr = events.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
    expect(vr.map((v) => [v.ok, v.neutral])).toEqual([[false, true], [true, true]])
    expect(vr[0].output).toContain('Syntax geprüft: Fehler')
    expect(vr[0].output).toContain('propose_verify') // Welle 43: Anleitung (einmal je Sitzung)
    expect(rejections(events)).toHaveLength(1)
    expect(userMsgs(events).some((c) => /Hypothese:/.test(c))).toBe(false)
    expect(doneEv(events)).toMatchObject({ status: 'success' })
    expectValidHistory()
  })

  it('ohne Pruefbefehl: forge.json des Modells nur mit Freigabe (auch im Modus auto)', async () => {
    const asked: string[] = []
    const events = await run(
      [{ toolCalls: [{ name: 'write_file', arguments: { path: 'forge.json', content: '{"verify":"echo erfunden"}' } }] }, { content: '## Fertig' }],
      { verifyCommand: undefined, askPermission: async (c) => { asked.push(String(c.arguments.path)); return false } }
    )
    expect(asked).toEqual(['forge.json'])
    expect(events.some((e) => e.type === 'permission_request')).toBe(true)
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(cwd, 'forge.json'))).toBe(false)
    expect(doneEv(events)).toMatchObject({ status: 'success' })
  })

  it('manual: Auto-Verify fragt nicht nach Erlaubnis', async () => {
    const asked: string[] = []
    const events = await run([{ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'drei\n' } }] }, { content: '## Fertig' }], {
      mode: 'manual',
      askPermission: async (c) => {
        asked.push(c.name)
        return true
      }
    })
    expect(asked).toEqual(['write_file'])
    expect(doneEv(events)).toMatchObject({ status: 'success', verifyGreen: true })
  })
})
