// Vorschlagsliste fuer Emoji-Kurzcodes im Eingabefeld (":jo" -> 😂 :joy:), wie bei Slack/Discord. Die Tastatur steuert der
// Composer (↑↓, Enter/Tab, Esc); die Suche laeuft lokal in der mitgelieferten Tabelle (src/core/emoji.ts).
import React from 'react'
import type { EmojiEntry } from '../../../core/emoji'

export interface EmojiMenuProps {
  query: string
  items: EmojiEntry[]
  index: number
  onPick: (item: EmojiEntry) => void
  onHover: (index: number) => void
}

export default function EmojiMenu({ query, items, index, onPick, onHover }: EmojiMenuProps): React.JSX.Element {
  return (
    <div className="composer-pop-anchor">
      <div className="composer-pop emoji-menu" role="listbox" aria-label={`Emoji-Vorschläge zu „:${query}“`}>
        {items.map((e, i) => (
          <button
            type="button"
            key={e.name}
            role="option"
            aria-selected={i === index}
            className={`menu-item ${i === index ? 'active' : ''}`}
            title={`Setzt ${e.emoji} ein (Kurzcode :${e.name}:). Kurzcodes im Text werden beim Senden ebenfalls zu Emoji.`}
            onMouseEnter={() => onHover(i)}
            onMouseDown={(ev) => { ev.preventDefault(); onPick(e) }}
          >
            <span className="menu-label emoji-glyph">{e.emoji}</span>
            <span className="menu-desc">:{e.name}:</span>
          </button>
        ))}
        <div className="composer-pop-hint">Pfeiltasten wählen · Enter oder Tab einsetzen · Esc schließen</div>
      </div>
    </div>
  )
}
