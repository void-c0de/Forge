// Welle 13c: "Forge hoert nicht mehr mittendrin auf" - Abschluss-Semantik, offene Punkte, getrennte Zaehler, Harness-Texte,
// Denkstufe bei "weiter", Parser, verify-Zeitlimit, Endgrund, Kontinuitaet, Stichwoerter. Nur Mock-Server und erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX } from '@core/index'
import { isFinishClaim, isUserQuestion, originalTaskFrom, readBudgetNote, stageNote, isRawArgs } from '@core/agent'
import {
  HARNESS_NUDGE, HARNESS_NUDGE_PREFIX, HARNESS_TODO_PREFIX, HARNESS_TOOLCALL_PREFIX, HARNESS_CRITIC_PREFIX, HARNESS_EFFORT_PREFIX, NUDGE_MAX, RUN_END_HEADING,
  REASONING_BUDGET_MESSAGE, SETTINGS_VERSION, SettingsSchema, migrateSettings, DEFAULT_MAX_TOOL_ROUNDS, VERIFY_TIMEOUT, TASKS_TOOL,
  type ChatMessage, type RunEvent, type RunOptions, type RunTask, type ToolContext
} from '@core/types'
import { REFLECT_HELD_FINISH, REFLECT_REQUEST } from '@core/review/reflection'
import { parseToolCallsFromText, hasToolCallMarkup } from '@core/llm/toolcall-parser'
import { ALL_TOOLS } from '@core/index'
import { parseTasks, parseTaskStatus, setTasksTool, openTaskTitles } from '@core/tools/set_tasks'
import { buildSystemPrompt } from '@core/prompts/system'
import { SUMMARY_PREFIX, SUMMARY_TASK_LABEL, SUMMARY_HARNESS_PREFIX, taskTextOf } from '@core/context/compressor'
import { runEndToast } from '@core/run-end'
import { verifyTool } from '@core/tools/verify'

let srv: MockServer | null = null
let cwd = ''
let n = 0

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-13c-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`
const GREEN = 'node -e "process.exit(0)"'

function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w13c-${++n}`, sessionId: 's-13c', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 30, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: VERIFY_DREI,
    stages: true, autoLearn: false, projectMemory: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
async function run(script: MockTurn[], over: Partial<RunOptions> = {}, agent = new ForgeAgent()): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await agent.startRun(opts(srv.url, over), (e) => ev.push(e))
  return ev
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
const msgs = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const userMsgs = (ev: RunEvent[]) => msgs(ev).filter((m) => m.role === 'user').map((m) => m.content)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind) as Extract<RunEvent, { type: 'loop_guard' }>[]
const toolOut = (ev: RunEvent[], name: string) => (ev.filter((e) => e.type === 'tool_result' && e.name === name) as Extract<RunEvent, { type: 'tool_result' }>[]).map((e) => e.output)
const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const F = (text = ''): MockTurn => ({ content: `## Fertig${text ? `\n${text}` : ''}` })
const todo = (items: { title: string; status?: string }[]): MockTurn => ({ toolCalls: [{ name: TASKS_TOOL, arguments: { todo: true, tasks: items } }] })
/** Jede Anfrage: nach assistant mit k tool_calls folgen genau k tool-Nachrichten (gueltiger Verlauf). */
function expectValidHistory(): void {
  for (const req of srv!.requests) {
    const ms = req.body.messages as { role: string; tool_calls?: unknown[] }[]
    for (let i = 0; i < ms.length; i++) {
      const k = ms[i].tool_calls?.length ?? 0
      for (let j = 1; j <= k; j++) expect(ms[i + j]?.role).toBe('tool')
    }
  }
}

