/** Uhrzeit mit Sekunden fuer die Listen im Seitenfenster. */
export function fmtZeit(ts: number): string {
  return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
