// Welle 21 (Kern): Rueckfragen mit Antwort-Auswahl - Tool ask_user (Schema, Bereinigung, Antwort-Text), Pausieren und Fortsetzen
// im echten Agenten gegen den Mock-Server (Einzel-/Mehrfachauswahl, Sonstiges, Stopp waehrend der Frage, Plan-Modus), KV-Praefix
// (Tool-Liste stabil sortiert, ask_user am Ende), Regel im Systemprompt, App-Kopien gleich. Nur erfundene Testdaten.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { AskAnswer, AskQuestion, RunEvent, RunOptions } from '@core/types'
import {
  ASK_ABORTED, ASK_ANSWER_PREFIX, ASK_UNAVAILABLE, ASK_USER_TOOL, askComplete, askKeyIndex, emptyAskAnswers, formatAskAnswer,
  parseAskQuestions, sanitizeAskAnswers, setAskOther, toggleAskOption
} from '../src/core/ask'
import { ALL_TOOLS, getTool, toOpenAiTools, planRefusal } from '../src/core/tools/registry'
import { buildSystemPrompt } from '../src/core/prompts/system'

const Q_DB = { header: 'Datenbank', question: 'Welche Datenbank soll das erfundene Projekt nutzen?', options: [{ label: 'SQLite', description: 'Eine Datei, ohne Server' }, { label: 'PostgreSQL (empfohlen)', description: 'Server, viele Nutzer' }, { label: 'Sonstiges' }] }
const Q_FX = { header: 'Funktionen', question: 'Welche Funktionen soll die Demo haben?', multiSelect: true, options: [{ label: 'Export' }, { label: 'Suche' }, { label: 'Sortieren' }] }

