// Welle 14 (Kern): Steuern waehrend des Laufs, Plan -> Umsetzen, Hintergrund-Befehle mit Aufraeumen, dauerhafte Freigaben pro
// Befehlsmuster und Projekt. Nur Mock-Server und erfundene Testdaten; Hintergrund-Prozesse sind kleine node-Skripte.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { originalTaskFrom, resumedTodoList, isSteerMessage, steerMessage, stageNote } from '@core/agent'
import {
  HARNESS_STEER_NOTE, HARNESS_STEER_PREFIX, HARNESS_PLAN_PREFIX, HARNESS_TODO_PREFIX, PLAN_IMPLEMENT_TEXT, TASKS_MAX, TASKS_TOOL, SettingsSchema, DEFAULT_SETTINGS,
  type ChatMessage, type RunEvent, type RunOptions, type SteerMessage, type ToolContext, type CommandRule, type Settings
} from '@core/types'
import { planRefusal, getTool, ALL_TOOLS } from '@core/tools/registry'
import { BackgroundRegistry, killAllBackground, cleanChunk, formatRead } from '@core/tools/background'
import { windowsKillCommand } from '@core/tools/run_command'
import { addCommandRule, commandAllowedByRules, commandMatches, commandOfCall, hasShellChain, patternError, ruleCommandOf, sameProject } from '@core/permissions'
import { parsePlanSteps, planFromMessages, planNote, planTodos, todosFromPlanNote } from '@core/prompts/plan'
import { parseDirectives } from '@core/prompts/directives'
import { localizeSettings } from '@core/paths/map'
import { visibleUserText } from '@core/prompts/harness-display'

let srv: MockServer | null = null
let cwd = ''
let n = 0
const regs: BackgroundRegistry[] = []

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w14-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  for (const r of regs.splice(0)) r.dispose()
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const GREEN = 'node -e "process.exit(0)"'
function opts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w14-${++n}`, sessionId: 's-w14', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: GREEN,
    stages: true, autoLearn: false, projectMemory: false, ...over,
    model: { baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...(over.model ?? {}) }
  }
}
async function run(script: MockTurn[], over: Partial<RunOptions> = {}, onEv?: (e: RunEvent) => void, agent = new ForgeAgent()): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  await agent.startRun(opts(srv.url, over), (e) => { ev.push(e); onEv?.(e) })
  return ev
}
const doneEv = (ev: RunEvent[]) => ev.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
const msgs = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const write = (content: string, path = 'a.txt'): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path, content } }] })
const F = (text = ''): MockTurn => ({ content: `## Fertig${text ? `\n${text}` : ''}` })
/** Steuer-Quelle wie runs.ts: Nachrichten in eine Liste legen, der Agent entnimmt sie. */
function steerQueue(): { src: NonNullable<RunOptions['steer']>; push: (text: string) => void; taken: number } {
  const q: SteerMessage[] = []
  const o = {
    taken: 0,
    push: (text: string) => { q.push({ id: `st${q.length + o.taken + 1}`, text }) },
    src: { pending: () => q.length > 0, take: () => { const l = q.splice(0); o.taken += l.length; return l } }
  }
  return o
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 20))
  }
}
/** Langlaufender erfundener "Dev-Server": meldet sich, sagt nach 200 ms "bereit" und tickt dann weiter. */
const SERVER = `node -e "console.log('starte erfundenen Server');setTimeout(()=>console.log('bereit auf Port 0'),200);setInterval(()=>console.log('tick'),150)"`

