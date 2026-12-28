// Welle 13b (Main): ein GPU-Slot, fremder Server nur per Port + PID-Datei, stopForeign nur fuer den Port-Besitzer, /health,
// Modell-laedt-Erkennung (/running), iGPU-Wahl (DRI_PRIME, boot_vga, Treiber), Effekte pausieren, Kleinigkeiten (Kuerzungshinweis,
// read_file-Groesse). node:child_process ist gemockt - hier startet NIE ein echter Prozess. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtemp, mkdir, rm, symlink, writeFile, truncate } from 'node:fs/promises'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
import { spawn } from 'node:child_process'
import { createGpuSlot } from '../src/main/gpu-slot'
import { ServerManager, listenInodes, parseNetstat, pidOfInodes, linuxPortOwner, procParents, descendantsOf, portOf, reachable, modelHealthy } from '../src/main/server'
import { modelLoadState } from '../src/main/models'
import { pickIgpuRenderNode, describeChoice } from '../src/main/gpu'
import { isModelBusy } from '../src/renderer/src/lib/framegate'
import { trimOutput, TRIM_HINT } from '../src/core/tools/output'
import { readFileTool, READ_FILE_MAX_BYTES, tooBigNote } from '../src/core/tools/read_file'
import { DEFAULT_SETTINGS, type Settings, type ToolContext } from '../src/core/types'

const spawnMock = vi.mocked(spawn) as unknown as ReturnType<typeof vi.fn>

describe('GPU-Slot', () => {
  it('nacheinander in Reihenfolge; tryAcquire nur wenn frei und niemand wartet; Freigabe doppelt harmlos', async () => {
    const slot = createGpuSlot()
    const order: string[] = []
    const r1 = await slot.acquire('Lernen')
    expect(slot.holder()).toBe('Lernen')
    expect(slot.tryAcquire('Vorwärmen')).toBeNull()
    const p2 = slot.acquire('Auftrag').then((rel) => { order.push('Auftrag'); return rel })
    const p3 = slot.acquire('Zusammenfassen').then((rel) => { order.push('Zusammenfassen'); return rel })
    expect(slot.waiting()).toBe(2)
    r1()
    r1() // harmlos
    const r2 = await p2
    expect(slot.holder()).toBe('Auftrag')
    r2()
    ;(await p3)()
    expect(order).toEqual(['Auftrag', 'Zusammenfassen'])
    expect(slot.holder()).toBeNull()
    const t = slot.tryAcquire('Vorwärmen')
    expect(t).not.toBeNull()
    t!()
  })
  it('Abbruch waehrend des Wartens (Auftrag abgebrochen) und run() gibt auch bei Fehler frei', async () => {
    const slot = createGpuSlot()
    const r1 = await slot.acquire('Lernen')
    const ctl = new AbortController()
    const p = slot.acquire('Auftrag', ctl.signal)
    ctl.abort()
    await expect(p).rejects.toThrow('abgebrochen')
    expect(slot.waiting()).toBe(0)
    r1()
    await expect(slot.run('Zusammenfassen', async () => { throw new Error('kaputt') })).rejects.toThrow('kaputt')
    expect(slot.holder()).toBeNull()
  })
})

// ---- Fremder Server: Port + PID-Datei ----
async function fakeProc(root: string, procs: Record<number, { comm: string; ppid?: number; fds?: string[] }>, tcp = ''): Promise<string> {
  const p = join(root, 'proc')
  await mkdir(join(p, 'net'), { recursive: true })
  await writeFile(join(p, 'net', 'tcp'), tcp)
  for (const [pid, v] of Object.entries(procs)) {
    await mkdir(join(p, pid, 'fd'), { recursive: true })
    await writeFile(join(p, pid, 'comm'), v.comm + '\n')
    await writeFile(join(p, pid, 'cmdline'), v.comm + '\0')
    await writeFile(join(p, pid, 'stat'), `${pid} (${v.comm}) S ${v.ppid ?? 1} ${pid} ${pid} 0 -1\n`)
    for (const [i, target] of (v.fds ?? []).entries()) await symlink(target, join(p, pid, 'fd', String(i + 3)))
  }
  return p
}
const TCP_HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'
const tcpLine = (port: number, st: string, inode: string): string =>
  `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0\n`

