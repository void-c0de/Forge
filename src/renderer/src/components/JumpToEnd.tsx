// Welle 18 Paket A: Schwebender Knopf „Zum Ende springen“ - erscheint, sobald im Chat hochgescrollt ist, mit Zaehler neuer
// Nachrichten bzw. dem Hinweis „Neue Antwort“, solange das Modell schreibt. Mitgescrollt wird nur, wenn man unten ist
// (ChatView). Der Knopf sitzt in einer klebenden Leiste am unteren Rand des Chats (position: sticky), nicht ueber dem Eingabefeld.
import React from 'react'
import { Icon } from './ui/Icon'

/** Beschriftung neben dem Pfeil: '' = nur Pfeil. streaming = das Modell schreibt gerade (live). */
export function jumpLabel(newCount: number, streaming: boolean, note = ''): string {
  if (streaming) return 'Neue Antwort'
  const n = newCount === 1 ? '1 neue Nachricht' : newCount > 1 ? `${newCount > 99 ? '99+' : newCount} neue Nachrichten` : ''
  // Welle 33: z. B. „Prüfbericht da“ - der Chat springt nicht hoch/runter, der Knopf sagt Bescheid
  return [n, note].filter(Boolean).join(' · ')
}

/** Neue Eintraege seit dem letzten Mal unten (nie negativ - z. B. nach dem Komprimieren werden es weniger). */
export function newSinceBottom(itemCount: number, seenAtBottom: number, atBottom: boolean): number {
  return atBottom ? 0 : Math.max(0, itemCount - seenAtBottom)
}

export default function JumpToEnd({ visible, newCount, streaming, note = '', onJump }: { visible: boolean; newCount: number; streaming: boolean; note?: string; onJump: () => void }): React.JSX.Element | null {
  if (!visible) return null
  const label = jumpLabel(newCount, streaming, note)
  return (
    <div className="w18-jump-wrap">
      <button
        type="button"
        className={`w18-jump ${label ? 'has-new' : ''} ${streaming ? 'live' : ''}`}
        onClick={onJump}
        title="Zum Ende springen – danach scrollt der Chat wieder automatisch mit"
        aria-label={label ? `Zum Ende springen – ${label}` : 'Zum Ende springen'}
      >
        <Icon name="down" />
        {label && <span className="w18-jump-text" aria-live="polite">{label}</span>}
      </button>
    </div>
  )
}
