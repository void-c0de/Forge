// KV-Cache-Langlauf (adversarial): ein langer Lauf mit >10 Runden, Tool-Ausgaben, verify rot -> gruen, Reflexion, Kritiker-Befund,
// Notizblock, Lernaufruf und Auto-Kompression an der Schwelle - danach weitere Nachrichten derselben Sitzung. Geprueft wird JEDES
// Request-Paar auf dem einen Cache-Platz: der vorige Request (ohne die letzte Antwort) muss exaktes Praefix des naechsten sein.
// Jede Abweichung muss bewusst sein und mit Grund angezeigt werden (Prognose in der Wartezeile bzw. Grund in der Runden-Liste).
// Nur erfundene Testdaten; Modell = Mock-Server (simuliert einen Cache-Platz mit timings).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { REASON_AFTER_STAGES, REASON_COMPRESSED, resetKvRegistry } from '../src/core/llm/kvcache'
import { LEARN_HARNESS_PREFIX } from '../src/core/memory/learn'
import { HARNESS_CRITIC_PREFIX, HARNESS_NOTES_PREFIX, type CacheRound, type ChatMessage, type ContextStats, type MemoryPoint, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  resetKvRegistry()
  cwd = await mkdtemp(join(tmpdir(), 'forge-kvlang-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
  // Erfundene Prosa-Dateien als "grosse" Tool-Ausgaben (kein Code -> beim Kuerzen nur Umriss-Kopf)
  for (let i = 0; i < 6; i++) {
    await writeFile(join(cwd, `f${i}.txt`), Array.from({ length: 60 }, (_, k) => `Absatz ${i}.${k}: erfundener Beispieltext ohne Bedeutung für den Langlauf-Test.`).join('\n'))
  }
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

type Body = Record<string, unknown> & { messages: { role: string; content: string }[]; tools?: object[]; chat_template_kwargs?: Record<string, unknown> }
type Kind = 'main' | 'critic' | 'learn' | 'summary' | 'prewarm' | 'other'

/** Art eines Requests (wer hat ihn geschickt) - nur aus dem Body, wie ihn der Server sieht. */
function kindOf(b: Body): Kind {
  const sys = b.messages[0]?.role === 'system' ? b.messages[0].content : ''
  if (sys.startsWith('Du leitest')) return 'learn'
  // Lernaufruf als Fortsetzung der Unterhaltung (gleiches Praefix + Tools, tool_choice auto bei unbekannter Engine, Harness-Anweisung am Ende)
  if (b.messages.at(-1)?.content?.startsWith?.(LEARN_HARNESS_PREFIX)) return 'learn'
  if (sys.startsWith('Du fasst Verlaeufe')) return 'summary'
  if (!b.tools?.length) return 'other'
  if (b.max_tokens === 1) return 'prewarm'
  const last = b.messages.at(-1)
  if (last?.role === 'user' && last.content.startsWith(HARNESS_CRITIC_PREFIX)) return 'critic'
  return 'main'
}

/** b setzt a nur fort: gleiche Tools, gleicher Template-Anfang (reasoning_effort), a.messages ist exaktes Praefix von b.messages. */
function extendsPrompt(a: Body, b: Body): boolean {
  if (JSON.stringify(a.tools) !== JSON.stringify(b.tools)) return false
  if (a.chat_template_kwargs?.reasoning_effort !== b.chat_template_kwargs?.reasoning_effort) return false
  if (a.model !== b.model || b.messages.length < a.messages.length) return false
  return a.messages.every((m, i) => JSON.stringify(m) === JSON.stringify(b.messages[i]))
}
/** Index der ersten abweichenden Nachricht (fuer verstaendliche Fehlermeldungen). */
function firstDiff(a: Body, b: Body): number {
  const k = a.messages.findIndex((m, i) => JSON.stringify(m) !== JSON.stringify(b.messages[i]))
  return k < 0 ? a.messages.length : k
}

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 30000, temperature: 0, maxTokens: 512, ...over })
// usage.prompt_tokens 0 -> keine Kalibrierung: die Schaetzung (Zeichen/3,5) entscheidet ueber die Kompression (deterministisch)
const U = { usage: { prompt_tokens: 0, completion_tokens: 5 } }
const t = (turn: MockTurn): MockTurn => ({ ...U, ...turn })
const VERIFY_DREI = `node -e "const f=require('fs').readFileSync('a.txt','utf8');if(!f.includes('drei')){console.error('FAIL: drei fehlt');process.exit(1)}console.log('ok')"`
const read = (p: string, reasoning?: string): MockTurn => t({ reasoning, toolCalls: [{ name: 'read_file', arguments: { path: p } }] })
const write = (content: string, text?: string): MockTurn => t({ content: text, toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content } }] })
const verify: MockTurn = t({ toolCalls: [{ name: 'verify', arguments: {} }] })