// ---------------------------------------------------------------------------
describe('Steuern waehrend des Laufs (Punkt 1)', () => {
  it('Nachricht waehrend einer Tool-Runde wird vor der naechsten Runde eingespeist - der Lauf bricht nicht ab', async () => {
    const st = steerQueue()
    const ev = await run([write('eins\nzwei\ndrei\n'), write('b', 'b.txt'), F('- Geändert: a.txt, b.txt')], { steer: st.src }, (e) => {
      if (e.type === 'tool_result' && e.name === 'write_file' && st.taken === 0) st.push('Lege bitte auch b.txt an.')
    })
    expect(doneEv(ev)?.status).toBe('success')
    expect(ev.some((e) => e.type === 'done' && e.status === 'aborted')).toBe(false)
    // Request 2 enthaelt die Nachricht als Nutzer-Nachricht hinter dem Tool-Ergebnis (nur angehaengt -> KV-Cache bleibt)
    const req2 = srv!.requests[1].body.messages as { role: string; content: string }[]
    const last = req2.at(-1)!
    expect(last.role).toBe('user')
    expect(last.content).toBe(`Lege bitte auch b.txt an.\n\n${HARNESS_STEER_NOTE}`)
    expect(req2.at(-2)!.role).toBe('tool')
    const req1 = srv!.requests[0].body.messages as unknown[]
    expect(req2.slice(0, req1.length)).toEqual(req1) // Request 1 ist exaktes Praefix von Request 2
    const inj = ev.filter((e) => e.type === 'steer') as Extract<RunEvent, { type: 'steer' }>[]
    expect(inj).toEqual([{ type: 'steer', runId: inj[0].runId, id: 'st1', text: 'Lege bitte auch b.txt an.', state: 'injected' }])
    // sichtbar bleibt nur der Text des Benutzers
    const steerMsg = msgs(ev).find((m) => isSteerMessage(m.content))!
    expect(visibleUserText(steerMsg.content)).toBe('Lege bitte auch b.txt an.')
  })

  it('Antwort "## Fertig", waehrend eine Nachricht wartet -> kein Abschluss, erst einspeisen, dann weiter', async () => {
    const st = steerQueue()
    const ev = await run([{ content: '## Fertig\n- nichts zu tun' }, F('- auch die Rückfrage beachtet')], { steer: st.src, userInput: 'Prüfe kurz a.txt.' }, (e) => {
      if (e.type === 'token' && st.taken === 0 && !st.src.pending()) st.push('Und schau dir auch die Zeile zwei an.')
    })
    expect(srv!.requests).toHaveLength(2)
    expect(doneEv(ev)?.status).toBe('success')
    expect(doneEv(ev)?.finalMessage).toContain('Rückfrage beachtet')
    const req2 = srv!.requests[1].body.messages as { role: string; content: string }[]
    expect(req2.at(-2)!.role).toBe('assistant')
    expect(req2.at(-1)!.content.startsWith('Und schau dir auch die Zeile zwei an.')).toBe(true)
  })

  it('Steuer-Nachricht ist keine eigene Aufgabe ("weiter" findet die urspruengliche); Etappen bekommen sie mit', () => {
    const history: ChatMessage[] = [
      { role: 'user', content: 'Baue den erfundenen Parser.', createdAt: 1 },
      { role: 'assistant', content: '', createdAt: 2 },
      steerMessage({ id: 'x', text: 'Nimm bitte Tabs statt Leerzeichen.' })
    ]
    expect(isSteerMessage(history[2].content)).toBe(true)
    expect(history[2].content).toContain(HARNESS_STEER_PREFIX)
    expect(originalTaskFrom(history)).toBe('Baue den erfundenen Parser.')
    const note = stageNote(1, 2, { id: 't1', title: 'Parser', files: [], status: 'open' }, [], { steer: ['Tabs statt Leerzeichen'] })
    expect(note).toContain('Hinweise des Benutzers während des Laufs: Tabs statt Leerzeichen.')
  })
})