describe('Abschluss-Semantik (Punkt 1)', () => {
  it('Text ohne Tool-Call und ohne ## Fertig -> Hinweis statt success; danach Tool-Call und ## Fertig -> success', async () => {
    const ev = await run([{ content: 'Ich schaue mir jetzt a.txt an.' }, write('eins\nzwei\ndrei\n'), F('- Geändert: a.txt')])
    expect(userMsgs(ev).filter((c) => c === HARNESS_NUDGE)).toHaveLength(1)
    expect(guards(ev, 'nudge')).toHaveLength(1)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    // der Hinweis ging als user-Nachricht an das Modell, die Antwort davor ohne Auto-Verify-Aufruf
    expect((srv!.requests[1].body.messages as { role: string; content: string }[]).at(-1)?.content).toBe(HARNESS_NUDGE)
    expect(msgs(ev).find((m) => m.role === 'assistant')?.toolCalls).toBeUndefined()
    expect(srv!.requests).toHaveLength(3)
    expectValidHistory()
  })

  it('auch nach gruenem verify: "Teil 1 erledigt, jetzt Teil 2" beendet NICHT', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, { content: 'Teil 1 ist erledigt. Als Nächstes kommt Teil 2.' }, write('eins\nzwei\ndrei\nvier\n', 'a.txt'), verify, F()])
    expect(guards(ev, 'nudge')).toHaveLength(1)
    expect(doneEv(ev)?.status).toBe('success')
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toContain('vier')
  })

  it('## Fertig beendet den Lauf (eine Anfrage nach der Aenderung, Auto-Verify gruen)', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), F('- Geändert: a.txt\n- Prüfbefehl: node → grün')])
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv!.requests).toHaveLength(2)
    expect(guards(ev, 'nudge')).toHaveLength(0)
  })

  it('eine Rueckfrage an den Benutzer beendet den Lauf (vor der ersten Aenderung)', async () => {
    const ev = await run([{ content: 'Es gibt zwei Möglichkeiten. Soll ich die Zeile oben oder unten einfügen?' }])
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(1)
    expect(guards(ev, 'nudge')).toHaveLength(0)
  })

  it('reine Frage (Absicht Frage/Erklaeren) endet mit der Antwort; Smalltalk und Plan ebenso', async () => {
    let ev = await run([{ content: 'In a.txt stehen zwei Zeilen.' }], { userInput: 'Was steht in a.txt?' })
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(1)
    await srv!.close()
    ev = await run([{ content: 'Hallo! Woran arbeiten wir?' }], { userInput: 'hallo' })
    expect(doneEv(ev)?.status).toBe('success')
    await srv!.close()
    ev = await run([{ content: '1. a.txt lesen\n2. Zeile drei ergänzen' }], { mode: 'plan' })
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(1)
  })

  it('nach abgelehnter Freigabe darf das Modell ohne ## Fertig aufhoeren', async () => {
    const ev = await run([write('x', 'b.txt'), { content: 'Ohne deine Erlaubnis ändere ich nichts.' }], { mode: 'manual', askPermission: async () => false })
    expect(doneEv(ev)?.status).toBe('success')
    expect(guards(ev, 'nudge')).toHaveLength(0)
  })

  it(`hoechstens ${NUDGE_MAX} Hinweise je Lauf, danach gilt die Antwort als Abschlussversuch (ohne Aenderung: success)`, async () => {
    const t: MockTurn = { content: 'Ich schaue noch nach.' } // Welle 85: angestoßen wird nur eine Ankündigung
    const ev = await run([t, t, t, t])
    expect(guards(ev, 'nudge')).toHaveLength(NUDGE_MAX)
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.requests).toHaveLength(NUDGE_MAX + 1)
  })

  it('Hinweis-Zaehler zurueck bei Fortschritt (neue Aenderung)', async () => {
    const t: MockTurn = { content: 'Als Nächstes geht es weiter.' }
    const ev = await run([t, t, t, write('eins\nzwei\ndrei\n'), t, F()])
    // 3 Hinweise vor der Aenderung, danach wieder einer (statt Abschlussversuch)
    expect(guards(ev, 'nudge')).toHaveLength(4)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('leere Antwort: einmal ohne Nachdenken neu; ist auch die leer, endet der Auftrag sichtbar mit „keine Antwort“ (Welle 85: kein Anstoß)', async () => {
    const ev = await run([{ reasoning: 'nur gedacht', content: '' }, { reasoning: 'wieder', content: '' }, write('eins\nzwei\ndrei\n'), F()], { model: { thinking: 'adaptive' } as RunOptions['model'] })
    expect(srv!.requests[1].body.chat_template_kwargs).toMatchObject({ enable_thinking: false })
    expect(srv!.requests).toHaveLength(2)
    expect(guards(ev, 'nudge')).toHaveLength(0)
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'no_answer', canContinue: true })
    expect(msgs(ev).filter((m) => m.role === 'assistant').map((m) => m.content)).toContain('Das Modell hat keine Antwort geliefert. Bitte die Nachricht noch einmal senden.')
  })

  it('Hilfsfunktionen: ## Fertig, Rueckfrage', () => {
    expect(isFinishClaim('## Fertig\n- Geändert: a.txt')).toBe(true)
    expect(isFinishClaim('Text\n### Erledigt')).toBe(true)
    expect(isFinishClaim('**Fertig** – alles gut')).toBe(true)
    expect(isFinishClaim('Fertig ist es noch nicht.')).toBe(false)
    expect(isFinishClaim('## Fertigung der Teile')).toBe(false)
    expect(isUserQuestion('Soll ich die Tests auch anpassen?')).toBe(true)
    expect(isUserQuestion('Möchtest du Variante A oder B?')).toBe(true)
    expect(isUserQuestion('Was ist die Ursache? Ich lese jetzt main.ts.')).toBe(false)
    expect(isUserQuestion('Was ist die Ursache?')).toBe(false) // rhetorisch, nicht an den Benutzer
  })
})

