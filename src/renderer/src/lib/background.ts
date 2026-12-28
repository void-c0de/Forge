// Welle 18 (Paket D): Hintergrund-Teil der Oberflaeche - "Mit Forge öffnen" (Ordner als neuen Chat-Entwurf), Befehle aus dem
// Infobereich (laufenden Auftrag zeigen) und der leise Ton beim Fertigwerden (nur, wenn das Fenster nicht im Fokus ist).
// Der Ton entsteht mit Web Audio (keine Datei, keine Abhaengigkeit).
import type { AppCommand, OpenFolderTake, RunEvent, Settings } from '../../../core/types'
import { getApi } from '../state/api'
import { basename } from './paths'
import { errText, getState, newSession, leaveViews, openSession, refreshProjects, toast } from '../state/store'

export type ChimeKind = 'success' | 'other'

/** Ton fuer dieses Ereignis? Nur mit Einstellung und ohne Fokus: fertig = steigend, unvollstaendig/Fehler = fallend, Abbruch = keiner. */
export function chimeFor(e: RunEvent, ui: Pick<Settings['ui'], 'doneSound'>, focused: boolean): ChimeKind | null {
  if (ui.doneSound !== true || focused) return null
  if (e.type === 'done') return e.status === 'success' ? 'success' : e.status === 'incomplete' ? 'other' : null
  if (e.type === 'error' && e.fatal) return 'other'
  return null
}

export interface ChimeNote { freq: number; at: number; dur: number }
/** Zwei weiche Sinus-Toene: E5 -> H5 (fertig) bzw. D5 -> A4 (beendet mit offenem Punkt oder Fehler). */
export const CHIMES: Record<ChimeKind, ChimeNote[]> = {
  success: [{ freq: 659.25, at: 0, dur: 0.24 }, { freq: 987.77, at: 0.12, dur: 0.34 }],
  other: [{ freq: 587.33, at: 0, dur: 0.24 }, { freq: 440, at: 0.14, dur: 0.36 }]
}
/** Lautstaerke (0..1): bewusst leise. */
export const CHIME_GAIN = 0.05

/** Was der Ton von Web Audio braucht (testbar mit einer Attrappe). */
export interface AudioLike {
  currentTime: number
  state?: string
  destination: unknown
  resume?(): Promise<void>
  createOscillator(): { type: string; frequency: { setValueAtTime(v: number, t: number): void }; connect(n: unknown): unknown; start(t: number): void; stop(t: number): void }
  createGain(): { gain: { setValueAtTime(v: number, t: number): void; exponentialRampToValueAtTime(v: number, t: number): void }; connect(n: unknown): unknown }
}

let audio: AudioLike | null = null
const defaultAudio = (): AudioLike | null => {
  const C = (globalThis as { AudioContext?: new () => AudioLike }).AudioContext
  return C ? new C() : null
}

/** Spielt den Ton; false = kein Audio. Ein AudioContext fuer alle Toene (Chromium begrenzt ihre Anzahl). */
export function playChime(kind: ChimeKind, make: () => AudioLike | null = defaultAudio): boolean {
  try {
    audio ??= make()
    if (!audio) return false
    if (audio.state === 'suspended') void audio.resume?.().catch(() => undefined)
    const t0 = audio.currentTime + 0.02
    for (const n of CHIMES[kind]) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(n.freq, t0 + n.at)
      gain.gain.setValueAtTime(0.0001, t0 + n.at)
      gain.gain.exponentialRampToValueAtTime(CHIME_GAIN, t0 + n.at + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur)
      osc.connect(gain)
      gain.connect(audio.destination)
      osc.start(t0 + n.at)
      osc.stop(t0 + n.at + n.dur + 0.02)
    }
    return true
  } catch {
    return false
  }
}

/** Ordner aus "Mit Forge öffnen" abholen und als neuen Chat-Entwurf zeigen. true = ein Ordner wurde geoeffnet. */
export async function openPendingFolder(): Promise<boolean> {
  const bg = getApi().background
  if (!bg) return false
  let r: OpenFolderTake
  try {
    r = await bg.takeOpenFolder()
  } catch {
    return false // alter Hauptprozess ohne Kanal
  }
  if (!r) return false
  if ('error' in r) {
    toast(r.error, 'error')
    return false
  }
  await refreshProjects()
  await newSession(r.path)
  toast(`Neuer Chat im Ordner „${basename(r.path) || r.path}“`, 'success')
  return true
}

/** Befehl aus dem Hauptprozess (Infobereich bzw. zweiter Start). */
export async function handleAppCommand(c: AppCommand): Promise<void> {
  if (!c || typeof c !== 'object') return
  if (c.kind === 'openFolder') {
    await openPendingFolder()
    return
  }
  if (c.kind === 'openSession' && typeof c.sessionId === 'string') {
    leaveViews()
    if (getState().session?.id === c.sessionId) return
    try {
      await openSession(c.sessionId)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
}

const chimed = new Set<string>()
/** Lauf-Ereignis: hoechstens ein Ton je Lauf. */
export function chimeOnEvent(e: RunEvent, focused: boolean, play: (k: ChimeKind) => boolean = playChime): ChimeKind | null {
  // Welle 55: Hochfrequente Streaming-Events sofort ueberspringen (keine unnoetigen Store-Zugriffe je Token)
  if (e.type === 'token' || e.type === 'tool_text' || e.type === 'tool_pending' || e.type === 'wait_progress' || e.type === 'context_stats') return null
  const kind = chimeFor(e, getState().settings.ui, focused)
  if (!kind || chimed.has(e.runId)) return null
  chimed.add(e.runId)
  if (chimed.size > 200) chimed.delete(chimed.values().next().value as string)
  play(kind)
  return kind
}

let started = false
/** Nach bootstrap() (App.tsx): zuerst abonnieren, dann den Ordner vom Start abholen - so geht keiner verloren. */
export async function startBackground(): Promise<void> {
  if (started) return
  started = true
  const api = getApi()
  try {
    api.runs.onEvent((e) => void chimeOnEvent(e, typeof document !== 'undefined' && document.hasFocus()))
  } catch { /* nur Komfort */ }
  try {
    api.background?.onCommand((c) => void handleAppCommand(c))
  } catch { /* alter Hauptprozess */ }
  await openPendingFolder()
}

/** Nur fuer Tests. */
export function resetBackgroundUiForTests(): void {
  audio = null
  started = false
  chimed.clear()
}
