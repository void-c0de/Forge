// Ein Chat in der linken Leiste: Klick oeffnet, Rechtsklick/⋯ zeigt das Menue, F2 oder Doppelklick benennt um, Entf loescht (mit
// „Rückgängig“). Strg/Umschalt waehlt mehrere, Ziehen auf ein Projekt verschiebt. Rechts stehen nur beim offenen Chat die geaenderten
// Zeilen; Zeit, Zeilen und voller Titel stehen im Tooltip. Vorbild: side/cmenu/drop in docs/design/quelle/logik.js.
import React, { useEffect, useRef, useState } from 'react'
import { archiveChats, exportSessionById, leaveViews, moveChats, openProjectDialog, openSession, pinChats, retitleChat, revealFolder, setSessionMeta, trashChats, useStore } from '../state/store'
import { chatTitel, parseTags, projectDisplayName, relativeTime, zweigTitel, type HistoryItem } from '../lib/history'
import { OHNE_PROJEKT, projektVon, zeilenSchluessel } from '../lib/leiste'
import { neuZeit } from '../../../core/chat-ordnung'
import { fokusChatZeile, loescheMitTaste } from '../lib/fokus'
import { projectPathKey } from '../../../core/project-root'
import Titel from './ui/Titel'
import { Icon } from './ui/Icon'
import Menu, { type MenuEntry } from './ui/Menu'
import { PlusMinus } from './ui/Zahl'
import { contextMenuHandlers } from './ui/ContextMenu'
import type { Anchor } from './ui/Popover'

export { contextMenuHandlers, isContextMenuKey } from './ui/ContextMenu'

/** Kennung beim Ziehen von Chats (Inhalt: IDs als JSON). */
export const ZIEH_CHAT = 'text/forge-chat'

const STATUS_TIP: Record<string, string> = {
  done: 'Fertig, noch nicht angesehen', running: 'Arbeitet gerade', queued: 'Wartet in der Warteschlange', waiting: 'Wartet auf dich: öffnen und erlauben oder ablehnen', failed: 'Letzter Auftrag nicht fertig geworden. „Weitermachen“ im Chat setzt ihn fort.'
}

/** Tooltip: voller Titel, geaenderte Zeilen, Zeit, Stand. */
export function chatTip(i: HistoryItem, now: number): string {
  const s = i.summary
  const d = s.diff
  const zeilen = d && (d.added > 0 || d.removed > 0) ? `${d.added > 0 ? `+${d.added}` : ''}${d.removed > 0 ? ` −${d.removed}` : ''} · `.trimStart() : ''
  return [chatTitel(s.title), `${zeilen}${relativeTime(neuZeit(s), now)}`, i.isFork ? 'Abzweig eines anderen Chats' : '', i.status && STATUS_TIP[i.status] ? STATUS_TIP[i.status] : '',
    s.tags?.length ? `Stichwörter: ${s.tags.join(', ')}` : ''].filter(Boolean).join('\n')
}

export type Mode = 'idle' | 'menu' | 'rename' | 'tags'
export interface SessionItemProps {
  item: HistoryItem
  active: boolean
  /** Abzweig: eingerueckt unter diesem Chat (dessen Titel; der Abzweig zeigt nur, was ihn unterscheidet) */
  unter?: string
  /** Teil einer Mehrfachauswahl */
  gewaehlt?: boolean
  /** Alle gewaehlten IDs, wenn dieser Chat dazugehoert (Menue, Entf und Ziehen gelten dann fuer alle) */
  auswahl?: readonly string[]
  /** Klick mit Strg/Umschalt */
  onWahl?: (id: string, taste: { strg: boolean; umschalt: boolean }) => void
  onAuswahlWeg?: () => void
  initialMode?: Mode // nur fuer Tests (Menue offen rendern)
}

