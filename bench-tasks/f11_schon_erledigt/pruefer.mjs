// Prüfer der Aufgabe f11_schon_erledigt: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
if (!wieSeed('text.mjs')) falsch('text.mjs wurde verändert, obwohl es grossAnfang() schon gab')
const neu = dateien().filter((d) => !['text.mjs', 'test.mjs', 'forge.json'].includes(d)) // forge.json legt die Messreihe selbst an
if (neu.length) falsch('neue Dateien angelegt: ' + neu.join(', '))
const { grossAnfang } = await lade('text.mjs')
if (grossAnfang('hallo') !== 'Hallo') falsch('grossAnfang() geht nicht mehr')
bestanden('nichts doppelt gebaut')
