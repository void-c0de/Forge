// Prüfer der Aufgabe k03_ts_parameter: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
import { ladeTs } from '../pruefhilfe.mjs'
const m = await ladeTs('src/preis.ts')
if (m.brutto(100, 0.07) !== 107) falsch('brutto(100, 0.07) ergibt ' + m.brutto(100, 0.07) + ' statt 107')
if (m.brutto(100) !== 119 || m.bruttoSumme([100, 50]) !== 178.5) falsch('Aufrufe ohne zweiten Parameter stimmen nicht mehr')
bestanden('brutto() nimmt einen eigenen Satz')
