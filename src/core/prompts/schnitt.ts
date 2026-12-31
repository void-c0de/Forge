// Eine Antwort hoert mitten im Satz auf: angehalten, von einer Nachricht unterbrochen, die Verbindung ist abgerissen oder sie hat sich nur noch
// endlos wiederholt (Welle 78, review/text-wiederholung.ts). Der Vermerk dazu bleibt im
// Verlauf fuer das Modell (harness-display.ts, wieAngezeigt laesst ihn weg); hier steht, was der Benutzer stattdessen in einer ruhigen Zeile liest.
import { HARNESS_ABRISS_NOTE, HARNESS_INTERRUPTED_NOTE, HARNESS_STOPPED_NOTE, HARNESS_WIEDERHOLT_NOTE } from '../types'

export type Schnitt = 'stopp' | 'nachricht' | 'abriss' | 'wiederholt'
const VERMERKE: Record<Schnitt, string> = { stopp: HARNESS_STOPPED_NOTE, nachricht: HARNESS_INTERRUPTED_NOTE, abriss: HARNESS_ABRISS_NOTE, wiederholt: HARNESS_WIEDERHOLT_NOTE }
/** Die ruhige Zeile darunter, am PC und in der App (nach „Stopp“ sagt es sonst schon die Endzeile). */
export const zeileFuer = (s: Exclude<Schnitt, 'stopp'>): string => (s === 'wiederholt' ? 'Wiederholung gekürzt' : 'Unterbrochen')
/** Der Vermerk, der im Verlauf ans Ende der halben Antwort kommt. */
export const vermerkFuer = (s: Schnitt): string => VERMERKE[s]
/** Welle 84: Hat Forge sich fuer eine Nachricht nur beim Nachdenken unterbrochen, ist nichts zerschnitten, was man sieht - dann keine Zeile. */
export function schnittVon(m: { role: string; content: string; zwischen?: { still?: true } }): Schnitt | undefined {
  if (m.role !== 'assistant' || (m.zwischen?.still && m.content === HARNESS_INTERRUPTED_NOTE)) return undefined
  return (Object.keys(VERMERKE) as Schnitt[]).find((s) => m.content.endsWith(VERMERKE[s]))
}