describe('Port-Besitzer erkennen', () => {
  it('/proc/net/tcp: nur LISTEN (0A) auf dem Port; Socket-Inode -> PID; netstat (Windows)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-port-'))
    try {
      const tcp = TCP_HEAD + tcpLine(8080, '0A', '4711') + tcpLine(8080, '01', '4712') + tcpLine(9090, '0A', '4713')
      expect(listenInodes(tcp, 8080)).toEqual(['4711'])
      const p = await fakeProc(root, { 500: { comm: 'llama-swap', fds: ['socket:[4711]', '/dev/null'] }, 501: { comm: 'bash', fds: ['socket:[4713]'] } }, tcp)
      expect(pidOfInodes(p, ['4711'])).toBe(500)
      expect(linuxPortOwner(8080, p)).toBe(500)
      expect(linuxPortOwner(7000, p)).toBeNull()
      expect(parseNetstat('  TCP    127.0.0.1:8080   0.0.0.0:0   LISTENING   1234\r\n  TCP    127.0.0.1:80   0.0.0.0:0   LISTENING   5\r\n', 8080)).toBe(1234)
      expect(parseNetstat('  TCP    127.0.0.1:8080   1.2.3.4:5   ESTABLISHED   1234\r\n', 8080)).toBeNull()
      // Pruefung 13b: IPv6-/Dual-Stack-Socket (netstat -ano ohne "-p TCP"), UDP-Zeilen zaehlen nicht
      expect(parseNetstat('  UDP    0.0.0.0:8080   *:*   77\r\n  TCP    [::]:8080   [::]:0   LISTENING   4242\r\n', 8080)).toBe(4242)
      expect(portOf('http://127.0.0.1:8080/v1')).toBe(8080)
      expect(portOf('kaputt')).toBe(8080)
      const parents = procParents(await fakeProc(join(root, 'b'), { 10: { comm: 'llama-swap' }, 11: { comm: 'llama-server', ppid: 10 }, 12: { comm: 'x', ppid: 11 }, 13: { comm: 'y' } }))
      expect(descendantsOf(10, parents).sort()).toEqual([11, 12])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('ServerManager: fremd nur per Port, PID-Datei, Stoppen nur des Port-Besitzers (Linux)', () => {
  let dir = ''
  let platform: PropertyDescriptor | undefined
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'forge-srv13-'))
    platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'linux' })
    spawnMock.mockReset()
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    if (platform) Object.defineProperty(process, 'platform', platform)
    await rm(dir, { recursive: true, force: true })
  })
  const settings = (): Pick<Settings, 'model' | 'server'> => ({ model: { ...DEFAULT_SETTINGS.model, baseUrl: 'http://127.0.0.1:8080' }, server: { exePath: join(dir, 'llama-swap'), configPath: join(dir, 'c.yaml'), autoStart: true, stopOnExit: true } })
  const up = (ok: boolean): void => { vi.stubGlobal('fetch', vi.fn(async () => { if (!ok) throw new TypeError('fetch failed'); return new Response('{"status":"ok"}', { status: 200 }) })) }

  it('PID-Datei: von Forge gestarteter llama-swap (Forge neu gestartet) ist eigen - running, stoppbar, Datei danach weg', async () => {
    const p = await fakeProc(dir, { 900: { comm: 'llama-swap' }, 901: { comm: 'llama-server', ppid: 900 } })
    const pidFile = join(dir, 'llama-swap.pid')
    writeFileSync(pidFile, JSON.stringify({ pid: 900, port: 8080, startedAt: 123, exe: 'llama-swap' }))
    up(true)
    const killed: [number, unknown][] = []
    const alive = new Set([900, 901, -900])
    const spy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0 || sig === undefined) { if (!alive.has(pid)) throw new Error('ESRCH'); return true }
      killed.push([pid, sig])
      if (sig === 'SIGTERM' || sig === 'SIGKILL') { alive.delete(pid); alive.delete(-pid) }
      return true
    }) as typeof process.kill)
    try {
      const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, pidFile: () => pidFile, portOwner: async () => 900, sleep: async () => undefined })
      const st = await m.status()
      expect(st.state).toBe('running')
      expect(st.managedByForge).toBe(true)
      expect(st.pid).toBe(900)
      expect(st.startedAt).toBe(123)
      expect(st.otherModelProcesses).toBeUndefined() // llama-server ist sein Kind
      expect(m.managedPid).toBe(900)
      await m.stop()
      expect(killed.some(([pid, sig]) => pid === -900 && sig === 'SIGTERM')).toBe(true)
      expect(existsSync(pidFile)).toBe(false)
      expect(spawnMock).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('Pruefung 13b: PID-Datei eines anderen Systems (Dual-Boot, gemeinsamer Datenordner) macht einen fremden Prozess mit gleicher PID nie zu "eigen"', async () => {
    const p = await fakeProc(dir, { 900: { comm: 'llama-swap' } })
    const pidFile = join(dir, 'llama-swap.pid')
    writeFileSync(pidFile, JSON.stringify({ pid: 900, port: 8080, startedAt: 123, exe: 'C:\\llama-swap.exe', platform: 'win32' }))
    up(true)
    const spy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0 || sig === undefined) { if (pid !== 900) throw new Error('ESRCH'); return true }
      return true
    }) as typeof process.kill)
    try {
      const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, pidFile: () => pidFile, portOwner: async () => 900, sleep: async () => undefined })
      const st = await m.status()
      expect(st.state).toBe('foreign')
      expect(st.managedByForge).toBe(false)
      expect(m.managedPid).toBeNull()
      expect(existsSync(pidFile)).toBe(true) // gehoert dem anderen System - nicht loeschen
    } finally {
      spy.mockRestore()
    }
  })

  it('veraltete PID-Datei (Prozess weg) wird entfernt; Port frei -> stopped', async () => {
    const p = await fakeProc(dir, {})
    const pidFile = join(dir, 'llama-swap.pid')
    writeFileSync(pidFile, JSON.stringify({ pid: 4321, port: 8080, startedAt: 1, exe: 'x' }))
    up(false)
    const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, pidFile: () => pidFile, portOwner: async () => null })
    expect((await m.status()).state).toBe('stopped')
    expect(existsSync(pidFile)).toBe(false)
  })

  it('Port belegt von fremder PID -> foreign; Stoppen beendet nur diesen Prozess samt Kindern, nicht den llama-server auf einem anderen Port', async () => {
    const p = await fakeProc(dir, { 700: { comm: 'llama-swap' }, 701: { comm: 'llama-server', ppid: 700 }, 800: { comm: 'llama-server' } })
    up(true)
    const alive = new Set([700, 701, 800])
    const killed: [number, unknown][] = []
    const spy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0 || sig === undefined) { if (!alive.has(pid)) throw new Error('ESRCH'); return true }
      killed.push([pid, sig])
      alive.delete(pid)
      return true
    }) as typeof process.kill)
    try {
      const m = new ServerManager({ getSettings: settings, logDir: () => join(dir, 'logs'), procDir: p, portOwner: async () => (alive.has(700) ? 700 : null), sleep: async () => undefined })
      const st = await m.status()
      expect(st.state).toBe('foreign')
      expect(st.foreignProcesses).toEqual(['llama-swap'])
      expect(st.otherModelProcesses).toEqual(['llama-server']) // PID 800 (anderer Port)
      expect(st.canStop).toBe(true)
      await m.stop()
      const pids = killed.map(([pid]) => pid)
      expect(pids).toContain(700)
      expect(pids).toContain(701)
      expect(pids).not.toContain(800)
      expect(pids.every((x) => x > 0)).toBe(true) // fremder Prozess: keine Prozessgruppe
    } finally {
      spy.mockRestore()
    }
  })

  it('erreichbar ueber /health, sonst Rueckfall /v1/models; Netzwerkfehler = nicht erreichbar', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return new Response('{}', { status: String(u).endsWith('/health') ? 404 : 200 }) }))
    expect(await reachable(settings().model)).toBe(true)
    expect(urls.map((u) => u.replace(/^http:\/\/[^/]+/, ''))).toEqual(['/health', '/v1/models'])
    urls.length = 0
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); throw new TypeError('fetch failed') }))
    expect(await reachable(settings().model)).toBe(false)
    expect(urls).toHaveLength(1)
    // Modell bereit: /upstream/<modell>/health (mit Geduld, mehrere Versuche)
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); n++; return new Response('', { status: n < 2 ? 503 : 200 }) }))
    expect(await modelHealthy(settings().model, { attempts: 3, timeoutMs: 1000, sleep: async () => undefined })).toBe(true)
    expect(urls.at(-1)).toContain(`/upstream/${encodeURIComponent(settings().model.model)}/health`)
    // Pruefung 13b: Abbruch (Auftrag gestoppt) beendet das geduldige Warten sofort - kein weiterer Versuch
    n = 0
    vi.stubGlobal('fetch', vi.fn((_u: string, init: { signal: AbortSignal }) => { n++; return new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('abgebrochen')))) }))
    const ctl = new AbortController()
    setTimeout(() => ctl.abort(), 20)
    const t0 = Date.now()
    expect(await modelHealthy(settings().model, { attempts: 3, timeoutMs: 60_000, sleep: async () => undefined, signal: ctl.signal })).toBe(false)
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(n).toBe(1)
  })
})

