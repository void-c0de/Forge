// Linke Leiste: was in welcher Reihenfolge steht (docs/design/DESIGN.md, "Aufbau" → Links). Reine Funktionen, getestet in
// test/w74-geruest.test.tsx und test/w74-liste.test.ts. Die Reihenfolge selbst macht core/chat-ordnung.ts (dieselbe Regel wie am Handy);
// hier kommen Suche, Stand, Entwuerfe und „Mehr (12)“ dazu.
import type { BgTaskInfo, ProjectFolder, RunSummary, SessionSummary } from '../../../core/types'
import { istLeererChat, ordneChats } from '../../../core/chat-ordnung'
import { chatPlace, projectPathKey } from '../../../core/project-root'
import { itemStatus, matchesFilter, projectDisplayName, type HistoryItem, type ItemStatus } from './history'

export interface LeistenChat { item: HistoryItem; zweige: HistoryItem[] }
export interface LeistenGruppe {
  /** Projektordner; '' = „Ohne Projekt“ */
  cwd: string
  name: string
  chats: LeistenChat[]
  /** Zahl der Chats samt Abzweigen (steht da, wenn das Projekt zugeklappt ist) */
  zahl: number
  /** in einem der Chats arbeitet gerade etwas */
  laeuft: boolean
  /** Projekt steht fest oben (per Ziehen oder im Menue) */
  angeheftet: boolean
}
export interface Leiste { gruppen: LeistenGruppe[]; archiv: HistoryItem[]; leer: boolean }

/** Unveraenderte Zeilen behalten ihr Objekt: Aendert sich der Stand EINES Chats, zeichnet React nur dessen Zeile neu, nicht hunderte. */
const zuvor = new WeakMap<SessionSummary, HistoryItem>()
function stabil(i: HistoryItem): HistoryItem {
  const alt = zuvor.get(i.summary)
  if (alt && alt.status === i.status && alt.isFork === i.isFork) return alt
  zuvor.set(i.summary, i)
  return i
}

const arbeitet = (i: HistoryItem): boolean => i.status === 'running' || i.status === 'waiting'

const mitAllen = (c: LeistenChat): HistoryItem[] => [c.item, ...c.zweige]

/** Ort eines Chats: Vergleichsschluessel des Projekts, '' = „Ohne Projekt“. */
const ortKey = (s: Pick<SessionSummary, 'cwd' | 'noFolder' | 'project'>, projects: readonly string[]): string => {
  const at = chatPlace(s, projects)
  return at.kind === 'project' ? projectPathKey(at.cwd) : ''
}

/** Neuer Chat, in dem noch nichts abgeschickt wurde: steht sofort in der Leiste, als Datei gibt es ihn erst nach dem ersten Senden. */
export interface Entwurf { id: string; /** Projekt- oder Arbeitsordner; '' = ohne Projekt */ cwd: string; /** angelegt bzw. zuletzt mit „Neuer Chat“ geholt */ at: number; /** selbst gewaehlte Ordner (nur ohne Projekt) */ ordner?: ProjectFolder[] }
const VOR = 'entwurf:'
export const istEntwurf = (id: string): boolean => id.startsWith(VOR)
let zaehler = 0
// mit Uhrzeit: neue Chats mit Text kommen nach dem Neustart wieder, ihre Kennung darf dann nicht noch einmal vergeben werden
export const entwurfId = (): string => `${VOR}${Date.now().toString(36)}-${++zaehler}`

