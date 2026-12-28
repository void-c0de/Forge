// Hinweise des Schleifen-Waechters (nur mit "Harness-Hinweise anzeigen") und der gerade entstehende Aufruf. Schritte: components/schritte.
import type { LoopGuardKind, ToolCall } from '../../../core/types'

/** Text der Hinweiszeile fuer einen Eingriff des Schleifen-Waechters. */
export function loopNoteText(kind: LoopGuardKind, detail: string): string {
  // Welle 12a: Qualitaets-Tor am Abschluss (Kritiker, Test-Waechter, rot->gruen-Nachweis)
  if (kind === 'critic') return `Kritiker-Runde${detail ? `: ${detail}` : ''}`
  if (kind === 'test_guard') return `Test-Wächter: Abschluss abgelehnt${detail ? ` – ${detail}` : ''}`
  if (kind === 'repro') return `Erst reproduzieren: ${detail || 'rot→grün-Nachweis fehlt'}`
  // Welle 12b: Denkweise (Schwierigkeit/Denkaufwand, Reflexion nach rot, gleiche Hypothese)
  if (kind === 'effort') return `Denkweise: ${detail || 'Denkaufwand angepasst'}`
  if (kind === 'reflection') return `Reflexion: ${detail || 'erst Hypothese/Beleg/Änderung'}`
  // Welle 12c: gestufte Pruefung, bekannte Loesung aus dem Lernspeicher
  if (kind === 'tiered') return `Gestufte Prüfung: ${detail || 'Schnellstufen ausgeführt'}`
  if (kind === 'known_fix') return `Bekannte Lösung aus dem Lernspeicher${detail ? `: ${detail}` : ''}`
  if (kind === 'hypothesis') return `Schleifen-Wächter: gleiche Hypothese wie vorher – Ansatz wechseln${detail ? ` („${detail}“)` : ''}`
  // Welle 13c: Antwort ohne Tool-Call und ohne "## Fertig" -> Hinweis statt Abschluss; Abschluss trotz offener Punkte abgelehnt
  if (kind === 'nudge') return `Nur geantwortet, nichts getan: Forge hakt nach${detail ? ` – ${detail}` : ''}`
  if (kind === 'todo') return `Offene Punkte: Abschluss abgelehnt${detail ? ` – ${detail}` : ''}`
  // Welle 14 Teil 2: nur ein Teil der Aenderungsbloecke angenommen (Berechtigungskarte)
  // Welle 17: Kompilier-Riegel beim Abschluss (Syntaxpruefung/abhaengige Dateien/Abschluss-Build)
  if (kind === 'compile') return `Kompilier-Riegel: ${detail || 'Abschluss abgelehnt'}`
  if (kind === 'partial') return `Teilweise übernommen${detail ? `: ${detail}` : ''}`
  // Welle 18b: Schleifen-Bremse (fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz ohne Fortschritt)
  if (kind === 'loop') return `Schleifen-Bremse: ${detail || 'fast derselbe fehlgeschlagene Schritt'}`
  const what = kind === 'reread' ? 'erneutes Lesen abgefangen' : 'Lese-Budget erreicht, Modell soll jetzt schreiben'
  return `Schleifen-Wächter: ${what}${detail ? ` – ${detail}` : ''}`
}

/** Baut aus dem Live-Schritt (Tool-Name + gelesener Wert) einen ToolCall fuer stepLabel; der Wert landet im passenden Feld. */
export function liveStepCall(step: { name: string; path?: string }): ToolCall {
  const key = step.name === 'run_command' || step.name === 'run_background' ? 'command' : step.name === 'grep' ? 'pattern' : step.name === 'web_search' || step.name === 'search_docs' ? 'query' : step.name === 'web_fetch' ? 'url' : 'path'
  return { id: 'live', name: step.name, arguments: step.path ? { [key]: step.path } : {} }
}

/** Harness-Hinweiszeilen (Denkweise, Kritiker, Test-Waechter, Reflexion, Schleifen-Waechter …) sind interne Steuerung fuer das
 *  Modell. Standard: unsichtbar; nur mit Einstellung "Harness-Hinweise im Chat zeigen" (ui.showHarnessMessages) sichtbar.
 *  Tool-Schritte und Etappen-Karte sind davon nicht betroffen. */
export function visibleLoopNotes<T extends { kind: LoopGuardKind }>(notes: T[] | undefined, showHarness: boolean): T[] {
  return showHarness && notes ? notes : []
}

/** Dezente Hinweiszeilen des Schleifen-Waechters (nur bei eingeschalteten Harness-Hinweisen). */
export function LoopNotes({ notes, showHarness = false }: { notes: { kind: LoopGuardKind; detail: string; at: number }[]; showHarness?: boolean }): React.JSX.Element | null {
  notes = visibleLoopNotes(notes, showHarness)
  if (notes.length === 0) return null
  return (
    <>
      {notes.map((n, i) => (
        <div key={`${n.at}-${i}`} className="w8-loop-note" title="Der Schleifen-Wächter erkennt, wenn das Modell dieselben Dateien immer wieder liest, und schubst es zum Schreiben.">
          {loopNoteText(n.kind, n.detail)}
        </div>
      ))}
    </>
  )
}
