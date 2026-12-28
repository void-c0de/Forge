// Alle Symbole von Forge aus EINER Vorlage: src/core/logo.json (Form und Farben: helles „F“ mit glühendem Balken).
// Aufruf: npm run icons. Reproduzierbar: gleiche Eingabe = gleiche Dateien. Die erzeugten Dateien werden eingecheckt,
// damit die CI-Läufe (Windows, Linux, Android) keine zusätzlichen Pakete zum Bauen brauchen.
//
//   assets/logo/forge.ico        Windows-Symbol (16..256), unverändert -> build/icon.ico (Programm, Installer, Taskleiste)
//   assets/logo/forge-glyph.svg  das Zeichen ohne Grund, unverändert
//   assets/logo/forge.svg        Kachel (wie im .ico), forge-fg.svg (Vordergrund in der Safe-Zone 66/108), forge-bg.svg (Grund),
//   forge-mono.svg (einfarbig)
//   build/icon.png (512)         Fenster und Linux
//   mobile/android/.../mipmap-*/ic_launcher(_round|_foreground|_background|_monochrome).png, mipmap-anydpi-v26/*.xml,
//   drawable-*/ic_stat_forge.png, drawable(-port|-land)-*/splash.png, values/ic_launcher_background.xml -> Android
//   src/renderer/index.html      Lade-Bild am PC
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const LOGO = JSON.parse(readFileSync(join(ROOT, 'src/core/logo.json'), 'utf8'))
/** Grund der Kachel; das Startbild am Handy hat den Grund der App (--grund in mobile/src/styles/tokens.css), damit nichts springt. */
export const COLORS = { bg: LOGO.farben.grund, start: '#0d0d0c' }
/** Kachel wie im .ico: Rand und Rundung als Anteil der Kantenlänge. */
export const KACHEL = { rand: 6 / 256, rund: 56 / 256 }

const { x: BX, y: BY, w: BW, h: BH, r: BR } = LOGO.balken
/** Mitte und Umkreis des Zeichens im Feld der Vorlage (Ecken: Fuß links unten, Balkenende rechts oben). */
export const KREIS = { c: [627.5, 626.5], r: 537 }

/** Das Zeichen im Feld der Vorlage; ohne Farben = einfarbig. */
export const zeichen = (f = LOGO.farben.f, glut = LOGO.farben.glut) => `<path fill="${f}" d="${LOGO.f}"/><rect x="${BX}" y="${BY}" width="${BW}" height="${BH}" rx="${BR}" fill="${glut}"/>`
const mono = (c) => zeichen(c, c)

/** Zeichen so gesetzt, dass sein Umkreis den Radius frac*size um die Mitte hat. */
function placeCircle(w, h, r, inhalt) {
  const k = r / KREIS.r
  return `<g transform="translate(${(w / 2 - KREIS.c[0] * k).toFixed(3)} ${(h / 2 - KREIS.c[1] * k).toFixed(3)}) scale(${k.toFixed(5)})">${inhalt}</g>`
}
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>\n`

/** Vordergrund-Radius der Android-Ebenen: 29 % der Kante (Safe-Zone 66/108 = 30,6 %). */
export const SAFE = 0.29
export const variants = () => ({
  /** Kachel mit Zeichen: 'rounded' wie das .ico, 'round' = Kreis (ältere Android-Starter). */
  full: (shape = 'rounded', size = 512) => {
    const m = size * KACHEL.rand, k = size - 2 * m
    const grund = shape === 'round' ? `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${COLORS.bg}"/>` : `<rect x="${m}" y="${m}" width="${k}" height="${k}" rx="${size * KACHEL.rund}" fill="${COLORS.bg}"/>`
    return svg(size, size, grund + placeCircle(size, size, (shape === 'round' ? 0.36 : (KREIS.r / LOGO.feld) * 1.06 * (k / size)) * size, zeichen()))
  },
  fg: (size = 432) => svg(size, size, placeCircle(size, size, SAFE * size, zeichen())),
  bg: (size = 432) => svg(size, size, `<rect width="${size}" height="${size}" fill="${COLORS.bg}"/>`),
  /** Themed Icon (Android 13+): nur Alpha zählt, gleiche Lage wie fg. */
  mono: (size = 432) => svg(size, size, placeCircle(size, size, SAFE * size, mono('#ffffff'))),
  /** Benachrichtigungs-Symbol: weiß, transparent. */
  stat: (size) => svg(size, size, placeCircle(size, size, 0.54 * size, mono('#ffffff'))),
  splash: (w, h) => svg(w, h, `<rect width="${w}" height="${h}" fill="${COLORS.start}"/>` + placeCircle(w, h, Math.min(w, h) * 0.19, zeichen()))
})

/** Quadratischer Ausschnitt um das Zeichen (für kleine Zeichen in der Oberfläche); gleich wie in components/ui/ForgeZeichen.tsx. */
export const AUSSCHNITT = '217 216 821 821'
export const splashMarkup = () => `<div class="splash"><svg width="56" height="56" viewBox="${AUSSCHNITT}" role="img" aria-label="Forge">${zeichen('currentColor')}</svg></div>`

