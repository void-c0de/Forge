// Electron main process: Fenster, App-Lifecycle, IPC-Registrierung
import { sharedLspManager, stopSharedLsp } from '../core/lsp/manager'
import { stopSharedMcp } from '../core/mcp/manager'
import { bgTaskManager } from './bg-tasks-wire'
import { app, BrowserWindow, shell, session } from 'electron'
import { flushCompileCache } from 'node:module'
import { join } from 'node:path'
import { loadLlmTransport } from '../core/llm/openai-client'
import { WIN_APP_ID } from '../core/mitteilung'
import { eigeneLage, installationMerken, probeBeimBeenden } from './installation'
import { registerIpc, wireWindowEvents } from './ipc'
import { keepAwakeShutdown, programmeSuchen, serverManager } from './services'
import { ensureSearxng, logSearxng } from './searxng'
import { loadSettings, dataDir } from './settings'
import { restoreWindowBounds } from './notify'
import { saveChatSlotOnQuit, shutdownRuns, startKeepWarm } from './runs'
import { scheduleLearnOnStart } from './learn'
import { scheduleModellStart } from './modell-start'
import { flushSessions } from './sessions'
import { sichereGemerktes } from './gemerkt'
import { applyRemote, remoteServer } from './remote-wire'
import { describeChoice, pickIgpuRenderNode, readRenderOnIgpu, renderNodeForDriPrime, userRenderNodeOverride } from './gpu'
import { applyE2eSettings, e2eConfigPath, runE2e } from './e2e'
import { allowAppNavigation } from './nav-guard'
import { startUpdater, updater } from './updater-wire'
import { applyWinGpuChoice } from './gpu-win-wire'
import { applyBlinkFeatures, readUiFlag } from './blink'
import { applyWindowLook } from './look'
import { eigenesFenster } from './bus'
import { bewacheVorschau, keineFremdenWebviews, meldeSchemaAn } from './preview-guard'
import { meldeAusSeite, vorschauRuht } from './preview-wire'
import { attachBackground, initSingleInstance } from './background-wire'
import { forgeFenster, raeumeNebenfenster } from './forge-fenster'
import { bewacheMikrofon, spracheBeenden } from './sprache-wire'
// Fenster-Icon fuer Linux (Taskleiste/Alt-Tab unter X11 und Wayland). Windows nimmt das Icon der Forge.exe.
import { symboleAuffrischen } from './symbol-auffrischen'
import forgeIcon from '../../build/icon.png?asset'
const here = import.meta.dirname
// Welle 34: erzeugte Sprachserver-Konfiguration (clangd compile_commands.json) nur im Forge-Datenordner, nie im Projekt
sharedLspManager().setDataDir(() => dataDir())

let quitting = false
/** Seit wann die Seite im Fenster steht (Welle 81, kleiner Patch auf Probe); 0 = noch nicht. */
let geladenAm = 0

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: applyWindowLook(), // Welle 74: gleicher Ton wie die Oberflaeche, kein Farbsprung beim Start
    autoHideMenuBar: true,
    // Rahmenlos (PLAN-W2 3.1): die UI zeichnet Titelleiste und Fensterknoepfe selbst (TitleBar.tsx).
    frame: false,
    titleBarStyle: 'hidden',
    title: 'Forge',
    ...(process.platform === 'linux' ? { icon: forgeIcon } : {}),
    webPreferences: {
      preload: join(here, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // Welle 74: Vorschau der gebauten Webseite - was darin erlaubt ist, bestimmt preview-guard.ts
      // Rechtschreibpruefung aus: Chromium laedt die Woerterbuecher sonst von einem Google-Server (CLAUDE.md Regel 5: keine Anfrage hinaus)
      spellcheck: false,
      // Verdecktes oder minimiertes Fenster: Chromium haelt Bilder an und bremst Timer; Forge selbst zeichnet dann auch nichts (lib/takt.ts)
      backgroundThrottling: true
    }
  })
  eigenesFenster(win.webContents) // nur dieses Fenster darf die Kanaele rufen (bus.ts)
  // Externe http(s)-Links (z. B. aus Markdown) im Standardbrowser oeffnen, nie als neues Electron-Fenster.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Welle 14 Teil 3: eine ins Fenster gezogene Datei (ausserhalb des Eingabefelds) nie als Seite oeffnen - Forge bliebe sonst weg
  win.webContents.on('will-navigate', (e, url) => {
    if (!allowAppNavigation(url, win.webContents.getURL())) e.preventDefault()
  })
  win.once('closed', () => raeumeNebenfenster(win)) // die Webseite fuers Handy hielte Forge sonst ohne Fenster am Leben
  win.on('session-end', () => { flushSessions(); sichereGemerktes() }) // Welle 72: Windows faehrt herunter bzw. meldet ab - Chats jetzt sichern
  bewacheVorschau(win, meldeAusSeite, vorschauRuht)
  wireWindowEvents(win)
  restoreWindowBounds(win) // Welle 7 (SYS-D): Groesse/Position merken
  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(here, '../renderer/index.html'))
  }
  return win
}

