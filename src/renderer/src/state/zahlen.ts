// Welle 74: Messwerte der Auftraege des offenen Chats - EINE Quelle fuer den Reiter „Analyse“, die Statuszeile und ihre kleinen Fenster.
// Gerechnet wird in core/lauf-zahlen.ts und core/analyse.ts. Laufende Auftraege, abgebrochene und solche von vor dem Neustart zaehlen gleich.
import { auftragOhneZitat } from '../../../core/zitat'
import { useSyncExternalStore } from 'react'
import type { RunSummary, RunTelemetry } from '../../../core/types'
import { visibleUserText, isNotOwnMessage } from '../../../core/prompts/harness-display'
import { openPanel, type State } from './store'

export interface LaufEintrag { runId: string; telemetry: RunTelemetry; live: boolean; status?: RunSummary['status'] }
type Teil = Pick<State, 'session' | 'activeRunId' | 'runTelemetry' | 'runs'>

/** Auftraege des offenen Chats mit Messwerten, aelteste zuerst. Der laufende zaehlt, sobald er eine Runde hinter sich hat. */
export function chatLaeufe(s: Teil): LaufEintrag[] {
  const sid = s.session?.id
  if (!sid) return []
  const at = new Map<string, { t: RunTelemetry; at: number; status?: RunSummary['status'] }>()
  for (const [id, r] of Object.entries(s.session?.runRecords ?? {})) if (r.telemetry) at.set(id, { t: r.telemetry, at: r.endedAt, status: r.status })
  for (const r of s.runs) if (r.sessionId === sid && s.runTelemetry[r.runId]) at.set(r.runId, { t: s.runTelemetry[r.runId]!, at: r.endedAt ?? Number.MAX_SAFE_INTEGER, status: r.status })
  const live = s.activeRunId
  if (live && s.runTelemetry[live] && !at.has(live)) at.set(live, { t: s.runTelemetry[live]!, at: Number.MAX_SAFE_INTEGER, status: 'running' })
  return [...at].filter(([, x]) => x.t.rounds > 0 || (x.t.requests?.length ?? 0) > 0).sort((a, b) => a[1].at - b[1].at)
    .map(([runId, x]) => ({ runId, telemetry: x.t, live: runId === live, ...(x.status ? { status: x.status } : {}) }))
}

/** Auftrag, dessen Zahlen „jetzt“ gelten: der laufende nach seiner ersten Runde, sonst der letzte dieses Chats. */
export function letzterLauf(s: Teil): RunTelemetry | null { return chatLaeufe(s).at(-1)?.telemetry ?? null }

/** Was der Benutzer in diesem Auftrag geschrieben hat (Anfang), damit man ihn wiedererkennt. */
export function auftragText(s: Pick<State, 'session'>, runId: string): string {
  const m = s.session?.messages.find((x) => x.role === 'user' && (x as { runId?: string }).runId === runId && !isNotOwnMessage(x))
  return m ? auftragOhneZitat(visibleUserText(m.content), m.zitate).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
}

// Welcher Auftrag im Reiter gezeigt wird (null = der letzte) und fuer welchen Umfang (null = passend: mit Chat der Lauf, ohne Chat alles)
export type Umfang = 'lauf' | 'chat' | 'alles'
let wahl: string | null = null
let umfang: Umfang | null = null
const hoerer = new Set<() => void>()
export function waehleLauf(runId: string | null): void { wahl = runId; hoerer.forEach((h) => h()) }
export function useGewaehlterLauf(): string | null { return useSyncExternalStore((h) => { hoerer.add(h); return () => { hoerer.delete(h) } }, () => wahl, () => wahl) }
export function waehleUmfang(u: Umfang | null): void { umfang = u; hoerer.forEach((h) => h()) }
export function useUmfang(): Umfang | null { return useSyncExternalStore((h) => { hoerer.add(h); return () => { hoerer.delete(h) } }, () => umfang, () => umfang) }
/** Analyse oeffnen, mit runId gleich bei diesem Auftrag („Statistik“ am Ende eines Laufs), mit 'alles' gleich bei den Zahlen aller Chats. */
export function openAnalyse(runId?: string, was: Umfang | null = null): void { umfang = was; waehleLauf(runId ?? null); openPanel('analyse') }
