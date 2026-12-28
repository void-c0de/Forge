// Etappen-Fix: Etappen-Anzeige der App (pure Logik, ohne React) - welcher Lauf, ob laufend, wann sie verschwindet und wie ein
// Snapshot vom PC (Neuverbinden/App-Resume) den Stand nachzieht. Der PC zeigt die Etappen im Verlauf an der Stelle des Laufs;
// die App zeigt sie als Leiste unter dem Verlauf - die darf nach dem Laufende nicht stehen bleiben.
import type { RemoteSnapshot, RunSummary, RunTask } from './types'

/** So lange zeigt die App nach dem Laufende noch die Abschlusszeile ("Alle Etappen fertig"), danach verschwindet sie. */
export const STAGES_LINGER_MS = 4000

export interface StagesState {
  tasks: Record<string, RunTask[]>
  todoRuns: Record<string, boolean>
  notes: Record<string, string>
  /** runId -> Zeitpunkt des Laufendes (done/Abbruch/fataler Fehler), nur fuer Laeufe mit Etappen. */
  tasksEnded: Record<string, number>
}

export interface StageView {
  runId: string
  tasks: RunTask[]
  todo: boolean
  /** true = Lauf beendet, kurze Abschlusszeile statt Liste. */
  finished: boolean
  /** Laufende (nur bei finished) - fuer den Ausblende-Zeitpunkt. */
  endedAt?: number
}

const isLive = (r: RunSummary | undefined): boolean => !!r && (r.status === 'running' || r.status === 'queued')

/**
 * Welche Etappen zeigt der Chat? Nur die des laufenden Auftrags dieser Sitzung; nach dem Ende kurz die Abschlusszeile, danach
 * nichts mehr. Ein Lauf, den der PC nicht mehr als laufend fuehrt (Ende verpasst), zeigt ebenfalls nichts.
 */
export function stageView(
  s: StagesState & { activeRunId: string | null; runs: RunSummary[] },
  sessionId: string | undefined,
  now: number
): StageView | null {
  const runId = s.activeRunId && s.tasks[s.activeRunId]
    ? s.activeRunId
    : s.runs.filter((r) => r.sessionId === sessionId && s.tasks[r.runId]).sort((a, b) => b.startedAt - a.startedAt)[0]?.runId
  if (!runId) return null
  const tasks = s.tasks[runId]
  if (!tasks || tasks.length === 0) return null
  const todo = !!s.todoRuns[runId]
  const ended = s.tasksEnded[runId]
  if (ended !== undefined) return now - ended < STAGES_LINGER_MS ? { runId, tasks, todo, finished: true, endedAt: ended } : null
  const live = runId === s.activeRunId || isLive(s.runs.find((r) => r.runId === runId))
  return live ? { runId, tasks, todo, finished: false } : null
}

/** Text der Abschlusszeile. */
export function stagesDoneText(tasks: RunTask[], todo: boolean): string {
  const done = tasks.filter((t) => t.status === 'done').length
  if (done === tasks.length) return todo ? 'Todo-Liste erledigt' : 'Alle Etappen fertig'
  return `${todo ? 'Todo-Liste' : 'Etappen'} beendet – ${done}/${tasks.length} erledigt`
}

/** Laufende: laufende Etappen abschliessen (wie am PC: Etappe -> failed, Todo-Punkt -> open) und das Ende vermerken. */
export function endStages(s: StagesState, runId: string, now: number): Partial<StagesState> {
  const t = s.tasks[runId]
  if (!t) return {}
  return {
    tasks: t.some((x) => x.status === 'running') ? { ...s.tasks, [runId]: t.map((x) => (x.status === 'running' ? { ...x, status: s.todoRuns[runId] ? 'open' as const : 'failed' as const } : x)) } : s.tasks,
    tasksEnded: s.tasksEnded[runId] !== undefined ? s.tasksEnded : { ...s.tasksEnded, [runId]: now }
  }
}

/**
 * Snapshot vom PC (nach dem Neuverbinden bzw. wenn die App wieder in den Vordergrund kommt): aktuellen Etappenstand
 * uebernehmen. Hat die App das Ende eines Laufs verpasst (der PC fuehrt ihn nicht mehr als laufend), werden dessen laufende
 * Etappen abgeschlossen - die Anzeige verschwindet ohne Abschlusszeile. Aeltere PCs ohne stages: nur das Abschliessen.
 */
export function mergeSnapshotStages(s: StagesState, snap: Pick<RemoteSnapshot, 'runs' | 'stages' | 'notes'>): Partial<StagesState> {
  let tasks = s.tasks
  let todoRuns = s.todoRuns
  let notes = s.notes
  for (const [id, st] of Object.entries(snap.stages ?? {})) {
    if (!Array.isArray(st?.tasks)) continue
    tasks = { ...tasks, [id]: st.tasks }
    todoRuns = { ...todoRuns, [id]: !!st.todo }
  }
  for (const [id, text] of Object.entries(snap.notes ?? {})) if (typeof text === 'string') notes = { ...notes, [id]: text }
  const live = new Set((snap.runs ?? []).filter(isLive).map((r) => r.runId))
  for (const [id, t] of Object.entries(tasks)) {
    if (live.has(id) || snap.stages?.[id] || !t.some((x) => x.status === 'running')) continue
    tasks = { ...tasks, [id]: t.map((x) => (x.status === 'running' ? { ...x, status: todoRuns[id] ? 'open' as const : 'failed' as const } : x)) }
  }
  return { tasks, todoRuns, notes }
}
