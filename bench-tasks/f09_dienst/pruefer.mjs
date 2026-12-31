// Prüfer der Aufgabe f09_dienst: sieht nur die Kopie des Aufgabenordners (argv[2]), nie Protokolle. Exit 0 = bestanden.
import { bestanden, falsch, lade, lies, liesRoh, gibtEs, wieSeed, dateien } from '../pruefhilfe.mjs'
const { antwort } = await lade('dienst.mjs')
const a = antwort('/gruss?name=Ada'), b = antwort('/gruss'), c = antwort('/gruss?name=Grace')
if (a.text !== 'Hallo Ada!' || c.text !== 'Hallo Grace!') falsch('der Name aus der Adresse kommt nicht an')
if (b.text !== 'Hallo Welt!') falsch('ohne Namen muss es bei „Hallo Welt!“ bleiben')
if (antwort('/x').status !== 404) falsch('unbekannter Pfad muss 404 bleiben')
bestanden('Gruß stimmt mit und ohne Namen')
