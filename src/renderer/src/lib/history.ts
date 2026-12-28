// Welle 9 (Agent UI-C): Verlauf wie Claude Desktop – reine Funktionen (ohne DOM, ohne Store), getestet in w9-ui.test.ts.
import type { SessionSummary, RunSummary } from '../../../core/types'
import { basename } from './paths'
import { pathStyleKey } from '../../../core/platform'
import { titelAnzeige } from '../../../core/title'

/** Lauf-Status eines Chat-Eintrags: running = pulsierender Punkt, waiting = wartet auf eine Freigabe (Welle 18),
 *  done = gruener Haken (10 Min), failed = rot. */
export type ItemStatus = 'running' | 'queued' | 'waiting' | 'done' | 'failed' | null
export interface HistoryItem { summary: SessionSummary; status: ItemStatus; isFork: boolean }

/** Titel zum Anzeigen: ohne interne Hinweise („[Harness] …“ stand frueher manchmal mit im Titel), nie leer. */
export function chatTitel(title: string | undefined): string {
  const t = title ?? ''
  const vor = t.split('[Harness]')[0].replace(/\s+/g, ' ').trim()
  const rest = vor || t.replace(/\[Harness\]/g, ' ').replace(/\s+/g, ' ').trim()
  return titelAnzeige(rest)
}

/** Name eines Abzweigs unter seinem Chat: nur das, was ihn unterscheidet („Suche (vor dem Zurückspulen)“ → „Vor dem Zurückspulen“). */
export function zweigTitel(zweig: string | undefined, chat: string | undefined): string {
  const z = chatTitel(zweig), c = chatTitel(chat)
  if (!z.startsWith(c)) return z
  const rest = z.slice(c.length).trim().replace(/^[(–—:-]+\s*|\s*\)$/g, '').trim()
  return rest ? rest[0].toLocaleUpperCase('de-DE') + rest.slice(1) : z
}

// Windows-Pfade ohne Gross/Klein, Linux-Pfade exakt (Linux-Port)
const norm = (p: string): string => pathStyleKey(p)

/**
 * Status aus dem juengsten Lauf der Sitzung ableiten. waiting (Welle 18) = Lauf-IDs mit offener Freigabe-Frage.
 * lastRun (Welle 18) = in der Sitzung gemerktes Ende des letzten Laufs: gilt, wenn der Hauptprozess (noch) keinen Lauf dieser
 * Sitzung kennt - so bleibt der Status-Punkt auch nach einem Neustart (rot bis zum naechsten Lauf).
 * neu = fertig und noch nicht angesehen (core/gesehen.ts): voller grauer Punkt, bis man den Chat oeffnet.
 */
export function itemStatus(sessionId: string, runs: RunSummary[], neu: (endedAt: number) => boolean, waiting?: ReadonlySet<string>, lastRun?: SessionSummary['lastRun']): ItemStatus {
  let last: RunSummary | null = null
  for (const r of runs) if (r.sessionId === sessionId && (!last || r.startedAt > last.startedAt)) last = r
  const st = last ? last.status : lastRun?.status
  const endedAt = last ? (last.endedAt ?? last.startedAt) : lastRun?.endedAt ?? 0
  if (!st) return null
  if (st === 'running') return last && waiting?.has(last.runId) ? 'waiting' : 'running'
  if (st === 'queued') return 'queued'
  if (st === 'incomplete' || st === 'error') return 'failed'
  if (st === 'success' && neu(endedAt)) return 'done'
  return null
}

/** Suche: alle Woerter muessen in Titel, Tags oder Projektname vorkommen (Gross/klein egal). */
export function matchesFilter(s: SessionSummary, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = [chatTitel(s.title), ...(s.tags ?? []), basename(s.cwd)].join(' ').toLowerCase()
  return words.every((w) => hay.includes(w.replace(/^#/, '')))
}

/** Wunsch QoL: Anzeigename eines Projekts - eigener Name (Rechtsklick → Umbenennen) oder der Ordnername. */
export function projectDisplayName(cwd: string, names?: Record<string, string>): string {
  if (names) {
    const k = norm(cwd)
    for (const [p, n] of Object.entries(names)) if (norm(p) === k && n.trim()) return n.trim()
  }
  return basename(cwd) || cwd
}

/** Welle 18: Nachbar-Chat in der Seitenleiste (dir 1 = darunter, -1 = darueber); ohne offenen Chat der erste bzw. letzte. */
export function adjacentChat(order: string[], currentId: string | null, dir: 1 | -1): string | null {
  if (!order.length) return null
  const i = currentId ? order.indexOf(currentId) : -1
  if (i < 0) return dir > 0 ? order[0] : order[order.length - 1]
  const j = i + dir
  return j >= 0 && j < order.length ? order[j] : null
}

/**
 * Welle 74: Ein Projekt nach oben ziehen heftet es an. pins = bisher angeheftete Projekte in ihrer Reihenfolge; `dragged` kommt vor
 * (bzw. mit after=true hinter) `target`. Ist das Ziel nicht angeheftet, kommt es hinter die angehefteten - darunter ordnet die Zeit.
 */
export function moveProject(pins: readonly string[], dragged: string, target: string, after = false): string[] {
  if (norm(dragged) === norm(target)) return [...pins]
  const rest = pins.filter((p) => norm(p) !== norm(dragged))
  const i = rest.findIndex((p) => norm(p) === norm(target))
  rest.splice(i < 0 ? rest.length : after ? i + 1 : i, 0, dragged)
  return rest
}

/** Relative Zeit: "gerade eben", "vor 5 Min", "vor 3 Std", "gestern", "vor 4 Tagen", sonst Datum. */
export function relativeTime(ts: number, now: number): string {
  const diff = Math.max(0, now - ts)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return 'gerade eben'
  if (min < 60) return `vor ${min} Min`
  const d = new Date(ts), n = new Date(now)
  const dayStart = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((dayStart(n) - dayStart(d)) / 86_400_000)
  if (days === 0) return `vor ${Math.floor(min / 60)} Std`
  if (days === 1) return 'gestern'
  if (days < 7) return `vor ${days} Tagen`
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: d.getFullYear() === n.getFullYear() ? undefined : '2-digit' })
}

/** Tags aus Komma-Eingabe: getrimmt, ohne #, ohne Dubletten, max 8, je max 24 Zeichen. */
export function parseTags(input: string): string[] {
  const out: string[] = []
  for (const raw of input.split(',')) {
    const t = raw.trim().replace(/^#/, '').slice(0, 24)
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t)
  }
  return out.slice(0, 8)
}