describe('Welle 21: ask_user - Schema und Bereinigung', () => {
  it('Tool steht am Ende der festen Liste, auch im Plan-Modus, fragt nie nach Erlaubnis', () => {
    // Welle 33: danach nur neue Tools hinten angehaengt (multi_edit ...) - ask_user bleibt direkt hinter find_symbol
    const all = ALL_TOOLS.map((t) => t.name)
    expect(all.indexOf(ASK_USER_TOOL)).toBe(all.indexOf('find_symbol') + 1)
    const def = getTool(ASK_USER_TOOL)!
    expect(def.kind).toBe('read')
    expect(def.noAsk).toBe(true)
    expect(planRefusal(def, {}, def.kind)).toBeNull()
    const p = def.parameters as { required: string[]; properties: { questions: { items: { required: string[]; properties: Record<string, unknown> } } } }
    expect(p.required).toEqual(['questions'])
    expect(p.properties.questions.items.required).toEqual(['header', 'question', 'options'])
    expect(Object.keys(p.properties.questions.items.properties)).toEqual(['header', 'question', 'options', 'multiSelect', 'recommended'])
    expect(def.description).toContain('Sonstiges')
    expect(def.description).toContain('Fragt den Benutzer etwas mit Auswahl')
  })

  it('KV-Praefix: Tool-Liste byte-stabil, alte Reihenfolge davor unveraendert', () => {
    const a = JSON.stringify(toOpenAiTools(ALL_TOOLS))
    const b = JSON.stringify(toOpenAiTools(ALL_TOOLS))
    expect(a).toBe(b)
    const names = ALL_TOOLS.map((t) => t.name)
    expect(names.slice(0, 6)).toEqual(['read_file', 'list_files', 'grep', 'write_file', 'edit_file', 'run_command'])
    expect(names.indexOf('find_symbol')).toBe(names.indexOf(ASK_USER_TOOL) - 1)
    expect(new Set(names).size).toBe(names.length)
  })

  it('Sonstiges vom Modell faellt weg, "(empfohlen)" markiert, Einzel/Mehrfach, Text-Fallback als JSON', () => {
    const qs = parseAskQuestions({ questions: [Q_DB, Q_FX] }) as AskQuestion[]
    expect(qs).toHaveLength(2)
    expect(qs[0].options.map((o) => o.label)).toEqual(['SQLite', 'PostgreSQL'])
    expect(qs[0].recommended).toBe(1)
    expect(qs[0].multiSelect).toBe(false)
    expect(qs[1].multiSelect).toBe(true)
    expect(parseAskQuestions({ questions: JSON.stringify([Q_FX]) })).toHaveLength(1)
    // einzelne Frage direkt in den Argumenten, Empfehlung als Label
    const one = parseAskQuestions({ header: 'Stil', question: 'Welcher Stil?', options: ['Kurz', 'Ausführlich'], recommended: 'Kurz' }) as AskQuestion[]
    expect(one[0].options).toEqual([{ label: 'Kurz' }, { label: 'Ausführlich' }])
    expect(one[0].recommended).toBe(0)
  })

  it('Grenzen: hoechstens 4 Fragen und 4 Optionen, mindestens eine brauchbare Option, Fehlertexte deutsch', () => {
    const many = { questions: Array.from({ length: 6 }, (_, i) => ({ header: `F${i}`, question: `Frage ${i}?`, options: ['a', 'b', 'c', 'd', 'e', 'f'] })) }
    const qs = parseAskQuestions(many) as AskQuestion[]
    expect(qs).toHaveLength(4)
    expect(qs.every((q) => q.options.length === 4)).toBe(true)
    // Welle 74: eine brauchbare Moeglichkeit genuegt (Freitext kommt dazu) - vorher ein roter Schritt mit rohem JSON statt der Frage
    expect((parseAskQuestions({ questions: [{ header: 'x', question: 'Nur eine?', options: ['Ja', 'Sonstiges'] }] }) as AskQuestion[])[0].options).toEqual([{ label: 'Ja' }])
    expect((parseAskQuestions({ questions: [{ header: 'x', question: 'Andere Schreibweise?', choices: ['Ja', 'Nein'] }] }) as AskQuestion[])[0].options).toHaveLength(2)
    expect(parseAskQuestions({ questions: [{ header: 'x', question: 'Nichts brauchbar?', options: ['Sonstiges'] }] })).toMatch(/2–4 Antwort-Möglichkeiten/)
    expect(parseAskQuestions({})).toMatch(/1–4 Fragen/)
    expect(parseAskQuestions({ questions: [{ header: 'x', options: ['a', 'b'] }] })).toMatch(/keinen Fragetext/)
  })

  it('Auswahl, Sonstiges, Vollstaendigkeit, Tastatur, Antwort-Text', () => {
    const qs = parseAskQuestions({ questions: [Q_DB, Q_FX] }) as AskQuestion[]
    let ans = emptyAskAnswers(qs)
    expect(askComplete(qs, ans)).toBe(false)
    ans[0] = toggleAskOption(qs[0], ans[0], 0)
    ans[0] = toggleAskOption(qs[0], ans[0], 1) // Einzelauswahl ersetzt
    expect(ans[0].selected).toEqual([1])
    ans[1] = toggleAskOption(qs[1], ans[1], 2)
    ans[1] = toggleAskOption(qs[1], ans[1], 0)
    ans[1] = setAskOther(qs[1], ans[1], 'auch Drucken')
    expect(ans[1]).toEqual({ selected: [0, 2], other: 'auch Drucken' })
    expect(askComplete(qs, ans)).toBe(true)
    // Einzelauswahl: Freitext ersetzt die gewaehlte Option
    expect(setAskOther(qs[0], ans[0], 'MariaDB')).toEqual({ selected: [], other: 'MariaDB' })
    expect(askKeyIndex('1', qs[0])).toBe(0)
    expect(askKeyIndex('3', qs[0])).toBe(2) // = Sonstiges (2 Optionen)
    expect(askKeyIndex('4', qs[0])).toBeNull()
    expect(askKeyIndex('x', qs[0])).toBeNull()
    const text = formatAskAnswer(qs, ans)
    expect(text).toContain(`${ASK_ANSWER_PREFIX}:`)
    expect(text).toContain('Frage 1 (Datenbank): PostgreSQL')
    expect(text).toContain('Frage 2 (Funktionen): Export, Sortieren; Sonstiges: auch Drucken')
    ans = sanitizeAskAnswers(qs, [{ selected: [9, 0, 1] }, { selected: [2, 2, -1], other: '  ' }])
    expect(ans).toEqual([{ selected: [0] }, { selected: [2] }])
    expect(formatAskAnswer(qs, sanitizeAskAnswers(qs, []))).toContain('keine Angabe')
  })
})