describe('Offene Todos und Notizen (Punkt 2)', () => {
  it('Text ohne Tool-Call bei offenen Todos ergibt einen Hinweis statt success; ## Fertig mit offenen Punkten wird abgelehnt', async () => {
    const ev = await run([
      todo([{ title: 'Zeile drei ergänzen' }, { title: 'Prüfen' }]),
      write('eins\nzwei\ndrei\n'),
      { content: 'Ich prüfe die Zeile noch.' }, // Ankündigung ohne Aufruf -> Hinweis
      F('- Geändert: a.txt'), // offene Punkte -> abgelehnt mit Liste
      todo([{ title: 'Zeile drei ergänzen', status: 'done' }, { title: 'Prüfen', status: 'done' }]),
      F('- Geändert: a.txt')
    ])
    expect(guards(ev, 'nudge')).toHaveLength(1)
    const rej = userMsgs(ev).filter((c) => c.startsWith(HARNESS_TODO_PREFIX))
    expect(rej).toHaveLength(1)
    expect(rej[0]).toContain('t1 Zeile drei ergänzen')
    expect(rej[0]).toContain('t2 Prüfen')
    expect(guards(ev, 'todo')).toHaveLength(1)
    // Todo-Liste ist keine Etappenliste: tasks-Event mit todo=true, kein Etappen-Wechsel
    const tasks = ev.filter((e) => e.type === 'tasks') as Extract<RunEvent, { type: 'tasks' }>[]
    expect(tasks.every((t) => t.todo === true)).toBe(true)
    expect(tasks.at(-1)!.tasks.map((t) => t.status)).toEqual(['done', 'done'])
    expect(userMsgs(ev).some((c) => c.startsWith('[Harness] Etappe'))).toBe(false)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expectValidHistory()
  })

  it('stur offene Punkte ohne Kritiker: EIN Hinweis, dann incomplete mit Grund open_todos und "Weiter" (Welle 85)', async () => {
    const ev = await run([todo([{ title: 'Doku ergänzen' }]), write('eins\nzwei\ndrei\n'), F(), F(), F(), F(), F()])
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_TODO_PREFIX)).length).toBe(1)
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'open_todos', canContinue: true })
    const end = msgs(ev).filter((m) => m.role === 'assistant').at(-1)!
    expect(end.content.startsWith(RUN_END_HEADING)).toBe(true)
    expect(end.content).toContain('Todo-Liste')
    expect(end.content).toContain('Weiter')
  })

  it('Kritiker laeuft auch ohne Diff, wenn offene Todos existieren (zweiter Abschlussversuch)', async () => {
    const ev = await run([
      todo([{ title: 'Erklärung schreiben' }]),
      F('Nichts zu ändern.'), // offen -> deterministische Ablehnung
      F('Wirklich nichts zu ändern.'), // offen -> Kritiker entscheidet
      { content: 'KRITIK OK' } // Antwort des Kritikers
    ], { criticReview: true, userInput: 'Prüfe, ob a.txt passt, und notiere das Ergebnis.' })
    const critic = srv!.requests.find((r) => JSON.stringify(r.body.messages).includes(HARNESS_CRITIC_PREFIX))
    expect(critic).toBeTruthy()
    const last = (critic!.body.messages as { content: string }[]).at(-1)!.content
    expect(last).toContain('Offene Punkte (Todo-Liste/Notizblock)')
    expect(last).toContain('t1 Erklärung schreiben')
    expect(guards(ev, 'critic')).toHaveLength(1)
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('Welle 85: der Notizblock wird nicht mehr nach „TODO“ oder offenen Kästchen durchsucht', async () => {
    const note = (text: string): MockTurn => ({ toolCalls: [{ name: 'notes', arguments: { action: 'set', text } }] })
    const ev = await run([note('- [x] lesen\n- [ ] Zeile drei schreiben\nTODO: Doku'), write('eins\nzwei\ndrei\n'), F()], { notes: true })
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_TODO_PREFIX))).toEqual([])
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('eine Rueckfrage ist trotz offener Punkte erlaubt', async () => {
    const ev = await run([todo([{ title: 'A' }, { title: 'B' }]), { content: 'Soll ich A oder B zuerst machen?' }])
    expect(doneEv(ev)?.status).toBe('success')
    expect(userMsgs(ev).some((c) => c.startsWith(HARNESS_TODO_PREFIX))).toBe(false)
  })

  it('set_tasks: Todo-Liste mit Status, offene Punkte, in Etappen nicht verfuegbar', async () => {
    expect(parseTaskStatus('erledigt')).toBe('done')
    expect(parseTaskStatus('in_progress')).toBe('running')
    expect(parseTaskStatus(undefined)).toBe('open')
    const t = parseTasks([{ title: 'A', status: 'done' }, { title: 'B', status: 'running' }, 'C'], true) as RunTask[]
    expect(t.map((x) => x.status)).toEqual(['done', 'running', 'open'])
    expect(openTaskTitles(t)).toEqual(['t2 B (in Arbeit)', 't3 C'])
    let stored: RunTask[] = []
    const ctx = (todoSink?: ToolContext['todoSink']): ToolContext => ({ cwd: '/p', commandTimeoutSec: 1, maxOutputLines: 10, verifyCommand: null, signal: new AbortController().signal, todoSink })
    const ok = await setTasksTool.run({ todo: true, tasks: [{ title: 'A' }] }, ctx({ set: (x) => (stored = x), get: () => stored }))
    expect(ok.ok).toBe(true)
    expect(ok.output).toContain('[ ] t1: A')
    expect(stored).toHaveLength(1)
    const no = await setTasksTool.run({ todo: true, tasks: [{ title: 'A' }] }, ctx())
    expect(no.ok).toBe(false)
    expect(no.output).toContain('nicht verfügbar')
  })
})

