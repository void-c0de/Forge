// Welle 70: Engine Strata - kleine Bilder doppelt so gross, Chat-Cache beim Zusammenfassen behalten, uebrig gebliebene Prozesse.
// node:child_process ist gemockt (hier startet/endet NIE ein echter Prozess). Nur erfundene Testdaten, Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
import { execFile } from 'node:child_process'
import { chatCompletion, slotKey } from '../src/core/llm/openai-client'
import { fetchEngineInfo, isStrataCmd, resetEngineRegistry, setEngineInfo } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { summarize } from '../src/core/context/compressor'
import { ServerManager, isStrataProcess, parseStrataHost, parseTasklist } from '../src/main/server'
import { imageSize, shouldDoubleImage, storeImageBytes, type ImageResizer } from '../src/main/images'
import { DEFAULT_SETTINGS, type ChatMessage, type ModelConfig, type Settings } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

const execFileMock = vi.mocked(execFile) as unknown as ReturnType<typeof vi.fn>
const STRATA_CMD = '"D:/x/python/python.exe" "D:/x/strata.py" serve --config "D:/x/g.json" --host 127.0.0.1 --port 10007 --parallel 1'

let dir = ''
let srv: MockServer | null = null
let platform: PropertyDescriptor | undefined
const setPlatform = (v: string): void => { Object.defineProperty(process, 'platform', { value: v }) }
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-w70-'))
  platform = Object.getOwnPropertyDescriptor(process, 'platform')
  execFileMock.mockReset()
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (platform) Object.defineProperty(process, 'platform', platform)
  await srv?.close()
  srv = null
  await rm(dir, { recursive: true, force: true })
})

describe('Kleine Bilder', () => {
  const png = (w: number, h: number): Buffer => {
    const b = Buffer.alloc(64)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
    b.write('IHDR', 12, 'ascii')
    b.writeUInt32BE(w, 16)
    b.writeUInt32BE(h, 20)
    return b
  }
  const resizer = (): ImageResizer & { double: ReturnType<typeof vi.fn> } => ({
    resize: () => null,
    double: vi.fn((buf: Buffer) => { const s = imageSize(buf, 'png')!; return png(s.w * 2, s.h * 2) })
  })
  it('kleiner Ausschnitt wird doppelt so gross gespeichert, Groesse und Token-Schaetzung passen dazu', () => {
    const img = storeImageBytes(dir, png(430, 170), 'a.png', resizer())
    expect([img.w, img.h]).toEqual([860, 340])
    expect(img.tokens).toBe(Math.ceil(860 / 28) * Math.ceil(340 / 28))
  })
  it('grosse Bilder, Winzlinge und lange Streifen bleiben unveraendert', () => {
    for (const [w, h] of [[1200, 800], [600, 600], [16, 16], [1000, 100]] as const) {
      const r = resizer()
      const img = storeImageBytes(dir, png(w, h), 'a.png', r)
      expect([img.w, img.h]).toEqual([w, h])
      expect(r.double).not.toHaveBeenCalled()
    }
    expect(shouldDoubleImage(null)).toBe(false)
    expect(shouldDoubleImage({ w: 512, h: 512 })).toBe(true)
  })
  it('Vergroessern scheitert oder fehlt -> Original', () => {
    const kaputt: ImageResizer = { resize: () => null, double: () => { throw new Error('kaputt') } }
    expect(storeImageBytes(dir, png(100, 100), 'a.png', kaputt).w).toBe(100)
    expect(storeImageBytes(dir, png(100, 100), 'a.png', { resize: () => null }).w).toBe(100)
    expect(storeImageBytes(dir, png(100, 100), 'a.png', null).w).toBe(100)
  })
})

