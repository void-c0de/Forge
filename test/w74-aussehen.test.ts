// Welle 74: verbindliches Aussehen (docs/design/DESIGN.md). Prueft die Quelltexte der Oberflaeche: Farben stehen nur in tokens.css,
// kein Schmuck, keine Unicode-Symbole, Schriften liegen bei, Fensterfarbe = --bg - und die neuen Einstellungen samt alten Dateien.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DEFAULT_SETTINGS, migrateSettings, SettingsSchema } from '../src/core/types'
import { ICONS } from '../src/renderer/src/components/ui/Icon'

const SRC = 'src/renderer/src'
const STYLES = `${SRC}/styles`
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const rel = (p: string): string => relative(SRC, p).replace(/\\/g, '/')
const files = walk(SRC).filter((f) => !/\.test\.tsx?$/.test(f))
const css = files.filter((f) => f.endsWith('.css'))
const code = files.filter((f) => /\.tsx?$/.test(f) && !/^state\/mock/.test(rel(f)))
/** Der 3D-Wissensgraph rechnet mit Licht auf Schwarz und darf eigene Farben haben. */
const read = (f: string): string => readFileSync(f, 'utf8')
const noComments = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(,])\/\/.*$/gm, '$1')
const tokens = read(`${SRC}/styles/tokens.css`)
const allCss = css.map((f) => noComments(read(f))).join('\n')

