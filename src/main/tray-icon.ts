// Welle 18 (Paket D): Symbole fuer den Infobereich (Tray), das Taskleisten-Overlay (Freigabe wartet) und den Dateimanager-
// Eintrag "Mit Forge oeffnen" - ohne Bilddateien gezeichnet. Dieselbe Kachel mit demselben Zeichen wie das Programmsymbol (core/logo.json),
// dazu ein farbiger Status-Punkt (Modell-Server). Ergebnis: PNG-Bytes fuer nativeImage.createFromBuffer. Ohne Electron-Import (testbar).
import logo from '../core/logo.json'
import { deflateSync } from 'node:zlib'

/** Status-Punkt im Tray-Symbol; none = kein Punkt (Status noch unbekannt). */
export type TrayDot = 'running' | 'starting' | 'stopped' | 'foreign' | 'error' | 'none'
type RGB = readonly [number, number, number]

const rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const BG = rgb(logo.farben.grund), F = rgb(logo.farben.f), GLUT = rgb(logo.farben.glut)
/** Bernstein des Overlays "Freigabe wartet" (unveraendert). */
const FG: RGB = [0xe8, 0xa3, 0x3d]
const DARK: RGB = [0x1e, 0x1f, 0x22]
/** Farben wie .srv-pill (app.css): gruen laeuft, gelb startet, grau aus, orange fremd, rot Fehler. Grau etwas heller (dunkler Grund). */
export const DOT_COLORS: Record<Exclude<TrayDot, 'none'>, RGB> = {
  running: [0x5f, 0xb9, 0x7a],
  starting: [0xd9, 0xb3, 0x5a],
  stopped: [0x8b, 0x8d, 0x94],
  foreign: [0xe0, 0x92, 0x4a],
  error: [0xe0, 0x6c, 0x6c]
}
/** Kennung im PNG (tEXt "Comment"): so erkennt Forge beim Ausschalten seine eigene Symbol-Datei. */
export const ICON_MARKER = 'forge-open-with (von Forge angelegt)'

/** Umriss des „F“ als Vieleck im Feld der Vorlage (Boegen in kurze Stuecke geteilt). Kann M, V, H, L, C, S und Z in Grossbuchstaben. */
export function umriss(d: string, stuecke = 8): [number, number][] {
  const raus: [number, number][] = []
  let x = 0, y = 0, kx = 0, ky = 0
  for (const [, art, rest] of d.matchAll(/([MVHLCSZ])([^MVHLCSZ]*)/g)) {
    const z = (rest!.match(/-?[\d.]+/g) ?? []).map(Number)
    if (art === 'Z') continue
    if (art === 'C' || art === 'S') {
      const [ax, ay, bx, by, ex, ey] = (art === 'C' ? z : [2 * x - kx, 2 * y - ky, ...z]) as [number, number, number, number, number, number]
      for (let i = 1; i < stuecke; i++) {
        const t = i / stuecke, u = 1 - t
        raus.push([u * u * u * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * ex, u * u * u * y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * ey])
      }
      x = ex; y = ey; kx = bx; ky = by
    } else {
      if (art === 'V') y = z[0]!
      else { x = z[0]!; if (art !== 'H') y = z[1]! }
      kx = x; ky = y
    }
    raus.push([x, y])
  }
  return raus
}
const F_POLY = umriss(logo.f)
/** Klein wird das Zeichen etwas groesser gezeichnet als in der Kachel, sonst ist es in der Leiste kaum zu sehen. */
const GROSS = 1.16
const RAND = 6 / 256, RUND = 56 / 256
const inPoly = (u: number, v: number, poly: readonly (readonly [number, number])[]): boolean => {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!; const [xj, yj] = poly[j]!
    if ((yi > v) !== (yj > v) && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** Abstand zu einem Rechteck mit runden Ecken (<= 0 = innen). */
const abstand = (px: number, py: number, x: number, y: number, w: number, h: number, r: number): number => {
  const dx = Math.max(x + r - px, px - (x + w - r), 0), dy = Math.max(y + r - py, py - (y + h - r), 0)
  return Math.hypot(dx, dy) - r
}
/** Farbe des Zeichens an (u, v) oder null (Flaeche der Kachel). */
function logoAt(u: number, v: number): RGB | null {
  const x = 627.5 + ((u - 0.5) * logo.feld) / GROSS, y = 626.5 + ((v - 0.5) * logo.feld) / GROSS
  if (x < 265 || x > 990 || y < 229 || y > 1024) return null // ausserhalb: schnell fertig
  const b = logo.balken
  if (abstand(x, y, b.x, b.y, b.w, b.h, b.r) <= 0) return GLUT
  return inPoly(x, y, F_POLY) ? F : null
}
const DOT = { cx: 0.78, cy: 0.78, r: 0.2, cut: 0.27 }

type Shader = (u: number, v: number) => { c: RGB; a: number } | null

/** Rastert ein Motiv mit 4x4 Unterabtastung (weiche Kanten), Ergebnis RGBA (nicht vormultipliziert). */
export function rasterize(size: number, shade: Shader): Uint8Array {
  const n = 4
  const px = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const hit = shade((x + (sx + 0.5) / n) / size, (y + (sy + 0.5) / n) / size)
          if (!hit || hit.a <= 0) continue
          r += hit.c[0] * hit.a; g += hit.c[1] * hit.a; b += hit.c[2] * hit.a; a += hit.a
        }
      }
      const i = (y * size + x) * 4
      if (a > 0) {
        px[i] = Math.round(r / a); px[i + 1] = Math.round(g / a); px[i + 2] = Math.round(b / a)
        px[i + 3] = Math.round((a / (n * n)) * 255)
      }
    }
  }
  return px
}

