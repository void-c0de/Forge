// Welle 86, Gegenprobe: Grenzfälle zu „kein Aufruf bleibt ohne Ergebnis“. Gezählt wird wie in w86-offene-aufrufe.test.ts in der NÄCHSTEN
// Anfrage an das Modell (Mock-Server). Nur erfundene Testdaten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { AUFRUF_NICHT_AUSGEFUEHRT, AUFRUF_UNTERBROCHEN, offeneAufrufeNachtragen } from '../src/core/offene-aufrufe'
import { toOpenAiMessages } from '../src/core/llm/openai-client'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let nr = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w86-gegen-'))
  await writeFile(join(cwd, 'seite.txt'), 'Tabelle\n')
})
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

type Msg = { role: string; content: string; tool_calls?: { id: string }[]; tool_call_id?: string }
const LANG = 'node -e "setTimeout(()=>{},20000)"'
const FERTIG: MockTurn = { content: '## Fertig\n- nichts weiter' }
interface Lauf { ev: RunEvent[]; verlauf: ChatMessage[]; anfragen: Msg[][] }
async function lauf(agent: ForgeAgent, sessionId: string, turns: MockTurn[], over: Partial<RunOptions>, stopp?: (e: RunEvent) => boolean, nachMs = 0): Promise<Lauf> {
  srv!.push(...turns)
  const ab = srv!.requests.length
  const o: RunOptions = {
    runId: `w86g-${++nr}`, sessionId, cwd, mode: 'auto', messages: [], userInput: 'Baue die Exportseite in seite.txt um.', maxToolRounds: 20, commandTimeoutSec: 30, maxOutputLines: 60,
    compressThresholdPct: 90, verifyCommand: 'node -e "process.exit(0)"', autoLearn: false, projectMemory: false, syntaxCheck: false, ...over,
    model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  const ev: RunEvent[] = []
  let schon = false
  await agent.startRun(o, (e) => {
    ev.push(e)
    if (!schon && stopp?.(e)) { schon = true; if (nachMs) setTimeout(() => agent.abort(o.runId), nachMs); else agent.abort(o.runId) }
  })
  return { ev, verlauf: ev.flatMap((e) => (e.type === 'message' ? [e.message] : [])), anfragen: srv!.requests.slice(ab).map((r) => r.body.messages as unknown as Msg[]) }
}
const ende = (l: Lauf): string => { const d = l.ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined; return d?.status ?? (l.ev.some((e) => e.type === 'error' && e.fatal) ? 'fehler' : 'kein Ende') }
const ohneErgebnis = (body: Msg[]): number => body.flatMap((m) => m.tool_calls ?? []).filter((c) => body.filter((m) => m.role === 'tool' && m.tool_call_id === c.id).length !== 1).length
/** Im gemeldeten Verlauf: Aufrufe ohne genau ein Ergebnis, und Ergebnisse, die nicht direkt hinter ihrer Antwort stehen. */
const pruefe = (verlauf: ChatMessage[]): { offen: number; verirrt: number } => {
  let offen = 0, verirrt = 0
  verlauf.forEach((m, i) => {
    if (m.role === 'assistant' && m.toolCalls?.length) {
      let j = i + 1
      while (j < verlauf.length && verlauf[j]!.role === 'tool') j++
      const hinten = verlauf.slice(i + 1, j)
      for (const c of m.toolCalls) if (hinten.filter((t) => t.toolCallId === c.id).length !== 1) offen++
      verirrt += hinten.filter((t) => !m.toolCalls!.some((c) => c.id === t.toolCallId)).length
    }
  })
  return { offen, verirrt }
}
const toolBeginnt = (name: string, n = 1) => { let k = 0; return (e: RunEvent): boolean => e.type === 'tool_call' && e.call.name === name && ++k === n }

describe('Gegenprobe: weitere Wege, auf denen eine Runde mittendrin endet', () => {
  it('Stopp während der Prüfung, die Forge selbst nach „Fertig“ startet (Auto-Verify)', async () => {
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const eins = await lauf(agent, 's-g1', [{ toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } }] }, FERTIG], { verifyCommand: LANG }, toolBeginnt('verify'), 250)
    expect(ende(eins)).toBe('aborted')
    expect(pruefe(eins.verlauf)).toEqual({ offen: 0, verirrt: 0 })
    const zwei = await lauf(agent, 's-g1', [FERTIG], { messages: eins.verlauf, userInput: 'Und jetzt die Fußzeile.', verifyCommand: 'node -e "process.exit(0)"' })
    expect(ohneErgebnis(zwei.anfragen[0]!)).toBe(0)
    expect(zwei.anfragen[0]!.slice(0, eins.anfragen.at(-1)!.length)).toEqual(eins.anfragen.at(-1))
  })

  it('Stopp, während Forge auf die Freigabe eines Schreibens wartet (Modus „fragen“)', async () => {
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const eins = await lauf(agent, 's-g2', [{ toolCalls: [{ name: 'read_file', arguments: { path: 'seite.txt' } }, { name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } }, { name: 'grep', arguments: { pattern: 'Tabelle' } }] }],
      { mode: 'manual', askPermission: () => new Promise<boolean>((r) => setTimeout(() => r(false), 300)) }, (e) => e.type === 'permission_request', 50)
    expect(ende(eins)).toBe('aborted')
    expect(pruefe(eins.verlauf)).toEqual({ offen: 0, verirrt: 0 })
    const zwei = await lauf(agent, 's-g2', [FERTIG], { messages: eins.verlauf, userInput: 'weiter', fortsetzen: 'weiter' })
    expect(ohneErgebnis(zwei.anfragen[0]!)).toBe(0)
    expect(zwei.anfragen[0]!.slice(0, eins.anfragen.at(-1)!.length)).toEqual(eins.anfragen.at(-1))
  })

  it('Fehler mitten in der Runde (kein Stopp): Ergebnisse stehen vor der Fehlermeldung, je Aufruf genau eines', async () => {
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const eins = await lauf(agent, 's-g3', [{ toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "1"' } }, { name: 'read_file', arguments: { path: 'seite.txt' } }] }],
      { pruefbefehl: { gelaufen: () => { throw new Error('erfundener Fehler mitten in der Runde') } } as unknown as RunOptions['pruefbefehl'] })
    expect(ende(eins)).toBe('fehler')
    expect(pruefe(eins.verlauf)).toEqual({ offen: 0, verirrt: 0 })
    const nach = eins.verlauf.filter((m) => m.role === 'tool')
    expect(nach.map((m) => m.content)).toEqual([AUFRUF_UNTERBROCHEN, AUFRUF_NICHT_AUSGEFUEHRT])
    const iFehler = eins.ev.findIndex((e) => e.type === 'error' && e.fatal)
    expect(eins.ev.slice(iFehler).some((e) => e.type === 'message')).toBe(false)
  })

  it('zweimal hintereinander gestoppt: der erste Nachtrag bleibt unverändert, jeder Aufruf hat genau ein Ergebnis', async () => {
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const runde: MockTurn = { toolCalls: [{ name: 'run_command', arguments: { command: LANG } }, { name: 'write_file', arguments: { path: 'b.txt', content: 'b' } }] }
    const eins = await lauf(agent, 's-g4', [runde], {}, toolBeginnt('run_command'), 250)
    const zwei = await lauf(agent, 's-g4', [runde], { messages: eins.verlauf, userInput: 'weiter', fortsetzen: 'weiter' }, toolBeginnt('run_command'), 250)
    expect([ende(eins), ende(zwei)]).toEqual(['aborted', 'aborted'])
    const alles = [...eins.verlauf, ...zwei.verlauf]
    expect(pruefe(alles)).toEqual({ offen: 0, verirrt: 0 })
    expect(new Set(alles.flatMap((m) => m.toolCalls ?? []).map((c) => c.id)).size).toBe(4)
    const drei = await lauf(agent, 's-g4', [FERTIG], { messages: alles, userInput: 'Und jetzt die Fußzeile.' })
    expect(ohneErgebnis(drei.anfragen[0]!)).toBe(0)
    expect(drei.anfragen[0]!.slice(0, zwei.anfragen.at(-1)!.length)).toEqual(zwei.anfragen.at(-1))
    expect(ende(drei)).toBe('success')
  })

  it('Etappen (set_tasks): Stopp mitten in einer Etappe', async () => {
    srv = await startMockServer([])
    const agent = new ForgeAgent()
    const eins = await lauf(agent, 's-g5', [
      { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Kopfzeile', files: ['seite.txt'] }, { title: 'Fußzeile', files: ['seite.txt'] }] } }] },
      { toolCalls: [{ name: 'run_command', arguments: { command: LANG } }, { name: 'edit_file', arguments: { path: 'seite.txt', old_text: 'Tabelle', new_text: 'Liste' } }, { name: 'read_file', arguments: { path: 'seite.txt' } }] }
    ], {}, toolBeginnt('run_command'), 250)
    expect(ende(eins)).toBe('aborted')
    expect(pruefe(eins.verlauf)).toEqual({ offen: 0, verirrt: 0 })
    const zwei = await lauf(agent, 's-g5', [FERTIG], { messages: eins.verlauf, userInput: 'Und jetzt die Fußzeile.' })
    expect(ohneErgebnis(zwei.anfragen[0]!)).toBe(0)
  })
})

describe('Gegenprobe: offeneAufrufeNachtragen an Rändern', () => {
  const u: ChatMessage = { role: 'user', content: 'Erfundener Auftrag', createdAt: 0 }
  it('zweimal angewandt kommt nichts doppelt (Agent beim Stopp, danach runs.ts vor dem nächsten Start)', () => {
    const v: ChatMessage[] = [u, { role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: 'a', name: 'write_file', arguments: {} }, { id: 'b', name: 'grep', arguments: {} }] }]
    const einmal = [...v, ...offeneAufrufeNachtragen(v)]
    expect(offeneAufrufeNachtragen(einmal)).toEqual([])
    expect(einmal).toHaveLength(4)
  })
  it('alte Chats: Argumente als Text, fehlende Argumente, leere Kennung – kein Absturz, je Aufruf ein Ergebnis', () => {
    const v = [u, { role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: 'a', name: 'read_file', arguments: '{"path":' as unknown as Record<string, unknown> }, { id: 'b', name: 'run_command' } as unknown as { id: string; name: string; arguments: Record<string, unknown> }, { id: '', name: 'grep', arguments: {} }] }] as ChatMessage[]
    const nach = offeneAufrufeNachtragen(v)
    expect(nach.map((m) => m.toolCallId)).toEqual(['a', 'b', ''])
    expect(ohneErgebnis(toOpenAiMessages([...v, ...nach]) as Msg[])).toBe(0)
  })
  it('eine versteckte Antwort (Titel-Nachfrage) oder ein Vermerk hinter den Ergebnissen: nichts wird in die Mitte gesetzt', () => {
    const a: ChatMessage = { role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: 'a', name: 'write_file', arguments: {} }, { id: 'b', name: 'grep', arguments: {} }] }
    const t: ChatMessage = { role: 'tool', content: 'ok', toolCallId: 'a', ok: true, createdAt: 2 }
    expect(offeneAufrufeNachtragen([u, a, t, { role: 'assistant', content: 'Titel', createdAt: 3, hidden: 'titel' as never }])).toEqual([])
    expect(offeneAufrufeNachtragen([u, a, t, { role: 'system', content: 'x', createdAt: 3 }])).toEqual([])
  })
})
