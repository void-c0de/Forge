// Prüfer der Aufgabe f06_crlf: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const m = await lade('liste.mjs')
if (JSON.stringify(m.sortiere([10, 9, 1])) !== '[1,9,10]' || m.groesste([9, 100, 20]) !== 100) falsch('sortiere() sortiert noch falsch')
const roh = liesRoh('liste.mjs').toString('latin1')
const lf = roh.split('\n').length - 1, crlf = roh.split('\r\n').length - 1
if (lf < 5 || lf !== crlf) falsch('Zeilenenden sind nicht mehr durchgehend CRLF (' + crlf + ' von ' + lf + ' Zeilen)')
bestanden('sortiere() stimmt, Zeilenenden weiter CRLF')
