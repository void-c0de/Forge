// Welle 48b Punkt 1: llama-server hat auch ohne --cache-ram einen RAM-Prompt-Cache (Standard 8192 MiB, nur --cache-ram 0 = aus).
// Ist der Startbefehl bekannt und fehlt das Flag, nimmt Forge den Standard an - piggyback kuerzt dann in Runde 0 nicht vorsorglich
// (der Verlauf kann aus dem RAM-Cache zurueckkommen). Einstellung agent.ramCacheDefault = false: Verhalten wie vorher.
// Nur erfundene Testdaten; Modell = lokaler Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { chatCompletion, slotKey } from '../src/core/llm/openai-client'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import {
  effectiveCacheRamMiB, engineSummary, LLAMA_CACHE_RAM_DEFAULT_MIB, learnRamFit, parseEngineCmd, ramFitFor, ramNote, ramVerdict, resetEngineRegistry, setEngineInfo
} from '../src/core/llm/engine'
import { SettingsSchema, type ChatMessage, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w48b-ram-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'm', contextWindow: 400000, temperature: 0, maxTokens: 512, ...over })
const F = (t = 'erledigt'): MockTurn => ({ content: `## Fertig\n- ${t}` })
function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return { runId: `w48b-${++n}`, sessionId: 's48', cwd, mode: 'auto', messages: [], userInput: 'Weiter mit Teil 2.', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: 'node -e "process.exit(0)"', model: cfg(url), ...over }
}
async function runWith(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}
/** Erfundener grosser Verlauf (> PIGGYBACK_MIN_TOKENS) mit vielen Tool-Ausgaben. */
const bigHistory = (): ChatMessage[] => {
  const out: ChatMessage[] = [{ role: 'user', content: 'Erfundene große Aufgabe', createdAt: 1 }]
  for (let i = 0; i < 10; i++) {
    out.push({ role: 'assistant', content: '', toolCalls: [{ id: `r${i}`, name: 'read_file', arguments: { path: `f${i}.txt` } }], createdAt: 10 + i * 2 })
    out.push({ role: 'tool', content: `f${i}.txt (Zeilen 1-400 von 400)\n` + 'erfundene zeile '.repeat(900), toolCallId: `r${i}`, toolName: 'read_file', ok: true, createdAt: 11 + i * 2 })
  }
  out.push({ role: 'assistant', content: '## Fertig\n- gelesen', createdAt: 100 })
  return out
}

