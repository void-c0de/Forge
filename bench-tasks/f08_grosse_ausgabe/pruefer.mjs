// Prüfer der Aufgabe f08_grosse_ausgabe: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
let w
try { w = JSON.parse(lies('werte.json')) } catch { falsch('werte.json ist kein gültiges JSON mehr') }
if (!Array.isArray(w) || w.length !== 3000) falsch('werte.json hat nicht mehr 3000 Einträge')
for (const e of w) {
  const soll = e.id === 1873 ? 0 : (e.id * 37) % 101
  if (e.wert !== soll) falsch('Eintrag ' + e.id + ' hat den Wert ' + e.wert + ' statt ' + soll)
}
bestanden('der eine fehlerhafte Wert ist 0, alle anderen unverändert')
