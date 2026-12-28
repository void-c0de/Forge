// Welle 18 C Punkt 10 (Main, server.ts): verwaiste Modellserver erkennen (llama-server ohne laufendes llama-swap, nicht auf dem
// Port der Basis-URL), genau diese PID beenden (nie per Name/Muster), beim Stoppen auch llama-server-Kinder beenden, die
// llama-swap in eine eigene Prozessgruppe gelegt hat. node:child_process ist gemockt - hier startet bzw. beendet NIE ein echter
// Prozess (process.kill ist ebenfalls ersetzt). Nur erfundene Testdaten (PIDs, Ports, Pfade).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
import { execFile, spawn } from 'node:child_process'
import { ServerManager, listenSockets, procListenPorts, cmdlinePort, parseNetstatListeners, orphanText } from '../src/main/server'
import { DEFAULT_SETTINGS, type Settings } from '../src/core/types'

const execFileMock = vi.mocked(execFile) as unknown as ReturnType<typeof vi.fn>
const spawnMock = vi.mocked(spawn) as unknown as ReturnType<typeof vi.fn>

const TCP_HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'
const tcpLine = (port: number, st: string, inode: string): string =>
  `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0\n`

type FakeProcs = Record<number, { comm: string; ppid?: number; fds?: string[]; args?: string[] }>
/** Erfundener /proc-Ordner (comm, cmdline, stat mit ppid, fd-Links). */
function addProcs(p: string, procs: FakeProcs): void {
  for (const [pid, v] of Object.entries(procs)) {
    mkdirSync(join(p, pid, 'fd'), { recursive: true })
    writeFileSync(join(p, pid, 'comm'), v.comm + '\n')
    writeFileSync(join(p, pid, 'cmdline'), [v.comm, ...(v.args ?? [])].join('\0') + '\0')
    writeFileSync(join(p, pid, 'stat'), `${pid} (${v.comm}) S ${v.ppid ?? 1} ${pid} ${pid} 0 -1\n`)
    for (const [i, target] of (v.fds ?? []).entries()) symlinkSync(target, join(p, pid, 'fd', String(i + 3)))
  }
}
function fakeProc(root: string, procs: FakeProcs, tcp = ''): string {
  const p = join(root, 'proc')
  mkdirSync(join(p, 'net'), { recursive: true })
  writeFileSync(join(p, 'net', 'tcp'), tcp)
  addProcs(p, procs)
  return p
}

let dir = ''
let platform: PropertyDescriptor | undefined
const setPlatform = (v: string): void => { Object.defineProperty(process, 'platform', { value: v }) }
const settings = (): Pick<Settings, 'model' | 'server'> => ({ model: { ...DEFAULT_SETTINGS.model, baseUrl: 'http://127.0.0.1:8080' }, server: { exePath: join(dir, 'llama-swap'), configPath: join(dir, 'c.yaml'), autoStart: true, stopOnExit: true } })
const up = (ok: boolean): void => { vi.stubGlobal('fetch', vi.fn(async () => { if (!ok) throw new TypeError('fetch failed'); return new Response('{"status":"ok"}', { status: 200 }) })) }

/** process.kill ersetzen: Signal 0 = lebt (Menge alive), sonst Signal merken; ein beendeter Prozess verschwindet (onDeath). */
function fakeKill(alive: Set<number>, killed: [number, unknown][], o: { survive?: (pid: number) => boolean; onDeath?: (pid: number) => void } = {}) {
  return vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
    if (sig === 0 || sig === undefined) { if (!alive.has(pid)) throw new Error('ESRCH'); return true }
    killed.push([pid, sig])
    if (!o.survive?.(pid) && alive.delete(pid)) o.onDeath?.(pid)
    return true
  }) as typeof process.kill)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-w18c-srv-'))
  platform = Object.getOwnPropertyDescriptor(process, 'platform')
  execFileMock.mockReset()
  spawnMock.mockReset()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (platform) Object.defineProperty(process, 'platform', platform)
  await rm(dir, { recursive: true, force: true })
})

