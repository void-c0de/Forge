// Welle 18 (Paket D): Zustand fuer Infobereich (Tray) und Taskleiste - rein und ohne Electron (testbar). background-wire.ts
// fuettert ihn mit denselben Ereignissen, die auch die Fenster bekommen (bus.ts-Senke: Laufliste, Lauf-Ereignisse, Serverstatus,
// Lern-Fortschritt), und setzt daraus Tray-Menue, Tray-Symbol, Fortschrittsbalken und Abzeichen.
import { IPC } from '../core/ipc-channels'
import type { LearnProgress, RunEvent, RunSummary, ServerStatus } from '../core/types'
import type { TrayDot } from './tray-icon'

export interface BackgroundState {
  /** Fenster sichtbar (nicht versteckt, nicht minimiert). */
  windowVisible: boolean
  server: ServerStatus | null
  /** Serverstart aus dem Tray laeuft. */
  serverBusy: boolean
  runs: RunSummary[]
  /** Offene Freigabe-Anfragen (runs.ts pendingPermissions). */
  pendingPermissions: number
  /** Einlese-Fortschritt des laufenden Auftrags (llama.cpp return_progress). */
  prompt: { runId: string; processed: number; total: number } | null
  /** Lernen aus Dateien: Anteil 0..1. */
  learn: number | null
}

export const initialBackgroundState = (): BackgroundState => ({
  windowVisible: true, server: null, serverBusy: false, runs: [], pendingPermissions: 0, prompt: null, learn: null
})

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

/** Anteil des Lernens aus der Fortschrittsmeldung (fileIndex beginnt bei 1). null = fertig/Fehler. */
export function learnFraction(p: LearnProgress): number | null {
  if (p.phase === 'fertig' || p.phase === 'fehler') return null
  const files = Math.max(1, p.fileCount || 1)
  const inFile = p.chunks > 0 ? clamp01(p.chunk / p.chunks) : 0
  return clamp01((Math.max(1, p.fileIndex || 1) - 1 + inFile) / files)
}

const RUN_ACTIVE = new Set<RunSummary['status']>(['running', 'queued'])
/** Ereignisse, nach denen der Einlese-Fortschritt vorbei ist (das Modell antwortet bzw. ein Werkzeug laeuft). */
const PROMPT_ENDS = new Set<RunEvent['type']>(['token', 'message', 'tool_call', 'tool_pending', 'tool_result', 'done'])

/**
 * Ein Ereignis einarbeiten. null = nichts geaendert (haeufigster Fall: Token-Ereignisse - schnell verworfen).
 * Freigaben zaehlt background-wire.ts selbst (runs.ts weiss es genau); hier nur Laufliste, Server, Einlesen, Lernen.
 */
export function reduceBackground(st: BackgroundState, channel: string, payload: unknown): BackgroundState | null {
  if (channel === IPC.RUN_EVENT) {
    const e = payload as RunEvent | null
    if (!e || typeof e !== 'object') return null
    if (e.type === 'wait_progress') {
      if (e.phase === 'prompt' && typeof e.total === 'number' && e.total > 0) {
        const next = { runId: e.runId, processed: Math.max(0, e.processed ?? 0), total: e.total }
        const p = st.prompt
        return p && p.runId === next.runId && p.processed === next.processed && p.total === next.total ? null : { ...st, prompt: next }
      }
      return st.prompt?.runId === e.runId ? { ...st, prompt: null } : null // Modell laedt / Neuversuch: unbestimmt
    }
    if ((PROMPT_ENDS.has(e.type) || (e.type === 'error' && e.fatal)) && st.prompt?.runId === e.runId) return { ...st, prompt: null }
    return null
  }
  if (channel === IPC.RUN_LIST_CHANGED) {
    if (!Array.isArray(payload)) return null
    const runs = payload as RunSummary[]
    const prompt = st.prompt && runs.some((r) => r.runId === st.prompt!.runId && RUN_ACTIVE.has(r.status)) ? st.prompt : null
    return { ...st, runs, prompt }
  }
  if (channel === IPC.SERVER_STATUS_CHANGED) {
    return payload && typeof payload === 'object' ? { ...st, server: payload as ServerStatus } : null
  }
  if (channel === IPC.MEMORY_LEARN_PROGRESS) {
    if (!payload || typeof payload !== 'object') return null
    const f = learnFraction(payload as LearnProgress)
    const q = f === null ? null : Math.round(f * 100) / 100
    return q === st.learn ? null : { ...st, learn: q }
  }
  return null
}

export const activeRun = (st: Pick<BackgroundState, 'runs'>): RunSummary | null =>
  st.runs.find((r) => r.status === 'running') ?? st.runs.filter((r) => r.status === 'queued').sort((a, b) => a.startedAt - b.startedAt)[0] ?? null

const queuedCount = (st: Pick<BackgroundState, 'runs'>): number => st.runs.filter((r) => r.status === 'queued').length

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

export type TrayAction = 'toggleWindow' | 'serverStart' | 'serverStop' | 'openRun' | 'quit'
export interface TrayMenuItem {
  type: 'item' | 'separator'
  label: string
  action?: TrayAction
  enabled: boolean
  /** Farbpunkt vor dem Eintrag (Serverstatus). */
  dot?: Exclude<TrayDot, 'none'>
  /** openRun: Unterhaltung des Auftrags. */
  sessionId?: string
}

const SERVER_TEXT: Record<ServerStatus['state'], string> = {
  stopped: 'aus', starting: 'startet …', running: 'läuft', foreign: 'fremder Server läuft', error: 'Fehler'
}

