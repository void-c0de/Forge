// Wartet Forge im offenen Chat auf den Benutzer? Fragen, Freigaben - und wohin eine Antwort geht, die man einfach unten ins Eingabefeld schreibt.
import { useSyncExternalStore } from 'react'
import type { AskPrompt, PermissionPrompt, State } from './store'

type S = Pick<State, 'permissions' | 'asks' | 'runs' | 'bgTasks' | 'activeRunId' | 'session'>
/** Gehoert der Auftrag zum offenen Chat? Auch einer, der im Hintergrund laeuft. */
const meiner = (s: S, runId: string): boolean => runId === s.activeRunId || (!!s.session && (s.runs.find((r) => r.runId === runId) ?? s.bgTasks.find((t) => t.id === runId))?.sessionId === s.session.id)

const KEINE_P: PermissionPrompt[] = []
const KEINE_A: AskPrompt[] = []
/** Offene Freigaben bzw. Fragen dieses Chats; ohne offene immer dieselbe leere Liste (nichts zeichnet neu). */
export function freigabenVon(s: S): PermissionPrompt[] { return s.permissions.length ? s.permissions.filter((p) => meiner(s, p.runId)) : KEINE_P }
export function fragenVon(s: S): AskPrompt[] { return s.asks.length ? s.asks.filter((p) => meiner(s, p.runId)) : KEINE_A }
export function anfrageOffen(s: S): boolean { return s.permissions.some((p) => meiner(s, p.runId)) || s.asks.some((p) => meiner(s, p.runId)) }

export interface AntwortZiel {
  /** Text im leeren Feld, z. B. „Eigene Antwort“ */
  platzhalter: string
  /** Name des Knopfs statt „Senden“ */
  knopf: string
  antworte: (text: string) => void
}
/** Karten, die eine eigene Antwort annehmen, melden sich hier an; die juengste gilt. */
const ziele: AntwortZiel[] = []
const abos = new Set<() => void>()
const melde = (): void => abos.forEach((f) => f())
export function meldeAntwortZiel(z: AntwortZiel): () => void {
  ziele.push(z)
  melde()
  return () => { const i = ziele.indexOf(z); if (i >= 0) ziele.splice(i, 1); melde() }
}
export const antwortZiel = (): AntwortZiel | null => ziele[ziele.length - 1] ?? null
export function useAntwortZiel(): AntwortZiel | null {
  return useSyncExternalStore((f) => { abos.add(f); return () => abos.delete(f) }, antwortZiel, antwortZiel)
}
