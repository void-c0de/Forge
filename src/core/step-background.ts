// Welle 74: einen laufenden Befehl (run_command, verify) in den Hintergrund schieben, ohne ihn zu unterbrechen. runShell meldet hier den Prozess
// des gerade laufenden Schritts an; beim Verschieben uebernimmt ihn die Prozessliste des Chats, und der Schritt endet sofort mit „laeuft im
// Hintergrund weiter“. Das Ergebnis kommt spaeter als Hinweis hinten an den Verlauf (agent.ts bzw. main/bg-tasks-wire.ts).
import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChildProcess } from 'node:child_process'
import type { BackgroundInfo } from './types'
import type { BackgroundRegistry } from './tools/background'
import { trimOutput } from './tools/output'

export interface ShellUebergabe { command: string; child: ChildProcess; output: string; startedAt: number }
export interface StepScope {
  runId: string
  callId: string
  background: BackgroundRegistry
  /** Prozess abgeben (runShell). null = gerade laeuft keiner. */
  abgeben: (() => ShellUebergabe | null) | null
  /** Warum sich dieser Schritt nicht verschieben laesst. */
  fest?: string
  /** Verschoben: der Schritt ist damit zu Ende. */
  moved?: { info: BackgroundInfo; output: string }
}

export const stepScope = new AsyncLocalStorage<StepScope>()
const offen = new Map<string, StepScope>()
const key = (runId: string, callId: string): string => `${runId}:${callId}`

export async function inStep<T>(s: StepScope, fn: () => Promise<T>): Promise<T> {
  const k = key(s.runId, s.callId)
  offen.set(k, s)
  try { return await stepScope.run(s, fn) } finally { if (offen.get(k) === s) offen.delete(k) }
}

export function stepToBackground(runId: string, callId: string): { ok: boolean; id?: string; error?: string } {
  const s = offen.get(key(runId, callId))
  if (!s) return { ok: false, error: 'Der Schritt läuft nicht mehr.' }
  if (s.fest) return { ok: false, error: s.fest }
  const h = s.abgeben?.()
  if (!h) return { ok: false, error: 'Nur ein laufender Befehl lässt sich in den Hintergrund verschieben.' }
  s.moved = { info: s.background.adopt(h), output: h.output }
  return { ok: true, id: s.moved.info.id }
}

/** Wie oben, wartet aber kurz, wenn der Befehl gerade erst startet (Klick direkt nach dem Erscheinen der Zeile). */
export async function stepToBackgroundSoon(runId: string, callId: string, maxMs = 1500): Promise<{ ok: boolean; id?: string; error?: string }> {
  for (const bis = Date.now() + maxMs; ;) {
    const r = stepToBackground(runId, callId)
    if (r.ok || offen.get(key(runId, callId))?.fest || Date.now() >= bis) return r
    await new Promise((f) => setTimeout(f, 50))
  }
}

/** Anfang des Ergebnisses eines verschobenen Schritts (Modell und Anzeige erkennen ihn daran). */
export const STEP_MOVED = 'Der Benutzer hat diesen Befehl in den Hintergrund verschoben.'
export function movedText(m: NonNullable<StepScope['moved']>, maxLines: number): string {
  const id = m.info.id
  const bisher = m.output.trim() ? `\nBisherige Ausgabe:\n${trimOutput(m.output.trimEnd(), maxLines)}` : ''
  return `${STEP_MOVED} Er läuft als ${id} weiter. Arbeite am Nächsten weiter: Das Ergebnis bekommst du von selbst, sobald er fertig ist. Starte ihn nicht noch einmal. Bei Bedarf read_output id=${id} bzw. stop_process id=${id}.${bisher}`
}
