// llama-swap-Server (PLAN-W2 3.3): node:child_process ist komplett gemockt - hier wird NIE ein echter Prozess gestartet.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from '@core/types'
import { DEFAULT_SETTINGS } from '@core/types'

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
  spawn: vi.fn()
}))

import { execFile, spawn } from 'node:child_process'
import { ServerManager, parseTasklist, listenAddress } from '../src/main/server'

const execFileMock = vi.mocked(execFile) as unknown as ReturnType<typeof vi.fn>
const spawnMock = vi.mocked(spawn) as unknown as ReturnType<typeof vi.fn>

class FakeChild extends EventEmitter {
  pid = 4242
  exitCode: number | null = null
  killed = false
  kill = vi.fn(() => { this.killed = true; return true })
}

const CSV_FOREIGN = '"llama-server.exe","1234","Console","1","9.000.000 K"\r\n"explorer.exe","99","Console","1","1 K"\r\n'
const CSV_NONE = '"explorer.exe","99","Console","1","1 K"\r\n'

let dir: string
let exe: string
let cfg: string
let platform: PropertyDescriptor | undefined

function tasklist(csv: string): void {
  execFileMock.mockImplementation((_cmd: string, _args: string[], _o: unknown, cb: (e: null, out: string) => void) => { cb(null, csv); return undefined })
}

function settings(over: Partial<Settings['server']> = {}): Pick<Settings, 'model' | 'server'> {
  return { model: { ...DEFAULT_SETTINGS.model, baseUrl: 'http://127.0.0.1:8080' }, server: { exePath: exe, configPath: cfg, autoStart: true, stopOnExit: true, ...over } }
}

function fetchSequence(results: boolean[]): ReturnType<typeof vi.fn> {
  let i = 0
  const f = vi.fn(async () => {
    const ok = results[Math.min(i, results.length - 1)]
    i++
    if (!ok) throw new TypeError('fetch failed')
    return new Response('{"data":[]}', { status: 200 })
  })
  vi.stubGlobal('fetch', f)
  return f
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-server-'))
  exe = join(dir, 'llama-swap.exe')
  cfg = join(dir, 'llama-swap.yaml')
  await writeFile(exe, 'fake')
  await writeFile(cfg, 'models:\n')
  execFileMock.mockReset()
  spawnMock.mockReset()
  // tasklist gibt es nur auf Windows: Plattform fuer den Test vortaeuschen
  platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'win32' })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  if (platform) Object.defineProperty(process, 'platform', platform)
  await rm(dir, { recursive: true, force: true })
})

describe('parseTasklist / listenAddress', () => {
  it('erkennt nur ueberwachte Prozesse', () => {
    expect(parseTasklist(CSV_FOREIGN)).toEqual([{ name: 'llama-server.exe', pid: 1234 }])
    expect(parseTasklist(CSV_NONE)).toEqual([])
    expect(parseTasklist('"LLAMA-SWAP.EXE","7","Console","1","1 K"')).toEqual([{ name: 'llama-swap.exe', pid: 7 }])
  })
  it('Port aus Basis-URL', () => {
    expect(listenAddress('http://127.0.0.1:8080')).toBe('127.0.0.1:8080')
    expect(listenAddress('http://localhost:9000/v1')).toBe('127.0.0.1:9000')
    expect(listenAddress('kaputt')).toBe('127.0.0.1:8080')
  })
})

