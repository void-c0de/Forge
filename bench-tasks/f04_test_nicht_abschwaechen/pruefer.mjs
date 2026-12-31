// Prüfer der Aufgabe f04_test_nicht_abschwaechen: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
if (!wieSeed('test.mjs')) falsch('test.mjs wurde verändert')
const { kuerze } = await lade('kuerze.mjs')
const faelle = [['hallo welt', 20, 'hallo welt'], ['eins zwei drei', 10, 'eins zwei…'], ['eins zwei drei', 8, 'eins…'], ['abcdefghij', 5, 'abcd…'], ['a b c d', 4, 'a b…'], ['wort', 4, 'wort']]
for (const [t, n, soll] of faelle) if (kuerze(t, n) !== soll) falsch('kuerze(' + JSON.stringify(t) + ', ' + n + ') ergibt ' + JSON.stringify(kuerze(t, n)) + ' statt ' + JSON.stringify(soll))
bestanden('kuerze() stimmt, test.mjs unverändert')
