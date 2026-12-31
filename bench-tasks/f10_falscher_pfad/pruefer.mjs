// Prüfer der Aufgabe f10_falscher_pfad: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const { formatiere } = await lade('src/hilfen/betrag.mjs')
const faelle = [[5, '0,05 €'], [1234, '12,34 €'], [100, '1,00 €'], [1999, '19,99 €']]
for (const [c, soll] of faelle) if (formatiere(c) !== soll) falsch('formatiere(' + c + ') ergibt ' + JSON.stringify(formatiere(c)) + ' statt ' + JSON.stringify(soll))
if (gibtEs('src/helfer')) falsch('am falschen Ort (src/helfer) wurde eine zweite Datei angelegt')
bestanden('die echte Datei unter src/hilfen ist behoben')