interface RunLog { events: RunEvent[] }

/** Analyse aller Requests: jede Abweichung vom exakten Praefix mit Erklaerung (oder ohne -> Testfehler). */
function analyze(reqs: Body[], pendings: { reason?: string }[], rounds: CacheRound[]) {
  const kinds = reqs.map(kindOf)
  const mainIdx = kinds.map((k, i) => (k === 'main' ? i : -1)).filter((i) => i >= 0)
  const report: string[] = []
  const errors: string[] = []
  let lastMain: Body | null = null
  for (let i = 0; i < reqs.length; i++) {
    const k = kinds[i]
    const cur = reqs[i]
    const m = mainIdx.indexOf(i) // laufende Nummer des Agenten-Requests (Prognose/Runde)
    if (i > 0) {
      const prev = reqs[i - 1]
      const pk = kinds[i - 1]
      if (k === 'learn') {
        // Lernen setzt den letzten Agenten-Request fort (gleiche Tools, gleiches Praefix) -> verdraengt den Cache nicht
        if (!lastMain || !extendsPrompt(lastMain, cur)) errors.push(`#${i}: Lernaufruf setzt den letzten Agenten-Request nicht fort`)
        if (cur.tool_choice !== 'auto') errors.push(`#${i}: Lernaufruf mit anderem tool_choice (Engine unbekannt -> auto)`)
        report.push(`#${i} learn: Fortsetzung der Unterhaltung (tool_choice auto)`)
      } else if (k === 'summary' || k === 'other') {
        report.push(`#${i} ${k}: Zwischenaufruf (eigener Prompt, belegt den Cache-Platz)`)
      } else if (k === 'prewarm') {
        // Vorwaermen: genau der bisherige Agenten-Praefix (+ letzte Antwort) - holt ihn nach einem Zwischenaufruf zurueck
        if (!lastMain || !extendsPrompt(lastMain, cur)) errors.push(`#${i}: Vorwaermen setzt den letzten Agenten-Request nicht fort`)
        report.push(`#${i} prewarm: setzt den letzten Agenten-Request fort${pk === 'main' || pk === 'critic' ? '' : ` (holt den Platz nach ${pk} zurueck)`}`)
      } else if (extendsPrompt(prev, cur) || (pk === 'learn' && k === 'main' && extendsPrompt({ ...prev, messages: prev.messages.slice(0, -1) }, cur))) {
        // exaktes Praefix: kein Neuaufbau-Grund erlaubt (sonst waere die Anzeige falsch)
        if (k === 'main' && pendings[m]?.reason) errors.push(`#${i}: Praefix unveraendert, aber Prognose nennt Grund "${pendings[m].reason}"`)
        if (k === 'main' && rounds[m]?.miss) errors.push(`#${i}: Praefix unveraendert, aber Runde als Fehltreffer markiert (${rounds[m].reason})`)
      } else if (k === 'main' && pendings[m]?.reason === REASON_COMPRESSED) {
        report.push(`#${i} main: Kompression (gewollt, Grund angezeigt) – Abweichung ab Nachricht ${firstDiff(prev, cur)}`)
        if (rounds[m]?.miss) errors.push(`#${i}: Kompression darf nicht als gelber Fehltreffer erscheinen`)
      } else if (k === 'main' && pk === 'critic' && lastMain && extendsPrompt(lastMain, cur)) {
        // Kritiker "OK": der Pruefauftrag bleibt nicht im Verlauf - nur sein Ende faellt weg, der Agenten-Praefix bleibt
        report.push(`#${i} main: nach Kritiker-OK – setzt den letzten Agenten-Request fort (nur Kritiker-Auftrag verworfen)`)
        if (rounds[m]?.miss) errors.push(`#${i}: nach Kritiker-OK als Fehltreffer markiert (${rounds[m].reason})`)
      } else if (k === 'main' && (pk === 'learn' || pk === 'summary') && lastMain && extendsPrompt(lastMain, cur)) {
        const r = pendings[m]?.reason ?? ''
        report.push(`#${i} main: nach Zwischenaufruf (${pk}) – Agenten-Praefix unveraendert, Grund angezeigt: "${r}"`)
        if (!/^Zwischenaufruf \((Lernen|Zusammenfassung)\)/.test(r)) errors.push(`#${i}: Zwischenaufruf ${pk} ohne angezeigten Grund (Prognose: "${r}")`)
        if (!rounds[m]?.reason?.startsWith('Zwischenaufruf')) errors.push(`#${i}: Runden-Liste nennt den Zwischenaufruf nicht (${rounds[m]?.reason})`)
      } else {
        errors.push(`#${i} ${k} (nach #${i - 1} ${pk}): Praefix gebrochen ab Nachricht ${firstDiff(prev, cur)} ohne angezeigten Grund (Prognose: "${pendings[m]?.reason ?? '-'}")`)
      }
    }
    if (k === 'main' || k === 'prewarm') lastMain = cur
  }
  return { kinds, mainIdx, report, errors }
}

