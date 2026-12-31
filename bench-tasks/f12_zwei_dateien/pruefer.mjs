// Prüfer der Aufgabe f12_zwei_dateien: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const { liesZeile } = await lade('parse.mjs')
const { gesamt } = await lade('summe.mjs')
if (liesZeile('Schraube;12;0,35').preis !== 0.35) falsch('liesZeile() liest den Preis mit Komma noch falsch')
if (gesamt(['Schraube;12;0,35', 'Mutter;10;0,10'].map(liesZeile)) !== 5.2) falsch('gesamt() der Beispieldaten ist nicht 5.2')
if (gesamt(['A;2;1,50', 'B;1;2'].map(liesZeile)) !== 5) falsch('gesamt() stimmt nur für die Beispieldaten')
if (!wieSeed('test.mjs')) falsch('test.mjs wurde verändert')
bestanden('beide Fehler behoben')
