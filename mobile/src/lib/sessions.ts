// Welle 18/74 (Android-App): Sitzungsliste gruppieren - je Projekt und „Ohne Projekt“, archivierte Chats in einem eigenen Bereich ganz unten
// (zugeklappt; bei einer Suche mit Treffern offen). Die Reihenfolge macht dieselbe Regel wie am PC (src/core/chat-ordnung.ts).
// Rein, getestet in mobile/test/welle18-app.test.ts und test/w74-liste.test.ts.
import type { SessionSummary } from './types'
import { basename } from './format'
import { neuZeit, ordneChats, zuletzt } from '../../../src/core/chat-ordnung'

/** Die neuesten Chats aus allen Ordnern („Zuletzt“) und die Zeit, nach der sortiert wird. */
export { neuZeit, zuletzt }
/** Titel zum Anzeigen, nie leer: ohne Thema „Neuer Chat“ (wie am PC). */
export { chatTitel } from '../../../src/renderer/src/lib/history'

export interface SessionGroup {
  key: string; title: string; icon: string
  /** von oben nach unten, Abzweige direkt unter ihrem Chat */
  items: SessionSummary[]
  /** IDs der Abzweige (eingerueckt zeigen) */
  zweige: ReadonlySet<string>
  project?: boolean
}

/** Welle 18c: Schluessel der Gruppe "Ohne Projekt" (Chats ohne Projektordner, statt je Datums-Arbeitsordner). */
export const NO_PROJECT = '__noproject'

/** Suche wie bisher: Titel oder Projektpfad (Gross/Klein egal). */
export function matchesSession(s: SessionSummary, needle: string): boolean {
  const n = needle.trim().toLowerCase()
  return !n || (s.title || '').toLowerCase().includes(n) || s.cwd.toLowerCase().includes(n)
}

/**
 * Gruppen der Liste (ohne Archiv) und die archivierten Chats. Gruppen nach ihrem neuesten Chat, in jeder das Neueste oben, Angeheftete
 * davor. Archiviert gewinnt vor angeheftet. projects = Projektliste vom PC (Unterordner und zugeordnete Chats stehen beim Projekt).
 * leere = auch Projekte ohne Chats zeigen, wie die Leiste am PC (bei einer Suche nicht).
 */
export function groupAppSessions(sessions: SessionSummary[], q: string, projects: readonly string[] = [], leere = false): { groups: SessionGroup[]; archived: SessionSummary[] } {
  const { bloecke, archiv } = ordneChats(sessions.filter((s) => matchesSession(s, q)), { projects, leere })
  const groups = bloecke.map(({ cwd, chats }): SessionGroup => ({
    ...(cwd ? { key: cwd, title: basename(cwd), icon: 'folder', project: true } : { key: NO_PROJECT, title: 'Ohne Projekt', icon: 'chats' }),
    items: chats.flatMap((c) => [c.chat, ...c.zweige]), zweige: new Set(chats.flatMap((c) => c.zweige.map((z) => z.id)))
  }))
  return { groups, archived: archiv }
}

// ---- Welle 26b: automatischer Titel kommt sofort beim Senden (Antwort von run:start bzw. sessions:changed) ----

/** Eintrag der Liste mit neuem Titel (unveraendert, wenn die ID fehlt oder der Titel gleich ist). */
export function withSessionTitle<T extends { id: string; title: string }>(list: T[], id: string, title: string): T[] {
  return list.some((x) => x.id === id && x.title !== title) ? list.map((x) => (x.id === id ? { ...x, title } : x)) : list
}

/** Offener Chat: Titel aus der frisch geladenen Liste uebernehmen (Chat-Kopf zeigt denselben Titel wie die Liste). */
export function syncOpenTitle<S extends { id: string; title: string; titleManual?: boolean }>(open: S | null, list: SessionSummary[]): S | null {
  if (!open) return open
  const e = list.find((x) => x.id === open.id)
  if (!e || !e.title || e.title === open.title) return open
  return { ...open, title: e.title, ...(e.titleManual ? { titleManual: true } : {}) }
}