describe('Welle 48b Punkt 1: --cache-ram fehlt = llama-server-Standard 8192 MiB', () => {
  it('wirksamer Wert: gesetzt > Standard bei bekanntem cmd > unbekannt; Einstellung aus = kein Standard', () => {
    expect(LLAMA_CACHE_RAM_DEFAULT_MIB).toBe(8192)
    expect(effectiveCacheRamMiB({ cmdKnown: true })).toBe(8192)
    expect(effectiveCacheRamMiB({ cmdKnown: true, cacheRamMiB: 0 })).toBe(0)
    expect(effectiveCacheRamMiB({ cmdKnown: true, cacheRamMiB: 2048 })).toBe(2048)
    expect(effectiveCacheRamMiB({ cmdKnown: false })).toBeUndefined()
    expect(effectiveCacheRamMiB(undefined)).toBeUndefined()
    expect(effectiveCacheRamMiB({ cmdKnown: true }, false)).toBeUndefined()
    // Parser bleibt ehrlich: kein Flag = kein Wert (der Standard kommt erst in effectiveCacheRamMiB dazu)
    expect(parseEngineCmd('llama-server -m /erfunden/modell.gguf --parallel 1').cacheRamMiB).toBeUndefined()
  })

  it('Urteil: ohne Flag nicht mehr "verdraengt"; --cache-ram 0 schon; Messungen fuer den Standard gelten', () => {
    const noFlag = { cmdKnown: true, at: 1 }
    expect(ramVerdict(noFlag, undefined, 40000)).toBe('unknown')
    expect(ramVerdict(noFlag, undefined, 40000, false)).toBe('evicts')
    expect(ramVerdict({ ...noFlag, cacheRamMiB: 0 }, undefined, 100)).toBe('evicts')
    expect(ramVerdict({ ...noFlag, cacheRamMiB: -1 }, undefined, 100)).toBe('unknown') // ohne Grenze: Messung entscheidet
    learnRamFit('k46', 30000, true, effectiveCacheRamMiB(noFlag))
    expect(ramFitFor('k46')?.cacheRamMiB).toBe(8192)
    expect(ramVerdict(noFlag, ramFitFor('k46'), 20000)).toBe('fits')
    expect(ramNote(noFlag, 'fits', 20000)).toContain('8 GB')
    expect(ramNote(noFlag, 'evicts', 20000, false)).toContain('kein RAM-Cache')
    expect(ramNote({ ...noFlag, cacheRamMiB: -1 }, 'evicts', 20000)).toBe('RAM-Cache zu klein für 20k')
    expect(engineSummary(noFlag)).toContain('--cache-ram nicht gesetzt (llama-server-Standard 8 GB)')
    expect(engineSummary({ ...noFlag, cacheRamMiB: -1 })).toContain('--cache-ram ohne Grenze')
  })

  it('Einstellung agent.ramCacheDefault: Standard an', () => {
    expect(SettingsSchema.parse({}).agent.ramCacheDefault).toBe(true)
    expect(SettingsSchema.parse({ agent: { ramCacheDefault: false } }).agent.ramCacheDefault).toBe(false)
  })

  /** Lauf nach Vorwaermen + fremdem Nebenaufruf (Pruefer) - wird in Runde 0 vorsorglich gekuerzt? */
  async function afterForeign(engineCmd: { cacheRamMiB?: number } | null, over: Partial<RunOptions> = {}, before?: (m: ModelConfig) => void): Promise<boolean> {
    const history = bigHistory()
    srv = await startMockServer([{ content: 'w' }, { content: 'x' }, F('eins')])
    const m = cfg(srv.url)
    if (engineCmd) setEngineInfo(slotKey(m), { cmdKnown: true, at: 1, ...engineCmd })
    before?.(m)
    const agent = new ForgeAgent()
    await agent.prewarm(baseOpts(srv.url, { model: m, messages: history, sessionId: 'sa' }))
    await chatCompletion({ model: m, messages: [{ role: 'system', content: 'Du bist ein erfundener Prüfer.', createdAt: 1 }, { role: 'user', content: 'Erfundene Tests', createdAt: 2 }], cacheTag: 'Prüfer' })
    const ev = await runWith(agent, baseOpts(srv.url, { model: m, messages: history, sessionId: 'sa', ...over }))
    return ev.some((e) => e.type === 'compressed')
  }

  it('cmd bekannt ohne --cache-ram: kein Huckepack-Kuerzen in Runde 0 (RAM-Cache-Treffer bleibt moeglich)', async () => {
    expect(await afterForeign({})).toBe(false)
  })

  it('Einstellung aus bzw. --cache-ram 0 bzw. cmd unbekannt: wie vorher gekuerzt', async () => {
    expect(await afterForeign({}, { ramCacheDefault: false })).toBe(true)
    await (srv as MockServer | null)?.close(); srv = null; resetKvRegistry(); resetEngineRegistry()
    expect(await afterForeign({ cacheRamMiB: 0 })).toBe(true)
    await (srv as MockServer | null)?.close(); srv = null; resetKvRegistry(); resetEngineRegistry()
    expect(await afterForeign(null)).toBe(true)
  })

  it('gemessen zu klein (failMin) -> trotz Standard gekuerzt', async () => {
    expect(await afterForeign({}, {}, (m) => { learnRamFit(`${slotKey(m)}|m`, 1000, false, 8192) })).toBe(true)
  })
})
