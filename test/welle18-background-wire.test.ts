// Welle 18 (Paket D): Electron-Teil (src/main/background-wire.ts) mit Attrappen fuer Electron, Server-Manager und Laeufe -
// Schliessen in den Infobereich, Tray-Menue (Server, Auftrag, Freigabe, Beenden), Taskleiste (Linux und Windows),
// Single-Instance-Lock mit "Mit Forge öffnen" (Startargument und zweite Instanz), Status des Dateimanager-Eintrags.
// Nur erfundene Ordner (Temp-Ordner mit Leerzeichen/Umlauten), kein echtes Tray, keine echte Registry.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => {
  const s = {
    settings: { ui: {} as Record<string, unknown> },
    e2e: undefined as string | undefined,
    packaged: false,
    lockResult: true,
    lockData: [] as unknown[],
    appHandlers: {} as Record<string, ((...a: unknown[]) => void)[]>,
    ipc: new Map<string, (...a: unknown[]) => unknown>(),
    trays: [] as InstanceType<typeof FakeTray>[],
    notifications: [] as { title: string; body: string; silent?: boolean }[],
    quits: 0,
    badge: [] as number[],
    windows: [] as unknown[],
    server: { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null } as Record<string, unknown>,
    startResult: { ok: true, status: { state: 'running', managedByForge: true } } as Record<string, unknown>,
    peeks: 0,
    starts: 0,
    stops: 0,
    resets: 0,
    projects: [] as string[],
    pending: 0,
    busy: false,
    dialogResponse: 1,
    dialogs: 0
  }
  class FakeTray {
    image: unknown
    tooltip = ''
    template: { label?: string; type?: string; enabled?: boolean; icon?: unknown; click?: () => void }[] = []
    handlers: Record<string, () => void> = {}
    destroyed = false
    constructor(img: unknown) {
      this.image = img
      s.trays.push(this)
    }
    setImage(img: unknown): void { this.image = img }
    setToolTip(t: string): void { this.tooltip = t }
    setContextMenu(m: { template: FakeTray['template'] }): void { this.template = m.template }
    on(ev: string, fn: () => void): void { this.handlers[ev] = fn }
    destroy(): void { this.destroyed = true }
  }
  class FakeNotification {
    static isSupported(): boolean { return true }
    constructor(private o: { title: string; body: string; silent?: boolean }) {}
    on(): this { return this }
    show(): void { s.notifications.push(this.o) }
  }
  return { s, FakeTray, FakeNotification }
})

