// Prüfer der Aufgabe k01_ts_mittelwert: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
import { ladeTs } from '../pruefhilfe.mjs'
const m = await ladeTs('src/statistik.ts')
if (m.mittelwert([2, 4, 6]) !== 4 || m.mittelwert([10]) !== 10) falsch('mittelwert() rechnet falsch')
if (m.mittelwert([]) !== 0) falsch('mittelwert([]) ist nicht 0')
if (m.summe([1, 2]) !== 3) falsch('summe() geht nicht mehr')
bestanden('mittelwert() stimmt')
