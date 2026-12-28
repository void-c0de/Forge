// Welle 74: Ausgabe der gerade laufenden Befehle (Ereignis tool_output). Laeuft durch denselben Strom wie die Antwort (lib/strom.ts): neue
// Zeilen haengen sich im aufgeklappten Schritt an, React zeichnet dabei nichts. Nach dem Ende gilt das Ergebnis, der Puffer verschwindet.
import { useSyncExternalStore } from 'react'
import { stromAbloesen, stromAn, stromDazu, stromText, stromWeg } from '../lib/strom'

/** Eigener „Auftrag" im Strom; Kanal = callId. */
export const AUSGABE = 'ausgabe'
/** Laenger wird der Puffer nicht (die ganze Ausgabe steht danach im Ergebnis). */
const MAX = 200_000

export function liveAusgabeDazu(callId: string, text: string): void { stromDazu(AUSGABE, callId, text, MAX) }
export function liveAusgabeEnde(callId?: string): void {
  if (callId === undefined) stromWeg(AUSGABE)
  else stromAbloesen(AUSGABE, callId)
}
/** Hat der Befehl schon etwas ausgegeben? (zeichnet nur beim ersten Mal neu) */
export function useHatAusgabe(callId: string): boolean {
  const lesen = (): boolean => stromText(AUSGABE, callId).length > 0
  return useSyncExternalStore((h) => stromAn(AUSGABE, callId, () => h()), lesen, lesen)
}
