// Welle 33 B4: schlanke Werkzeug-Liste. Entscheidung: KEIN Nachladen von Tools mitten im Lauf - bei llama.cpp steht die Tool-Liste
// im Chat-Template ganz vorn im Systemblock (Qwen: "# Tools <tools>…</tools>"), jede Aenderung am tools-Array macht den ganzen
// KV-Praefix ungueltig; ausserdem beschraenkt die (lazy) Grammatik Tool-Aufrufe auf die gelieferten Namen. Stattdessen: Beschreibungen
// seltener Tools gekuerzt, Liste bleibt stabil. Nur erfundene Daten.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_TOOLS, toOpenAiTools, getTool } from '@core/tools/registry'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { RunOptions } from '@core/types'

let cwd: string
let srv: MockServer | undefined
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w33tl-')) })
afterEach(async () => { await srv?.close(); srv = undefined; await rm(cwd, { recursive: true, force: true }) })

describe('Welle 33 B4: schlanke, stabile Werkzeug-Liste', () => {
  it('Groesse der vollen Liste bleibt unter der Grenze (seltene Tools gekuerzt)', () => {
    const size = JSON.stringify(toOpenAiTools(ALL_TOOLS)).length
    expect(size).toBeLessThanOrEqual(17200) // Welle 43: +propose_verify (kurz gehalten); Welle 85: search_docs nennt das Gedächtnis, remember sagt, was hineingehört
    for (const n of ['crawl_site', 'save_page', 'github_fetch_repo', 'http_request', 'learn_from_file', 'keyword_rules', 'run_background', 'read_output']) {
      expect(getTool(n)!.description.length).toBeLessThanOrEqual(300)
    }
    // reines Test-Argument steht nicht mehr im Schema (der Aufruf akzeptiert es weiter)
    expect(Object.keys((getTool('github_fetch_repo')!.parameters as { properties: object }).properties)).not.toContain('url')
  })

  it('Reihenfolge unveraendert, neue Tools nur hinten, kein Nachlade-Tool', () => {
    const names = ALL_TOOLS.map((t) => t.name)
    expect(names.slice(0, 6)).toEqual(['read_file', 'list_files', 'grep', 'write_file', 'edit_file', 'run_command'])
    expect(names.slice(-6)).toEqual(['find_symbol', 'ask_user', 'multi_edit', 'propose_verify', 'mcp', 'browser_check'])
    expect(names.some((n) => /tool_search|load_tools/.test(n))).toBe(false)
  })

  it('jede Anfrage eines Laufs schickt byte-gleich dieselbe Tool-Liste', async () => {
    await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
    srv = await startMockServer([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { toolCalls: [{ name: 'list_files', arguments: {} }] },
      { content: 'Gelesen.' }
    ])
    const opts: RunOptions = {
      runId: 'r-tl', sessionId: 's-tl', cwd, mode: 'auto', messages: [], userInput: 'Lies die erfundene Datei a.txt.', maxToolRounds: 5, commandTimeoutSec: 10,
      maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, () => undefined)
    const lists = srv.requests.filter((r) => r.body.tools).map((r) => JSON.stringify(r.body.tools))
    expect(lists.length).toBeGreaterThanOrEqual(3)
    expect(new Set(lists).size).toBe(1)
  })
})