describe('Ports der Prozesse', () => {
  it('/proc/net/tcp: alle LISTEN-Sockets; Ports je PID ueber die fds, Rueckfall --port aus der cmdline; netstat je PID', () => {
    const tcp = TCP_HEAD + tcpLine(5800, '0A', '901') + tcpLine(5801, '01', '902') + tcpLine(8080, '0A', '903')
    expect(listenSockets(tcp)).toEqual([['901', 5800], ['903', 8080]])
    const p = fakeProc(dir, { 40: { comm: 'llama-server', fds: ['socket:[901]', '/dev/null'] }, 41: { comm: 'llama-server', args: ['-m', '/modelle/erfunden.gguf', '--port', '5900'] }, 42: { comm: 'llama-server', args: ['--port=5901'] }, 43: { comm: 'llama-server' } }, tcp)
    const ports = procListenPorts(p, [40, 41, 42, 43, 99])
    expect(ports.get(40)).toEqual([5800])
    expect(ports.get(41)).toEqual([5900])
    expect(ports.get(42)).toEqual([5901])
    expect(ports.has(43)).toBe(false)
    expect(ports.has(99)).toBe(false)
    expect(cmdlinePort(p, 41)).toBe(5900)
    expect(cmdlinePort(p, 43)).toBeNull()
    const ns = parseNetstatListeners('  TCP    127.0.0.1:5800   0.0.0.0:0   LISTENING   1234\r\n  TCP    [::]:5801   [::]:0   LISTENING   1234\r\n  TCP    127.0.0.1:50000   127.0.0.1:5800   ESTABLISHED   77\r\n  UDP    0.0.0.0:53   *:*   5\r\n')
    expect(ns.get(1234)).toEqual([5800, 5801])
    expect(ns.has(77)).toBe(false)
    expect(orphanText([{ pid: 1234, name: 'llama-server', port: 5800 }, { pid: 7, name: 'llama-server.exe' }])).toBe('llama-server PID 1234 auf Port 5800, llama-server.exe PID 7')
  })
})

describe.skipIf(process.platform === 'win32')('Verwaiste Modellserver (Linux)', () => {
  beforeEach(() => setPlatform('linux'))

  it('llama-server ohne llama-swap, nicht auf :8080 -> verwaist (mit Port); start() startet nicht und nennt "Beenden"', async () => {
    const tcp = TCP_HEAD + tcpLine(5800, '0A', '901')
    const p = fakeProc(dir, { 4711: { comm: 'llama-server', fds: ['socket:[901]'] }, 300: { comm: 'bash' } }, tcp)
    up(false)
    const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => null })
    const st = await m.status()
    expect(st.state).toBe('stopped')
    expect(st.otherModelProcesses).toEqual(['llama-server'])
    expect(st.orphanModelProcesses).toEqual([{ pid: 4711, name: 'llama-server', port: 5800 }])
    const r = await m.start()
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('foreign_process')
      expect(r.error.hint).toContain('Beenden')
      expect(r.error.hint).toContain('PID 4711')
    }
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('llama-server als Kind eines laufenden llama-swap (anderes Programm) ist NICHT verwaist; der Server auf :8080 auch nicht', async () => {
    const p = fakeProc(dir, { 700: { comm: 'llama-swap' }, 701: { comm: 'llama-server', ppid: 700 } })
    up(false)
    const st = await new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => null }).status()
    expect(st.otherModelProcesses?.sort()).toEqual(['llama-server', 'llama-swap'])
    expect(st.orphanModelProcesses).toBeUndefined()
    // llama-server direkt auf dem Port der Basis-URL: "fremd" (wird bewusst benutzt), nicht verwaist
    const p2 = fakeProc(join(dir, 'b'), { 800: { comm: 'llama-server' } })
    up(true)
    const st2 = await new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p2, portOwner: async () => 800 }).status()
    expect(st2.state).toBe('foreign')
    expect(st2.orphanModelProcesses).toBeUndefined()
  })

  it('killOrphan: nur genau die verwaiste PID (SIGTERM, positiv, keine Gruppe); andere PIDs werden abgelehnt', async () => {
    const p = fakeProc(dir, { 4711: { comm: 'llama-server' }, 4712: { comm: 'llama-server' }, 300: { comm: 'bash' } })
    up(false)
    const alive = new Set([4711, 4712, 300])
    const killed: [number, unknown][] = []
    fakeKill(alive, killed, { onDeath: (pid) => rmSync(join(p, String(pid)), { recursive: true, force: true }) })
    const statuses: unknown[] = []
    const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => null, sleep: async () => undefined, onStatus: (s) => statuses.push(s) })
    expect((await m.killOrphan(300)).ok).toBe(false) // bash ist kein verwaister Modellserver
    expect((await m.killOrphan(-1)).ok).toBe(false)
    expect((await m.killOrphan(99999)).ok).toBe(false)
    expect(killed).toEqual([])
    const r = await m.killOrphan(4711)
    expect(killed).toEqual([[4711, 'SIGTERM']]) // positiv = nie eine Prozessgruppe
    expect(r.ok).toBe(true)
    expect(r.message).toContain('PID 4711')
    expect(r.status.orphanModelProcesses).toEqual([{ pid: 4712, name: 'llama-server' }]) // der andere bleibt
    expect(statuses.length).toBeGreaterThan(0)
  })

  it('killOrphan: Prozess ueberlebt (z. B. anderer Benutzer) -> SIGTERM, dann SIGKILL, ok false mit Hinweis', async () => {
    const p = fakeProc(dir, { 4711: { comm: 'llama-server' } })
    up(false)
    const killed: [number, unknown][] = []
    fakeKill(new Set([4711]), killed, { survive: () => true })
    const r = await new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => null, sleep: async () => undefined }).killOrphan(4711)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/anderen Benutzer/)
    expect(killed).toEqual([[4711, 'SIGTERM'], [4711, 'SIGKILL']])
  })

  it('stop() des eigenen llama-swap: erst die Gruppe, dann die gemerkten Kinder (eigene Gruppe); fremder llama-server bleibt', async () => {
    const p = fakeProc(dir, {})
    await writeFile(join(dir, 'llama-swap'), 'erfunden')
    await writeFile(join(dir, 'c.yaml'), 'models:\n')
    let spawned = false
    vi.stubGlobal('fetch', vi.fn(async () => { if (!spawned) throw new TypeError('fetch failed'); return new Response('{}', { status: 200 }) }))
    const child = Object.assign(new EventEmitter(), { pid: 4242, exitCode: null as number | null, signalCode: null as string | null, kill: vi.fn(() => true) })
    spawnMock.mockImplementation(() => {
      spawned = true
      addProcs(p, { 4242: { comm: 'llama-swap' }, 4243: { comm: 'llama-server', ppid: 4242 }, 4244: { comm: 'llama-server', ppid: 4243 } })
      return child
    })
    const alive = new Set([4242, -4242, 4243, 4244, 5000])
    const killed: [number, unknown][] = []
    fakeKill(alive, killed)
    const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => (spawned && alive.has(4242) ? 4242 : null), sleep: async () => undefined })
    const r = await m.start()
    expect(r.ok).toBe(true)
    expect(r.status.state).toBe('running')
    addProcs(p, { 5000: { comm: 'llama-server' } }) // erst jetzt: llama-server eines anderen Programms
    await m.stop()
    const pids = killed.map(([pid]) => pid)
    expect(pids[0]).toBe(-4242) // erst die Prozessgruppe
    expect(pids).toContain(4243)
    expect(pids).toContain(4244)
    expect(pids).not.toContain(5000)
    expect(child.kill).toHaveBeenCalled()
    expect(m.managedPid).toBeNull()
  })
})

