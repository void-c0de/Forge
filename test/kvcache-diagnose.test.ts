// KV-Cache-Diagnose: Messwerte (timings / cached_tokens), Grund bei Fehltreffer, stabiler Prompt-Anfang ueber Kritiker, Reflexion,
// Notizblock, Kompression, Etappen und FORGE.md-Lernen. Nur erfundene Testdaten; Modell = Mock-Server (simuliert einen Cache-Platz).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { chatCompletion } from '../src/core/llm/openai-client'
import {
  comparePrompts, judgeCache, lastOnSlot, parseTimings, predictCache, promptSegments, REASON_COMPRESSED, REASON_STAGE, type PromptSeg, type SentPrompt
} from '../src/core/llm/kvcache'
import { LEARN_HARNESS_PREFIX } from '../src/core/memory/learn'
import { appendLearned, projectMemoryParts, PROJECT_MEMORY_AUTO_HEAD } from '../src/core/memory/project'
import { CACHE_HISTORY_MAX, HARNESS_CONTEXT_PREFIX, PROJECT_MEMORY_FILE, PROJECT_MEMORY_LEARNED_HEADING, TASKS_TOOL, type ChatMessage, type ContextStats, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-kvd-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
const statsEv = (ev: RunEvent[]): ContextStats[] => ev.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: ContextStats }).stats)
const measured = (ev: RunEvent[]): ContextStats[] => statsEv(ev).filter((s) => !s.pendingCache && typeof s.cacheHitPct === 'number')
const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)

/** Der Prompt von b setzt den von a nur fort: System, Tools, Schalter gleich, a.messages ist Praefix von b.messages. */
function extendsPrompt(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const am = a.messages as object[]
  const bm = b.messages as object[]
  if (JSON.stringify(a.tools) !== JSON.stringify(b.tools)) return false
  if (JSON.stringify((a.chat_template_kwargs as { reasoning_effort?: string })?.reasoning_effort) !== JSON.stringify((b.chat_template_kwargs as { reasoning_effort?: string })?.reasoning_effort)) return false
  if (bm.length < am.length) return false
  return am.every((m, i) => JSON.stringify(m) === JSON.stringify(bm[i]))
}

