// Ruhige Zeile unter einer Antwort, die mitten im Satz aufhoert (core/prompts/schnitt.ts).
import React from 'react'
import { zeileFuer, type Schnitt as Art } from '../../../../core/prompts/schnitt'
import { useStore } from '../../state/store'

/** lauf = der Auftrag, der hier endet. Nach „Stopp“ sagt das schon seine Endzeile („Abgebrochen nach …“): nie zweimal dasselbe.
 *  still (Welle 84) = Forge hat sich fuer eine Nachricht selbst unterbrochen: Die Zeile steht im Abstand zur Nachricht darunter und schiebt sie nicht weg. */
export function Schnitt({ art, lauf, laeuft, still = false }: { art: Art; lauf?: string; laeuft: boolean; still?: boolean }): React.JSX.Element | null {
  const endzeile = useStore((s) => !!lauf && (s.runs.some((r) => r.runId === lauf) || !!s.session?.runRecords?.[lauf]))
  if (art === 'stopp' && (laeuft || endzeile)) return null
  return <p className={`muted small${still ? ' schnitt-still' : ''}`} data-schnitt={art}>{art === 'stopp' ? 'Abgebrochen' : zeileFuer(art)}</p>
}