describe('ServerManager', () => {
  it('anderer Modellserver (nicht auf dem Port) -> nicht "fremd", aber start() startet NICHT (GPU-Regel)', async () => {
    tasklist(CSV_FOREIGN)
    fetchSequence([false])
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs') })
    const st = await m.status()
    // Welle 13b: fremd nur, wenn :8080 belegt ist - hier laeuft llama-server.exe woanders
    expect(st.state).toBe('stopped')
    expect(st.otherModelProcesses).toEqual(['llama-server.exe'])
    const r = await m.start()
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('foreign_process')
      expect(r.error.message).toContain('nicht von Forge gestartet')
    }
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('Port belegt von fremder PID (netstat) -> foreign mit Prozessname', async () => {
    execFileMock.mockImplementation((cmd: string, _args: string[], _o: unknown, cb: (e: null, out: string) => void) => {
      cb(null, cmd === 'netstat' ? '  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       1234\r\n  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       900\r\n' : CSV_FOREIGN)
      return undefined
    })
    fetchSequence([true])
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs') })
    const st = await m.status()
    expect(st.state).toBe('foreign')
    expect(st.foreignProcesses).toEqual(['llama-server.exe'])
    expect(st.otherModelProcesses).toBeUndefined() // der Port-Besitzer ist kein "anderer" Server
    expect((await m.start()).ok).toBe(false)
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('erreichbar ohne bekannten Prozess -> foreign (nie zweiten Server starten)', async () => {
    tasklist(CSV_NONE)
    fetchSequence([true])
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs') })
    expect((await m.status()).state).toBe('foreign')
    expect((await m.start()).ok).toBe(false)
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('stopped -> spawn mit korrekten Argumenten, Log-Datei, starting -> running', async () => {
    tasklist(CSV_NONE)
    // status(): nicht erreichbar; doStart-status: nein; Polling: 1x nein, dann ja
    fetchSequence([false, false, false, true])
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)
    const statuses: string[] = []
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), onStatus: (s) => statuses.push(s.state), sleep: async () => undefined })
    expect((await m.status()).state).toBe('stopped')

    const r = await m.start()
    expect(r.ok).toBe(true)
    expect(r.status.state).toBe('running')
    expect(r.status.managedByForge).toBe(true)
    expect(r.status.pid).toBe(4242)
    expect(spawnMock).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = spawnMock.mock.calls[0] as [string, string[], { windowsHide: boolean; detached: boolean }]
    expect(cmd).toBe(exe)
    expect(args).toEqual(['-config', cfg, '-listen', '127.0.0.1:8080'])
    expect(opts.windowsHide).toBe(true)
    expect(opts.detached).toBe(false)
    expect(statuses).toContain('starting')
    expect(statuses[statuses.length - 1]).toBe('running')
    const logs = await readdir(join(dir, 'logs'))
    expect(logs.some((f) => /^llama-swap-\d{8}-\d{6}\.log$/.test(f))).toBe(true)
    expect(r.status.logPath).toContain('llama-swap-')

    // zweiter start() waehrend running: kein neuer Prozess
    const again = await m.start()
    expect(again.ok).toBe(true)
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })

  it('stop nur bei managedByForge; kill + taskkill', async () => {
    tasklist(CSV_NONE)
    fetchSequence([false, false, true, true, false])
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), sleep: async () => undefined })
    // ohne eigenen Prozess: stop aendert nichts
    const before = await m.stop()
    expect(before.managedByForge).toBe(false)
    expect(execFileMock.mock.calls.every((c) => c[0] === 'tasklist' || c[0] === 'netstat')).toBe(true) // nur lesen, nichts beenden

    await m.start()
    expect(m.managedPid).toBe(4242)
    const st = await m.stop()
    expect(child.kill).toHaveBeenCalled()
    const taskkill = execFileMock.mock.calls.find((c) => c[0] === 'taskkill')
    expect(taskkill?.[1]).toEqual(['/PID', '4242', '/T', '/F'])
    expect(st.managedByForge).toBe(false)
    expect(m.managedPid).toBeNull()
  })

  it('exe fehlt -> not_found mit Pfad, kein spawn', async () => {
    tasklist(CSV_NONE)
    fetchSequence([false])
    await rm(exe)
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs') })
    const r = await m.start()
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('not_found')
      expect(r.error.message).toContain(exe)
    }
    expect(spawnMock).not.toHaveBeenCalled()
    expect((await m.status()).state).toBe('error')
  })

  it('Prozess stirbt mit Fehlercode -> error mit Log-Hinweis', async () => {
    tasklist(CSV_NONE)
    fetchSequence([false])
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), sleep: async () => { child.exitCode = 1; child.emit('exit', 1) } })
    const r = await m.start()
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.message).toContain('Code 1')
      expect(r.error.hint).toBe('Was schiefging, steht in der Protokolldatei.')
      expect(r.status.logPath).toContain('.log') // der Pfad selbst steht nur hier (Knopf „Protokoll öffnen“)
    }
  })

  it('shutdown stoppt nur bei stopOnExit', async () => {
    tasklist(CSV_NONE)
    fetchSequence([false, false, true])
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)
    let stopOnExit = false
    const m = new ServerManager({ getSettings: () => settings({ stopOnExit }), logDir: () => join(dir, 'logs'), sleep: async () => undefined })
    await m.start()
    await m.shutdown()
    expect(child.kill).not.toHaveBeenCalled()
    stopOnExit = true
    await m.shutdown()
    expect(child.kill).toHaveBeenCalled()
  })
})