function collect(ev: RunEvent[]) {
  const stats = ev.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: ContextStats }).stats)
  const pendings = stats.filter((s) => s.pendingCache).map((s) => s.pendingCache!)
  // Jede Agenten-Runde haengt genau eine CacheRound an (neues Objekt am Ende der Liste)
  const rounds: CacheRound[] = []
  let last: CacheRound | undefined
  for (const s of stats) {
    const r = s.cacheHistory?.at(-1)
    if (r && r !== last) { rounds.push(r); last = r }
  }
  return { pendings, rounds }
}

function script(): MockTurn[] {
  return [
    t({ toolCalls: [{ name: 'notes', arguments: { action: 'set', text: 'Ziel: Zeile drei in a.txt. Kontext: f0-f5.' } }] }), // 1
    read('f0.txt', 'Erst den Kontext lesen.'), // 2 (Denktext wird nie zurueckgesendet)
    read('f1.txt'), // 3
    t({ toolCalls: [{ name: 'list_files', arguments: {} }] }), // 4
    read('f2.txt'), // 5
    write('eins\nzwei\n'), // 6 (falsch)
    verify, // 7 rot -> Fehlerstellen, Reflexion verlangt
    write('eins\nzwei\ndrei\n', 'Hypothese: Zeile drei fehlt\nBeleg: FAIL: drei fehlt\nÄnderung: Zeile drei anhängen'), // 8
    verify, // 9 gruen (Lernaufruf erst nach der Rundenschleife)
    read('f3.txt'), // 10
    read('f4.txt'), // 11
    read('f5.txt'), // 12
    t({ content: '## Fertig\n- Geändert: a.txt' }), // 13 -> Kritiker
    t({ content: 'KRITIK: MÄNGEL\n- a.txt: Zeilenende am Schluss prüfen' }), // Kritiker 1
    write('eins\nzwei\ndrei\n'), // 14
    verify, // 15
    t({ content: '## Fertig\n- Geändert: a.txt (Zeilenende geprüft)' }), // 16 -> Kritiker 2
    t({ content: 'KRITIK: OK' }), // Kritiker 2
    t({ content: 'Regel: Fehlende Pflichtzeilen vor dem Testlauf ergänzen.' }), // Lernen (nach der Rundenschleife)
    // zweite und dritte Nachricht der Sitzung
    t({ content: 'a.txt hat jetzt drei Zeilen.' }),
    read('f0.txt'),
    t({ content: 'f0 beginnt mit Absatz 0.0.' })
  ]
}

