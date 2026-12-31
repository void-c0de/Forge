// Prüfer der Aufgabe f05_mehrdeutige_ersetzung: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const m = await lade('tarife.mjs')
if (m.ermaessigt(100) !== 107) falsch('ermaessigt(100) ergibt ' + m.ermaessigt(100) + ' statt 107')
if (m.standard(100) !== 119 || m.voll(100) !== 119) falsch('standard() oder voll() wurde mitverändert')
bestanden('nur ermaessigt() geändert')