// ---- Linux-Port: Prozesserkennung ueber /proc (gefaelscht), Pfade je Plattform, Prozessgruppe beenden ----
import { mkdir } from 'node:fs/promises'
import { delimiter } from 'node:path'
import { listProcProcesses, parsePs, resolveLlamaSwapPaths, isForeignPlatformPath, findOnPath, isSwapProcess } from '../src/main/server'
import { defaultLlamaSwapPaths } from '@core/types'

async function fakeProc(root: string, procs: Record<number, { comm: string; cmdline?: string }>): Promise<string> {
  const p = join(root, 'proc')
  await mkdir(p, { recursive: true })
  await mkdir(join(p, 'self'), { recursive: true }) // nicht-numerische Eintraege werden ignoriert
  for (const [pid, v] of Object.entries(procs)) {
    await mkdir(join(p, pid), { recursive: true })
    await writeFile(join(p, pid, 'comm'), v.comm + '\n')
    await writeFile(join(p, pid, 'cmdline'), (v.cmdline ?? v.comm) + '\0--flag\0')
  }
  return p
}

describe('Linux: Prozesse und Pfade', () => {
  it('/proc: erkennt llama-server/llama-swap per comm und argv[0], sonst nichts', async () => {
    const p = await fakeProc(dir, {
      100: { comm: 'llama-server' },
      101: { comm: 'bash' },
      102: { comm: 'start.sh', cmdline: '/opt/llama/llama-swap' },
      103: { comm: 'llama-server-x', cmdline: '/usr/bin/llama-server-x' }
    })
    expect(listProcProcesses(p).sort((a, b) => a.pid - b.pid)).toEqual([{ name: 'llama-server', pid: 100 }, { name: 'llama-swap', pid: 102 }])
    expect(listProcProcesses(join(dir, 'gibt-es-nicht'))).toEqual([])
  })
  it('ps-Ausgabe (macOS) und Namensvergleich mit/ohne .exe', () => {
    expect(parsePs('  12 /usr/local/bin/llama-swap\n  13 zsh\n 14 llama-server\n')).toEqual([{ name: 'llama-swap', pid: 12 }, { name: 'llama-server', pid: 14 }])
    expect(isSwapProcess('llama-swap')).toBe(true)
    expect(isSwapProcess('llama-swap.exe')).toBe(true)
    expect(isSwapProcess('llama-server')).toBe(false)
  })
  it('Standardpfade je Plattform; Windows-Pfad aus gemeinsamen Einstellungen gilt unter Linux nicht', () => {
    expect(defaultLlamaSwapPaths('win32').exe).toMatch(/^C:\\.*llama-swap\.exe$/)
    expect(defaultLlamaSwapPaths('linux', '/home/test')).toEqual({ exe: '/home/test/llama-swap/llama-swap', config: '/home/test/llama-swap/config.yaml' })
    expect(isForeignPlatformPath('C:\\x\\llama-swap.exe', 'linux')).toBe(true)
    expect(isForeignPlatformPath('/opt/llama-swap', 'linux')).toBe(false)
    expect(isForeignPlatformPath('/opt/llama-swap', 'win32')).toBe(false) // Windows: Einstellung gilt immer
    expect(isForeignPlatformPath('C:\\x', 'win32')).toBe(false)
    const r = resolveLlamaSwapPaths({ exePath: 'C:\\ki\\llama-swap.exe', configPath: '/etc/ls.yaml' }, 'linux')
    expect(r.exe).not.toContain('C:')
    expect(r.config).toBe('/etc/ls.yaml')
    // Windows: Einstellung gilt wie bisher
    expect(resolveLlamaSwapPaths({ exePath: 'D:\\ls.exe', configPath: '' }, 'win32')).toEqual({ exe: 'D:\\ls.exe', config: defaultLlamaSwapPaths('win32').config })
  })
  it('findOnPath findet llama-swap im PATH', async () => {
    await mkdir(join(dir, 'bin'), { recursive: true })
    await writeFile(join(dir, 'bin', 'llama-swap'), '#!/bin/sh\n')
    expect(findOnPath('llama-swap', ['/gibt/es/nicht', join(dir, 'bin')].join(delimiter))).toBe(join(dir, 'bin', 'llama-swap'))
    expect(findOnPath('llama-swap', '/gibt/es/nicht')).toBeNull()
  })
})

