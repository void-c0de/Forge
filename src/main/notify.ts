// Welle 7 (Agent SYS-D): Benachrichtigungen (Electron Notification + flashFrame, nur wenn Fenster nicht fokussiert),
// Fenstergroesse/-position merken (<dataDir>/window.json), IPC NOTIFY_TEST. Wird von runs.ts bei done/permission_request aufgerufen.
import { app, BrowserWindow, ipcMain, Notification, screen } from 'electron'
import type { Rectangle } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { dataDir, loadSettings, writeJsonAtomic } from './settings'
import { forgeFenster } from './forge-fenster'
import type { AppCommand } from '../core/types'
import { zwischenKennung, zwischenTakt, zwischenText } from '../core/mitteilung'

// ---------------------------------------------------------------------------
// Benachrichtigung
// ---------------------------------------------------------------------------

// Referenzen halten: sonst raeumt der Muellsammler eine Benachrichtigung ab, bevor der Klick ankommt (Windows).
const live = new Set<Notification>()

function firstWindow(): BrowserWindow | null {
  return forgeFenster()[0] ?? null
}

function focusWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Taskleisten-Blinken starten und bei der naechsten Fokussierung wieder beenden. */
function flashUntilFocus(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.flashFrame(true)
  win.once('focus', () => {
    if (!win.isDestroyed()) win.flashFrame(false)
  })
}

/** Zeigt die Benachrichtigung; liefert true, wenn sie angezeigt wurde. silent = ohne System-Ton (Welle 18: eigener leiser Ton).
 *  sessionId (Welle 79): der Klick oeffnet auch gleich diesen Chat. */
function show(title: string, body: string, win: BrowserWindow | null, silent = false, sessionId?: string): boolean {
  return !!erzeuge(title, body, win, silent, sessionId)
}

