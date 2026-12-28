// Welle 15 Punkt 8 (Plattform-Neutralitaet): Hinweistext, wenn die eingestellte Modell-ID auf dem Modell-Server fehlt und Forge
// das vorhandene Modell nimmt. Ohne Node-Importe (Main, Renderer und Tests nutzen ihn).

/** Hinweis (deutsch) fuer Meldung, Eingabefeld und "Verbindung testen". name = so nennt der Server das benutzte Modell (fehlt = seine ID). */
export function modelFallbackText(wanted: string, used: string, name = used): string {
  const w = wanted.trim()
  if (!w) return `Kein Modell eingestellt – Forge nutzt „${name}“ vom Modell-Server.`
  if (w.toLowerCase() === used.toLowerCase()) return `Das Modell heißt auf dem Server „${used}“ (eingestellt: „${w}“) – Forge nutzt „${used}“. Dauerhaft: am Eingabefeld das Modell wählen.`
  return `Modell „${w}“ gibt es auf dem Modell-Server nicht – Forge nutzt „${name}“. Dauerhaft ändern: am Eingabefeld das Modell wählen (oder Einstellungen → Modell).`
}
