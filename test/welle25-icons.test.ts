// Symbol-Generator scripts/icons.mjs: eingecheckte Dateien sind vollständig, haben die richtigen Pixelmaße und zeigen überall dasselbe Zeichen
// (src/core/logo.json). Liest nur die erzeugten Bilddateien (keine Nutzerdaten).
import { describe, it, expect, beforeAll } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { umriss } from '../src/main/tray-icon'
import logo from '../src/core/logo.json'

interface Gen {
  ANDROID_RES: string; DENSITIES: Record<string, number>; ICO_SIZES: number[]; SPLASH: Record<string, [number, number]>
  ADAPTIVE_XML: string; COLORS: { bg: string; start: string }; KREIS: { c: number[]; r: number }; SAFE: number
}
let gen: Gen
const GEN_PATH = resolve('scripts/icons.mjs')
beforeAll(async () => { gen = (await import(/* @vite-ignore */ GEN_PATH)) as Gen })

const pngSize = (p: string): [number, number] => {
  const b = readFileSync(p)
  expect(b.subarray(1, 4).toString('latin1')).toBe('PNG')
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

describe('Android-Symbole', () => {
  it('alle Dichten mit richtigen Pixelmaßen (Launcher 48 dp, Adaptive-Ebenen 108 dp, Benachrichtigung 24 dp)', () => {
    const res = gen.ANDROID_RES
    expect(Object.keys(gen.DENSITIES)).toEqual(['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'])
    for (const [d, k] of Object.entries(gen.DENSITIES)) {
      for (const f of ['ic_launcher', 'ic_launcher_round']) expect(pngSize(join(res, `mipmap-${d}`, `${f}.png`))).toEqual([48 * k, 48 * k])
      for (const f of ['ic_launcher_foreground', 'ic_launcher_background', 'ic_launcher_monochrome']) expect(pngSize(join(res, `mipmap-${d}`, `${f}.png`))).toEqual([108 * k, 108 * k])
      expect(pngSize(join(res, `drawable-${d}`, 'ic_stat_forge.png'))).toEqual([24 * k, 24 * k])
    }
    for (const [dir, wh] of Object.entries(gen.SPLASH)) expect(pngSize(join(res, dir, 'splash.png'))).toEqual(wh)
  })
  it('Adaptive Icon mit Hintergrund, Vordergrund und <monochrome> (Themed Icon ab Android 13)', () => {
    for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
      const xml = readFileSync(join(gen.ANDROID_RES, 'mipmap-anydpi-v26', f), 'utf8')
      // Windows-Checkout konvertiert LF auf CRLF – Vergleich normiert das Zeilenende.
      expect(xml.replace(/\r\n/g, '\n')).toBe(gen.ADAPTIVE_XML)
      expect(xml).toContain('<monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>')
      expect(xml).toContain('<foreground android:drawable="@mipmap/ic_launcher_foreground"/>')
      expect(xml).toContain('<background android:drawable="@mipmap/ic_launcher_background"/>')
    }
  })
  it('Capacitor-Standard (Roboter) ist weg, Hintergrundfarbe und Splash-Farbe passen', () => {
    expect(existsSync(join(gen.ANDROID_RES, 'drawable-v24/ic_launcher_foreground.xml'))).toBe(false)
    expect(existsSync(join(gen.ANDROID_RES, 'drawable/ic_launcher_background.xml'))).toBe(false)
    expect(readFileSync(join(gen.ANDROID_RES, 'values/ic_launcher_background.xml'), 'utf8')).toContain(gen.COLORS.bg.toUpperCase())
    for (const f of ['values/styles.xml', 'values-v35/styles.xml']) expect(readFileSync(join(gen.ANDROID_RES, f), 'utf8')).toContain('#0D0D0C')
  })
  it('Benachrichtigungs-Symbol: weiß auf transparent (Android verlangt nur Alpha)', async () => {
    const { inflateSync } = await import('node:zlib')
    const b = readFileSync(join(gen.ANDROID_RES, 'drawable-mdpi/ic_stat_forge.png'))
    expect(b[25]).toBe(6) // RGBA
    let off = 8
    const idat: Buffer[] = []
    while (off < b.length) { const len = b.readUInt32BE(off); if (b.toString('latin1', off + 4, off + 8) === 'IDAT') idat.push(b.subarray(off + 8, off + 8 + len)); off += 12 + len }
    expect(inflateSync(Buffer.concat(idat)).length).toBe((24 * 4 + 1) * 24)
  })
  it('Vordergrund in der Safe-Zone: Umkreis des Zeichens kleiner als 66/108', () => {
    expect(gen.SAFE).toBeLessThan(66 / 108 / 2)
    // der Umkreis im Generator umschliesst das ganze Zeichen
    const b = logo.balken
    for (const [x, y] of [...umriss(logo.f), [b.x, b.y], [b.x + b.w, b.y + b.h]] as [number, number][]) expect(Math.hypot(x - gen.KREIS.c[0]!, y - gen.KREIS.c[1]!)).toBeLessThanOrEqual(gen.KREIS.r + 1)
  })
})

