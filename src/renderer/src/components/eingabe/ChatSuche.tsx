// Suche im offenen Chat: Strg F oeffnet das Feld oben rechts im Verlauf. Enter/Pfeil runter = naechster Treffer, Umschalt Enter/Pfeil hoch =
// voriger, Esc schliesst. Der Sprung benutzt denselben Weg wie die Suche ueber alle Chats (jumpTo), laedt also auch aeltere Nachrichten nach.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, getState, openSessionAt } from '../../state/store'
import { bereiche, markiere, suche } from '../../lib/chatsuche'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'

let auf: ((an: boolean) => void) | null = null
/** true = es gibt gerade einen Chat, in dem gesucht werden kann. */
export function openChatSuche(): boolean {
  if (!auf || !getState().session?.messages.length) return false
  auf(true)
  return true
}

export default function ChatSuche(): React.JSX.Element | null {
  const [an, setAn] = useState(false)
  useEffect(() => {
    auf = (x) => { setAn(x); if (x) setTimeout(() => { const i = document.querySelector<HTMLInputElement>('.cs input'); i?.focus(); i?.select() }, 0) }
    return () => { auf = null }
  }, [])
  return an ? <Feld onClose={() => setAn(false)} /> : null
}

function Feld({ onClose }: { onClose: () => void }): React.JSX.Element {
  const messages = useStore((s) => s.session?.messages)
  const sid = useStore((s) => s.session?.id ?? '')
  const [wort, setWort] = useState('')
  const [bei, setBei] = useState<number | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const funde = useMemo(() => suche(messages ?? [], wort), [messages, wort])
  const i = bei === null ? funde.length - 1 : Math.min(bei, funde.length - 1) // neueste zuerst: wer sucht, kommt meist von unten
  const fund = funde[i]

  useEffect(() => { ref.current?.focus(); return () => markiere([], null) }, [])
  // Springen und markieren. Aeltere Nachrichten zeichnet der Verlauf erst nach dem Sprung - darum ein zweiter Blick kurz danach.
  const ziel = fund ? `${fund.index}:${fund.nr}` : ''
  useEffect(() => {
    if (!fund) { markiere([], null); return }
    let lebt = true
    const malen = (rollen: boolean): boolean => {
      if (!lebt) return true
      const alle: Range[] = []
      let hier: Range | null = null
      for (const el of document.querySelectorAll('.chat [data-mi]')) {
        // nur der Text der Nachricht, nicht die Schritt-Zeilen dazwischen - sonst stimmt die Zaehlung nicht
        const r = [...el.querySelectorAll('.bubble, .md')].flatMap((x) => bereiche(x, wort))
        if (Number((el as HTMLElement).dataset.mi) === fund.index) hier = r[Math.min(fund.nr, r.length - 1)] ?? null
        alle.push(...r)
      }
      markiere(alle, hier)
      if (hier && rollen) {
        const chat = document.querySelector<HTMLElement>('.chat')
        const r = hier.getBoundingClientRect()
        const c = chat?.getBoundingClientRect()
        if (chat && c && (r.top < c.top + 60 || r.bottom > c.bottom - 40)) chat.scrollTop += r.top - c.top - c.height / 3
      }
      return !!hier
    }
    const t = [setTimeout(() => {
      if (!malen(true)) { void openSessionAt(sid, fund.index, fund.createdAt); t.push(setTimeout(() => malen(true), 120)) }
    }, 60)]
    return () => { lebt = false; t.forEach(clearTimeout) }
  }, [ziel, wort, sid]) // eslint-disable-line react-hooks/exhaustive-deps

  const weiter = (d: 1 | -1): void => { if (funde.length) setBei((i + d + funde.length) % funde.length) }
  return (
    <div className="cs" role="search">
      <Icon name="search" size={14} />
      <input ref={ref} value={wort} placeholder="In diesem Chat suchen" aria-label="In diesem Chat suchen" title="Enter: nächster Treffer, Umschalt Enter: voriger, Esc schließt" autoComplete="off" spellCheck={false}
        onChange={(e) => { setWort(e.target.value); setBei(null) }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
          else if (e.key === 'Enter') { e.preventDefault(); weiter(e.shiftKey ? 1 : -1) }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); weiter(e.key === 'ArrowUp' ? -1 : 1) }
        }} />
      {wort.trim() && <span className="cs-zahl" role="status">{funde.length ? `${i + 1} von ${funde.length}` : 'Nichts gefunden'}</span>}
      <IconButton icon="up" size={14} label="Voriger Treffer" disabled={!funde.length} onClick={() => weiter(-1)} />
      <IconButton icon="down" size={14} label="Nächster Treffer" disabled={!funde.length} onClick={() => weiter(1)} />
      <IconButton icon="x" size={14} label="Suche schließen" onClick={onClose} />
    </div>
  )
}
