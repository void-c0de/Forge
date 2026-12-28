// Welle 74: EINE Regel, in welcher Reihenfolge Chats und Projekte stehen - am PC (Leiste links) und am Handy (docs/design/DESIGN.md,
// "Chats ordnen und benennen"). Rein, ohne Node-Importe: Hauptprozess, Renderer, App und Tests benutzen dieselben Funktionen.
//
//   Das Neueste steht oben. Neu = zuletzt angelegt oder zuletzt vom Benutzer SELBST beschrieben (lastUserAt). Umbenennen, Oeffnen,
//   Lesebestaetigungen, ein Lauf im Hintergrund, ein neuer Titel, Lernen, Verschieben und Abzweigen aendern nichts daran.
//   Bloecke = Projekte und „Ohne Projekt“, alle nach ihrem neuesten Chat. Angeheftete Projekte stehen davor (in gezogener
//   Reihenfolge), angeheftete Chats oben in ihrem Block. Abzweige haengen unter ihrem Chat und zaehlen fuer ihn mit; ein angehefteter
//   Abzweig steht als eigene Zeile oben in seinem Block.
import { chatPlace, projectPathKey } from './project-root'
import { isNotOwnMessage } from './prompts/harness-display'

/** Was die Regel von einem Chat wissen muss (SessionSummary am PC und in der App passen beide). */
export interface OrdnungsChat {
  id: string
  cwd: string
  title?: string
  updatedAt?: number
  createdAt?: number
  lastUserAt?: number
  pinned?: boolean
  archived?: boolean
  parentId?: string
  noFolder?: boolean
  project?: string
  messageCount?: number
}

interface Nachricht { role: string; content: string; createdAt: number; fixRun?: string; /** versteckte Nachfrage von Forge (Titel) */ hidden?: unknown }

/** Zeitpunkt der letzten eigenen Nachricht in einem Verlauf (Hinweise und versteckte Fragen von Forge und Fix-Laeufe des Pruefers zaehlen nicht); 0 = keine. */
export function letzteEigene(messages: readonly Nachricht[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role === 'user' && !m.fixRun && !m.hidden && m.createdAt > 0 && !isNotOwnMessage(m)) return m.createdAt
  }
  return 0
}

/** Wann hat der Benutzer hier zuletzt geschrieben? Gemerkter Zeitpunkt, bei alten Chats aus dem Verlauf, sonst wann er angelegt wurde. */
export function zuletztGeschrieben(s: { lastUserAt?: number; createdAt: number; messages: readonly Nachricht[] }): number {
  if (typeof s.lastUserAt === 'number' && s.lastUserAt > 0) return s.lastUserAt
  return (Array.isArray(s.messages) ? letzteEigene(s.messages) : 0) || s.createdAt || 0
}

/** Zeit, nach der ein Listeneintrag einsortiert wird. updatedAt nur, wenn ein aelterer PC lastUserAt noch nicht schickt. */
export const neuZeit = (s: OrdnungsChat): number => s.lastUserAt ?? s.updatedAt ?? s.createdAt ?? 0

/** Ordner fuer einen neuen Chat an derselben Stelle wie dieser (chatPlace): sein Projekt, auch nach dem Verschieben, sonst sein Ordner; null = ohne Projekt. */
export function neuBei(s: { cwd: string; noFolder?: boolean; project?: string }): string | null {
  if (s.project !== undefined) return s.project || null
  return s.noFolder ? null : s.cwd
}

/** Neu angelegt und noch nichts geschrieben: Davon genuegt einer je Ort. Umbenannt oder angeheftet = der Benutzer will ihn behalten. */
export function istLeererChat(s: OrdnungsChat & { titleManual?: boolean }): boolean {
  const t = (s.title ?? '').trim()
  return s.messageCount === 0 && !s.archived && !s.pinned && !s.parentId && !s.titleManual && (!t || t === 'Neue Unterhaltung')
}

/** Ein Chat mit seinen Abzweigen. neu = juengste Zeit aus allen zusammen. */
export interface ChatGruppe<T> { chat: T; zweige: T[]; neu: number }
export interface Block<T> {
  /** Projektordner; '' = „Ohne Projekt“ */
  cwd: string
  chats: ChatGruppe<T>[]
  neu: number
  angeheftet: boolean
}