const entwurfZeilen = new WeakMap<Entwurf, SessionSummary>()
function alsZeile(e: Entwurf): SessionSummary {
  let s = entwurfZeilen.get(e)
  if (!s) { s = { id: e.id, title: '', cwd: e.cwd, updatedAt: e.at, createdAt: e.at, lastUserAt: e.at, messageCount: 0, ...(e.cwd ? {} : { noFolder: true }) }; entwurfZeilen.set(e, s) }
  return s
}
/** Entwurf an demselben Ort (ein leerer neuer Chat je Ort genuegt). */
export function entwurfHier(entwuerfe: readonly Entwurf[], cwd: string, projects: readonly string[]): Entwurf | undefined {
  const k = ortKey(alsZeile({ id: '', cwd, at: 0 }), projects)
  return entwuerfe.find((e) => ortKey(alsZeile(e), projects) === k)
}
/** Aus diesem Entwurf wurde dieser Chat: Kopf und Zeile gehen ohne Ruck ineinander ueber. */
const ausEntwurf = new Map<string, string>()
export function wurdeChat(entwurf: string, chat: string): void { ausEntwurf.set(chat, entwurf) }
export const zeilenSchluessel = (id: string): string => ausEntwurf.get(id) ?? id

export function leiste(o: {
  sessions: readonly SessionSummary[]; runs: RunSummary[]; suche?: string; projects?: string[]
  /** fertig und noch nicht angesehen? (core/gesehen.ts) */
  neu?: (id: string, endedAt: number) => boolean
  /** angeheftete Projekte in gezogener Reihenfolge (settings.ui.pinnedProjects) */
  angeheftet?: readonly string[]
  waiting?: ReadonlySet<string>; names?: Record<string, string>; entwuerfe?: readonly Entwurf[]
}): Leiste {
  const projects = o.projects ?? []
  const suche = (o.suche ?? '').trim()
  const status = (s: SessionSummary): ItemStatus => itemStatus(s.id, o.runs, (ende) => o.neu?.(s.id, ende) ?? false, o.waiting, s.lastRun)
  // Ein vom Handy angelegter leerer Chat am selben Ort ist derselbe „Neue Chat“ (main/neuer-chat.ts benutzt ihn beim Senden weiter)
  const entwuerfe = suche ? [] : (o.entwuerfe ?? []).map(alsZeile)
  const orte = new Set(entwuerfe.map((e) => ortKey(e, projects)))
  const da = o.sessions.filter((s) => matchesFilter(s, suche) && !(orte.size && istLeererChat(s) && orte.has(ortKey(s, projects)) && !status(s)))
  const { bloecke, archiv } = ordneChats([...entwuerfe, ...da], { projects, angeheftet: o.angeheftet ?? [], leere: !suche })
  const zeile = (s: SessionSummary): HistoryItem => stabil({ summary: s, status: istEntwurf(s.id) ? null : status(s), isFork: !!s.parentId })
  const gruppen = bloecke.map((b): LeistenGruppe => {
    const chats = b.chats.map((c): LeistenChat => ({ item: zeile(c.chat), zweige: c.zweige.map(zeile) }))
    const alle = chats.flatMap(mitAllen)
    return { cwd: b.cwd, name: b.cwd ? projectDisplayName(b.cwd, o.names) : OHNE_PROJEKT, chats, zahl: alle.length, laeuft: alle.some(arbeitet), angeheftet: b.angeheftet }
  })
  return { gruppen, archiv: archiv.map(zeile), leer: gruppen.length === 0 && archiv.length === 0 }
}
export const OHNE_PROJEKT = 'Ohne Projekt'

/** So viele Chats zeigt ein Projekt; der Rest kommt mit „Mehr (12)“. */
export const BLOCK_MAX = 8
/** Was gerade zu sehen ist: zugeklappte Projekte, mit „Mehr“ aufgezogene, der offene Chat (der ist nie versteckt). */
export interface Sicht { zu?: (cwd: string) => boolean; ganz?: (cwd: string) => boolean; offen?: string | null }
export function ausschnitt(g: LeistenGruppe, s: Sicht): { chats: LeistenChat[]; mehr: number; mehrLaeuft: boolean } {
  if (g.chats.length <= BLOCK_MAX || s.ganz?.(g.cwd)) return { chats: g.chats, mehr: 0, mehrLaeuft: false }
  const fest = g.chats.filter((c) => c.item.summary.pinned).length
  const chats: LeistenChat[] = [], weg: LeistenChat[] = []
  g.chats.forEach((c, i) => (i < Math.max(BLOCK_MAX, fest) || mitAllen(c).some((x) => x.summary.id === s.offen) ? chats : weg).push(c))
  const rest = weg.flatMap(mitAllen)
  return { chats, mehr: rest.length, mehrLaeuft: rest.some(arbeitet) }
}

