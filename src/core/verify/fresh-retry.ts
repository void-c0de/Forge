// Welle 61: „Frischer Ansatz“-Pivot nach wiederholtem rotem verify (speziell gegen Tunnelblick bei 3B-aktiven MoE-Modellen).
// Baut nach >= 2 roten verify-Versuchen in Folge einen klaren, kurzen Perspektivwechsel-Hinweis ohne Kontext-Verlust.

export const HARNESS_FRESH_RETRY_PREFIX = '[Harness] Frischer Ansatz'
export const FRESH_RETRY_STREAK = 2

export interface FreshRetryInput {
  streak: number
  originalTask: string
  lastErrorLine: string
  recentFiles: readonly string[]
}

/** Erzeugt einen kompakten Pivot-Hinweis, wenn das Modell zweimal hintereinander am selben verify-Fehler scheitert. */
export function buildFreshRetryNote(input: FreshRetryInput): string {
  const goal = input.originalTask.replace(/\s+/g, ' ').trim().slice(0, 220)
  const err = input.lastErrorLine.replace(/\s+/g, ' ').trim().slice(0, 220)
  const files = input.recentFiles.slice(0, 5).join(', ')
  const lines = [
    `${HARNESS_FRESH_RETRY_PREFIX} (${input.streak}× rotes verify in Folge – bisherigen Ansatz verwerfen!):`,
    goal ? `- Ziel: ${goal}` : '',
    err ? `- Aktueller Fehler: ${err}` : '',
    files ? `- Zuletzt geändert: ${files}` : '',
    '- Vorgehen: Verwirf deine bisherige Hypothese komplett. Recherchiere die genaue Fehlermeldung/API zuerst kurz per web_search (fetch_top=1 – z. B. GitHub Issues, Reddit, Doku), lies die betroffene Stelle + Aufrufer gezielt (read_file / symbol) und wähle einen grundlegend anderen Fix.'
  ].filter(Boolean)
  return lines.join('\n')
}