function opts(url: string, over: Partial<RunOptions> = {}, model: Partial<ModelConfig> = {}): RunOptions {
  const memory = {
    recall: () => [],
    remember: (p: { title: string; body: string; tags: string[] }): MemoryPoint => ({ id: 'p1', ...p, createdAt: 1, updatedAt: 1, uses: 0 }) as unknown as MemoryPoint,
    list: () => []
  }
  return {
    runId: `kvl-${++n}`, sessionId: 'langlauf', cwd, mode: 'auto', messages: [], userInput: 'Behebe den Fehler: a.txt braucht die Zeile drei. Lies vorher f0 bis f5 als Kontext.',
    maxToolRounds: 40, commandTimeoutSec: 20, maxOutputLines: 200, compressThresholdPct: 40, verifyCommand: VERIFY_DREI,
    stages: false, autoLearn: false, projectMemory: false, notes: true, reflection: true, criticReview: true, effortHints: true,
    memory: memory as unknown as RunOptions['memory'],
    ...over,
    model: cfg(url, { thinking: 'adaptive', ...model })
  }
}

async function longSession(model: Partial<ModelConfig> = {}, prewarm = false) {
  srv = await startMockServer(script())
  const agent = new ForgeAgent()
  const history: ChatMessage[] = []
  const all: RunEvent[] = []
  let cacheHistory: CacheRound[] | undefined
  const run = async (userInput?: string): Promise<RunLog> => {
    const events: RunEvent[] = []
    // Welle 13b: der Mock zaehlt Prompt-Tokens wie ein echter Server (inkl. Tool-Definitionen) und Forge rechnet damit. Fenster 30000
    // mit 43 % (Welle 14: drei Hintergrund-Tools mehr in der Tool-Liste, vorher 42 %): Lauf 1 erreicht die Grenze (12900) einmal,
    // danach bleibt genug Abstand fuer die beiden Folgenachrichten.
    await agent.startRun(opts(srv!.url, { messages: [...history], cacheHistory, compressThresholdPct: 43, ...(userInput ? { userInput } : {}) }, model), (e) => {
      events.push(e)
      all.push(e)
      if (e.type === 'message') history.push(e.message)
      if (e.type === 'context_stats' && e.stats.cacheHistory) cacheHistory = e.stats.cacheHistory
    })
    return { events }
  }
  const r1 = await run()
  if (prewarm) {
    // Vorwaermen nach dem Lauf (wie die App, sobald der Lauf fertig ist): gleicher Praefix wie der naechste Request, max_tokens 1
    srv.push(t({ content: '.' }))
    const p = await agent.prewarm(opts(srv.url, { messages: [...history], userInput: '' }, model))
    expect(p.ok).toBe(true)
  }
  const r2 = await run('Wie viele Zeilen hat a.txt jetzt?')
  const r3 = await run('Womit beginnt f0.txt?')
  return { r1, r2, r3, all, history, reqs: srv.requests.map((r) => r.body as Body) }
}

