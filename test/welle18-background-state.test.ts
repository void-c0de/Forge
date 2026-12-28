// Welle 18 (Paket D): Zustand fuer Infobereich und Taskleiste (rein, ohne Electron) - Einlese-/Lern-Fortschritt aus den
// Ereignissen, Tray-Menue je Serverzustand (GPU-Regel: kein zweiter Server), Tooltip, Taskleisten-Modell Windows vs. Linux.
// Nur erfundene Laeufe und Titel.
import { describe, it, expect } from 'vitest'
import { IPC } from '../src/core/ipc-channels'
import type { RunSummary, ServerStatus } from '../src/core/types'
import {
  activeRun, initialBackgroundState, learnFraction, reduceBackground, sameTaskbar, taskbarModel, TASKBAR_OFF, trayDot, trayMenu, trayTooltip,
  type BackgroundState
} from '../src/main/background-state'

const run = (over: Partial<RunSummary> = {}): RunSummary => ({ runId: 'r1', sessionId: 's1', title: 'Erfundener Auftrag', status: 'running', startedAt: 1000, verifyGreen: false, ...over })
const server = (over: Partial<ServerStatus> = {}): ServerStatus => ({ state: 'running', managedByForge: true, pid: 4711, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: 1, ...over })
const st = (over: Partial<BackgroundState> = {}): BackgroundState => ({ ...initialBackgroundState(), ...over })
const labels = (s: BackgroundState): string[] => trayMenu(s).filter((i) => i.type === 'item').map((i) => i.label)
const item = (s: BackgroundState, re: RegExp) => trayMenu(s).find((i) => re.test(i.label))

describe('Ereignisse -> Zustand', () => {
  it('Token-Ereignisse aendern nichts (schneller Weg)', () => {
    expect(reduceBackground(st(), IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'x', channel: 'content' })).toBeNull()
    expect(reduceBackground(st(), IPC.RUN_EVENT, null)).toBeNull()
    expect(reduceBackground(st(), 'irgendwas', {})).toBeNull()
  })
  it('Einlese-Fortschritt kommt und geht mit dem ersten Token bzw. Werkzeug', () => {
    let s = reduceBackground(st(), IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 2048, total: 8192 })!
    expect(s.prompt).toEqual({ runId: 'r1', processed: 2048, total: 8192 })
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 2048, total: 8192 })).toBeNull()
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'token', runId: 'anderer', text: 'x', channel: 'content' })).toBeNull()
    s = reduceBackground(s, IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'x', channel: 'reasoning' })!
    expect(s.prompt).toBeNull()
    s = reduceBackground(s, IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 10, total: 20 })!
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'tool_pending', runId: 'r1', index: 0, name: 'read_file' })!.prompt).toBeNull()
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'model_loading' })!.prompt).toBeNull()
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'error', runId: 'r1', message: 'kaputt', fatal: true })!.prompt).toBeNull()
    expect(reduceBackground(s, IPC.RUN_EVENT, { type: 'error', runId: 'r1', message: 'Hinweis', fatal: false })).toBeNull()
  })
  it('ohne Gesamtzahl kein Fortschritt', () => {
    expect(reduceBackground(st(), IPC.RUN_EVENT, { type: 'wait_progress', runId: 'r1', phase: 'prompt', processed: 5, total: 0 })).toBeNull()
  })
  it('Laufliste: endet der Lauf, verschwindet auch sein Einlese-Fortschritt', () => {
    const s = st({ prompt: { runId: 'r1', processed: 1, total: 2 } })
    expect(reduceBackground(s, IPC.RUN_LIST_CHANGED, [run()])!.prompt).not.toBeNull()
    const done = reduceBackground(s, IPC.RUN_LIST_CHANGED, [run({ status: 'success' })])!
    expect(done.prompt).toBeNull()
    expect(done.runs).toHaveLength(1)
    expect(reduceBackground(s, IPC.RUN_LIST_CHANGED, 'kaputt')).toBeNull()
  })
  it('Serverstatus und Lern-Fortschritt', () => {
    expect(reduceBackground(st(), IPC.SERVER_STATUS_CHANGED, server({ state: 'foreign' }))!.server?.state).toBe('foreign')
    const s = reduceBackground(st(), IPC.MEMORY_LEARN_PROGRESS, { file: '/erfunden/a.md', fileIndex: 2, fileCount: 4, chunk: 1, chunks: 2, phase: 'lernen' })!
    expect(s.learn).toBe(0.38)
    expect(reduceBackground(s, IPC.MEMORY_LEARN_PROGRESS, { file: '/erfunden/a.md', fileIndex: 4, fileCount: 4, chunk: 0, chunks: 0, phase: 'fertig' })!.learn).toBeNull()
  })
  it('Lern-Anteil: erste Datei 0, Fehler/fertig null, kaputte Zahlen begrenzt', () => {
    expect(learnFraction({ file: 'x', fileIndex: 1, fileCount: 3, chunk: 0, chunks: 0, phase: 'lesen' })).toBe(0)
    expect(learnFraction({ file: 'x', fileIndex: 3, fileCount: 3, chunk: 4, chunks: 4, phase: 'lernen' })).toBe(1)
    expect(learnFraction({ file: 'x', fileIndex: 1, fileCount: 1, chunk: 0, chunks: 0, phase: 'fehler' })).toBeNull()
    expect(learnFraction({ file: 'x', fileIndex: 9, fileCount: 2, chunk: 9, chunks: 1, phase: 'lernen' })).toBe(1)
  })
})

