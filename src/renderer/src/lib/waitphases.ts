// Welle 30 Punkt 1: ehrliche Wartezeile in Phasen - gemeinsam fuer PC (ChatView/store) und Android-App (Chat-Wartezeile).
// Nur Importe ohne eigene Abhaengigkeiten (die App bindet die Datei direkt ein, wie lib/features.ts).
// Phasen bis zum ersten Token: "Wartet auf: <Halter des GPU-Slots>" -> "Modell-Server startet" -> "Vorbereitung (…)" -> "Modell wird geladen" ->
// "Der Modell-Server arbeitet noch an einem anderen Auftrag" -> "Liest den Verlauf ein, … %" -> "denkt nach". Dazu ein Untertitel, wie lange
// jede Phase gedauert hat.

import { fehlerKurz } from '../../../core/llm/fehlertext'
import { tausend } from './tausend'

export type WaitKind = 'gpu_wait' | 'prep' | 'model_loading' | 'server_busy' | 'slot_check' | 'prompt' | 'retry'

/** Teil eines wait_progress-Ereignisses (PC- und App-Typen sind strukturell gleich). */
export interface WaitEventLike {
  phase: WaitKind
  processed?: number
  total?: number
  cache?: number
  attempt?: number
  maxAttempts?: number
  detail?: string
  holder?: string
  preemptible?: boolean
  ask?: boolean
  taskId?: number
}

/** Aktueller Wartezustand (Zeile). at = Beginn dieser Phase. */
export interface WaitState extends WaitEventLike {
  at: number
}

/** Eine Phase im Untertitel (end fehlt = laeuft noch). */
export interface WaitMark {
  phase: WaitKind
  label: string
  start: number
  end?: number
}

/** detail, mit dem der Kern das Ende einer Phase meldet (core/types WAIT_PHASE_END). */
export const WAIT_END = 'ende'

/** Angabe, mit der der Hauptprozess den Start des Modell-Servers meldet (main/runs.ts). */
const SERVER_START = 'Server-Start'

/** Kurzname einer Phase im Untertitel. */
export function markLabel(e: WaitEventLike): string {
  switch (e.phase) {
    case 'gpu_wait': return `Wartete auf ${e.detail || e.holder || 'das Modell'}`
    case 'prep': return e.detail === SERVER_START ? 'Modell-Server gestartet' : e.detail ? `Vorbereitung (${e.detail})` : 'Vorbereitung'
    case 'model_loading': return e.detail ? `Modell geladen (${e.detail})` : 'Modell geladen' // Welle 32: Grund
    case 'server_busy': return 'Server belegt'
    case 'slot_check': return 'Server-Prüfung'
    case 'prompt': return 'Verlauf eingelesen'
    default: return 'Neuversuch'
  }
}

/**
 * Naechster Zustand nach einem wait_progress-Ereignis. Neue Phase = vorige im Untertitel abschliessen; gleiche Phase = nur Werte
 * aktualisieren (Beginn bleibt); detail WAIT_END = Phase vorbei (Zeile faellt auf den Standardtext zurueck).
 */
export function nextWait(prev: { progress: WaitState | null; marks: WaitMark[] }, e: WaitEventLike, now: number): { progress: WaitState | null; marks: WaitMark[] } {
  const marks = [...prev.marks]
  const open = marks.length && marks[marks.length - 1].end === undefined ? marks[marks.length - 1] : null
  if (e.detail === WAIT_END) {
    if (open && open.phase === e.phase) marks[marks.length - 1] = { ...open, end: now }
    return { progress: prev.progress?.phase === e.phase ? null : prev.progress, marks }
  }
  const same = prev.progress?.phase === e.phase && (e.phase !== 'prep' || prev.progress?.detail === e.detail) && (e.phase !== 'gpu_wait' || prev.progress?.holder === e.holder)
  const at = same && prev.progress ? prev.progress.at : now
  if (!same) {
    if (open) marks[marks.length - 1] = { ...open, end: now }
    marks.push({ phase: e.phase, label: markLabel(e), start: now })
  }
  return { progress: { ...e, at }, marks: marks.slice(-12) }
}

/** Alle offenen Phasen schliessen (erstes Token, Werkzeug-Aufruf). */
export function closeMarks(marks: WaitMark[], now: number): WaitMark[] {
  return marks.map((m) => (m.end === undefined ? { ...m, end: now } : m))
}

