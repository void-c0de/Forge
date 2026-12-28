// Welle 9 (CORE-A): Syntaxpruefung direkt nach write_file/edit_file (esbuild, g++, python, JSON)
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syntaxCheck } from '@core/tools/syntax'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { HARNESS_SYNTAX_PREFIX, type RunEvent, type RunOptions, type ChatMessage } from '@core/types'

let cwd: string
let srv: MockServer | null = null
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-syntax-'))
})
afterEach(async () => {
  await srv?.close()
  srv = null
  await rm(cwd, { recursive: true, force: true })
})

function has(cmd: string): boolean {
  try {
    execSync(cmd, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const hasGpp = has('g++ --version')
const hasPy = has(process.platform === 'win32' ? 'python --version' : 'python3 --version')

describe('syntaxCheck', () => {
  it('TypeScript kaputt -> rot mit Datei:Zeile, heil -> ok (esbuild, nur Syntax, keine Typen)', async () => {
    const bad = join(cwd, 'bad.ts')
    await writeFile(bad, 'export function f( {\n  return 1\n}\n')
    const r = await syntaxCheck(bad, cwd)
    expect(r.skipped).toBeFalsy()
    expect(r).toMatchObject({ ok: false, tool: 'esbuild' })
    expect(r.output).toMatch(/bad\.ts:\d+:\d+: error/)
    const good = join(cwd, 'good.ts')
    await writeFile(good, 'const n: number = "typfehler ist egal"\nexport { n }\n')
    expect(await syntaxCheck(good, cwd)).toMatchObject({ ok: true, tool: 'esbuild' })
    const tsx = join(cwd, 'k.tsx')
    await writeFile(tsx, 'export const K = () => <div>x</div>\n')
    expect(await syntaxCheck(tsx, cwd)).toMatchObject({ ok: true, tool: 'esbuild' })
  })
  it('JSON', async () => {
    const p = join(cwd, 'x.json')
    await writeFile(p, '{"a": 1,}')
    expect(await syntaxCheck(p, cwd)).toMatchObject({ ok: false, tool: 'json' })
    await writeFile(p, '{"a": 1}')
    expect(await syntaxCheck(p, cwd)).toMatchObject({ ok: true, tool: 'json' })
  })
  it('fremde Endung -> skipped, nie Fehler', async () => {
    const p = join(cwd, 'x.txt')
    await writeFile(p, 'egal')
    expect(await syntaxCheck(p, cwd)).toMatchObject({ ok: true, skipped: true })
    expect(await syntaxCheck(join(cwd, 'fehlt.ts'), cwd)).toMatchObject({ ok: true, skipped: true })
  })
  it.skipIf(!hasGpp)('C++ kaputt -> rot, heil -> ok, Header per temporaerer .cpp', async () => {
    const bad = join(cwd, 'bad.cpp')
    await writeFile(bad, 'int main() { return x; }\n')
    const r = await syntaxCheck(bad, cwd)
    expect(r).toMatchObject({ ok: false, tool: 'g++' })
    expect(r.output).toMatch(/bad\.cpp:1:\d+: error/)
    const good = join(cwd, 'good.cpp')
    await writeFile(good, '#include "h.h"\nint main() { return add(1, 2); }\n')
    await writeFile(join(cwd, 'h.h'), '#pragma once\nint add(int a, int b);\n')
    expect(await syntaxCheck(good, cwd)).toMatchObject({ ok: true, tool: 'g++' })
    expect(await syntaxCheck(join(cwd, 'h.h'), cwd)).toMatchObject({ ok: true, tool: 'g++' })
    await writeFile(join(cwd, 'h.h'), '#pragma once\nint add(int a, int b)\n')
    const hr = await syntaxCheck(join(cwd, 'h.h'), cwd)
    expect(hr).toMatchObject({ ok: false, tool: 'g++' })
    expect(hr.output).toContain('h.h')
    expect(hr.output).not.toContain('hdr_check.cpp')
  })
  it.skipIf(hasGpp)('ohne g++: C++ wird uebersprungen (Hinweis statt Fehler)', async () => {
    const p = join(cwd, 'x.cpp')
    await writeFile(p, 'kaputt(')
    const r = await syntaxCheck(p, cwd)
    expect(r.skipped).toBe(true)
    expect(r.output).toContain('g++')
  })
  it.skipIf(!hasPy)('Python', async () => {
    const p = join(cwd, 'x.py')
    await writeFile(p, 'def f(:\n  pass\n')
    const r = await syntaxCheck(p, cwd)
    expect(r).toMatchObject({ ok: false, tool: 'python' })
    expect(r.output).toContain('x.py')
    await writeFile(p, 'def f():\n  pass\n')
    expect(await syntaxCheck(p, cwd)).toMatchObject({ ok: true, tool: 'python' })
  })
})

describe('Agent: Syntaxpruefung nach write/edit', () => {
  async function run(script: MockTurn[], over: Partial<RunOptions> = {}): Promise<RunEvent[]> {
    srv = await startMockServer(script)
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'sx-1',
      sessionId: 's1',
      cwd,
      mode: 'auto',
      messages: [],
      userInput: 'Aufgabe.',
      maxToolRounds: 20,
      commandTimeoutSec: 10,
      maxOutputLines: 60,
      compressThresholdPct: 40,
      verifyCommand: `node -e "process.exit(0)"`,
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))
    return events
  }
  const toolMsgs = (ev: RunEvent[]) => ev.filter((e) => e.type === 'message' && e.message.role === 'tool').map((e) => (e as { message: ChatMessage }).message)
  const checks = (ev: RunEvent[]) => ev.filter((e) => e.type === 'syntax_check') as Extract<RunEvent, { type: 'syntax_check' }>[]

  it('kaputte .ts -> Tool-Ergebnis mit ROT + Event; heile -> ok; .txt -> nichts', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.ts', content: 'export function f( {\n}\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.ts', content: 'export function f() {\n}\n' } }] },
      { toolCalls: [{ name: 'write_file', arguments: { path: 'n.txt', content: 'egal(' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'fertig' }
    ])
    const [bad, good, txt] = toolMsgs(ev)
    expect(bad.ok).toBe(true) // der Schreibvorgang selbst war erfolgreich
    expect(bad.content).toContain(`${HARNESS_SYNTAX_PREFIX} ROT (esbuild)`)
    expect(bad.content).toMatch(/a\.ts:\d+:\d+: error/)
    expect(bad.content).toContain('Behebe das sofort mit edit_file')
    expect(good.content).toContain(`${HARNESS_SYNTAX_PREFIX} ok (esbuild)`)
    expect(txt.content).not.toContain(HARNESS_SYNTAX_PREFIX)
    const c = checks(ev)
    expect(c.map((x) => [x.path, x.ok])).toEqual([['a.ts', false], ['a.ts', true]])
    // Auch der Request ans Modell traegt den Hinweis (tool-Nachricht)
    expect(JSON.stringify(srv!.requests.at(-1)!.body.messages)).toContain('Syntaxprüfung ROT')
  })
  it('syntaxCheck aus: nichts angehaengt, kein Event', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.ts', content: 'export function f( {\n}\n' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'fertig' }
    ], { syntaxCheck: false })
    expect(toolMsgs(ev)[0].content).not.toContain(HARNESS_SYNTAX_PREFIX)
    expect(checks(ev)).toHaveLength(0)
  })
  it('fehlgeschlagenes write (Pfad ausserhalb) -> keine Pruefung', async () => {
    const ev = await run([
      { toolCalls: [{ name: 'write_file', arguments: { path: '../x.ts', content: 'kaputt(' } }] },
      { content: 'fertig' }
    ])
    expect(toolMsgs(ev)[0].ok).toBe(false)
    expect(checks(ev)).toHaveLength(0)
  })
})
