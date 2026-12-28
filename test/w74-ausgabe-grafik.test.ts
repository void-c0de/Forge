// Welle 74 „Ausgabe": Grafik und Ruhe - keine Dauer-Animation, keine Dauer-Ebenen, keine Anfrage nach Woerterbuechern, Schalter „Grafikkarte schonen".
import { describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, SettingsSchema } from '../src/core/types'
import { readUiFlag } from '../src/main/blink'
import { brauchtPuls } from '../src/renderer/src/lib/ruhe'

const styles = join(__dirname, '../src/renderer/src/styles')
const src = join(__dirname, '../src/renderer/src')
const lies = (f: string): string => readFileSync(f, 'utf8')

describe('Grafik', () => {
  it('kein CSS läuft endlos und nichts hält dauerhaft eine eigene Grafik-Ebene', () => {
    for (const f of readdirSync(styles)) {
      const css = lies(join(styles, f)).replace(/\/\*[\s\S]*?\*\//g, '')
      expect(css, f).not.toMatch(/\binfinite\b/)
      expect(css, f).not.toMatch(/will-change|translateZ|translate3d|backdrop-filter/)
    }
  })
  it('Bildschleifen gibt es nur im gemeinsamen Takt (Ausnahmen: Bremse des Wissensgraphen, einmalige Bilder)', () => {
    const erlaubt = new Set(['lib/takt.ts', 'lib/framegate.ts', 'state/actions.ts'])
    const alle = (d: string, p = ''): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? alle(join(d, e.name), `${p}${e.name}/`) : [`${p}${e.name}`]))
    const treffer = alle(src).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.') && !/graph|Galaxy/i.test(f) && /(?<!deps\.)requestAnimationFrame\((?:tick|frame|loop|schleife|f)\)/.test(lies(join(src, f))))
    expect(treffer.filter((f) => !erlaubt.has(f))).toEqual([])
  })
  it('„Grafikkarte schonen": Standard aus, wird vor dem Start aus den Einstellungen gelesen', () => {
    expect(DEFAULT_SETTINGS.ui.grafikSchonen).toBe(false)
    expect(SettingsSchema.parse({ ui: { grafikSchonen: true } }).ui.grafikSchonen).toBe(true)
    const base = mkdtempSync(join(tmpdir(), 'forge-w74-'))
    expect(readUiFlag(base, 'grafikSchonen', false)).toBe(false)
    writeFileSync(join(base, 'settings.json'), JSON.stringify({ ui: { grafikSchonen: true } }))
    expect(readUiFlag(base, 'grafikSchonen', false)).toBe(true)
  })
  it('Rechtschreibprüfung ist im Fenster aus (sonst lädt Chromium Wörterbücher aus dem Netz)', () => {
    expect(lies(join(__dirname, '../src/main/index.ts'))).toMatch(/spellcheck: false/)
  })
  it('Lebenszeichen nur, wenn wirklich etwas läuft', () => {
    expect(brauchtPuls({ activeRunId: null, llmBusy: false, runs: [{ status: 'success' }], serverStatus: { state: 'running' } })).toBe(false)
    expect(brauchtPuls({ activeRunId: null, runs: [{ status: 'running' }] })).toBe(true)
    expect(brauchtPuls({ activeRunId: null, llmBusy: true })).toBe(true)
    expect(brauchtPuls({ activeRunId: null, serverStatus: { state: 'starting' } })).toBe(true)
  })
})
