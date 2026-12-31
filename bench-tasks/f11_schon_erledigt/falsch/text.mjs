// Textfunktionen (erfundenes Beispiel)

/** Entfernt Leerzeichen am Rand und doppelte Leerzeichen. */
export function saeubere(s) {
  return s.trim().replace(/\s+/g, ' ')
}

/** Erster Buchstabe groß, der Rest bleibt. */
export function grossAnfang(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

/** Erster Buchstabe groß. */
export function grossAnfang2(s) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
