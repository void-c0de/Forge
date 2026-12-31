// Preisrechnung (erfundenes Beispiel)
export const SATZ = 0.19

/** Netto aus Brutto, auf Cent gerundet. */
export function netto(brutto) {
  return Math.round((brutto / (1 + SATZ)) * 100) / 100
}

/** Rabattstufe nach Bestellwert - steht noch aus. */
export function rabattstufe(wert) {
  throw new Error('rabattstufe ist noch nicht gebaut')
}
