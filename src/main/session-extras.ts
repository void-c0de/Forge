// Welle 18 (Paket B): Loeschen mit "Rueckgaengig" (Papierkorb), Status-Punkt und Diff-Zaehler je Chat (beim Laufende gemerkt)
// und Zoom des Fensters (Strg +/−/0, Strg+Mausrad, window:setZoom). Von main/ipc.ts registriert.
// Wissen (memory/, Lernpunkte, Wissensquellen, FORGE.md) wird hier nie gelesen oder geaendert - nur Sitzungsdateien.
import { app, BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { CHAT_LAEUFT, RUN_END_MESSAGE_MAX, TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS, type RunEvent } from '../core/types'
import { clampZoom, stepZoom, zoomKeyDir } from '../core/ui-zoom'
import { purgeTrash, setSessionBusyCheck, recordRunOutcome, updateRunTelemetry, restoreSession, trashSession, updateRunDiff } from './sessions'
import { addSink } from './bus'
import { isSessionRunBusy, listRuns } from './runs'
import { backupStore, finishRunBackup, onRunFilesChanged } from './backups'
import { loadSettings, saveSettings } from './settings'
import { broadcast } from './services'
import { forgeFenster } from './forge-fenster'

const str = (v: unknown): string => z.string().min(1).max(64).parse(v)

/** Papierkorb: Sitzung -> Zeitgeber fuer das endgueltige Loeschen. */
const purgeTimers = new Map<string, ReturnType<typeof setTimeout>>()

export function registerSessionExtrasIpc(): void {
  setSessionBusyCheck(isSessionRunBusy) // Welle 74: waehrend eines Auftrags nichts zusammenfassen
  // Nach einem Neustart gibt es kein "Rueckgaengig" mehr: was noch im Papierkorb liegt, jetzt endgueltig loeschen
  try { purgeTrash() } catch { /* beim naechsten Start erneut */ }
  app.on('will-quit', () => {
    for (const t of purgeTimers.values()) clearTimeout(t)
    purgeTimers.clear()
    try { purgeTrash() } catch { /* beim naechsten Start */ }
  })
  ipcMain.handle(IPC.SESSION_TRASH, (_e, id: unknown) => trash(str(id)))
  ipcMain.handle(IPC.SESSION_RESTORE, (_e, id: unknown) => restore(str(id)))

  // Laufende -> Status und Zeilen-Bilanz in der Sitzung merken (Seitenleiste, auch nach einem Neustart)
  addSink(onBusEvent)
  // Rueckgaengig / verworfene Bloecke / Zurueckspulen -> Zeilen-Bilanz des Laufs neu
  onRunFilesChanged((runId, sessionId) => {
    const diff = backupStore()?.runDiffStat(runId)
    if (diff && updateRunDiff(sessionId, runId, diff)) broadcast(IPC.SESSIONS_CHANGED, null)
  })

  // Zoom: Strg +/−/0 und Strg+Mausrad direkt hier (vor der Seite und dem eingebauten Menue), window:setZoom aus der Oberflaeche
  ipcMain.handle(IPC.WINDOW_SET_ZOOM, (e, f: unknown) => setZoom(BrowserWindow.fromWebContents(e.sender), z.number().parse(f), false))
  app.on('browser-window-created', (_e, win) => wireZoom(win))
}

function trash(id: string): { id: string; purgeAt: number } {
  if (isSessionRunBusy(id)) throw new Error(CHAT_LAEUFT)
  trashSession(id)
  const delay = TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS
  // Der Hinweis im Fenster holt alle zusammen zurueck: auch die noch wartenden bekommen wieder die volle Frist
  for (const x of new Set([...purgeTimers.keys(), id])) {
    clearTimeout(purgeTimers.get(x))
    purgeTimers.set(x, setTimeout(() => {
      purgeTimers.delete(x)
      try { purgeTrash([x]) } catch { /* beim naechsten Start */ }
    }, delay))
  }
  broadcast(IPC.SESSIONS_CHANGED, null) // App und andere Fenster: Liste neu laden
  return { id, purgeAt: Date.now() + delay }
}

function restore(id: string): ReturnType<typeof restoreSession> {
  const t = purgeTimers.get(id)
  if (t) clearTimeout(t)
  purgeTimers.delete(id)
  const s = restoreSession(id)
  broadcast(IPC.SESSIONS_CHANGED, null)
  return s
}

/** Laufende (done bzw. fataler Fehler): Status, Messwerte (Welle 72) + Zeilen-Bilanz. Laeuft synchron im broadcast - die naechste Sitzungsliste hat es. */
export function onBusEvent(channel: string, payload: unknown): void {
  if (channel !== IPC.RUN_EVENT) return
  const e = payload as RunEvent
  if (e?.type === 'telemetry') {
    const late = listRuns().find((r) => r.runId === e.runId)
    if (late) updateRunTelemetry(late.sessionId, e.runId, e.telemetry)
    return
  }
  if (!e || (e.type !== 'done' && !(e.type === 'error' && e.fatal))) return
  const run = listRuns().find((r) => r.runId === e.runId)
  if (!run) return
  finishRunBackup(e.runId) // idempotent: runs.ts hat den Nachher-Stand meist schon festgehalten
  const diff = backupStore()?.runDiffStat(e.runId) ?? null
  recordRunOutcome(run.sessionId, e.runId, { status: e.type === 'done' ? e.status : 'error', endedAt: Date.now(), ...(e.type === 'error' && e.message ? { endMessage: e.message.slice(0, RUN_END_MESSAGE_MAX) } : {}), ...(e.telemetry ? { telemetry: e.telemetry } : {}), ...(diff ?? {}) })
}

// ---- Zoom ----
let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingZoom: number | null = null

/** Zoom setzen und merken (ui.zoom). debounce = beim Mausrad nicht jede Raste einzeln speichern. Liefert den gesetzten Wert. */
function setZoom(win: BrowserWindow | null, f: number, debounce: boolean): number {
  const zf = clampZoom(f)
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(zf)
  pendingZoom = zf
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  if (debounce) saveTimer = setTimeout(flushZoom, 400)
  else flushZoom()
  return zf
}

function flushZoom(): void {
  saveTimer = null
  const zf = pendingZoom
  pendingZoom = null
  if (zf === null) return
  try {
    const s = loadSettings()
    if (s.ui.zoom === zf) return
    const saved = saveSettings({ ...s, ui: { ...s.ui, zoom: zf } })
    // Nur an die eigenen Fenster (Einstellungen enthalten Geheimnisse - nicht an den Fernzugriff)
    for (const w of forgeFenster()) w.webContents.send(IPC.SETTINGS_CHANGED, saved)
  } catch {
    /* Zoom wirkt trotzdem, nur nicht gemerkt */
  }
}

function wireZoom(win: BrowserWindow): void {
  const wc = win.webContents
  const apply = (): void => {
    try { wc.setZoomFactor(clampZoom(loadSettings().ui.zoom ?? 1)) } catch { /* Standard 100 % */ }
  }
  wc.on('dom-ready', apply)
  wc.on('did-finish-load', apply)
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const dir = zoomKeyDir({ key: input.key, code: input.code, ctrl: input.control, meta: input.meta, alt: input.alt })
    if (dir === null) return
    event.preventDefault() // auch das eingebaute Menue (Zoom ohne Speichern) greift dann nicht
    setZoom(win, stepZoom(wc.getZoomFactor(), dir), false)
  })
  // Strg + Mausrad: Electron meldet nur die Richtung, gezoomt wird hier (gleiche Stufen wie mit der Tastatur)
  wc.on('zoom-changed', (_e, direction) => setZoom(win, stepZoom(wc.getZoomFactor(), direction === 'in' ? 1 : -1), true))
}
