// Welle 12b: Denkweise (Schwierigkeit -> Denkaufwand je Runde, Reflexion nach rot, gleiche Hypothese -> Ansatz wechseln)
// und Notizblock (Tool notes ueber Etappen und Kompression, Anzeige im Aufgaben-Panel). Nur erfundene Testdaten, Modell = Mock-Server.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { ChatMessage, ModelConfig, RunEvent, RunOptions, ToolContext } from '@core/types'
import {
  HARNESS_EFFORT_PREFIX, HARNESS_LOOP_PREFIX, HARNESS_NOTES_PREFIX, HARNESS_REFLECT_PREFIX, HARNESS_STAGE_PREFIX, NOTES_MAX_CHARS,
  NOTES_TOOL, SettingsSchema
} from '@core/types'
import { effortNote, escalateNote, estimateDifficulty } from '@core/prompts/effort'
import { parseReflection, REFLECT_MISSING, REFLECT_REQUEST, sameHypothesis } from '@core/review/reflection'
import { notesBlock, notesTool } from '@core/tools/notes'
import { isHarnessMessage, visibleUserText } from '@core/prompts/harness-display'
import { loopNoteText } from '../src/renderer/src/components/TaskList'

// ---------------------------------------------------------------------------
// Reine Funktionen
// ---------------------------------------------------------------------------
describe('Schwierigkeit schaetzen', () => {
  it('leicht / mittel / schwer aus Absicht, Dateizahl und Umfang', () => {
    expect(estimateDifficulty({ intents: [], files: 0, userInput: 'Ergänze in a.txt die Zeile drei.' }).level).toBe('leicht')
    expect(estimateDifficulty({ intents: ['explain'], files: 1, userInput: 'Erklär mir parser.ts' }).level).toBe('leicht')
    expect(estimateDifficulty({ intents: ['feature'], files: 0, userInput: 'Baue Export als CSV.' }).level).toBe('mittel')
    expect(estimateDifficulty({ intents: ['fix'], files: 2, userInput: 'Fix den Login' }).level).toBe('mittel')
    const hard = estimateDifficulty({ intents: ['fix'], files: 3, userInput: 'Fix den Absturz' })
    expect(hard.level).toBe('schwer')
    expect(hard.reasons).toEqual(['Fehler beheben', '3 Dateien'])
    expect(estimateDifficulty({ intents: ['debug'], files: 0, userInput: 'stürzt ab, debugge das' }).level).toBe('schwer')
    // lange Aufgabe / viele Teilaufgaben zaehlen mit
    expect(estimateDifficulty({ intents: [], files: 0, userInput: 'x'.repeat(600) }).level).toBe('mittel')
    expect(estimateDifficulty({ intents: ['feature'], files: 2, userInput: 'Bitte:\n- Parser\n- Lexer\n- Tests' }).level).toBe('schwer')
  })
  it('Hinweis nur bei leicht/schwer; leicht nennt reasoning_effort low (Welle 13b: kein eigenes Budget mehr)', () => {
    expect(effortNote({ level: 'mittel', reasons: [] })).toBe('')
    expect(effortNote({ level: 'leicht', reasons: ['kleine Aufgabe'] })).toMatch(new RegExp(`^\\${HARNESS_EFFORT_PREFIX}: niedrig \\(Reasoning effort: low\\)`))
    expect(effortNote({ level: 'schwer', reasons: ['Debuggen'] })).toContain('gründlich')
    expect(escalateNote(2)).toContain('xhigh')
  })
})

