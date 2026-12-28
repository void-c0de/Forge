// Linux: Electron-Oberflaeche auf der Prozessor-Grafik (iGPU) rendern, damit die grosse Grafikkarte (dGPU) ihren VRAM
// ganz dem Modell lassen kann (sonst verdraengt Chromium das Modell, Desktop ruckelt, Kernel meldet "pin failed").
// Bewusst OHNE Electron-Import: mit Fake-sysfs und Temp-Ordnern testbar. index.ts ruft das vor app.whenReady() auf.
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { readPointerInfo } from './datadir'

export interface RenderNodeInfo {
  node: string // z. B. /dev/dri/renderD129
  vramBytes: number // 0 = unbekannt (z. B. Intel, NVIDIA)
  driver: string // amdgpu, i915, xe, nvidia, nouveau ... ('' = unbekannt)
  bootVga: boolean // device/boot_vga = 1: diese Karte hat beim Start das Bild ausgegeben
}

export interface RenderNodeChoice {
  /** z. B. /dev/dri/renderD129 */
  node: string
  vramBytes: number
  /** Welle 13b: Treiber und Grund der Wahl (Log-Zeile) */
  driver?: string
  reason?: string
  /** alle erkannten Knoten (fuer die Log-Zeile) */
  all: RenderNodeInfo[]
}

/** Intel-Grafik ist (ausser Arc mit eigenem VRAM) die Prozessor-Grafik. */
const INTEL_DRIVERS = new Set(['i915', 'xe'])
/** AMD-APU: kleiner VRAM-Bereich im Hauptspeicher (BIOS-Einstellung UMA, typisch 512 MB - 4 GB). */
const APU_VRAM_MAX = 4 * 1024 ** 3

/** Treiber eines Render-Knotens: device/uevent (DRIVER=...), sonst Name des Links device/driver. */
function driverOf(sysDir: string, n: string): string {
  try {
    const m = /^DRIVER=(.+)$/m.exec(readFileSync(join(sysDir, n, 'device', 'uevent'), 'utf8'))
    if (m) return m[1].trim()
  } catch {
    /* kein uevent */
  }
  try {
    return basename(readlinkSync(join(sysDir, n, 'device', 'driver')))
  } catch {
    return ''
  }
}

/** Alle Render-Knoten mit VRAM (amdgpu), Treiber und boot_vga. sysDir = /sys/class/drm (Tests: Fake-Ordner). */
export function listRenderNodes(sysDir = '/sys/class/drm', devDir = '/dev/dri'): RenderNodeInfo[] {
  let names: string[]
  try {
    names = readdirSync(sysDir).filter((n) => /^renderD\d+$/.test(n))
  } catch {
    return []
  }
  const out: RenderNodeInfo[] = []
  for (const n of names.sort()) {
    let vramBytes = 0
    try {
      const v = Number(readFileSync(join(sysDir, n, 'device', 'mem_info_vram_total'), 'utf8').trim())
      if (Number.isFinite(v) && v > 0) vramBytes = v
    } catch {
      /* nicht lesbar (z. B. keine amdgpu-Karte) */
    }
    let bootVga = false
    try {
      bootVga = readFileSync(join(sysDir, n, 'device', 'boot_vga'), 'utf8').trim() === '1'
    } catch {
      /* fehlt */
    }
    out.push({ node: `${devDir}/${n}`, vramBytes, driver: driverOf(sysDir, n), bootVga })
  }
  return out
}

/**
 * Render-Knoten der Prozessor-Grafik (iGPU) waehlen. Welle 13b:
 * - DRI_PRIME gesetzt: der Benutzer waehlt selbst -> nichts aendern (null).
 * - Nur wenn mindestens zwei Render-Knoten da sind.
 * - Zwei oder mehr Karten mit lesbarem VRAM (amdgpu): die mit dem kleinsten VRAM.
 * - Sonst nach Treiber-Merkmalen: Intel (i915/xe) oder AMD-APU (VRAM <= 4 GB); bei mehreren gewinnt boot_vga = 1.
 * - Rueckfall fuer Intel i915: gibt es genau einen i915-Knoten, dann diesen.
 */
export function pickIgpuRenderNode(sysDir = '/sys/class/drm', devDir = '/dev/dri', env: Record<string, string | undefined> = process.env): RenderNodeChoice | null {
  if (env['DRI_PRIME'] !== undefined && env['DRI_PRIME'] !== '') return null
  const all = listRenderNodes(sysDir, devDir)
  if (all.length < 2) return null
  const pick = (n: RenderNodeInfo, reason: string): RenderNodeChoice => ({ node: n.node, vramBytes: n.vramBytes, driver: n.driver || undefined, reason, all })
  const withVram = all.filter((n) => n.vramBytes > 0)
  if (withVram.length >= 2) return pick(withVram.reduce((a, b) => (b.vramBytes < a.vramBytes ? b : a)), 'kleinster VRAM')
  const integrated = all.filter((n) => INTEL_DRIVERS.has(n.driver) || (n.driver === 'amdgpu' && n.vramBytes > 0 && n.vramBytes <= APU_VRAM_MAX))
  if (integrated.length === 1) return pick(integrated[0], `Treiber ${integrated[0].driver}`)
  if (integrated.length > 1) {
    const boot = integrated.filter((n) => n.bootVga)
    if (boot.length === 1) return pick(boot[0], 'boot_vga')
  }
  const i915 = all.filter((n) => n.driver === 'i915')
  if (i915.length === 1) return pick(i915[0], 'Rückfall i915')
  return null
}

