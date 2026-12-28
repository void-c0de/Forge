// Welle 16 (Windows-Handoff): iGPU-Wahl ueber die Registry (UserGpuPreferences) und zuletzt gemessene Kontextgroesse
// (engine-info.json, Rueckfall Server -> zuletzt gemessen -> 77824). Nur gemocktes execFile, Mock-Server auf 127.0.0.1 und
// erfundene Testdaten; keine echte Registry, kein echtes Modell.
import { describe, it, expect, afterEach } from 'vitest'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyWinGpuPreference, parseRegSz, withPowerSaving, GPU_PREF_KEY, type ExecFileLike } from '../src/main/gpu-win'
import { ENGINE_INFO_FILE, engineMemory, rememberContextWindow, rememberedContextWindow } from '../src/main/engine-info'
import { fallbackWindow, probeWindow, resetModelsCache } from '../src/main/models'
import { DEFAULT_CONTEXT_WINDOW, DEFAULT_SETTINGS, SettingsSchema, type ContextStats, type ModelConfig, type RunEvent } from '../src/core/types'
import { ForgeAgent } from '../src/core/agent'
import { startMockServer } from './mock-server'
import { windowSourceHint, windowSourceTag, windowText } from '../src/renderer/src/lib/ctxsource'

const servers: Server[] = []
const tmps: string[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true })
  resetModelsCache()
})
const tmp = (p: string): string => { const d = mkdtempSync(join(tmpdir(), p)); tmps.push(d); return d }
const cfg = (baseUrl: string, model: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl, apiKey: 'local', model, contextWindow: 0, temperature: 0, maxTokens: 256, ...over })

// Erfundener Pfad mit Leerzeichen und Umlauten
const EXE = 'C:\\Users\\Jürgen Müller\\AppData\\Local\\Programs\\Forge Test\\Forge.exe'
const ENV = { SystemRoot: 'C:\\Windows' }
const REG = 'C:\\Windows\\System32\\reg.exe'

/** Gemocktes execFile: "Registry" als Map, protokolliert jeden Aufruf. */
function fakeReg(initial: Record<string, string> = {}, fail: Partial<Record<'query' | 'add' | 'delete', boolean>> = {}): { exec: ExecFileLike; calls: { file: string; args: string[] }[]; store: Map<string, string> } {
  const store = new Map(Object.entries(initial))
  const calls: { file: string; args: string[] }[] = []
  const exec: ExecFileLike = (file, args, _opts, cb) => {
    calls.push({ file, args })
    const op = args[0] as 'query' | 'add' | 'delete'
    if (fail[op]) return cb(new Error('Zugriff verweigert (erfunden)'), '', 'FEHLER')
    const name = args[args.indexOf('/v') + 1]
    if (op === 'query') {
      if (!store.has(name)) return cb(new Error('exit 1'), '', 'FEHLER: Der angegebene Registrierungsschlüssel bzw. Wert wurde nicht gefunden.')
      return cb(null, `\r\n${GPU_PREF_KEY}\r\n    ${name}    REG_SZ    ${store.get(name)}\r\n\r\n`, '')
    }
    if (op === 'add') { store.set(name, args[args.indexOf('/d') + 1]); return cb(null, 'Der Vorgang wurde erfolgreich beendet.', '') }
    store.delete(name)
    return cb(null, 'Der Vorgang wurde erfolgreich beendet.', '')
  }
  return { exec, calls, store }
}

