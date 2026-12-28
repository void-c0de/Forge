// Welle 18 (Paket D): Hintergrund-Funktionen mit Electron.
// - Symbol im Infobereich (Tray, Windows + Linux): Fenster zeigen/verstecken, Serverstatus mit Farbe, Server starten/stoppen,
//   laufender Auftrag (Klick zeigt die Unterhaltung), Forge beenden. Option "Beim Schliessen in den Infobereich" (Standard aus).
// - Taskleiste: Fortschrittsbalken waehrend eines Laufs (unbestimmt bzw. Einlese-/Lern-Fortschritt), Overlay (Windows) bzw.
//   Zaehler-Abzeichen (Linux, LauncherEntry) solange eine Freigabe wartet.
// - Single-Instance-Lock (nur gebaute App): ein zweiter Start ("Mit Forge oeffnen") reicht den Ordner an die laufende Instanz,
//   die ihn als neuen Chat-Entwurf zeigt (Renderer holt ihn per APP_TAKE_OPEN_FOLDER ab).
// - "Mit Forge oeffnen" im Datei-Explorer/Dateimanager eintragen bzw. entfernen (open-with.ts).
// Logik ohne Electron: background-state.ts, tray-icon.ts, launch-args.ts, open-with.ts. Nie im E2E-Modus (kein Tray, kein
// Eintrag, kein Lock). Ereignisse kommen ueber die Senke aus bus.ts (dieselben wie fuer Fenster und App) - runs.ts bleibt unberuehrt.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, Tray } from 'electron'
import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { homedir } from 'node:os'
import { IPC } from '../core/ipc-channels'
import type { AppCommand, OpenFolderTake, OpenWithStatus } from '../core/types'
import { addSink } from './bus'
import { llmBusy } from '../core/llm/openai-client'
import { loadSettings } from './settings'
import { serverManager } from './services'
import { anyRunLive, pendingPermissions } from './runs'
import { resetModelsCache } from './models'
import { adoptFolder } from './sessions'
import { ordnerNein } from './ordner'
import { e2eConfigPath } from './e2e'
import {
  initialBackgroundState, reduceBackground, sameTaskbar, taskbarModel, trayDot, trayMenu, trayTooltip, TASKBAR_OFF,
  type BackgroundState, type TaskbarState, type TrayMenuItem
} from './background-state'
import { attentionIconRgba, dotIconRgba, encodePng, trayIconPngs, type TrayDot } from './tray-icon'
import { checkFolder, folderFromArgv, folderFromData, openFolderData } from './launch-args'
import { applyLinuxOpenWith, applyWinOpenWith, detectFileManagers, FILE_MANAGER_LABELS, launchTarget, openWithMessage, xdgDataHome, type OpenWithResult } from './open-with'
import { forgeFenster } from './forge-fenster'

/** Serverstatus fuer das Tray-Symbol nachfragen (die Oberflaeche fragt alle 15 s; der Hauptprozess erfaehrt nur Starts/Stopps). */
export const SERVER_POLL_MS = 30_000

let state: BackgroundState = initialBackgroundState()
let win: BrowserWindow | null = null
let tray: Tray | null = null
let attached = false
let quitting = false
let hinted = false
let startupFolder: string | null = null
let pendingFolder: OpenFolderTake = null
let lastMenuKey = ''
let lastDot: TrayDot | null = null
let lastTaskbar: TaskbarState = TASKBAR_OFF
let pendingTimer: ReturnType<typeof setTimeout> | null = null
let lastOpenWith: OpenWithStatus | null = null
let openWithQueue: Promise<unknown> = Promise.resolve()
let removeSink: (() => void) | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
const images = new Map<string, NativeImage>()
const notes = new Set<Notification>() // Referenzen halten (Windows raeumt sie sonst zu frueh ab)

const e2e = (): boolean => !!e2eConfigPath()
const liveWin = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : forgeFenster()[0] ?? null)

