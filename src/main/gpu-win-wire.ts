// Welle 16: Electron-Teil zu gpu-win.ts - beim Start (und nach dem Speichern der Einstellungen) die Grafik-Wahl von Forge.exe
// setzen bzw. entfernen. Nur Windows, nur die gepackte App (im Dev ist execPath die gemeinsame electron.exe), nie im E2E-Modus.
// Nach dem Schreiben einmal der Hinweis "wirkt ab dem naechsten Start" (Windows-Benachrichtigung). Fehler stoeren nie den Start.
import { app, Notification } from 'electron'
import { applyWinGpuPreference, GPU_PREF_HINT, type GpuPrefResult } from './gpu-win'
import { loadSettings } from './settings'
import { e2eConfigPath } from './e2e'

let last: boolean | null = null

export async function applyWinGpuChoice(): Promise<GpuPrefResult> {
  try {
    if (process.platform !== 'win32' || !app.isPackaged || e2eConfigPath()) return 'skipped'
    const enabled = loadSettings().ui.winIgpu !== false
    if (last === enabled) return 'unchanged' // Einstellung unveraendert -> reg.exe nicht erneut fragen
    last = enabled
    const r = await applyWinGpuPreference({ enabled, execPath: process.execPath })
    console.log(`[gpu] Windows-Grafikwahl (Energiesparen) ${enabled ? 'an' : 'aus'}: ${r}`)
    if (r === 'written') {
      try {
        if (Notification.isSupported()) new Notification({ title: 'Forge', body: GPU_PREF_HINT, silent: true }).show()
      } catch { /* Hinweis ist nur Komfort */ }
    }
    return r
  } catch (e) {
    console.log(`[gpu] Windows-Grafikwahl fehlgeschlagen: ${(e as Error).message}`)
    return 'error'
  }
}