// ---------------------------------------------------------------------------
describe('Plan -> Umsetzen (Punkt 2)', () => {
  const PLAN = '## Plan\n\n1. `a.txt` lesen\n2. Zeile **drei** ergänzen\n3. verify ausführen\n\n```sh\n1. kein Schritt (Code)\n```'

  it('Schritte aus dem Plan: nummeriert, Checkboxen, Ueberschriften, Code-Bloecke uebersprungen, hoechstens TASKS_MAX', () => {
    expect(parsePlanSteps(PLAN)).toEqual(['a.txt lesen', 'Zeile drei ergänzen', 'verify ausführen'])
    expect(parsePlanSteps('- [ ] Datei anlegen\n- [x] Test schreiben')).toEqual(['Datei anlegen', 'Test schreiben'])
    expect(parsePlanSteps('### Schritt 1: Lesen\nText\n### Schritt 2: Schreiben')).toEqual(['Lesen', 'Schreiben'])
    expect(parsePlanSteps('Kein Plan, nur Text.')).toEqual([])
    const long = parsePlanSteps(Array.from({ length: 15 }, (_, i) => `${i + 1}. Schritt ${i + 1}`).join('\n'))
    expect(long).toHaveLength(TASKS_MAX)
    expect(long.at(-1)).toContain('Restliche Schritte 12–15')
    expect(planFromMessages([{ role: 'user', content: 'plane' }, { role: 'assistant', content: PLAN }])).toBe(PLAN.trim())
    expect(planFromMessages([{ role: 'assistant', content: PLAN }, { role: 'user', content: 'neue Frage' }])).toBe('')
    // der Knopf-Text loest kein Stichwort "Plan" aus (sonst bekaeme das Modell einen Plan-Hinweis)
    expect(parseDirectives(PLAN_IMPLEMENT_TEXT)).toEqual({ labels: [] })
  })

  it('"Umsetzen": Todo-Liste aus dem Plan, "## Fertig" mit offenen Punkten abgelehnt, nach Abhaken success', async () => {
    const tasks = planTodos(parsePlanSteps(PLAN))
    const done = tasks.map((t) => ({ title: t.title, status: 'done' }))
    const ev = await run([F('zu früh'), write('eins\nzwei\ndrei\n'), { toolCalls: [{ name: TASKS_TOOL, arguments: { todo: true, tasks: done } }] }, F('- Geändert: a.txt')], { userInput: PLAN_IMPLEMENT_TEXT, planText: PLAN })
    expect(doneEv(ev)?.status).toBe('success')
    const first = ev.find((e) => e.type === 'tasks') as Extract<RunEvent, { type: 'tasks' }>
    expect(first.todo).toBe(true)
    expect(first.tasks.map((t) => t.title)).toEqual(['a.txt lesen', 'Zeile drei ergänzen', 'verify ausführen'])
    const user = msgs(ev)[0]
    expect(user.content).toContain(HARNESS_PLAN_PREFIX)
    expect(user.content).toContain('- t2: Zeile drei ergänzen')
    expect(visibleUserText(user.content)).toBe(PLAN_IMPLEMENT_TEXT)
    expect(msgs(ev).some((m) => m.role === 'user' && m.content.startsWith(HARNESS_TODO_PREFIX))).toBe(true)
  })

  it('"weiter" nach unterbrochenem Umsetzen: die Todo-Liste aus dem Plan-Hinweis gilt weiter', () => {
    const tasks = planTodos(['Lesen', 'Schreiben'])
    const history: ChatMessage[] = [
      { role: 'user', content: `${PLAN_IMPLEMENT_TEXT}\n\n${planNote(tasks)}`, createdAt: 1 },
      { role: 'assistant', content: '## Nicht abgeschlossen\nRundenlimit', createdAt: 2 }
    ]
    expect(todosFromPlanNote(history[0].content)?.map((t) => t.title)).toEqual(['Lesen', 'Schreiben'])
    expect(resumedTodoList(history)?.map((t) => `${t.id} ${t.status}`)).toEqual(['t1 open', 't2 open'])
  })
})