/** Wie show, liefert aber die Mitteilung selbst (zum spaeteren Schliessen) oder null. kennung (Welle 91): gleiche Kennung = ersetzt die vorige. */
function erzeuge(title: string, body: string, win: BrowserWindow | null, silent: boolean, sessionId?: string, kennung?: string): Notification | null {
  try {
    if (!Notification.isSupported()) return null
    const n = new Notification({ title, body, silent, ...(kennung && process.platform !== 'linux' ? { id: kennung, groupId: ZW_GRUPPE } : {}) })
    live.add(n)
    n.on('click', () => {
      const w = win && !win.isDestroyed() ? win : firstWindow() // das Fenster von damals kann laengst zu sein
      focusWindow(w)
      if (sessionId && w && !w.isDestroyed()) w.webContents.send(IPC.APP_COMMAND, { kind: 'openSession', sessionId } satisfies AppCommand)
    })
    n.on('close', () => live.delete(n))
    n.on('failed', () => live.delete(n))
    n.show()
    return n
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Welle 91: Zwischenstand - der Satz, den das Modell zwischen seinen Schritten schreibt
// ---------------------------------------------------------------------------

const ZW_GRUPPE = 'forge-zwischenstand'
/** Je Chat: die sichtbare Mitteilung, wann sie kam, und der neueste Satz, der noch auf seinen Takt wartet. */
interface Zwischen { n: Notification | null; zuletzt: number; wartet: { title: string; body: string } | null; timer: ReturnType<typeof setTimeout> | null }
const zwischen = new Map<string, Zwischen>()
let fokusHoert = false

/** Der Zwischenstand dieses Chats verschwindet (fertig, wartet auf dich, Fehler) und ein wartender Satz wird verworfen. */
function zwischenWeg(sessionId: string): void {
  const z = zwischen.get(sessionId)
  if (!z) return
  zwischen.delete(sessionId)
  if (z.timer) clearTimeout(z.timer)
  schliesse(z.n, sessionId)
}

function schliesse(n: Notification | null, sessionId: string): void {
  try { if (n) { live.delete(n); n.close() } } catch { /* schon zu */ }
  // Windows/macOS: auch aus der Mitteilungszentrale nehmen (dort bleibt sie sonst liegen)
  try { if (n && process.platform !== 'linux' && typeof Notification.remove === 'function') Notification.remove(zwischenKennung(sessionId)) } catch { /* nur Komfort */ }
}

/** Holt der Benutzer Forge nach vorn, sieht er den Stand im Chat: alle Zwischenstaende verschwinden. Einmal anmelden, kein Zeitgeber. */
function fokusBeachten(): void {
  if (fokusHoert) return
  fokusHoert = true
  try {
    app.on('browser-window-focus', (_e, win) => {
      try { if (forgeFenster().includes(win)) for (const id of [...zwischen.keys()]) zwischenWeg(id) } catch { /* nur Komfort */ }
    })
    // Forge wird beendet: ein Zwischenstand, den niemand mehr abloest, bliebe in der Mitteilungszentrale liegen
    app.on('before-quit', () => {
      try { for (const id of [...zwischen.keys()]) zwischenWeg(id) } catch { /* nur Komfort */ }
    })
  } catch { /* Test ohne App */ }
}

const zwischenAn = (): boolean => { const ui = loadSettings().ui; return !!ui.notifications && ui.notifyProgress !== false }
const zwischenErlaubt = (): boolean => {
  if (!zwischenAn()) return false
  const wins = forgeFenster()
  return wins.length > 0 && !wins.some((w) => w.isFocused()) // Du schaust ja schon hin
}

function zwischenZeigen(sessionId: string, z: Zwischen, m: { title: string; body: string }): void {
  schliesse(z.n, sessionId) // die vorige weicht: je Chat steht nur eine da
  z.wartet = null
  z.zuletzt = Date.now()
  // ohne Ton und ohne Blinken der Taskleiste: ein Zwischenstand soll nur da sein, nicht rufen
  z.n = erzeuge(m.title, m.body, forgeFenster()[0] ?? null, true, sessionId, zwischenKennung(sessionId))
  fokusBeachten()
}

function zwischenstand(title: string, roh: string, sessionId: string): void {
  if (!zwischenAn()) { zwischenWeg(sessionId); return } // mitten im Lauf ausgeschaltet: was noch dasteht oder wartet, geht mit
  if (!zwischenErlaubt()) return
  const body = zwischenText(roh)
  if (!body) return
  let z = zwischen.get(sessionId)
  if (!z) zwischen.set(sessionId, (z = { n: null, zuletzt: 0, wartet: null, timer: null }))
  const takt = zwischenTakt(z.zuletzt, Date.now())
  if (takt.jetzt) { zwischenZeigen(sessionId, z, { title, body }); return }
  // Zu dicht: der neueste Satz zaehlt. EIN einmaliger Zeitgeber bis zum Ende des Abstands, kein dauernder
  z.wartet = { title, body }
  if (z.timer) return
  const ich = z
  z.timer = setTimeout(() => {
    ich.timer = null
    try {
      const m = ich.wartet
      if (!m || zwischen.get(sessionId) !== ich) return // inzwischen fertig oder Forge ist vorn
      if (zwischenErlaubt()) zwischenZeigen(sessionId, ich, m)
      else ich.wartet = null
    } catch { /* nur Komfort */ }
  }, takt.warteMs)
  z.timer.unref?.() // haelt Forge beim Beenden nicht auf
}

/**
 * kind 'zwischen' (Welle 91): body ist der rohe Text der Modell-Antwort, er wird hier aufbereitet. 'ruhe': nur den Zwischenstand
 * dieses Chats wegnehmen (Lauf mit Fehler zu Ende). Jede andere Meldung zu einem Chat nimmt seinen Zwischenstand mit weg.
 */
export function notifyRunEvent(kind: 'done' | 'permission' | 'error' | 'zwischen' | 'ruhe', title: string, body: string, sessionId?: string): void {
  try {
    if (kind === 'zwischen') { if (sessionId) zwischenstand(title, body, sessionId); return }
    if (sessionId) zwischenWeg(sessionId)
    if (kind === 'ruhe') return
    const ui = loadSettings().ui
    if (!ui.notifications) return
    const wins = forgeFenster()
    if (wins.length === 0 || wins.some((w) => w.isFocused())) return // Du schaust ja schon hin
    const win = wins[0]
    flashUntilFocus(win)
    // Welle 18 (Paket D): spielt Forge beim Fertigwerden seinen eigenen leisen Ton, kommt die Meldung ohne zweiten System-Ton
    show(title, body, win, kind === 'done' && ui.doneSound === true, sessionId)
  } catch {
    /* Benachrichtigung ist nur ein Komfort, darf nie einen Lauf stoeren */
  }
}

/** Ein Handy moechte sich koppeln: immer melden (auch mit abgeschalteten Meldungen zu Auftraegen), ausser Forge ist vorn. */
export function notifyKopplung(title: string, body: string): void {
  try {
    const wins = forgeFenster()
    if (wins.some((w) => w.isFocused())) return
    if (wins[0]) flashUntilFocus(wins[0])
    show(title, body, wins[0] ?? null)
  } catch { /* der Dialog in Forge steht trotzdem da */ }
}

// ---------------------------------------------------------------------------
// Fenster merken
// ---------------------------------------------------------------------------

export interface SavedWindow {
  bounds: { x: number; y: number; width: number; height: number }
  maximized: boolean
}

const MIN_VISIBLE_W = 100
const MIN_VISIBLE_H = 50

/** Liest und prueft window.json (Zahlen, Mindestgroesse). Ungueltig = null. */
export function parseSavedWindow(raw: unknown): SavedWindow | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { bounds?: Record<string, unknown>; maximized?: unknown }
  const b = r.bounds
  if (!b || typeof b !== 'object') return null
  const { x, y, width, height } = b as Record<string, unknown>
  const nums = [x, y, width, height]
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const [bx, by, bw, bh] = nums as number[]
  if (bw < 400 || bh < 300 || bw > 20000 || bh > 20000) return null
  return { bounds: { x: Math.round(bx), y: Math.round(by), width: Math.round(bw), height: Math.round(bh) }, maximized: r.maximized === true }
}

/** Ist das Fenster auf mindestens einem Bildschirm (Arbeitsbereich) deutlich sichtbar? Verhindert "Fenster ausserhalb" nach Monitorwechsel. */
export function isVisibleOnAnyDisplay(b: SavedWindow['bounds'], workAreas: Rectangle[]): boolean {
  return workAreas.some((a) => {
    const w = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x)
    const h = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y)
    return w >= MIN_VISIBLE_W && h >= MIN_VISIBLE_H
  })
}

