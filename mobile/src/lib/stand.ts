// Zweite Zeile und Punkt einer Chatzeile (rein): was dort zuletzt war, in Worten.
import { ago } from './format'
import { neuZeit } from './sessions'
import type { AskPrompt, BgTaskInfo, PermissionPrompt, RunSummary, SessionSummary } from './types'

export interface Stand { text: string; punkt: '' | 'l' | 'n' | 'f' }
export function standVon(s: SessionSummary, o: { runs: readonly RunSummary[]; permissions: readonly PermissionPrompt[]; asks: readonly AskPrompt[]; neu?: boolean; jetzt?: number }): Stand {
  const lauf = o.runs.filter((r) => r.sessionId === s.id && (r.status === 'running' || r.status === 'queued'))
  const ids = new Set(lauf.map((r) => r.runId))
  if (o.asks.some((a) => ids.has(a.runId))) return { text: 'wartet auf deine Antwort', punkt: 'l' }
  if (o.permissions.some((p) => ids.has(p.runId))) return { text: 'wartet auf deine Erlaubnis', punkt: 'l' }
  if (lauf.some((r) => r.status === 'running')) return { text: 'arbeitet gerade', punkt: 'l' }
  if (lauf.length) return { text: 'wartet, bis der PC frei ist', punkt: 'l' }
  const punkt = o.neu ? 'n' : ''
  if (s.messageCount === 0) return { text: 'noch leer', punkt: '' }
  const st = s.lastRun?.status
  if (st === 'aborted') return { text: 'angehalten', punkt }
  if (st === 'error') return { text: 'mit einem Fehler beendet', punkt: 'f' }
  if (st === 'incomplete') return { text: 'nicht ganz fertig', punkt }
  if (s.stand) return { text: s.stand.text, punkt }
  const z = s.diff
  if (z && (z.added || z.removed)) return { text: `+${z.added} −${z.removed} Zeilen`, punkt }
  return { text: ago(neuZeit(s), o.jetzt), punkt }
}

/**
 * Wo wartet Forge auf dich (Frage oder Erlaubnis)? Fuer die Punkte in der unteren Leiste. Ein Auftrag im Hintergrund zaehlt nur dort (seine
 * Kennung ist die Nummer des Laufs). vorn = der Chat, den du gerade vor dir hast: Er zaehlt nicht, dort steht die Karte schon.
 */
export function wartetWo(o: { runs: readonly RunSummary[]; permissions: readonly PermissionPrompt[]; asks: readonly AskPrompt[]; hintergrund: readonly BgTaskInfo[] }, vorn?: string | null): { chats: boolean; hintergrund: boolean } {
  const offen = new Set([...o.asks, ...o.permissions].map((p) => p.runId))
  const hinten = new Set(o.hintergrund.map((t) => t.id))
  return {
    chats: o.runs.some((r) => offen.has(r.runId) && (r.status === 'running' || r.status === 'queued') && !hinten.has(r.runId) && r.sessionId !== vorn), // wie die Zeile in der Liste (standVon)
    hintergrund: o.hintergrund.some((t) => !!t.waiting || offen.has(t.id))
  }
}
