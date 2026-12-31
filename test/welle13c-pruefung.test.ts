// Pruefung Welle 13c: Befunde der adversarialen Pruefung als Tests - Selbstfragen beenden den Lauf nicht, verify gruen ohne Aenderung
// setzt Hinweise/Ablehnungen nicht zurueck (sonst Schleife bis zum Rundenlimit), offene Todo-Liste gilt bei "weiter" weiter,
// abgeschnittene Tool-Aufrufe zaehlen zum Token-Limit, Kritiker sieht bei offenen Punkten den Diff. Nur Mock-Server, erfundene Daten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { isFinishClaim, isUserQuestion, resumedTodoList } from '@core/agent'
import { HARNESS_CRITIC_PREFIX, HARNESS_NUDGE, HARNESS_TODO_PREFIX, NUDGE_MAX, TASKS_TOOL, type ChatMessage, type RunEvent, type RunOptions } from '@core/types'
import { criticPrompt } from '@core/review/critic'

let srv: MockServer | null = null
let cwd = ''
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-13c-pr-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const GREEN = 'node -e "process.exit(0)"'

function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w13c-pr-${++n}`, sessionId: 's-13c-pr', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 30, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: GREEN,
    stages: true, autoLearn: false, projectMemory: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await new ForgeAgent().startRun(opts(srv.url, over), (e) => ev.push(e))
  return ev
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
const fatal = (ev: RunEvent[]) => ev.find((e) => e.type === 'error' && e.fatal)
const userMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => (e as { message: ChatMessage }).message.content)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind)
const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const F = (text = ''): MockTurn => ({ content: `## Fertig${text ? `\n${text}` : ''}` })
const todo = (items: { title: string; status?: string }[]): MockTurn => ({ toolCalls: [{ name: TASKS_TOOL, arguments: { todo: true, tasks: items } }] })

describe('Rueckfrage oder Selbstfrage', () => {
  it('Selbstfragen mitten in der Arbeit sind keine Rueckfrage an den Benutzer', () => {
    expect(isUserQuestion('Ich prüfe die Funktion. Warum gibt sie null zurück?')).toBe(false)
    expect(isUserQuestion('Liegt es am Cache oder am Parser?')).toBe(false)
    expect(isUserQuestion('Welche Datei ist betroffen?')).toBe(false)
    expect(isUserQuestion('Was ist ihr Rückgabewert?')).toBe(false)
    expect(isUserQuestion('Sie gibt null zurück?')).toBe(false)
    // echte Rueckfragen bleiben erlaubt (du/Sie, "soll ich")
    expect(isUserQuestion('Möchten Sie, dass ich auch die Tests anpasse?')).toBe(true)
    expect(isUserQuestion('Variante A ist schneller. Oder wollen Sie lieber B?')).toBe(true)
    expect(isUserQuestion('Soll ich weitermachen?')).toBe(true)
    expect(isUserQuestion('Passt das so für dich?')).toBe(true)
    expect(isUserQuestion('Shall I continue?')).toBe(true)
  })

  it('Fortschrittsbericht "### Erledigt" + "### Offen" ist kein Abschluss; "## Fertig" gilt immer', () => {
    expect(isFinishClaim('### Erledigt\n- Parser\n### Offen\n- Tests')).toBe(false)
    expect(isFinishClaim('## Erledigt\n- A\n\n**Nächste Schritte**\n- B')).toBe(false)
    expect(isFinishClaim('### Erledigt\n- alles umgesetzt')).toBe(true)
    expect(isFinishClaim('## Fertig\n- Geändert: a.txt\n### Offene Fragen\n- keine')).toBe(true)
    expect(isFinishClaim('**Fertig** – alles gut')).toBe(true)
  })

  it('Lauf mit Selbstfrage am Ende bekommt einen Hinweis statt still zu enden', async () => {
    const ev = await run([{ content: 'Ich lese a.txt. Welche Zeile fehlt?' }, write('eins\nzwei\ndrei\n'), F()])
    expect(guards(ev, 'nudge')).toHaveLength(1)
    expect(userMsgs(ev)).toContain(HARNESS_NUDGE)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })
})