describe('Zaehler getrennt (Punkt 3)', () => {
  it('Token-Limit zaehlt nicht als verify-Ablehnung; erst 4 Abschluesse mit rotem verify -> incomplete verify_red', async () => {
    const cut: MockTurn = { content: 'denke …', finishReason: 'length' }
    const ev = await run([write('eins\n'), cut, cut, F(), F(), F(), F()])
    expect(userMsgs(ev).filter((c) => c.includes('abgeschnitten')).length).toBe(2)
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX) && !c.includes('abgeschnitten')).length).toBe(3)
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'verify_red' })
    expect(srv!.requests).toHaveLength(7)
  })

  it('eine Reflexion (zurueckgehaltene Aenderung) zaehlt nicht als Ablehnung', async () => {
    const ev = await run([
      write('eins\n'), // Aenderung
      verify, // rot -> Reflexion verlangt
      write('eins\nzwei\ndrei\n'), // ohne drei Zeilen -> zurueckgehalten
      F(), // zurueckgehalten -> REFLECT_HELD_FINISH (zaehlt nicht)
      F(), F(), F(), // 3 verify-Ablehnungen
      F() // > 3 -> incomplete
    ], { reflection: true })
    expect(userMsgs(ev).filter((c) => c === REFLECT_HELD_FINISH)).toHaveLength(1)
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(3)
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'verify_red' })
    expect(srv!.requests).toHaveLength(8)
  })

  it('neue Aenderung setzt die verify-Ablehnungen zurueck', async () => {
    const ev = await run([write('eins\n'), F(), F(), F(), write('eins\nzwei\n'), F(), F(), F(), write('eins\nzwei\ndrei\n'), F()])
    expect(userMsgs(ev).filter((c) => c.startsWith(HARNESS_REJECT_PREFIX)).length).toBe(6)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
  })

  it('finish_reason fehlt (Stream ohne regulaeres Ende) wird wie das Token-Limit behandelt', async () => {
    const ev = await run([{ content: 'Ich schreibe jetzt', finishReason: 'none' }, write('eins\nzwei\ndrei\n'), F()])
    expect(userMsgs(ev).some((c) => c.includes('ohne regulären Abschluss'))).toBe(true)
    expect(doneEv(ev)?.status).toBe('success')
  })
})

