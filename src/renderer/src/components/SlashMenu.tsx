// Welle 7 (UI-A): Menue der /-Befehle ueber dem Eingabefeld. Tastatur (Pfeile/Enter/Esc/Tab) steuert der Composer,
// hier nur Anzeige + Mausauswahl. Aussehen: styles/composer.css (.composer-pop).
import React, { useEffect, useRef } from 'react'
import { anzeigeName, filterCommands, argHint, type SlashCommand } from '../lib/commands'

export interface SlashMenuProps {
  /** Getippter Text nach dem "/" (Filter). */
  query: string
  /** Hervorgehobener Eintrag (Pfeiltasten). */
  index: number
  onPick: (cmd: SlashCommand) => void
  onHover: (index: number) => void
}

export default function SlashMenu({ query, index, onPick, onHover }: SlashMenuProps): React.JSX.Element {
  const items = filterCommands(query)
  const liste = useRef<HTMLDivElement>(null)
  useEffect(() => { liste.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }) }, [index])
  return (
    <div className="composer-pop-anchor">
      <div ref={liste} className="composer-pop slash-menu" role="listbox" aria-label="Schnellbefehle">
        {items.length === 0 && <div className="composer-pop-empty">Kein Befehl passt zu „/{query}“. Esc schließt das Menü.</div>}
        {items.map((c, i) => (
          <button
            type="button"
            key={c.name}
            role="option"
            aria-selected={i === index}
            className={`menu-item ${i === index ? 'active' : ''}`}
            title={c.aliases.length ? `Geht auch: /${c.aliases.join(', /')}` : c.description}
            onMouseEnter={() => onHover(i)}
            // mousedown statt click: das Textfeld soll den Fokus behalten
            onMouseDown={(e) => { e.preventDefault(); onPick(c) }}
          >
            <span className="menu-label">/{anzeigeName(c)}{argHint(c.name) ? <span className="menu-arg"> {argHint(c.name)}</span> : null}</span>
            <span className="menu-desc">{c.description}</span>
          </button>
        ))}
        <div className="composer-pop-hint">Pfeiltasten wählen, Enter nimmt den Befehl, Esc schließt</div>
      </div>
    </div>
  )
}