const windowFile = (): string => join(dataDir(), 'window.json')

function readSaved(): SavedWindow | null {
  try {
    const p = windowFile()
    if (!existsSync(p)) return null
    return parseSavedWindow(JSON.parse(readFileSync(p, 'utf8')))
  } catch {
    return null
  }
}

function saveNow(win: BrowserWindow): void {
  try {
    if (win.isDestroyed() || !loadSettings().ui.rememberWindow) return
    if (win.isMinimized() || win.isFullScreen()) return // keine sinnvollen Werte
    const b = win.getNormalBounds() // bei maximiertem Fenster: die Groesse davor
    const data: SavedWindow = { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: win.isMaximized() }
    writeJsonAtomic(windowFile(), data)
  } catch {
    /* ignorieren: Fensterposition ist nur Komfort */
  }
}

export function restoreWindowBounds(win: BrowserWindow): void {
  try {
    if (loadSettings().ui.rememberWindow) {
      const saved = readSaved()
      if (saved) {
        const areas = screen.getAllDisplays().map((d) => d.workArea)
        if (isVisibleOnAnyDisplay(saved.bounds, areas)) {
          win.setBounds(saved.bounds)
          if (saved.maximized) win.maximize()
        }
      }
    }
  } catch {
    /* Standardgroesse bleibt */
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  const later = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => saveNow(win), 500)
  }
  win.on('resize', later)
  win.on('move', later)
  win.on('maximize', later)
  win.on('unmaximize', later)
  win.on('close', () => {
    if (timer) clearTimeout(timer)
    saveNow(win)
  })
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export function registerNotifyIpc(): void {
  // Test aus den Einstellungen: zeigt immer eine Meldung (auch wenn das Fenster aktiv ist), ohne Blinken.
  ipcMain.handle(IPC.NOTIFY_TEST, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? firstWindow()
    return show('Forge: Testmeldung', 'So meldet sich Forge, wenn ein Auftrag fertig ist oder eine Erlaubnis braucht.', win)
  })
}