const dist = (u: number, v: number, cx: number, cy: number): number => Math.hypot(u - cx, v - cy)

/** Forge-Symbol mit optionalem Status-Punkt (unten rechts, freigestellt - auf heller und dunkler Leiste gut sichtbar). */
export function forgeIconRgba(size: number, dot: TrayDot = 'none'): Uint8Array {
  return rasterize(size, (u, v) => {
    if (dot !== 'none') {
      const d = dist(u, v, DOT.cx, DOT.cy)
      if (d <= DOT.r) return { c: DOT_COLORS[dot], a: 1 }
      if (d <= DOT.cut) return null // freigestellter Rand um den Punkt
    }
    if (abstand(u, v, RAND, RAND, 1 - 2 * RAND, 1 - 2 * RAND, RUND) > 0) return null
    return { c: logoAt(u, v) ?? BG, a: 1 }
  })
}

/** Taskleisten-Overlay "Freigabe wartet" (Windows, 16 px): bernsteinfarbener Kreis mit dunklem Ausrufezeichen. */
export function attentionIconRgba(size: number): Uint8Array {
  return rasterize(size, (u, v) => {
    if (dist(u, v, 0.5, 0.5) > 0.48) return null
    const bar = u >= 0.42 && u <= 0.58 && v >= 0.17 && v <= 0.6
    const point = dist(u, v, 0.5, 0.77) <= 0.09
    return { c: bar || point ? DARK : FG, a: 1 }
  })
}

/** Einfarbiger Punkt fuer Menue-Eintraege (Serverstatus im Tray-Menue). */
export function dotIconRgba(size: number, dot: Exclude<TrayDot, 'none'>): Uint8Array {
  return rasterize(size, (u, v) => (dist(u, v, 0.5, 0.5) <= 0.32 ? { c: DOT_COLORS[dot], a: 1 } : null))
}

// ---------------------------------------------------------------------------
// PNG-Encoder (RGBA, 8 Bit, ohne Filter)
// ---------------------------------------------------------------------------
const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

/** RGBA -> PNG. comment = optionaler tEXt-Eintrag "Comment" (nur Latin-1). */
export function encodePng(rgba: Uint8Array, width: number, height: number, comment?: string): Buffer {
  if (rgba.length !== width * height * 4) throw new Error('encodePng: falsche Puffergroesse')
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // Filter: keiner
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(comment ? [chunk('tEXt', Buffer.from(`Comment\0${comment}`, 'latin1'))] : []),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** Groessen der Tray-Darstellungen je System: Windows 16 px (100 %) bis 32 px (200 %), Linux-Leisten skalieren selbst. */
export function trayIconSizes(platform: string): { size: number; scale: number }[] {
  return platform === 'win32'
    ? [{ size: 16, scale: 1 }, { size: 24, scale: 1.5 }, { size: 32, scale: 2 }]
    : [{ size: 32, scale: 1 }, { size: 64, scale: 2 }]
}

/** Alle PNG-Darstellungen des Tray-Symbols (fuer nativeImage.addRepresentation). */
export function trayIconPngs(platform: string, dot: TrayDot): { scale: number; png: Buffer }[] {
  return trayIconSizes(platform).map(({ size, scale }) => ({ scale, png: encodePng(forgeIconRgba(size, dot), size, size) }))
}
