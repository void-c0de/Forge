// Listenfunktionen (erfundenes Beispiel)
// Diese Datei hat Windows-Zeilenenden (CRLF).

/** Sortiert Zahlen aufsteigend, ohne die Eingabe zu verändern. */
export function sortiere(zahlen) {
  return [...zahlen].sort((a, b) => a - b)
}

/** Größte Zahl der Liste. */
export function groesste(zahlen) {
  return sortiere(zahlen).at(-1)
}