describe('verify gruen ohne Aenderung ist kein Fortschritt', () => {
  it('Hinweise: verify zwischen den Antworten setzt den Zaehler nicht zurueck (Ende nach NUDGE_MAX statt Schleife)', async () => {
    const t: MockTurn = { content: 'Ich schaue noch einmal nach.' } // Welle 85: angestoßen wird nur eine Ankündigung
    const ev = await run([t, verify, t, verify, t, verify, t])
    expect(fatal(ev)).toBeUndefined() // vorher: Skript leer gelaufen (Schleife), Lauf endete mit Fehler
    expect(guards(ev, 'nudge')).toHaveLength(NUDGE_MAX)
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(7)
  })

  it('offene Punkte: ein Hinweis; verify ohne Aenderung aendert daran nichts -> incomplete open_todos', async () => {
    const ev = await run([todo([{ title: 'Doku ergänzen' }]), F(), verify, F(), verify, F(), verify, F()])
    expect(fatal(ev)).toBeUndefined()
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_TODO_PREFIX))).toHaveLength(1)
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'open_todos', canContinue: true })
    expect(srv!.requests).toHaveLength(4)
  })

  it('verify gruen NACH einer Aenderung setzt die Hinweise weiter zurueck', async () => {
    const t: MockTurn = { content: 'Als Nächstes geht es weiter.' }
    const ev = await run([t, t, t, write('eins\nzwei\ndrei\n'), verify, t, F()])
    expect(guards(ev, 'nudge')).toHaveLength(4)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })
})

describe('"weiter" setzt die offene Todo-Liste fort', () => {
  const history = (todoOk = true): ChatMessage[] => [
    { role: 'user', content: 'Ergänze in a.txt die Zeile drei und notiere es in der Doku.', createdAt: 1 },
    { role: 'assistant', content: '', toolCalls: [{ id: 'call_todo_1', name: TASKS_TOOL, arguments: { todo: true, tasks: [{ title: 'Zeile drei ergänzen', status: 'done' }, { title: 'Doku nachziehen' }] } }], createdAt: 2 },
    { role: 'tool', content: 'Todo-Liste gespeichert (1/2 erledigt)', toolCallId: 'call_todo_1', toolName: TASKS_TOOL, ok: todoOk, createdAt: 3 },
    { role: 'assistant', content: '## Nicht abgeschlossen\nRundenlimit erreicht.', createdAt: 4 }
  ]

  it('resumedTodoList: letzte erfolgreiche Liste seit der urspruenglichen Aufgabe, auch ueber mehrere "weiter"', () => {
    const h = history()
    expect(resumedTodoList(h)?.map((t) => `${t.id}:${t.status}`)).toEqual(['t1:done', 't2:open'])
    const twice: ChatMessage[] = [...h, { role: 'user', content: 'weiter', createdAt: 5, fortsetzt: 'weiter' }, { role: 'assistant', content: 'Ich mache weiter.', createdAt: 6 }]
    expect(resumedTodoList(twice)?.[1].status).toBe('open')
    expect(resumedTodoList(history(false))).toBeNull() // set_tasks fehlgeschlagen
    // alles erledigt -> nichts fortzusetzen
    const done = h.map((m) => (m.toolCalls ? { ...m, toolCalls: [{ ...m.toolCalls[0], arguments: { todo: true, tasks: [{ title: 'A', status: 'done' }] } }] } : m))
    expect(resumedTodoList(done)).toBeNull()
    // Liste gehoert zu einer frueheren Aufgabe (vor der letzten echten Nutzer-Nachricht) -> nicht fortsetzen
    expect(resumedTodoList([...h, { role: 'user', content: 'Benenne b.txt in c.txt um.', createdAt: 7 }])).toBeNull()
  })

  it('"weiter": offener Punkt verhindert den Abschluss, die Liste erscheint wieder; neue Aufgabe beginnt ohne Liste', async () => {
    let ev = await run([F(), todo([{ title: 'Zeile drei ergänzen', status: 'done' }, { title: 'Doku nachziehen', status: 'done' }]), F()], { userInput: 'weiter', fortsetzen: 'weiter', messages: history() }) // Welle 85: der Knopf, nicht das Wort
    const tasks = ev.filter((e) => e.type === 'tasks') as Extract<RunEvent, { type: 'tasks' }>[]
    expect(tasks[0]).toMatchObject({ todo: true })
    expect(tasks[0].tasks.map((t) => t.status)).toEqual(['done', 'open'])
    const rej = userMsgs(ev).filter((c) => c.startsWith(HARNESS_TODO_PREFIX))
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('t2 Doku nachziehen')
    expect(doneEv(ev)?.status).toBe('success')
    await srv!.close()
    ev = await run([write('eins\nzwei\ndrei\n'), F()], { userInput: 'Ergänze in a.txt die Zeile drei.', messages: history() })
    expect(ev.some((e) => e.type === 'tasks')).toBe(false)
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_TODO_PREFIX))).toBe(false)
    expect(doneEv(ev)?.status).toBe('success')
  })
})