describe('Tray-Menue', () => {
  it('feste Reihenfolge: Fenster, Server, Auftrag, Beenden', () => {
    const items = trayMenu(st({ server: server() }))
    expect(items[0]).toMatchObject({ label: 'Fenster verstecken', action: 'toggleWindow', enabled: true })
    expect(items.at(-1)).toMatchObject({ label: 'Forge beenden', action: 'quit', enabled: true })
    expect(items.filter((i) => i.type === 'separator')).toHaveLength(3)
    expect(labels(st({ windowVisible: false }))[0]).toBe('Fenster zeigen')
  })
  it('Serverstatus mit Farbe, Starten/Stoppen je Zustand', () => {
    expect(item(st(), /^Modell-Server/)).toMatchObject({ label: 'Modell-Server: wird geprüft …', enabled: false })
    expect(item(st(), /^Modell-Server/)!.dot).toBeUndefined()
    expect(item(st(), /^Server starten$/)).toMatchObject({ enabled: false }) // Status noch unbekannt
    expect(item(st({ server: server({ state: 'stopped', managedByForge: false }) }), /^Server starten$/)).toMatchObject({ action: 'serverStart', enabled: true })
    expect(item(st({ server: server({ state: 'error' }) }), /^Server starten$/)).toMatchObject({ action: 'serverStart', enabled: true })
    expect(item(st({ server: server({ state: 'running' }) }), /^Modell-Server/)).toMatchObject({ label: 'Modell-Server: läuft', dot: 'running' })
    expect(item(st({ server: server({ state: 'running' }) }), /^Server stoppen$/)).toMatchObject({ action: 'serverStop', enabled: true })
    expect(item(st({ server: server({ state: 'starting' }) }), /^Server startet/)).toMatchObject({ enabled: false })
    expect(item(st({ serverBusy: true, server: server({ state: 'stopped' }) }), /^Modell-Server/)).toMatchObject({ label: 'Modell-Server: startet …', dot: 'starting' })
  })
  it('GPU-Regel: fremder bzw. anderer Modell-Server - Forge bietet keinen zweiten Start an', () => {
    const other = st({ server: server({ state: 'stopped', managedByForge: false, otherModelProcesses: ['llama-server'] }) })
    expect(item(other, /Anderer Modell-Server/)).toMatchObject({ enabled: false })
    expect(trayMenu(other).some((i) => i.action === 'serverStart')).toBe(false)
    const foreign = st({ server: server({ state: 'foreign', managedByForge: false, canStop: false }) })
    expect(item(foreign, /^Modell-Server/)).toMatchObject({ label: 'Modell-Server: fremder Server läuft', dot: 'foreign' })
    expect(item(foreign, /Server stoppen/)).toMatchObject({ enabled: false })
    expect(trayMenu(foreign).some((i) => i.action === 'serverStop' || i.action === 'serverStart')).toBe(false)
    // Linux: von aussen gestarteter Server ist stoppbar (canStop) - wie die Status-Pille
    expect(item(st({ server: server({ state: 'foreign', managedByForge: false, canStop: true }) }), /^Server stoppen$/)).toMatchObject({ action: 'serverStop' })
  })
  it('laufender Auftrag (Klick zeigt die Unterhaltung), Warteschlange, Freigabe, langer Titel gekuerzt', () => {
    expect(item(st(), /Kein Auftrag/)).toMatchObject({ enabled: false })
    const r = item(st({ runs: [run(), run({ runId: 'r2', status: 'queued', startedAt: 2000 }), run({ runId: 'r0', status: 'success' })] }), /Auftrag läuft/)!
    expect(r).toMatchObject({ label: 'Auftrag läuft: Erfundener Auftrag (+1 in der Warteschlange)', action: 'openRun', sessionId: 's1', enabled: true })
    expect(item(st({ runs: [run()], pendingPermissions: 1 }), /^Wartet auf deine Erlaubnis: Erfundener Auftrag$/)).toBeTruthy()
    expect(item(st({ runs: [run({ status: 'queued', title: '' })] }), /^Auftrag wartet: Chat$/)).toBeTruthy()
    const long = item(st({ runs: [run({ title: 'X'.repeat(80) })] }), /Auftrag läuft/)!
    expect(long.label.endsWith('…')).toBe(true)
    expect(long.label.length).toBeLessThanOrEqual('Auftrag läuft: '.length + 48)
  })
  it('aktiver Lauf: laufender vor wartendem, sonst der aelteste wartende', () => {
    expect(activeRun({ runs: [run({ runId: 'q', status: 'queued' }), run({ runId: 'l' })] })?.runId).toBe('l')
    expect(activeRun({ runs: [run({ runId: 'q2', status: 'queued', startedAt: 9 }), run({ runId: 'q1', status: 'queued', startedAt: 3 })] })?.runId).toBe('q1')
    expect(activeRun({ runs: [run({ status: 'aborted' })] })).toBeNull()
  })
  it('Symbolfarbe und Tooltip (Windows: hoechstens 127 Zeichen)', () => {
    expect(trayDot(st())).toBe('none')
    expect(trayDot(st({ server: server({ state: 'error' }) }))).toBe('error')
    expect(trayDot(st({ serverBusy: true }))).toBe('starting')
    expect(trayTooltip(st({ server: server() }))).toBe('Forge – Server läuft')
    const t = trayTooltip(st({ server: server(), runs: [run({ title: 'Ä'.repeat(300) })], pendingPermissions: 2 }))
    expect(t.startsWith('Forge – Server läuft · wartet auf Erlaubnis: ÄÄ')).toBe(true)
    expect(t.length).toBeLessThanOrEqual(120)
  })
})

