// QoL: Skalierbare Seitenleisten, Panels und Eingabefeld (lib/resize.ts + SettingsSchema.ui.panelSizes)
import { describe, it, expect } from 'vitest'
import {
  PANEL_LIMITS,
  clampSize,
  loadPanelSize,
  leisteMax,
  panelMass,
  savePanelSize
} from '../src/renderer/src/lib/resize'
import { SettingsSchema } from '../src/core/types'

function memStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear() { m.clear() },
    getItem(k: string) { return m.has(k) ? m.get(k)! : null },
    key(i: number) { return [...m.keys()][i] ?? null },
    removeItem(k: string) { m.delete(k) },
    setItem(k: string, v: string) { m.set(k, v) }
  }
}

describe('Panel-Resize (lib/resize.ts)', () => {
  it('clampSize begrenzt auf [min, max] und rundet sauber', () => {
    expect(clampSize(100, 180, 560)).toBe(180)
    expect(clampSize(999, 180, 560)).toBe(560)
    expect(clampSize(312.6, 180, 560)).toBe(313)
    expect(clampSize(Number.NaN, 180, 560)).toBe(180)
  })

  it('savePanelSize + loadPanelSize merken Groessen und entfernen Auto-0 sauber', () => {
    const st = memStorage()
    expect(loadPanelSize(PANEL_LIMITS.sidebar, st)).toBe(PANEL_LIMITS.sidebar.def)
    savePanelSize(PANEL_LIMITS.sidebar, 380, st)
    expect(loadPanelSize(PANEL_LIMITS.sidebar, st)).toBe(380)

    savePanelSize(PANEL_LIMITS.preview, 640, st)
    expect(loadPanelSize(PANEL_LIMITS.preview, st)).toBe(640)
    savePanelSize(PANEL_LIMITS.preview, 0, st)
    expect(st.getItem(PANEL_LIMITS.preview.key)).toBeNull()
    expect(loadPanelSize(PANEL_LIMITS.preview, st)).toBe(0)
  })

  it('panelMass: Vorschau 46 %, sonst schmal; der Chat behaelt immer 340 px', () => {
    expect(panelMass({ fenster: 1680, leiste: 252, breit: true, baum: false })).toEqual({ w: 773, baumUeber: false })
    expect(panelMass({ fenster: 1680, leiste: 252, breit: false, baum: false }).w).toBe(PANEL_LIMITS.sidePanel.def)
    expect(panelMass({ fenster: 2560, leiste: 252, breit: true, baum: false }).w).toBe(860)
    for (const fenster of [1181, 1280, 1440, 1920]) for (const leiste of [0, 252, 460]) for (const gemerkt of [undefined, 320, 900, 2400]) {
      const { w } = panelMass({ fenster, leiste, breit: true, baum: false, gemerkt })
      expect(fenster - leiste - w, `${fenster}/${leiste}/${gemerkt}`).toBeGreaterThanOrEqual(340)
      expect(w).toBeGreaterThanOrEqual(320)
    }
  })
  it('panelMass mit Dateibaum: daneben, wenn Platz ist, sonst darueber', () => {
    expect(panelMass({ fenster: 1680, leiste: 252, breit: true, baum: true })).toEqual({ w: 773, baumUeber: false })
    // gezogen auf 400 px: das Fenster wird fuer den Baum breiter, wenn der Chat genug behaelt
    expect(panelMass({ fenster: 1680, leiste: 252, breit: true, baum: true, gemerkt: 400 })).toEqual({ w: 652, baumUeber: false })
    expect(panelMass({ fenster: 1200, leiste: 460, breit: true, baum: true, gemerkt: 400 })).toEqual({ w: 400, baumUeber: true })
    expect(panelMass({ fenster: 600, leiste: 0, breit: true, baum: true })).toEqual({ w: 600, baumUeber: false })
  })
  it('leisteMax: hoechstens 460, neben dem Seitenfenster weniger, nie unter 200', () => {
    expect(leisteMax(1680, 0)).toBe(460)
    expect(leisteMax(1280, 588)).toBe(352)
    expect(leisteMax(1181, 860)).toBe(200)
    expect(leisteMax(1000, 700)).toBe(460) // darunter liegt das Seitenfenster drueber und nimmt keinen Platz weg
  })

  it('SettingsSchema speichert ui.panelSizes fuer Updates & Datensicherung', () => {
    const parsed = SettingsSchema.parse({
      ui: {
        panelSizes: { sidebar: 360, preview: 520, sidePanel: 480, composerHeight: 160, composerWidth: 1020 } // die Höhe merkt sich Forge nicht mehr, der alte Wert stört nicht
      }
    })
    expect(parsed.ui.panelSizes).toEqual({
      sidebar: 360,
      preview: 520,
      sidePanel: 480,
      composerWidth: 1020
    })
    expect(SettingsSchema.parse({}).ui.panelSizes).toBeUndefined()
  })
})
