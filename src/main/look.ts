// Welle 74: Ton des Fensters, bevor die Oberflaeche da ist (Start, Groesse ziehen) - gleich --bg aus renderer/src/styles/tokens.css
// (test/w74-aussehen.test.ts vergleicht die Werte). nativeTheme sorgt dafuer, dass auch Dialoge und Menues des Systems zum Fenster passen.
import { BrowserWindow, nativeTheme } from 'electron'
import type { UiTheme } from '../core/types'
import { loadSettings } from './settings'

export const WINDOW_BG = { dark: '#171716', light: '#fcfcfb' } as const

/** Welcher Ton gilt? 'system' folgt dem Betriebssystem. */
export function windowBackground(theme: UiTheme | undefined, systemDark: boolean): string {
  return WINDOW_BG[theme === 'light' || (theme === 'system' && !systemDark) ? 'light' : 'dark']
}

/** Einstellung uebernehmen (Start und nach dem Speichern); Rueckgabe = Fensterfarbe. */
export function applyWindowLook(): string {
  let theme: UiTheme = 'dark'
  try {
    theme = loadSettings().ui.theme ?? 'dark'
    nativeTheme.themeSource = theme
    const bg = windowBackground(theme, nativeTheme.shouldUseDarkColors)
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setBackgroundColor(bg)
    return bg
  } catch { return windowBackground(theme, true) }
}