describe('abgeschnittene Tool-Aufrufe zaehlen zum Token-Limit', () => {
  it('viermal am Token-Limit abgeschnittenes write_file -> incomplete token_limit statt Schleife bis zum Rundenlimit', async () => {
    const cut: MockTurn = { toolCalls: [{ name: 'write_file', arguments: {}, rawArguments: '{"path":"a.txt","content":"eins\\nzw' }], finishReason: 'length' }
    const ev = await run([cut, cut, cut, cut])
    expect(fatal(ev)).toBeUndefined()
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'token_limit', canContinue: true })
    expect(srv!.requests).toHaveLength(4)
  })
  it('vollstaendiger Aufruf dazwischen (Fortschritt) setzt den Zaehler zurueck', async () => {
    const cut: MockTurn = { toolCalls: [{ name: 'write_file', arguments: {}, rawArguments: '{"path":"a.txt","content":"ei' }], finishReason: 'length' }
    const ev = await run([cut, cut, cut, write('eins\nzwei\ndrei\n'), cut, F()])
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })
})

describe('Kritiker bei offenen Punkten', () => {
  it('sieht die Änderung auch ohne verify ("ohne verify") und nennt die offenen Punkte im Kopf', async () => {
    const ev = await run([
      todo([{ title: 'Kommentar ergänzen' }]),
      write('eins\nzwei\ndrei\n'),
      F(), // offen -> deterministische Ablehnung
      F(), // offen -> Kritiker
      { content: 'KRITIK OK' }
    ], { criticReview: true, userInput: 'Ergänze in a.txt die Zeile drei, ohne verify.' })
    const critic = srv!.requests.find((r) => JSON.stringify(r.body.messages).includes(HARNESS_CRITIC_PREFIX))
    const last = (critic!.body.messages as { content: string }[]).at(-1)!.content
    expect(last).toContain('Todo-Liste offen')
    expect(last).toContain('- a.txt (+1/−0)') // Welle 72: steht noch im Verlauf -> Name statt Diff
    expect(last).not.toContain('kein Diff')
    expect(doneEv(ev)?.status).toBe('success')
  })
  it('criticPrompt: offene Punkte bestimmen den Kopf, ohne Diff steht "keine Dateiänderungen"', () => {
    const p = criticPrompt('Aufgabe', '', [], 1, 2, ['t1 A'])
    expect(p).toContain('keine Dateiänderungen')
    expect(p).not.toContain('verify ist grün')
    expect(criticPrompt('Aufgabe', '--- a\n+++ b', [], 1, 2)).toContain('verify ist grün')
  })
})
