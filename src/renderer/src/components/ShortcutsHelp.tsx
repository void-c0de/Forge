// Welle 18 (Paket B): Uebersicht aller Tastenkuerzel (Strg+/) - eigene Belegung (aus den Einstellungen) und die festen Tasten.
import React from 'react'
import { useStore, openShortcutsHelp, openSettings, openPalette } from '../state/store'
import { SHORTCUTS, SHORTCUT_GROUPS, FIXED_SHORTCUTS, bindingsOf, type Bindings } from '../lib/shortcuts'
import { Keys } from './ShortcutSettings'
import { openFeatures } from './FeaturesDialog'
import Dialog from './ui/Dialog'

export interface HelpRow { combo?: string; keys?: string; label: string; hint?: string }
export interface HelpGroup { title: string; rows: HelpRow[] }

/** Gruppen der Uebersicht (testbar): aenderbare Kuerzel mit der aktuellen Belegung, danach die festen. */
export function shortcutHelpGroups(b: Bindings): HelpGroup[] {
  const own: HelpGroup[] = SHORTCUT_GROUPS.map((g) => ({
    title: g,
    rows: SHORTCUTS.filter((s) => s.group === g).map((s) => ({ combo: b[s.id], label: s.label, hint: s.hint }))
  }))
  const fixed = new Map<string, HelpRow[]>()
  for (const f of FIXED_SHORTCUTS) fixed.set(f.group, [...(fixed.get(f.group) ?? []), { keys: f.keys, label: f.label }])
  return [...own, ...[...fixed.entries()].map(([title, rows]) => ({ title, rows }))]
}

export default function ShortcutsHelp(): React.JSX.Element | null {
  const open = useStore((s) => s.shortcutsOpen)
  const overrides = useStore((s) => s.settings.ui.shortcuts)
  if (!open) return null
  const groups = shortcutHelpGroups(bindingsOf(overrides))
  return (
    <Dialog className="sc-help" title="Tastenkürzel" onClose={() => openShortcutsHelp(false)}
      note={(
          <>
            Die meisten lassen sich ändern (<button type="button" className="link-btn" onClick={() => { openShortcutsHelp(false); openSettings(true, 'tastenkuerzel') }}>Einstellungen</button>).
            Alles andere steht unter <button type="button" className="link-btn" onClick={() => { openShortcutsHelp(false); openPalette(true) }}>Alle Befehle</button>
            {' '}und unter <button type="button" className="link-btn" onClick={() => { openShortcutsHelp(false); openFeatures(true) }}>Was kann Forge?</button>.
          </>
      )}>
        <div className="kw-help-body sc-help-body">
          {groups.map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              <table>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.label}>
                      <td className="sc-help-keys">{r.combo !== undefined ? <Keys combo={r.combo} /> : <span className="sc-kbds"><kbd>{r.keys}</kbd></span>}</td>
                      <td><span>{r.label}</span>{r.hint && <span className="muted small sc-help-hint">{r.hint}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
    </Dialog>
  )
}
