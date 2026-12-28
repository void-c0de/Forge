// Welle 27 Teile A, B, D (Punkte 1-7, 14-20): kein unnoetiges Neu-Einlesen, ehrliche Cache-Anzeige, Engine-Werte lesen.
// Nur erfundene Testdaten; Modell = Mock-Server (simuliert EINEN Cache-Platz, /running, apply-template, Slot sichern/laden).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent, collapseFixRuns, coverKeys, messageKey, FIX_RESULT_HEADING, PIGGYBACK_MIN_TOKENS, runDirectiveOpts } from '../src/core/agent'
import { chatCompletion } from '../src/core/llm/openai-client'
import {
  lastForTag, lastOnSlot, markSentAborted, onSlotChange, predictCache, promptSegments, recordSentPrompt, judgeCache, resetKvRegistry, slotReuse,
  REASON_FRESH, REASON_PIGGYBACK, REASON_FIRST, type PromptSeg, type SentPrompt, type SlotChange
} from '../src/core/llm/kvcache'
import {
  fetchEngineInfo, learnRamFit, parseEngineCmd, ramFitFor, ramNote, ramVerdict, resetEngineRegistry, runTemplateTest, setEngineInfo, slotAction,
  slotFileName, templateTestText, archFromProps, engineSummary, ramFitText
} from '../src/core/llm/engine'
import { verifyPromptForm, detectVerifyCommand } from '../src/core/verify/detect'
import { changedFilesBlock, fixInstruction } from '../src/core/verify/referee'
import { prefixDirectiveSig } from '../src/core/prompts/directive-patterns'
import { MemoryStore } from '../src/core/memory/store'
import { withSavedSlot, cleanupSlotFile, SLOT_RESTORE_MIN_HIT } from '../src/main/pruefer'
import { engineItem } from '../src/main/doctor'
import { TASKS_TOOL, type ChatMessage, type ModelConfig, type PrewarmResult, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w27-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
const GREEN = 'node -e "process.exit(0)"'
const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)
const F = (t = 'erledigt'): MockTurn => ({ content: `## Fertig\n- ${t}` })
const json = (x: unknown): string => JSON.stringify(x)
/** a.messages ist Praefix von b.messages (Byte-Gleichheit je Nachricht), Tools und Denkstufe gleich. */
function isPrefix(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const am = a.messages as object[]
  const bm = b.messages as object[]
  if (json(a.tools) !== json(b.tools)) return false
  if (json(a.chat_template_kwargs) !== json(b.chat_template_kwargs) && json((a.chat_template_kwargs as { reasoning_effort?: string })?.reasoning_effort) !== json((b.chat_template_kwargs as { reasoning_effort?: string })?.reasoning_effort)) return false
  return bm.length >= am.length && am.every((m, i) => json(m) === json(bm[i]))
}

