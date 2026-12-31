// Welle 91 (Gegenprobe): Der Agent wartet vor JEDEM Weg, der im Ordner etwas ändern kann, auf den Stand vor dem Auftrag -
// MCP (auch „lesend“ gemeldet), verify des Modells, Umbenennen über find_symbol, browser_check mit eval. Ein Stand, der scheitert,
// hält nichts auf; ein Stopp während des Wartens vor einem Hook lässt weder Hook noch Befehl laufen.
// Nur erfundene Testdaten, Mock-Server, kein Modell.
import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import type { McpManager } from '@core/mcp/manager'
import type { RunEvent, RunOptions } from '@core/types'

let srv: MockServer | null = null
const ordner: string[] = []
let n = 0
afterEach(async () => {
  await srv?.close()
  srv = null
  for (const d of ordner.splice(0)) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ } }
})
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function bis(f: () => boolean, ms = 5000): Promise<boolean> {
  const ende = Date.now() + ms
  while (!f() && Date.now() < ende) await warte(3)
  return f()
}
const legAn = (datei: string): string => `node -e "require('fs').writeFileSync('${datei}','x')"`

async function lauf(script: MockTurn[], over: Partial<RunOptions> = {}, stand?: () => Promise<unknown>): Promise<{ cwd: string; los: () => void; gefragt: () => number; ende: Promise<void>; ev: RunEvent[]; agent: ForgeAgent; runId: string }> {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-gp-')))
  ordner.push(cwd)
  writeFileSync(join(cwd, 'a.txt'), 'eins\nzwei\n')
  srv = await startMockServer(script)
  let los: () => void = () => undefined
  const tor = new Promise<void>((r) => { los = r })
  let gefragt = 0
  const ev: RunEvent[] = []
  const agent = new ForgeAgent()
  const runId = `w91-gp-${++n}`
  const ende = agent.startRun({
    runId, sessionId: 's-w91', cwd, mode: 'auto', messages: [], userInput: 'Erledige das bitte in diesem Ordner.',
    maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90,
    stages: false, autoLearn: false, projectMemory: false, syntaxCheck: false, autoVerify: false,
    vorAenderung: stand ?? (() => { gefragt++; return tor }), ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }, (e) => { ev.push(e) })
  return { cwd, los, gefragt: () => gefragt, ende, ev, agent, runId }
}

describe('Welle 91 (Gegenprobe): jeder ändernde Weg wartet auf den Stand', () => {
  it('MCP: ein Aufruf wartet auf den Stand - auch einer, den der Server „lesend“ nennt', async () => {
    for (const server of ['schreibt', 'liest']) {
      const gerufen: string[] = []
      const mcp = {
        hasEnabledServers: () => true, promptSummary: async () => '',
        isReadOnlyCall: (a: Record<string, unknown>) => a.action !== 'call' || a.server === 'liest',
        describeForTool: async () => ({ ok: true, output: 'Server: liest, schreibt' }),
        call: async (_c: string, s?: string) => { gerufen.push(String(s)); return { ok: true, output: 'fertig' } }
      } as unknown as McpManager
      const l = await lauf([{ toolCalls: [{ name: 'mcp', arguments: { action: 'call', server, tool: 'tu_was', arguments: {} } }] }, { content: 'Erledigt.' }], { mcp })
      expect(await bis(() => l.gefragt() === 1)).toBe(true)
      await warte(150)
      expect(gerufen).toEqual([])
      l.los()
      await l.ende
      expect(gerufen).toEqual([server])
      await srv?.close()
      srv = null
    }
  })

  it('verify des Modells (führt den Prüfbefehl aus) wartet auf den Stand', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'verify', arguments: {} }] }, { content: 'Erledigt.' }], { verifyCommand: legAn('verify-lief.txt') })
    expect(await bis(() => l.gefragt() === 1)).toBe(true)
    await warte(300)
    expect(existsSync(join(l.cwd, 'verify-lief.txt'))).toBe(false)
    l.los()
    await l.ende
    expect(existsSync(join(l.cwd, 'verify-lief.txt'))).toBe(true)
  })

  it('scheitert der Stand (Fehler), läuft der Auftrag ohne ihn weiter - wie bisher', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'neu\n' } }] }, { content: 'Erledigt.' }], {}, () => { throw new Error('kaputt') })
    await l.ende
    expect(existsSync(join(l.cwd, 'neu.txt'))).toBe(true)
  })

  it('Stopp, während vor einem Hook auf den Stand gewartet wird: weder Hook noch Befehl laufen, auch nicht nachträglich', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'run_command', arguments: { command: legAn('vom-befehl.txt') } }] }, { content: 'Erledigt.' }], { hooks: { beforeCommand: [{ command: legAn('vom-hook.txt') }] } })
    expect(await bis(() => l.gefragt() === 1)).toBe(true)
    const t0 = Date.now()
    l.agent.abort(l.runId)
    await l.ende
    expect(Date.now() - t0).toBeLessThan(3000)
    l.los() // der Stand wird erst nach dem Stopp fertig
    await warte(400)
    expect(existsSync(join(l.cwd, 'vom-hook.txt'))).toBe(false)
    expect(existsSync(join(l.cwd, 'vom-befehl.txt'))).toBe(false)
    const ende = l.ev.find((e) => e.type === 'done')
    expect(ende && 'status' in ende ? ende.status : '').toBe('aborted')
  })

  it('mehrere ändernde Schritte in EINER Antwort: keiner läuft vor dem Stand, danach alle in der Reihenfolge', async () => {
    const l = await lauf([{ toolCalls: [
      { name: 'write_file', arguments: { path: 'eins.txt', content: '1\n' } },
      { name: 'run_command', arguments: { command: legAn('zwei.txt') } },
      { name: 'edit_file', arguments: { path: 'a.txt', old_string: 'eins', new_string: 'EINS' } }
    ] }, { content: 'Erledigt.' }])
    expect(await bis(() => l.gefragt() === 1)).toBe(true)
    await warte(300)
    expect(existsSync(join(l.cwd, 'eins.txt'))).toBe(false)
    expect(existsSync(join(l.cwd, 'zwei.txt'))).toBe(false)
    l.los()
    await l.ende
    expect(existsSync(join(l.cwd, 'eins.txt'))).toBe(true)
    expect(existsSync(join(l.cwd, 'zwei.txt'))).toBe(true)
    expect(l.gefragt()).toBe(1)
  })
})