describe('Taskleiste', () => {
  it('nichts los = kein Balken; ausgeschaltet = nie ein Balken', () => {
    expect(taskbarModel(st(), 'win32')).toEqual(TASKBAR_OFF)
    expect(taskbarModel(st({ runs: [run()], pendingPermissions: 3 }), 'win32', false)).toEqual(TASKBAR_OFF)
  })
  it('Windows: kein Dauer-Balken waehrend des Schreibens (Welle 71), echter Anteil beim Einlesen, gelb + Overlay bei Freigabe', () => {
    expect(taskbarModel(st({ runs: [run()] }), 'win32')).toEqual(TASKBAR_OFF)
    expect(taskbarModel(st({ runs: [run({ status: 'queued' })] }), 'win32')).toEqual(TASKBAR_OFF)
    expect(taskbarModel(st({ runs: [run()], prompt: { runId: 'r1', processed: 1, total: 3 } }), 'win32')).toEqual({ progress: 0.33, mode: 'normal', overlay: false, badge: 0 })
    expect(taskbarModel(st({ runs: [run()], pendingPermissions: 2 }), 'win32')).toEqual({ progress: 1, mode: 'paused', overlay: true, badge: 2 })
    expect(taskbarModel(st({ runs: [run({ status: 'success' })] }), 'win32')).toEqual(TASKBAR_OFF)
  })
  it('Linux: kein unbestimmter Balken, echter Anteil beim Einlesen/Lernen, Zaehler bei Freigabe', () => {
    expect(taskbarModel(st({ runs: [run()] }), 'linux')).toEqual(TASKBAR_OFF)
    expect(taskbarModel(st({ runs: [run()], prompt: { runId: 'r1', processed: 3, total: 4 } }), 'linux')).toEqual({ progress: 0.75, mode: 'normal', overlay: false, badge: 0 })
    expect(taskbarModel(st({ runs: [run()], pendingPermissions: 1 }), 'linux')).toEqual({ progress: -1, mode: 'none', overlay: false, badge: 1 })
    expect(taskbarModel(st({ learn: 0.5 }), 'linux')).toEqual({ progress: 0.5, mode: 'normal', overlay: false, badge: 0 })
  })
  it('Lernen nur ohne laufenden Auftrag; Vergleich', () => {
    expect(taskbarModel(st({ learn: 0.5, runs: [run()] }), 'win32')).toEqual(TASKBAR_OFF)
    expect(sameTaskbar(TASKBAR_OFF, { ...TASKBAR_OFF })).toBe(true)
    expect(sameTaskbar(TASKBAR_OFF, { ...TASKBAR_OFF, badge: 1 })).toBe(false)
  })
})