/** Nur fuer Tests: Zustand zuruecksetzen. */
export function resetBackgroundForTests(): void {
  removeSink?.()
  removeSink = null
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  if (pendingTimer) clearTimeout(pendingTimer)
  pendingTimer = null
  state = initialBackgroundState()
  win = null
  tray = null
  attached = false
  quitting = false
  hinted = false
  startupFolder = null
  pendingFolder = null
  lastMenuKey = ''
  lastDot = null
  lastTaskbar = TASKBAR_OFF
  lastOpenWith = null
  openWithQueue = Promise.resolve()
  images.clear()
}

// ---------------------------------------------------------------------------
// Single-Instance-Lock und "Mit Forge oeffnen"
// ---------------------------------------------------------------------------

/**
 * Vor app.whenReady() aufrufen (index.ts). false = eine andere Forge-Instanz laeuft schon: sie bekommt den Ordner, diese
 * beendet sich sofort. Nur die gebaute App sperrt - im Entwicklungsstart (electron .) und im E2E-Modus wie bisher.
 */
export function initSingleInstance(): boolean {
  if (e2e()) return true
  const dir = folderFromArgv(process.argv, process.cwd())
  if (app.isPackaged) {
    if (!app.requestSingleInstanceLock(openFolderData(dir))) {
      app.quit()
      return false
    }
    app.on('second-instance', (_e, argv, workingDirectory, data) => {
      const d = folderFromData(data) ?? folderFromArgv(argv, workingDirectory)
      showWindow()
      if (d) queueFolder(d, true)
    })
  }
  startupFolder = dir
  return true
}

/** Ordner pruefen, als Projekt merken und fuer den Renderer bereitlegen (push = laufendes Fenster benachrichtigen). */
export function queueFolder(dir: string, push: boolean): void {
  const c = checkFolder(dir)
  if (c.ok) {
    try { if (!ordnerNein(c.dir)) adoptFolder(c.dir) } catch { /* Projektliste ist nur Komfort */ }
    pendingFolder = { path: c.dir }
  } else pendingFolder = { error: c.error }
  if (push) sendCommand({ kind: 'openFolder' })
}

/** Befehl nur an die lokalen Fenster (nie an den Fernzugriff). */
function sendCommand(cmd: AppCommand): void {
  for (const w of forgeFenster()) w.webContents.send(IPC.APP_COMMAND, cmd)
}

export function showWindow(): void {
  const w = liveWin()
  if (!w) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  update()
}

// ---------------------------------------------------------------------------
// Fenster, Tray, Taskleiste
// ---------------------------------------------------------------------------

/** Nach createWindow() aufrufen (index.ts). spaeter: Symbol und Explorer-Eintrag brauchen etwas Zeit - erst nach dem ersten Bild. */
export function attachBackground(w: BrowserWindow, spaeter: (f: () => void) => void = (f) => f()): void {
  win = w
  if (!attached) {
    attached = true
    app.on('before-quit', () => { quitting = true })
    try { powerMonitor.on('shutdown', () => { quitting = true }) } catch { /* nicht auf jedem System */ }
    removeSink = addSink(onBusEvent)
    if (!e2e()) {
    }
  }
  // Windows: Abmelden/Herunterfahren - Fenster nie verstecken, sonst haelt Forge das Herunterfahren auf
  w.on('session-end', () => { quitting = true })
  w.on('close', (e) => {
    if (quitting || e2e() || !tray || loadSettings().ui.closeToTray !== true) return
    e.preventDefault()
    w.hide()
    hintOnce()
  })
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) w.on(ev as 'show', () => update())
  if (startupFolder) {
    queueFolder(startupFolder, false)
    startupFolder = null
  }
  if (!e2e()) spaeter(() => { applyTray(); void applyOpenWith(); update() })
  update()
}

/** Einstellungen gespeichert (ipc.ts SETTINGS_SET): Tray an/aus, Taskleiste, "Mit Forge oeffnen" sofort anpassen. */
export function backgroundSettingsChanged(): void {
  if (!attached) return
  if (!e2e()) {
    applyTray()
    void applyOpenWith()
  }
  update()
}