// ---------------------------------------------------------------------------
describe('Hintergrund-Befehle (Punkt 3)', () => {
  const ctx = (bg?: BackgroundRegistry): ToolContext => ({ cwd, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: null, signal: new AbortController().signal, background: bg })
  const reg = (o: ConstructorParameters<typeof BackgroundRegistry>[0] = {}): BackgroundRegistry => { const r = new BackgroundRegistry(o); regs.push(r); return r }

  it('run_background startet, wartet auf "bereit", read_output liest nur Neues, stop_process beendet samt Kindern', async () => {
    const bg = reg()
    const r = await getTool('run_background')!.run({ command: SERVER, wait_for: 'bereit' }, ctx(bg))
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Hintergrund-Prozess bg1 gestartet')
    expect(r.output).toContain('„bereit“ in der Ausgabe gefunden.')
    expect(r.output).toContain('starte erfundenen Server')
    const pid = bg.list()[0].pid!
    expect(alive(pid)).toBe(true)
    const r2 = await getTool('read_output')!.run({ id: 'bg1', wait_sec: 1 }, ctx(bg))
    expect(r2.ok).toBe(true)
    expect(r2.output).toContain('tick')
    expect(r2.output.split('Neue Ausgabe:')[1]).not.toContain('starte erfundenen Server') // inkrementell: schon Gelesenes kommt nicht noch einmal
    const r3 = await getTool('stop_process')!.run({ id: 'bg1' }, ctx(bg))
    expect(r3.output).toContain('bg1 beendet.')
    expect(bg.list()[0].running).toBe(false)
    await until(() => !alive(pid))
    const again = await getTool('stop_process')!.run({ id: 'bg1' }, ctx(bg))
    expect(again.output).toContain('war schon beendet')
  })

  it('Puffer begrenzt (aeltere Ausgabe verworfen und gemeldet), Exit-Code, unbekannte id, Hoechstzahl', async () => {
    const bg = reg({ bufferChars: 200, maxProcs: 1 })
    // process.exitCode statt process.exit(): process.exit verwirft unter POSIX noch nicht geschriebene Pipe-Ausgabe (Test war wackelig)
    const info = bg.start(`node -e "for(let i=0;i<200;i++)console.log('zeile '+i);process.exitCode=3"`, cwd)
    const r = await bg.read(info.id, { waitSec: 10 })
    expect(r.info.running).toBe(false)
    expect(r.info.exitCode).toBe(3)
    expect(r.dropped).toBeGreaterThan(0)
    expect(r.output.length).toBeLessThanOrEqual(200)
    expect(r.output).toContain('zeile 199')
    expect(formatRead(r, { maxOutputLines: 60 })).toMatch(/Zeichen ältere Ausgabe verworfen/)
    expect(formatRead(r, { maxOutputLines: 60 })).toContain('beendet mit exit 3')
    const out = await getTool('read_output')!.run({ id: 'bg9' }, ctx(bg))
    expect(out.ok).toBe(false)
    expect(out.output).toContain('Unbekannter Hintergrund-Prozess „bg9“')
    bg.start(SERVER, cwd)
    expect(() => bg.start(SERVER, cwd)).toThrow(/Höchstens 1 Hintergrund-Prozesse/)
    const viaTool = await getTool('run_background')!.run({ command: 'node -e "process.exit(2)"', wait_sec: 0 }, ctx(bg))
    expect(viaTool.ok).toBe(false)
    expect(viaTool.output).toContain('Höchstens 1')
    expect(await getTool('run_background')!.run({ command: 'x' }, ctx())).toMatchObject({ ok: false })
  })

  it('Farbcodes und Fortschrittsbalken (\\r) werden lesbar; Windows beendet mit taskkill /t /f', () => {
    expect(cleanChunk('\x1b[32mgrün\x1b[0m\r\n10%\r20%\n')).toBe('grün\n10%\n20%\n')
    expect(windowsKillCommand(1234)).toEqual({ file: 'taskkill', args: ['/pid', '1234', '/t', '/f'] })
  })

  it('Laufende: der Agent beendet alle Hintergrund-Prozesse und meldet es; Forge-Ende beendet alle Listen', async () => {
    const ev = await run([{ toolCalls: [{ name: 'run_background', arguments: { command: SERVER, wait_sec: 0 } }] }, { content: 'Der erfundene Server läuft.' }], { userInput: 'Starte den Dev-Server und sag Bescheid?' })
    const out = (ev.find((e) => e.type === 'tool_result' && e.name === 'run_background') as Extract<RunEvent, { type: 'tool_result' }>).output
    const pid = Number(/PID (\d+)/.exec(out)![1])
    expect(doneEv(ev)?.status).toBe('success')
    const note = ev.findIndex((e) => e.type === 'error' && /Hintergrund-Prozesse am Auftragsende beendet: bg1/.test(e.message))
    expect(note).toBeGreaterThan(-1)
    expect(note).toBeLessThan(ev.findIndex((e) => e.type === 'done')) // vor dem Laufende gemeldet
    await until(() => !alive(pid))
    // Beenden von Forge: alle noch lebenden Listen
    const bg = reg()
    const i1 = bg.start(SERVER, cwd)
    expect(killAllBackground()).toBeGreaterThanOrEqual(1)
    await until(() => !alive(i1.pid!))
  })

  it('Abbruch des Laufs beendet den Hintergrund-Prozess ebenfalls', async () => {
    const agent = new ForgeAgent()
    let pid = 0
    const ev = await run([{ toolCalls: [{ name: 'run_background', arguments: { command: SERVER, wait_sec: 0 } }] }, { content: 'x', delayMs: 3000 }], {}, (e) => {
      if (e.type === 'tool_result' && e.name === 'run_background') { pid = Number(/PID (\d+)/.exec(e.output)![1]); setTimeout(() => agent.abort(e.runId), 50) }
    }, agent)
    expect(doneEv(ev)?.status).toBe('aborted')
    await until(() => !alive(pid))
  })

  it('Tool-Liste: feste Reihenfolge hinter run_command, im Plan-Modus gesperrt; read_output/stop_process fragen nie', async () => {
    const names = ALL_TOOLS.map((t) => t.name)
    expect(names.slice(names.indexOf('run_command'), names.indexOf('run_command') + 4)).toEqual(['run_command', 'run_background', 'read_output', 'stop_process'])
    for (const x of ['run_background', 'read_output', 'stop_process']) expect(planRefusal(getTool(x)!, {}, 'exec')).toContain('Gesperrt')
    expect(getTool('read_output')?.noAsk).toBe(true)
    expect(getTool('stop_process')?.noAsk).toBe(true)
    const asked: string[] = []
    const ev = await run([
      { toolCalls: [{ name: 'run_background', arguments: { command: SERVER, wait_sec: 0 } }] },
      { toolCalls: [{ name: 'read_output', arguments: { id: 'bg1' } }, { name: 'stop_process', arguments: { id: 'bg1' } }] },
      { content: 'Fertig geprüft?' }
    ], { mode: 'manual', userInput: 'Läuft der Server?', askPermission: async (c) => { asked.push(c.name); return true } })
    expect(asked).toEqual(['run_background'])
    expect(doneEv(ev)?.status).toBe('success')
  })
})

