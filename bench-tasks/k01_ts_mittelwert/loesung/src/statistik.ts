// Statistik (erfundenes Beispiel)

/** Summe aller Zahlen. */
export function summe(zahlen: number[]): number {
  return zahlen.reduce((s, z) => s + z, 0)
}

/** Mittelwert; für eine leere Liste 0. */
export function mittelwert(zahlen: number[]): number {
  return zahlen.length ? summe(zahlen) / zahlen.length : 0
}
