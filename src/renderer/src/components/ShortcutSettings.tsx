// Welle 18 (Paket B): Einstellungen → Tastenkürzel - eigene Belegung je Aktion (Taste aufnehmen, Aus, Standard), Warnung bei
// doppelter Belegung und bei fest vergebenen Tasten, "Alle zurücksetzen". Gespeichert mit "Speichern" als
// settings.ui.shortcuts (nur Abweichungen vom Standard). Logik: lib/shortcuts.ts.
import { zuruecksetzen } from '../state/einstellungen'
import { toast } from '../state/store'
import { Button, IconButton } from './ui/Button'
import React, { useEffect, useRef, useState } from 'react'
import type { Settings } from '../../../core/types'
import {
  SHORTCUTS, SHORTCUT_GROUPS, bindingsOf, overridesOf, shortcutConflicts, checkCombo, comboFromEvent, comboParts, formatCombo, shortcutDef,
  type Bindings, type ShortcutId
} from '../lib/shortcuts'

/** Tastenfolge als <kbd>-Chips ("Strg" "Umschalt" "F"); ohne Kuerzel ein Strich. */
export function Keys({ combo }: { combo: string }): React.JSX.Element {
  const parts = comboParts(combo)
  if (!parts.length) return <span className="sc-none" title="Kein Tastenkürzel – über „Alle Befehle“ (Strg K) erreichbar">—</span>
  return <span className="sc-kbds">{parts.map((p, i) => <kbd key={i}>{p}</kbd>)}</span>
}

/** Text der Konflikt-Warnung: wer gewinnt (die Aktion weiter oben in der Liste). */
export function conflictText(id: ShortcutId, others: ShortcutId[]): string {
  const order = SHORTCUTS.map((s) => s.id)
  const all = [id, ...others].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  const names = others.map((o) => `„${shortcutDef(o).label}“`).join(', ')
  return all[0] === id
    ? `Gleiches Kürzel wie ${names} – ausgeführt wird diese Aktion; bitte eine der beiden ändern.`
    : `Gleiches Kürzel wie ${names} – ausgeführt wird „${shortcutDef(all[0]).label}“, diese hier nicht. Bitte eine der beiden ändern.`
}

export default function ShortcutSettings({ ui, u }: { ui: Settings['ui']; u: (patch: Partial<Settings['ui']>) => void }): React.JSX.Element {
  const b = bindingsOf(ui.shortcuts)
  const conflicts = shortcutConflicts(b)
  const [rec, setRec] = useState<ShortcutId | null>(null)
  const [note, setNote] = useState<{ id: ShortcutId; text: string; kind: 'error' | 'warn' } | null>(null)
  const latest = useRef<Bindings>(b)
  latest.current = b
  const setBinding = (id: ShortcutId, combo: string): void => u({ shortcuts: overridesOf({ ...latest.current, [id]: combo }) })

  // Aufnahme: der naechste Tastendruck (mit Strg/Alt/Win bzw. eine F-Taste) wird die neue Belegung. Abfangen in der
  // Capture-Phase am Fenster - so loest die Taste dabei nichts anderes aus (auch Esc schliesst nicht den Dialog).
  useEffect(() => {
    if (!rec) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { setRec(null); return }
      const combo = comboFromEvent({ key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, altGraph: e.getModifierState?.('AltGraph') })
      if (!combo) return // erst Strg/Alt/Umschalt gedrueckt - auf die eigentliche Taste warten
      const chk = checkCombo(combo)
      if (chk.error) { setNote({ id: rec, text: chk.error, kind: 'error' }); return }
      setBinding(rec, combo)
      setNote(chk.warning ? { id: rec, text: chk.warning, kind: 'warn' } : null)
      setRec(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [rec]) // setBinding liest die aktuelle Belegung ueber latest (kein neuer Listener je Tastendruck)

  const changed = Object.keys(ui.shortcuts ?? {}).length > 0
  return (
    <section className="sc-settings">
      {SHORTCUT_GROUPS.map((g) => (
        <div key={g} className="sc-group">
          <h4>{g}</h4>
          {SHORTCUTS.filter((s) => s.group === g).map((s) => {
            const combo = b[s.id]
            const others = conflicts.get(s.id)
            const recording = rec === s.id
            return (
              <div key={s.id} className={`sc-row${recording ? ' rec' : ''}${others ? ' conflict' : ''}`}>
                <div className="sc-main">
                  <span className="sc-label" title={s.hint}>{s.label}</span>
                  {others && <p className="sc-warn" role="alert">{conflictText(s.id, others)}</p>}
                  {note?.id === s.id && <p className={note.kind === 'error' ? 'sc-err' : 'sc-warn'} role="status">{note.text}</p>}
                </div>
                <div className="sc-acts">
                  {!recording && combo !== s.def && <IconButton icon="undo" size={14} label={s.def ? `Zurück auf Standard: ${formatCombo(s.def)}` : 'Zurück auf Standard: ohne Kürzel'} onClick={() => { setNote(null); setBinding(s.id, s.def) }} />}
                  {!recording && combo && <IconButton icon="x" size={14} label="Ohne Kürzel. Über „Alle Befehle“ bleibt es erreichbar." onClick={() => { setNote(null); setBinding(s.id, ''); toast('Tastenkürzel entfernt', 'info', { ms: 10_000, action: { label: 'Rückgängig', run: () => setBinding(s.id, combo) } }) }} />}
                </div>
                <button type="button" className="sc-keys" aria-label={`${s.label}: ${recording ? 'Tasten drücken' : combo ? formatCombo(combo) : 'ohne Kürzel'}, ändern`} title={recording ? 'Aufnahme abbrechen' : 'Anklicken und die neuen Tasten drücken'} onClick={() => { setNote(null); setRec(recording ? null : s.id) }}>
                  {recording ? <span className="sc-recording">Tasten drücken …</span> : combo ? <Keys combo={combo} /> : <span className="sc-none">festlegen</span>}
                </button>
              </div>
            )
          })}
        </div>
      ))}
      <div className="acts"><Button small disabled={!changed} onClick={() => { setRec(null); setNote(null); zuruecksetzen(['ui.shortcuts'], 'Tastenkürzel auf Standard zurückgesetzt') }}>Alle zurücksetzen</Button></div>
    </section>
  )
}
