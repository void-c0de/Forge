// Rechnet das Modell gerade? Dann laesst Forge alles weg, was nebenbei Rechenzeit kostet (z. B. die Abfrage des Servers).
/** Lauf aktiv, Antwort stroemt oder ein Nebenaufruf wie Lernen, Zusammenfassen, Vorbereiten (Ereignis "llm:busy" aus chatCompletion). */
export function isModelBusy(s: { activeRunId: string | null; liveText?: boolean; llmBusy?: boolean }): boolean {
  return !!s.activeRunId || s.liveText === true || s.llmBusy === true
}
