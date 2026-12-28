// Welle 21: Schiedsrichter-Frage ("mehrdeutig") und Karte "Schleife erkannt" nutzen dieselbe Rueckfrage-Karte wie ask_user
// (AskCard). Hier die Fragen und die Umsetzung der Antwort in die bisherigen Aktionen. Rein, ohne React. KOPIE von
// src/renderer/src/lib/ask-cards.ts (PC) - test/welle21-ask.test.ts prueft, dass beide gleich bleiben.
import type { AskAnswer, AskQuestion, PrueferChoice } from './types'

/** Schiedsrichter bei "mehrdeutig": Test hat recht / Test ist falsch / Ueberspringen (+ Sonstiges = gewuenschtes Verhalten). */
export function refereeQuestions(question: string, file: string): AskQuestion[] {
  return [{
    header: 'Schiedsrichter',
    question: question || `Wie soll sich das Programm im Fall aus ${file} verhalten?`,
    multiSelect: false,
    options: [
      { label: 'Test hat recht – Code anpassen', description: 'Der Test erwartet das richtige Verhalten – Forge passt den Code an.' },
      { label: 'Test ist falsch', description: 'Der Test erwartet etwas Falsches – er wird verworfen (steht im Bericht).' },
      { label: 'Überspringen', description: 'Jetzt nicht entscheiden – der Test wird zurückgestellt und läuft nicht mehr mit.' }
    ]
  }]
}

const REFEREE_CHOICES: PrueferChoice[] = ['code', 'test', 'skip']

/** Antwort -> Aktion. Nur "Sonstiges" (Freitext) = gewuenschtes Verhalten: Code danach anpassen, der Text geht mit. */
export function refereeChoice(answers: readonly AskAnswer[]): { choice: PrueferChoice; note: string } {
  const a = answers[0] ?? { selected: [] }
  const note = a.other?.trim() ?? ''
  const i = a.selected[0]
  return { choice: i !== undefined && REFEREE_CHOICES[i] ? REFEREE_CHOICES[i] : 'code', note }
}

/** Schleifen-Bremse: Weiter / Anders versuchen / Stopp (+ Sonstiges = eigene Anweisung). */
export function loopQuestions(message: string): AskQuestion[] {
  return [{
    header: 'Schleife',
    question: message ? `Wie soll es weitergehen? (${message})` : 'Wie soll es weitergehen?',
    multiSelect: false,
    recommended: 1,
    options: [
      { label: 'Weiter', description: 'Forge macht genau so weiter.' },
      { label: 'Anders versuchen', description: 'Forge geht es auf einem anderen Weg an.' },
      { label: 'Stopp', description: 'Der Auftrag bleibt angehalten.' }
    ]
  }]
}

export type LoopAction = { kind: 'weiter' } | { kind: 'anders' } | { kind: 'stopp' } | { kind: 'text'; text: string }

/** Antwort -> Aktion. "Sonstiges" hat Vorrang: der Freitext geht als eigene Anweisung raus (Forge setzt damit fort). */
export function loopAction(answers: readonly AskAnswer[]): LoopAction {
  const a = answers[0] ?? { selected: [] }
  const text = a.other?.trim() ?? ''
  if (text) return { kind: 'text', text }
  const i = a.selected[0]
  return i === 1 ? { kind: 'anders' } : i === 2 ? { kind: 'stopp' } : { kind: 'weiter' }
}