/** Wert einer Farbe in Dunkel und Hell aus light-dark(hell, dunkel). */
const token = (name: string): { light: string; dark: string } => {
  const m = new RegExp(`\\n\\s+--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(tokens)
  if (!m) throw new Error(`Farbe --${name} fehlt in tokens.css`)
  return { light: m[1], dark: m[2] }
}

describe('Farben', () => {
  it('genau die Werte aus DESIGN.md', () => {
    const doc = read('docs/design/DESIGN.md').toLowerCase()
    for (const n of ['bg', 'side', 'up', 'hov', 'line', 'line2', 'ink', 'ink2', 'ink3', 'ok', 'bad', 'live']) {
      const t = token(n)
      expect(doc, `--${n} dunkel`).toContain(t.dark)
      expect(doc, `--${n} hell`).toContain(t.light)
    }
  })
  it('Signalfarbe umschaltbar: Glut (Standard), Patina, Stahl', () => {
    for (const a of ['patina', 'stahl']) expect(tokens).toMatch(new RegExp(`:root\\[data-akzent="${a}"\\][^{]*\\{ --live: light-dark\\(`))
    expect(tokens).toContain(':root[data-theme="light"]')
    expect(tokens).toContain(':root[data-theme="system"]')
  })
  it('kein Farbwert ausserhalb von tokens.css (Ausnahme: 3D-Graph)', () => {
    const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|hwb)\(/gi
    const bad: string[] = []
    for (const f of [...css, ...code]) {
      if (rel(f) === 'styles/tokens.css') continue
      for (const m of noComments(read(f)).matchAll(literal)) bad.push(`${rel(f)}: ${m[0]}`)
    }
    expect(bad).toEqual([])
  })
  it('jede benutzte CSS-Variable ist auch gesetzt', () => {
    const src = [...css, ...code].map(read).join('\n')
    const set = new Set([...src.matchAll(/(--[\w-]+)['"]?\s*:/g), ...src.matchAll(/(?:setProperty|setCssPx|getCssPx)\('(--[\w-]+)'/g)].map((m) => m[1]))
    const used = new Set([...src.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))
    expect([...used].filter((v) => !set.has(v))).toEqual([])
  })
  it('Fenster und erster Anblick haben denselben Grundton wie die Oberfläche (kein Aufblitzen beim Start)', () => {
    const look = read('src/main/look.ts')
    const html = read('src/renderer/index.html')
    const { dark, light } = token('bg')
    expect(look).toContain(`dark: '${dark}'`)
    expect(look).toContain(`light: '${light}'`)
    expect(html).toContain(dark)
    expect(html).toContain(light)
    expect(read('src/main/index.ts')).toMatch(/backgroundColor: applyWindowLook\(\)/)
  })
})

describe('Kein Schmuck', () => {
  it('keine Verläufe, kein Weichzeichner, kein Leuchten, keine Überblendungen', () => {
    // Eine Maske (weicher Rand, z. B. Zaehlwerk) ist kein Farbverlauf
    expect(allCss.replace(/mask:[^;}]+/g, '')).not.toMatch(/gradient\(|backdrop-filter|blur\(|drop-shadow|text-shadow|mix-blend-mode|background-clip/)
    // Schatten nur als --shadow (Menues, kleine Fenster, Dialoge) bzw. auf einer fremden Webseite --shadow-feld/--shadow-marke (Vorlage)
    for (const m of allCss.matchAll(/box-shadow:\s*([^;}]+)/g)) expect(m[1].trim()).toMatch(/^(none|var\(--shadow(-feld|-marke)?\))$/)
  })
  it('Animationen: nur Lebenszeichen und kurze Übergänge; endlos laufen nur Punkt und Laderad, beide mit steps()', () => {
    for (const m of allCss.matchAll(/animation:\s*([^;}]+)/g)) if (/infinite/.test(m[1])) expect(m[1]).toMatch(/^(spin|puls) .*steps\(\d+\)/)
  })
  it('gsap gibt es nur für den Titel-Effekt und erst beim ersten Wechsel (import()), framer-motion ist weg, three.js liegt nicht im Startpaket', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> }
    expect(pkg.dependencies).not.toHaveProperty('gsap')
    expect(pkg.dependencies).not.toHaveProperty('framer-motion')
    for (const f of code) expect(read(f), rel(f)).not.toMatch(/from '(gsap|framer-motion)/)
    expect(code.filter((f) => /import\('gsap'\)/.test(noComments(read(f)).replace(/typeof import\('gsap'\)/g, ''))).map(rel)).toEqual(['components/ui/Titel.tsx'])
    for (const f of code) expect(read(f), rel(f)).not.toMatch(/from '(three|@react-three\/)/)
  })
  it('kein Emoji und kein Unicode-Zeichen als Symbol in Knöpfen und Meldungen', () => {
    // Pfeile in Wegbeschreibungen („Einstellungen → Updates“) und Tastennamen sind Text, keine Symbole
    const glyph = /[\u2300-\u23FF\u2460-\u24FF\u25A0-\u27BF\u22EE\u22EF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]|>\s*[\u2190-\u21FF\u2039\u203A×✕]\s*<\/(?:button|span)>/u
    const bad: string[] = []
    for (const f of code) {
      if (/^lib\/(stream-blocks|markdown)\.ts$/.test(rel(f))) continue
      noComments(read(f)).split('\n').forEach((l, i) => { if (glyph.test(l) && !/aria-hidden="true">↔/.test(l)) bad.push(`${rel(f)}:${i + 1}: ${l.trim().slice(0, 80)}`) })
    }
    expect(bad).toEqual([])
  })
  it('Symbole: ein Satz, 16er Raster, nur Linien', () => {
    for (const [name, d] of Object.entries(ICONS)) {
      expect(d, name).toMatch(/^[Mm][\d\s.,a-zA-Z-]+$/)
      for (const n of d.match(/\d+\.\d{4,}/g) ?? []) throw new Error(`${name}: unnötig genaue Zahl ${n}`)
    }
  })
})

describe('Schrift', () => {
  it('IBM Plex liegt bei (Sans 400/500/600, Mono 400/500, je latin und latin-ext) samt Lizenz; keine Adresse im Netz', () => {
    const faces = read(`${SRC}/styles/fonts.css`)
    for (const [fam, weights] of [['sans', [400, 500, 600]], ['mono', [400, 500]]] as const) {
      for (const w of weights) for (const set of ['latin', 'latin-ext']) {
        const f = `plex-${fam}-${set}-${w}.woff2`
        expect(faces).toContain(f)
        expect(readFileSync(`${SRC}/fonts/${f}`).subarray(0, 4).toString('latin1')).toBe('wOF2')
      }
    }
    expect(read('src/renderer/public/lizenzen/IBM-Plex-OFL.txt')).toContain('SIL OPEN FONT LICENSE Version 1.1')
    for (const f of css) expect(read(f), rel(f)).not.toMatch(/url\(\s*['"]?https?:|@import\s+(url\()?['"]?https?:/)
  })
  it('eine Grundgröße skaliert alles: Schriftgrößen nur aus tokens.css', () => {
    const odd: string[] = []
    for (const f of css) for (const m of noComments(read(f)).matchAll(/font-size:\s*([^;}]+)/g)) {
      if (rel(f) !== 'styles/tokens.css' && !/^(var\(--|inherit|[\d.]*em$|[\d.]+em$)/.test(m[1].trim()) && !['10px', '0'].includes(m[1].trim())) odd.push(`${rel(f)}: ${m[1]}`)
    }
    expect(odd).toEqual([]) // 10px: nur die Zahl im Abzeichen an einem Knopf; 0: Beschriftung im schmalen Eingabefeld ausgeblendet
    expect(tokens).toContain('--fs-14: 1rem')
  })
  it('das Stylesheet ist nach Bereichen geteilt und jede Datei wird geladen', () => {
    const index = read(`${SRC}/styles/index.css`)
    for (const f of ['tokens', 'fonts', 'base', 'bausteine', 'shell', 'chat', 'composer', 'panel', 'dialogs', 'settings', 'ordner', 'hintergrund']) {
      expect(existsSync(`${SRC}/styles/${f}.css`)).toBe(true)
      expect(index).toContain(`./${f}.css`)
    }
    expect(readdirSync(`${SRC}/styles`)).toHaveLength([...index.matchAll(/^@import /gm)].length + 1) // keine Datei liegt ungeladen herum
  })
})

describe('Einstellungen', () => {
  it('Standard: dunkel, Glut, 14 px', () => {
    expect(DEFAULT_SETTINGS.ui).toMatchObject({ theme: 'dark', akzent: 'glut', fontSize: 14 })
  })
  it('alte Datei mit aurora/limitFps lädt weiter; beide fallen weg, alles andere bleibt', () => {
    const old = { settingsVersion: 3, ui: { aurora: true, limitFps: false, fontSize: 15, compact: true, animations: false, smoothStreaming: false } }
    const ui = SettingsSchema.parse(migrateSettings(old)).ui
    expect(ui).toMatchObject({ fontSize: 15, compact: true, animations: false, smoothStreaming: false, theme: 'dark', akzent: 'glut' })
    expect(ui).not.toHaveProperty('aurora')
    expect(ui).not.toHaveProperty('limitFps')
  })
  it('alter Standard 13 px wird einmal zu 14 px; später bewusst gewählte 13 bleibt', () => {
    expect(SettingsSchema.parse(migrateSettings({ settingsVersion: 3, ui: { fontSize: 13 } })).ui.fontSize).toBe(14)
    expect(SettingsSchema.parse(migrateSettings({ settingsVersion: 3, ui: { fontSize: 13, theme: 'light' } })).ui.fontSize).toBe(13)
  })
  it('unbekannte Werte sind keine gültige Einstellung', () => {
    expect(SettingsSchema.safeParse({ ui: { theme: 'bunt' } }).success && SettingsSchema.parse({ ui: { theme: 'bunt' } }).ui.theme !== 'dark').toBe(false)
  })
  it('eine Klasse hat ihre Grundregel nur in einer Datei (sonst faerbt ein Teil still auf den anderen ab)', () => {
    const wo = new Map<string, Set<string>>()
    // Diese Regeln setzen in der zweiten Datei absichtlich genau eine Eigenschaft fuer viele Teile zugleich
    const nurEine = /^\s*(?:-webkit-app-region|user-select):[^;]+;?\s*$/
    for (const f of readdirSync(STYLES).filter((x) => x.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of css.matchAll(/^([^@{}\n][^{}\n]*)\{([^{}]*)\}/gm)) {
        if (nurEine.test(m[2]!) || m[1]!.includes(':is(')) continue
        for (const sel of m[1]!.split(',').map((x) => x.trim())) if (/^\.[\w-]+$/.test(sel)) wo.set(sel, (wo.get(sel) ?? new Set()).add(f))
      }
    }
    expect([...wo].filter(([, d]) => d.size > 1).map(([k, d]) => `${k}: ${[...d].join(', ')}`)).toEqual([])
  })
  it('Zustaende der Punkte (Chatzeile, Leisten-Knopf) tragen keinen Namen, der woanders ein Bauteil ist', () => {
    for (const k of ['live', 'ungesehen', 'bad', 'sig', 'ruhig']) expect(new RegExp(`(?:^|[},])\\s*\\.${k}\\s*[{,]`).test(allCss), k).toBe(false)
  })
})
