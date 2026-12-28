// Welle 29: DRI_PRIME -> --render-node-override (Electron beachtet DRI_PRIME nicht), Doktor zeigt den wirklich genutzten Knoten.
import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pciOfNode, renderNodeForDriPrime, renderNodeFromCmdline, userRenderNodeOverride } from '../src/main/gpu'
import { gpuItem } from '../src/main/doctor'

const GB = 1024 ** 3

/** Fake-sysfs + Fake-/dev/dri: renderD128 = dGPU (boot_vga, 24 GB, 0000:01:00.0), renderD129 = iGPU (0000:05:00.0). */
function fake(opts: { byPath?: boolean } = {}): { sys: string; dev: string } {
  const root = mkdtempSync(join(tmpdir(), 'forge-dri-'))
  const sys = join(root, 'sys'), dev = join(root, 'dev'), pci = join(root, 'pci')
  mkdirSync(sys), mkdirSync(join(dev, 'by-path'), { recursive: true })
  const cards = [
    { n: 'renderD128', addr: '0000:01:00.0', vram: 24 * GB, boot: '1', vendor: '0x1002', device: '0x1111' },
    { n: 'renderD129', addr: '0000:05:00.0', vram: 512 * 1024 ** 2, boot: '0', vendor: '0x1002', device: '0x2222' }
  ]
  for (const c of cards) {
    const d = join(pci, c.addr)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'mem_info_vram_total'), String(c.vram))
    writeFileSync(join(d, 'boot_vga'), c.boot)
    writeFileSync(join(d, 'vendor'), c.vendor)
    writeFileSync(join(d, 'device'), c.device)
    writeFileSync(join(d, 'uevent'), 'DRIVER=amdgpu\n')
    mkdirSync(join(sys, c.n))
    symlinkSync(d, join(sys, c.n, 'device'))
    writeFileSync(join(dev, c.n), '')
    if (opts.byPath !== false) symlinkSync(`../${c.n}`, join(dev, 'by-path', `pci-${c.addr}-render`))
  }
  return { sys, dev }
}

describe('renderNodeForDriPrime', () => {
  it('pci-0000_05_00_0 -> renderD129 über /dev/dri/by-path', () => {
    const { sys, dev } = fake()
    const r = renderNodeForDriPrime('pci-0000_05_00_0', sys, dev)
    expect(r?.node).toBe(join(dev, 'renderD129'))
    expect(r?.how).toContain('by-path')
  })
  it('ohne by-path: über den sysfs-Link, auch mit "!" am Ende', () => {
    const { sys, dev } = fake({ byPath: false })
    expect(renderNodeForDriPrime('pci-0000_05_00_0!', sys, dev)?.node).toBe(join(dev, 'renderD129'))
    expect(renderNodeForDriPrime('pci-0000_01_00_0', sys, dev)?.node).toBe(join(dev, 'renderD128'))
  })
  it('Hersteller:Gerät und Zahl (nicht die Standardkarte)', () => {
    const { sys, dev } = fake()
    expect(renderNodeForDriPrime('1002:2222', sys, dev)?.node).toBe(join(dev, 'renderD129'))
    expect(renderNodeForDriPrime('1', sys, dev)?.node).toBe(join(dev, 'renderD129'))
  })
  it('unbekannt/0/leer -> null (kein Override)', () => {
    const { sys, dev } = fake()
    expect(renderNodeForDriPrime('pci-0000_99_00_0', sys, dev)).toBeNull()
    expect(renderNodeForDriPrime('0', sys, dev)).toBeNull()
    expect(renderNodeForDriPrime('', sys, dev)).toBeNull()
    expect(renderNodeForDriPrime('quatsch', sys, dev)).toBeNull()
  })
  it('PCI-Adresse eines Knotens aus sysfs', () => {
    const { sys } = fake()
    expect(pciOfNode('/dev/dri/renderD129', sys)).toBe('0000:05:00.0')
    expect(pciOfNode('/dev/dri/renderD200', sys)).toBe('')
  })
})

describe('eigenes --render-node-override und GPU-Prozess-Kommandozeile', () => {
  it('erkennt beide Schreibweisen im argv', () => {
    expect(userRenderNodeOverride(['forge', '--render-node-override=/dev/dri/renderD130'])).toBe('/dev/dri/renderD130')
    expect(userRenderNodeOverride(['forge', '--render-node-override', '/dev/dri/renderD131'])).toBe('/dev/dri/renderD131')
    expect(userRenderNodeOverride(['forge', '--no-sandbox'])).toBeNull()
  })
  it('liest /proc/<pid>/cmdline (NUL-getrennt)', () => {
    expect(renderNodeFromCmdline('/opt/Forge/forge\0--type=gpu-process\0--render-node-override=/dev/dri/renderD128\0')).toBe('/dev/dri/renderD128')
    expect(renderNodeFromCmdline('/opt/Forge/forge\0--type=gpu-process\0')).toBeNull()
  })
})

describe('Doktor: Grafik der Oberfläche zeigt den wirklich genutzten Knoten', () => {
  const base = { kind: 'linux' as const, enabled: true, nodes: 2 }
  it('GPU-Prozess auf der großen Karte -> Warnung mit Knoten und VRAM', () => {
    const it = gpuItem({ ...base, driPrime: 'pci-0000_05_00_0', actual: { node: '/dev/dri/renderD128', driver: 'amdgpu', vramBytes: 24 * GB, pci: '0000:01:00.0' } })
    expect(it.level).toBe('warn')
    expect(it.detail).toContain('/dev/dri/renderD128')
    expect(it.detail).toContain('24 GB VRAM')
    expect(it.detail).toContain('DRI_PRIME=pci-0000_05_00_0')
  })
  it('GPU-Prozess auf der iGPU -> ok', () => {
    const it = gpuItem({ ...base, driPrime: 'pci-0000_05_00_0', actual: { node: '/dev/dri/renderD129', driver: 'amdgpu', vramBytes: 512 * 1024 ** 2, pci: '0000:05:00.0' } })
    expect(it.level).toBe('ok')
    expect(it.detail).toContain('renderD129')
    expect(it.detail).toContain('PCI 0000:05:00.0')
  })
  it('GPU-Prozess ohne Override bei zwei Karten -> Warnung', () => {
    expect(gpuItem({ ...base, actual: { node: null } }).level).toBe('warn')
  })
  it('DRI_PRIME nicht zuordenbar -> Warnung mit Hinweis auf by-path', () => {
    const it = gpuItem({ ...base, driPrime: 'quatsch', driPrimeUnresolved: true })
    expect(it.level).toBe('warn')
    expect(it.fix).toContain('by-path')
  })
})
