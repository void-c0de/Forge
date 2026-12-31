// Gesamtwert einer Liste von Artikeln (Anzahl mal Preis, auf Cent gerundet).
export function gesamt(artikel) {
  return Math.round(artikel.reduce((s, a) => s + a.anzahl * a.preis, 0) * 100) / 100
}
