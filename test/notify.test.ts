// Welle 7 (SYS-D): reine Funktionen aus main/notify.ts (Fenster-Bounds pruefen) - ohne Electron
import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: {}, ipcMain: {}, Notification: {}, screen: {}, app: { getPath: () => '' } }))

import { parseSavedWindow, isVisibleOnAnyDisplay } from '../src/main/notify'

const area = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('window.json pruefen', () => {
  it('akzeptiert gueltige Werte und rundet', () => {
    const r = parseSavedWindow({ bounds: { x: 10.4, y: 20, width: 1280, height: 820 }, maximized: true })
    expect(r).toEqual({ bounds: { x: 10, y: 20, width: 1280, height: 820 }, maximized: true })
  })
  it('lehnt Muell und winzige Fenster ab', () => {
    expect(parseSavedWindow(null)).toBeNull()
    expect(parseSavedWindow({})).toBeNull()
    expect(parseSavedWindow({ bounds: { x: 'a', y: 0, width: 800, height: 600 } })).toBeNull()
    expect(parseSavedWindow({ bounds: { x: 0, y: 0, width: 50, height: 50 } })).toBeNull()
    expect(parseSavedWindow({ bounds: { x: 0, y: 0, width: NaN, height: 600 } })).toBeNull()
  })
  it('maximized ist standardmaessig false', () => {
    expect(parseSavedWindow({ bounds: { x: 0, y: 0, width: 800, height: 600 } })?.maximized).toBe(false)
  })
})

describe('Sichtbarkeit auf Bildschirmen', () => {
  const screens = [area(0, 0, 1920, 1080)]
  it('Fenster auf dem Bildschirm ist sichtbar', () => {
    expect(isVisibleOnAnyDisplay({ x: 100, y: 100, width: 1280, height: 820 }, screens)).toBe(true)
  })
  it('Fenster komplett ausserhalb (Monitor abgesteckt) ist nicht sichtbar', () => {
    expect(isVisibleOnAnyDisplay({ x: 2500, y: 100, width: 1280, height: 820 }, screens)).toBe(false)
  })
  it('nur ein schmaler Rand sichtbar gilt als nicht sichtbar', () => {
    expect(isVisibleOnAnyDisplay({ x: 1880, y: 100, width: 1280, height: 820 }, screens)).toBe(false)
  })
  it('zweiter Bildschirm links mit negativen Koordinaten', () => {
    expect(isVisibleOnAnyDisplay({ x: -1500, y: 50, width: 1280, height: 820 }, [area(-1920, 0, 1920, 1080), ...screens])).toBe(true)
  })
})