vi.mock('electron', () => ({
  app: {
    get isPackaged() { return h.s.packaged },
    on: (ev: string, fn: (...a: unknown[]) => void) => { (h.s.appHandlers[ev] ??= []).push(fn) },
    quit: () => { h.s.quits++ },
    requestSingleInstanceLock: (data: unknown) => { h.s.lockData.push(data); return h.s.lockResult },
    setBadgeCount: (n: number) => { h.s.badge.push(n); return true },
    commandLine: { hasSwitch: () => false }
  },
  BrowserWindow: { getAllWindows: () => h.s.windows },
  dialog: { showMessageBox: async () => { h.s.dialogs++; return { response: h.s.dialogResponse } } },
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => h.s.ipc.set(ch, fn) },
  Menu: { buildFromTemplate: (template: unknown[]) => ({ template }) },
  nativeImage: { createEmpty: () => ({ reps: [] as unknown[], addRepresentation(r: unknown) { this.reps.push(r) } }) },
  Notification: h.FakeNotification,
  powerMonitor: { on: () => undefined },
  Tray: h.FakeTray
}))
vi.mock('../src/main/settings', () => ({ loadSettings: () => h.s.settings, dataDir: () => '/tmp/forge-erfunden-daten', readOnlyDataDir: () => null }))
vi.mock('../src/main/services', () => ({
  serverManager: {
    status: async () => h.s.server,
    peek: async () => { h.s.peeks++; return h.s.server }, // Welle 74: ohne Hilfsprogramme
    start: async () => { h.s.starts++; return h.s.startResult },
    stop: async () => { h.s.stops++; return { ...h.s.server, state: 'stopped' } }
  }
}))
vi.mock('../src/main/runs', () => ({ anyRunLive: () => h.s.busy, pendingPermissions: () => Array.from({ length: h.s.pending }, () => ({ runId: 'r1', call: {} })) }))
vi.mock('../src/main/models', () => ({ resetModelsCache: () => { h.s.resets++ } }))
vi.mock('../src/main/sessions', () => ({ onChatWeg: () => () => undefined, workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', adoptFolder: (p: string) => { h.s.projects.push(p); return p } })) // Wunsch QoL: adoptFolder statt rememberProject
vi.mock('../src/main/e2e', () => ({ e2eConfigPath: () => h.s.e2e }))

import { IPC } from '../src/core/ipc-channels'
import { emitToSinks } from '../src/main/bus'
import {
  applyOpenWith, attachBackground, backgroundSettingsChanged, initSingleInstance, registerBackgroundIpc, resetBackgroundForTests
} from '../src/main/background-wire'
import { OPEN_FOLDER_FLAG } from '../src/main/launch-args'
import { LINUX_MARKER } from '../src/main/open-with'
import { notifyRunEvent } from '../src/main/notify'

class FakeWin extends EventEmitter {
  visible = true
  minimized = false
  focused = false
  progress: { v: number; o?: unknown }[] = []
  overlays: { img: unknown; d: string }[] = []
  sent: { ch: string; payload: unknown }[] = []
  webContents = { send: (ch: string, payload: unknown) => { this.sent.push({ ch, payload }) } }
  isVisible(): boolean { return this.visible }
  isMinimized(): boolean { return this.minimized }
  isDestroyed(): boolean { return false }
  hide(): void { this.visible = false; this.emit('hide') }
  show(): void { this.visible = true; this.emit('show') }
  focus(): void { this.focused = true }
  restore(): void { this.minimized = false; this.emit('restore') }
  setProgressBar(v: number, o?: unknown): void { this.progress.push({ v, o }) }
  setOverlayIcon(img: unknown, d: string): void { this.overlays.push({ img, d }) }
  isFocused(): boolean { return this.focused }
  flashFrame(): void { /* Taskleiste blinkt */ }
}

const base = mkdtempSync(join(tmpdir(), 'forge-w18-wire Ä '))
const oldEnv = { XDG_DATA_HOME: process.env['XDG_DATA_HOME'], XDG_DATA_DIRS: process.env['XDG_DATA_DIRS'] }
const oldArgv = [...process.argv]
process.env['XDG_DATA_HOME'] = join(base, 'share')
process.env['XDG_DATA_DIRS'] = join(base, 'system-share')
afterAll(() => {
  for (const [k, v] of Object.entries(oldEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  process.argv.splice(0, process.argv.length, ...oldArgv)
  rmSync(base, { recursive: true, force: true })
})

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))
const tray = () => h.s.trays.at(-1)!
const labels = (): string[] => tray().template.filter((i) => i.type !== 'separator').map((i) => i.label ?? '')
const entry = (re: RegExp) => tray().template.find((i) => re.test(i.label ?? ''))
const closeEvent = (w: FakeWin): boolean => {
  const e = { prevented: false, preventDefault() { this.prevented = true } }
  w.emit('close', e)
  return e.prevented
}
const fire = (ev: string, ...a: unknown[]): void => { for (const fn of h.s.appHandlers[ev] ?? []) fn(...a) }
const run = (over: Record<string, unknown> = {}) => ({ runId: 'r1', sessionId: 's1', title: 'Erfundener Auftrag A & B', status: 'running', startedAt: 1, verifyGreen: false, ...over })

function attach(): FakeWin {
  const w = new FakeWin()
  h.s.windows = [w]
  attachBackground(w as never)
  return w
}

beforeEach(() => {
  resetBackgroundForTests()
  Object.assign(h.s, {
    settings: { ui: { trayIcon: true, closeToTray: false, taskbarProgress: true, openWithForge: false, doneSound: false, notifications: true } },
    e2e: undefined, packaged: false, lockResult: true, lockData: [], appHandlers: {}, trays: [], notifications: [], quits: 0, badge: [],
    windows: [], starts: 0, stops: 0, resets: 0, projects: [], pending: 0, busy: false, dialogResponse: 1, dialogs: 0,
    server: { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null },
    startResult: { ok: true, status: { state: 'running', managedByForge: true, pid: 1, baseUrl: 'x', logPath: null, startedAt: 1 } }
  })
  h.s.ipc.clear()
  registerBackgroundIpc()
  process.argv.splice(0, process.argv.length, ...oldArgv)
})

describe('Schliessen in den Infobereich', () => {
  it('Standard: Schliessen beendet; mit Option wird versteckt (Hinweis einmal); beim Beenden nie verstecken', async () => {
    const w = attach()
    expect(h.s.trays).toHaveLength(1)
    expect(closeEvent(w)).toBe(false)
    h.s.settings.ui['closeToTray'] = true
    expect(closeEvent(w)).toBe(true)
    expect(w.visible).toBe(false)
    w.show()
    expect(closeEvent(w)).toBe(true)
    expect(h.s.notifications.filter((n) => /Hintergrund/.test(n.title))).toHaveLength(1)
    expect(h.s.notifications[0]!.silent).toBe(true)
    fire('before-quit')
    expect(closeEvent(w)).toBe(false)
  })
  it('Windows-Abmeldung (session-end): nie verstecken', () => {
    h.s.settings.ui['closeToTray'] = true
    const w = attach()
    w.emit('session-end')
    expect(closeEvent(w)).toBe(false)
  })
  it('ohne Symbol im Infobereich nie verstecken; Symbol an/aus im Betrieb, verstecktes Fenster kommt zurueck', () => {
    h.s.settings.ui['trayIcon'] = false
    h.s.settings.ui['closeToTray'] = true
    const w = attach()
    expect(h.s.trays).toHaveLength(0)
    expect(closeEvent(w)).toBe(false)
    h.s.settings.ui['trayIcon'] = true
    backgroundSettingsChanged()
    expect(h.s.trays).toHaveLength(1)
    expect(closeEvent(w)).toBe(true)
    h.s.settings.ui['trayIcon'] = false
    backgroundSettingsChanged()
    expect(tray().destroyed).toBe(true)
    expect(w.visible).toBe(true)
  })
  it('E2E-Modus: kein Tray, nie verstecken', () => {
    h.s.e2e = '/tmp/erfunden/e2e.json'
    h.s.settings.ui['closeToTray'] = true
    const w = attach()
    expect(h.s.trays).toHaveLength(0)
    expect(closeEvent(w)).toBe(false)
  })
})

describe('Tray-Menue', () => {
  it('Server, laufender Auftrag (Klick zeigt die Unterhaltung), Freigabe, & im Titel', async () => {
    const w = attach()
    await tick()
    expect(labels()).toEqual(['Fenster verstecken', 'Modell-Server: aus', 'Server starten', 'Kein Auftrag läuft', 'Forge beenden'])
    expect((entry(/^Modell-Server/)!.icon as { reps: unknown[] }).reps).toHaveLength(2) // Farbpunkt 16/32 px
    expect(tray().tooltip).toBe('Forge – Server aus')
    emitToSinks(IPC.RUN_LIST_CHANGED, [run()])
    expect(entry(/Auftrag läuft/)!.label).toBe('Auftrag läuft: Erfundener Auftrag A && B') // & waere ein Tastenkuerzel
    w.hide()
    expect(labels()[0]).toBe('Fenster zeigen')
    entry(/Auftrag läuft/)!.click!()
    expect(w.visible && w.focused).toBe(true)
    expect(w.sent).toContainEqual({ ch: IPC.APP_COMMAND, payload: { kind: 'openSession', sessionId: 's1' } })
    h.s.pending = 1
    emitToSinks(IPC.RUN_EVENT, { type: 'permission_request', runId: 'r1', call: { id: 'c1', name: 'run_command', arguments: {} } })
    await tick()
    expect(entry(/Erlaubnis/)!.label).toBe('Wartet auf deine Erlaubnis: Erfundener Auftrag A && B')
    expect(tray().tooltip).toContain('wartet auf Erlaubnis')
  })
  it('Welle 74: verstecktes Fenster fragt den Server nie ab; beim Zeigen und mit der Maus auf dem Symbol ist der Stand frisch', async () => {
    vi.useFakeTimers()
    try {
      const w = attach()
      await vi.advanceTimersByTimeAsync(61_000)
      expect(h.s.peeks).toBeGreaterThanOrEqual(3)
      w.hide()
      h.s.peeks = 0
      await vi.advanceTimersByTimeAsync(3600_000)
      expect(h.s.peeks).toBe(0)
      tray().handlers['mouse-move']!()
      tray().handlers['mouse-move']!()
      expect(h.s.peeks).toBe(1)
      await vi.advanceTimersByTimeAsync(6000)
      w.show()
      expect(h.s.peeks).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })
  it('Serverstatus kommt ueber die Ereignisse; Symbolfarbe wechselt', async () => {
    attach()
    await tick()
    const before = tray().image
    emitToSinks(IPC.SERVER_STATUS_CHANGED, { ...h.s.server, state: 'running', managedByForge: true })
    expect(labels()).toContain('Modell-Server: läuft')
    expect(labels()).toContain('Server stoppen')
    expect(tray().image).not.toBe(before)
  })
  it('Server starten: Erfolg leert den Modell-Cache, Fehler kommt als Meldung', async () => {
    attach()
    await tick()
    entry(/^Server starten$/)!.click!()
    await tick()
    expect(h.s.starts).toBe(1)
    expect(h.s.resets).toBe(1)
    expect(labels()).toContain('Modell-Server: läuft')
    h.s.startResult = { ok: false, status: { ...h.s.server, state: 'error' }, error: { code: 'foreign_process', message: 'Ein anderer Modell-Server läuft bereits (erfunden).', hint: 'Erst beenden.' } }
    emitToSinks(IPC.SERVER_STATUS_CHANGED, { ...h.s.server, state: 'stopped' })
    entry(/^Server starten$/)!.click!()
    await tick()
    expect(h.s.starts).toBe(2)
    expect(h.s.resets).toBe(1)
    expect(h.s.notifications.at(-1)).toMatchObject({ title: 'Forge: Modell-Server nicht gestartet', body: 'Ein anderer Modell-Server läuft bereits (erfunden). Erst beenden.' })
  })
  it('Server stoppen', async () => {
    attach()
    emitToSinks(IPC.SERVER_STATUS_CHANGED, { ...h.s.server, state: 'running', managedByForge: true })
    entry(/^Server stoppen$/)!.click!()
    await tick()
    expect(h.s.stops).toBe(1)
    expect(labels()).toContain('Modell-Server: aus')
  })
  it('Beenden: laeuft ein Auftrag, erst nachfragen', async () => {
    attach()
    h.s.busy = true
    entry(/beenden/)!.click!()
    await tick()
    expect(h.s.dialogs).toBe(1)
    expect(h.s.quits).toBe(0)
    h.s.dialogResponse = 0
    entry(/beenden/)!.click!()
    await tick()
    expect(h.s.quits).toBe(1)
    h.s.busy = false
    entry(/beenden/)!.click!()
    await tick()
    expect(h.s.dialogs).toBe(2)
    expect(h.s.quits).toBe(2)
  })
  it('Fenster verstecken/zeigen ueber das Menue, Linksklick holt es nach vorn', async () => {
    const w = attach()
    entry(/Fenster verstecken/)!.click!()
    await tick()
    expect(w.visible).toBe(false)
    tray().handlers['click']!()
    expect(w.visible).toBe(true)
    w.minimized = true
    w.emit('minimize')
    expect(labels()[0]).toBe('Fenster zeigen')
    entry(/Fenster zeigen/)!.click!()
    await tick()
    expect(w.minimized).toBe(false)
  })
})

describe('Taskleiste', () => {
  it('Linux: Einlese-Fortschritt als Balken, Freigabe als Zaehler, kein unbestimmter Balken', async () => {
    const w = attach()
    emitToSinks(IPC.RUN_LIST_CHANGED, [run()])
    expect(w.progress).toHaveLength(0) // unbestimmt gibt es unter Linux nicht - nichts gesetzt
    emitToSinks(IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 1024, total: 4096 })
    expect(w.progress.at(-1)).toEqual({ v: 0.25, o: undefined })
    emitToSinks(IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'x', channel: 'content' })
    expect(w.progress.at(-1)!.v).toBe(-1)
    h.s.pending = 2
    emitToSinks(IPC.RUN_EVENT, { type: 'permission_request', runId: 'r1', call: { id: 'c1', name: 'write_file', arguments: {} } })
    await tick()
    expect(h.s.badge.at(-1)).toBe(2)
    h.s.pending = 0
    emitToSinks(IPC.PERMISSION_RESOLVED, { runId: 'r1', callId: 'c1' })
    await tick()
    expect(h.s.badge.at(-1)).toBe(0)
    h.s.settings.ui['taskbarProgress'] = false
    emitToSinks(IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 1, total: 2 })
    expect(w.progress.at(-1)!.v).toBe(-1)
  })
  it('Windows: kein Dauer-Balken waehrend des Schreibens (Welle 71), gelb + Ausrufezeichen bei Freigabe, danach wieder weg', async () => {
    const w = attach()
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      emitToSinks(IPC.RUN_LIST_CHANGED, [run()])
      expect(w.progress.at(-1)?.v ?? -1).toBe(-1)
      h.s.pending = 1
      emitToSinks(IPC.RUN_EVENT, { type: 'permission_request', runId: 'r1', call: { id: 'c1', name: 'run_command', arguments: {} } })
      await tick()
      expect(w.progress.at(-1)).toEqual({ v: 1, o: { mode: 'paused' } })
      expect(w.overlays.at(-1)!.d).toBe('Forge wartet auf deine Erlaubnis')
      expect(w.overlays.at(-1)!.img).not.toBeNull()
      h.s.pending = 0
      emitToSinks(IPC.RUN_EVENT, { type: 'tool_result', runId: 'r1', callId: 'c1', name: 'run_command', ok: true, output: '', durationMs: 1 })
      await tick()
      expect(w.overlays.at(-1)).toEqual({ img: null, d: '' })
      emitToSinks(IPC.RUN_LIST_CHANGED, [run({ status: 'success' })])
      expect(w.progress.at(-1)).toEqual({ v: -1, o: { mode: 'none' } })
    } finally {
      Object.defineProperty(process, 'platform', { value: real, configurable: true })
    }
  })
})

