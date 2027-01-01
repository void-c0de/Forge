// End-zu-End gegen den Mock-Server: vollstaendiger Run inkl. Zurueckweisung ohne verify und gruenem Abschluss (SPEC DoD)
import { describe, it, expect } from 'vitest'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer } from './mock-server'
import { ForgeAgent, HARNESS_REJECT_PREFIX, hashLines, detectVerifyCommand } from '@core/index'
import type { RunEvent } from '@core/types'

describe('E2E Mock', () => {
  it('Run mit forge.json-Erkennung, Zurueckweisung ohne verify, dann gruener Abschluss', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'forge-e2e-'))
    await writeFile(join(cwd, 'check.js'), 'const s=require("fs").readFileSync("add.js","utf8");if(!s.includes("return a + b")){console.error("error: add falsch");process.exit(1)}console.log("1 passed")')
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'node check.js' }))
    await writeFile(join(cwd, 'add.js'), 'function add(a, b) {\n  return a - b\n}\nmodule.exports = add\n')
    expect(detectVerifyCommand(cwd)).toEqual({ command: 'node check.js', source: 'forge.json' })

    const srv = await startMockServer([
      { reasoning: 'Erst lesen.', toolCalls: [{ name: 'read_file', arguments: { path: 'add.js' } }] },
      { textToolCalls: true, toolCalls: [{ name: 'edit_file', arguments: { path: 'add.js', start_line: 2, end_line: 2, expected_hash: hashLines(['  return a - b']), new_content: '  return a + b' } }] },
      { content: '## Fertig\n- Geändert: add.js' },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Geändert: add.js\n- Prüfbefehl: node check.js → grün\n- Ergebnis: add addiert jetzt.' }
    ])
    const events: RunEvent[] = []
    const agent = new ForgeAgent()
    await agent.startRun(
      {
        runId: 'e2e',
        sessionId: 's',
        cwd,
        mode: 'auto',
        model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 0, temperature: 0.2, maxTokens: 1024 },
        messages: [],
        userInput: 'add() subtrahiert statt zu addieren. Bitte beheben.',
        maxToolRounds: 10,
        commandTimeoutSec: 30,
        maxOutputLines: 120,
        compressThresholdPct: 40,
        autoVerify: false // Welle 7: prueft die klassische Zurueckweisung - Auto-Verify (Standard an) ist in test/autoverify.test.ts abgedeckt
      },
      (e) => events.push(e)
    )
    await srv.close()
    const seq = events
      .filter((e) => ['tool_call', 'verify_result', 'done', 'compressed', 'error'].includes(e.type))
      .map((e) => (e.type === 'tool_call' ? e.call.name : e.type === 'verify_result' ? `verify=${e.ok}` : e.type === 'done' ? `done=${e.status}` : e.type))
    expect(seq).toEqual(['read_file', 'edit_file', 'verify', 'verify=true', 'done=success'])
    expect(events.filter((e) => e.type === 'message' && e.message.content.startsWith(HARNESS_REJECT_PREFIX))).toHaveLength(1)
    const d = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }>
    expect(d.verifyGreen).toBe(true)
    expect(await readFile(join(cwd, 'add.js'), 'utf8')).toContain('return a + b')
    // Kontextfenster wurde aus /props gelesen
    const stats = events.find((e) => e.type === 'context_stats') as Extract<RunEvent, { type: 'context_stats' }>
    expect(stats.stats.contextWindow).toBe(98304)
    // Welle 95: der Pruefbefehl steht in „[Harness] Projekt …“ direkt vor der ersten Nachricht (nicht mehr im Systemprompt)
    const sys = srv.requests[0].body.messages![0] as { content: string }
    expect(sys.content).not.toContain('node check.js')
    expect((srv.requests[0].body.messages![1] as { content: string }).content).toContain('\nPrüfbefehl: node check.js')
    // Reasoning wird nicht zurueckgesendet
    expect(JSON.stringify(srv.requests[1].body.messages)).not.toContain('Erst lesen.')
  })
})
