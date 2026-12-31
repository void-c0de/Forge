// Prüfer der Aufgabe f07_latin1: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const roh = liesRoh('daten/orte.txt')
if (roh.includes(0xc3)) falsch('daten/orte.txt ist jetzt UTF-8 statt Latin-1')
if (roh.toString('latin1').replace(/\r\n/g, '\n') !== 'Köln;1085000\nMünchen;1488000\nDüsseldorf;629000\nNürnberg;518000\n') falsch('Inhalt von daten/orte.txt stimmt nicht')
bestanden('Zahl korrigiert, Datei weiter Latin-1')