describe('Single-Instance-Lock und "Mit Forge öffnen"', () => {
  const dir = join(base, 'Projekt Ä Ö (erfunden)')
  const dir2 = join(base, 'Zweiter Ordner – ü')
  mkdirSync(dir, { recursive: true })
  mkdirSync(dir2, { recursive: true })
  const take = () => h.s.ipc.get(IPC.APP_TAKE_OPEN_FOLDER)!()

  it('Startargument: Sperre mit Ordner, nach dem Fensterstart einmal abholbar, Projekt gemerkt', async () => {
    h.s.packaged = true
    process.argv.push(OPEN_FOLDER_FLAG, dir)
    expect(initSingleInstance()).toBe(true)
    expect(h.s.lockData).toEqual([{ forgeOpenFolder: dir }])
    attach()
    expect(await take()).toEqual({ path: dir })
    expect(await take()).toBeNull()
    expect(h.s.projects).toEqual([dir])
  })
  it('zweite Instanz: Fenster nach vorn, Ordner (additionalData, sonst argv) bereitlegen und Bescheid geben', async () => {
    h.s.packaged = true
    expect(initSingleInstance()).toBe(true)
    const w = attach()
    w.hide()
    fire('second-instance', {}, ['forge', '--irgendwas'], '/', { forgeOpenFolder: dir2 })
    expect(w.visible && w.focused).toBe(true)
    expect(w.sent).toContainEqual({ ch: IPC.APP_COMMAND, payload: { kind: 'openFolder' } })
    expect(await take()).toEqual({ path: dir2 })
    fire('second-instance', {}, ['forge', OPEN_FOLDER_FLAG, 'Projekt Ä Ö (erfunden)'], base, {})
    expect(await take()).toEqual({ path: dir })
    fire('second-instance', {}, ['forge', OPEN_FOLDER_FLAG, join(base, 'gibt es nicht')], '/', undefined)
    expect(await take()).toEqual({ error: `Ordner nicht gefunden: ${join(base, 'gibt es nicht')}` })
    fire('second-instance', {}, ['forge'], '/', {}) // normaler zweiter Start: nur Fenster nach vorn
    expect(await take()).toBeNull()
  })
  it('Sperre belegt: diese Instanz beendet sich sofort', () => {
    h.s.packaged = true
    h.s.lockResult = false
    expect(initSingleInstance()).toBe(false)
    expect(h.s.quits).toBe(1)
  })
  it('Entwicklungsstart und E2E: keine Sperre (wie bisher mehrere Fenster moeglich)', () => {
    expect(initSingleInstance()).toBe(true)
    h.s.packaged = true
    h.s.e2e = '/tmp/erfunden/e2e.json'
    expect(initSingleInstance()).toBe(true)
    expect(h.s.lockData).toEqual([])
  })
})