function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w27-${++n}`, sessionId: 's27', cwd, mode: 'auto', messages: [], userInput: 'Ergänze a.txt.', maxToolRounds: 20, commandTimeoutSec: 10,
    maxOutputLines: 60, verifyCommand: GREEN, model: cfg(url), ...over
  }
}
async function runWith(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 1: Fix-Lauf mit frischem kleinem Kontext', () => {
  const history = (k: number): ChatMessage[] => Array.from({ length: k }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Erfundener Verlauf ${i} ` + 'v'.repeat(2000), createdAt: 100 + i }) as ChatMessage)

  it('Fix-Lauf-Prompt ist klein (System + Auftrag), enthaelt Aufgabe und Befunde; Nachrichten sind markiert', async () => {
    srv = await startMockServer([F('behoben')])
    await writeFile(join(cwd, 'calc.js'), 'function add(a, b) {\n  return a - b\n}\nmodule.exports = { add }\n')
    const instr = fixInstruction('Baue add(a, b).', [{ file: '.forge/pruefer/add.test.js', reason: 'add rechnet minus', output: 'expected 3, got -1' }], changedFilesBlock(cwd, ['calc.js', '.forge/pruefer/x.js']))
    expect(instr).toContain('Ursprüngliche Aufgabe: Baue add(a, b).')
    expect(instr).toContain('add rechnet minus')
    expect(instr).toContain('- calc.js')
    expect(instr).toMatch(/001\| function add\(a, b\) \{/)
    expect(instr).not.toContain('.forge/pruefer/x.js')
    const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { userInput: instr, messages: history(40), freshContext: true }))
    const sent = srv.requests[0].body.messages as { role: string; content: string }[]
    expect(sent.map((m) => m.role)).toEqual(['system', 'user'])
    expect(sent[1].content).toContain('add rechnet minus')
    expect(json(sent)).not.toContain('Erfundener Verlauf')
    const msgs = msgsOf(ev)
    expect(msgs.length).toBeGreaterThan(0)
    expect(msgs.every((m) => m.fixRun === msgs[0].fixRun && !!m.fixRun)).toBe(true)
  })

  it('naechster Lauf: Fix-Lauf nur als Auftrag + Ergebnis hinten angehaengt, Hauptverlauf vorne unveraendert', async () => {
    const main = history(6)
    const fixMsgs: ChatMessage[] = [
      { role: 'user', content: 'Der Blind-Tester von Forge hat Fehler im Code gefunden …', createdAt: 900, fixRun: 'f1' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'read_file', arguments: { path: 'a.txt' } }], createdAt: 901, fixRun: 'f1' },
      { role: 'tool', content: 'a.txt (Zeilen 1-2 von 2)\n1|eins', toolCallId: 'c1', toolName: 'read_file', createdAt: 902, fixRun: 'f1' },
      { role: 'assistant', content: '## Fertig\n- add korrigiert', createdAt: 903, fixRun: 'f1' }
    ]
    const c = collapseFixRuns([...main, ...fixMsgs])
    expect(c.slice(0, 6)).toEqual(main)
    expect(c).toHaveLength(8)
    expect(c[6]).toMatchObject({ role: 'user' })
    expect(c[7].content.startsWith(FIX_RESULT_HEADING)).toBe(true)
    expect(c[7].content).toContain('add korrigiert')
    // deterministisch (byte-gleich bei jedem Aufruf) und die Schluessel decken alle gespeicherten Nachrichten ab
    expect(json(collapseFixRuns([...main, ...fixMsgs]))).toBe(json(c))
    expect(c.flatMap(coverKeys)).toEqual([...main, ...fixMsgs].map(messageKey))
    srv = await startMockServer([F('weiter')])
    await runWith(new ForgeAgent(), baseOpts(srv.url, { userInput: 'weiter bitte mit der Doku', messages: [...main, ...fixMsgs] }))
    const sent = srv.requests[0].body.messages as { role: string; content: string }[]
    expect(sent.some((m) => m.content.startsWith(FIX_RESULT_HEADING))).toBe(true)
    expect(json(sent)).not.toContain('"tool_call_id":"c1"')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 6: ehrliche Prognose', () => {
  const SYS = { role: 'system', content: 'S'.repeat(6000) }
  const hist = (k: number): object[] => Array.from({ length: k }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `N ${i} ` + 'v'.repeat(4000) }))
  const segs = (msgs: object[]): PromptSeg[] => promptSegments('m', 'reasoning_effort=medium', msgs, [{ type: 'function', function: { name: 'read_file' } }])
  const sent = (tag: string, s: PromptSeg[], extra: Partial<SentPrompt> = {}): SentPrompt => ({ tag, segs: s, at: 1, ...extra })
  const prevOwn = sent('main:s', segs([SYS, ...hist(20)]))
  const cur = segs([SYS, ...hist(21)])
  const pruefer = sent('Prüfer', segs([{ role: 'system', content: 'Du bist ein Blind-Tester.' }, { role: 'user', content: 'Aufgabe' }]), { label: 'Unabhängiger Prüfer' })
  const pct = (p: { reuseTokensEst: number; newTokensEst: number }): number => Math.round((p.reuseTokensEst / (p.reuseTokensEst + p.newTokensEst)) * 100)

  it('nach einem Nebenaufruf: ~0 % mit Grund (statt 99 %), RAM-Cache zu klein bzw. unbekannt im Grund', () => {
    const p = predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: pruefer })
    expect(pct(p)).toBeLessThan(5)
    expect(p.reason).toContain('Forge-Zwischenaufruf (Unabhängiger Prüfer)')
    const evicts = predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: pruefer, ram: { verdict: () => 'evicts', note: (v, m) => ramNote({ cmdKnown: true, cacheRamMiB: 2048, at: 1 }, v, m) } })
    expect(pct(evicts)).toBeLessThan(5)
    expect(evicts.reason).toMatch(/RAM-Cache 2 GB zu klein für \d+k/)
    // passt laut Messung in den RAM-Cache -> Prognose bleibt hoch
    const fits = predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: pruefer, ram: { verdict: () => 'fits', note: () => 'aus dem RAM-Cache' } })
    expect(pct(fits)).toBeGreaterThan(90)
    // ohne Nebenaufruf: wie bisher hoch und ohne Grund
    const same = predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn })
    expect(pct(same)).toBeGreaterThan(90)
    expect(same.reason).toBeUndefined()
  })

  it('abgebrochenes Vorwaermen zaehlt nicht als gefuellt (Register und Prognose)', () => {
    const server = 'http://x'
    const real = recordSentPrompt(server, 'main:s', segs([SYS, ...hist(4)]))
    const warm = recordSentPrompt(server, 'main:s', segs([SYS, ...hist(20)]), 'Vorwärmen')
    markSentAborted(warm)
    expect(lastForTag(server, 'main:s')?.segs).toBe(real.segs)
    expect(lastOnSlot(server)?.aborted).toBe(true)
    // Untergrenze: nur, was der abgebrochene mit dem Eintrag davor gemeinsam hatte
    const reuse = slotReuse(lastOnSlot(server), cur)!
    const p = predictCache({ tag: 'main:s', cur, prevOwn: lastForTag(server, 'main:s'), prevSlot: lastOnSlot(server) })
    expect(p.reuseTokensEst).toBeLessThanOrEqual(reuse + 1)
    expect(reuse).toBeLessThan(promptSegments('m', 'reasoning_effort=medium', [SYS, ...hist(6)], [{ type: 'function', function: { name: 'read_file' } }]).reduce((s, x) => s + x.tokens, 0))
  })

  it('Register meldet fremde Belegung (Punkt "vorgewärmt" loeschen), Kritiker mit gleichem Praefix nicht', () => {
    const seen: SlotChange[] = []
    const off = onSlotChange((c) => seen.push(c))
    recordSentPrompt('http://y', 'main:s', segs([SYS, ...hist(10)]), 'Vorwärmen')
    recordSentPrompt('http://y', 'Kritiker', segs([SYS, ...hist(10), { role: 'user', content: 'Prüfe' }]))
    recordSentPrompt('http://y', 'Prüfer', segs([{ role: 'system', content: 'X' }]))
    off()
    expect(seen.map((c) => [c.tag, c.displaced])).toEqual([['main:s', false], ['Kritiker', false], ['Prüfer', true]])
  })

  it('Punkt 7: jede Runde mit vielen neuen Tokens nennt einen Grund; RAM-Messung wird geliefert', () => {
    const first = judgeCache({ tag: 'main:neu', cur, timings: { cacheTokens: 0, promptEvalTokens: 20000, promptEvalMs: 40000 } })!
    expect(first.reason).toBe(REASON_FIRST)
    const back = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: pruefer, timings: { cacheTokens: 0, promptEvalTokens: 23000, promptEvalMs: 46000 } })!
    expect(back.miss).toBe(true)
    expect(back.ram).toMatchObject({ fit: false })
    const restored = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: pruefer, timings: { cacheTokens: 22000, promptEvalTokens: 1100, promptEvalMs: 2000 } })!
    expect(restored.ram).toMatchObject({ fit: true })
    expect(restored.miss).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 17: Engine-Werte lesen (nur lesend)', () => {
  it('Parser fuer /running cmd', () => {
    const cmd = '/opt/llama/llama-server --port 9001 -m /m/q.gguf -c 77824 --parallel 1 --cache-ram 2048 --ctx-checkpoints 8 --checkpoint-min-step=512 --slot-save-path "/home/test/slots" -ub 256'
    expect(parseEngineCmd(cmd)).toEqual({ cacheRamMiB: 2048, ctxCheckpoints: 8, checkpointMinStep: 512, parallel: 1, slotSavePath: '/home/test/slots', ctxSize: 77824 })
    expect(parseEngineCmd('llama-server -np 2 -cram 0')).toEqual({ parallel: 2, cacheRamMiB: 0 })
    expect(parseEngineCmd('')).toEqual({})
    expect(archFromProps({ 'general.architecture': 'qwen35' })).toBe('qwen35')
    expect(archFromProps({})).toBe('')
  })

  it('fetchEngineInfo: /running mit cmd + Architektur; Modell entladen -> kein props-Aufruf (wuerde laden)', async () => {
    srv = await startMockServer([])
    srv.setEngine({ running: { running: [{ model: 'm', state: 'ready', cmd: 'llama-server --cache-ram 2048 --ctx-checkpoints 8', ttl: 1800 }] }, upstream: true, arch: 'qwen35' })
    const e = await fetchEngineInfo(cfg(srv.url))
    expect(e).toMatchObject({ cmdKnown: true, cacheRamMiB: 2048, ctxCheckpoints: 8, loaded: true, ttlSec: 1800, arch: 'qwen35' })
    expect(engineSummary(e!)).toContain('--cache-ram 2 GB')
    srv.setEngine({ running: { running: [{ model: 'anderes', state: 'ready' }] }, upstream: true, arch: 'qwen35' })
    const cold = await fetchEngineInfo(cfg(srv.url))
    expect(cold?.loaded).toBe(false)
    expect(cold?.arch).toBeUndefined()
  })

  it('RAM-Cache-Passung aus Messungen: verdraengt/passt/unbekannt, --cache-ram 0 immer verdraengt', () => {
    const e = { cmdKnown: true, cacheRamMiB: 2048, at: 1 }
    expect(ramVerdict(e, undefined, 20000)).toBe('unknown')
    learnRamFit('k', 19000, false, 2048)
    expect(ramVerdict(e, ramFitFor('k'), 20000)).toBe('evicts')
    learnRamFit('k', 5000, true, 2048)
    expect(ramVerdict(e, ramFitFor('k'), 4000)).toBe('fits')
    expect(ramVerdict(e, ramFitFor('k'), 10000)).toBe('unknown')
    // Welle 46b: Flag fehlt = llama-server-Standard 8192 MiB (Messungen fuer 2048 gelten dann nicht); nur --cache-ram 0 = aus
    expect(ramVerdict({ cmdKnown: true, at: 1 }, ramFitFor('k'), 1000)).toBe('unknown')
    expect(ramVerdict({ cmdKnown: true, at: 1 }, ramFitFor('k'), 1000, false)).toBe('evicts') // Einstellung aus: wie vorher
    expect(ramVerdict({ cmdKnown: true, cacheRamMiB: 0, at: 1 }, ramFitFor('k'), 1000)).toBe('evicts')
    expect(ramFitText(ramFitFor('k'))).toContain('verdrängt')
    // anderes --cache-ram: alte Messungen gelten nicht
    learnRamFit('k', 30000, true, 8192)
    expect(ramFitFor('k')).toEqual({ cacheRamMiB: 8192, fitMax: 30000 })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 18: Template-Selbsttest gegen apply-template', () => {
  it('Denkstufe vorne -> effortEarly, Runde N Praefix von N+1; 404 -> still uebersprungen', async () => {
    srv = await startMockServer([])
    srv.setEngine({ applyTemplate: true, effortEarly: true })
    const r = await runTemplateTest(cfg(srv.url))
    expect(r.effortEarly).toBe(true)
    expect(r.appendPrefix).toBe(true)
    expect(templateTestText(r)).toContain('hält sie je Chat fest')
    expect(srv.engineRequests.some((x) => x.url === '/upstream/m/apply-template')).toBe(true)
    srv.setEngine({ applyTemplate: 'direct', effortEarly: false, rerender: true })
    const r2 = await runTemplateTest(cfg(srv.url))
    expect(r2.effortEarly).toBe(false)
    expect(r2.appendPrefix).toBe(false)
    expect(templateTestText(r2)).toContain('Achtung')
    srv.setEngine(null)
    const r3 = await runTemplateTest(cfg(srv.url))
    expect(r3.skipped).toBeTruthy()
    expect(templateTestText(r3)).toContain('übersprungen')
    // Testnachrichten sind erfunden (keine Chatdaten)
    expect(json(srv.engineRequests.map((x) => x.body))).toContain('beispiel.txt')
  })

  it('Doktor zeigt Engine-Werte und Selbsttest', () => {
    expect(engineItem({ summary: '--cache-ram 2 GB', template: 'Denkstufe ändert den Prompt-Anfang nicht.', ram: '' })).toMatchObject({ id: 'engine', level: 'info' })
    expect(engineItem({ summary: 'x', template: 'Achtung: Anhängen verändert frühere Runden (…).', ram: '' }).level).toBe('warn')
    expect(engineItem({ summary: 'x', template: 'Anhängen verändert frühere Runden nicht (Runde N ist Präfix von N+1).', ram: '' }).level).toBe('info') // kein Fehlalarm
    expect(engineItem(null).detail).toContain('nicht prüfbar')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 20: Slot sichern/laden nur mit --slot-save-path, Rueckfall bei cache_n=0', () => {
  const deps = (o: { path?: string; warm: PrewarmResult; restoreOk?: boolean }, log: string[], disabled = new Set<string>()) => ({
    engine: () => ({ cmdKnown: true, at: 1, ...(o.path ? { slotSavePath: o.path } : {}) }),
    save: async (f: string) => { log.push(`save ${f}`); return true },
    restore: async (f: string) => { log.push(`restore ${f}`); return o.restoreOk ?? true },
    hold: <T,>(fn: () => Promise<T>) => fn(),
    warm: async () => { log.push('warm'); return o.warm },
    cleanup: (f: string) => log.push(`cleanup ${f}`),
    disabled,
    busy: () => false
  })

  it('ohne Flag: kein Sichern, genau einmal nachwaermen', async () => {
    const log: string[] = []
    const r = await withSavedSlot('s1', deps({ warm: { ok: true, promptTokens: 1000, cachedTokens: 0 } }, log), async () => { log.push('pruefer'); return 7 })
    expect(r.result).toBe(7)
    expect(log).toEqual(['pruefer', 'warm'])
    expect(r.restored).toBeNull()
  })

  it('mit Flag: sichern -> Pruefer -> laden -> nachwaermen; cache_n hoch = ok, cache_n 0 = fuer die Sitzung aus', async () => {
    const log: string[] = []
    const dis = new Set<string>()
    const ok = await withSavedSlot('s1', deps({ path: '/slots', warm: { ok: true, promptTokens: 1000, cachedTokens: 990 } }, log, dis), async () => { log.push('pruefer'); return 1 })
    expect(log).toEqual([`save ${slotFileName('s1')}`, 'pruefer', `restore ${slotFileName('s1')}`, 'warm', `cleanup ${slotFileName('s1')}`])
    expect(ok.restored).toBe(true)
    const bad = await withSavedSlot('s1', deps({ path: '/slots', warm: { ok: true, promptTokens: 1000, cachedTokens: 0 } }, [], dis), async () => 2)
    expect(bad.restored).toBe(false)
    expect(dis.has('s1')).toBe(true)
    const log2: string[] = []
    await withSavedSlot('s1', deps({ path: '/slots', warm: { ok: true, promptTokens: 1000, cachedTokens: 1000 } }, log2, dis), async () => 3)
    expect(log2.some((l) => l.startsWith('save'))).toBe(false) // abgeschaltet
    expect(SLOT_RESTORE_MIN_HIT).toBeGreaterThan(0.5)
  })

  it('Mock-Server: save/restore stellen den Cache-Platz wieder her; nur eigene forge-*.bin werden geloescht', async () => {
    srv = await startMockServer([{ content: 'a' }, { content: 'b' }, { content: 'c' }])
    srv.setEngine({ slots: true, upstream: true })
    const m = cfg(srv.url)
    const big: ChatMessage[] = [{ role: 'system', content: 'S'.repeat(8000), createdAt: 1 }, { role: 'user', content: 'u'.repeat(8000), createdAt: 2 }]
    await chatCompletion({ model: m, messages: big, cacheTag: 'main:s' })
    expect(await slotAction(m, 'save', slotFileName('s'))).toBe(true)
    await chatCompletion({ model: m, messages: [{ role: 'system', content: 'Prüfer', createdAt: 3 }, { role: 'user', content: 'x', createdAt: 4 }], cacheTag: 'Prüfer' })
    expect(await slotAction(m, 'restore', slotFileName('s'))).toBe(true)
    const r = await chatCompletion({ model: m, messages: big, cacheTag: 'main:s' })
    expect(r.timings?.cacheTokens ?? 0).toBeGreaterThan(3000)
    expect(await slotAction(m, 'save', '../fremd.bin')).toBe(false)
    const own = join(cwd, slotFileName('s'))
    writeFileSync(own, 'x')
    writeFileSync(join(cwd, 'fremd.bin'), 'y')
    cleanupSlotFile(cwd, slotFileName('s'))
    cleanupSlotFile(cwd, 'fremd.bin')
    expect(existsSync(own)).toBe(false)
    expect(existsSync(join(cwd, 'fremd.bin'))).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 5: Systemprompt stabil', () => {
  it('neue JS-Datei aendert den Systemprompt nicht; verify nimmt sie trotzdem mit', async () => {
    await writeFile(join(cwd, 'eins.js'), 'console.log(1)\n')
    expect(detectVerifyCommand(cwd).source).toBe('node')
    expect(verifyPromptForm('node')).toContain('node --check auf alle JS-Dateien')
    srv = await startMockServer([F(), { toolCalls: [{ name: 'verify', arguments: {} }] }, F()])
    const agent = new ForgeAgent()
    await runWith(agent, baseOpts(srv.url, { verifyCommand: undefined }))
    await writeFile(join(cwd, 'zwei.js'), 'syntax fehler (\n')
    const ev = await runWith(agent, baseOpts(srv.url, { verifyCommand: undefined, userInput: 'Prüfe alles.' }))
    const sys1 = (srv.requests[0].body.messages as { content: string }[])[0].content
    const sys2 = (srv.requests[1].body.messages as { content: string }[])[0].content
    expect(sys2).toBe(sys1)
    expect(sys1).not.toContain("'eins.js'")
    const v = ev.find((e) => e.type === 'tool_result' && e.name === 'verify') as Extract<RunEvent, { type: 'tool_result' }>
    expect(v.ok).toBe(false) // zwei.js (neu, Syntaxfehler) ist im echten Befehl dabei
  })

  it('Welle 72: Steuerwoerter wie „nur lesen“ aendern den Prompt-Anfang nicht - das Vorwaermen passt immer', async () => {
    srv = await startMockServer([{ content: 'x' }, { content: '## Plan\n- nichts' }])
    const agent = new ForgeAgent()
    const draft = 'Erkläre a.txt, nur lesen'
    expect(prefixDirectiveSig(draft)).toContain('r')
    expect(prefixDirectiveSig('')).toBe('')
    const o = baseOpts(srv.url, { messages: [{ role: 'user', content: 'Hallo', createdAt: 1 }, { role: 'assistant', content: 'Hallo!', createdAt: 2 }] })
    expect(runDirectiveOpts(o, { readOnly: true }).mode).toBe('plan')
    await agent.prewarm(o)
    await runWith(agent, { ...o, userInput: draft })
    const warm = srv.requests[0].body
    const run = srv.requests[1].body
    expect((warm.messages as { content: string }[])[0].content).toBe((run.messages as { content: string }[])[0].content)
    expect(json(warm.tools)).toBe(json(run.tools))
    expect(isPrefix(warm, run)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 19: Byte-Gleichheit (append-only) innerhalb und zwischen Laeufen', () => {
  const read = { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }
  const write = { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] }

  it('Runde N ist Praefix von Runde N+1; Vorwaermen nach Lauf 1 ist Praefix der ersten Anfrage von Lauf 2', async () => {
    srv = await startMockServer([read, write, { toolCalls: [{ name: 'verify', arguments: {} }] }, F(), { content: 'w' }, F('zwei')])
    const agent = new ForgeAgent()
    const ev1 = await runWith(agent, baseOpts(srv.url))
    for (let i = 0; i + 1 < 4; i++) expect(isPrefix(srv.requests[i].body, srv.requests[i + 1].body)).toBe(true)
    const history = msgsOf(ev1)
    await agent.prewarm(baseOpts(srv.url, { messages: history }))
    await runWith(agent, baseOpts(srv.url, { messages: history, userInput: 'Noch eine Zeile bitte.' }))
    expect(isPrefix(srv.requests[3].body, srv.requests[4].body)).toBe(true) // letzte Anfrage Lauf 1 -> Vorwaermen
    expect(isPrefix(srv.requests[4].body, srv.requests[5].body)).toBe(true) // Vorwaermen -> erste Anfrage Lauf 2
  })

  it('auch nach Etappen und nach einem Fix-Lauf: Vorwaermen = Praefix des naechsten Laufs', async () => {
    const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'a.txt ergänzen', files: ['a.txt'] }] } }] }
    srv = await startMockServer([SET, write, F('Etappe'), { content: 'w' }, F('fix'), { content: 'w2' }, F('drei')])
    const agent = new ForgeAgent()
    const ev1 = await runWith(agent, baseOpts(srv.url, { userInput: 'Große Aufgabe in Etappen.' }))
    let history = msgsOf(ev1)
    await agent.prewarm(baseOpts(srv.url, { messages: history }))
    const evFix = await runWith(agent, baseOpts(srv.url, { messages: history, userInput: 'Der Blind-Tester von Forge hat Fehler im Code gefunden …', freshContext: true }))
    expect(isPrefix(srv.requests[3].body, srv.requests[4].body)).toBe(false) // Fix-Lauf: frischer Kontext (gewollt)
    history = [...history, ...msgsOf(evFix)]
    await agent.prewarm(baseOpts(srv.url, { messages: history }))
    await runWith(agent, baseOpts(srv.url, { messages: history, userInput: 'Und jetzt die Doku.' }))
    expect(isPrefix(srv.requests[5].body, srv.requests[6].body)).toBe(true)
    expect(json(srv.requests[6].body.messages)).toContain(FIX_RESULT_HEADING)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 15: Huckepack-Kompression nur bei bekannt leerem Slot', () => {
  const bigHistory = (): ChatMessage[] => {
    const out: ChatMessage[] = [{ role: 'user', content: 'Erfundene große Aufgabe', createdAt: 1 }]
    for (let i = 0; i < 10; i++) {
      out.push({ role: 'assistant', content: '', toolCalls: [{ id: `r${i}`, name: 'read_file', arguments: { path: `f${i}.txt` } }], createdAt: 10 + i * 2 })
      out.push({ role: 'tool', content: `f${i}.txt (Zeilen 1-400 von 400)\n` + 'zeile mit inhalt '.repeat(900), toolCallId: `r${i}`, toolName: 'read_file', ok: true, createdAt: 11 + i * 2 })
    }
    out.push({ role: 'assistant', content: '## Fertig\n- gelesen', createdAt: 100 })
    return out
  }
  const size = (r: { body: Record<string, unknown> }): number => json(r.body.messages).length

  it('fremder Aufruf dazwischen -> vor dem ersten Request gekuerzt (Grund Huckepack); ohne -> unveraendert', async () => {
    const history = bigHistory()
    srv = await startMockServer([{ content: 'w' }, { content: 'x' }, F('eins'), { content: 'w' }, F('zwei')])
    const m = cfg(srv.url, { contextWindow: 400000 })
    const agent = new ForgeAgent()
    // Lauf A: vorgewaermt, dann ein fremder Nebenaufruf (Pruefer) -> der Slot haelt den Hauptverlauf nicht mehr
    await agent.prewarm(baseOpts(srv.url, { model: m, messages: history, sessionId: 'sa' }))
    await chatCompletion({ model: m, messages: [{ role: 'system', content: 'Du bist ein Blind-Tester.', createdAt: 1 }, { role: 'user', content: 'Tests schreiben', createdAt: 2 }], cacheTag: 'Prüfer' })
    const evA = await runWith(agent, baseOpts(srv.url, { model: m, messages: history, sessionId: 'sa', userInput: 'Weiter mit Teil 2.' }))
    expect(evA.some((e) => e.type === 'compressed')).toBe(true)
    const statsA = evA.filter((e) => e.type === 'context_stats').map((e) => (e as Extract<RunEvent, { type: 'context_stats' }>).stats)
    expect(statsA.some((s) => s.pendingCache?.reason === REASON_PIGGYBACK)).toBe(true)
    expect(size(srv.requests[2])).toBeLessThan(size(srv.requests[0]) * 0.6)
    // Lauf B: nur vorgewaermt (Slot haelt den Verlauf) -> keine Kompression
    await agent.prewarm(baseOpts(srv.url, { model: m, messages: history, sessionId: 'sb' }))
    const evB = await runWith(agent, baseOpts(srv.url, { model: m, messages: history, sessionId: 'sb', userInput: 'Weiter mit Teil 2.' }))
    expect(evB.some((e) => e.type === 'compressed')).toBe(false)
    expect(PIGGYBACK_MIN_TOKENS).toBe(25000)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkte 3/14: Lernen gebuendelt am Laufende, auf dem Hauptpraefix', () => {
  it('Etappen: kein Lernaufruf zwischen den Etappen, am Ende einer mit dem Hauptpraefix', async () => {
    const memDir = await mkdtemp(join(tmpdir(), 'forge-w27-mem-'))
    try {
      const mem = new MemoryStore(() => memDir)
      const VERIFY = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}"`
      const SET = { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'a.txt', files: ['a.txt'] }, { title: 'b.txt', files: ['b.txt'] }] } }] }
      const w = (p: string, c: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path: p, content: c } }] })
      const v: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }
      srv = await startMockServer([SET, w('a.txt', 'eins\n'), v, w('a.txt', 'eins\ndrei\n'), v, F('a'), w('b.txt', 'b\n'), v, F('b'), { content: 'Regel: Der Test verlangt das Wort drei in a.txt.' }])
      await runWith(new ForgeAgent(), baseOpts(srv.url, { verifyCommand: VERIFY, memory: mem, userInput: 'Zwei Dateien in Etappen.' }))
      const tags = srv.requests.map((r) => json(r.body.messages).includes('[Harness] Lernspeicher') ? 'lern' : 'lauf')
      expect(tags.at(-1)).toBe('lern')
      expect(tags.slice(0, -1).every((t) => t === 'lauf')).toBe(true)
      const learn = srv.requests.at(-1)!.body.messages as { role: string; content: string }[]
      const firstSys = (srv.requests[0].body.messages as { role: string; content: string }[])[0]
      expect(learn[0]).toEqual(firstSys) // Hauptpraefix (gleicher Systemprompt), kein eigener Lern-Systemprompt
      expect(learn.length).toBeGreaterThan(3)
    } finally {
      await rm(memDir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Punkt 16/4: Fix-Lauf-Hinweis und Prognose', () => {
  it('Fix-Lauf: erster Request mit Grund "frischer kleiner Kontext"', async () => {
    srv = await startMockServer([F('ok')])
    const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { freshContext: true, userInput: 'Der Blind-Tester von Forge hat Fehler im Code gefunden …' }))
    const pend = ev.filter((e) => e.type === 'context_stats').map((e) => (e as Extract<RunEvent, { type: 'context_stats' }>).stats.pendingCache).find(Boolean)
    expect(pend?.reason).toBe(REASON_FRESH)
  })

  it('Engine meldet "Modell entladen": Prognose ~0 % mit Grund', async () => {
    srv = await startMockServer([F('ok')])
    const m = cfg(srv.url)
    setEngineInfo(srv.url, { cmdKnown: false, loaded: false, at: 1 })
    const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { model: m }))
    const pend = ev.filter((e) => e.type === 'context_stats').map((e) => (e as Extract<RunEvent, { type: 'context_stats' }>).stats.pendingCache).find(Boolean)
    expect(pend?.reason).toMatch(/Modell war entladen/)
    expect(pend?.reuseTokensEst).toBe(0)
  })
})