describe('PC-Symbole', () => {
  it('build/icon.png 512 px, build/icon.ico mit 16..256 px', () => {
    expect(pngSize('build/icon.png')).toEqual([512, 512])
    const ico = readFileSync('build/icon.ico')
    expect(ico.readUInt16LE(0)).toBe(0)
    expect(ico.readUInt16LE(2)).toBe(1) // Typ: Symbol
    const n = ico.readUInt16LE(4)
    const sizes = Array.from({ length: n }, (_, i) => ico[6 + i * 16] || 256)
    expect(sizes).toEqual(gen.ICO_SIZES)
    expect(sizes).toContain(256)
  })
  it('Fenster (Linux) und Installer nutzen build/icon.png bzw. .ico', () => {
    expect(readFileSync('src/main/index.ts', 'utf8')).toContain("build/icon.png?asset")
    const yml = readFileSync('electron-builder.yml', 'utf8')
    expect(yml).toContain('icon: build/icon.ico')
    expect(yml).toContain('icon: build/icon.png')
  })
  it('das .ico aus assets/logo ist unverändert das Programmsymbol', () => {
    expect(readFileSync('build/icon.ico').equals(readFileSync('assets/logo/forge.ico'))).toBe(true)
  })
  it('Umriss für den Infobereich: Ecken der Vorlage, Bögen dazwischen', () => {
    const p = umriss(logo.f)
    for (const e of [[265, 1024], [500, 229], [990, 334], [524, 719], [500, 919], [405, 1024]]) expect(p).toContainEqual(e)
    expect(p.length).toBeGreaterThan(50)
    expect(Math.max(...p.map((x) => x[0]))).toBe(990)
  })
  it('Lade-Bild in index.html zeigt dasselbe Zeichen, ohne Verläufe und Schatten', () => {
    const html = readFileSync('src/renderer/index.html', 'utf8')
    expect(html).toContain('<!--forge-logo--><div')
    expect(html).toContain('aria-label="Forge"')
    expect(html).toContain(`d="${logo.f}"`)
    expect(html).not.toMatch(/Gradient|<filter|drop-shadow/)
  })
})

describe('Vorlagen des Zeichens', () => {
  it('Master-SVGs liegen unter assets/logo/', () => {
    for (const f of ['forge.svg', 'forge-fg.svg', 'forge-bg.svg', 'forge-mono.svg', 'forge-glyph.svg']) expect(readFileSync(join('assets/logo', f), 'utf8')).toMatch(/^<svg xmlns/)
    for (const f of ['forge.svg', 'forge-glyph.svg', 'forge-mono.svg']) expect(readFileSync(join('assets/logo', f), 'utf8')).toContain(logo.f)
    expect(readFileSync('assets/logo/forge-mono.svg', 'utf8')).not.toContain(logo.farben.glut)
  })
})
