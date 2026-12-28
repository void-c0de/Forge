// Welle 18 Paket A: Einstellungen → Vorlagen - gespeicherte Auftraege anlegen, bearbeiten, loeschen. Aenderungen werden sofort
// gespeichert (<Datenordner>/templates.json), nicht erst mit „Speichern“ des Dialogs.
import React, { useEffect, useState } from 'react'
import type { PromptTemplate } from '../../../core/types'
import { TEMPLATE_NAME_MAX_CHARS, TEMPLATE_TEXT_MAX_CHARS } from '../../../core/types'
import { useTemplates, loadTemplates, saveTemplates } from '../state/templates'
import { templatePlaceholders } from '../lib/templates'
import { toast } from '../state/store'
import { Button } from './ui/Button'
import { Icon } from './ui/Icon'

type Draft = Pick<PromptTemplate, 'name' | 'text'> & { id?: string }

/** Entwurf -> zu speichernde Liste (leere neue Eintraege ohne Namen und Text fallen weg). */
export function draftsToSave(drafts: readonly Draft[]): Draft[] {
  return drafts.filter((d) => d.id || d.name.trim() || d.text.trim()).map((d) => ({ ...(d.id ? { id: d.id } : {}), name: d.name.trim(), text: d.text }))
}

export default function TemplateSettings(): React.JSX.Element {
  const saved = useTemplates()
  const [drafts, setDrafts] = useState<Draft[]>(() => saved.map((t) => ({ id: t.id, name: t.name, text: t.text })))
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error' | 'noname'>('idle')
  useEffect(() => { void loadTemplates(true) }, [])
  useEffect(() => { setDrafts(saved.map((t) => ({ id: t.id, name: t.name, text: t.text }))) }, [saved])

  const persist = async (next: Draft[]): Promise<void> => {
    const list = draftsToSave(next)
    if (list.some((d) => !d.name)) { setStatus('noname'); return } // Name fehlt: erst speichern, wenn einer da ist
    setStatus('saving')
    setStatus((await saveTemplates(list)) ? 'saved' : 'error')
  }
  const patch = (i: number, p: Partial<Draft>): void => setDrafts((d) => d.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const changed = (i: number): boolean => {
    const d = drafts[i]
    const s = saved.find((t) => t.id === d?.id)
    return !s || s.name !== d.name.trim() || s.text !== d.text
  }

  /** Loeschen mit "Rückgängig": die Liste von vorher noch einmal speichern. */
  const weg = (i: number): void => {
    const vorher = drafts
    const next = drafts.filter((_, k) => k !== i)
    setDrafts(next)
    void persist(next)
    if (vorher[i]?.id) toast(`Vorlage „${vorher[i]!.name}“ gelöscht`, 'info', { ms: 10_000, action: { label: 'Rückgängig', run: () => { setDrafts(vorher); void persist(vorher) } } })
  }

  return (
    <section className="w18-tpl-settings">
      {drafts.length === 0 && <p className="hint">Noch keine.</p>}
      {drafts.map((d, i) => {
        const ph = templatePlaceholders(d.text)
        return (
          <details key={d.id ?? `neu-${i}`} className="w18-tpl-item" open={!d.id || undefined}>
            <summary><span className="nm">{d.name.trim() || 'Neue Vorlage'}</span><span className="dim">{d.text}</span><Icon name="down" size={14} className="chev" /></summary>
            <label className="field">
              <span className="field-label">Name</span>
              <input
                type="text" value={d.name} maxLength={TEMPLATE_NAME_MAX_CHARS} placeholder="z. B. Code prüfen"
                onChange={(e) => patch(i, { name: e.target.value })}
                onBlur={() => { if (changed(i) && d.name.trim()) void persist(drafts) }}
              />
            </label>
            <label className="field">
              <span className="field-label">Text</span>
              <textarea
                rows={4} value={d.text} maxLength={TEMPLATE_TEXT_MAX_CHARS} placeholder="z. B. Prüfe {datei} auf Fehler und erkläre jeden Fund in einem Satz."
                onChange={(e) => patch(i, { text: e.target.value })}
                onBlur={() => { if (changed(i) && d.name.trim()) void persist(drafts) }}
              />
              <p className="hint">{ph.length ? `Wird ausgefüllt: ${ph.map((p) => `{${p}}`).join(', ')}` : 'Kommt so ins Eingabefeld, vor dem Senden kannst du noch ändern.'}</p>
            </label>
            <div className="acts"><Button small onClick={() => weg(i)}>Löschen</Button></div>
          </details>
        )
      })}
      <div className="w18-tpl-row">
        <Button small icon="plus" onClick={() => setDrafts((d) => [...d, { name: '', text: '' }])}>Neue Vorlage</Button>
        <span className={`muted small w18-tpl-status ${status}`} aria-live="polite">
          {status === 'saving' ? 'Speichert …' : status === 'saved' ? 'Gespeichert' : status === 'noname' ? 'Noch nicht gespeichert, der Name fehlt.' : status === 'error' ? 'Nicht gespeichert (siehe Meldung).' : ''}
        </span>
      </div>
    </section>
  )
}
