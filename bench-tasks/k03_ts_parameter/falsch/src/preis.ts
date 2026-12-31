// Preise (erfundenes Beispiel)

/** Brutto aus Netto, auf Cent gerundet. */
export function brutto(netto: number, satz: number): number {
  return Math.round(netto * (1 + satz) * 100) / 100
}

/** Brutto für mehrere Posten. */
export function bruttoSumme(posten: number[]): number {
  return Math.round(posten.reduce((s, p) => s + brutto(p), 0) * 100) / 100
}
