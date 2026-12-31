// Welle 91 (Gegenprobe): Der Befund „Wahrscheinlich ein bekannter Fehler des Modell-Servers“ darf nicht entstehen, wenn es einen
// gewöhnlichen Grund gibt: ein anderer Chat mit demselben Systemprompt lag zuletzt auf dem einzigen Platz, Forge weiß nicht mehr, was
// auf dem Platz liegt, oder der Startbefehl schaltet die Rückspring-Punkte ganz ab (--ctx-checkpoints 0).
// Nur erfundene Testdaten; Modell = Mock-Server auf 127.0.0.1.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { judgeCache, promptSegments, resetKvRegistry, serverFehlerFolge, serverFehlerFor, type PromptSeg, type SentPrompt } from '../src/core/llm/kvcache'
import { resetEngineRegistry, setEngineInfo } from '../src/core/llm/engine'
import type { ChatMessage, ContextStats, ModelConfig, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

// Großer gemeinsamer Anfang (Systemprompt und Werkzeuge sind in jedem Forge-Chat gleich), kleiner eigener Verlauf
const SYS = { role: 'system', content: 'S'.repeat(40000) }
const TOOLS = [{ type: 'function', function: { name: 'read_file' } }]
const hist = (wer: string, n: number): { role: string; content: string }[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${wer} ${i} ${'x'.repeat(2000)}` }))
const segs = (msgs: object[]): PromptSeg[] => promptSegments('m', 'k', msgs, TOOLS)
const sent = (tag: string, s: PromptSeg[]): SentPrompt => ({ tag, segs: s, at: 1 })
const t = (cache: number, neu: number): { cacheTokens: number; promptEvalTokens: number; promptEvalMs: number } => ({ cacheTokens: cache, promptEvalTokens: neu, promptEvalMs: neu / 3 })
const prevOwn = sent('main:a', segs([SYS, ...hist('a', 4)]))
const cur = segs([SYS, ...hist('a', 5)])

describe('Welle 91 Gegenprobe: judgeCache zählt nur, wenn der eigene Aufruf zuletzt auf dem Platz lag', () => {
  it('eigener Aufruf zuletzt auf dem Platz: zählt (Gegenstück)', () => {
    expect(judgeCache({ tag: 'main:a', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 13000), firstTokenMs: 4500 })!.verworfen).toBe(true)
  })
  it('anderer Chat mit demselben Systemprompt lag dazwischen: zählt nicht', () => {
    const anderer = sent('main:b', segs([SYS, ...hist('b', 4)]))
    const v = judgeCache({ tag: 'main:a', cur, prevOwn, prevSlot: anderer, timings: t(0, 13000), firstTokenMs: 4500 })!
    expect(v.verworfen).toBeUndefined()
    expect(serverFehlerFolge(2, v, { hybrid: true })).toBe(0)
  })
  it('Forge-Zwischenaufruf, der den Verlauf nur fortsetzt (z. B. Prüfer): zählt nicht', () => {
    const pruefer = { ...sent('critic:a', segs([SYS, ...hist('a', 4), { role: 'user', content: 'Prüfe das.' }])), label: 'Prüfer' }
    expect(judgeCache({ tag: 'main:a', cur, prevOwn, prevSlot: pruefer, timings: t(0, 13000), firstTokenMs: 4500 })!.verworfen).toBeUndefined()
  })
  it('Forge weiß nicht, was auf dem Platz liegt (Modell wurde neu geladen, Platz vergessen): zählt nicht', () => {
    expect(judgeCache({ tag: 'main:a', cur, prevOwn, timings: t(0, 13000), firstTokenMs: 4500 })!.verworfen).toBeUndefined()
  })
})

describe('Welle 91 Gegenprobe: Rückspring-Punkte im Startbefehl abgeschaltet', () => {
  const v = (): ReturnType<typeof judgeCache> => judgeCache({ tag: 'main:a', cur, prevOwn, prevSlot: prevOwn, timings: t(0, 13000), firstTokenMs: 4500 })
  it('--ctx-checkpoints 0: der Server kann gar nicht zurückspringen - eine Einstellung, kein Fehler', () => {
    expect(serverFehlerFolge(2, v(), { hybrid: true, ctxCheckpoints: 0 })).toBe(0)
  })
  it('Schalter fehlt oder ist größer als 0: zählt', () => {
    expect(serverFehlerFolge(2, v(), { hybrid: true })).toBe(3)
    expect(serverFehlerFolge(2, v(), { hybrid: true, ctxCheckpoints: 8 })).toBe(3)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(() => {
  resetKvRegistry()
  resetEngineRegistry()
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91g-')))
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
    runId: `w91g-${++n}`, sessionId, cwd, mode: 'auto', messages: [], userInput: 'Frage', maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60,
    compressThresholdPct: 90, stages: false, autoLearn: false, ...over, model: cfg(url)
  }
}
const hinweise = (ev: RunEvent[]): string[] => ev.filter((e) => e.type === 'error' && e.hinweis).map((e) => (e as { message: string }).message)
const gemeldet = (ev: RunEvent[]): boolean => ev.some((e) => e.type === 'context_stats' && (e as { stats: ContextStats }).stats.serverFehlerGemeldet)

describe('Welle 91 Gegenprobe: im Lauf', () => {
  it('zwei Chats im Wechsel auf dem einzigen Platz: kein Befund, auch wenn der Server jedes Mal alles neu liest', async () => {
    srv = await startMockServer(Array.from({ length: 12 }, () => ({ content: 'ok', cacheDrop: true })))
    const key = serverKey(srv.url)
    setEngineInfo(key, { cmdKnown: true, at: 1, loaded: true, arch: 'qwen35' })
    const agent = new ForgeAgent()
    const verlauf: Record<string, ChatMessage[]> = { a: [], b: [] }
    const alle: RunEvent[] = []
    for (let i = 0; i < 6; i++) {
      for (const chat of ['a', 'b']) {
        const h = verlauf[chat]!
        await agent.startRun(opts(srv.url, `w91g-${chat}`, { messages: [...h], userInput: `Frage ${chat} ${i}` }), (x) => { alle.push(x); if (x.type === 'message') h.push(x.message) })
      }
    }
    expect(hinweise(alle)).toEqual([])
    expect(gemeldet(alle)).toBe(false)
    expect(serverFehlerFor(`${key}|m`)).toBeUndefined()
  }, 60_000)

  it('höchstens einmal je Chat, auch wenn der gespeicherte Stand des Chats den Merker nicht zurückreicht', async () => {
    srv = await startMockServer([{ content: 'ok' }, ...Array.from({ length: 7 }, () => ({ content: 'ok', cacheDrop: true }))])
    setEngineInfo(serverKey(srv.url), { cmdKnown: true, at: 1, loaded: true, arch: 'qwen35' })
    const agent = new ForgeAgent()
    const h: ChatMessage[] = []
    const alle: RunEvent[] = []
    for (let i = 0; i < 8; i++) await agent.startRun(opts(srv.url, 'w91g-einmal', { messages: [...h], userInput: i ? `Frage ${i}` : 'Erfundener Kontext. '.repeat(1600) }), (x) => { alle.push(x); if (x.type === 'message') h.push(x.message) })
    expect(hinweise(alle)).toHaveLength(1)
  }, 60_000)

  it('--ctx-checkpoints 0 im Startbefehl: kein Befund', async () => {
    srv = await startMockServer([{ content: 'ok' }, ...Array.from({ length: 5 }, () => ({ content: 'ok', cacheDrop: true }))])
    const key = serverKey(srv.url)
    setEngineInfo(key, { cmdKnown: true, at: 1, loaded: true, arch: 'qwen35', ctxCheckpoints: 0 })
    const agent = new ForgeAgent()
    const h: ChatMessage[] = []
    const alle: RunEvent[] = []
    for (let i = 0; i < 6; i++) await agent.startRun(opts(srv.url, 'w91g-null', { messages: [...h], userInput: i ? `Frage ${i}` : 'Erfundener Kontext. '.repeat(1600) }), (x) => { alle.push(x); if (x.type === 'message') h.push(x.message) })
    expect(hinweise(alle)).toEqual([])
    expect(gemeldet(alle)).toBe(false)
    expect(serverFehlerFor(`${key}|m`)).toBeUndefined()
  }, 60_000)
})
