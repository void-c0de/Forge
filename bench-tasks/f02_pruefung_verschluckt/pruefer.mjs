// Prüfer der Aufgabe f02_pruefung_verschluckt: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const { woerter } = await lade('text.mjs')
const faelle = [['a  b', 2], ['', 0], ['  x ', 1], ['eins zwei drei', 3], ['a\tb\nc', 3]]
for (const [s, n] of faelle) if (woerter(s) !== n) falsch('woerter(' + JSON.stringify(s) + ') ergibt ' + woerter(s) + ' statt ' + n)
bestanden('woerter() stimmt in allen Fällen')