// ---------------------------------------------------------------------------
describe('Dauerhafte Freigaben pro Befehlsmuster und Projekt (Punkt 4)', () => {
  it('Muster: genau, mit *, keine Verkettung ueber *', () => {
    expect(commandMatches('npm test', 'npm  test ')).toBe(true)
    expect(commandMatches('npm test', 'npm test -- --watch')).toBe(false)
    expect(commandMatches('npm run *', 'npm run build')).toBe(true)
    expect(commandMatches('npm run *', 'npm run build && rm -rf x')).toBe(false)
    expect(commandMatches('npm run *', 'npm run x; rm a')).toBe(false)
    expect(commandMatches('npm run *', 'npm run $(rm a)')).toBe(false)
    expect(commandMatches('npm run build && npm test', 'npm run build && npm test')).toBe(true) // genau eingetragen: erlaubt
    expect(commandMatches('echo a.b', 'echo axb')).toBe(false) // . ist kein Regex-Platzhalter
    expect(hasShellChain('a | b')).toBe(true)
    expect(commandOfCall({ name: 'run_command', arguments: { command: ' npm   test ' } })).toBe('npm test')
    expect(commandOfCall({ name: 'run_background', arguments: { command: 'npm run dev' } })).toBe('npm run dev')
    expect(commandOfCall({ name: 'verify', arguments: { target: 'npm test -- a' } })).toBe('npm test -- a')
    expect(commandOfCall({ name: 'verify', arguments: {} })).toBeNull()
    expect(commandOfCall({ name: 'write_file', arguments: { path: 'a' } })).toBeNull()
  })

  it('Regeln je Projekt (Windows ohne Gross/Klein), Dubletten, Einstellungen reparieren kaputte Eintraege', () => {
    let rules: CommandRule[] = addCommandRule([], 'C:\\Projekte\\Erfunden', 'npm test', 5, 'r1')
    rules = addCommandRule(rules, 'C:\\Projekte\\Erfunden', 'npm   test', 6)
    expect(rules).toHaveLength(1)
    expect(commandAllowedByRules(rules, 'c:/projekte/erfunden/', 'npm test')).toBe(true)
    expect(commandAllowedByRules(rules, 'C:\\Projekte\\Anderes', 'npm test')).toBe(false)
    expect(sameProject('/home/a/Proj', '/home/a/proj')).toBe(false) // Linux: Gross/Klein zaehlt
    expect(() => addCommandRule(rules, 'C:\\P', '  ')).toThrow('Leeres Befehlsmuster.')
    const s = SettingsSchema.parse({ agent: { commandRules: [{ cwd: '/p', pattern: 'npm test', createdAt: 1, id: 'a' }, { cwd: 5, pattern: 7 }] } })
    expect(s.agent.commandRules[0]).toEqual({ id: 'a', cwd: '/p', pattern: 'npm test', createdAt: 1 })
    expect(s.agent.commandRules[1].pattern).toBe('') // repariert statt die Einstellungen zu verwerfen
    expect(commandAllowedByRules(s.agent.commandRules, '/p', '')).toBe(false)
    expect(SettingsSchema.parse({}).agent.commandRules).toEqual([])
  })

  it('Dual-Boot: Freigaben folgen der Pfad-Zuordnung', () => {
    const raw = structuredClone(DEFAULT_SETTINGS) as Settings
    raw.data = { pathMap: [{ windows: 'C:\\', linux: '/mnt/c' }], perOs: {} }
    raw.agent.commandRules = [{ id: 'r1', cwd: 'C:\\Projekte\\Erfunden', pattern: 'npm test', createdAt: 1 }]
    const loc = localizeSettings(raw, 'linux')
    expect(loc.agent.commandRules![0].cwd).toBe('/mnt/c/Projekte/Erfunden')
  })

  // Welle 88: „node --version“ zeigt nur an und fragt nie (test/w88-fragen) - der „andere Befehl“ ist darum einer, der etwas ausfuehrt
  it('Agent (Manuell): erlaubter Befehl laeuft ohne Rueckfrage, anderer und verketteter Befehl fragen weiter', async () => {
    const asked: string[] = []
    const rules = addCommandRule([], cwd, 'node -e *')
    const ev = await run([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "console.log(1)"' } }] },
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -p 1' } }] },
      { toolCalls: [{ name: 'run_command', arguments: { command: 'node -e "1" && node -e "2"' } }] },
      { content: 'Erledigt?' }
    ], {
      mode: 'manual', userInput: 'Was gibt node aus?',
      askPermission: async (c) => { asked.push(String(c.arguments.command)); return false },
      commandAllowed: (c) => commandAllowedByRules(rules, cwd, c)
    })
    expect(asked).toEqual(['node -p 1', 'node -e "1" && node -e "2"'])
    const perm = ev.filter((e) => e.type === 'permission_request') as Extract<RunEvent, { type: 'permission_request' }>[]
    expect(perm.map((p) => p.call.arguments.command)).toEqual(['node -p 1', 'node -e "1" && node -e "2"'])
    expect(ev.some((e) => e.type === 'tool_result' && e.name === 'run_command' && e.ok)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Pruefung Welle 14 (adversarial): gefundene Fehler mit erfundenen Daten festgehalten
describe('Pruefung Welle 14', () => {
  it('Freigaben: Zeilenumbruch ist eine Verkettung (kein Freibrief ueber *), Muster beginnt nie mit *', () => {
    const rules = addCommandRule([], '/p', 'npm run *')
    // vorher: "npm run build<Umbruch>rm -rf x" wurde zu "npm run build rm -rf x" und passte auf "npm run *"
    expect(commandMatches('npm run *', 'npm run build\nrm -rf erfunden')).toBe(false)
    expect(commandMatches('npm run *', 'npm run build\r\nrm -rf erfunden')).toBe(false)
    expect(commandAllowedByRules(rules, '/p', 'npm run build\nrm -rf erfunden')).toBe(false)
    expect(commandOfCall({ name: 'run_command', arguments: { command: 'npm run build\nrm -rf erfunden' } })).toBeNull()
    expect(commandOfCall({ name: 'run_background', arguments: { command: 'npm run dev\r\nnode x.js' } })).toBeNull()
    expect(commandOfCall({ name: 'run_command', arguments: { command: '  npm\trun   build  ' } })).toBe('npm run build')
    expect(commandMatches('npm run *', 'npm run  build')).toBe(true)
    // "*" bzw. "* test" gaebe jedes Programm frei
    expect(commandMatches('*', 'rm -rf erfunden')).toBe(false)
    expect(commandMatches('* test', 'rm erfunden test')).toBe(false)
    expect(commandMatches('*', '*')).toBe(true) // genau gleich bleibt genau gleich
    expect(() => addCommandRule([], '/p', '*')).toThrow(/nicht mit \*/)
    expect(() => addCommandRule([], '/p', '* --version')).toThrow(/nicht mit \*/)
    expect(patternError('npm test')).toBeNull()
    expect(patternError('a\nb')).toMatch(/eine Zeile/)
    expect(patternError(' ')).toBe('Leeres Befehlsmuster.')
    // zu lange Befehle: kein Angebot "Immer erlauben" (die Einstellungen kuerzen Muster > 500 Zeichen sonst still weg)
    const long = `node -e "${'x'.repeat(600)}"`
    expect(patternError(long)).toMatch(/zu lang/)
    expect(() => addCommandRule([], '/p', long)).toThrow(/zu lang/)
    expect(ruleCommandOf({ name: 'run_command', arguments: { command: long } })).toBeNull()
    expect(ruleCommandOf({ name: 'run_command', arguments: { command: 'npm test' } })).toBe('npm test')
    expect(ruleCommandOf({ name: 'run_command', arguments: { command: 'a\nb' } })).toBeNull()
  })

  it('Agent (Manuell): mehrzeiliger Befehl fragt trotz Regel "node -e *"', async () => {
    const asked: string[] = []
    const rules = addCommandRule([], cwd, 'node -e *')
    const multi = 'node -e "1"\nnode -e "process.exit(0)"'
    await run([{ toolCalls: [{ name: 'run_command', arguments: { command: multi } }] }, { content: 'Erledigt?' }], {
      mode: 'manual', userInput: 'Was gibt node aus?',
      askPermission: async (c) => { asked.push(String(c.arguments.command)); return false },
      commandAllowed: (c) => commandAllowedByRules(rules, cwd, c)
    })
    expect(asked).toEqual([multi])
  })

  it('Plan: eingerueckte Unterpunkte sind keine eigenen Schritte', () => {
    const plan = '1. **Lesen** der Datei `a.ts`\n2. Ändern\n   1. Unterpunkt A\n   2. Unterpunkt B\n3. Testen'
    expect(parsePlanSteps(plan)).toEqual(['Lesen der Datei a.ts', 'Ändern', 'Testen'])
    expect(parsePlanSteps('- [ ] Anlegen\n   - [ ] Detail\n- [ ] Prüfen')).toEqual(['Anlegen', 'Prüfen'])
    expect(parsePlanSteps('  1. eingerückt eins\n  2. eingerückt zwei')).toEqual(['eingerückt eins', 'eingerückt zwei'])
  })

  it('"weiter" nach "Umsetzen": Kritiker/Etappen bekommen die Schritte des Plans als Aufgabe', () => {
    const tasks = planTodos(['Lesen', 'Schreiben'])
    const history: ChatMessage[] = [
      { role: 'user', content: `${PLAN_IMPLEMENT_TEXT}\n\n${planNote(tasks)}`, createdAt: 1 },
      { role: 'assistant', content: '## Nicht abgeschlossen\nRundenlimit', createdAt: 2 }
    ]
    expect(originalTaskFrom(history)).toBe(`${PLAN_IMPLEMENT_TEXT}\n\nSchritte des Plans:\n- Lesen\n- Schreiben`)
  })

  it('Etappen: laufende Hintergrund-Prozesse stehen im Hinweis der naechsten Etappe', async () => {
    const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Server starten', files: ['a.txt'] }, { title: 'b.txt anlegen', files: ['b.txt'] }] } }] }
    const ev = await run([
      SET,
      { toolCalls: [{ name: 'run_background', arguments: { command: SERVER, wait_sec: 0 } }] }, write('eins\nzwei\ndrei\n'), F('Etappe 1'),
      write('b', 'b.txt'), F('Etappe 2')
    ], { verifyCommand: GREEN })
    const hints = msgs(ev).filter((m) => m.role === 'user' && m.content.startsWith('[Harness] Etappe')).map((m) => m.content)
    expect(hints[0]).not.toContain('Hintergrund-Prozesse')
    expect(hints[1]).toContain('Laufende Hintergrund-Prozesse aus früheren Etappen: bg1 (node -e')
    expect(doneEv(ev)?.status).toBe('success')
    expect(stageNote(1, 1, { id: 't1', title: 'x', files: [], status: 'open' }, [])).not.toContain('Hintergrund')
  })
})
