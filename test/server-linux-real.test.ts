// Linux-Echttest (keine Mocks): ServerManager startet/stoppt einen ECHTEN Prozess namens "llama-swap", der einen
// "llama-server" als Kind startet und /v1/models auf einem freien Port beantwortet. Erkennung ueber das echte /proc.
// Kein Modell, kein echter llama-swap - nur Skripte mit diesen Namen (comm = Dateiname des Skripts).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { ServerManager, listProcProcesses } from '../src/main/server'
import { DEFAULT_SETTINGS, type Settings } from '../src/core/types'

const linux = process.platform === 'linux'
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function freePort(): Promise<number> {
  return new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
}

describe.skipIf(!linux)('Linux: Server starten/stoppen mit echten Prozessen', () => {
  let dir = ''
  let port = 0
  let settings: Settings
  const mine = (): { name: string; pid: number }[] => listProcProcesses().filter((p) => p.name === 'llama-swap' || p.name === 'llama-server')

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'forge-srv-'))
    port = await freePort()
    // llama-server: bleibt am Leben (bash wartet auf sleep -> comm bleibt "llama-server")
    writeFileSync(join(dir, 'llama-server'), '#!/bin/bash\nsleep 600\n:\n')
    // llama-swap: node-Skript (comm = Skriptname), beantwortet /v1/models selbst und startet llama-server als Kind - wie das Original
    writeFileSync(join(dir, 'llama-swap'), `#!${process.execPath}\nrequire('child_process').spawn(${JSON.stringify(join(dir, 'llama-server'))}, [], { stdio: 'ignore' })\nrequire('http').createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ data: [{ id: 'Qwen3.8-27B-lokal' }] })) }).listen(${port}, '127.0.0.1')\n`)
    chmodSync(join(dir, 'llama-server'), 0o755)
    chmodSync(join(dir, 'llama-swap'), 0o755)
    writeFileSync(join(dir, 'llama-swap.yaml'), 'models: {}\n')
    settings = structuredClone(DEFAULT_SETTINGS)
    settings.model.baseUrl = `http://127.0.0.1:${port}/v1`
    settings.server.exePath = join(dir, 'llama-swap')
    settings.server.configPath = join(dir, 'llama-swap.yaml')
  })
  afterAll(() => {
    for (const p of mine()) { try { process.kill(p.pid, 'SIGKILL') } catch { /* weg */ } }
    rmSync(dir, { recursive: true, force: true })
  })

  it('erkennt llama-swap/llama-server ohne .exe und stoppt den eigenen Server samt Kindern', async () => {
    const m = new ServerManager({ getSettings: () => settings, logDir: () => join(dir, 'logs') })
    const s0 = await m.status()
    expect(s0.state, JSON.stringify(s0)).toBe('stopped')
    const r = await m.start()
    expect(r.ok).toBe(true)
    expect(r.status.state).toBe('running')
    expect(r.status.canStop).toBe(true)
    expect(mine().map((p) => p.name).sort()).toEqual(['llama-server', 'llama-swap'])
    const st = await m.stop()
    await sleep(300)
    expect(st.state).toBe('stopped')
    expect(mine()).toEqual([])
  }, 30_000)

  it('stoppt auch einen von aussen gestarteten llama-swap (Linux)', async () => {
    const ext = spawn(join(dir, 'llama-swap'), [], { detached: true, stdio: 'ignore' })
    ext.unref()
    for (let i = 0; i < 50 && mine().length < 2; i++) await sleep(100)
    await sleep(500)
    const m = new ServerManager({ getSettings: () => settings, logDir: () => join(dir, 'logs') })
    const before = await m.status()
    expect(before.state).toBe('foreign')
    expect(before.canStop).toBe(true)
    const st = await m.stop()
    await sleep(300)
    expect(mine()).toEqual([])
    expect(st.state).not.toBe('foreign')
  }, 30_000)
})

describe.skipIf(!linux)('Linux: Standard-Konfiguration', () => {
  it('nimmt ~/llama-swap/llama-swap.yaml, wenn config.yaml fehlt', async () => {
    const { resolveLlamaSwapPaths } = await import('../src/main/server')
    const home = mkdtempSync(join(tmpdir(), 'forge-home-'))
    const old = process.env.HOME
    process.env.HOME = home
    try {
      const { mkdirSync } = await import('node:fs')
      mkdirSync(join(home, 'llama-swap'))
      writeFileSync(join(home, 'llama-swap', 'llama-swap.yaml'), 'models: {}\n')
      const { defaultLlamaSwapPaths } = await import('../src/core/types')
      const def = defaultLlamaSwapPaths('linux', home)
      // Einstellung leer -> Standard; Standard config.yaml fehlt -> llama-swap.yaml daneben
      const r = resolveLlamaSwapPaths({ exePath: def.exe, configPath: def.config }, 'linux')
      expect(r.config).toBe(join(home, 'llama-swap', 'llama-swap.yaml'))
    } finally {
      process.env.HOME = old
      rmSync(home, { recursive: true, force: true })
    }
  })
})