describe('Harness-Texte verlangen den Tool-Call im selben Schritt (Punkt 4)', () => {
  it('Reflexion, Lese-Budget, Denkbudget-Ende und Systemprompt', () => {
    expect(REFLECT_REQUEST).toContain('im SELBEN Schritt')
    expect(readBudgetNote(8)).toContain('im selben Schritt')
    expect(readBudgetNote(8)).not.toContain('nenne in EINEM Satz')
    expect(REASONING_BUDGET_MESSAGE).toContain('next tool call')
    expect(REASONING_BUDGET_MESSAGE).not.toContain('write the final answer')
    const sys = buildSystemPrompt('/p', 'npm test', '', '', { stages: true })
    expect(sys).toContain('Eine Antwort ohne Werkzeug-Aufruf beendet deinen Zug. Ist noch etwas zu tun, ruf im selben Schritt das nächste Werkzeug auf.')
    expect(sys).toContain('todo=true')
    // KV-Cache: stabil (gleiche Eingaben -> byte-gleich); Welle 72: ein Text fuer alle Modi
    expect(buildSystemPrompt('/p', 'npm test', '', '', { stages: true })).toBe(sys)
    expect(sys).toContain('bei plan änderst du nichts und führst nichts aus')
    expect(stageNote(1, 2, { id: 't1', title: 'A', files: [], status: 'open' }, [])).not.toContain('## Fertig') // Welle 85
  })

  it('KV-Cache: Systemprompt und Tool-Liste bleiben ueber Hinweis-Runden byte-gleich', async () => {
    await run([{ content: 'Ich überlege.' }, write('eins\nzwei\ndrei\n'), F()])
    const first = srv!.requests[0].body
    for (const r of srv!.requests) {
      expect(JSON.stringify((r.body.messages as object[])[0])).toBe(JSON.stringify((first.messages as object[])[0]))
      expect(JSON.stringify(r.body.tools)).toBe(JSON.stringify(first.tools))
    }
    // Verlauf nur angehaengt: jede Anfrage beginnt mit allen Nachrichten der vorigen
    for (let i = 1; i < srv!.requests.length; i++) {
      const prev = srv!.requests[i - 1].body.messages as object[]
      const cur = srv!.requests[i].body.messages as object[]
      expect(JSON.stringify(cur.slice(0, prev.length))).toBe(JSON.stringify(prev))
    }
  })
})