export function trayDot(st: Pick<BackgroundState, 'server' | 'serverBusy'>): TrayDot {
  if (st.serverBusy) return 'starting'
  return st.server ? st.server.state : 'none'
}

const short = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

/** Menue des Tray-Symbols (Reihenfolge fest: Fenster, Server, Auftrag, Beenden). */
export function trayMenu(st: BackgroundState): TrayMenuItem[] {
  const sep: TrayMenuItem = { type: 'separator', label: '', enabled: false }
  const items: TrayMenuItem[] = [{ type: 'item', label: st.windowVisible ? 'Fenster verstecken' : 'Fenster zeigen', action: 'toggleWindow', enabled: true }, sep]
  const s = st.server
  const dot = trayDot(st)
  items.push({ type: 'item', label: `Modell-Server: ${st.serverBusy ? 'startet …' : s ? SERVER_TEXT[s.state] : 'wird geprüft …'}`, enabled: false, ...(dot !== 'none' ? { dot } : {}) })
  if (st.serverBusy || s?.state === 'starting') items.push({ type: 'item', label: 'Server startet …', enabled: false })
  else if (!s) items.push({ type: 'item', label: 'Server starten', enabled: false })
  else if (s.state === 'stopped' || s.state === 'error') {
    // GPU-Regel: laeuft irgendwo ein anderer Modellserver, startet Forge keinen zweiten (server.ts prueft das ohnehin)
    if (s.otherModelProcesses?.length) items.push({ type: 'item', label: 'Anderer Modell-Server läuft – Forge startet keinen zweiten', enabled: false })
    else items.push({ type: 'item', label: 'Server starten', action: 'serverStart', enabled: true })
  } else if (s.managedByForge || s.canStop) items.push({ type: 'item', label: 'Server stoppen', action: 'serverStop', enabled: true })
  else items.push({ type: 'item', label: 'Server stoppen (nur ein von Forge gestarteter)', enabled: false })
  items.push(sep)
  const run = activeRun(st)
  if (run) {
    const q = queuedCount(st) - (run.status === 'queued' ? 1 : 0)
    const what = st.pendingPermissions > 0 ? 'Wartet auf deine Erlaubnis' : run.status === 'queued' ? 'Auftrag wartet' : 'Auftrag läuft'
    items.push({ type: 'item', label: `${what}: ${short(run.title || 'Chat', 48)}${q > 0 ? ` (+${q} in der Warteschlange)` : ''}`, action: 'openRun', enabled: true, sessionId: run.sessionId })
  } else items.push({ type: 'item', label: 'Kein Auftrag läuft', enabled: false })
  items.push(sep, { type: 'item', label: 'Forge beenden', action: 'quit', enabled: true })
  return items
}

/** Tooltip (Windows: hoechstens 127 Zeichen). */
export function trayTooltip(st: BackgroundState): string {
  const server = st.serverBusy ? 'Server startet …' : st.server ? `Server ${SERVER_TEXT[st.server.state]}` : 'Server wird geprüft …'
  const run = activeRun(st)
  const what = run ? ` · ${st.pendingPermissions > 0 ? 'wartet auf Erlaubnis' : 'Auftrag'}: ${short(run.title || 'Chat', 60)}` : ''
  return short(`Forge – ${server}${what}`, 120)
}

// ---------------------------------------------------------------------------
// Taskleiste
// ---------------------------------------------------------------------------

/** progress: -1 = kein Balken, 0..1 = Anteil, 2 = unbestimmt (Windows). mode wie BrowserWindow.setProgressBar (Windows). */
export interface TaskbarState { progress: number; mode: 'none' | 'normal' | 'indeterminate' | 'paused'; overlay: boolean; badge: number }
export const TASKBAR_OFF: TaskbarState = { progress: -1, mode: 'none', overlay: false, badge: 0 }

/**
 * Windows: beim Einlesen bzw. Lernen der echte Anteil (waehrend des Schreibens kein Balken, Welle 71), wartet eine Freigabe: gelber
 * (pausierter) Balken + Overlay-Symbol. Linux (LauncherEntry, wo das Dock es kann): nur echte Anteile (unbestimmt gibt es
 * dort nicht) und ein Zaehler-Abzeichen mit den wartenden Freigaben.
 */
export function taskbarModel(st: BackgroundState, platform: string, enabled = true): TaskbarState {
  if (!enabled) return TASKBAR_OFF
  const win = platform === 'win32'
  const pending = Math.max(0, st.pendingPermissions | 0)
  const runActive = st.runs.some((r) => RUN_ACTIVE.has(r.status))
  if (pending > 0) return win ? { progress: 1, mode: 'paused', overlay: true, badge: pending } : { progress: -1, mode: 'none', overlay: false, badge: pending }
  if (runActive) {
    if (st.prompt && st.prompt.total > 0) return { progress: Math.round(clamp01(st.prompt.processed / st.prompt.total) * 100) / 100, mode: 'normal', overlay: false, badge: 0 }
    return TASKBAR_OFF // Welle 71: der unbestimmte Balken bewegt sich dauernd - Windows zeichnet dann pausenlos neben dem Modell
  }
  if (st.learn !== null) return { progress: st.learn, mode: 'normal', overlay: false, badge: 0 }
  return TASKBAR_OFF
}

export const sameTaskbar = (a: TaskbarState, b: TaskbarState): boolean =>
  a.progress === b.progress && a.mode === b.mode && a.overlay === b.overlay && a.badge === b.badge