/** Abzweige unter ihren Chat haengen, beides das Neueste zuerst. Fehlt der Chat hier (geloescht, verschoben) oder ist der Abzweig selbst angeheftet, ist er eine eigene Zeile. */
export function mitZweigen<T extends OrdnungsChat>(chats: readonly T[]): ChatGruppe<T>[] {
  const byId = new Map(chats.map((c) => [c.id, c]))
  /** oberster Chat der Kette (ein Abzweig vom Abzweig gehoert zum selben Chat) */
  const wurzel = (c: T): string => {
    let at = c
    const seen = new Set<string>()
    for (;;) {
      const up = at.parentId && !at.pinned ? byId.get(at.parentId) : undefined
      if (!up) return at.id
      seen.add(at.id)
      if (seen.has(up.id)) return c.id // Ring (kaputte Daten): eigene Zeile
      at = up
    }
  }
  const out = new Map<string, ChatGruppe<T>>()
  for (const c of chats) {
    const w = wurzel(c)
    const g = out.get(w) ?? { chat: byId.get(w)!, zweige: [], neu: 0 }
    if (w !== c.id) g.zweige.push(c)
    g.neu = Math.max(g.neu, neuZeit(c))
    out.set(w, g)
  }
  const list = [...out.values()]
  for (const g of list) g.zweige.sort((a, b) => neuZeit(b) - neuZeit(a))
  return list.sort((a, b) => b.neu - a.neu)
}

/**
 * Die Regel. projects = bekannte Projektordner (zuletzt benutzte zuerst), angeheftet = angeheftete Projekte in gezogener Reihenfolge,
 * leere = auch Projekte ohne Chats zeigen (bei einer Suche nicht). Archivierte stehen nur in archiv (auch angeheftete).
 */
export function ordneChats<T extends OrdnungsChat>(chats: readonly T[], o: { projects?: readonly string[]; angeheftet?: readonly string[]; leere?: boolean } = {}): { bloecke: Block<T>[]; archiv: T[] } {
  const projects = o.projects ?? []
  const orte = new Map<string, { cwd: string; items: T[] }>()
  const ort = (cwd: string): { cwd: string; items: T[] } => {
    const k = cwd ? projectPathKey(cwd) : ''
    let g = orte.get(k)
    if (!g) { g = { cwd, items: [] }; orte.set(k, g) }
    return g
  }
  if (o.leere) for (const p of projects) ort(p)
  const archiv: T[] = []
  for (const c of chats) {
    if (c.archived) { archiv.push(c); continue }
    const at = chatPlace(c, projects)
    ort(at.kind === 'project' ? at.cwd : '').items.push(c)
  }
  const rang = new Map<string, number>()
  for (const p of o.angeheftet ?? []) { const k = projectPathKey(p); if (!rang.has(k)) rang.set(k, rang.size) }
  const bloecke = new Map<string, Block<T>>()
  for (const [k, g] of orte) {
    const alle = mitZweigen(g.items)
    bloecke.set(k, {
      cwd: g.cwd, neu: alle[0]?.neu ?? 0, angeheftet: !!k && rang.has(k),
      chats: [...alle.filter((x) => x.chat.pinned), ...alle.filter((x) => !x.chat.pinned)]
    })
  }
  // Ein Projekt ohne Chats hat keine eigene Zeit. Es steht direkt ueber den Projekten, die laut Liste laenger nicht benutzt wurden.
  let danach = 0
  for (const p of [...projects].reverse()) {
    const b = bloecke.get(projectPathKey(p))
    if (!b) continue
    if (!b.chats.length) b.neu = danach
    danach = Math.max(danach, b.neu)
  }
  const stelle = new Map(projects.map((p, i) => [projectPathKey(p), i]))
  const r = (k: string): number => (k ? rang.get(k) : undefined) ?? Infinity
  const sorted = [...bloecke].sort(([ka, a], [kb, b]) => {
    const ra = r(ka), rb = r(kb)
    if (ra !== rb) return ra - rb
    return (b.neu - a.neu) || ((stelle.get(ka) ?? Infinity) === (stelle.get(kb) ?? Infinity) ? 0 : (stelle.get(ka) ?? Infinity) - (stelle.get(kb) ?? Infinity))
  })
  return { bloecke: sorted.map(([, b]) => b), archiv: archiv.sort((a, b) => neuZeit(b) - neuZeit(a)) }
}

/** „Zuletzt“ am Handy: die n neuesten Chats aus allen Ordnern (ohne Archiv). */
export function zuletzt<T extends OrdnungsChat>(chats: readonly T[], n = 4): T[] {
  return chats.filter((c) => !c.archived).sort((a, b) => neuZeit(b) - neuZeit(a)).slice(0, n)
}