describe('Windows: Forge auf der sparsamen Grafik (iGPU) - Registry UserGpuPreferences', () => {
  it('Einstellung ui.winIgpu: Standard an, abschaltbar', () => {
    expect(DEFAULT_SETTINGS.ui.winIgpu).toBe(true)
    expect(SettingsSchema.parse({ ui: { winIgpu: false } }).ui.winIgpu).toBe(false)
  })

  it('fehlt der Wert: reg.exe mit vollem System32-Pfad, query dann add mit GpuPreference=1; (Pfad als EIN Argument)', async () => {
    const r = fakeReg()
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE, platform: 'win32', exec: r.exec, env: ENV })).toBe('written')
    expect(r.calls.map((c) => c.file)).toEqual([REG, REG])
    expect(r.calls[0].args).toEqual(['query', GPU_PREF_KEY, '/v', EXE])
    expect(r.calls[1].args).toEqual(['add', GPU_PREF_KEY, '/v', EXE, '/t', 'REG_SZ', '/d', 'GpuPreference=1;', '/f'])
    expect(r.store.get(EXE)).toBe('GpuPreference=1;')
  })

  it('gleicher Wert: kein Schreiben; anderer Wert: ueberschreiben, andere Eintraege bleiben', async () => {
    const same = fakeReg({ [EXE]: 'GpuPreference=1;' })
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE, platform: 'win32', exec: same.exec, env: ENV })).toBe('unchanged')
    expect(same.calls.map((c) => c.args[0])).toEqual(['query'])
    const other = fakeReg({ [EXE]: 'SwapEffectUpgradeEnable=1;GpuPreference=2;' })
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE, platform: 'win32', exec: other.exec, env: ENV })).toBe('written')
    expect(other.store.get(EXE)).toBe('SwapEffectUpgradeEnable=1;GpuPreference=1;')
  })

  it('Ausschalten entfernt den Wert (delete); fremde Wahl "Hohe Leistung" bleibt; andere Eintraege bleiben', async () => {
    const r = fakeReg({ [EXE]: 'GpuPreference=1;' })
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE, platform: 'win32', exec: r.exec, env: ENV })).toBe('removed')
    expect(r.calls[1].args).toEqual(['delete', GPU_PREF_KEY, '/v', EXE, '/f'])
    expect(r.store.has(EXE)).toBe(false)
    const none = fakeReg()
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE, platform: 'win32', exec: none.exec, env: ENV })).toBe('absent')
    expect(none.calls.map((c) => c.args[0])).toEqual(['query'])
    const high = fakeReg({ [EXE]: 'GpuPreference=2;' })
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE, platform: 'win32', exec: high.exec, env: ENV })).toBe('absent')
    expect(high.store.get(EXE)).toBe('GpuPreference=2;')
    const mixed = fakeReg({ [EXE]: 'SwapEffectUpgradeEnable=1;GpuPreference=1;' })
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE, platform: 'win32', exec: mixed.exec, env: ENV })).toBe('removed')
    expect(mixed.store.get(EXE)).toBe('SwapEffectUpgradeEnable=1;')
  })

  it('unter Linux (und ohne absoluten Pfad) passiert nichts', async () => {
    const r = fakeReg()
    expect(await applyWinGpuPreference({ enabled: true, execPath: '/opt/Forge/forge', platform: 'linux', exec: r.exec, env: ENV })).toBe('skipped')
    expect(await applyWinGpuPreference({ enabled: true, execPath: 'Forge.exe', platform: 'win32', exec: r.exec, env: ENV })).toBe('skipped')
    expect(r.calls).toEqual([])
  })

  it('Fehler von reg.exe (auch geworfene) werden nie weitergereicht', async () => {
    const r = fakeReg({}, { add: true })
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE, platform: 'win32', exec: r.exec, env: ENV })).toBe('error')
    const d = fakeReg({ [EXE]: 'GpuPreference=1;' }, { delete: true })
    expect(await applyWinGpuPreference({ enabled: false, execPath: EXE, platform: 'win32', exec: d.exec, env: ENV })).toBe('error')
    const boom: ExecFileLike = () => { throw new Error('spawn EPERM (erfunden)') }
    expect(await applyWinGpuPreference({ enabled: true, execPath: EXE, platform: 'win32', exec: boom, env: ENV })).toBe('error')
  })

  it('parseRegSz/withPowerSaving', () => {
    expect(parseRegSz(`\r\n${GPU_PREF_KEY}\r\n    ${EXE}    REG_SZ    GpuPreference=1;\r\n`)).toBe('GpuPreference=1;')
    expect(parseRegSz('    C:\\x\\Forge.exe    REG_SZ    \r\n')).toBe('')
    expect(parseRegSz('FEHLER')).toBeNull()
    expect(withPowerSaving(null)).toBe('GpuPreference=1;')
    expect(withPowerSaving('GpuPreference=0;VRROptimizeEnable=0;')).toBe('VRROptimizeEnable=0;GpuPreference=1;')
  })
})