function onBusEvent(channel: string, payload: unknown): void {
  if (channel === IPC.RUN_EVENT) {
    const t = (payload as { type?: unknown } | null)?.type
    if ((t === 'token' || t === 'tool_text') && !state.prompt) return // haeufigstes Ereignis: sofort verwerfen
    if (t === 'permission_request' || t === 'tool_result' || t === 'done' || t === 'error') schedulePendingCount()
  } else if (channel === IPC.PERMISSION_RESOLVED || channel === IPC.RUN_LIST_CHANGED) schedulePendingCount()
  const next = reduceBackground(state, channel, payload)
  if (next) {
    state = next
    update()
  }
}

/** Offene Freigaben zaehlt runs.ts genau - erst nach dem Ereignis (der Agent meldet die Anfrage, bevor er sie stellt). */
function schedulePendingCount(): void {
  if (pendingTimer) return
  pendingTimer = setTimeout(() => {
    pendingTimer = null
    let n = 0
    try { n = pendingPermissions().length } catch { /* keine Laeufe */ }
    if (n !== state.pendingPermissions) {
      state = { ...state, pendingPermissions: n }
      update()
    }
  }, 0)
}

let polledAt = 0
/** Server-Stand fuer das Symbol im Infobereich. Nur mit sichtbarem Fenster (alle 30 s), beim Zeigen des Fensters und wenn die Maus ueber dem
 *  Symbol steht - versteckt ruht Forge. Startet keine Hilfsprogramme, solange sich nichts aendert (server.ts peek). */
async function pollServer(): Promise<void> {
  if (!tray || llmBusy()) return
  polledAt = Date.now()
  try {
    state = { ...state, server: await serverManager.peek() }
  } catch { /* naechster Versuch */ }
  update()
}

