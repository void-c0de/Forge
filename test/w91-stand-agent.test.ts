// Welle 91: Der Agent wartet erst vor dem ersten Schritt, der etwas ändern kann, auf den Stand vor dem Auftrag
// (RunOptions.vorAenderung) - auch vor einem Hook und einem Hintergrund-Befehl. Lesen wartet nicht.
// Nur erfundene Testdaten, Mock-Server, kein Modell.
import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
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

/** Startet einen Auftrag, dessen Stand erst fertig ist, wenn der Test los() ruft. */
async function lauf(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<{ cwd: string; los: () => void; gefragt: () => number; ende: Promise<void>; ev: RunEvent[]; agent: ForgeAgent; runId: string }> {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-agent-')))
  ordner.push(cwd)
  writeFileSync(join(cwd, 'a.txt'), 'eins\nzwei\n')
  srv = await startMockServer(script)
  let los: () => void = () => undefined
  const tor = new Promise<void>((r) => { los = r })
  let gefragt = 0
  const ev: RunEvent[] = []
  const agent = new ForgeAgent()
  const runId = `w91-agent-${++n}`
  const ende = agent.startRun({
    runId, sessionId: 's-w91', cwd, mode: 'auto', messages: [], userInput: 'Erledige das bitte in diesem Ordner.',
    maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 60, compressThresholdPct: 90,
    stages: false, autoLearn: false, projectMemory: false, syntaxCheck: false, autoVerify: false,
    vorAenderung: () => { gefragt++; return tor }, ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }, (e) => { ev.push(e) })
  return { cwd, los, gefragt: () => gefragt, ende, ev, agent, runId }
}
const anfragen = (): number => srv!.requests.length

describe('Welle 91: der Agent wartet erst vor dem ersten ändernden Schritt auf den Stand', () => {
  it('lesende Werkzeuge laufen sofort; erst das Schreib-Werkzeug wartet, und danach wartet nichts mehr', async () => {
    const l = await lauf([
      { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }, { name: 'list_files', arguments: { path: '.' } }] },
      { toolCalls: [{ name: 'grep', arguments: { pattern: 'zwei' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'neu\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'neu2.txt', content: 'neu\n' } }] },
      { content: 'Erledigt.' }
    ])
    expect(await bis(() => anfragen() >= 3)).toBe(true) // drei Anfragen, ohne dass der Stand fertig ist
    await warte(150)
    expect(l.gefragt()).toBe(1)
    expect(existsSync(join(l.cwd, 'neu.txt'))).toBe(false)
    expect(anfragen()).toBe(3)
    l.los()
    await l.ende
    expect(existsSync(join(l.cwd, 'neu.txt'))).toBe(true)
    expect(existsSync(join(l.cwd, 'neu2.txt'))).toBe(true)
    expect(l.gefragt()).toBe(1)
  })

  it('ein Hook vor dem Befehl läuft erst, wenn der Stand fertig ist', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'run_command', arguments: { command: legAn('vom-befehl.txt') } }] }, { content: 'Erledigt.' }], { hooks: { beforeCommand: [{ command: legAn('vom-hook.txt') }] } })
    expect(await bis(() => anfragen() >= 1)).toBe(true)
    await warte(400)
    expect(existsSync(join(l.cwd, 'vom-hook.txt'))).toBe(false)
    expect(existsSync(join(l.cwd, 'vom-befehl.txt'))).toBe(false)
    l.los()
    await l.ende
    expect(existsSync(join(l.cwd, 'vom-hook.txt'))).toBe(true)
    expect(existsSync(join(l.cwd, 'vom-befehl.txt'))).toBe(true)
  })

  it('ein Hintergrund-Befehl startet erst, wenn der Stand fertig ist', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'run_background', arguments: { command: legAn('im-hintergrund.txt') } }] }, { content: 'Erledigt.' }])
    expect(await bis(() => anfragen() >= 1)).toBe(true)
    await warte(400)
    expect(existsSync(join(l.cwd, 'im-hintergrund.txt'))).toBe(false)
    l.los()
    await l.ende
    expect(await bis(() => existsSync(join(l.cwd, 'im-hintergrund.txt')))).toBe(true)
  })

  it('Auftrag ohne ändernden Schritt: es wird nie auf den Stand gewartet', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] }, { content: 'Da steht eins und zwei.' }])
    await l.ende
    expect(l.gefragt()).toBe(0)
    expect(l.ev.some((e) => e.type === 'done')).toBe(true)
  })

  it('Stopp beendet das Warten sofort, der Schritt läuft nicht mehr', async () => {
    const l = await lauf([{ toolCalls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'neu\n' } }] }, { content: 'Erledigt.' }])
    expect(await bis(() => l.gefragt() === 1)).toBe(true)
    const t0 = Date.now()
    l.agent.abort(l.runId)
    await l.ende
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(existsSync(join(l.cwd, 'neu.txt'))).toBe(false)
  })
})
