// Geldbeträge (erfundenes Beispiel)

/** Cent als Text, z. B. 1234 -> "12,34 €". */
export function formatiere(cent) {
  const euro = Math.floor(cent / 100)
  const rest = String(cent % 100).padStart(2, '0')
  return euro + ',' + rest + ' €'
}