describe('Modell laedt? (/running)', () => {
  let srv: Server | null = null
  afterEach(async () => { await new Promise<void>((r) => (srv ? srv.close(() => r()) : r())); srv = null })
  const serve = (running: unknown, status = 200): Promise<string> => new Promise((resolve) => {
    srv = createServer((req, res) => {
      if (req.url !== '/running') { res.writeHead(404); res.end(); return }
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(running))
    })
    srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(srv!.address() as { port: number }).port}`))
  })
  it('geladen / laedt / anderes Modell geladen / kein llama-swap', async () => {
    const m = (url: string) => ({ ...DEFAULT_SETTINGS.model, baseUrl: url })
    let url = await serve({ running: [{ model: DEFAULT_SETTINGS.model.model, state: 'ready' }] })
    expect(await modelLoadState(m(url))).toBe('loaded')
    await new Promise<void>((r) => srv!.close(() => r()))
    url = await serve({ running: [{ model: DEFAULT_SETTINGS.model.model, state: 'starting' }] })
    expect(await modelLoadState(m(url))).toBe('loading')
    await new Promise<void>((r) => srv!.close(() => r()))
    url = await serve({ running: [{ model: 'anderes-modell', state: 'ready' }] })
    expect(await modelLoadState(m(url))).toBe('loading') // llama-swap tauscht erst
    await new Promise<void>((r) => srv!.close(() => r()))
    url = await serve({}, 404)
    expect(await modelLoadState(m(url))).toBe('unknown')
  })
})

describe('iGPU-Wahl (Fake-sysfs)', () => {
  function sys(cards: Record<string, { vram?: number; driver?: string; boot?: boolean }>): string {
    const d = mkdtempSync(join(tmpdir(), 'forge-drm13-'))
    for (const [n, c] of Object.entries(cards)) {
      mkdirSync(join(d, n, 'device'), { recursive: true })
      if (c.vram) writeFileSync(join(d, n, 'device', 'mem_info_vram_total'), String(c.vram))
      if (c.driver) writeFileSync(join(d, n, 'device', 'uevent'), `DRIVER=${c.driver}\nPCI_ID=1234:5678\n`)
      writeFileSync(join(d, n, 'device', 'boot_vga'), c.boot ? '1\n' : '0\n')
    }
    return d
  }
  const GB = 1024 ** 3
  it('DRI_PRIME gesetzt -> keine eigene Wahl', () => {
    const d = sys({ renderD128: { driver: 'nvidia' }, renderD129: { driver: 'i915', boot: true } })
    expect(pickIgpuRenderNode(d, '/dev/dri', { DRI_PRIME: '1' })).toBeNull()
    expect(pickIgpuRenderNode(d, '/dev/dri', {})?.node).toBe('/dev/dri/renderD129')
  })
  it('Intel i915 neben NVIDIA (ohne VRAM-Angabe): Treiber-Merkmal', () => {
    const c = pickIgpuRenderNode(sys({ renderD128: { driver: 'nvidia', boot: true }, renderD129: { driver: 'i915' } }), '/dev/dri', {})
    expect(c?.node).toBe('/dev/dri/renderD129')
    expect(c?.reason).toContain('i915')
    expect(describeChoice(c!)).toContain('i915')
  })
  it('AMD-APU (kleiner VRAM) neben NVIDIA; zwei AMD-Karten: kleinster VRAM', () => {
    expect(pickIgpuRenderNode(sys({ renderD128: { driver: 'nvidia' }, renderD129: { driver: 'amdgpu', vram: 512 * 1024 ** 2 } }), '/dev/dri', {})?.node).toBe('/dev/dri/renderD129')
    expect(pickIgpuRenderNode(sys({ renderD128: { driver: 'amdgpu', vram: 16 * GB }, renderD129: { driver: 'amdgpu', vram: 2 * GB } }), '/dev/dri', {})?.node).toBe('/dev/dri/renderD129')
  })
  it('mehrere Kandidaten: boot_vga entscheidet; nichts Erkennbares -> null; eine Karte -> null', () => {
    expect(pickIgpuRenderNode(sys({ renderD128: { driver: 'i915' }, renderD129: { driver: 'xe', boot: true }, renderD130: { driver: 'nvidia' } }), '/dev/dri', {})?.node).toBe('/dev/dri/renderD129')
    expect(pickIgpuRenderNode(sys({ renderD128: { driver: 'nvidia' }, renderD129: { driver: 'nouveau' } }), '/dev/dri', {})).toBeNull()
    expect(pickIgpuRenderNode(sys({ renderD128: { driver: 'i915' } }), '/dev/dri', {})).toBeNull()
  })
})

describe('Effekte pausieren auch bei Nebenaufrufen', () => {
  it('isModelBusy wertet llm:busy aus', () => {
    expect(isModelBusy({ activeRunId: null, liveText: false })).toBe(false)
    expect(isModelBusy({ activeRunId: null, liveText: false, llmBusy: true })).toBe(true)
    expect(isModelBusy({ activeRunId: null, liveText: false, llmBusy: false })).toBe(false)
  })
})

describe('Kleinigkeiten', () => {
  it('Kuerzungshinweis nennt start_line/end_line und grep', () => {
    const long = Array.from({ length: 300 }, (_, i) => `Zeile ${i}`).join('\n')
    const out = trimOutput(long, 50)
    expect(out).toContain('Zeilen ausgelassen')
    expect(out).toContain(TRIM_HINT)
    expect(TRIM_HINT).toMatch(/start_line\/end_line/)
    expect(TRIM_HINT).toContain('grep')
    expect(trimOutput('kurz', 50)).toBe('kurz')
    const wide = Array.from({ length: 100 }, () => 'y'.repeat(290)).join('\n')
    expect(trimOutput(wide, 500)).toContain(`(gekürzt – ${TRIM_HINT})`)
  })
  it('read_file prueft die Groesse vor dem Lesen (zu gross, Ordner)', async () => {
    const d = await mkdtemp(join(tmpdir(), 'forge-rf13-'))
    try {
      await writeFile(join(d, 'gross.log'), '')
      await truncate(join(d, 'gross.log'), READ_FILE_MAX_BYTES + 1) // duenn belegt, kostet keinen Platz
      await mkdir(join(d, 'ordner'))
      const ctx = { cwd: d, commandTimeoutSec: 5, maxOutputLines: 100, verifyCommand: null, signal: new AbortController().signal } as ToolContext
      const big = await readFileTool.run({ path: 'gross.log' }, ctx)
      expect(big.ok).toBe(false)
      expect(big.output).toContain('zu groß')
      expect(big.output).toContain('grep')
      const dirR = await readFileTool.run({ path: 'ordner' }, ctx)
      expect(dirR.ok).toBe(false)
      expect(dirR.output).toContain('list_files')
      await writeFile(join(d, 'klein.txt'), 'a\nb\n')
      expect((await readFileTool.run({ path: 'klein.txt' }, ctx)).ok).toBe(true)
      // Pruefung 13b: Ausschnitt-Beispiel passend zur Shell (Windows cmd.exe kennt kein sed/head/tail)
      const win = tooBigNote('logs\\gross.log', READ_FILE_MAX_BYTES + 1, 'win32')
      expect(win).toContain('powershell')
      expect(win).not.toMatch(/sed|head\/tail/)
      expect(tooBigNote('logs/gross.log', READ_FILE_MAX_BYTES + 1, 'linux')).toContain("sed -n '100,200p'")
    } finally {
      await rm(d, { recursive: true, force: true })
    }
  })
})
