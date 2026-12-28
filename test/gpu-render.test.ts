// Linux-Ruckeln: iGPU-Wahl (Fake-sysfs), Einstellung, Bildraten-Bremse/Pause, WebGL-Freigabe, SearXNG per HTTP.
import { describe, expect, it, vi, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
import { spawn } from 'node:child_process'
import { pickIgpuRenderNode, readRenderOnIgpu } from '../src/main/gpu'
import { ensureSearxng, httpAlive } from '../src/main/searxng'
import { isModelBusy } from '../src/renderer/src/lib/framegate'
import { DEFAULT_SETTINGS, SettingsSchema } from '../src/core/types'

function fakeSys(cards: Record<string, string | null>): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-drm-'))
  for (const [n, v] of Object.entries(cards)) {
    mkdirSync(join(d, n, 'device'), { recursive: true })
    if (v !== null) writeFileSync(join(d, n, 'device', 'mem_info_vram_total'), v + '\n')
  }
  mkdirSync(join(d, 'card0')) // kein render-Knoten -> ignorieren
  return d
}

describe('pickIgpuRenderNode', () => {
  it('2 Karten: nimmt die mit dem kleinsten VRAM (iGPU)', () => {
    const d = fakeSys({ renderD128: String(16 * 1024 ** 3), renderD129: String(512 * 1024 ** 2) })
    const c = pickIgpuRenderNode(d)
    expect(c?.node).toBe('/dev/dri/renderD129')
    expect(c?.all).toHaveLength(2)
  })
  it('1 Karte: nichts aendern', () => {
    expect(pickIgpuRenderNode(fakeSys({ renderD128: String(16 * 1024 ** 3) }))).toBeNull()
  })
  it('unlesbar/kaputt: nichts aendern', () => {
    expect(pickIgpuRenderNode(fakeSys({ renderD128: null, renderD129: 'abc' }))).toBeNull()
    expect(pickIgpuRenderNode('/gibt/es/nicht')).toBeNull()
  })
})

describe('Einstellung ui.renderOnIgpu', () => {
  it('Standard an, abschaltbar', () => {
    expect(DEFAULT_SETTINGS.ui.renderOnIgpu).toBe(true)
    expect(SettingsSchema.parse({ ui: { renderOnIgpu: false } }).ui.renderOnIgpu).toBe(false)
  })
  it('liest synchron settings.json, folgt dem datadir.json-Zeiger', () => {
    const base = mkdtempSync(join(tmpdir(), 'forge-base-'))
    expect(readRenderOnIgpu(base)).toBe(true) // keine Datei -> an
    writeFileSync(join(base, 'settings.json'), JSON.stringify({ ui: { renderOnIgpu: false } }))
    expect(readRenderOnIgpu(base)).toBe(false)
    const shared = mkdtempSync(join(tmpdir(), 'forge-shared-'))
    writeFileSync(join(shared, 'settings.json'), JSON.stringify({ ui: { renderOnIgpu: true } }))
    writeFileSync(join(base, 'datadir.json'), JSON.stringify({ dir: shared }))
    expect(readRenderOnIgpu(base)).toBe(true)
    writeFileSync(join(shared, 'settings.json'), '{kaputt')
    expect(readRenderOnIgpu(base)).toBe(true)
  })
})

describe('Nebenbei-Arbeit ruht, solange das Modell rechnet', () => {
  it('ein laufender Auftrag, strömender Text und Nebenaufrufe zählen als beschäftigt', () => {
    expect(isModelBusy({ activeRunId: 'run-1', liveText: false })).toBe(true)
    expect(isModelBusy({ activeRunId: null, liveText: true })).toBe(true)
    expect(isModelBusy({ activeRunId: null, llmBusy: true })).toBe(true)
    expect(isModelBusy({ activeRunId: null, liveText: false })).toBe(false)
  })
})

describe('SearXNG schon per HTTP erreichbar (systemd-Dienst)', () => {
  it('-> kein spawn', async () => {
    const srv = createServer((_q, r) => r.end('ok'))
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    expect(await httpAlive(url)).toBe(true)
    const r = await ensureSearxng(url, { searxngAutoStart: true })
    srv.close()
    expect(r.reason).toBe('laeuft')
    expect(vi.mocked(spawn)).not.toHaveBeenCalled()
    expect(await httpAlive('http://127.0.0.1:1', 300)).toBe(false)
  })
})