describe('Reflexion', () => {
  it('liest Hypothese/Beleg/Aenderung (Markdown, Englisch), sonst null', () => {
    expect(parseReflection('**Hypothese:** Zeile drei fehlt\n- **Beleg:** FAIL: drei fehlt\n- **Änderung:** drei anhängen')).toEqual({
      hypothesis: 'Zeile drei fehlt', evidence: 'FAIL: drei fehlt', change: 'drei anhängen'
    })
    expect(parseReflection('Hypothesis: off by one\nEvidence: expected 3 got 2\nChange: use <=')?.change).toBe('use <=')
    expect(parseReflection('Hypothese: x fehlt\nÄnderung: x ergänzen')).toBeNull() // Beleg fehlt
    expect(parseReflection('Ich korrigiere das.')).toBeNull()
  })
  it('gleiche Hypothese erkennt Umformulierungen, nicht andere Ursachen', () => {
    expect(sameHypothesis('Die Zeile drei fehlt in a.txt', 'In a.txt fehlt die Zeile drei')).toBe(true)
    expect(sameHypothesis('Zeile drei fehlt in a.txt', 'Grossschreibung DREI statt drei im Vergleich')).toBe(false)
    expect(sameHypothesis('?', '?')).toBe(true)
  })
})

describe('Tool notes', () => {
  const ctxWith = (store: { t: string } | null): ToolContext => ({
    cwd: '.', commandTimeoutSec: 5, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal,
    ...(store ? { notes: { get: () => store.t, set: (x: string) => { store.t = x } } } : {})
  })
  it('append, set, read, Hoechstlaenge, nicht verfuegbar', async () => {
    const store = { t: '' }
    const ctx = ctxWith(store)
    expect((await notesTool.run({ action: 'read' }, ctx)).output).toBe('Notizblock ist leer.')
    expect((await notesTool.run({ action: 'append', text: '- Build: make' }, ctx)).ok).toBe(true)
    await notesTool.run({ action: 'append', text: '- offen: Tests' }, ctx)
    expect(store.t).toBe('- Build: make\n- offen: Tests')
    expect((await notesTool.run({ action: 'read' }, ctx)).output).toContain('- offen: Tests')
    await notesTool.run({ action: 'set', text: '- nur noch das' }, ctx)
    expect(store.t).toBe('- nur noch das')
    const big = await notesTool.run({ action: 'append', text: 'x'.repeat(NOTES_MAX_CHARS) }, ctx)
    expect(big.ok).toBe(false)
    expect(big.output).toContain('action=set')
    expect(store.t).toBe('- nur noch das')
    expect((await notesTool.run({ action: 'append' }, ctx)).ok).toBe(false)
    expect((await notesTool.run({ action: 'append', text: 'x' }, ctxWith(null))).output).toContain('notes ist aus')
    expect(notesTool.kind).toBe('read') // keine Rueckfrage, aendert keine Projektdateien
    expect(notesBlock('  ', 'x')).toBe('')
    expect(notesBlock('- a', 'aus früheren Etappen')).toBe(`${HARNESS_NOTES_PREFIX} (aus früheren Etappen):\n- a`)
  })
})

describe('Einstellungen und Anzeige', () => {
  it('Standard an', () => {
    const s = SettingsSchema.parse({})
    expect(s.agent.effortHints).toBe(true)
    expect(s.agent.reflection).toBe(true)
    expect(s.agent.notes).toBe(true)
  })
  it('Hinweiszeilen (Notizen: eigener Schritt „Notiert“, test/w74-schritte.test.tsx)', () => {
    expect(loopNoteText('effort', 'Schwierigkeit schwer (Debuggen)')).toBe('Denkweise: Schwierigkeit schwer (Debuggen)')
    expect(loopNoteText('reflection', '')).toContain('Hypothese')
    expect(loopNoteText('hypothesis', 'x fehlt')).toContain('Ansatz wechseln')
  })
})

// ---------------------------------------------------------------------------
// Agent gegen den Mock-Server
// ---------------------------------------------------------------------------
let srv: MockServer
let cwd: string
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-think-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  await rm(cwd, { recursive: true, force: true })
})