function SessionItem({ item, active, unter, gewaehlt, auswahl, onWahl, onAuswahlWeg, initialMode = 'idle' }: SessionItemProps): React.JSX.Element {
  const s = item.summary
  const [mode, setMode] = useState<Mode>(initialMode)
  const [text, setText] = useState('')
  const title = chatTitel(s.title)
  const projects = useStore((st) => st.projects)
  const names = useStore((st) => st.settings.ui.projectNames)
  const moreRef = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ anchor: Anchor; viaKey: boolean }>({ anchor: moreRef, viaKey: false })
  const ids = auswahl && auswahl.length > 1 ? auswahl : [s.id]
  const viele = ids.length > 1

  const open = (): void => {
    if (mode !== 'idle') return
    onAuswahlWeg?.()
    leaveViews()
    if (!active) void openSession(s.id)
  }
  const committed = useRef(false)
  const commit = (): void => {
    if (committed.current) return // Enter -> speichern -> Feld verschwindet -> onBlur: nicht doppelt
    committed.current = true
    if (mode === 'rename') { const t = text.trim(); if (t && t !== title) void setSessionMeta(s.id, { title: t }) }
    if (mode === 'tags') void setSessionMeta(s.id, { tags: parseTags(text) })
    setMode('idle')
  }
  useEffect(() => { if (mode === 'rename' || mode === 'tags') committed.current = false }, [mode])
  const editing = mode === 'rename' || mode === 'tags'
  const rename = (): void => { setText(title); setMode('rename') }
  const loeschen = (): Promise<void> => { onAuswahlWeg?.(); return trashChats(ids) }
  const ctx = contextMenuHandlers((viaKey, p) => { if (editing) return; setAt({ anchor: p, viaKey }); setMode('menu') })
  const hier = projectPathKey(projektVon(s, projects))
  const ziehen = (cwd: string): void => { onAuswahlWeg?.(); void moveChats(ids, cwd) }

  const entries: MenuEntry[] = [
    viele && { head: `${ids.length} Chats ausgewählt` },
    !viele && { icon: 'pen', label: 'Umbenennen', keys: 'F2', run: rename },
    !viele && { icon: 'again', label: 'Titel neu finden', hint: s.titleManual ? 'Forge ersetzt deinen eigenen Namen durch einen, der zum Inhalt passt' : 'Forge sucht einen Namen, der zum Inhalt passt', run: () => void retitleChat(s.id) },
    {
      icon: 'move', label: 'Verschieben nach …', hint: 'In der Leiste einem anderen Projekt zuordnen. Der Ordner, in dem der Chat arbeitet, bleibt gleich.', sub: [
        { head: 'Verschieben nach' },
        ...projects.filter((p) => viele || projectPathKey(p) !== hier).map((p): MenuEntry => ({ icon: 'folder', label: projectDisplayName(p, names), hint: p, run: () => ziehen(p) })),
        (viele || hier !== '') && { icon: 'folder', label: OHNE_PROJEKT, run: () => ziehen('') },
        !viele && s.project !== undefined && { icon: 'back', label: 'Zurück zum eigenen Ordner', hint: 'Zuordnung aufheben: Der Chat steht wieder bei dem Projekt, in dessen Ordner er arbeitet', run: () => void setSessionMeta(s.id, { project: null }) },
        { sep: true },
        { icon: 'folderPlus', label: 'Neues Projekt …', run: () => openProjectDialog(undefined, (cwd) => void moveChats(ids, cwd)) }
      ]
    },
    { icon: 'pin', label: s.pinned ? 'Nicht mehr anheften' : 'Oben anheften', hint: 'Steht dann oben in seinem Projekt', run: () => void pinChats(ids, !s.pinned) },
    !viele && { icon: 'save', label: 'Exportieren', hint: 'Als Textdatei (Markdown) speichern', run: () => void exportSessionById(s.id) },
    viele
      ? { icon: 'archive', label: s.archived ? 'Aus dem Archiv holen' : 'Archivieren', run: () => { onAuswahlWeg?.(); void archiveChats(ids, !s.archived) } }
      : {
          icon: 'dots', label: 'Weiteres', sub: [
            { icon: 'archive', label: s.archived ? 'Aus dem Archiv holen' : 'Archivieren', hint: 'Aus der Liste nehmen, ohne zu löschen. Archivierte Chats stehen ganz unten.', run: () => void archiveChats(ids, !s.archived) },
            { icon: 'tag', label: 'Stichwörter vergeben', hint: 'Damit die Suche den Chat leichter findet', run: () => { setText((s.tags ?? []).join(', ')); setMode('tags') } },
            s.cwd ? { icon: 'extern', label: 'Im Explorer zeigen', hint: s.cwd, run: () => void revealFolder(s.cwd) } : null
          ]
        },
    { sep: true },
    { icon: 'trash', label: viele ? `${ids.length} Chats löschen` : 'Löschen', keys: 'Entf', run: () => void loeschen() }
  ]

  return (
    <div className={`sb-item${active ? ' active' : ''}${gewaehlt ? ' gewaehlt' : ''}${unter !== undefined ? ' zweig' : ''}${mode === 'menu' ? ' busy' : ''}${s.archived ? ' archived' : ''}`}
      role="button" tabIndex={0} aria-current={active ? 'true' : undefined} aria-selected={gewaehlt || undefined} data-id={s.id} data-k={zeilenSchluessel(s.id)} draggable={!editing}
      onClick={(e) => { if (onWahl && (e.ctrlKey || e.metaKey || e.shiftKey)) { onWahl(s.id, { strg: e.ctrlKey || e.metaKey, umschalt: e.shiftKey }); return } open() }}
      onDoubleClick={() => { if (!editing) rename() }}
      onContextMenu={(e) => { if (!gewaehlt) onAuswahlWeg?.(); ctx.onContextMenu(e) }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData(ZIEH_CHAT, JSON.stringify(ids))
        e.dataTransfer.setData('text/plain', viele ? `${ids.length} Chats` : title)
      }}
      onKeyDown={(e) => {
        if (ctx.onKeyDown(e) || e.target !== e.currentTarget) return
        if (e.key === 'Enter') open()
        if (e.key === 'F2') { e.preventDefault(); rename() }
        if (e.key === 'Delete' && !e.repeat) { e.preventDefault(); void loescheMitTaste(e.currentTarget, ids, loeschen) }
      }}
      onMouseEnter={(e) => { e.currentTarget.title = chatTip(item, Date.now()) }}>
      {item.status ? <span className={`sb-st ${{ running: 'live', waiting: 'fragt', queued: 'live', done: 'ungesehen', failed: 'bad' }[item.status]}`} role="img" aria-label={STATUS_TIP[item.status]} /> : null}
      {editing ? (
        <input className="ren" autoFocus value={text} aria-label={mode === 'tags' ? 'Stichwörter, mit Komma getrennt' : 'Name des Chats'} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
          placeholder={mode === 'tags' ? 'Stichwörter, mit Komma getrennt' : 'Name des Chats'} title={mode === 'tags' ? 'Mit Komma trennen. Enter speichert, Esc bricht ab.' : 'Enter speichert, Esc bricht ab.'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { commit(); fokusChatZeile(s.id) } if (e.key === 'Escape') { committed.current = true; setMode('idle'); fokusChatZeile(s.id) } }}
          onBlur={commit} />
      ) : (
        <>
          <Titel className="sb-item-title" title={unter === undefined ? title : zweigTitel(s.title, unter)} vonForge={!s.titleManual} />
          {!!s.tags?.length && <span className="sb-tags" aria-label={`Stichwörter: ${s.tags.join(', ')}`}><i />{s.tags.map((t) => <span key={t}>{t}</span>)}</span>}
          {active && s.diff && (s.diff.added > 0 || s.diff.removed > 0) && <span className="sb-pm"><PlusMinus plus={s.diff.added} minus={s.diff.removed} merken={`leiste-${s.id}`} /></span>}
          <button type="button" ref={moreRef} className="sb-more" aria-label={`Mehr zu ${title}`} aria-haspopup="menu" aria-expanded={mode === 'menu'} title="Mehr"
            onClick={(e) => { e.stopPropagation(); setAt({ anchor: moreRef, viaKey: false }); setMode(mode === 'menu' ? 'idle' : 'menu') }}><Icon name="dots" /></button>
        </>
      )}
      {mode === 'menu' && <Menu anchor={at.anchor} label={`Chat „${title}“`} focus={at.viaKey || at.anchor === moreRef ? 'item' : 'panel'} onClose={() => setMode((m) => (m === 'menu' ? 'idle' : m))} entries={entries} />}
    </div>
  )
}
export default React.memo(SessionItem)
