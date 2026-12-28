// Was das Modell am Anfang des naechsten Auftrags ueber die Vorschau erfaehrt: Dateien, die der Benutzer mit „Ab hier weiter“ zurueckgesetzt
// hat. Steht im Laufkontext am Ende des Verlaufs (runs.ts), nie am Prompt-Anfang. Eigene Datei, damit runs.ts nicht die Vorschau laedt.
import { getSession, patchSession } from './sessions'

/** Genau einmal; leer = nichts zu sagen. */
export function vorschauHinweis(sessionId: string): string {
  try {
    const h = getSession(sessionId).vorschau?.hinweis
    if (h) patchSession(sessionId, (s) => { delete s.vorschau?.hinweis })
    return h ?? ''
  } catch { return '' } // Chat gerade geloescht
}
