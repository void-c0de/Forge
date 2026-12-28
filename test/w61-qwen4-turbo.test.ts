// Welle 61: Qwen 4 35B-A3B Turbo-Paket (Adaptive Thinking-Bremse, Anti-Rausch-Filter, edit_file symbol, Frischer-Ansatz-Pivot).
// Ausschliesslich erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { adaptiveThinkingBudget, THINKING_BUDGET_EXPLORE, THINKING_BUDGET_EDIT } from '@core/llm/thinking-budget'
import { filterVerifyNoise } from '@core/tools/noise-filter'
import { editFileTool } from '@core/tools/edit_file'
import { buildFreshRetryNote, HARNESS_FRESH_RETRY_PREFIX } from '@core/verify/fresh-retry'
import { ForgeAgent } from '@core/index'
import { startMockServer, type MockServer } from './mock-server'
import type { RunOptions, ToolContext } from '@core/types'

let cwd: string
let srv: MockServer | undefined

beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w61-')) })
afterEach(async () => { await srv?.close(); srv = undefined; await rm(cwd, { recursive: true, force: true }) })

describe('Welle 61: Adaptive Thinking-Bremse', () => {
  it('steuert reasoning_budget nach Phase und respektiert Nutzer-Vorgaben', () => {
    // Orientierung -> knapp
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0 })).toBe(THINKING_BUDGET_EXPLORE)
    expect(adaptiveThinkingBudget({ enabled: true, round: 3, hasEdited: false, verifyRedStreak: 0 })).toBe(THINKING_BUDGET_EXPLORE)
    // Editier-Phase -> mittel
    expect(adaptiveThinkingBudget({ enabled: true, round: 2, hasEdited: true, verifyRedStreak: 0 })).toBe(THINKING_BUDGET_EDIT)
    // Nach rotem verify -> ungebremst (undefined)
    expect(adaptiveThinkingBudget({ enabled: true, round: 2, hasEdited: true, verifyRedStreak: 1 })).toBeUndefined()
    // Explizite Vorgaben -> ungebremst
    expect(adaptiveThinkingBudget({ enabled: false, round: 0, hasEdited: false, verifyRedStreak: 0 })).toBeUndefined()
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0, baseBudget: 4096 })).toBeUndefined()
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0, reasoningEffort: 'xhigh' })).toBeUndefined()
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0, thinkHard: true })).toBeUndefined()
    expect(adaptiveThinkingBudget({ enabled: true, round: 0, hasEdited: false, verifyRedStreak: 0, noThinking: true })).toBeUndefined()
  })

  it('sendet reasoning_budget im Agent-Lauf ohne den Systemprompt zu aendern', async () => {
    srv = await startMockServer([{ content: 'Alles klar.' }])
    const opts: RunOptions = {
      runId: 'r-w61', sessionId: 's-w61', cwd, mode: 'auto', messages: [],
      userInput: 'Erklaere kurz die Struktur dieses Ordners',
      maxToolRounds: 3, commandTimeoutSec: 10, maxOutputLines: 120, compressThresholdPct: 40,
      verifyCommand: 'node -e "0"', autoVerify: false,
      adaptiveThinking: true,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen4-35B-A3B', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, () => undefined)
    expect(srv.requests.length).toBeGreaterThanOrEqual(1)
    expect(srv.requests[0].body.reasoning_budget_tokens).toBe(THINKING_BUDGET_EXPLORE)
  })
})

describe('Welle 61: Anti-Rausch-Filter fuer rotes verify', () => {
  it('entfernt gruene Pass-Zeilen aus langen Ausgaben und behaelt Fehlerbloecke', () => {
    const passLines = Array.from({ length: 60 }, (_, i) => ` ✓ test/ok-${i}.test.ts (3 tests) 4ms`)
    const raw = [
      'npm notice run vitest run',
      ...passLines,
      ' × test/math.test.ts > add > liefert Summe 2ms',
      ' FAIL  test/math.test.ts > add > liefert Summe',
      'AssertionError: expected 5 to be 4',
      'Expected: 4',
      'Received: 5',
      'Test Files  1 failed | 60 passed (61)',
      'Tests  1 failed | 180 passed (181)'
    ].join('\n')
    const res = filterVerifyNoise(raw)
    expect(res.filtered).toBe(true)
    expect(res.droppedLines).toBeGreaterThan(40)
    expect(res.text).toContain('AssertionError: expected 5 to be 4')
    expect(res.text).toContain('Test Files  1 failed')
    expect(res.text).not.toContain('test/ok-10.test.ts')
  })

  it('laesst kurze oder unstrukturierte Ausgaben unangetastet', () => {
    const short = 'Error: etwas ging schief\nZeile 2'
    expect(filterVerifyNoise(short).filtered).toBe(false)
    const unknown = Array.from({ length: 60 }, (_, i) => `custom log line ${i}`).join('\n')
    expect(filterVerifyNoise(unknown).filtered).toBe(false)
  })
})

describe('Welle 61: Symbol-basiertes edit_file (symbol="...")', () => {
  it('ersetzt eine Funktion direkt ueber ihren Namen ohne Zeilennummern-Raten', async () => {
    const file = join(cwd, 'math.ts')
    await writeFile(file, [
      'export function add(a: number, b: number): number {',
      '  return a - b',
      '}',
      '',
      'export function mul(a: number, b: number): number {',
      '  return a * b',
      '}',
      ''
    ].join('\n'))
    const ctx: ToolContext = { cwd, commandTimeoutSec: 5, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal }
    const res = await editFileTool.run({
      path: 'math.ts',
      symbol: 'add',
      new_content: 'export function add(a: number, b: number): number {\n  return a + b\n}'
    }, ctx)
    expect(res.ok).toBe(true)
    expect(res.output).toContain('Symbol „add“')
    const after = await readFile(file, 'utf8')
    expect(after).toContain('return a + b')
    expect(after).toContain('export function mul')
  })

  it('liefert bei unbekanntem Symbol den Datei-Umriss als Hilfe', async () => {
    await writeFile(join(cwd, 'demo.ts'), 'export function realName() { return 1 }\n')
    const ctx: ToolContext = { cwd, commandTimeoutSec: 5, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal }
    const res = await editFileTool.run({ path: 'demo.ts', symbol: 'missingName', new_content: 'x' }, ctx)
    expect(res.ok).toBe(false)
    expect(res.output).toContain('realName')
  })
})

describe('Welle 61: Frischer-Ansatz-Pivot', () => {
  it('baut einen klaren Pivot-Hinweis mit Ziel, Fehler und geaenderten Dateien', () => {
    const note = buildFreshRetryNote({
      streak: 2,
      originalTask: 'Fixe den Rundungsfehler in calcTax',
      lastErrorLine: 'AssertionError: expected 19.01 to be 19.00',
      recentFiles: ['src/tax.ts']
    })
    expect(note).toContain(HARNESS_FRESH_RETRY_PREFIX)
    expect(note).toContain('calcTax')
    expect(note).toContain('AssertionError')
    expect(note).toContain('src/tax.ts')
  })
})
