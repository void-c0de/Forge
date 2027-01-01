// Welle 8 (CORE-A): Etappen - set_tasks teilt den Lauf, Welle 30: jede Etappe setzt den Verlauf fort
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_STAGE_PREFIX, TASKS_TOOL, TASKS_MAX } from '@core/index'
import { stageNote } from '@core/agent'
import { parseTasks, setTasksTool } from '@core/tools/set_tasks'
import type { RunEvent, RunOptions, ChatMessage, RunTask, ToolContext } from '@core/types'

let srv: MockServer
let cwd: string
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-stages-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const GREEN = `node -e "process.exit(0)"`
const RED = `node -e "console.error('error: rot');process.exit(1)"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `st-${++n}`,
    sessionId: 's1',
    cwd,
    mode: 'auto',
    messages: [],
    userInput: 'Baue Parser und Tests.',
    maxToolRounds: 10,
    commandTimeoutSec: 10,
    maxOutputLines: 60,
    compressThresholdPct: 40,
    verifyCommand: GREEN,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await agent.startRun(opts, (e) => events.push(e))
  return events
}

const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const tasksEv = (ev: RunEvent[]) => (ev.filter((e) => e.type === 'tasks') as Extract<RunEvent, { type: 'tasks' }>[]).map((e) => e.tasks)
const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
const roles = (i: number) => (srv.requests[i].body.messages as { role: string }[]).map((m) => m.role)
const toolNames = (i: number) => (srv.requests[i].body.tools ?? []).map((t) => t.function.name)

const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Parser anlegen', files: ['parser.txt'] }, { title: 'Tests schreiben', files: ['parser.test.txt'] }] } }] }

describe('Etappen (set_tasks)', () => {
  it('set_tasks -> 2 Etappen, Verlauf wird fortgesetzt (Etappen-Hinweis angehaengt), tasks-Events in Reihenfolge, done am Ende', async () => {
    const ev = await run([
      SET,
      // Etappe 1
      { toolCalls: [{ name: 'write_file', arguments: { path: 'parser.txt', content: 'parser' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Geändert: parser.txt\n- Ergebnis: Parser liest Zahlen.' },
      // Etappe 2 (Abschluss ohne verify -> Auto-Verify gruen)
      { toolCalls: [{ name: 'write_file', arguments: { path: 'parser.test.txt', content: 'test' } }] },
      { content: '## Fertig\n- Geändert: parser.test.txt' }
    ])
    // Tool-Ergebnis von set_tasks
    const st = toolMsgs(ev)[0]
    expect(st.toolName).toBe(TASKS_TOOL)
    expect(st.ok).toBe(true)
    expect(st.content).toContain('2 Etappen angelegt')
    // Status-Folge der tasks-Events
    expect(tasksEv(ev).map((ts) => ts.map((t) => t.status).join(','))).toEqual(['open,open', 'running,open', 'done,open', 'done,running', 'done,done'])
    const final = tasksEv(ev).at(-1)!
    expect(final[0]).toMatchObject({ id: 't1', title: 'Parser anlegen', files: ['parser.txt'] })
    expect(final[0].summary).toContain('Parser liest Zahlen')
    expect(final[1].summary).toContain('parser.test.txt')
    // Request 0: set_tasks-Runde. Welle 30 Punkt 6: Etappe 1 setzt den Verlauf fort (system, Aufgabe, set_tasks-Runde) und haengt
    // den Etappen-Hinweis an - Runde N ist Praefix von Runde N+1, auch ueber den Etappenwechsel. Der erste Hinweis folgt direkt
    // auf das (noch nie gesendete) set_tasks-Ergebnis und haengt sich wie jeder Harness-Hinweis daran (Welle 20)
    // Welle 95: vor der Aufgabe steht einmal je Chat „[Harness] Projekt …“ (Ordner, Prüfbefehl, Regeln) als eigene Nachricht
    expect(roles(1)).toEqual(['system', 'user', 'user', 'assistant', 'tool'])
    const r1 = srv.requests[1].body.messages as { content: string }[]
    expect(r1[1].content).toContain('[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:')
    expect(r1[2].content).toBe('Baue Parser und Tests.')
    const hint1 = r1[4].content.slice(r1[4].content.indexOf(HARNESS_STAGE_PREFIX))
    expect(hint1.startsWith(`${HARNESS_STAGE_PREFIX} 1/2: Parser anlegen`)).toBe(true)
    expect(hint1).toContain('Dateien: parser.txt')
    expect(hint1).toContain('Erledigte Etappen: keine')
    expect(JSON.stringify(r1)).toContain('Etappen angelegt') // der Verlauf bleibt (KV-Cache haengt nur an)
    for (let i = 1; i < srv.requests.length; i++) {
      const a = srv.requests[i - 1].body.messages as object[]
      const b = srv.requests[i].body.messages as object[]
      expect(JSON.stringify(b.slice(0, a.length))).toBe(JSON.stringify(a))
    }
    // KV-Cache: Etappe nutzt denselben Systemprompt wie die set_tasks-Runde (set_tasks meldet dort "nicht verfügbar")
    expect(r1[0].content).toBe((srv.requests[0].body.messages as { content: string }[])[0].content)
    // Etappe 2 (Request 4) haengt ihren Hinweis an und kennt das Ergebnis von Etappe 1
    const r4 = srv.requests[4].body.messages as { content: string; role: string }[]
    expect(r4.at(-1)!.role).toBe('user')
    expect(r4.at(-1)!.content).toContain(`${HARNESS_STAGE_PREFIX} 2/2: Tests schreiben`)
    expect(r4.at(-1)!.content).toContain('t1 Parser anlegen: ## Fertig - Geändert: parser.txt')
    // KV-Cache: Tool-Liste in Etappen byte-gleich (set_tasks bleibt im Angebot, ist dort aber gesperrt)
    expect(toolNames(0)).toContain(TASKS_TOOL)
    expect(JSON.stringify(srv.requests[1].body.tools)).toBe(JSON.stringify(srv.requests[0].body.tools))
    expect(JSON.stringify(srv.requests[4].body.tools)).toBe(JSON.stringify(srv.requests[0].body.tools))
    // Etappen-Hinweise sind als user-Nachrichten im Event-Strom sichtbar
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_STAGE_PREFIX))).toHaveLength(2)
    // Abschluss
    const d = doneEv(ev)
    expect(d.status).toBe('success')
    expect(d.verifyGreen).toBe(true)
    expect(d.finalMessage.startsWith('## Fertig – 2 Etappen')).toBe(true)
    expect(d.finalMessage).toContain('t1 Parser anlegen')
    expect(d.finalMessage).toContain('t2 Tests schreiben')
    expect(ev.filter((e) => e.type === 'done')).toHaveLength(1)
    expect(await readFile(join(cwd, 'parser.test.txt'), 'utf8')).toBe('test')
    // context_stats je Etappe: Welle 30 - die Etappe setzt den Verlauf fort, der Verbrauch sinkt beim Etappenwechsel NICHT
    const stats = (ev.filter((e) => e.type === 'context_stats') as Extract<RunEvent, { type: 'context_stats' }>[]).map((e) => e.stats.usedTokens)
    // Welle 13b: Anzeige = echte Prompt-Tokens des Servers + neue Nachrichten. Beim Start von Etappe 2 (angehaengter Hinweis) liegt
    // der Wert ueber dem Ende von Etappe 1.
    const t2Start = ev.findIndex((e) => e.type === 'tasks' && e.tasks[1]?.status === 'running')
    const statIdx = ev.map((e, i) => (e.type === 'context_stats' ? i : -1)).filter((i) => i >= 0)
    const used = (i: number): number => (ev[i] as Extract<RunEvent, { type: 'context_stats' }>).stats.usedTokens
    const before = statIdx.filter((i) => i < t2Start).at(-1)!
    const after = statIdx.find((i) => i > t2Start)!
    expect(used(after)).toBeGreaterThanOrEqual(used(before))
    expect(stats.every((n) => n > 0)).toBe(true)
  })

  it('Etappe scheitert (verify bleibt rot) -> failed, Lauf endet incomplete mit Hinweis, Rest bleibt open', async () => {
    const fertig = { content: '## Fertig' }
    // Welle 13c: eine gescheiterte Etappe wird einmal neu versucht (Hinweis angehaengt); der zweite Versuch kennt die Aenderung des
    // ersten (Abschluss erst nach gruenem verify) und scheitert hier ebenfalls
    const ev = await run(
      [SET, { toolCalls: [{ name: 'write_file', arguments: { path: 'parser.txt', content: 'p' } }] }, fertig, fertig, fertig, fertig, fertig, fertig, fertig, fertig],
      { verifyCommand: RED }
    )
    const final = tasksEv(ev).at(-1)!
    expect(final.map((t) => t.status)).toEqual(['failed', 'open'])
    const d = doneEv(ev)
    expect(d.status).toBe('incomplete')
    expect(d.verifyGreen).toBe(false)
    expect(d.finalMessage).toContain('Etappe 1/2 nicht abgeschlossen: Parser anlegen')
    expect(d.finalMessage).toContain('Offen: Tests schreiben')
    expect(d).toMatchObject({ reason: 'stage_failed', canContinue: true })
    const hints = userMsgs(ev).filter((c) => c.startsWith(HARNESS_STAGE_PREFIX))
    expect(hints).toHaveLength(2) // erster Versuch + ein Neuversuch
    expect(hints[1]).toContain('Zweiter Versuch')
  })

  it('maxToolRounds gilt je Etappe', async () => {
    const r = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    const ev = await run(
      [
        SET,
        // Welle 13c: eine Etappe gilt nur mit Aenderung als erledigt - je Etappe lesen, schreiben, "## Fertig" (3 Modellrunden)
        r, { toolCalls: [{ name: 'write_file', arguments: { path: 'parser.txt', content: 'p' } }] }, { content: '## Fertig\n- Etappe 1' },
        r, { toolCalls: [{ name: 'write_file', arguments: { path: 'parser.test.txt', content: 't' } }] }, { content: '## Fertig\n- Etappe 2' }
      ],
      { maxToolRounds: 3, loopGuard: false }
    )
    expect(doneEv(ev).status).toBe('success')
    expect(tasksEv(ev).at(-1)!.map((t) => t.status)).toEqual(['done', 'done'])
  })

  it('stages aus oder Plan-Modus: gleiche Tool-Liste (Welle 72), der Aufruf meldet "nicht verfügbar"', async () => {
    const ev1 = await run([SET, { content: '## Fertig\ndirekt erledigt' }], { stages: false })
    expect(toolNames(0)).toContain(TASKS_TOOL)
    expect(toolMsgs(ev1)[0].ok).toBe(false)
    expect(toolMsgs(ev1)[0].content).toContain('nicht verfügbar')
    expect(tasksEv(ev1)).toHaveLength(0)
    expect(doneEv(ev1)).toMatchObject({ status: 'success', finalMessage: '## Fertig\ndirekt erledigt' })
    await srv.close()
    const ev2 = await run([SET, { content: 'Plan.' }], { mode: 'plan' })
    expect(toolNames(0)).toContain(TASKS_TOOL)
    expect(toolMsgs(ev2)[0].content).toContain('nicht verfügbar')
    expect(tasksEv(ev2)).toHaveLength(0)
    expect(doneEv(ev2).status).toBe('success')
    // Systemprompt: in jedem Modus gleich - der Modus steht in der Nachricht
    expect(String((srv.requests[0].body.messages![0] as { content: string }).content)).toContain('- Für Größeres gibt es set_tasks')
    expect(JSON.stringify(srv.requests[0].body.messages!.slice(1))).toContain('[Harness] Modus: plan')
  })

  it('Systemprompt enthaelt die Etappen-Regel, wenn Etappen aktiv sind', async () => {
    await run([{ content: 'ok' }])
    const sys = String((srv.requests[0].body.messages![0] as { content: string }).content)
    expect(sys).toContain('- Für Größeres gibt es set_tasks (Etappen nacheinander, mit todo=true eine Liste zum Abhaken).')
  })

  it('ungueltige Etappenliste wird abgelehnt (Lauf laeuft normal weiter)', async () => {
    const bad = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [] } }] }
    const ev = await run([bad, { content: '## Fertig' }])
    expect(toolMsgs(ev)[0].ok).toBe(false)
    expect(tasksEv(ev)).toHaveLength(0)
    expect(doneEv(ev).status).toBe('success')
  })
})

describe('set_tasks Tool / Hilfsfunktionen', () => {
  const ctx = (sink?: ToolContext['tasksSink']): ToolContext => ({ cwd: '/p', commandTimeoutSec: 1, maxOutputLines: 10, verifyCommand: null, signal: new AbortController().signal, tasksSink: sink })

  it('parseTasks normalisiert Titel, Dateien und IDs; lehnt leer/zu viele ab', () => {
    const t = parseTasks([{ title: ' A ', files: 'x.ts, y.ts' }, 'B', { title: 'C', files: ['src\\z.ts'] }]) as RunTask[]
    expect(t.map((x) => x.id)).toEqual(['t1', 't2', 't3'])
    expect(t[0]).toMatchObject({ title: 'A', files: ['x.ts', 'y.ts'], status: 'open' })
    expect(t[1]).toMatchObject({ title: 'B', files: [] })
    expect(t[2].files).toEqual(['src/z.ts'])
    expect(typeof parseTasks([])).toBe('string')
    expect(typeof parseTasks('x')).toBe('string')
    expect(typeof parseTasks([{ files: ['a'] }])).toBe('string')
    expect(String(parseTasks(Array.from({ length: TASKS_MAX + 1 }, (_, i) => ({ title: `t${i}` }))))).toContain(`Höchstens ${TASKS_MAX}`)
  })

  it('Tool legt die Liste im tasksSink ab; ohne Sink nicht verfuegbar', async () => {
    let got: RunTask[] = []
    const r = await setTasksTool.run({ tasks: [{ title: 'Eins', files: ['a'] }] }, ctx({ set: (t) => (got = t) }))
    expect(r.ok).toBe(true)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ id: 't1', title: 'Eins', status: 'open' })
    const r2 = await setTasksTool.run({ tasks: [{ title: 'Eins' }] }, ctx())
    expect(r2.ok).toBe(false)
    expect(r2.output).toContain('nicht verfügbar')
    expect(setTasksTool.kind).toBe('read')
    expect(setTasksTool.description).toContain('Teilt Größeres in Etappen')
  })

  it('stageNote nennt Nummer, Titel, Dateien und erledigte Etappen', () => {
    const t1: RunTask = { id: 't1', title: 'A', files: ['a.ts'], status: 'done', summary: 'A fertig' }
    const t2: RunTask = { id: 't2', title: 'B', files: [], status: 'running' }
    const s = stageNote(2, 3, t2, [t1])
    expect(s.startsWith(`${HARNESS_STAGE_PREFIX} 2/3: B.`)).toBe(true)
    expect(s).toContain('Dateien: keine Angabe')
    expect(s).toContain('Erledigte Etappen: t1 A: A fertig')
    expect(s).toContain('prüf sie mit verify')
    expect(s).not.toContain('## Fertig')
  })
})
