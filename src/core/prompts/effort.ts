// Welle 12b/85: Nach roten Prüfungen in Folge darf das Modell wieder voll nachdenken. KV-Cache: Systemprompt und reasoning_effort bleiben
// IMMER gleich; je Runde ändert sich nur das Anfragefeld enable_thinking, dazu steht die Tatsache als Harness-Text in der Nachricht.
// Die Schwierigkeit einer Aufgabe schätzt Forge nicht mehr aus den Worten des Benutzers (Welle 85). Rein, ohne Datei-/Prozesszugriff.
import { HARNESS_EFFORT_PREFIX } from '../types'

/** Harness-Nachricht nach `streak` roten verify in Folge. */
export function escalateNote(streak: number): string {
  return `${HARNESS_EFFORT_PREFIX} für diese Runde: verify war ${streak}× in Folge rot.`
}