describe('Parser (Punkt 6)', () => {
  it('<tool_call> im Denktext wird ausgefuehrt', async () => {
    const think = '<tool_call>\n<function=write_file>\n<parameter=path>\na.txt\n</parameter>\n<parameter=content>\neins\nzwei\ndrei\n</parameter>\n</function>\n</tool_call>'
    const ev = await run([{ reasoning: `Ich schreibe die Datei.\n${think}`, content: '' }, F()])
    expect(ev.some((e) => e.type === 'tool_call' && e.call.name === 'write_file')).toBe(true)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toContain('drei')
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('unvollstaendiger Tool-Aufruf ergibt einen Hinweis statt Abschluss', async () => {
    const ev = await run([{ content: 'Ich schreibe:\n<tool_call>\n<function=write_file>\n<parameter=path>\na.txt' }, write('eins\nzwei\ndrei\n'), F()])
    const hint = userMsgs(ev).find((c) => c.startsWith(HARNESS_TOOLCALL_PREFIX))
    expect(hint).toBeTruthy()
    expect(hint).toContain('write_file')
    expect(hint).toContain('edit_file')
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('abgeschnittene JSON-Argumente ({_raw}) -> nicht ausgefuehrt, Hinweis "Datei in Teilen schreiben"', async () => {
    const ev = await run([{ toolCalls: [{ name: 'write_file', arguments: {}, rawArguments: '{"path":"a.txt","content":"eins\\nzw' }] }, write('eins\nzwei\ndrei\n'), F()])
    const out = toolOut(ev, 'write_file')[0]
    expect(out.startsWith(HARNESS_TOOLCALL_PREFIX)).toBe(true)
    expect(out).toContain('in Teilen')
    expect(isRawArgs({ _raw: '{"a' })).toBe(true)
    expect(isRawArgs({ path: 'x' })).toBe(false)
    expect(doneEv(ev)?.status).toBe('success')
    expectValidHistory()
  })

  it('nackte <function=...>-Bloecke und JSON-Bloecke werden erkannt (nur bekannte Tools)', () => {
    const bare = parseToolCallsFromText('Los:\n<function=read_file>\n<parameter=path>\na.txt\n</parameter>\n</function>', ALL_TOOLS)
    expect(bare.calls).toHaveLength(1)
    expect(bare.calls[0]).toMatchObject({ name: 'read_file', arguments: { path: 'a.txt' } })
    expect(bare.cleanedContent).toBe('Los:')
    const json = parseToolCallsFromText('```json\n{"name": "grep", "arguments": {"pattern": "drei"}}\n```', ALL_TOOLS)
    expect(json.calls[0]).toMatchObject({ name: 'grep', arguments: { pattern: 'drei' } })
    expect(parseToolCallsFromText('{"name": "unbekannt", "arguments": {}}', ALL_TOOLS).calls).toHaveLength(0)
    expect(parseToolCallsFromText('Beispiel: {"name": "Anna"}', ALL_TOOLS).calls).toHaveLength(0)
    const broken = parseToolCallsFromText('<tool_call>\n<function=x>kaputt</tool_call>', ALL_TOOLS)
    expect(broken.unreadable).toBe(1)
    expect(hasToolCallMarkup('<function=read_file>')).toBe(true)
    expect(hasToolCallMarkup('nur Text')).toBe(false)
  })
})

describe('verify-Zeitlimit (Punkt 7)', () => {
  it('Zeitlimit ist nicht rot: eigener Status, keine Reflexion, Abschluss erlaubt (verifyGreen false)', async () => {
    const SLOW = 'node -e "setTimeout(() => {}, 5000)"'
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, F('- verify: Zeitlimit')], { verifyCommand: SLOW, verifyTimeoutSec: 1, commandTimeoutSec: 30, reflection: true })
    const vr = ev.filter((e) => e.type === 'verify_result') as Extract<RunEvent, { type: 'verify_result' }>[]
    expect(vr).toHaveLength(1)
    expect(vr[0]).toMatchObject({ ok: false, timeout: true })
    expect(vr[0].output.startsWith(VERIFY_TIMEOUT)).toBe(true)
    expect(userMsgs(ev).some((c) => c === REFLECT_REQUEST || c.startsWith(HARNESS_REJECT_PREFIX))).toBe(false)
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: false })
  })

  it('verify-Tool nutzt das eigene Zeitlimit (nicht den Befehls-Timeout)', async () => {
    const ctx: ToolContext = { cwd, commandTimeoutSec: 1, verifyTimeoutSec: 20, maxOutputLines: 20, verifyCommand: 'node -e "setTimeout(() => console.log(\'fertig\'), 1500)"', signal: new AbortController().signal }
    const r = await verifyTool.run({}, ctx)
    expect(r.output.startsWith('VERIFY GRÜN')).toBe(true)
  })

  it('Einstellungen: verify-Zeitlimit 600 s, Rundenlimit 80 (alte 40 werden migriert)', () => {
    const d = SettingsSchema.parse({})
    expect(d.agent.verifyTimeoutSec).toBe(600)
    expect(d.agent.maxToolRounds).toBe(DEFAULT_MAX_TOOL_ROUNDS)
    expect(DEFAULT_MAX_TOOL_ROUNDS).toBe(80)
    expect(SETTINGS_VERSION).toBe(4)
    expect(SettingsSchema.parse(migrateSettings({ settingsVersion: 2, agent: { maxToolRounds: 40 }, model: { temperature: 0.2 } })).agent.maxToolRounds).toBe(80)
    // Version 2: Modellwerte bleiben (Migration der Welle 13b nur fuer Version 1)
    expect(SettingsSchema.parse(migrateSettings({ settingsVersion: 2, model: { temperature: 0.2 } })).model.temperature).toBe(0.2)
    expect(SettingsSchema.parse(migrateSettings({ settingsVersion: 2, agent: { maxToolRounds: 55 } })).agent.maxToolRounds).toBe(55)
  })
})