function update(): void {
  const w = liveWin()
  if (w) {
    const visible = w.isVisible() && !w.isMinimized()
    if (visible !== state.windowVisible) {
      state = { ...state, windowVisible: visible }
      if (visible && attached && Date.now() - polledAt > 5000) void pollServer()
    }
    const poll = visible && !!tray
    if (poll && !pollTimer) {
      pollTimer = setInterval(() => void pollServer(), SERVER_POLL_MS)
      pollTimer.unref?.()
    } else if (!poll && pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }
  renderTray()
  applyTaskbar()
}

function image(key: string, reps: () => { scale: number; png: Buffer }[]): NativeImage {
  let img = images.get(key)
  if (!img) {
    img = nativeImage.createEmpty()
    for (const r of reps()) img.addRepresentation({ scaleFactor: r.scale, buffer: r.png })
    images.set(key, img)
  }
  return img
}
const trayImage = (dot: TrayDot): NativeImage => image(`tray:${dot}`, () => trayIconPngs(process.platform, dot))
const dotImage = (dot: Exclude<TrayDot, 'none'>): NativeImage =>
  image(`dot:${dot}`, () => [16, 32].map((s) => ({ scale: s / 16, png: encodePng(dotIconRgba(s, dot), s, s) })))
const attentionImage = (): NativeImage => image('attention', () => [16, 32].map((s) => ({ scale: s / 16, png: encodePng(attentionIconRgba(s), s, s) })))

function applyTray(): void {
  const want = !e2e() && loadSettings().ui.trayIcon !== false
  if (want && !tray) {
    try {
      tray = new Tray(trayImage(trayDot(state)))
      lastDot = trayDot(state)
      lastMenuKey = ''
      tray.on('click', () => showWindow()) // Windows: Linksklick holt das Fenster nach vorn (Rechtsklick = Menue)
      tray.on('mouse-move', () => { if (Date.now() - polledAt > 10_000) void pollServer() }) // Windows: Stand holen, bevor das Menue aufgeht
      void pollServer()
    } catch (e) {
      console.log(`[tray] Symbol im Infobereich nicht verfügbar: ${(e as Error).message}`)
      tray = null
    }
  } else if (!want && tray) {
    try { tray.destroy() } catch { /* schon weg */ }
    tray = null
    lastMenuKey = ''
    const w = liveWin()
    if (w && !w.isVisible()) showWindow() // ohne Symbol kaeme man an ein verstecktes Fenster nicht mehr heran
  }
}

function menuItem(it: TrayMenuItem): MenuItemConstructorOptions {
  if (it.type === 'separator') return { type: 'separator' }
  return {
    label: it.label.replace(/&/g, '&&'), // & waere sonst ein Tastenkuerzel (z. B. im Titel eines Auftrags)
    enabled: it.enabled,
    ...(it.dot ? { icon: dotImage(it.dot) } : {}),
    ...(it.action ? { click: () => void trayAction(it) } : {})
  }
}

function renderTray(): void {
  if (!tray) return
  const items = trayMenu(state)
  const dot = trayDot(state)
  const tip = trayTooltip(state)
  const key = JSON.stringify([items, tip])
  if (key === lastMenuKey && dot === lastDot) return
  try {
    if (dot !== lastDot) tray.setImage(trayImage(dot))
    lastDot = dot
    if (key !== lastMenuKey) {
      tray.setToolTip(tip)
      // Linux: Aenderungen wirken nur mit erneutem setContextMenu - daher immer das ganze Menue neu setzen
      tray.setContextMenu(Menu.buildFromTemplate(items.map(menuItem)))
      lastMenuKey = key
    }
  } catch (e) {
    console.log(`[tray] Aktualisieren fehlgeschlagen: ${(e as Error).message}`)
  }
}

export async function trayAction(it: Pick<TrayMenuItem, 'action' | 'sessionId'>): Promise<void> {
  switch (it.action) {
    case 'toggleWindow': {
      const w = liveWin()
      if (w && state.windowVisible) {
        w.hide()
        update()
      } else showWindow()
      return
    }
    case 'serverStart':
      return startServerFromTray()
    case 'serverStop':
      try {
        state = { ...state, server: await serverManager.stop() }
      } catch (e) {
        notify('Forge: Server stoppen fehlgeschlagen', (e as Error).message)
      }
      update()
      return
    case 'openRun':
      showWindow()
      if (it.sessionId) sendCommand({ kind: 'openSession', sessionId: it.sessionId })
      return
    case 'quit':
      return quitFromTray()
  }
}

async function startServerFromTray(): Promise<void> {
  if (state.serverBusy) return
  state = { ...state, serverBusy: true }
  update()
  try {
    // GPU-Regel: server.ts startet nie einen zweiten Modellserver (fremder/anderer Server -> Fehlermeldung statt Start)
    const r = await serverManager.start()
    state = { ...state, server: r.status }
    if (r.ok) resetModelsCache()
    else notify('Forge: Modell-Server nicht gestartet', `${r.error.message}${r.error.hint ? ' ' + r.error.hint : ''}`)
  } catch (e) {
    notify('Forge: Modell-Server nicht gestartet', (e as Error).message)
  } finally {
    state = { ...state, serverBusy: false }
    update()
  }
}

async function quitFromTray(): Promise<void> {
  if (anyRunLive()) {
    const r = await dialog.showMessageBox({
      type: 'question', buttons: ['Forge beenden', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Forge beenden?', message: 'Ein Auftrag läuft noch.', detail: 'Beim Beenden wird er abgebrochen. Trotzdem beenden?'
    })
    if (r.response !== 0) return
  }
  quitting = true
  app.quit()
}

function notify(title: string, body: string, silent = false): void {
  try {
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent })
    notes.add(n)
    n.on('click', () => showWindow())
    n.on('close', () => notes.delete(n))
    n.show()
  } catch { /* nur Komfort */ }
}

/** Einmal je Start: Hinweis, dass Forge im Infobereich weiterlaeuft (nur mit eingeschalteten Benachrichtigungen). */
function hintOnce(): void {
  if (hinted) return
  hinted = true
  if (loadSettings().ui.notifications === false) return
  notify('Forge läuft im Hintergrund weiter', 'Klick auf das Forge-Symbol im Infobereich holt das Fenster zurück. Ganz beenden: Rechtsklick auf das Symbol → „Forge beenden“.', true)
}

