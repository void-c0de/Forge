// Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt (Einstellungen → Agent). Wie die Wissensquellen werden Aenderungen
// sofort gespeichert (die Karte "Immer erlauben: …" im Chat legt Regeln ebenfalls direkt im Hauptprozess an).
import React, { useState } from 'react'
import type { CommandRule } from '../../../core/types'
import { addCommandRule, normalizeCommand, patternError } from '../../../core/permissions'
import { useStore, setCommandRules, toast } from '../state/store'
import { listeWeg } from '../state/einstellungen'
import { basename } from '../lib/paths'

const NO_RULES: CommandRule[] = []
const NO_PROJECTS: string[] = []

export default function CommandRules(): React.JSX.Element {
  const rules = useStore((s) => s.settings.agent.commandRules ?? NO_RULES)
  const projects = useStore((s) => s.projects ?? NO_PROJECTS)
  const sessionCwd = useStore((s) => s.session?.cwd ?? '')
  const choices = [...new Set([sessionCwd, ...projects, ...rules.map((r) => r.cwd)].filter(Boolean))]
  const [cwd, setCwd] = useState(sessionCwd || projects[0] || '')
  const [pattern, setPattern] = useState('')
  const project = cwd || choices[0] || ''

  const add = (): void => {
    if (!normalizeCommand(pattern)) { toast('Bitte einen Befehl eingeben, z. B. npm test', 'error'); return }
    if (!project) { toast('Bitte zuerst ein Projekt wählen', 'error'); return }
    try {
      void setCommandRules(addCommandRule(rules, project, pattern))
      setPattern('')
    } catch (e) { toast((e as Error).message, 'error') }
  }
  const remove = (i: number): void => listeWeg('agent.commandRules', i, `Freigabe „${rules[i]?.pattern}“ gelöscht`)
  // Pruefung Welle 14: ungueltige Eingabe (leer, beginnt mit *) nicht still stehen lassen - altes Muster zurueck und Hinweis
  const edit = (i: number, input: HTMLInputElement): void => {
    const p = normalizeCommand(input.value)
    if (p === rules[i].pattern) return
    const bad = patternError(p)
    if (bad) {
      input.value = rules[i].pattern
      toast(p ? bad : 'Leeres Muster – zum Entfernen „Löschen“ benutzen.', 'error')
      return
    }
    void setCommandRules(rules.map((r, k) => (k === i ? { ...r, pattern: p } : r)))
  }

  return (
    <div className="command-rules">
      {rules.length === 0 ? <p className="hint">Noch keine.</p> : (
        <div className="rule-list">
          {rules.map((r, i) => (
            <div key={`${r.id}|${r.cwd}|${r.pattern}|${r.id ? '' : i}`} className="rule-row">
              <span className="rule-project" title={r.cwd}>{basename(r.cwd) || r.cwd}</span>
              <input
                defaultValue={r.pattern} spellCheck={false} aria-label={`Befehlsmuster für ${basename(r.cwd)}`}
                title="Befehlsmuster ändern: Enter oder Klick daneben speichert. * steht für beliebigen Text (nicht am Anfang)."
                onBlur={(e) => edit(i, e.target)}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              />
              <button type="button" className="btn small-btn" title="Freigabe löschen – Forge fragt bei diesem Befehl wieder nach" onClick={() => remove(i)}>Löschen</button>
            </div>
          ))}
        </div>
      )}
      <div className="rule-add">
        <select value={project} onChange={(e) => setCwd(e.target.value)} aria-label="Projekt der neuen Freigabe" title="Für welches Projekt die Freigabe gilt">
          {choices.length === 0 && <option value="">(kein Projekt)</option>}
          {choices.map((c) => <option key={c} value={c}>{basename(c) || c}</option>)}
        </select>
        <input value={pattern} placeholder="Zum Beispiel npm test" spellCheck={false} aria-label="Neues Befehlsmuster"
          title="Genauer Befehl (z. B. npm test) oder mit * als Platzhalter (z. B. npm run *). Enter fügt hinzu."
          onChange={(e) => setPattern(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <button type="button" className="btn small-btn" onClick={add}>Hinzufügen</button>
      </div>
    </div>
  )
}