// ---------------------------------------------------------------------------------------------------------------------------
describe('Messwerte aus der Antwort', () => {
  it('parseTimings: llama.cpp-timings, OpenAI-usage.cached_tokens, fehlend', () => {
    expect(parseTimings({ timings: { cache_n: 900, prompt_n: 100, prompt_ms: 250.5, predicted_n: 20, predicted_ms: 400 } })).toEqual({
      cacheTokens: 900, promptEvalTokens: 100, promptEvalMs: 250.5, predictedTokens: 20, predictedMs: 400
    })
    expect(parseTimings({ usage: { prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 800 } } })).toEqual({ cacheTokens: 800, promptEvalTokens: 200 })
    expect(parseTimings({ usage: { prompt_tokens: 1000 } })).toBeNull()
    expect(parseTimings({ choices: [] })).toBeNull()
    expect(parseTimings(null)).toBeNull()
    expect(parseTimings({ timings: { cache_n: 'viel', prompt_n: -1 } })).toBeNull()
  })

  it('Client liest timings aus dem Stream-Schlusschunk und aus der Antwort ohne Stream; Cache-Platz wird fortgeschrieben', async () => {
    srv = await startMockServer([{ content: 'a' }, { content: 'b' }, { content: 'c', timings: false, cachedTokensInUsage: false }, { content: 'd', cachedTokensInUsage: true, timings: false }])
    const m = cfg(srv.url)
    const long = 'x'.repeat(8000)
    const r1 = await chatCompletion({ model: m, messages: [{ role: 'system', content: long, createdAt: 1 }, { role: 'user', content: 'eins', createdAt: 2 }], cacheTag: 'main:t' })
    expect(r1.timings?.cacheTokens).toBe(0)
    expect(r1.usage?.promptEvalTokens).toBeGreaterThan(1900)
    expect(r1.prevSlot).toBeUndefined()
    // Zweiter Request setzt den ersten fort -> fast alles aus dem Cache
    const r2 = await chatCompletion({ model: m, messages: [{ role: 'system', content: long, createdAt: 1 }, { role: 'user', content: 'eins', createdAt: 2 }, { role: 'user', content: 'zwei', createdAt: 3 }], cacheTag: 'main:t', stream: false })
    expect(r2.timings!.cacheTokens!).toBeGreaterThan(1900)
    expect(r2.timings!.promptEvalTokens!).toBeLessThan(50)
    expect(r2.usage?.cacheTokens).toBe(r2.timings!.cacheTokens)
    expect(r2.prevSlot?.tag).toBe('main:t')
    expect(r2.firstTokenMs).toBeGreaterThanOrEqual(0)
    // Server ohne timings und ohne cached_tokens: keine Messwerte (robust)
    const r3 = await chatCompletion({ model: m, messages: [{ role: 'user', content: 'x', createdAt: 1 }], cacheTag: 'Lernen' })
    expect(r3.timings).toBeNull()
    expect(r3.usage?.cacheTokens).toBeUndefined()
    expect(r3.prevSlot?.tag).toBe('main:t')
    // Nur usage.prompt_tokens_details.cached_tokens (andere OpenAI-kompatible Server)
    const r4 = await chatCompletion({ model: m, messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    expect(r4.timings?.cacheTokens).toBeTypeOf('number')
    expect(r4.prevSlot?.tag).toBe('Lernen')
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
describe('Grund bei Fehltreffer', () => {
  const SYS = { role: 'system', content: 'S'.repeat(7000) }
  const TOOLS = [{ type: 'function', function: { name: 'read_file', parameters: {} } }]
  const hist = (k: number): object[] => Array.from({ length: k }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Nachricht ${i} ` + 'v'.repeat(3000) }))
  const segs = (msgs: object[], o: { model?: string; effort?: string; tools?: object[] } = {}): PromptSeg[] =>
    promptSegments(o.model ?? 'm', `reasoning_effort=${o.effort ?? 'medium'}`, msgs, o.tools ?? TOOLS)
  const sent = (tag: string, s: PromptSeg[]): SentPrompt => ({ tag, segs: s, at: 1 })
  const prev = segs([SYS, ...hist(10)])
  const prevOwn = sent('main:s', prev)
  const t = (cache: number, evalN: number, ms = 1000) => ({ cacheTokens: cache, promptEvalTokens: evalN, promptEvalMs: ms })

  it('Fortsetzung mit hohem Cache-Anteil: kein Fehltreffer, kein Grund', () => {
    const cur = segs([SYS, ...hist(11)])
    const v = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(11000, 900) })!
    expect(v.miss).toBe(false)
    expect(v.reason).toBeUndefined()
    expect(v.cacheHitPct).toBe(92)
  })

  it('Systemprompt geaendert (mit Detail), Tool-Liste geaendert, Denkaufwand, Modell gewechselt', () => {
    const sys2 = segs([{ role: 'system', content: `Regel eins\nPrüfbefehl: make\n${SYS.content}` }, ...hist(11)])
    const v1 = judgeCache({ tag: 'main:s', cur: sys2, prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!
    expect(v1.miss).toBe(true)
    expect(v1.reason).toBe(`Systemprompt geändert (Zeile 1: „${'S'.repeat(60)}…“ → „Regel eins“)`)
    const tools2 = segs([SYS, ...hist(11)], { tools: [...TOOLS, { type: 'function', function: { name: 'notes' } }] })
    expect(judgeCache({ tag: 'main:s', cur: tools2, prevOwn, prevSlot: prevOwn, timings: t(2000, 10000) })!.reason).toBe('Tool-Liste geändert (neu notes)')
    const eff = segs([SYS, ...hist(11)], { effort: 'xhigh' })
    expect(judgeCache({ tag: 'main:s', cur: eff, prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!.reason).toMatch(/^Denkaufwand-Einstellung geändert/)
    const mod = segs([SYS, ...hist(11)], { model: 'anderes' })
    expect(judgeCache({ tag: 'main:s', cur: mod, prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!.reason).toBe('Modell gewechselt')
  })

  it('Verlauf vorne geaendert: Nachricht 3 ersetzt -> Grund nennt die Nachricht, Hinweis ohne Server-Flags (Welle 20)', () => {
    const h = hist(11)
    h[2] = { role: 'user', content: '[Ausgabe entfernt – 40 Zeilen, ok]' }
    const v = judgeCache({ tag: 'main:s', cur: segs([SYS, ...h]), prevOwn, prevSlot: prevOwn, timings: t(3000, 7000) })!
    expect(v.miss).toBe(true)
    expect(v.reason).toBe('Verlauf vorne geändert (Kompression/Ersetzung bei Nachricht 3)')
    expect(v.tip).toMatch(/^Server-Einstellungen nicht ändern; Ursache: Forge hat den Verlauf vorne geändert/)
    expect(v.tip).not.toContain('--cache')
  })

  it('Etappe und Kompression: gewollter Neuaufbau (Grund in der Liste, aber kein gelber Fehltreffer)', () => {
    const cur = segs([SYS, ...hist(2)])
    const st = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, hint: 'stage', timings: t(2000, 1800) })!
    expect(st.miss).toBe(false)
    expect(st.reason).toBe(REASON_STAGE)
    const co = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, hint: 'compressed', timings: t(2000, 1800) })!
    expect(co.miss).toBe(false)
    expect(co.reason).toBe(REASON_COMPRESSED)
    expect(predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, hint: 'stage' }).reason).toBe(REASON_STAGE)
  })

  it('Engine hat den Cache verworfen (Praefix gleich, cache_n klein) bzw. Modell neu geladen (erstes Token viel spaeter)', () => {
    const cur = segs([SYS, ...hist(11)])
    const e = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 12000, 4000), firstTokenMs: 4300 })!
    expect(e.miss).toBe(true)
    expect(e.reason).toMatch(/^Engine hat den Cache verworfen/)
    expect(e.tip).toMatch(/^Server-Einstellungen nicht ändern; Ursache: /) // Welle 20: keine Server-Flag-Tipps
    expect(e.tip).not.toMatch(/--cache|ttl/)
    const l = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 12000, 4000), firstTokenMs: 30000 })!
    expect(l.reason).toMatch(/^Modell neu geladen/)
    expect(l.tip).toMatch(/^Server-Einstellungen nicht ändern; Ursache: das Modell war entladen/)
  })

  it('Zwischenaufruf (Lernen) bzw. anderer Chat belegt den Cache-Platz; Kritiker teilt das Praefix -> kein solcher Grund', () => {
    const cur = segs([SYS, ...hist(11)])
    const learn = sent('Lernen', segs([{ role: 'system', content: 'Du leitest Regeln ab.' }, { role: 'user', content: 'Fehlertext' }], { tools: [] }))
    const v = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: learn, timings: t(0, 12000) })!
    expect(v.reason).toBe('Forge-Zwischenaufruf (Lernen) hat den einzigen Cache-Platz (--parallel 1) belegt')
    expect(predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: learn }).reason).toContain('Forge-Zwischenaufruf (Lernen)')
    const other = sent('main:anders', segs([{ role: 'system', content: 'X' }]))
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: other, timings: t(0, 12000) })!.reason).toMatch(/^Anderer Chat dazwischen/)
    const critic = sent('Kritiker', segs([SYS, ...hist(10), { role: 'user', content: 'Prüfe den Diff' }]))
    expect(predictCache({ tag: 'main:s', cur, prevOwn, prevSlot: critic }).reason).toBeUndefined()
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: critic, timings: t(11000, 900) })!.miss).toBe(false)
  })

  it('erster Aufruf ohne Vorgaenger: kein Fehltreffer; Prognose zaehlt alles als neu', () => {
    const cur = segs([SYS, ...hist(3)])
    expect(judgeCache({ tag: 'main:neu', cur, timings: t(0, 4000) })!.miss).toBe(false)
    const p = predictCache({ tag: 'main:neu', cur })
    expect(p.reuseTokensEst).toBe(0)
    expect(p.newTokensEst).toBeGreaterThan(3000)
    expect(comparePrompts(prev, segs([SYS, ...hist(12)])).diverge).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`
const write = (content: string): MockTurn => ({ toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content } }] })
const verify: MockTurn = { toolCalls: [{ name: 'verify', arguments: {} }] }

function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `kvd-${++n}`, sessionId: 'kv-sitzung', cwd, mode: 'auto', messages: [], userInput: 'Ergänze in a.txt die Zeile drei.',
    maxToolRounds: 30, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90, verifyCommand: VERIFY_DREI,
    stages: false, autoLearn: false, ...over, model: cfg(url, { thinking: 'adaptive', ...(over.model ?? {}) })
  }
}

describe('KV-Stabilitaet im Agenten (Praefix waechst nur hinten)', () => {
  it('typischer Lauf mit Notizblock, verify rot, Reflexion und Kritiker-Befund, danach zweite Nachricht: jeder Request setzt den vorigen fort', async () => {
    srv = await startMockServer([
      { toolCalls: [{ name: 'notes', arguments: { action: 'write', text: 'Ziel: Zeile drei' } }] },
      write('eins\nzwei\n'), verify, // rot -> Reflexion verlangt
      { content: 'Hypothese: drei fehlt\nBeleg: FAIL: drei fehlt\nÄnderung: Zeile drei anhängen', toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\ndrei\n' } }] },
      verify, // gruen
      { content: '## Fertig\n- Geändert: a.txt' },
      { content: 'KRITIK: MÄNGEL\n- Zeilenende pruefen' }, // Kritiker 1
      verify,
      { content: '## Fertig\n- Geändert: a.txt' },
      { content: 'KRITIK: OK' }, // Kritiker 2
      { content: 'Die Datei hat jetzt drei Zeilen.' } // zweite Nachricht
    ])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const ev1: RunEvent[] = []
    await agent.startRun(baseOpts(srv.url, { notes: true, reflection: true, criticReview: true, effortHints: true }), (e) => { ev1.push(e); if (e.type === 'message') history.push(e.message) })
    expect((ev1.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    const ev2: RunEvent[] = []
    await agent.startRun(baseOpts(srv.url, { notes: true, reflection: true, criticReview: true, effortHints: true, messages: [...history], userInput: 'Wie viele Zeilen hat a.txt?' }), (e) => ev2.push(e))
    const reqs = srv.requests.map((r) => r.body)
    expect(reqs.length).toBe(11)
    // Jeder Request (Agent und Kritiker) setzt den vorigen fort - ausser der neuen Nachricht nach dem "KRITIK: OK" (der Kritiker-
    // Auftrag bleibt nicht im Verlauf): sie setzt den letzten AGENTEN-Request fort.
    for (let i = 1; i < reqs.length - 1; i++) expect(extendsPrompt(reqs[i - 1], reqs[i]), `Request ${i}`).toBe(true)
    expect(extendsPrompt(reqs[8], reqs[10])).toBe(true)
    // Systemprompt, Tool-Liste und reasoning_effort sind in allen Requests gleich; enable_thinking darf wechseln (nur Ende)
    expect(new Set(reqs.map((r) => JSON.stringify((r.messages as object[])[0]))).size).toBe(1)
    expect(new Set(reqs.map((r) => JSON.stringify(r.tools))).size).toBe(1)
    expect(new Set(reqs.map((r) => (r.chat_template_kwargs as { reasoning_effort: string }).reasoning_effort)).size).toBe(1)
    // Messwerte: jede Runde nach der ersten kommt fast komplett aus dem Cache, kein Fehltreffer
    const st = [...measured(ev1), ...measured(ev2)]
    expect(st.length).toBeGreaterThanOrEqual(8)
    for (const s of st.slice(1)) {
      expect(s.cacheHitPct!).toBeGreaterThanOrEqual(80)
      expect(s.lastCacheMissReason).toBeUndefined()
    }
    // Liste der letzten Runden waechst ueber beide Laeufe (Sitzung), hoechstens CACHE_HISTORY_MAX
    const last = statsEv(ev2).at(-1)!
    expect(last.cacheHistory!.length).toBeGreaterThanOrEqual(1)
    expect(last.cacheHistory!.length).toBeLessThanOrEqual(CACHE_HISTORY_MAX)
    // Vor jedem Agenten-Request kommt eine Prognose (Wartezeile), nach der Antwort ist sie wieder weg
    expect(statsEv(ev1).filter((s) => s.pendingCache).length).toBeGreaterThanOrEqual(7)
    expect(statsEv(ev1).at(-1)!.pendingCache).toBeUndefined()
  })

  it('Cache-Liste der Sitzung wird ueber RunOptions.cacheHistory fortgeschrieben und auf CACHE_HISTORY_MAX begrenzt', async () => {
    srv = await startMockServer([{ content: 'ok' }])
    const old = Array.from({ length: CACHE_HISTORY_MAX }, (_, i) => ({ at: i, cacheTokens: 10, promptEvalTokens: 1, promptEvalMs: 1, cacheHitPct: 91, miss: false }))
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(baseOpts(srv.url, { userInput: 'Was ist ein Mutex?', cacheHistory: old }), (e) => ev.push(e))
    const h = statsEv(ev).at(-1)!.cacheHistory!
    expect(h).toHaveLength(CACHE_HISTORY_MAX)
    expect(h[0].at).toBe(1)
    expect(h.at(-1)!.at).toBeGreaterThan(1000)
  })

  it('Engine verwirft den Cache zwischen zwei Nachrichten -> gelber Grund mit Tipp in context_stats', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok', cacheDrop: true }])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    await agent.startRun(baseOpts(srv.url, { userInput: 'Erkläre kurz Rekursion. ' + 'Kontext '.repeat(800) }), (e) => { if (e.type === 'message') history.push(e.message) })
    const ev: RunEvent[] = []
    await agent.startRun(baseOpts(srv.url, { messages: history, userInput: 'Und Iteration?' }), (e) => ev.push(e))
    const s = measured(ev).at(-1)!
    expect(s.cacheHitPct).toBe(0)
    expect(s.lastCacheMissReason).toMatch(/^Engine hat den Cache verworfen/)
    expect(s.cacheTip).toMatch(/^Server-Einstellungen nicht ändern; Ursache: /)
    expect(s.cacheHistory!.at(-1)!.miss).toBe(true)
  })

  it('Lernen nach rot -> gruen laeuft als Fortsetzung der Unterhaltung (gleiche Tools, tool_choice auto bei unbekannter Engine) -> naechste Nachricht hoher Cache-Anteil', async () => {
    // Bewusst geaendert (frueher: Lernaufruf OHNE Tools mit eigenem Prompt). Der eigene kurze Prompt ueberschrieb den einzigen
    // Cache-Platz (--parallel 1); die naechste Nachricht las dann alles neu ein ("Engine verworfen", 0 % Cache).
    const memory = { recall: () => [], remember: (p: { title: string; body: string; tags: string[] }) => ({ id: 'p1', ...p, createdAt: 1, updatedAt: 1, uses: 0 }), list: () => [] }
    srv = await startMockServer([
      write('eins\nzwei\n' + 'x'.repeat(9000)), verify, write('eins\nzwei\ndrei\n'), verify,
      { content: '## Fertig\n- Geändert: a.txt' },
      // learnFromFix: das Modell antwortet trotz tool_choice none mit einem Tool-Call -> wird ignoriert, Text zaehlt
      { content: 'Regel: Zeile drei immer anhängen, bevor verify läuft.', toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { content: 'Ja, drei Zeilen.' }
    ])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const ev: RunEvent[] = []
    const o = (over: Partial<RunOptions>) => baseOpts(srv!.url, { memory: memory as unknown as RunOptions['memory'], projectMemory: false, ...over })
    await agent.startRun(o({}), (e) => { ev.push(e); if (e.type === 'message') history.push(e.message) })
    const agentReq = srv.requests[4].body
    for (const li of [5]) {
      const lb = srv.requests[li].body
      expect(JSON.stringify(lb.tools)).toBe(JSON.stringify(agentReq.tools)) // gleiche Tool-Liste
      expect(lb.tool_choice).toBe('auto') // Welle 73: Engine der Attrappe unbekannt
      const last = (lb.messages as { role: string; content: string }[]).at(-1)!
      expect(last.role).toBe('user')
      expect(last.content.startsWith(LEARN_HARNESS_PREFIX)).toBe(true)
    }
    expect(ev.filter((e) => e.type === 'memory').length).toBeGreaterThanOrEqual(1)
    for (const s of measured(ev)) expect(s.lastCacheMissReason).toBeUndefined()
    const ev2: RunEvent[] = []
    await agent.startRun(o({ messages: [...history], userInput: 'Stimmt das?' }), (e) => ev2.push(e))
    // Praefix der naechsten Nachricht = Praefix des Lernaufrufs (ohne dessen Harness-Anweisung)
    const lm = srv.requests[5].body.messages as object[]
    const nm = srv.requests[6].body.messages as object[]
    expect(lm.slice(0, -1).every((m, i) => JSON.stringify(m) === JSON.stringify(nm[i]))).toBe(true)
    const after = measured(ev2).at(-1)!
    expect(after.lastCacheMissReason).toBeUndefined()
    expect(after.cacheHitPct).toBeGreaterThanOrEqual(80)
  })

  it('Abgebrochener Zwischenaufruf (Vorwärmen) bzw. Lernen aus Datei werden als Forge-Zwischenaufruf erkannt, nicht als "Engine verworfen"', () => {
    const SYS2 = { role: 'system', content: 'S'.repeat(4000) }
    const cur = promptSegments('m', 'k', [SYS2, { role: 'user', content: 'a'.repeat(40000) }, { role: 'user', content: 'neu' }])
    const own: SentPrompt = { tag: 'main:s', segs: promptSegments('m', 'k', [SYS2, { role: 'user', content: 'a'.repeat(40000) }]), at: 1 }
    const tm = { cacheTokens: 0, promptEvalTokens: 12000, promptEvalMs: 4000 }
    const warm: SentPrompt = { ...own, label: 'Vorwärmen', aborted: true }
    const v = judgeCache({ tag: 'main:s', cur, prevOwn: own, prevSlot: warm, timings: tm })!
    expect(v.miss).toBe(true)
    expect(v.reason).toMatch(/^Forge-Zwischenaufruf \(Vorwärmen\) wurde abgebrochen/)
    const file: SentPrompt = { tag: 'Lernen aus Datei', segs: promptSegments('m', 'k', [{ role: 'system', content: 'Lerne' }, { role: 'user', content: 'Datei' }]), at: 2 }
    expect(judgeCache({ tag: 'main:s', cur, prevOwn: own, prevSlot: file, timings: tm })!.reason).toBe('Forge-Zwischenaufruf (Lernen aus Datei) hat den einzigen Cache-Platz (--parallel 1) belegt')
    // vollstaendig gelaufenes Vorwaermen mit gleichem Praefix -> wirklich Engine
    expect(judgeCache({ tag: 'main:s', cur, prevOwn: own, prevSlot: { ...own, label: 'Vorwärmen' }, timings: tm })!.reason).toMatch(/^Engine hat den Cache verworfen/)
  })

  it('Client markiert abgebrochene Requests im Slot-Register', async () => {
    srv = await startMockServer([{ content: 'a' }])
    const ctl = new AbortController()
    ctl.abort()
    await expect(chatCompletion({ model: cfg(srv.url), messages: [{ role: 'user', content: 'x', createdAt: 1 }], signal: ctl.signal, cacheTag: 'main:s', cacheLabel: 'Vorwärmen' })).rejects.toThrow()
    const e = lastOnSlot(srv.url.replace(/\/+$/, '').replace(/\/v1$/, ''))!
    expect(e.label).toBe('Vorwärmen')
    expect(e.aborted).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
const extendsMsgs = (a: object[], b: object[]): boolean => JSON.stringify(b.slice(0, a.length)) === JSON.stringify(a)

describe('Harness-Ursachen behoben', () => {
  it('FORGE.md: nach dem Lernen bleibt der Systemprompt der Sitzung gleich, neue Zeilen stehen in der Kontext-Nachricht', async () => {
    await writeFile(join(cwd, PROJECT_MEMORY_FILE), `# Projekt\n\nBuild: node build.js\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- alte Regel eins\n`)
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }, { content: 'ok' }])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const runOnce = async (userInput: string): Promise<void> => {
      await agent.startRun(baseOpts(srv!.url, { messages: [...history], userInput }), (e) => { if (e.type === 'message') history.push(e.message) })
    }
    await runOnce('Was baut das Projekt?')
    appendLearned(cwd, 'neue Regel zwei: vor dem Build immer npm ci')
    await runOnce('Und wie teste ich?')
    const sys = srv.requests.map((r) => JSON.stringify((r.body.messages as object[])[0]))
    expect(sys[1]).toBe(sys[0])
    expect(sys[1]).not.toContain('neue Regel zwei')
    const ctx = (srv.requests[1].body.messages as { role: string; content: string }[]).filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_CONTEXT_PREFIX))
    expect(ctx.at(-1)?.content).toContain('neue Regel zwei')
    expect(extendsPrompt(srv.requests[0].body, srv.requests[1].body)).toBe(true)
    // Welle 72: Benutzer bearbeitet FORGE.md selbst -> Systemprompt bleibt byte-gleich, der neue Stand steht einmal im Laufkontext
    await writeFile(join(cwd, PROJECT_MEMORY_FILE), `# Projekt\n\nBuild: node build2.js\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- alte Regel eins\n- neue Regel zwei: vor dem Build immer npm ci\n`)
    const ev: RunEvent[] = []
    await agent.startRun(baseOpts(srv.url, { messages: [...history], userInput: 'Und jetzt?' }), (e) => ev.push(e))
    expect((srv.requests[2].body.messages as object[])[0]).toEqual((srv.requests[0].body.messages as object[])[0])
    expect(JSON.stringify((srv.requests[2].body.messages as object[]).slice(1))).toContain('build2.js')
    expect(extendsPrompt(srv.requests[1].body, srv.requests[2].body)).toBe(true)
    expect(statsEv(ev).find((s) => s.pendingCache)?.pendingCache?.reason).toBeUndefined()
  })

  it('projectMemoryParts: neu angelegte FORGE.md (nur automatischer Kopf) zaehlt wie keine Datei, gelernte Zeilen getrennt', () => {
    expect(projectMemoryParts(`${PROJECT_MEMORY_AUTO_HEAD}\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- Regel A`)).toEqual({ head: '', learned: ['- Regel A'] })
    expect(projectMemoryParts(`# Kopf\n\nBuild: make\n\n${PROJECT_MEMORY_LEARNED_HEADING}\n- Regel A`)).toEqual({ head: '# Kopf\n\nBuild: make', learned: ['- Regel A'] })
    expect(projectMemoryParts('')).toEqual({ head: '', learned: [] })
  })

  it('Kompression: mit Abstand unter die Schwelle, und der naechste Lauf nimmt denselben komprimierten Stand (kein Neuaufbau)', async () => {
    // Prosa-Dateien (kein Umriss beim Kuerzen); usage.prompt_tokens 0 -> keine Kalibrierung, Schaetzung = Zeichen/3,5
    const U = { usage: { prompt_tokens: 0, completion_tokens: 5 } }
    const text = (i: number): string => Array.from({ length: 60 }, (_, k) => `Absatz ${i}.${k}: erfundener Beispieltext ohne Bedeutung fuer den Test.`).join('\n')
    const reads: MockTurn[] = []
    for (let i = 0; i < 8; i++) {
      await writeFile(join(cwd, `f${i}.txt`), text(i))
      reads.push({ ...U, toolCalls: [{ name: 'read_file', arguments: { path: `f${i}.txt` } }] })
    }
    srv = await startMockServer([...reads, { ...U, content: '## Fertig\nGelesen.' }, { ...U, content: 'Weiter.' }, { ...U, content: 'Fertig.' }])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const ev1: RunEvent[] = []
    // Welle 13b: die Schaetzung zaehlt die Tool-Definitionen mit (wie der Server) - Fenster so gross, dass System + Tools klein bleiben
    const opts = (over: Partial<RunOptions>) => baseOpts(srv!.url, { compressThresholdPct: 40, loopGuard: false, model: { contextWindow: 32000 } as ModelConfig, ...over })
    await agent.startRun(opts({ userInput: 'Lies f0 bis f7.' }), (e) => { ev1.push(e); if (e.type === 'message') history.push(e.message) })
    const comp = ev1.filter((e) => e.type === 'compressed')
    expect(comp.length).toBeGreaterThanOrEqual(1)
    // Mit Abstand komprimiert: danach deutlich unter der Schwelle (nicht in jeder Runde erneut)
    expect(comp.length).toBeLessThanOrEqual(2)
    const afterComp = statsEv(ev1)[statsEv(ev1).findIndex((s, i) => i > 0 && ev1.indexOf(comp[0]) < ev1.indexOf(ev1.filter((e) => e.type === 'context_stats')[i]))]
    expect(afterComp.usedPct).toBeLessThan(40 * 0.75)
    const n1 = srv.requests.length
    const ev2: RunEvent[] = []
    await agent.startRun(opts({ messages: [...history], userInput: 'Noch eine Frage?' }), (e) => { ev2.push(e); if (e.type === 'message') history.push(e.message) })
    // Lauf 2 komprimiert nicht neu und setzt den letzten Request von Lauf 1 fort (gleicher komprimierter Stand)
    expect(ev2.filter((e) => e.type === 'compressed')).toHaveLength(0)
    expect(extendsPrompt(srv.requests[n1 - 1].body, srv.requests[n1].body)).toBe(true)
    expect(JSON.stringify(srv.requests[n1].body.messages).includes('Früher gelesen (Inhalt gekürzt')).toBe(true)
    expect(measured(ev2).at(-1)!.cacheHitPct!).toBeGreaterThanOrEqual(80)
    // Lauf 3 ebenfalls
    await agent.startRun(opts({ messages: [...history], userInput: 'Und noch eine?' }), () => {})
    expect(extendsPrompt(srv.requests[n1].body, srv.requests[n1 + 1].body)).toBe(true)
  })

  it('Etappen: Systemprompt und Tool-Liste wie in der set_tasks-Runde; set_tasks in der Etappe meldet "nicht verfügbar"', async () => {
    srv = await startMockServer([
      { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'Zeile drei', files: ['a.txt'] }] } }] },
      { toolCalls: [{ name: TASKS_TOOL, arguments: { tasks: [{ title: 'nochmal', files: ['a.txt'] }] } }] },
      write('eins\nzwei\ndrei\n'), verify, { content: '## Fertig\n- Geändert: a.txt' }
    ])
    const ev: RunEvent[] = []
    await new ForgeAgent().startRun(baseOpts(srv.url, { stages: true }), (e) => ev.push(e))
    const r = srv.requests.map((x) => x.body)
    expect(JSON.stringify((r[1].messages as object[])[0])).toBe(JSON.stringify((r[0].messages as object[])[0]))
    expect(JSON.stringify(r[1].tools)).toBe(JSON.stringify(r[0].tools))
    const tm = msgsOf(ev).filter((m) => m.role === 'tool' && m.toolName === TASKS_TOOL)
    expect(tm[1].content).toContain('nicht verfügbar')
    expect((ev.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    // Welle 30 Punkt 6: die Etappe haengt nur an - kein Neuaufbau, kein Grund in der Prognose
    expect(statsEv(ev).filter((s) => s.pendingCache?.reason === REASON_STAGE)).toHaveLength(0)
    expect(extendsMsgs(r[0].messages as object[], r[1].messages as object[])).toBe(true)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toContain('drei')
  })
})