const secText = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`
}

/** Untertitel: wie lange jede abgeschlossene Phase gedauert hat (nur Phasen ab 1 s). '' = nichts. */
export function marksSummary(marks: WaitMark[]): string {
  return marks.filter((m) => m.end !== undefined && m.end - m.start >= 1000).map((m) => `${m.label} ${secText(m.end! - m.start)}`).join(' · ')
}

/** Text der Wartezeile fuer den aktuellen Zustand; null = Standardtext ("Liest den Verlauf ein"). */
export function waitText(p: WaitEventLike | null | undefined): string | null {
  if (!p) return null
  switch (p.phase) {
    case 'gpu_wait': return p.detail || p.holder ? `Wartet auf: ${p.detail || p.holder}` : 'Wartet, bis das Modell frei ist'
    case 'prep': return p.detail === SERVER_START ? 'Modell-Server startet' : `Vorbereitung${p.detail ? ` (${p.detail})` : ''}`
    case 'model_loading': return p.detail ? `Modell wird geladen (${p.detail})` : 'Modell wird geladen'
    case 'server_busy': return `Der Modell-Server arbeitet noch an einem anderen Auftrag${p.processed ? ` (${tausend(p.processed)}${p.total ? ` von ${tausend(p.total)}` : ''} Token eingelesen)` : ''}`
    case 'slot_check': return 'Prüft, ob der Server frei ist (höchstens 5 s)'
    case 'retry': { // Welle 77: der Grund, wie ihn der Server nannte - unterbrochen ist die Verbindung dabei nicht immer
      const nr = `euer Versuch${p.attempt ? ` ${p.attempt}/${p.maxAttempts ?? 2}` : ''} …`
      return p.detail ? `${fehlerKurz(p.detail)} – n${nr}` : `N${nr}`
    }
    case 'prompt': {
      if (!p.total || p.total <= 0) return null
      const processed = Math.min(p.processed ?? 0, p.total)
      if (processed >= p.total) return 'Alles eingelesen, denkt nach …'
      const pct = Math.floor((processed / p.total) * 100)
      return `Liest den Verlauf ein, ${pct} % (${tausend(processed)} von ${tausend(p.total)} Token${p.cache ? `, ${tausend(p.cache)} aus dem Cache` : ''})`
    }
  }
}

/** Welle 83: nur, was Forge gerade macht, und Prozent - so steht es im Chat. Zahlen und Gruende (waitText) gehoeren in den Hilfetext der Zeile;
 *  nur warum etwas nicht geklappt hat (neuer Versuch), steht gleich da. nochmal = der Text war schon einmal gelesen. null = noch keine Meldung. */
export function waitKurz(p: WaitEventLike | null | undefined, nochmal = false): string | null {
  switch (p?.phase) {
    case undefined: return null
    case 'prep': return p.detail === SERVER_START ? waitText(p) : 'Vorbereitung'
    case 'model_loading': return 'Modell wird geladen'
    case 'server_busy': return 'Der Modell-Server arbeitet noch an einem anderen Auftrag'
    case 'slot_check': return 'Prüft, ob der Server frei ist'
    case 'prompt': return !p.total || p.total <= 0 ? null : (p.processed ?? 0) >= p.total ? waitText(p) : `${liestEin(nochmal)}, ${Math.floor((Math.max(0, p.processed ?? 0) / p.total) * 100)} %`
    default: return waitText(p)
  }
}
export const liestEin = (nochmal: boolean): string => (nochmal ? 'Liest den Verlauf noch einmal ein' : 'Liest den Verlauf ein')

/** Phasen, in denen die Zeile die Dauer der Phase selbst zeigt (statt der Zeit seit der Nachricht). */
export function ownClock(p: WaitEventLike | null | undefined): boolean {
  return !!p && p.phase !== 'prompt' && p.phase !== 'retry'
}

/** Darf die Zeile "Vorziehen" bzw. die Frage "Prüfung pausieren und weiterarbeiten?" zeigen? */
export function yieldOffer(p: WaitEventLike | null | undefined): 'ask' | 'button' | null {
  if (!p || p.phase !== 'gpu_wait' || !p.preemptible) return null
  return p.ask ? 'ask' : 'button'
}