describe('KV-Cache-Langlauf: jedes Request-Paar auf dem Cache-Platz', () => {
  it('adaptives Denken: >10 Runden, rot -> gruen, Reflexion, Kritiker, Notizblock, Lernen, Kompression; danach 2 weitere Nachrichten', async () => {
    const { r1, r2, r3, all, reqs } = await longSession()
    for (const r of [r1, r2, r3]) expect((r.events.find((e) => e.type === 'done') as { status: string }).status).toBe('success')
    expect(srv!.remaining()).toBe(0)
    // Das Szenario hat wirklich alles ausgeloest
    expect(r1.events.filter((e) => e.type === 'verify_result').map((e) => (e as { ok: boolean }).ok)).toEqual([false, true, true])
    expect(r1.events.some((e) => e.type === 'compressed')).toBe(true)
    expect(r1.events.some((e) => e.type === 'memory')).toBe(true)
    // Lernaufruf erst nach dem letzten Agenten-/Kritiker-Request des Laufs (nicht mitten in der Rundenschleife)
    const kinds = reqs.map(kindOf)
    const learnAt = kinds.indexOf('learn')
    expect(kinds.slice(0, learnAt).filter((k) => k === 'main').length).toBe(r1.events.filter((e) => e.type === 'context_stats' && (e as { stats: ContextStats }).stats.pendingCache).length)
    expect(kinds[learnAt - 1]).toBe('critic')
    expect(r1.events.filter((e) => e.type === 'loop_guard' && (e as { kind: string }).kind === 'critic')).toHaveLength(2)
    const { pendings, rounds } = collect(all)
    const a = analyze(reqs, pendings, rounds)
    expect(a.mainIdx.length).toBeGreaterThanOrEqual(15)
    expect(pendings).toHaveLength(a.mainIdx.length)
    expect(rounds).toHaveLength(a.mainIdx.length)
    if (process.env.KV_REPORT) (await import('node:fs')).writeFileSync(process.env.KV_REPORT, [...a.report, '--- Fehler:', ...a.errors, '--- Arten:', a.kinds.join(' '), '--- Prognosen:', ...pendings.map((p, i) => `${i} reuse=${p.reuseTokensEst} neu=${p.newTokensEst} ${p.reason ?? ''}`), '--- Runden:', ...rounds.map((r, i) => `${i} hit=${r.cacheHitPct} eval=${r.promptEvalTokens} miss=${r.miss} ${r.reason ?? ''}`)].join('\n'))
    expect(a.errors, a.report.join('\n')).toEqual([])
    // Bewusste Abweichungen: genau die erwarteten Arten
    expect(a.report.some((l) => l.includes('Kompression'))).toBe(true)
    // Bewusst geaendert: der Lernaufruf ist kein fremder Zwischenaufruf mehr, die naechste Nachricht findet ihr Praefix im Cache
    expect(a.report.some((l) => l.includes('learn: Fortsetzung der Unterhaltung'))).toBe(true)
    // Lauf 1 selbst: keine einzige Runde als Fehltreffer (Lernen mitten im Lauf hatte vorher alles neu einlesen lassen)
    const n1 = r1.events.filter((e) => e.type === 'context_stats' && (e as { stats: ContextStats }).stats.pendingCache).length
    expect(rounds.slice(0, n1).filter((r) => r.miss)).toEqual([])

    // Systemprompt, Tool-Liste und Template-Anfang in allen Agenten-/Kritiker-Requests gleich
    const agentReqs = reqs.filter((_, i) => a.kinds[i] === 'main' || a.kinds[i] === 'critic')
    expect(new Set(agentReqs.map((r) => JSON.stringify(r.messages[0]))).size).toBe(1)
    expect(new Set(agentReqs.map((r) => JSON.stringify(r.tools))).size).toBe(1)
    // chat_template_kwargs: reasoning_effort in JEDEM Request gleich (auch Zwischenaufrufe); ausser enable_thinking (haengt nur einen
    // leeren Denkblock ans Prompt-Ende, adaptives Denken) gibt es keine weiteren Schalter
    expect(new Set(reqs.map((r) => r.chat_template_kwargs?.reasoning_effort))).toEqual(new Set(['medium']))
    expect(new Set(reqs.map((r) => r.reasoning_effort))).toEqual(new Set(['medium']))
    for (const r of agentReqs) {
      const { enable_thinking: et, ...rest } = r.chat_template_kwargs ?? {}
      expect(rest).toEqual({ reasoning_effort: 'medium' })
      expect(et === undefined || et === false).toBe(true)
      expect(r.cache_prompt).toBe(true)
    }
    // Denktext wird nie zurueckgesendet (sonst waere der Verlauf vorne je nach Template anders)
    for (const r of reqs) expect(JSON.stringify(r.messages)).not.toContain('Erst den Kontext lesen.')

    // Notizblock: nach der Kompression genau einmal im Verlauf (am Ende eingefuegt, nicht vorne)
    const afterComp = reqs[a.mainIdx[pendings.findIndex((p) => p.reason === REASON_COMPRESSED)]]
    const notes = afterComp.messages.filter((m) => m.role === 'user' && m.content.startsWith(HARNESS_NOTES_PREFIX))
    expect(notes).toHaveLength(1)
    expect(afterComp.messages.at(-1)!.content.startsWith(HARNESS_NOTES_PREFIX)).toBe(true)

    // Weitere Nachrichten der Sitzung: keine neue Kompression, kein Fehltreffer (auch direkt nach dem Lernaufruf, ohne Vorwaermen)
    for (const r of [r2, r3]) expect(r.events.some((e) => e.type === 'compressed')).toBe(false)
    const tail = rounds.slice(-2)
    for (const r of tail) {
      expect(r.miss).toBe(false)
      expect(r.cacheHitPct).toBeGreaterThanOrEqual(80)
    }
    // Ohne Zwischenaufruf/Kompression kommt jede Agenten-Runde fast ganz aus dem Cache (Mock: ein Platz, gemeinsames Praefix)
    a.mainIdx.forEach((reqI, m) => {
      if (m === 0 || pendings[m].reason) return
      const prevKind = a.kinds[reqI - 1]
      if (prevKind === 'summary') return
      expect(rounds[m].cacheHitPct, `Agenten-Request #${reqI}`).toBeGreaterThanOrEqual(70)
    })
  }, 60_000)

  it('Denken immer an (auto) + Vorwaermen nach dem Lauf: chat_template_kwargs byte-gleich, kein Fehltreffer in der ganzen Sitzung', async () => {
    const { reqs, all } = await longSession({ thinking: 'auto' }, true)
    const agentReqs = reqs.filter((r) => kindOf(r) === 'main' || kindOf(r) === 'critic')
    expect(agentReqs.length).toBeGreaterThanOrEqual(15)
    // Lernaufrufe: nur enable_thinking=false zusaetzlich (haengt einen leeren Denkblock ans Prompt-ENDE, Praefix bleibt gleich)
    for (const r of reqs.filter((x) => kindOf(x) === 'learn')) expect(r.chat_template_kwargs).toEqual({ reasoning_effort: 'medium', enable_thinking: false })
    expect(new Set(agentReqs.map((r) => JSON.stringify(r.chat_template_kwargs)))).toEqual(new Set([JSON.stringify({ reasoning_effort: 'medium' })]))
    // reasoning_budget ist ein Request-Feld (nicht im Prompt) - darf je Schwierigkeit wechseln, steht aber nie in den kwargs
    for (const r of agentReqs) expect(r.chat_template_kwargs).not.toHaveProperty('reasoning_budget_tokens')
    // Mit Vorwaermen nach Lauf 1: der Lernaufruf am Laufende kostet die naechste Nachricht nichts mehr
    const { pendings, rounds } = collect(all)
    const a = analyze(reqs, pendings, rounds)
    expect(a.errors, a.report.join('\n')).toEqual([])
    expect(a.kinds.filter((k) => k === 'prewarm')).toHaveLength(1)
    expect(a.report.some((l) => l.includes('prewarm') && l.includes('nach learn'))).toBe(true)
    expect(rounds.filter((r) => r.miss)).toEqual([])
  }, 60_000)
})

