// Modus eines Chats: Namen und ein Satz dazu (Eingabefeld, Befehls-Palette, Kuerzel).
import type { Mode } from '../../../core/types'

export const MODES: { value: Mode; label: string; desc: string }[] = [
  { value: 'auto', label: 'Auto', desc: 'Arbeitet selbstständig, fragt nur bei Unklarem' },
  { value: 'manual', label: 'Nachfragen', desc: 'Fragt vor jeder Änderung und jedem Befehl' },
  { value: 'accept_edits', label: 'Nur Befehle fragen', desc: 'Ändert Dateien selbst, fragt vor Befehlen' },
  { value: 'plan', label: 'Plan', desc: 'Liest und plant, ändert nichts' }
]