describe('Welle 21: Systemprompt-Regel', () => {
  it('Welle 85: nachfragen nur, wenn ein Irrtum Daten oder viel Arbeit kosten würde - im Text oder über ask_user (ein Text für alle Modi)', () => {
    const sys = buildSystemPrompt('/tmp/erfunden', 'npm test') // Welle 72: ein Text fuer alle Modi
    expect(sys).toContain('Frag nur nach, wenn ein Irrtum Daten oder viel Arbeit kosten würde – im Text oder mit Auswahl über ask_user.')
    expect(sys).not.toContain('Mehrdeutigkeit')
  })
})

describe('Welle 21: App-Kopien bleiben gleich', () => {
  const body = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8').split('\n').filter((l) => !l.startsWith('//') && !l.startsWith('import ')).join('\n')
  it('mobile/src/lib/ask.ts = src/core/ask.ts, mobile/src/lib/ask-cards.ts = renderer ask-cards.ts', () => {
    expect(body('mobile/src/lib/ask.ts')).toBe(body('src/core/ask.ts'))
    expect(body('mobile/src/lib/ask-cards.ts')).toBe(body('src/renderer/src/lib/ask-cards.ts'))
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// Agent gegen den Mock-Server
// ---------------------------------------------------------------------------------------------------------------------------
let srv: MockServer | null = null
let cwd = ''
afterEach(async () => {
  await srv?.close()
  srv = null
  if (cwd) await rm(cwd, { recursive: true, force: true })
  cwd = ''
})

async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ events: RunEvent[]; agent: ForgeAgent; done: Promise<void>; opts: RunOptions }> {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w21-'))
  await writeFile(join(cwd, 'notiz.txt'), 'erfunden\n')
  srv = await startMockServer(script)
  const agent = new ForgeAgent()
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: 'r-w21', sessionId: 's-w21', cwd, mode: 'auto', messages: [], userInput: 'Baue eine erfundene Demo.',
    maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 120, compressThresholdPct: 40, autoVerify: false,
    verifyCommand: 'node -e "process.exit(0)"',
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 }
  }
  const done = agent.startRun(opts, (e) => events.push(e))
  return { events, agent, done, opts }
}
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const toolResult = (ev: RunEvent[]) => ev.find((e) => e.type === 'tool_result' && e.name === ASK_USER_TOOL) as Extract<RunEvent, { type: 'tool_result' }> | undefined
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined

describe('Welle 21: Pausieren und Fortsetzen im Agenten (Mock-Lauf von Ende zu Ende)', () => {
  it('Einzel- und Mehrfachauswahl + Sonstiges: Lauf wartet, Antwort als Tool-Ergebnis, danach normal weiter', async () => {
    let answer: ((a: AskAnswer[] | null) => void) | null = null
    const asked: { askId: string; questions: AskQuestion[] }[] = []
    const { events, done } = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [Q_DB, Q_FX] } }] },
      { content: '## Fertig\n- Geändert: nichts\n- Prüfbefehl: node → grün\n- Ergebnis: erfundene Antwort übernommen.' }
    ], { askUser: (req) => { asked.push(req); return new Promise((r) => { answer = r }) } })
    await until(() => answer !== null)
    // Lauf wartet: noch kein Tool-Ergebnis, Ereignis ask_user mit bereinigten Fragen (ohne "Sonstiges", Empfehlung markiert)
    const ev = events.find((e) => e.type === 'ask_user') as Extract<RunEvent, { type: 'ask_user' }>
    expect(ev.askId).toBe(asked[0].askId)
    expect(ev.questions[0].options.map((o) => o.label)).toEqual(['SQLite', 'PostgreSQL'])
    expect(ev.questions[0].recommended).toBe(1)
    expect(toolResult(events)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 60))
    expect(srv!.requests).toHaveLength(1) // kein weiterer Modellaufruf waehrend der Frage
    answer!([{ selected: [0] }, { selected: [0, 2], other: 'auch Drucken' }])
    await done
    const tr = toolResult(events)!
    expect(tr.ok).toBe(true)
    expect(tr.output).toContain('Frage 1 (Datenbank): SQLite')
    expect(tr.output).toContain('Frage 2 (Funktionen): Export, Sortieren; Sonstiges: auch Drucken')
    // Die Antwort ging als Tool-Nachricht an das Modell
    const msgs = srv!.requests[1].body.messages as { role: string; content: string }[]
    expect(msgs.some((m) => m.role === 'tool' && m.content.includes('Frage 1 (Datenbank): SQLite'))).toBe(true)
    expect(doneEv(events)?.status).toBe('success')
    // ask_user stand in der Tool-Liste jedes Requests an derselben Stelle (am Ende)
    const pos = (r: { body: { tools?: { function: { name: string } }[] } }): number => (r.body.tools ?? []).findIndex((t) => t.function.name === ASK_USER_TOOL)
    for (const r of srv!.requests) expect(pos(r)).toBe(pos(srv!.requests[0]))
    expect(pos(srv!.requests[0])).toBeGreaterThan(0)
  })

  it('Stopp waehrend der Frage: Lauf endet abgebrochen, auch wenn der Host nie antwortet', async () => {
    let asked = false
    const { events, agent, done, opts } = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [Q_DB] } }] },
      { content: 'sollte nicht kommen' }
    ], { askUser: () => { asked = true; return new Promise(() => undefined) } })
    await until(() => asked)
    agent.abort(opts.runId)
    await done
    expect(toolResult(events)?.output ?? ASK_ABORTED).toBe(ASK_ABORTED)
    expect(doneEv(events)?.status).toBe('aborted')
    expect(srv!.requests).toHaveLength(1)
  })

  it('Host beantwortet mit null (Stopp am PC) -> "nicht beantwortet"', async () => {
    const { events, agent, done, opts } = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [Q_DB] } }] },
      { content: 'sollte nicht kommen' }
    ], { askUser: async () => { agent.abort(opts.runId); return null } })
    await done
    expect(toolResult(events)?.output ?? ASK_ABORTED).toBe(ASK_ABORTED)
    expect(doneEv(events)?.status).toBe('aborted')
  })

  it('Plan-Modus: erlaubt; ohne Rueckfrage-Kanal entscheidet das Modell selbst', async () => {
    let n = 0
    const { events, done } = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [Q_DB] } }] },
      { content: '## Plan\n1. erfunden' }
    ], { mode: 'plan', askUser: async () => { n++; return [{ selected: [1] }] } })
    await done
    expect(n).toBe(1)
    expect(toolResult(events)?.output).toContain('Frage 1 (Datenbank): PostgreSQL')
    await srv!.close(); srv = null
    await rm(cwd, { recursive: true, force: true })
    const r2 = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [Q_DB] } }] },
      { content: '## Fertig\n- Geändert: nichts\n- Prüfbefehl: node → grün\n- Ergebnis: erfunden.' }
    ])
    await r2.done
    expect(toolResult(r2.events)?.ok).toBe(false)
    expect(toolResult(r2.events)?.output).toContain(ASK_UNAVAILABLE)
    expect(r2.events.some((e) => e.type === 'ask_user')).toBe(false)
  })

  it('ungueltige Fragen -> Fehlertext an das Modell, kein ask_user-Ereignis', async () => {
    let n = 0
    const { events, done } = await run([
      { toolCalls: [{ name: ASK_USER_TOOL, arguments: { questions: [{ header: 'x', question: 'Ja?', options: [] }] } }] },
      { content: '## Fertig\n- Geändert: nichts\n- Prüfbefehl: node → grün\n- Ergebnis: erfunden.' }
    ], { askUser: async () => { n++; return [] } })
    await done
    expect(n).toBe(0)
    expect(toolResult(events)?.ok).toBe(false)
    expect(toolResult(events)?.output).toMatch(/2–4 Antwort-Möglichkeiten/)
  })
})