describe('"Mit Forge öffnen": Status fuer die Einstellungen (Linux, Temp-Ordner)', () => {
  it('Entwicklungsstart: nicht verfuegbar; gebaut: eintragen und wieder entfernen', async () => {
    const status = () => h.s.ipc.get(IPC.OPEN_WITH_STATUS)!() as Promise<{ available: boolean; installed: boolean; message: string; targets: string[] }>
    h.s.settings.ui['openWithForge'] = true
    attach()
    expect(await status()).toMatchObject({ available: false, installed: false, message: 'Nicht verfügbar: nur in der gebauten Forge-Version (nicht beim Start aus dem Quelltext).' })
    h.s.packaged = true
    mkdirSync(join(base, 'system-share', 'applications'), { recursive: true })
    writeFileSync(join(base, 'system-share', 'applications', 'org.kde.dolphin.desktop'), '')
    const st = await applyOpenWith()
    expect(st.installed).toBe(true)
    expect(st.targets).toContain('Dolphin')
    expect(st.message).toMatch(/^Eingetragen für .*Dolphin/)
    expect((await status()).installed).toBe(true)
    const file = join(base, 'share', 'kio', 'servicemenus', 'app.forge.desktop-ordner.desktop')
    const { readFileSync, existsSync } = await import('node:fs')
    expect(readFileSync(file, 'utf8')).toContain(LINUX_MARKER)
    h.s.settings.ui['openWithForge'] = false
    backgroundSettingsChanged()
    expect(await status()).toMatchObject({ installed: false, message: 'Eintrag entfernt.' })
    expect(existsSync(file)).toBe(false)
  })
})

describe('Benachrichtigung und eigener Ton', () => {
  it('mit eigenem Ton kommt "Auftrag fertig" ohne System-Ton; Freigaben und ohne Ton wie bisher', () => {
    h.s.windows = [new FakeWin()]
    h.s.settings.ui['doneSound'] = true
    notifyRunEvent('done', 'Forge: Auftrag fertig', 'Erfundener Auftrag')
    notifyRunEvent('permission', 'Forge wartet auf Erlaubnis', 'run_command: Erfundener Auftrag')
    h.s.settings.ui['doneSound'] = false
    notifyRunEvent('done', 'Forge: Auftrag fertig', 'Erfundener Auftrag')
    expect(h.s.notifications.map((n) => n.silent)).toEqual([true, false, false])
  })
  it('Fenster im Fokus: keine Meldung (wie bisher)', () => {
    const w = new FakeWin()
    w.focused = true
    h.s.windows = [w]
    notifyRunEvent('done', 'Forge: Auftrag fertig', 'x')
    expect(h.s.notifications).toHaveLength(0)
  })
})