describe('Chat-Cache bei Strata', () => {
  const cfg = (url: string): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen4-35B-A3B-Strata', contextWindow: 65536, temperature: 0, maxTokens: 8192 })
  const user = (content: string, i = 1): ChatMessage => ({ role: 'user', content, createdAt: i })
  const tools = [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object', properties: {} } } }]
  const verlauf = (): ChatMessage[] => [
    { role: 'system', content: 'System', createdAt: 0 },
    ...Array.from({ length: 12 }, (_, i): ChatMessage => (i % 2 ? { role: 'assistant', content: `Antwort ${i}`, createdAt: i + 1 } : user(`Auftrag ${i}`, i + 1)))
  ]
  it('erkennt den Startbefehl', () => {
    expect(isStrataCmd(STRATA_CMD)).toBe(true)
    expect(isStrataCmd('/opt/strata/python3 /opt/strata/strata.py serve --port 1')).toBe(true)
    expect(isStrataCmd('D:/strata/llama-server.exe -m D:/modelle/strata.gguf --port 1')).toBe(false)
    expect(isStrataCmd('')).toBe(false)
  })
  it('liest die Engine aus GET /running', async () => {
    const antwort = (cmd: string) => vi.fn(async (url: string) => String(url).endsWith('/running')
      ? new Response(JSON.stringify({ running: [{ model: 'Qwen4-35B-A3B-Strata', state: 'ready', cmd }] }), { status: 200 })
      : new Response(JSON.stringify({ modalities: { vision: true } }), { status: 200 }))
    vi.stubGlobal('fetch', antwort(STRATA_CMD))
    expect(await fetchEngineInfo(cfg('http://127.0.0.1:8080'))).toMatchObject({ strata: true, vision: true, loaded: true })
    vi.stubGlobal('fetch', antwort('llama-server.exe -m a.gguf --port 1'))
    expect((await fetchEngineInfo(cfg('http://127.0.0.1:8080')))?.strata).toBeUndefined()
  })
  it('Strata: tool_choice auto statt none (sonst liest es den ganzen Chat neu ein), none nur bei erkanntem llama-server', async () => {
    srv = await startMockServer([{ content: 'ok' }, { content: 'ok' }, { content: 'ok' }])
    const model = cfg(srv.url)
    // Welle 73: Engine unbekannt (z. B. Strata ohne llama-swap davor) -> auto, lieber nichts neu lesen
    await chatCompletion({ model, messages: [user('x')], tools, toolChoice: 'none' })
    setEngineInfo(slotKey(model), { cmdKnown: true, at: 0 }) // llama-server, am Startbefehl erkannt
    await chatCompletion({ model, messages: [user('x')], tools, toolChoice: 'none' })
    setEngineInfo(slotKey(model), { cmdKnown: true, at: 0, strata: true })
    await chatCompletion({ model, messages: [user('x')], tools, toolChoice: 'none' })
    expect(srv.requests.map((r) => r.body.tool_choice)).toEqual(['auto', 'none', 'auto'])
    expect(srv.requests[2].body.tools).toEqual(srv.requests[0].body.tools)
  })
  it('ruft das Modell beim Zusammenfassen trotzdem ein Werkzeug auf, springt der eigene Prompt ein', async () => {
    srv = await startMockServer([{ content: '', toolCalls: [{ name: 'read_file', arguments: {} }] }, { content: 'Zweiter Versuch klappt.' }])
    const model = cfg(srv.url)
    setEngineInfo(slotKey(model), { cmdKnown: true, at: 0, strata: true })
    const v = verlauf()
    const r = await summarize(v, model, undefined, { conversation: { prefix: v, tools } })
    expect(srv.requests[0].body.tool_choice).toBe('auto')
    expect(r.some((m) => m.content.includes('Zweiter Versuch klappt.'))).toBe(true)
  })
})

describe('Uebrig gebliebene Strata-Prozesse', () => {
  const settings = (): Pick<Settings, 'model' | 'server'> => ({ model: { ...DEFAULT_SETTINGS.model, baseUrl: 'http://127.0.0.1:8080' }, server: { exePath: join(dir, 'llama-swap'), configPath: join(dir, 'c.yaml'), autoStart: true, stopOnExit: true } })
  const offline = (): void => { vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') })) }
  /** Windows-Werkzeuge nachstellen: laufende Prozesse, Starter von strata.exe; taskkill entfernt den Baum. */
  const windows = (procs: Map<number, string>, host: string, tree: number[]): number[] => {
    const killed: number[] = []
    execFileMock.mockImplementation((file: string, args: string[], _o: unknown, cb: (e: Error | null, out: string) => void) => {
      if (/tasklist/i.test(file)) cb(null, [...procs].map(([pid, n]) => `"${n}","${pid}","Console","1","1 K"`).join('\r\n'))
      else if (/powershell/i.test(file)) cb(null, host)
      else if (/taskkill/i.test(file)) {
        const pid = Number(args[1])
        killed.push(pid)
        for (const p of pid === tree[0] ? tree : [pid]) procs.delete(p)
        cb(null, '')
      } else cb(null, '')
    })
    return killed
  }
  const manager = (owner: number | null, procDir?: string): ServerManager =>
    new ServerManager({ getSettings: settings, logDir: () => dir, sleep: async () => {}, portOwner: async () => owner, ...(procDir ? { procDir } : {}) })

  it('erkennt die Namen', () => {
    expect(['strata.exe', 'strata', 'strata-nemochonk.exe'].map(isStrataProcess)).toEqual([true, true, true])
    expect(['strata-vision.exe', 'python.exe', 'llama-server.exe'].map(isStrataProcess)).toEqual([false, false, false])
    expect(parseTasklist('"strata.exe","42","Console","1","1 K"\r\n"strata-vision.exe","43","Console","1","1 K"')).toEqual([{ name: 'strata.exe', pid: 42 }])
  })
  it('Starter nur mit passender Befehlszeile (PID koennte neu vergeben sein)', () => {
    expect(parseStrataHost(`11144\t${STRATA_CMD}\r\n`)).toBe(11144)
    expect(parseStrataHost('11144\t"C:/Windows/explorer.exe"')).toBeNull()
    expect(parseStrataHost('')).toBeNull()
  })
  it('Windows: verwaistes strata.exe wird gemeldet, "Beenden" trifft den Python-Starter samt Kindern', async () => {
    setPlatform('win32')
    offline()
    const killed = windows(new Map([[42, 'strata.exe'], [41, 'python.exe']]), `41\t${STRATA_CMD}`, [41, 42])
    const m = manager(null)
    expect((await m.status()).orphanModelProcesses).toEqual([{ pid: 42, name: 'strata.exe' }])
    const r = await m.killOrphan(42)
    expect(killed).toEqual([41])
    expect(r.ok).toBe(true)
  })
  it('Windows: ohne erkennbaren Starter nur den Prozess selbst beenden', async () => {
    setPlatform('win32')
    offline()
    const killed = windows(new Map([[42, 'strata.exe']]), '', [42])
    expect((await manager(null).killOrphan(42)).ok).toBe(true)
    expect(killed).toEqual([42])
  })
  it('Windows: Strata direkt auf der Basis-URL ist nicht verwaist, unter llama-swap auch nicht', async () => {
    setPlatform('win32')
    offline()
    windows(new Map([[42, 'strata.exe'], [41, 'python.exe']]), '', [41, 42])
    const direkt = await manager(41).status()
    expect(direkt.state).toBe('foreign')
    expect(direkt.orphanModelProcesses).toBeUndefined()
    windows(new Map([[42, 'strata.exe'], [40, 'llama-swap.exe']]), '', [40, 42])
    expect((await manager(40).status()).orphanModelProcesses).toBeUndefined()
  })
  it('Linux: "Beenden" trifft den Python-Starter und seine Kinder', async () => {
    setPlatform('linux')
    offline()
    const proc = join(dir, 'proc')
    const add = (pid: number, comm: string, ppid: number, args: string[]): void => {
      mkdirSync(join(proc, String(pid)), { recursive: true })
      writeFileSync(join(proc, String(pid), 'comm'), comm + '\n')
      writeFileSync(join(proc, String(pid), 'cmdline'), args.join('\0') + '\0')
      writeFileSync(join(proc, String(pid), 'stat'), `${pid} (${comm}) S ${ppid} ${pid} ${pid} 0 -1\n`)
    }
    add(41, 'python3', 1, ['/opt/str ata/python3', '/opt/str ata/strata.py', 'serve', '--port', '10007'])
    add(42, 'strata', 41, ['/opt/str ata/strata', '--serve'])
    const alive = new Set([41, 42])
    const killed: number[] = []
    vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0 || sig === undefined) { if (!alive.has(pid)) throw new Error('ESRCH'); return true }
      if (alive.delete(pid)) killed.push(pid)
      return true
    }) as typeof process.kill)
    const m = manager(null, proc)
    expect((await m.status()).orphanModelProcesses).toEqual([{ pid: 42, name: 'strata', port: undefined }].map(({ pid, name }) => ({ pid, name })))
    await m.killOrphan(42)
    expect(killed).toEqual([41, 42])
  })
})
