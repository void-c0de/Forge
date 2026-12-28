// Welle 60: Batch-read_file, deterministischer Scout & Lauf-Roentgen (ausschliesslich erfundene Testdaten).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileTool, READ_BATCH_MAX } from '@core/tools/read_file'
import { rankScoutHits, formatScoutBlock, runScout, HARNESS_SCOUT_PREFIX } from '@core/context/scout'
import { RunTelemetryTracker } from '@core/telemetry'
import { ALL_TOOLS, ForgeAgent } from '@core/index'
import { startMockServer, type MockServer } from './mock-server'
import type { RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
let srv: MockServer | undefined

beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w60-')) })
afterEach(async () => { await srv?.close(); srv = undefined; await rm(cwd, { recursive: true, force: true }) })

describe('Welle 60: Batch-read_file', () => {
  it('liest mehrere Dateien in einem einzigen Aufruf parallel', async () => {
    await writeFile(join(cwd, 'a.ts'), 'export const a = 1\n')
    await writeFile(join(cwd, 'b.ts'), 'export const b = 2\n')
    const ctx: ToolContext = { cwd, commandTimeoutSec: 5, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal }
    const res = await readFileTool.run({ files: [{ path: 'a.ts' }, { path: 'b.ts' }] }, ctx)
    expect(res.ok).toBe(true)
    expect(res.output).toContain('a.ts')
    expect(res.output).toContain('export const a = 1')
    expect(res.output).toContain('b.ts')
    expect(res.output).toContain('export const b = 2')
    expect(READ_BATCH_MAX).toBe(5)
  })
})

describe('Welle 60: Deterministischer Scout vor Runde 1', () => {
  it('rankt passende Dateien/Symbole und formatiert kompakten Hinweis', () => {
    const hits = rankScoutHits([
      { file: 'src/core/title.ts', name: 'autoTitle', line: 12, signature: 'export function autoTitle(text: string)' },
      { file: 'src/core/title-tag.ts', name: 'cutTitleTag', line: 40, signature: 'export function cutTitleTag(raw: string)' },
      { file: 'src/core/unrelated.ts', name: 'noop', line: 1, signature: 'export function noop()' }
    ], ['title', 'autotitle'])
    expect(hits.length).toBe(2)
    expect(hits[0].file).toBe('src/core/title.ts')
    const block = formatScoutBlock(hits)
    expect(block).toContain(HARNESS_SCOUT_PREFIX)
    expect(block).toContain('src/core/title.ts')
  })

  it('runScout findet reale Dateien im Temp-Projekt ohne LLM', async () => {
    await mkdir(join(cwd, 'src'), { recursive: true })
    await writeFile(join(cwd, 'src', 'invoice.ts'), 'export function calculateInvoiceTotal(x: number) { return x * 1.19 }\n')
    const sc = await runScout(cwd, 'Fixe einen Fehler in calculateInvoiceTotal')
    expect(sc.files).toBeGreaterThanOrEqual(1)
    expect(sc.text).toContain('invoice.ts')
  })
})

describe('Welle 60: Lauf-Roentgen (RunTelemetry) & Agent-Integration', () => {
  it('berechnet Zeiten, Balken-Segmente und kompakte Zeile sauber', () => {
    const tr = new RunTelemetryTracker(1000)
    tr.setMeta({ toolsOffered: 18, scoutFiles: 2 })
    tr.recordLlmRound({ prefillMs: 4000, thinkingMs: 12000, outputMs: 4000, cacheTokens: 900, promptTokens: 1000 })
    tr.recordTool('read_file', 200)
    tr.recordTool('verify', 5800)
    const t = tr.finish(27_000)
    expect(t.totalMs).toBe(26_000)
    expect(t.cacheHitPct).toBe(90)
    expect(t.rounds).toBe(1)
    expect(t.toolCalls).toBe(2)
  })

  it('ForgeAgent sendet telemetry am done-Event und wendet den Scout sauber an', async () => {
    await mkdir(join(cwd, 'src'), { recursive: true })
    await writeFile(join(cwd, 'src', 'calc.ts'), 'export function sumValues(a: number, b: number) { return a + b }\n')
    srv = await startMockServer([
      { toolCalls: [{ name: 'list_files', arguments: {} }, { name: 'outline', arguments: { path: 'src/calc.ts' } }] },
      { content: 'Fertig geprueft.' }
    ])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r-w60', sessionId: 's-w60', cwd, mode: 'auto', messages: [],
      userInput: 'Erklaere die Funktion sumValues im Projekt',
      maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 120, compressThresholdPct: 40,
      verifyCommand: 'node -e "0"', autoVerify: false,
      scout: true,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    expect(done?.type === 'done' ? done.telemetry : undefined).toBeTruthy()
    if (done?.type === 'done' && done.telemetry) {
      expect(done.telemetry.rounds).toBe(2)
      expect(done.telemetry.toolCalls).toBe(2)
      expect(done.telemetry.scoutFiles).toBeGreaterThanOrEqual(1)
    }
    // Welle 72: volle Tool-Liste, ueber beide Runden byte-identisch
    const toolLists = srv.requests.filter((r) => r.body.tools).map((r) => JSON.stringify(r.body.tools))
    expect(new Set(toolLists).size).toBe(1)
    const sentNames = (srv.requests[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name)
    expect(sentNames).toEqual(ALL_TOOLS.map((t) => t.name))
    // Welle 72: je Anfrage ein Eintrag mit Einlese-Menge und Grund
    const reqs = done?.type === 'done' ? done.telemetry?.requests ?? [] : []
    expect(reqs.map((r) => r.round)).toEqual([1, 2])
    expect(reqs.every((r) => r.rereadTokens === 0 && /\.$/.test(r.reason))).toBe(true)
  })
})