meldeSchemaAn() // Welle 74: forge-seite:// (HTML-Dateien des Projekts in der Vorschau) - geht nur vor app.whenReady()
keineFremdenWebviews()

// Linux: Desktop-Datei fuer Wayland/GNOME (App-ID = forge, passt zu forge.desktop aus dem AppImage/deb).
if (process.platform === 'linux') app.setDesktopName('forge.desktop')
// Welle 91, Windows: Mitteilungen gehoeren zur Verknuepfung im Startmenue (Name und Symbol „Forge“), wenn Forge dieselbe Kennung traegt
// wie sie. Nur das installierte Forge hat diese Verknuepfung - die einzelne Forge.exe (portable) und der Entwicklungsstart bleiben wie bisher.
if (process.platform === 'win32' && app.isPackaged && !process.env['PORTABLE_EXECUTABLE_FILE']) app.setAppUserModelId(WIN_APP_ID)

// E2E-Modus (nur Tests): eigener Datenordner, damit echte Einstellungen/Sitzungen unberuehrt bleiben.
if (e2eConfigPath() && process.env['FORGE_E2E_DATA']) {
  app.setPath('appData', process.env['FORGE_E2E_DATA'])
}

// Welle 18 (Paket D): nur eine Forge-Instanz (gebaute App). Ein zweiter Start - z. B. "Mit Forge öffnen" im Explorer bzw.
// Dateimanager - reicht seinen Ordner an das offene Fenster weiter und beendet sich gleich wieder.
const primary = initSingleInstance()

// Linux: Oberflaeche auf der iGPU rendern (dGPU-VRAM bleibt dem Modell). Muss vor app.whenReady() passieren.
// Reihenfolge: eigenes --render-node-override des Benutzers > DRI_PRIME (Electron beachtet es nicht, unter Wayland nimmt
// Chromium sonst die Karte des Monitors) > eigene iGPU-Wahl (ui.renderOnIgpu).
if (process.platform === 'linux' && !e2eConfigPath()) {
  try {
    const base = join(app.getPath('appData'), 'Forge')
    const own = userRenderNodeOverride(process.argv)
    const dri = process.env['DRI_PRIME']
    if (own) console.log(`[gpu] --render-node-override=${own} beim Start angegeben - keine eigene Wahl`)
    else if (dri) {
      const r = renderNodeForDriPrime(dri)
      if (r) {
        app.commandLine.appendSwitch('render-node-override', r.node)
        console.log(`[gpu] DRI_PRIME=${dri} -> Oberflaeche rendert auf ${r.node} (${r.how})`)
      } else console.log(`[gpu] DRI_PRIME=${dri} keinem Render-Knoten zuordenbar - Standard-Rendering (Karte des Monitors)`)
    } else if (!readRenderOnIgpu(base)) console.log('[gpu] iGPU-Rendern ausgeschaltet (ui.renderOnIgpu)')
    else {
      const c = pickIgpuRenderNode()
      if (c) {
        app.commandLine.appendSwitch('render-node-override', c.node)
        console.log(`[gpu] ${describeChoice(c)}`)
      } else console.log('[gpu] keine Prozessor-Grafik neben einer zweiten Karte erkannt - Standard-Rendering')
    }
  } catch (e) {
    console.log(`[gpu] iGPU-Wahl fehlgeschlagen: ${(e as Error).message}`)
  }
}

// Welle 18: Mittelklick-Schnellscrollen (Chromium, Windows und Linux) - vor app.whenReady(); vorhandene enable-blink-features
// bleiben erhalten (zusammengefuehrt). Greift der Schalter nicht, scrollt der Renderer selbst (lib/autoscroll.ts).
try {
  applyBlinkFeatures(app.commandLine, join(app.getPath('appData'), 'Forge'))
} catch (e) {
  console.log(`[ui] Mittelklick-Scrollen nicht eingeschaltet: ${(e as Error).message}`)
}

// Welle 74: „Grafikkarte schonen“ (Einstellungen, Standard aus): das Fenster zeichnet der Prozessor, Forge belegt keinen Grafikspeicher.
// Nur vor app.whenReady() moeglich - darum erst nach einem Neustart. Weitere Schalter bringen nichts: --force-gpu-mem-available-mb aendert am
// Kachelspeicher nichts, --enable-low-end-device-mode halbiert ihn, zeichnet aber mit 16 Bit Farbe und deckelt den Arbeitsspeicher der Seite.
try {
  if (readUiFlag(join(app.getPath('appData'), 'Forge'), 'grafikSchonen', false)) {
    app.disableHardwareAcceleration()
    console.log('[gpu] „Grafikkarte schonen“ ist an - die Oberflaeche zeichnet der Prozessor')
  }
} catch (e) {
  console.log(`[gpu] „Grafikkarte schonen“ nicht gelesen: ${(e as Error).message}`)
}

/**
 * Welle 74: alles, was fuer das erste bedienbare Fenster nicht noetig ist - erst, wenn die Seite steht und kurz Ruhe war. Jeder Schritt in
 * einem eigenen Durchgang, damit Klicks dazwischen sofort ankommen.
 */