describe('Endgrund sichtbar (Punkt 8)', () => {
  it('Rundenlimit: Assistant-Nachricht mit Grund, done reason round_limit + canContinue', async () => {
    const r = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    const ev = await run([r, r, r], { maxToolRounds: 3, loopGuard: false })
    const d = doneEv(ev)!
    expect(d).toMatchObject({ status: 'incomplete', reason: 'round_limit', canContinue: true })
    expect(d.finalMessage).toContain('Maximale Modellrunden (3)')
    const end = msgs(ev).filter((m) => m.role === 'assistant').at(-1)!
    expect(end.content.startsWith(RUN_END_HEADING)).toBe(true)
    expect(end.content).toContain('Rundenlimit')
    expect(runEndToast('round_limit')).toBe('Forge hat sehr viele Schritte gebraucht und angehalten.')
    expect(runEndToast(undefined)).toContain('Prüfung')
  })

  it('Token-Limit: Grund token_limit', async () => {
    const cut: MockTurn = { content: 'x', finishReason: 'length' }
    const ev = await run([cut, cut, cut, cut])
    expect(doneEv(ev)).toMatchObject({ status: 'incomplete', reason: 'token_limit', canContinue: true })
  })
})

describe('Kontinuitaet (Punkt 9)', () => {
  it('"weiter": Kritiker bekommt die urspruengliche Aufgabe', async () => {
    const history: ChatMessage[] = [
      { role: 'user', content: 'Ergänze in a.txt die Zeile drei und prüfe sie.\n\n[Harness] Erkannte Stichwörter: x', createdAt: 1 },
      { role: 'assistant', content: `${RUN_END_HEADING}\nDas Rundenlimit ist erreicht.`, createdAt: 2 }
    ]
    expect(originalTaskFrom(history)).toBe('Ergänze in a.txt die Zeile drei und prüfe sie.')
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, F('- Geändert: a.txt'), { content: 'KRITIK OK' }], { userInput: 'weiter', fortsetzen: 'weiter', messages: history, criticReview: true })
    const critic = srv!.requests.find((r) => JSON.stringify(r.body.messages).includes(HARNESS_CRITIC_PREFIX))!
    const prompt = (critic.body.messages as { content: string }[]).at(-1)!.content
    expect(prompt).toContain('Ergänze in a.txt die Zeile drei und prüfe sie.')
    expect(prompt).toContain('(Fortsetzung: weiter)')
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('Etappe gilt nur mit Aenderung als erledigt; ohne Aenderung einmal neu versucht', async () => {
    const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'a.txt ergänzen', files: ['a.txt'] }, { title: 'b.txt anlegen', files: ['b.txt'] }] } }] }
    const ev = await run([
      SET,
      F('Etappe 1 erledigt'), // ohne Aenderung -> zweiter Versuch
      write('eins\nzwei\ndrei\n'), F('Etappe 1'),
      write('b', 'b.txt'), F('Etappe 2')
    ], { verifyCommand: GREEN })
    const hints = userMsgs(ev).filter((c) => c.startsWith('[Harness] Etappe 1/2'))
    expect(hints).toHaveLength(2)
    expect(hints[1]).toContain('Zweiter Versuch')
    expect(hints[1]).toContain('Im ersten Versuch: kein Werkzeug-Aufruf und keine geänderte Datei.')
    const final = (ev.filter((e) => e.type === 'tasks') as Extract<RunEvent, { type: 'tasks' }>[]).at(-1)!.tasks
    expect(final.map((t) => t.status)).toEqual(['done', 'done'])
    expect(doneEv(ev)?.status).toBe('success')
  })

  it('"weiter" bei Etappen: Etappen-Hinweis nennt die urspruengliche Aufgabe', async () => {
    const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'a.txt ergänzen', files: ['a.txt'] }] } }] }
    const history: ChatMessage[] = [{ role: 'user', content: 'Baue Parser, Lexer und Tests.', createdAt: 1 }, { role: 'assistant', content: 'Soll ich anfangen?', createdAt: 2 }]
    await run([SET, write('eins\nzwei\ndrei\n'), F()], { userInput: 'weiter', fortsetzen: 'weiter', messages: history, verifyCommand: GREEN })
    const stageReq = srv!.requests[1].body.messages as { content: string }[]
    expect(stageReq.at(-1)!.content).toContain('Ursprüngliche Aufgabe: Baue Parser, Lexer und Tests.')
  })

  it('Zusammenfassung scheitert -> Rueckfall: nur Tool-Ausgaben kuerzen, Lauf geht weiter', async () => {
    const big = 'x'.repeat(3000)
    const r = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    // Zusammenfassung erst ab mehr als 6 Nachrichten hinter dem Systemprompt: vor Runde 3 (Anfrage 3 = Zusammenfassung)
    // Welle 91: nur noch EIN Aufruf (als Fortsetzung des Verlaufs) - scheitert er, folgt kein zweiter mit eigenem Prompt
    const ev = await run([r, r, { status: 400 }, F('gelesen')], {
      loopGuard: false, compressThresholdPct: 40, verifyCommand: GREEN,
      model: { contextWindow: 1200, maxTokens: 256 } as RunOptions['model'], messages: [{ role: 'user', content: big, createdAt: 1 }, { role: 'assistant', content: 'ok', createdAt: 2 }]
    })
    expect(ev.some((e) => e.type === 'error' && !e.fatal && e.message.includes('Zusammenfassung fehlgeschlagen'))).toBe(true)
    expect(ev.some((e) => e.type === 'compressed' && e.method === 'drop_tool_outputs')).toBe(true)
    expect(doneEv(ev)?.status).toBe('success')
    expect(srv!.remaining()).toBe(0)
  })

  it('Kompression behaelt den Auftrag woertlich und fragt nach erledigt/offen/naechster Schritt', async () => {
    const big = 'x'.repeat(3000)
    const r = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
    // Zusammenfassung 1 vor Runde 3 (Auftrag steht noch im behaltenen Ende), Zusammenfassung 2 vor Runde 4 (Auftrag faellt heraus ->
    // woertlich in der Zusammenfassung)
    const S = (i: number): MockTurn => ({ content: `Ziel: lesen. Erledigt: ${i}x gelesen. Offen: nichts. Nächster Schritt: Abschluss.` })
    await run([r, r, S(1), r, S(2), F('gelesen')], {
      loopGuard: false, compressThresholdPct: 40, verifyCommand: GREEN, userInput: 'Lies a.txt gründlich.',
      model: { contextWindow: 1200, maxTokens: 256 } as RunOptions['model'], messages: [{ role: 'user', content: big, createdAt: 1 }, { role: 'assistant', content: 'ok', createdAt: 2 }]
    })
    // Welle 27 Punkt 14: Zusammenfassung als Fortsetzung des Verlaufs - die Anweisung haengt hinten an (an die letzte Tool-Ausgabe gefaltet)
    const sumReq = srv!.requests.find((x) => JSON.stringify(x.body.messages).includes('Fasse den bisherigen Verlauf'))!
    const p = (sumReq.body.messages as { content: string }[]).at(-1)!.content
    expect(p).toContain(SUMMARY_HARNESS_PREFIX)
    expect(p).toContain('Erledigte Schritte')
    expect(p).toContain('Offene Schritte')
    expect(p).toContain('Nächster Schritt')
    const after = srv!.requests.at(-1)!.body.messages as { role: string; content: string }[]
    const summary = after.find((m) => m.content.startsWith(SUMMARY_PREFIX))!
    expect(summary.content).toContain(`${SUMMARY_TASK_LABEL}\nLies a.txt gründlich.`)
    expect(taskTextOf('Aufgabe\n\n[Anhang: a.txt]\n```\nx\n```')).toBe('Aufgabe')
  })
})

describe('Hilfstexte', () => {
  it('HARNESS_NUDGE nennt die Tatsache (angekündigt, kein Aufruf) und verlangt kein ## Fertig mehr', () => {
    expect(HARNESS_NUDGE.startsWith(HARNESS_NUDGE_PREFIX)).toBe(true)
    expect(HARNESS_NUDGE).toContain('kein Werkzeug aufgerufen')
    expect(HARNESS_NUDGE).not.toContain('## Fertig')
  })
})