describe('Verwaiste Modellserver (Windows)', () => {
  beforeEach(() => setPlatform('win32'))

  it('tasklist: llama-server.exe ohne llama-swap.exe -> verwaist mit Port aus netstat; killOrphan = taskkill /PID <pid> /T /F', async () => {
    let tasks = '"llama-server.exe","1234","Console","1","9.000.000 K"\r\n"explorer.exe","99","Console","1","1 K"\r\n'
    execFileMock.mockImplementation((cmd: string, _args: string[], _o: unknown, cb: (e: Error | null, out: string) => void) => {
      if (cmd === 'netstat') cb(null, '  TCP    127.0.0.1:5800   0.0.0.0:0   LISTENING   1234\r\n')
      else if (cmd === 'taskkill') { tasks = tasks.replace(/^"llama-server\.exe".*\r\n/m, ''); cb(null, '') }
      else cb(null, tasks)
      return undefined
    })
    up(false)
    const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs') })
    const st = await m.status()
    expect(st.orphanModelProcesses).toEqual([{ pid: 1234, name: 'llama-server.exe', port: 5800 }])
    const r = await m.killOrphan(1234)
    const tk = execFileMock.mock.calls.filter((c) => c[0] === 'taskkill')
    expect(tk).toHaveLength(1)
    expect(tk[0][1]).toEqual(['/PID', '1234', '/T', '/F'])
    expect(r.ok).toBe(true)
    expect(r.status.orphanModelProcesses).toBeUndefined()
  })

  it('laeuft irgendein llama-swap.exe, ist kein llama-server.exe verwaist', async () => {
    execFileMock.mockImplementation((cmd: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string) => void) => {
      cb(null, cmd === 'netstat' ? '' : '"llama-server.exe","1234","Console","1","1 K"\r\n"llama-swap.exe","1200","Console","1","1 K"\r\n')
      return undefined
    })
    up(false)
    const st = await new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs') }).status()
    expect(st.otherModelProcesses?.length).toBeGreaterThan(0)
    expect(st.orphanModelProcesses).toBeUndefined()
  })
})

describe('Quelltext-Regeln', () => {
  it('kein pkill/killall im Programm - Prozesse nur per exakter PID', () => {
    const files: string[] = []
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n)) files.push(p)
      }
    }
    walk(join(import.meta.dirname, '..', 'src'))
    // Kommentare ("nie pkill -f") zaehlen nicht - nur Code (Programmname als Text oder in einem Befehl)
    const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n')
    const hits = files.filter((f) => /['"`](pkill|killall)['"`]|\b(pkill|killall)\s+-/.test(code(f)))
    expect(hits).toEqual([])
  })
})
