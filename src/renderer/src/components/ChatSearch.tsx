// Welle 14 Teil 3: Volltextsuche ueber Chats in der Seitenleiste. Der Main-Prozess durchsucht Titel und sichtbaren Text aller
// Unterhaltungen (session:search) - nur fuer die Oberflaeche, der Agent hat darauf keinen Zugriff. Ein Klick oeffnet die Unterhaltung
// an der Fundstelle.
import React, { useEffect, useState } from 'react'
import type { ChatSearchHit } from '../../../core/types'
import { CHAT_SEARCH_MIN_CHARS } from '../../../core/types'
import { highlightParts, parseQuery } from '../../../core/search-terms'
import { getApi } from '../state/api'
import { leaveViews, openSession, openSessionAt } from '../state/store'
import { basename } from '../lib/paths'
import { chatTitel } from '../lib/history'

/** Wartezeit nach dem letzten Tastendruck, bevor gesucht wird (ms). */
export const SEARCH_DEBOUNCE_MS = 250

/** Soll fuer diese Eingabe im Text gesucht werden? (mind. CHAT_SEARCH_MIN_CHARS Zeichen ohne Leerraum) */
export function wantsFullText(filter: string): boolean {
  return parseQuery(filter).join('').length >= CHAT_SEARCH_MIN_CHARS
}

export function Highlighted({ text, terms }: { text: string; terms: string[] }): React.JSX.Element {
  return <>{highlightParts(text, terms).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}</>
}

/** Trefferliste (reine Anzeige, testbar ohne Main). */
export function ChatSearchList({ hits, query, loading }: { hits: ChatSearchHit[]; query: string; loading?: boolean }): React.JSX.Element | null {
  const terms = parseQuery(query)
  const withText = hits.filter((h) => h.matches.length > 0)
  if (!withText.length) return loading ? <div className="sb-empty muted small">Suche im Verlauf …</div> : null
  return (
    <div className="sb-section sb-fulltext">
      <div className="sb-head" title="Fundstellen im Text der Chats (deine Nachrichten und die Antworten von Forge). Klick öffnet den Chat an dieser Stelle.">
        Im Verlauf gefunden{loading ? ' …' : ''}
      </div>
      {withText.map((h) => (
        <div key={h.sessionId} className="sb-hit">
          <button type="button" className="sb-hit-title" title={`${chatTitel(h.title)}\n${h.cwd}`} onClick={() => { leaveViews(); void (h.matches[0] ? openSessionAt(h.sessionId, h.matches[0].messageIndex, h.matches[0].createdAt) : openSession(h.sessionId)) }}>
            <span className="sb-hit-name"><Highlighted text={chatTitel(h.title)} terms={terms} /></span>
            <span className="muted small sb-hit-proj">{h.noFolder ? 'Chat' : basename(h.cwd)}{h.total > h.matches.length ? ` · ${h.total} Treffer` : ''}</span>
          </button>
          {h.matches.map((m) => (
            <button type="button" key={m.messageIndex} className="sb-hit-snippet" title={m.role === 'user' ? 'Deine Nachricht – Klick springt dorthin' : 'Antwort von Forge – Klick springt dorthin'} onClick={() => { leaveViews(); void openSessionAt(h.sessionId, m.messageIndex, m.createdAt) }}>
              <span className="sb-hit-role">{m.role === 'user' ? 'Du' : 'Forge'}:</span> <Highlighted text={m.snippet} terms={terms} />
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Stand der Textsuche: aus = Eingabe zu kurz. */
export type SuchStand = 'aus' | 'sucht' | 'treffer' | 'nichts'
/** Sucht verzoegert im Text aller Chats, solange die Eingabe lang genug ist. */
export default function ChatSearch({ filter, onStand }: { filter: string; onStand?: (s: SuchStand) => void }): React.JSX.Element | null {
  const [hits, setHits] = useState<ChatSearchHit[]>([])
  const [loading, setLoading] = useState(false)
  const [shownFor, setShownFor] = useState('')
  useEffect(() => {
    const search = getApi().sessions.search
    if (!search || !wantsFullText(filter)) { setHits([]); setLoading(false); setShownFor(''); return }
    let alive = true
    setLoading(true)
    const t = setTimeout(() => {
      void search({ query: filter.trim() })
        .then((r) => { if (alive) { setHits(r); setShownFor(filter) } })
        .catch(() => { if (alive) { setHits([]); setShownFor(filter) } })
        .finally(() => { if (alive) setLoading(false) })
    }, SEARCH_DEBOUNCE_MS)
    return () => { alive = false; clearTimeout(t) }
  }, [filter])
  const stand: SuchStand = !wantsFullText(filter) ? 'aus' : hits.some((h) => h.matches.length > 0) ? 'treffer' : loading || shownFor !== filter ? 'sucht' : 'nichts'
  useEffect(() => { onStand?.(stand) }, [stand, onStand])
  if (stand === 'aus') return null
  return <ChatSearchList hits={hits} query={shownFor || filter} loading={loading} />
}