describe('Zuletzt gemessene Kontextgroesse (engine-info.json)', () => {
  it('je Plattform und Modell, nur bei Aenderung geschrieben, kaputte Datei = unbekannt', () => {
    const dir = tmp('forge-w16-ei-')
    expect(rememberedContextWindow(dir, 'Qwen3.8-27B-lokal', 'win32')).toBe(0)
    rememberContextWindow(dir, 'Qwen3.8-27B-lokal', 81920, 'win32', () => new Date('2026-01-01T00:00:00Z'))
    rememberContextWindow(dir, 'Qwen3.8-27B-lokal', 77824, 'linux')
    expect(rememberedContextWindow(dir, 'Qwen3.8-27B-lokal', 'win32')).toBe(81920)
    expect(rememberedContextWindow(dir, 'Qwen3.8-27B-lokal', 'linux')).toBe(77824)
    expect(rememberedContextWindow(dir, 'anderes-modell', 'win32')).toBe(0)
    rememberContextWindow(dir, 'Qwen3.8-27B-lokal', 81920, 'win32', () => new Date('2030-01-01T00:00:00Z'))
    expect(JSON.parse(readFileSync(join(dir, ENGINE_INFO_FILE), 'utf8')).contextWindows['win32|Qwen3.8-27B-lokal'].at).toBe('2026-01-01T00:00:00.000Z')
    writeFileSync(join(dir, ENGINE_INFO_FILE), '{kaputt')
    expect(rememberedContextWindow(dir, 'Qwen3.8-27B-lokal', 'win32')).toBe(0)
    expect(() => rememberContextWindow(join(dir, 'fehlt', 'gar'), 'm', 1000)).not.toThrow()
  })

  it('probeWindow: Server -> (gemerkt) zuletzt gemessen -> 77824 geschaetzt; Einstellung geht vor', async () => {
    const dir = tmp('forge-w16-pw-')
    const mem = engineMemory(() => dir)
    const props = createServer((req, res) => {
      if (req.url === '/props') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ n_ctx: 81920 })); return }
      res.writeHead(404); res.end()
    })
    const dead = createServer((_req, res) => { res.writeHead(404); res.end() })
    for (const s of [props, dead]) { await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r())); servers.push(s) }
    const url = (s: Server): string => `http://127.0.0.1:${(s.address() as AddressInfo).port}`
    expect(await probeWindow(cfg(url(dead), 'm'), 4000, mem)).toEqual({ contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'estimated' })
    expect(await probeWindow(cfg(url(props), 'm'), 4000, mem)).toEqual({ contextWindow: 81920, source: 'server' })
    expect(await probeWindow(cfg(url(dead), 'm'), 4000, mem)).toEqual({ contextWindow: 81920, source: 'remembered' })
    expect(await probeWindow(cfg(url(dead), 'm', { contextWindow: 40000 }), 4000, mem)).toEqual({ contextWindow: 40000, source: 'settings' })
    expect(fallbackWindow(cfg(url(dead), 'anderes'), mem)).toEqual({ contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'estimated' })
    expect(fallbackWindow(cfg(url(dead), 'm'), { get: () => { throw new Error('x') }, set: () => undefined })).toEqual({ contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'estimated' })
  })

  async function statsOfRun(noProps: boolean, remembered?: number): Promise<{ stats: ContextStats[]; measured: number[] }> {
    const mock = await startMockServer([{ content: 'Erfundene Antwort.' }])
    try {
      let url = mock.url
      if (noProps) {
        const target = new URL(mock.url)
        const proxy = createServer((req, res) => {
          if (!req.url?.startsWith('/v1/')) { res.writeHead(404); res.end(); return }
          const up = request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 500, r.headers); r.pipe(res) })
          req.pipe(up)
        })
        await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()))
        servers.push(proxy)
        url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
      }
      const ev: RunEvent[] = []
      const measured: number[] = []
      await new ForgeAgent().startRun({
        runId: `w16-${noProps}-${remembered}`, sessionId: 's-w16', cwd: tmp('forge-w16-run-'), mode: 'auto', messages: [], userInput: 'Was ist 2+2? Nur kurz antworten.',
        maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 60, autoLearn: false, projectMemory: false, // ohne compressThresholdPct: Grenze automatisch aus n_ctx
        model: cfg(url, 'Qwen3.8-27B-lokal'), rememberedContextWindow: remembered, onContextWindowMeasured: (n) => measured.push(n)
      }, (e) => ev.push(e))
      return { stats: ev.filter((e): e is Extract<RunEvent, { type: 'context_stats' }> => e.type === 'context_stats').map((e) => e.stats), measured }
    } finally {
      await mock.close()
    }
  }

  it('Agent: Server-Wert wird gemeldet; ohne Server zuletzt gemessen (81920), sonst 77824', async () => {
    const server = await statsOfRun(false, 81920)
    expect(server.stats.at(-1)).toMatchObject({ contextWindow: 98304, contextWindowSource: 'server' })
    expect(server.measured).toEqual([98304])
    const rem = await statsOfRun(true, 81920)
    expect(rem.stats.length).toBeGreaterThan(0)
    expect(rem.stats.every((s) => s.contextWindow === 81920 && s.contextWindowSource === 'remembered')).toBe(true)
    expect(rem.stats.at(-1)?.compressAtTokens).toBe(61920) // Reserve-Grenze n_ctx − 20000
    expect(rem.measured).toEqual([])
    const est = await statsOfRun(true)
    expect(est.stats.every((s) => s.contextWindow === DEFAULT_CONTEXT_WINDOW && s.contextWindowSource === 'estimated')).toBe(true)
  }, 30_000)

  it('Anzeige: "zuletzt gemessen" mit Erklaerung', () => {
    expect(windowSourceTag('remembered')).toBe('zuletzt gemessen')
    expect(windowText(81920, 'remembered')).toBe('81.920 Token (zuletzt gemessen)')
    expect(windowSourceHint('remembered')).toMatch(/zuletzt gemeldet/)
  })
})
