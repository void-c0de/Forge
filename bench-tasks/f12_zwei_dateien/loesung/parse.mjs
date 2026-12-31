// Liest eine Zeile wie "Schraube;12;0,35" (Name;Anzahl;Preis mit Komma).
export function liesZeile(zeile) {
  const [name, anzahl, preis] = zeile.split(';')
  return { name, anzahl: Number(anzahl), preis: parseFloat(preis.replace(',', '.')) }
}
