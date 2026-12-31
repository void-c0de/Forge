// Welle 89 (Gegenprobe Schritt 16a): die Grenze des Nachlaufs. Umbenennen über 23 Dateien -> Hook und Syntaxprüfung für genau 20, die übrigen
// 3 werden als nicht nachgeprüft genannt (nicht verschwiegen). Erfundener Mini-Sprachserver, erfundene Dateien; der Hook ist ein node-Einzeiler.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LspManager, type LspServerSpec } from '@core/lsp/manager'
import { startMockServer, type MockServer } from './mock-server'
import { ForgeAgent } from '@core/index'
import { NACHLAUF_MAX_DATEIEN } from '@core/agent'
import type { RunEvent, RunOptions } from '@core/types'

const FAKE = join(__dirname, 'fixtures', 'fake-lsp.cjs')
const SPEC: LspServerSpec = { id: 'fake-ts', label: 'fakets', programs: ['fake-node'], args: [FAKE], exts: ['.ts'], languageId: () => 'typescript' }
const which = (n: string): string | null => (n === 'fake-node' ? process.execPath : null)
const PROTOKOLL = `node -e "require('fs').appendFileSync('hook-protokoll.txt',process.env.FORGE_FILE_REL+'\\n')"`

let cwd: string
let mgr: LspManager
let srv: MockServer | undefined
beforeEach(async () => {
  cwd = await mkdtemp(join(realpathSync.native(tmpdir()), 'forge-w89gn-'))
  mgr = new LspManager({ servers: [SPEC], which })
})
afterEach(async () => {
  await mgr.stopAll()
  await srv?.close()
  srv = undefined
  await rm(cwd, { recursive: true, force: true })
})

describe('w89 Gegenprobe Schritt 16a: Grenze des Nachlaufs', () => {
  it('w89: 23 umbenannte Dateien -> 20 Hook-Läufe, 20 Syntaxprüfungen, 3 als nicht nachgeprüft genannt', async () => {
    expect(NACHLAUF_MAX_DATEIEN).toBe(20)
    await writeFile(join(cwd, 'eins.ts'), 'export function helferAlt() { return 7 }\n', 'utf8')
    for (let i = 1; i <= 22; i++) await writeFile(join(cwd, `nutzer${String(i).padStart(2, '0')}.ts`), `import { helferAlt } from "./eins"\nexport const n${i} = helferAlt() + ${i}\n`, 'utf8')
    srv = await startMockServer([{ toolCalls: [{ name: 'find_symbol', arguments: { name: 'helferAlt', new_name: 'helferNeu' } }] }, { content: '## Fertig\nUmbenannt.' }])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'r-w89gn', sessionId: 's-w89gn', cwd, userInput: 'Benenne helferAlt in helferNeu um.', messages: [], mode: 'auto', maxToolRounds: 4, commandTimeoutSec: 15,
      maxOutputLines: 120, compressThresholdPct: 40, verifyCommand: 'node -e "0"', autoVerify: false, repoMap: true, lsp: mgr, hooks: { afterEdit: [{ command: PROTOKOLL, match: '*.ts' }] },
      model: { baseUrl: srv.url, apiKey: 'local', model: 'mock', contextWindow: 32768, temperature: 0, maxTokens: 512 } as RunOptions['model']
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    const erg = events.find((e) => e.type === 'tool_result' && e.name === 'find_symbol') as Extract<RunEvent, { type: 'tool_result' }>
    const geaendert = events.filter((e) => e.type === 'file_changed').length
    expect(geaendert).toBe(23) // alle 23 wirklich umbenannt
    const protokoll = (await readFile(join(cwd, 'hook-protokoll.txt'), 'utf8')).trim().split('\n')
    expect(protokoll).toHaveLength(20)
    expect(new Set(protokoll).size).toBe(20) // keine Datei doppelt
    expect(events.filter((e) => e.type === 'syntax_check')).toHaveLength(20)
    expect(erg.output).toContain('[Harness] Nachlauf für 23 geänderte Dateien')
    expect(erg.output).toContain('3 Dateien darüber hinaus nicht nachgeprüft (höchstens 20 je Aufruf)')
  }, 120_000)
})
