// Fensterbreite in drei Stufen (docs/design/DESIGN.md, Grundsatz 5). Meldet sich nur, wenn die Stufe wechselt, nicht bei jedem Pixel.
import { useSyncExternalStore } from 'react'
import { DRAWER_AB, UEBER_AB } from './resize'

/** breit = Seitenfenster schiebt den Chat · mittel = es liegt darueber · schmal = auch die linke Leiste liegt darueber (Schublade) */
export type FensterArt = 'breit' | 'mittel' | 'schmal'
export function fensterArt(b = typeof window === 'undefined' ? 1440 : window.innerWidth): FensterArt {
  return b <= DRAWER_AB ? 'schmal' : b < UEBER_AB ? 'mittel' : 'breit'
}
const hoeren = (f: () => void): (() => void) => {
  window.addEventListener('resize', f)
  return () => window.removeEventListener('resize', f)
}
export function useFensterArt(): FensterArt { return useSyncExternalStore(hoeren, () => fensterArt(), () => fensterArt()) }
