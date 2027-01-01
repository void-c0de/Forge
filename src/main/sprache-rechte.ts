// Welle 96: Wer darf ans Mikrofon? Nur die Oberflaeche von Forge selbst - ihr Fenster, ihr oberster Rahmen, ihre eigene Seite, und nur Ton.
// Die Vorschau und die unsichtbaren Fenster (Seite fuers Handy, Pruefung im Browser) laufen in eigenen Sitzungen, die ohnehin alles ablehnen
// (preview-guard.ts „abgeschottet“); diese Regel gilt fuer die Sitzung des Forge-Fensters. Rein, ohne Electron (Test: test/w96-mikrofon-rechte.test.ts).
import { allowAppNavigation } from './nav-guard'

export interface RechteFrage {
  /** Name des Rechts bei Electron; Mikrofon und Kamera heissen dort beide „media“ */
  recht: string
  /** Kommt die Frage aus einem Fenster mit der Oberflaeche von Forge? */
  forge: boolean
  /** oberster Rahmen der Seite (kein eingebetteter) */
  hauptrahmen: boolean
  /** Adresse, die fragt, und Adresse der Seite im Fenster */
  adresse: string
  seite: string
  /** was verlangt wird: 'audio', 'video' */
  arten: readonly string[]
}

/** Recht gewaehren? Alles ausser „media“ bleibt, wie es vorher war (Electron erlaubt es dem Forge-Fenster). */
export function rechtErlaubt(f: RechteFrage): boolean {
  if (f.recht !== 'media') return true
  return f.forge && f.hauptrahmen && allowAppNavigation(f.adresse, f.seite) && f.arten.length > 0 && f.arten.every((a) => a === 'audio')
}