/** PCI-Adresse eines Render-Knotens (z. B. 0000:05:00.0) aus dem sysfs-Link device; '' = unbekannt. */
export function pciOfNode(node: string, sysDir = '/sys/class/drm'): string {
  try {
    return basename(readlinkSync(join(sysDir, basename(node), 'device')))
  } catch {
    return ''
  }
}

function hexId(sysDir: string, n: string, f: 'vendor' | 'device'): string {
  try {
    return readFileSync(join(sysDir, n, 'device', f), 'utf8').trim().toLowerCase().replace(/^0x/, '').padStart(4, '0')
  } catch {
    return ''
  }
}

/**
 * DRI_PRIME in einen Render-Knoten uebersetzen. Chromium/Electron beachtet DRI_PRIME nicht (unter Wayland nimmt es die Karte
 * des Monitors), darum setzt index.ts daraus --render-node-override. Formen (wie Mesa):
 * - pci-0000_05_00_0 (optional mit "!"): exakte PCI-Adresse -> /dev/dri/by-path/pci-0000:05:00.0-render bzw. sysfs-Link
 * - 1002:73bf: Hersteller:Geraet (hex)
 * - 1 (Zahl >= 1): "nicht die Standardkarte" -> die einzige Karte ohne boot_vga = 1
 * Unbekannt/nicht eindeutig -> null (dann kein Override, Grund im Log).
 */
export function renderNodeForDriPrime(value: string, sysDir = '/sys/class/drm', devDir = '/dev/dri'): { node: string; how: string } | null {
  const v = value.trim().replace(/!$/, '')
  if (!v || v === '0') return null
  const all = listRenderNodes(sysDir, devDir)
  const pci = /^pci-([0-9a-f]{4})_([0-9a-f]{2})_([0-9a-f]{2})_([0-9a-f])$/i.exec(v)
  if (pci) {
    const addr = `${pci[1]}:${pci[2]}:${pci[3]}.${pci[4]}`.toLowerCase()
    try {
      const real = realpathSync(join(devDir, 'by-path', `pci-${addr}-render`))
      if (/\/renderD\d+$/.test(real)) return { node: join(devDir, basename(real)), how: `by-path pci-${addr}-render` }
    } catch {
      /* by-path fehlt (z. B. Container) -> sysfs */
    }
    const hit = all.find((n) => pciOfNode(n.node, sysDir).toLowerCase() === addr)
    return hit ? { node: hit.node, how: `sysfs ${addr}` } : null
  }
  const vd = /^([0-9a-f]{4}):([0-9a-f]{4})$/i.exec(v)
  if (vd) {
    const hits = all.filter((n) => hexId(sysDir, basename(n.node), 'vendor') === vd[1].toLowerCase() && hexId(sysDir, basename(n.node), 'device') === vd[2].toLowerCase())
    return hits.length === 1 ? { node: hits[0].node, how: `Gerät ${v.toLowerCase()}` } : null
  }
  if (/^\d+$/.test(v)) {
    const other = all.filter((n) => !n.bootVga)
    return all.some((n) => n.bootVga) && other.length === 1 ? { node: other[0].node, how: 'nicht die Standardkarte (boot_vga)' } : null
  }
  return null
}

/** Hat der Benutzer --render-node-override selbst beim Start angegeben? (dann nichts ueberschreiben) */
export function userRenderNodeOverride(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--render-node-override=')) return a.slice('--render-node-override='.length)
    if (a === '--render-node-override' && argv[i + 1]) return argv[i + 1]
  }
  return null
}

/** Render-Knoten aus der Kommandozeile eines Prozesses (/proc/<pid>/cmdline, NUL-getrennt); null = kein Override. */
export function renderNodeFromCmdline(cmdline: string): string | null {
  return userRenderNodeOverride(cmdline.split('\0').filter(Boolean))
}

/**
 * ui.renderOnIgpu synchron aus settings.json lesen (vor app.whenReady, ohne Sperre/Umzug-Logik): gemeinsamer Datenordner
 * ueber den Zeiger datadir.json, wenn er existiert, sonst der Standardordner. Fehlt/kaputt -> Standard (an).
 */
export function readRenderOnIgpu(baseDir: string): boolean {
  const ptr = readPointerInfo(baseDir)?.dir
  let dir = baseDir
  try {
    if (ptr && statSync(ptr).isDirectory()) dir = ptr
  } catch {
    /* Standardordner */
  }
  const file = join(dir, 'settings.json')
  if (!existsSync(file)) return true
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as { ui?: { renderOnIgpu?: unknown } }
    return j?.ui?.renderOnIgpu !== false
  } catch {
    return true
  }
}

const mb = (b: number): string => `${Math.round(b / 1048576)} MB`
const nodeText = (a: { node: string; vramBytes: number; driver?: string }): string =>
  `${a.node}=${a.driver ? a.driver + (a.vramBytes ? ' ' : '') : ''}${a.vramBytes ? mb(a.vramBytes) : a.driver ? '' : '?'}`
export const describeChoice = (c: RenderNodeChoice): string =>
  `Oberflaeche rendert auf ${c.node} (${c.driver ? c.driver + ', ' : ''}${c.vramBytes ? mb(c.vramBytes) + ' VRAM' : 'VRAM unbekannt'}${c.reason ? ', ' + c.reason : ''}); erkannt: ${c.all.map(nodeText).join(', ')}`
