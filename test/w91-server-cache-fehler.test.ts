// Welle 91: Befund „Wahrscheinlich ein bekannter Fehler des Modell-Servers“ (der Server verwirft bei Modellen mit Rückspring-Punkten
// seine Punkte und liest den ganzen Chat jedes Mal neu). Der Befund entsteht nur aus Zahlen - und nie bei Modellwechsel, Neustart,
// Entladen, anderem Chat auf dem einzigen Platz, Kürzen, Abzweig, geänderter Werkzeugliste oder der Engine Strata.
// Nur erfundene Testdaten; Modell = Mock-Server auf 127.0.0.1.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import {
  judgeCache, merkeServerFehler, promptSegments, resetKvRegistry, SERVER_FEHLER_RUNDEN, SERVER_FEHLER_SATZ, serverFehlerFolge, serverFehlerFor, serverGesund,
  TIP_PREFIX, type CacheVerdict, type PromptSeg, type SentPrompt
} from '../src/core/llm/kvcache'
import { resetEngineRegistry, setEngineInfo } from '../src/core/llm/engine'
import { cacheFehlerItem } from '../src/main/doctor'
import type { ChatMessage, ContextStats, ModelConfig, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

const SYS = { role: 'system', content: 'S'.repeat(8000) }
const hist = (n: number): { role: string; content: string }[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${'x'.repeat(4000)}` }))
const TOOLS = [{ type: 'function', function: { name: 'read_file' } }]
const segs = (msgs: object[], o: { model?: string; tools?: object[] } = {}): PromptSeg[] => promptSegments(o.model ?? 'm', 'k', msgs, o.tools ?? TOOLS)
const sent = (tag: string, s: PromptSeg[], mehr: Partial<SentPrompt> = {}): SentPrompt => ({ tag, segs: s, at: 1, ...mehr })
const t = (cache: number, neu: number): { cacheTokens: number; promptEvalTokens: number; promptEvalMs: number } => ({ cacheTokens: cache, promptEvalTokens: neu, promptEvalMs: neu / 3 })
const prevOwn = sent('main:s', segs([SYS, ...hist(10)]))
const cur = segs([SYS, ...hist(11)])
const HYBRID = { hybrid: true }
/** Die Runde, um die es geht: Anfang unverändert, eigener Aufruf zuletzt auf dem Platz, fast nichts wiederverwendet. */
const verworfen = (): CacheVerdict => judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 12000), firstTokenMs: 4300 })!

describe('Welle 91: judgeCache markiert nur den echten Fall', () => {
  it('Anfang unverändert, kein Aufruf dazwischen, nichts wiederverwendet -> verworfen', () => {
    const v = verworfen()
    expect(v.reason).toMatch(/^Engine hat den Cache verworfen/) // Wortlaut der einzelnen Runde bleibt
    expect(v.verworfen).toBe(true)
  })
  it('Treffer und kleine Runden: nicht verworfen', () => {
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(11000, 1000) })!.verworfen).toBeUndefined()
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 600) })!.verworfen).toBeUndefined()
  })
  it('Modellwechsel und geänderte Werkzeugliste', () => {
    expect(judgeCache({ tag: 'main:s', cur: segs([SYS, ...hist(11)], { model: 'anderes' }), prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!.verworfen).toBeUndefined()
    const mehr = [...TOOLS, { type: 'function', function: { name: 'notes' } }]
    expect(judgeCache({ tag: 'main:s', cur: segs([SYS, ...hist(11)], { tools: mehr }), prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!.verworfen).toBeUndefined()
  })
  it('Kürzen (Zusammenfassen, Etappe, frischer Kontext) und vorne geänderter Verlauf', () => {
    for (const hint of ['compressed', 'stage', 'after_stages', 'fresh', 'piggyback', 'after_fresh'] as const) {
      expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, hint, timings: t(0, 12000) })!.verworfen, hint).toBeUndefined()
    }
    const h = hist(11)
    h[2] = { role: 'user', content: '[Ausgabe entfernt]' }
    expect(judgeCache({ tag: 'main:s', cur: segs([SYS, ...h]), prevOwn, prevSlot: prevOwn, timings: t(0, 12000) })!.verworfen).toBeUndefined()
  })
  it('anderer Chat bzw. Forge-Zwischenaufruf auf dem einzigen Platz, abgebrochener Aufruf', () => {
    const anderer = sent('main:anders', segs([{ role: 'system', content: 'X'.repeat(9000) }]))
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: anderer, timings: t(0, 12000) })!.verworfen).toBeUndefined()
    const lernen = sent('Lernen', segs([{ role: 'system', content: 'Du leitest Regeln ab.' }], { tools: [] }))
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: lernen, timings: t(0, 12000) })!.verworfen).toBeUndefined()
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: { ...prevOwn, label: 'Vorwärmen', aborted: true }, timings: t(0, 12000) })!.verworfen).toBeUndefined()
  })
  it('Abzweig bzw. erster Aufruf nach dem Start von Forge (kein eigener Vorgänger)', () => {
    expect(judgeCache({ tag: 'main:abzweig', cur, prevSlot: prevOwn, timings: t(0, 12000) })!.verworfen).toBeUndefined()
  })
  it('Neustart bzw. Entladen durch llama-swap (gemeldet oder am späten ersten Token erkannt)', () => {
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 12000), modelCold: 'Modell war entladen' })!.verworfen).toBeUndefined()
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 12000), firstTokenMs: 30000 })!.verworfen).toBeUndefined()
  })
  it('erwarteter Rücksprung (Denktext nicht mitgeschickt) ist kein Fehltreffer', () => {
    expect(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(10000, 2000), checkpointRollback: 2000 })!.verworfen).toBeUndefined()
  })
})

describe('Welle 91: serverFehlerFolge zählt nur Runden in Folge', () => {
  it('drei verworfene Runden in Folge bei einem Modell mit Rückspring-Punkten', () => {
    let n = 0
    for (let i = 0; i < SERVER_FEHLER_RUNDEN; i++) n = serverFehlerFolge(n, verworfen(), HYBRID)
    expect(SERVER_FEHLER_RUNDEN).toBe(3)
    expect(n).toBe(3)
  })
  it('jede andere Runde setzt zurück: Treffer, anderer Grund, keine Messwerte', () => {
    expect(serverFehlerFolge(2, judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(11000, 1000) }), HYBRID)).toBe(0)
    expect(serverFehlerFolge(2, judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, hint: 'compressed', timings: t(0, 12000) }), HYBRID)).toBe(0)
    expect(serverFehlerFolge(2, null, HYBRID)).toBe(0)
  })
  it('anderer Modelltyp, unbekannter Modelltyp, Strata: nie', () => {
    expect(serverFehlerFolge(2, verworfen(), { hybrid: false })).toBe(0)
    expect(serverFehlerFolge(2, verworfen(), { hybrid: true, strata: true })).toBe(0)
  })
  it('„fast nichts“ heißt höchstens ein Zehntel; ein halber Treffer zählt nicht', () => {
    const halb = judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(5000, 7000) })!
    expect(halb.miss).toBe(true)
    expect(serverFehlerFolge(2, halb, HYBRID)).toBe(0)
    expect(serverFehlerFolge(2, judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(900, 11100) })!, HYBRID)).toBe(3)
  })
  it('kleiner Chat: zählt nicht (zu wenig Text für eine Aussage)', () => {
    const kleinVor = sent('main:s', segs([{ role: 'system', content: 'S'.repeat(4000) }, ...hist(1)]))
    const klein = segs([{ role: 'system', content: 'S'.repeat(4000) }, ...hist(2)])
    const v = judgeCache({ tag: 'main:s', cur: klein, prevOwn: kleinVor, prevSlot: kleinVor, timings: t(0, 3000) })!
    expect(serverFehlerFolge(2, v, HYBRID)).toBe(0)
  })
  it('Pause länger als die Entlade-Zeit von llama-swap (ttl): zählt nicht', () => {
    expect(serverFehlerFolge(2, verworfen(), { hybrid: true, pauseMs: 700_000, ttlSec: 600 })).toBe(0)
    expect(serverFehlerFolge(2, verworfen(), { hybrid: true, pauseMs: 60_000, ttlSec: 600 })).toBe(3)
    expect(serverFehlerFolge(2, verworfen(), { hybrid: true, pauseMs: 700_000 })).toBe(3) // kein ttl gemeldet
  })
  it('serverGesund: großer Treffer in einem großen Chat', () => {
    expect(serverGesund(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(11000, 1000) }))).toBe(true)
    expect(serverGesund(verworfen())).toBe(false)
    expect(serverGesund(judgeCache({ tag: 'main:s', cur, prevOwn, prevSlot: prevOwn, timings: t(500, 100) }))).toBe(false)
    expect(serverGesund(null)).toBe(false)
  })
})

describe('Welle 91: Doktor-Zeile zum Befund', () => {
  const rep = { summary: 'Engine: erfunden.', template: 'Template-Selbsttest: ok.', ram: '' }
  it('gelb, Wortlaut „wahrscheinlich“, Server-Stand, die zwei Schalter, Rat „llama.cpp aktualisieren“ – Forge ändert nichts', () => {
    const it1 = cacheFehlerItem({ ...rep, cacheFehler: { runden: 3, serverStand: 'b6123-erfunden', ctxCheckpoints: 8, checkpointMinStep: 512 } })!
    expect(it1).toMatchObject({ id: 'cachefehler', group: 'server', level: 'warn' })
    expect(it1.detail).toMatch(/^Wahrscheinlich ein bekannter Fehler des Modell-Servers/)
    expect(it1.detail).toContain('3-mal hintereinander')
    expect(it1.detail).toContain('Server-Stand: b6123-erfunden')
    expect(it1.detail).toContain('--ctx-checkpoints 8')
    expect(it1.detail).toContain('--checkpoint-min-step 512')
    expect(it1.fix).toMatch(/llama\.cpp/)
    expect(it1.fix).toMatch(/Forge ändert nichts am Server/)
  })
  it('fehlende Angaben werden als „nicht angegeben“ bzw. „nicht gemeldet“ genannt', () => {
    const it1 = cacheFehlerItem({ ...rep, cacheFehler: { runden: 4 } })!
    expect(it1.detail).toContain('Server-Stand: nicht gemeldet')
    expect(it1.detail).toContain('--ctx-checkpoints nicht angegeben')
    expect(it1.detail).toContain('--checkpoint-min-step nicht angegeben')
  })
  it('ohne Befund: keine Zeile', () => {
    expect(cacheFehlerItem({ ...rep })).toBeNull()
    expect(cacheFehlerItem(null)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(() => {
  resetKvRegistry()
  resetEngineRegistry()
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-')))
  writeFileSync(join(cwd, 'a.txt'), 'eins\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5 })
})

const cfg = (url: string): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 })
const serverKey = (url: string): string => url.replace(/\/+$/, '').replace(/\/v1$/, '')
function opts(url: string, sessionId: string, over: Partial<RunOptions> = {}): RunOptions {
  return {
    runId: `w91-${++n}`, sessionId, cwd, mode: 'auto', messages: [], userInput: 'Frage', maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60,
    compressThresholdPct: 90, stages: false, autoLearn: false, ...over, model: cfg(url)
  }
}
const LANG = 'Erfundener Kontext. '.repeat(1600) // gut 8000 Token
const hinweise = (ev: RunEvent[]): string[] => ev.filter((e) => e.type === 'error' && e.hinweis).map((e) => (e as { message: string }).message)
const letzte = (ev: RunEvent[]): ContextStats => ev.filter((e) => e.type === 'context_stats').map((e) => (e as { stats: ContextStats }).stats).filter((s) => !s.pendingCache && typeof s.cacheHitPct === 'number').at(-1)!

/** Vier Nachrichten in einem Chat; ab der zweiten verwirft der Server jedes Mal alles. */
async function vierNachrichten(arch: string | undefined, strata = false): Promise<{ ev: RunEvent[][]; stats: ContextStats[]; key: string }> {
  srv = await startMockServer([{ content: 'ok' }, { content: 'ok', cacheDrop: true }, { content: 'ok', cacheDrop: true }, { content: 'ok', cacheDrop: true }, { content: 'ok', cacheDrop: true }])
  const key = serverKey(srv.url)
  setEngineInfo(key, { cmdKnown: true, at: 1, loaded: true, bau: 'b6123-erfunden', ...(arch ? { arch } : {}), ...(strata ? { strata: true } : {}) })
  const agent = new ForgeAgent()
  const history: ChatMessage[] = []
  const ev: RunEvent[][] = []
  const stats: ContextStats[] = []
  for (let i = 0; i < 5; i++) {
    const e: RunEvent[] = []
    await agent.startRun(opts(srv.url, 'w91-chat', { messages: [...history], userInput: i ? `Frage ${i}` : LANG, ...(stats.at(-1)?.serverFehlerGemeldet ? { serverFehlerGemeldet: true } : {}) }), (x) => { e.push(x); if (x.type === 'message') history.push(x.message) })
    ev.push(e)
    stats.push(letzte(e))
  }
  return { ev, stats, key }
}

describe('Welle 91: im Lauf – höchstens einmal je Chat', () => {
  it('Modell mit Rückspring-Punkten: nach der dritten verworfenen Runde genau ein Hinweis, Befund für den Doktor gemerkt', async () => {
    const { ev, stats, key } = await vierNachrichten('qwen35')
    expect(hinweise(ev[1]!)).toEqual([])
    expect(hinweise(ev[2]!)).toEqual([])
    expect(stats[2]!.lastCacheMissReason).toMatch(/^Engine hat den Cache verworfen/)
    const h = hinweise(ev[3]!)
    expect(h).toHaveLength(1)
    expect(h[0]).toMatch(/^Wahrscheinlich ein bekannter Fehler des Modell-Servers/)
    expect(stats[3]!.lastCacheMissReason!.startsWith(SERVER_FEHLER_SATZ)).toBe(true)
    expect(stats[3]!.cacheTip!.startsWith(TIP_PREFIX)).toBe(true)
    expect(stats[3]!.serverFehlerGemeldet).toBe(true)
    // danach nie wieder in diesem Chat - weder als Hinweis noch als eigener Wortlaut
    expect(hinweise(ev[4]!)).toEqual([])
    expect(stats[4]!.lastCacheMissReason).toMatch(/^Engine hat den Cache verworfen/)
    expect(stats[4]!.serverFehlerGemeldet).toBe(true)
    expect(serverFehlerFor(`${key}|m`)).toMatchObject({ bau: 'b6123-erfunden' })
    expect(serverFehlerFor(`${key}|m`)!.runden).toBeGreaterThanOrEqual(3)
  }, 30_000)

  it('schon gemeldet (aus dem gespeicherten Stand des Chats, z. B. nach einem Neustart von Forge): kein zweiter Hinweis', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok', cacheDrop: true }, { content: 'ok', cacheDrop: true }, { content: 'ok', cacheDrop: true }])
    setEngineInfo(serverKey(srv.url), { cmdKnown: true, at: 1, loaded: true, arch: 'qwen35' })
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    const alle: RunEvent[] = []
    for (let i = 0; i < 4; i++) {
      await agent.startRun(opts(srv.url, 'w91-alt', { messages: [...history], userInput: i ? `Frage ${i}` : LANG, serverFehlerGemeldet: true }), (x) => { alle.push(x); if (x.type === 'message') history.push(x.message) })
    }
    expect(hinweise(alle)).toEqual([])
    expect(letzte(alle).lastCacheMissReason).toMatch(/^Engine hat den Cache verworfen/)
    expect(letzte(alle).serverFehlerGemeldet).toBe(true)
  }, 30_000)

  it('anderer Modelltyp bzw. unbekannter Typ bzw. Strata: nie ein Befund', async () => {
    for (const [arch, strata] of [['llama', false], [undefined, false], ['qwen35', true]] as const) {
      resetKvRegistry()
      const { ev, stats, key } = await vierNachrichten(arch, strata)
      expect(hinweise(ev.flat()), String(arch)).toEqual([])
      expect(stats.some((s) => s.serverFehlerGemeldet), String(arch)).toBe(false)
      expect(serverFehlerFor(`${key}|m`), String(arch)).toBeUndefined()
      await srv!.close()
      srv = null
    }
  }, 60_000)

  it('der Server arbeitet wieder (großer Treffer): der gemerkte Befund verschwindet aus dem Doktor', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }])
    const key = serverKey(srv.url)
    setEngineInfo(key, { cmdKnown: true, at: 1, loaded: true, arch: 'qwen35' })
    merkeServerFehler(`${key}|m`, { at: 1, runden: 3 })
    const agent = new ForgeAgent()
    const history: ChatMessage[] = []
    for (let i = 0; i < 2; i++) await agent.startRun(opts(srv.url, 'w91-heil', { messages: [...history], userInput: i ? 'Frage' : LANG }), (x) => { if (x.type === 'message') history.push(x.message) })
    expect(serverFehlerFor(`${key}|m`)).toBeUndefined()
  }, 30_000)
})