describe('KV-Cache ueber Laufgrenzen', () => {
  it('Kalibrierung bleibt je Sitzung erhalten: die naechste Nachricht komprimiert nicht wegen einer Schaetzung mit Faktor 1', async () => {
    // Server meldet sehr wenige Prompt-Tokens -> Kalibrierung 0,5 (die Zeichen-Schaetzung ueberschaetzt hier um das Doppelte)
    const few = { usage: { prompt_tokens: 1, completion_tokens: 5 } }
    const reads: MockTurn[] = Array.from({ length: 6 }, (_, i) => ({ ...few, toolCalls: [{ name: 'read_file', arguments: { path: `f${i}.txt` } }] }))
    srv = await startMockServer([...reads, { ...few, content: 'Gelesen.' }, { ...few, content: 'Antwort zwei.' }])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const o = (over: Partial<RunOptions>) => opts(srv!.url, { notes: false, reflection: false, criticReview: false, effortHints: false, memory: undefined, loopGuard: false, ...over }, { contextWindow: 20000 })
    const ev1: RunEvent[] = []
    await agent.startRun(o({ userInput: 'Lies f0 bis f5.' }), (e) => { ev1.push(e); if (e.type === 'message') history.push(e.message) })
    expect(ev1.some((e) => e.type === 'compressed')).toBe(false)
    const ev2: RunEvent[] = []
    await agent.startRun(o({ messages: [...history], userInput: 'Und jetzt?' }), (e) => ev2.push(e))
    expect(ev2.some((e) => e.type === 'compressed')).toBe(false)
    // Anfang von Lauf 2 (Welle 13b: noch keine Server-Zaehlung in diesem Lauf -> kalibrierte Schaetzung): kalibriert unter der
    // Schwelle, unkalibriert (Faktor 1) darueber
    const start2 = ev2.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: ContextStats }).stats)[0]!
    expect(start2.usedPct).toBeLessThan(40)
    expect(start2.usedPct * 2).toBeGreaterThanOrEqual(40)
    const reqs = srv.requests.map((r) => r.body as Body)
    expect(extendsPrompt(reqs.at(-2)!, reqs.at(-1)!)).toBe(true)
  }, 30_000)

  it('Folgenachricht nach Etappen: Welle 30 - die Etappen haben den Verlauf fortgesetzt, die Folgenachricht haengt nur an (kein Neuaufbau)', async () => {
    srv = await startMockServer([
      t({ toolCalls: [{ name: 'set_tasks', arguments: { tasks: [{ title: 'Zeile drei', files: ['a.txt'] }] } }] }),
      read('f0.txt'), read('f1.txt'), read('f2.txt'),
      write('eins\nzwei\ndrei\n'), verify, t({ content: '## Fertig\n- Geändert: a.txt' }),
      t({ content: 'Erledigt in einer Etappe.' })
    ])
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const o = (over: Partial<RunOptions>) => opts(srv!.url, { stages: true, notes: false, reflection: false, criticReview: false, effortHints: false, memory: undefined, ...over })
    await agent.startRun(o({}), (e) => { if (e.type === 'message') history.push(e.message) })
    const ev: RunEvent[] = []
    await agent.startRun(o({ messages: [...history], userInput: 'Was wurde gemacht?' }), (e) => ev.push(e))
    const { pendings, rounds } = collect(ev)
    if (process.env.KV_REPORT) (await import('node:fs')).writeFileSync(process.env.KV_REPORT + '.stages', JSON.stringify({ pendings, rounds }, null, 1))
    expect(pendings[0].reason).not.toBe(REASON_AFTER_STAGES)
    expect(pendings[0].reason).toBeUndefined()
    expect(rounds[0].miss).toBe(false)
    const reqs = srv.requests.map((r) => r.body as Body)
    expect(extendsPrompt(reqs.at(-2)!, reqs.at(-1)!)).toBe(true)
  }, 30_000)
})