const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`

async function run(script: MockTurn[], over: Partial<RunOptions> = {}, model: Partial<ModelConfig> = {}): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const events: RunEvent[] = []
  const opts: RunOptions = {
    runId: `tn-${++n}`, sessionId: 's1', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: VERIFY_DREI,
    stages: false, autoLearn: false, loopGuard: false,
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, ...model }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  return events
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
const msgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const guards = (ev: RunEvent[], kind: string) => ev.filter((e) => e.type === 'loop_guard' && e.kind === kind) as Extract<RunEvent, { type: 'loop_guard' }>[]
const reqMsgs = (i: number) => srv.requests[i].body.messages as { role: string; content: string }[]
// Welle 20: Harness-Hinweise hinter einem Tool-Ergebnis haengen an dessen Text ("\n\n[Harness] …") - der letzte Hinweis zaehlt
const lastContent = (i: number): string => {
  const m = reqMsgs(i).at(-1)
  const c = String(m?.content)
  const k = m?.role === 'tool' ? c.lastIndexOf('\n\n[Harness]') : -1
  return k >= 0 ? c.slice(k + 2) : c
}
const kwargs = (i: number) => srv.requests[i].body.chat_template_kwargs as { enable_thinking?: boolean; reasoning_effort?: string }
const toolOut = (ev: RunEvent[], name: string) => ev.filter((e) => e.type === 'tool_result' && e.name === name).map((e) => (e as { output: string }).output)
/** KV-Cache: Systemprompt, Tool-Liste und reasoning_effort in allen Anfragen byte-identisch. */
function expectStablePrefix(): void {
  const r0 = srv.requests[0].body
  for (const r of srv.requests) {
    expect(JSON.stringify(r.body.messages?.[0])).toBe(JSON.stringify(r0.messages?.[0]))
    expect(JSON.stringify(r.body.tools)).toBe(JSON.stringify(r0.tools))
    expect(r.body.reasoning_effort).toBe(r0.reasoning_effort)
    expect((r.body.chat_template_kwargs as { reasoning_effort?: string }).reasoning_effort).toBe(r0.reasoning_effort)
  }
}

const write = (content: string, extra: Partial<MockTurn> = {}): MockTurn => ({ ...extra, toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
const fertig: MockTurn = { content: '## Fertig\n- Geändert: a.txt' }
const reflect = (h: string): string => `Hypothese: ${h}\nBeleg: FAIL: drei fehlt\nÄnderung: Zeile drei schreiben`

describe('Denkaufwand je Schwierigkeit (Agent)', () => {
  it('leicht: kein eigenes Denk-Budget (Server gibt es vor), reasoning_effort low nur als Hinweis im Harness-Block, Prompt-Anfang stabil', async () => {
    const ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig], { effortHints: true }, { thinking: 'adaptive' })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    for (const r of srv.requests) expect(r.body.reasoning_budget_tokens).toBeUndefined()
    // Template-Schalter bleibt medium (KV-Cache): "low" steht nur im Text
    for (const r of srv.requests) expect((r.body.chat_template_kwargs as { reasoning_effort?: string }).reasoning_effort).toBe('medium')
    const user = msgs(ev).find((m) => m.role === 'user')!
    expect(user.content).toContain(`${HARNESS_EFFORT_PREFIX}: niedrig (Reasoning effort: low)`)
    expect(visibleUserText(user.content)).toBe('Ergänze in a.txt die Zeile drei.')
    expect(String(reqMsgs(0)[0].content)).not.toContain(HARNESS_EFFORT_PREFIX)
    expect(guards(ev, 'effort')[0].detail).toContain('leicht')
    expectStablePrefix()
  })

  it('aus (Standard im Kern) bzw. Nachdenken aus: Budget wie eingestellt, kein Hinweis', async () => {
    let ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig], {}, { thinking: 'adaptive' })
    for (const r of srv.requests) expect(r.body.reasoning_budget_tokens).toBeUndefined() // Server-Vorgabe
    expect(msgs(ev).some((m) => m.content.includes(HARNESS_EFFORT_PREFIX))).toBe(false)
    await srv.close()
    // ausdrueckliches Budget gilt in jeder Runde - auch "leicht" kappt es nicht mehr
    ev = await run([write('eins\nzwei\ndrei\n'), verify, fertig], { effortHints: true }, { thinking: 'off', reasoningBudget: 8192 })
    for (const r of srv.requests) expect(r.body.reasoning_budget_tokens).toBe(8192)
    expect(guards(ev, 'effort')).toHaveLength(0)
  })

  it('2x rot in Folge: xhigh-Hinweis als Nachricht, Nachdenken an, volles Budget - Systemprompt/effort unveraendert', async () => {
    const ev = await run([
      write('eins\nzwo\n'), verify, // rot 1
      write('eins\nzwo\nDREI\n'), verify, // rot 2 -> Eskalation
      write('eins\nzwei\ndrei\n'), verify, fertig
    ], { effortHints: true }, { thinking: 'adaptive' })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv.requests).toHaveLength(7)
    // Anfrage 4 (nach dem 2. Rot): Eskalation als letzte Nachricht, Denken an, Budget nicht mehr gekappt
    expect(lastContent(4)).toBe(escalateNote(2))
    expect(kwargs(4).enable_thinking).toBeUndefined()
    expect(srv.requests[4].body.reasoning_budget_tokens).toBeUndefined() // Server-Vorgabe (Welle 13b)
    // davor: leicht, nach Tool-Ergebnissen ohne Nachdenken (Budget ebenfalls vom Server)
    expect(srv.requests[3].body.reasoning_budget_tokens).toBeUndefined()
    expect(kwargs(3).enable_thinking).toBe(false)
    expect(guards(ev, 'effort').map((g) => g.detail)).toContain('Denkaufwand erhöht: 2× rot in Folge')
    expect(msgs(ev).filter((m) => m.content.startsWith(`${HARNESS_EFFORT_PREFIX} für diese Runde`)).every((m) => isHarnessMessage(m))).toBe(true)
    expectStablePrefix()
  })

  it('schwer (Debuggen): Hinweis "gruendlich" und Nachdenken nach jedem roten verify', async () => {
    await run([write('eins\nzwo\n'), verify, write('eins\nzwei\ndrei\n'), verify, fertig], { effortHints: true, userInput: 'a.txt stürzt ab mit Exception, debugge das.' }, { thinking: 'adaptive' })
    expect(String(reqMsgs(0).find((m) => m.role === 'user')?.content)).toContain(`${HARNESS_EFFORT_PREFIX}: hoch`)
    expect(kwargs(1).enable_thinking).toBe(false) // nach write ok: handeln
    expect(kwargs(2).enable_thinking).toBeUndefined() // nach verify rot: nachdenken
    for (const r of srv.requests) expect(r.body.reasoning_budget_tokens).toBeUndefined()
    expectStablePrefix()
  })
})

describe('Reflexion nach rot (Agent)', () => {
  it('Aenderung ohne Hypothese/Beleg/Aenderung wird einmal zurueckgehalten, mit Reflexion ausgefuehrt', async () => {
    const ev = await run([
      write('eins\nzwo\n'), verify, // rot
      write('eins\nzwei\ndrei\n'), // ohne Reflexion -> zurueckgehalten
      write('eins\nzwei\ndrei\n', { content: reflect('Zeile drei fehlt in a.txt') }),
      verify, fertig
    ], { reflection: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(srv.requests).toHaveLength(6)
    expect(lastContent(2)).toBe(REFLECT_REQUEST) // nach dem roten verify
    expect(toolOut(ev, 'write_file')[1]).toBe(REFLECT_MISSING)
    expect(guards(ev, 'reflection')).toHaveLength(1)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\ndrei\n')
    expect(msgs(ev).filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_REFLECT_PREFIX)).every((m) => isHarnessMessage(m))).toBe(true)
    expectStablePrefix()
  })

  it('nach dem einen Zurueckhalten laeuft die Aenderung auch ohne Reflexion (keine Endlosschleife)', async () => {
    const ev = await run([write('eins\nzwo\n'), verify, write('eins\nzwei\ndrei\n'), write('eins\nzwei\ndrei\n'), verify, fertig], { reflection: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(toolOut(ev, 'write_file').filter((o) => o === REFLECT_MISSING)).toHaveLength(1)
  })

  it('Aenderung in derselben Antwort wie das rote verify wird nicht zurueckgehalten', async () => {
    const ev = await run([
      write('eins\nzwo\n'),
      { toolCalls: [{ name: 'verify', arguments: {} }, { name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] },
      verify, fertig
    ], { reflection: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(toolOut(ev, 'write_file')).not.toContain(REFLECT_MISSING)
  })

  it('gleiche Hypothese nach erneutem Rot -> Hinweis "Ansatz wechseln" (Schleifen-Waechter), Nachdenken an', async () => {
    const ev = await run([
      write('eins\nzwo\n'), verify, // rot 1
      write('eins\nzwei\nDREI\n', { content: reflect('Die Zeile drei fehlt in a.txt') }), verify, // rot 2
      write('eins\nzwei\ndrei\n', { content: reflect('In a.txt fehlt die Zeile drei') }), // gleiche Hypothese
      verify, fertig
    ], { reflection: true }, { thinking: 'adaptive' })
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(guards(ev, 'hypothesis')).toHaveLength(1)
    expect(lastContent(5).startsWith(`${HARNESS_LOOP_PREFIX}: Gleiche Hypothese`)).toBe(true)
    expect(kwargs(5).enable_thinking).toBeUndefined()
    expect(toolOut(ev, 'write_file')).not.toContain(REFLECT_MISSING)
    expectStablePrefix()
  })

  it('aus: keine Aufforderung, nichts zurueckgehalten', async () => {
    const ev = await run([write('eins\nzwo\n'), verify, write('eins\nzwei\ndrei\n'), verify, fertig])
    expect(doneEv(ev)).toMatchObject({ status: 'success', verifyGreen: true })
    expect(msgs(ev).some((m) => m.content.startsWith(HARNESS_REFLECT_PREFIX))).toBe(false)
    expect(srv.requests).toHaveLength(5)
  })
})

describe('Notizblock (Agent)', () => {
  const note = (action: string, text?: string): MockTurn => ({ toolCalls: [{ name: NOTES_TOOL, arguments: text === undefined ? { action } : { action, text } }] })
  const toolNames = (i: number) => (srv.requests[i].body.tools ?? []).map((t) => t.function.name)

  it('Notizblock aus: Tool bleibt in der Liste (Welle 72) und sagt, wo man es einschaltet; notes-Event fuer das Aufgaben-Panel', async () => {
    let ev = await run([note('append', '- Build: node check'), { content: '## Fertig\nnotiert' }], { notes: true })
    expect(toolNames(0)).toContain(NOTES_TOOL)
    expect(ev.filter((e) => e.type === 'notes')).toEqual([{ type: 'notes', runId: `tn-${n}`, text: '- Build: node check' }])
    expect(doneEv(ev).status).toBe('success')
    await srv.close()
    ev = await run([note('append', 'x'), { content: '## Fertig' }])
    expect(toolNames(0)).toContain(NOTES_TOOL)
    expect(toolOut(ev, NOTES_TOOL)[0]).toContain('notes ist aus: Einstellungen → Verhalten')
    expect(ev.some((e) => e.type === 'notes')).toBe(false)
  })

  it('ueberlebt Etappen: Etappe 2 bekommt den Notizblock im Etappen-Hinweis', async () => {
    await writeFile(join(cwd, 'b.txt'), 'b\n')
    const ev = await run([
      { toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'a.txt ergänzen', files: ['a.txt'] }, { title: 'b.txt ergänzen', files: ['b.txt'] }] } }] },
      note('append', '- Fakt: verify prüft nur a.txt auf drei'),
      write('eins\nzwei\ndrei\n'), verify, { content: '## Fertig\nEtappe 1' },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'b\nzwei\n' } }] }, verify, { content: '## Fertig\nEtappe 2' }
    ], { notes: true, stages: true })
    expect(doneEv(ev)).toMatchObject({ status: 'success' })
    // Anfrage 5 = erste Anfrage der Etappe 2: Welle 30 - Verlauf fortgesetzt, Etappen-Hinweis + Notizblock angehaengt
    const stage2 = lastContent(5)
    expect(stage2.startsWith(`${HARNESS_STAGE_PREFIX} 2/2`)).toBe(true)
    expect(stage2).toContain(`${HARNESS_NOTES_PREFIX} (aus früheren Etappen):\n- Fakt: verify prüft nur a.txt auf drei`)
    expect(reqMsgs(5).length).toBeGreaterThan(reqMsgs(4).length) // haengt nur an
    expect(JSON.stringify(reqMsgs(5).slice(0, reqMsgs(4).length))).toBe(JSON.stringify(reqMsgs(4)))
    // Systemprompt der Etappen bleibt in beiden Etappen gleich
    expect(JSON.stringify(reqMsgs(1)[0])).toBe(JSON.stringify(reqMsgs(5)[0]))
    expect(JSON.stringify(srv.requests[1].body.tools)).toBe(JSON.stringify(srv.requests[5].body.tools))
  })

  it('ueberlebt Kompression: nach jeder Kompression genau ein aktueller Notizblock-Hinweis', async () => {
    const ev = await run([note('append', '- A'), note('append', '- B'), { content: '## Fertig' }], { notes: true, compressThresholdPct: 1 }, { contextWindow: 4000 })
    expect(doneEv(ev).status).toBe('success')
    expect(ev.some((e) => e.type === 'compressed')).toBe(true)
    expect(lastContent(1)).toBe(`${HARNESS_NOTES_PREFIX} (nach Kontext-Kompression erneut eingefügt):\n- A`)
    const notesMsgs = reqMsgs(2).filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_NOTES_PREFIX))
    expect(notesMsgs.map((m) => m.content)).toEqual([`${HARNESS_NOTES_PREFIX} (nach Kontext-Kompression erneut eingefügt):\n- A\n- B`])
    expect(notesMsgs.every((m) => isHarnessMessage(m))).toBe(true)
  })
})

describe('KV-Cache mit allen Welle-12b-Schaltern', () => {
  it('drei Nachrichten einer Sitzung (leicht, Debuggen, Wissensfrage): Systemprompt, Tool-Liste und effort byte-identisch', async () => {
    const history: ChatMessage[] = []
    const sys: string[] = []
    const tools: string[] = []
    const effort: string[] = []
    const scripts: [string, MockTurn[]][] = [
      ['Ergänze in a.txt die Zeile drei.', [note2('- a.txt hat zwei Zeilen'), write('eins\nzwei\ndrei\n'), verify, fertig]],
      ['a.txt stürzt ab, debugge das.', [write('eins\nzwo\n'), verify, write('eins\nzwei\ndrei\n', { content: reflect('drei fehlt') }), verify, fertig]],
      ['was ist ein Mutex?', [{ content: 'Ein Mutex ist eine Sperre.' }]]
    ]
    for (const [userInput, script] of scripts) {
      await srv?.close()
      const ev = await run(script, { userInput, messages: [...history], effortHints: true, reflection: true, notes: true }, { thinking: 'adaptive' })
      for (const r of srv.requests) {
        sys.push(JSON.stringify(r.body.messages?.[0]))
        tools.push(JSON.stringify(r.body.tools))
        effort.push(String(r.body.reasoning_effort) + JSON.stringify((r.body.chat_template_kwargs as { reasoning_effort?: string }).reasoning_effort))
      }
      expect(doneEv(ev).status).toBe('success')
      history.push(...msgs(ev)) // Verlauf der Sitzung fortschreiben (wie runs.ts: alle Nachrichten des Laufs)
    }
    expect(new Set(sys).size).toBe(1)
    expect(new Set(tools).size).toBe(1)
    expect(new Set(effort).size).toBe(1)
    expect(sys[0]).not.toContain(HARNESS_EFFORT_PREFIX)
    expect(sys[0]).not.toContain(HARNESS_NOTES_PREFIX)
  })
})

function note2(text: string): MockTurn {
  return { toolCalls: [{ name: NOTES_TOOL, arguments: { action: 'append', text } }] }
}