function applyTaskbar(): void {
  const w = liveWin()
  if (!w) return
  const next = taskbarModel(state, process.platform, loadSettings().ui.taskbarProgress !== false)
  if (sameTaskbar(next, lastTaskbar)) return
  const prev = lastTaskbar
  lastTaskbar = next
  try {
    if (process.platform === 'win32') {
      w.setProgressBar(next.progress, { mode: next.mode })
      if (next.overlay !== prev.overlay) w.setOverlayIcon(next.overlay ? attentionImage() : null, next.overlay ? 'Forge wartet auf deine Erlaubnis' : '')
    } else {
      w.setProgressBar(next.progress) // Linux: Docks mit LauncherEntry (Ubuntu-Dock, KDE); unbestimmt gibt es dort nicht
      if (process.platform === 'linux' && next.badge !== prev.badge) app.setBadgeCount(next.badge)
    }
  } catch { /* Taskleiste ist nur Anzeige */ }
}

// ---------------------------------------------------------------------------
// "Mit Forge oeffnen" eintragen/entfernen
// ---------------------------------------------------------------------------

/** Nacheinander (nie zwei reg.exe-Folgen bzw. Schreibvorgaenge gleichzeitig). */
export function applyOpenWith(): Promise<OpenWithStatus> {
  const run = openWithQueue.then(doOpenWith, doOpenWith)
  openWithQueue = run.catch(() => undefined)
  return run
}

async function doOpenWith(): Promise<OpenWithStatus> {
  const platform = process.platform
  const enabled = loadSettings().ui.openWithForge === true
  const target = launchTarget({
    platform, packaged: app.isPackaged, execPath: process.execPath, env: process.env,
    noSandbox: app.commandLine.hasSwitch('no-sandbox') || process.argv.includes('--no-sandbox')
  })
  let result: OpenWithResult = 'skipped'
  let targets: string[] = []
  let extra = ''
  try {
    if (platform === 'win32') {
      // Ausgeschaltet wird auch ohne Ziel (Entwicklungsstart) aufgeraeumt - die Einstellung gilt fuer alle Starts
      if (target || !enabled) result = await applyWinOpenWith({ enabled, target })
      if (result === 'written' || result === 'unchanged') targets = ['Explorer']
    } else if (platform === 'linux') {
      const home = homedir()
      const fms = enabled ? detectFileManagers(process.env, home) : []
      if (enabled && target && !fms.length) extra = 'kein unterstützter Dateimanager gefunden (Dateien/Nautilus, Dolphin, Nemo).'
      if (target || !enabled) {
        const r = applyLinuxOpenWith({ enabled, target, dataHome: xdgDataHome(process.env, home), fileManagers: fms })
        result = r.result
        targets = r.targets.map((f) => FILE_MANAGER_LABELS[f])
        if (r.foreign.length) extra = ` Nicht überschrieben (eigene Datei gleichen Namens): ${r.foreign.join(', ')}`
      }
    }
  } catch {
    result = 'error'
  }
  if (result === 'written' || result === 'removed' || result === 'error') console.log(`[mit-forge-oeffnen] ${result}${targets.length ? ': ' + targets.join(', ') : ''}`)
  lastOpenWith = {
    platform,
    available: target !== null && (platform === 'win32' || platform === 'linux'),
    enabled,
    installed: result === 'written' || result === 'unchanged',
    targets,
    message: openWithMessage(platform, result, targets, extra, enabled)
  }
  return lastOpenWith
}

export function registerBackgroundIpc(): void {
  // Ordner aus "Mit Forge oeffnen" einmalig abholen (Renderer nach dem Start bzw. nach APP_COMMAND openFolder)
  ipcMain.handle(IPC.APP_TAKE_OPEN_FOLDER, () => {
    const p = pendingFolder
    pendingFolder = null
    return p
  })
  ipcMain.handle(IPC.OPEN_WITH_STATUS, async (): Promise<OpenWithStatus> => {
    await openWithQueue
    if (lastOpenWith) return lastOpenWith
    const enabled = loadSettings().ui.openWithForge === true
    return { platform: process.platform, available: false, enabled, installed: false, targets: [], message: 'Wird beim nächsten Start von Forge eingetragen bzw. geprüft.' }
  })
}