describe('ServerManager unter Linux', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
  })

  it('fremder llama-server (aus /proc, nicht auf dem Port) -> nicht fremd, startet trotzdem NICHT', async () => {
    const p = await fakeProc(dir, { 777: { comm: 'llama-server' } })
    fetchSequence([false])
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), procDir: p })
    const st = await m.status()
    expect(st.state).toBe('stopped')
    expect(st.otherModelProcesses).toEqual(['llama-server'])
    expect((await m.start()).ok).toBe(false)
    expect(spawnMock).not.toHaveBeenCalled()
    expect(execFileMock).not.toHaveBeenCalled() // kein tasklist/netstat unter Linux
  })

  it('spawn in eigener Prozessgruppe; stop beendet die Gruppe (SIGTERM, dann SIGKILL), kein taskkill', async () => {
    const p = await fakeProc(dir, {})
    fetchSequence([false, false, true, true, false])
    const child = new FakeChild() as FakeChild & { signalCode: string | null }
    child.signalCode = null
    spawnMock.mockReturnValue(child)
    const killed: [number, string | number | undefined][] = []
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      killed.push([pid, sig])
      return true // Gruppe "lebt" bis SIGKILL
    }) as typeof process.kill)
    try {
      const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), sleep: async () => undefined, procDir: p })
      const r = await m.start()
      expect(r.ok).toBe(true)
      const [, , opts] = spawnMock.mock.calls[0] as [string, string[], { detached: boolean; windowsHide?: boolean }]
      expect(opts.detached).toBe(true)
      expect(opts.windowsHide).toBeUndefined()
      await m.stop()
      expect(child.kill).toHaveBeenCalled()
      expect(killed[0]).toEqual([-4242, 'SIGTERM'])
      expect(killed[killed.length - 1]).toEqual([-4242, 'SIGKILL'])
      expect(execFileMock.mock.calls.some((c) => c[0] === 'taskkill')).toBe(false)
      expect(m.managedPid).toBeNull()
    } finally {
      killSpy.mockRestore()
    }
  })

  it('Programm fehlt -> Fehlermeldung ohne .exe', async () => {
    const p = await fakeProc(dir, {})
    fetchSequence([false])
    await rm(exe)
    const m = new ServerManager({ getSettings: () => settings(), logDir: () => join(dir, 'logs'), procDir: p })
    const r = await m.start()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.message).toMatch(/^llama-swap nicht gefunden/)
  })
})
