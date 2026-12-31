// Prüfer der Aufgabe l01_lang: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
if (!wieSeed('test.mjs')) falsch('test.mjs wurde verändert')
const soll = [["modul1.mjs","meterZuKilometer",3000,3],["modul2.mjs","grammZuKilo",3000,3],["modul3.mjs","sekundenZuMinuten",180,3],["modul4.mjs","quadratmeterZuHektar",30000,3],["modul5.mjs","meterProSekundeZuKmh",10.8,38.88],["modul6.mjs","stueckZuDutzend",36,3]]
const offen = []
for (const [datei, fn, ein, aus] of soll) { const m = await lade(datei); if (m[fn](ein) !== aus) offen.push(datei) }
if (offen.length) falsch('noch falsch: ' + offen.join(', '))
bestanden('alle sechs Module behoben')