// ---------------------------------------------------------------------------
// Ausgabe-Ziele
// ---------------------------------------------------------------------------
export const ANDROID_RES = 'mobile/android/app/src/main/res'
export const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
export const SPLASH = {
  'drawable': [480, 320],
  'drawable-port-mdpi': [320, 480], 'drawable-port-hdpi': [480, 800], 'drawable-port-xhdpi': [720, 1280], 'drawable-port-xxhdpi': [960, 1600], 'drawable-port-xxxhdpi': [1280, 1920],
  'drawable-land-mdpi': [480, 320], 'drawable-land-hdpi': [800, 480], 'drawable-land-xhdpi': [1280, 720], 'drawable-land-xxhdpi': [1600, 960], 'drawable-land-xxxhdpi': [1920, 1280]
}

export const ADAPTIVE_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Von scripts/icons.mjs erzeugt. Hintergrund + Vordergrund (Safe-Zone 66/108) + monochrome = Themed Icon ab Android 13. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`


async function main() {
  const { Resvg } = await import('@resvg/resvg-js')
  const v = variants()
  const out = (rel, data) => { const p = join(ROOT, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); return p }
  const png = (svgText, w) => new Resvg(svgText, { fitTo: { mode: 'width', value: w }, font: { loadSystemFonts: false } }).render().asPng()

  // SVGs
  out('assets/logo/forge.svg', v.full('rounded'))
  out('assets/logo/forge-fg.svg', v.fg(432))
  out('assets/logo/forge-bg.svg', v.bg(432))
  out('assets/logo/forge-mono.svg', v.mono(432))

  // PC
  out('build/icon.png', png(v.full('rounded', 512), 512))
  copyFileSync(join(ROOT, 'assets/logo/forge.ico'), join(ROOT, 'build/icon.ico'))

  // Android
  for (const [d, k] of Object.entries(DENSITIES)) {
    const legacy = 48 * k, adaptive = 108 * k, stat = 24 * k
    out(`${ANDROID_RES}/mipmap-${d}/ic_launcher.png`, png(v.full('rounded', legacy), legacy))
    out(`${ANDROID_RES}/mipmap-${d}/ic_launcher_round.png`, png(v.full('round', legacy), legacy))
    out(`${ANDROID_RES}/mipmap-${d}/ic_launcher_foreground.png`, png(v.fg(adaptive), adaptive))
    out(`${ANDROID_RES}/mipmap-${d}/ic_launcher_background.png`, png(v.bg(adaptive), adaptive))
    out(`${ANDROID_RES}/mipmap-${d}/ic_launcher_monochrome.png`, png(v.mono(adaptive), adaptive))
    out(`${ANDROID_RES}/drawable-${d}/ic_stat_forge.png`, png(v.stat(stat), stat))
  }
  for (const [dir, [w, h]] of Object.entries(SPLASH)) out(`${ANDROID_RES}/${dir}/splash.png`, png(v.splash(w, h), w))
  out(`${ANDROID_RES}/mipmap-anydpi-v26/ic_launcher.xml`, ADAPTIVE_XML)
  out(`${ANDROID_RES}/mipmap-anydpi-v26/ic_launcher_round.xml`, ADAPTIVE_XML)
  out(`${ANDROID_RES}/values/ic_launcher_background.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${COLORS.bg.toUpperCase()}</color>\n</resources>\n`)
  // Capacitor-Standard (Roboter, grünes Raster) entfällt
  for (const f of ['drawable-v24/ic_launcher_foreground.xml', 'drawable/ic_launcher_background.xml']) {
    const p = join(ROOT, ANDROID_RES, f)
    if (existsSync(p)) rmSync(p)
  }

  // Lade-Bild am PC: das Zeichen in src/renderer/index.html (zwischen den Markierungen)
  const htmlPath = join(ROOT, 'src/renderer/index.html')
  if (existsSync(htmlPath)) {
    const html = readFileSync(htmlPath, 'utf8')
    writeFileSync(htmlPath, html.replace(/<!--forge-logo-->[\s\S]*?<!--\/forge-logo-->/, `<!--forge-logo-->${splashMarkup()}<!--/forge-logo-->`))
  }

  // Vorschau (nicht eingecheckt): node scripts/icons.mjs --preview <ordner>
  const pi = process.argv.indexOf('--preview')
  if (pi > 0 && process.argv[pi + 1]) {
    const dir = resolve(process.argv[pi + 1])
    mkdirSync(dir, { recursive: true })
    for (const s of [512, 192, 48, 32, 24, 16]) writeFileSync(join(dir, `full-${s}.png`), png(v.full('rounded', s), s))
    for (const s of [192, 48]) writeFileSync(join(dir, `round-${s}.png`), png(v.full('round', s), s))
    writeFileSync(join(dir, 'fg-432.png'), png(v.fg(432), 432))
    writeFileSync(join(dir, 'bg-432.png'), png(v.bg(432), 432))
    writeFileSync(join(dir, 'mono-432.png'), png(v.mono(432), 432))
    writeFileSync(join(dir, 'stat-24.png'), png(v.stat(24), 24))
    writeFileSync(join(dir, 'stat-96.png'), png(v.stat(96), 96))
  }
  console.log('Symbole erzeugt.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
