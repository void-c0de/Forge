// Auswahlliste der Vorlagen bei „/vorlage …“ (Tastatur steuert der Composer). Speichern: Rechtsklick im Textfeld (eingabe/Textmenue.tsx),
// verwalten: Einstellungen → Vorlagen.
import React from 'react'
import type { PromptTemplate } from '../../../core/types'
import { templatePreview, templatePlaceholders } from '../lib/templates'
import { useTemplates } from '../state/templates'

export interface TemplatePickerProps {
  query: string
  items: PromptTemplate[]
  index: number
  onPick: (t: PromptTemplate) => void
  onHover: (index: number) => void
}

/** Liste ueber dem Eingabefeld bei "/vorlage …" (wie die /-Befehle). */
export function TemplatePicker({ query, items, index, onPick, onHover }: TemplatePickerProps): React.JSX.Element {
  const all = useTemplates()
  return (
    <div className="composer-pop-anchor">
      <div className="composer-pop w18-tpl-pop" role="listbox" aria-label="Vorlagen">
        {all.length === 0 && <div className="composer-pop-empty">Noch keine Vorlagen. Anlegen: Text ins Feld schreiben, Rechtsklick, „Als Vorlage speichern …“.</div>}
        {all.length > 0 && items.length === 0 && <div className="composer-pop-empty">Keine Vorlage passt zu „{query}“. Esc schließt die Liste.</div>}
        {items.map((t, i) => (
          <button
            type="button"
            key={t.id}
            role="option"
            aria-selected={i === index}
            className={`menu-item ${i === index ? 'active' : ''}`}
            title={t.text.slice(0, 600)}
            onMouseEnter={() => onHover(i)}
            onMouseDown={(e) => { e.preventDefault(); onPick(t) }}
          >
            <span className="menu-label">{t.name}</span>
            <span className="menu-desc">{templatePreview(t.text)}{templatePlaceholders(t.text).length ? ` · ${templatePlaceholders(t.text).map((p) => `{${p}}`).join(' ')}` : ''}</span>
          </button>
        ))}
        <div className="composer-pop-hint">Pfeiltasten wählen, Enter fügt ein, Esc schließt. Platzhalter wie {'{datei}'} füllt Forge aus.</div>
      </div>
    </div>
  )
}