/** IDs von oben nach unten, wie sie dastehen (Chat darueber/darunter, Auswahl mit Umschalt). Der offene Chat zaehlt auch im zugeklappten Projekt. */
export function reihenfolge(l: Leiste, s: Sicht = {}): string[] {
  return l.gruppen.flatMap((g) => {
    const ids = ausschnitt(g, s).chats.flatMap((c) => mitAllen(c).map((i) => i.summary.id))
    return s.zu?.(g.cwd) ? ids.filter((id) => id === s.offen) : ids
  })
}

/** Neu geladene Liste: Unveraenderte Eintraege behalten ihr Objekt, damit React nur die geaenderten Zeilen zeichnet. */
export function gleicheBehalten(alt: SessionSummary[], neu: SessionSummary[]): SessionSummary[] {
  const vor = new Map(alt.map((s) => [s.id, s]))
  let anders = alt.length !== neu.length
  const out = neu.map((n, i) => {
    const a = vor.get(n.id)
    const r = a && JSON.stringify(a) === JSON.stringify(n) ? a : n
    if (r !== alt[i]) anders = true
    return r
  })
  return anders ? out : alt
}

/** Auswahl nach einem Klick: Strg = einen dazu/weg, Umschalt = alles vom letzten Klick bis hier, sonst keine Auswahl. */
export function neueAuswahl(auswahl: ReadonlySet<string>, order: readonly string[], anker: string | null, id: string, taste: { strg: boolean; umschalt: boolean }): Set<string> {
  if (taste.umschalt) {
    const a = order.indexOf(anker ?? id), b = order.indexOf(id)
    if (a < 0 || b < 0) return new Set([id])
    return new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1))
  }
  if (!taste.strg) return new Set()
  const next = new Set(auswahl)
  if (!next.delete(id)) next.add(id)
  // der offene Chat gehoert dazu, sobald man mit Strg weitere waehlt
  if (auswahl.size === 0 && anker && anker !== id && order.includes(anker)) next.add(anker)
  return next
}

/** Projekt, in dem ein Chat gerade steht ('' = „Ohne Projekt“). */
export function projektVon(s: SessionSummary, projects: readonly string[]): string {
  const at = chatPlace(s, projects)
  return at.kind === 'project' ? at.cwd : ''
}

export interface Nebenher { id: string; sessionId: string; titel?: string; stand?: string; /** Hintergrund-Auftrag (sonst: Lauf in einem anderen Chat) */ aufgabe: boolean; /** Freigabe oder Frage offen: kommt ohne dich nicht weiter */ wartet?: boolean }
/** Was gerade laeuft, ohne dass man es vor sich hat: Hintergrund-Auftraege und Laeufe in anderen Chats. Zahl im Kopf und Reiter „Hintergrund“.
 *  fragen = offene Freigaben und Fragen (state.permissions, state.asks). */
export function laeuftNebenher(tasks: readonly BgTaskInfo[], runs: readonly RunSummary[], offen: string | null, ...fragen: readonly (readonly { runId: string }[])[]): Nebenher[] {
  const fragt = (id: string): { wartet?: true } => (fragen.some((l) => l.some((x) => x.runId === id)) ? { wartet: true } : {})
  const out: Nebenher[] = tasks.filter((t) => t.status === 'queued' || t.status === 'running' || t.status === 'paused')
    .map((t) => ({ id: t.id, sessionId: t.sessionId, titel: t.title, stand: t.step, aufgabe: true, ...(t.waiting ? { wartet: true } : fragt(t.id)) }))
  const da = new Set(out.map((x) => x.id))
  for (const r of runs) if ((r.status === 'queued' || r.status === 'running') && r.sessionId !== offen && !da.has(r.runId)) out.push({ id: r.runId, sessionId: r.sessionId, aufgabe: false, ...fragt(r.runId) })
  return out
}
