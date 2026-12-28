// Einstellungen → Stichwörter: Anzeige (Chips, Hervorhebung, Harness-Hinweise), eigene Stichwoerter und ein Testfeld,
// das live zeigt, welche Regeln ein Satz ausloest (gleiche Erkennung wie der Harness: core/prompts/directive-patterns.ts).
import React, { useMemo, useState } from 'react'
import type { CustomKeywordEffect, CustomKeywordRule } from '../../../core/types'
import { compileCustomRules, customLabel, isKnowledgeQuestion, isSmallTalk, parseDirectives } from '../../../core/prompts/directive-patterns'
import { HighlightedText } from './Highlight'
import { openKeywordHelp } from '../state/store'
import { listeWeg } from '../state/einstellungen'
import { Button } from './ui/Button'
import { Switch } from './ui/Switch'
import { Feld, FeldLang } from './einstellungen/Zeilen'

const EFFECTS: { id: CustomKeywordEffect; label: string; hint: string }[] = [
  { id: 'none', label: 'nur Hinweis', hint: 'Nur dein Hinweis geht ans Modell.' },
  { id: 'readOnly', label: 'nur lesen', hint: 'Der Lauf ändert nichts (Plan-Modus).' },
  { id: 'noVerify', label: 'ohne Prüfung', hint: 'Kein Prüfzwang in diesem Lauf.' },
  { id: 'noTools', label: 'ohne Werkzeuge', hint: 'Das Modell antwortet nur mit Text, Werkzeug-Aufrufe lehnt Forge ab.' },
  { id: 'thinkHard', label: 'gründlich denken', hint: 'Nachdenken für diesen Lauf immer an.' }
]

const newId = (): string => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Was der Harness zu einem Satz erkennt (Chips + Art), fuer das Testfeld. Exportiert fuer Tests. */
export function tryKeywords(text: string, rules: readonly CustomKeywordRule[]): { labels: string[]; own: string[]; kind: string } {
  const t = text.trim()
  if (!t) return { labels: [], own: [], kind: '' }
  const d = parseDirectives(t, rules)
  const ownLabels = new Set(compileCustomRules(rules).filter((c) => c.re?.test(t)).map((c) => customLabel(c.rule)))
  const kind = isSmallTalk(t) ? 'Begrüßung/Smalltalk – Antwort ohne Werkzeuge' : isKnowledgeQuestion(t) ? 'Wissensfrage – Antwort ohne Werkzeuge' : d.noTools ? 'ohne Werkzeuge' : ''
  return { labels: d.labels.filter((l) => !ownLabels.has(l)), own: [...ownLabels], kind }
}

export default function KeywordSettings({ rules, setRules }: { rules: readonly CustomKeywordRule[]; setRules: (next: CustomKeywordRule[]) => void }): React.JSX.Element {
  const [probe, setProbe] = useState('')
  const compiled = useMemo(() => compileCustomRules(rules), [rules])
  const result = useMemo(() => tryKeywords(probe, rules), [probe, rules])
  const patch = (i: number, p: Partial<CustomKeywordRule>): void => setRules(rules.map((r, k) => (k === i ? { ...r, ...p } : r)))
  const errorOf = (r: CustomKeywordRule): string | undefined => compiled.find((c) => c.rule === r)?.error

  return (
    <>
      <div className="kw-rules">
        {rules.length === 0 && <p className="hint">Noch keine. Beispiel: Muster <code>release*</code>, Hinweis „Erhöhe vor dem Build die Version in package.json.“ </p>}
        {rules.map((r, i) => (
          <div key={r.id || i} className={`kw-rule ${r.enabled === false ? 'off' : ''}`}>
            <div className="kw-rule-row">
              <label className="check-row" title="Regel ein/aus, ohne sie zu löschen"><Switch checked={r.enabled !== false} onChange={(v) => patch(i, { enabled: v })} /> <span>aktiv</span></label>
              <Feld wert={r.pattern} placeholder="Muster, zum Beispiel release*" aria-label="Muster" onSpeichern={(v) => patch(i, { pattern: v })} />
              <label className="check-row" title="Muster als regulären Ausdruck auswerten (für Fortgeschrittene)"><input type="checkbox" checked={!!r.regex} onChange={(e) => patch(i, { regex: e.target.checked })} /> <span>Regex</span></label>
              <button type="button" className="btn small-btn" title="Diese Regel löschen" onClick={() => { const name = r.label?.trim() || r.pattern.trim(); listeWeg('agent.keywordRules', i, name ? `Stichwort „${name}“ gelöscht` : r.note.trim() && 'Stichwort gelöscht') }}>Löschen</button>
            </div>
            {errorOf(r) && <div className="kw-rule-err">Muster ungültig: {errorOf(r)} – die Regel wird ignoriert, bis es korrigiert ist.</div>}
            <div className="kw-rule-row">
              <Feld wert={r.label ?? ''} placeholder="Name, sonst gilt das Muster" aria-label="Name" onSpeichern={(v) => patch(i, { label: v })} />
              <select value={r.effect ?? 'none'} aria-label="Wirkung" title={EFFECTS.find((x) => x.id === (r.effect ?? 'none'))?.hint} onChange={(e) => patch(i, { effect: e.target.value as CustomKeywordEffect })}>
                {EFFECTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </div>
            <FeldLang wert={r.note} placeholder="Hinweis ans Modell" aria-label="Hinweis ans Modell" onSpeichern={(v) => patch(i, { note: v })} />
            <p className="hint">Wirkung: {EFFECTS.find((x) => x.id === (r.effect ?? 'none'))?.hint}</p>
          </div>
        ))}
      </div>
      <div className="acts">
        <Button small icon="plus" onClick={() => setRules([...rules, { id: newId(), enabled: true, pattern: '', regex: false, label: '', note: '', effect: 'none' }])}>Stichwort hinzufügen</Button>
        <Button small onClick={() => openKeywordHelp(true)}>Alle eingebauten zeigen</Button>
      </div>
      <label className="field">
        <span className="field-label">Einen Satz ausprobieren</span>
        <input type="text" value={probe} placeholder="Zum Beispiel: fix bitte den Login, kurz antworten" onChange={(e) => setProbe(e.target.value)} />
      </label>
      {probe.trim() && (
        <div className="field">
          <div className="kw-try-text"><HighlightedText text={probe} /></div>
          <div className="kw-try-out">
            {result.labels.map((l) => <span key={l} className="directive-chip">{l}</span>)}
            {result.own.map((l) => <span key={`own-${l}`} className="directive-chip own">{l}</span>)}
            {!result.labels.length && !result.own.length && !result.kind && <span className="muted small">Nichts erkannt – die Nachricht geht unverändert ans Modell.</span>}
          </div>
          {result.kind && <p className="hint">Art: {result.kind}</p>}
        </div>
      )}
    </>
  )
}
