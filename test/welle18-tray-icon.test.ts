// Welle 18 (Paket D): Symbole ohne Bilddateien - Tray-Symbol mit Status-Punkt (Serverfarbe), Taskleisten-Overlay
// "Freigabe wartet", Menue-Punkte, PNG-Encoder (mit eigenem Decoder geprueft: CRC, Groesse, Pixel). Ohne Electron.
import { describe, it, expect } from 'vitest'
import { inflateSync } from 'node:zlib'
import {
  attentionIconRgba, crc32, dotIconRgba, DOT_COLORS, encodePng, forgeIconRgba, ICON_MARKER, trayIconPngs, trayIconSizes, type TrayDot
} from '../src/main/tray-icon'

function decodePng(buf: Buffer): { width: number; height: number; rgba: Uint8Array; texts: string[] } {
  expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let off = 8
  let width = 0
  let height = 0
  const idat: Buffer[] = []
  const texts: string[] = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('latin1', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    expect(buf.readUInt32BE(off + 8 + len)).toBe(crc32(buf.subarray(off + 4, off + 8 + len)))
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      expect([data[8], data[9]]).toEqual([8, 6]) // 8 Bit, RGBA
    }
    if (type === 'IDAT') idat.push(data)
    if (type === 'tEXt') texts.push(data.toString('latin1'))
    off += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    expect(raw[y * (stride + 1)]).toBe(0)
    rgba.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride)
  }
  return { width, height, rgba, texts }
}

const px = (rgba: Uint8Array, size: number, x: number, y: number): number[] => [...rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]

describe('PNG-Encoder', () => {
  it('CRC32 stimmt mit dem Pruefwert ueberein', () => {
    expect(crc32(Buffer.from('123456789', 'latin1'))).toBe(0xcbf43926)
  })
  it('Rundreise: Pixel, Groesse und Kommentar bleiben erhalten', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40, 1, 2, 3, 4, 250, 251, 252, 253])
    const d = decodePng(encodePng(rgba, 3, 2, ICON_MARKER))
    expect([d.width, d.height]).toEqual([3, 2])
    expect([...d.rgba]).toEqual([...rgba])
    expect(d.texts).toEqual([`Comment\0${ICON_MARKER}`])
  })
  it('falsche Puffergroesse wird abgelehnt', () => {
    expect(() => encodePng(new Uint8Array(5), 2, 2)).toThrow()
  })
})

describe('Tray-Symbol', () => {
  const S = 32
  const dotPx = Math.floor(0.78 * S)
  const GRUND = [0x17, 0x17, 0x16, 255]
  it('Status-Punkt in der Farbe des Servers, Ecken durchsichtig, helles „F“, glühender Balken, Kachel dunkel', () => {
    for (const dot of Object.keys(DOT_COLORS) as Exclude<TrayDot, 'none'>[]) {
      const img = forgeIconRgba(S, dot)
      expect(px(img, S, dotPx, dotPx)).toEqual([...DOT_COLORS[dot], 255])
      expect(px(img, S, 0, 0)[3]).toBe(0)
      expect(px(img, S, 9, 16)).toEqual([0xeb, 0xea, 0xe6, 255]) // Stamm des F
      expect(px(img, S, 17, 16)).toEqual([0xf0, 0x7d, 0x50, 255]) // Balken
      expect(px(img, S, 16, 2)).toEqual(GRUND)
    }
  })
  it('freigestellter Rand um den Punkt (auf heller und dunkler Leiste sichtbar)', () => {
    const img = forgeIconRgba(S, 'running')
    expect(px(img, S, 19, 19)[3]).toBe(0)
  })
  it('ohne Status (none) kein Punkt - dort ist die Kachel', () => {
    expect(px(forgeIconRgba(S, 'none'), S, dotPx, dotPx)).toEqual(GRUND)
  })
  it('jede Server-Farbe ist anders', () => {
    const colors = new Set(Object.values(DOT_COLORS).map((c) => c.join(',')))
    expect(colors.size).toBe(5)
  })
  it('Darstellungen je System: Windows 16/24/32 px (100-200 %), Linux 32/64 px', () => {
    expect(trayIconSizes('win32')).toEqual([{ size: 16, scale: 1 }, { size: 24, scale: 1.5 }, { size: 32, scale: 2 }])
    expect(trayIconSizes('linux')).toEqual([{ size: 32, scale: 1 }, { size: 64, scale: 2 }])
    const reps = trayIconPngs('win32', 'error')
    expect(reps.map((r) => r.scale)).toEqual([1, 1.5, 2])
    expect(reps.map((r) => decodePng(r.png).width)).toEqual([16, 24, 32])
    const lin = trayIconPngs('linux', 'starting')
    expect(lin.map((r) => decodePng(r.png).height)).toEqual([32, 64])
  })
})

describe('Overlay und Menue-Punkte', () => {
  it('Overlay "Freigabe wartet": dunkles Ausrufezeichen auf Bernstein, Ecken durchsichtig', () => {
    const S = 32
    const img = attentionIconRgba(S)
    expect(px(img, S, 16, 10)).toEqual([0x1e, 0x1f, 0x22, 255]) // Strich
    expect(px(img, S, 16, 24)).toEqual([0x1e, 0x1f, 0x22, 255]) // Punkt
    expect(px(img, S, 7, 16)).toEqual([0xe8, 0xa3, 0x3d, 255])
    expect(px(img, S, 0, 0)[3]).toBe(0)
  })
  it('Menue-Punkt in Serverfarbe', () => {
    const img = dotIconRgba(16, 'error')
    expect(px(img, 16, 8, 8)).toEqual([...DOT_COLORS.error, 255])
    expect(px(img, 16, 0, 0)[3]).toBe(0)
  })
})