const AFTER_START_MS = 400
function afterStart(win: BrowserWindow): void {
  const e2e = !!e2eConfigPath()
  const steps: (() => unknown)[] = []
  attachBackground(win, (f) => steps.push(f)) // Welle 18: Infobereich, Taskleiste, "Mit Forge öffnen"
  steps.push(
    () => loadLlmTransport(),
    // SearXNG auch dann mitstarten, wenn llama-swap schon von aussen laeuft (afterStart greift nur beim eigenen Serverstart).
    async () => {
      if (!e2e) await programmeSuchen()
      const web = loadSettings().web
      logSearxng('beim Start: ', await ensureSearxng(web.searxngUrl, web))
    },
    ...(e2e ? [] : [
      () => applyRemote(), // Fernzugriff (Android-App), nur wenn eingeschaltet
      () => scheduleLearnOnStart(), // Welle 11: Lernordner nach 15 s im Hintergrund
      () => scheduleModellStart(), // Welle 74: Einstellung „Modell beim Start laden“
      () => startKeepWarm(), // Welle 30 Punkt 4: Modell warm halten (nur mit Einstellung, Standard aus)
      () => startUpdater(), // Welle 15: Update-Pruefung (nur mit Schalter an; sonst keine Anfrage)
      () => applyWinGpuChoice(), // Welle 16: Windows - Forge.exe auf "Energiesparen" (iGPU), nur gepackt
      () => { if (process.platform === 'win32') installationMerken(eigeneLage(app.getPath('appData'), app.isPackaged), true) }, // die feste Installation laeuft
      () => symboleAuffrischen({ platform: process.platform, packaged: app.isPackaged, datei: join(app.getPath('userData'), 'logo-stand.txt') }), // Welle 77: neues Logo auch in der Taskleiste
      () => flushCompileCache()
    ])
  )
  const next = (): void => {
    const step = steps.shift()
    if (!step || quitting) return
    try { void Promise.resolve(step()).catch(() => undefined) } catch (e) { console.log(`[start] ${(e as Error).message}`) }
    setTimeout(next, 30)
  }
  let begun = false
  const begin = (): void => { if (!begun) { begun = true; setTimeout(next, e2e ? 0 : AFTER_START_MS) } }
  win.webContents.once('did-finish-load', () => { geladenAm = Date.now() })
  win.webContents.once('did-finish-load', begin)
  win.webContents.once('did-fail-load', begin)
  setTimeout(begin, 10_000).unref?.() // die Seite haengt: trotzdem weiter
}

app.whenReady().then(() => {
  if (!primary) return // zweite Instanz: Ordner ist weitergereicht, app.quit() laeuft schon
  // Ohne Sprachen gibt es nichts zu laden: „aus“ allein genuegt nicht, Chromium holte beim ersten Start trotzdem das englische Woerterbuch
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.setSpellCheckerEnabled(false) // gilt auch fuer Vorschau und Pruef-Fenster (siehe spellcheck in createWindow)
  bewacheMikrofon(session.defaultSession) // Welle 96: ans Mikrofon darf nur die Oberflaeche selbst, nur Ton
  if (e2eConfigPath()) applyE2eSettings()
  registerIpc()
  const win = createWindow()
  afterStart(win)
  if (e2eConfigPath()) win.webContents.once('did-finish-load', () => void runE2e(win))
  app.on('activate', () => {
    if (forgeFenster().length === 0) createWindow()
  })
  // Fehler hier: Sonst liefe Forge unsichtbar weiter und liesse sich auch nicht noch einmal starten. So zeigt Electron den Fehler, und bei
  // einem kleinen Patch auf Probe endet Forge, damit die vorige Fassung zurueckkommt (Welle 81).
}).catch((e: unknown) => setImmediate(() => { throw e }))

app.on('before-quit', (e) => {
  probeBeimBeenden(geladenAm)
  // Welle 39 Punkt 4: KV-Cache des zuletzt aktiven Chats sichern (nur mit --slot-save-path und Einstellung an; vor dem Beenden der Laeufe)
  const slotSave = quitting ? null : saveChatSlotOnQuit()
  updater.stop()
  bgTaskManager.beenden() // Welle 74: Laufendes ehrlich als unterbrochen merken - abgebrochen wird es gleich in shutdownRuns
  shutdownRuns()
  flushSessions() // Welle 72: Chats sichern; was der abgebrochene Auftrag noch meldet, sichert will-quit
  void stopSharedLsp() // Welle 33 B3: Sprachserver beenden
  void stopSharedMcp() // Welle 43: MCP-Server beenden
  void remoteServer.stop()
  spracheBeenden() // Welle 96: Arbeiter der Spracherkennung endet mit Forge
  keepAwakeShutdown()
  // Von Forge gestarteten llama-swap stoppen (nur wenn gewuenscht), dann wirklich beenden.
  if (!quitting && (slotSave || serverManager.managedPid !== null)) {
    quitting = true
    e.preventDefault()
    void (slotSave ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => (serverManager.managedPid !== null ? serverManager.shutdown() : undefined))
      .finally(() => app.quit())
  }
})

app.on('will-quit', () => flushSessions())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
