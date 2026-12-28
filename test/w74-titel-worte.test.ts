// Welle 74: vorlaeufiger Titel aus den eigenen Worten. Erfundene Nachrichten in der Art, wie wirklich getippt wird: klein, ohne Satzzeichen, mit
// Tippfehlern, Fluchen und englischen Brocken. Je Nachricht die Titel, die gut genug sind; '' = lieber „Neuer Chat“ als Unsinn.
import { describe, expect, it } from 'vitest'
import { autoTitle, clipTitle, hatThema, isDefaultTitle, titelBrauchbar } from '../src/core/title'
import { titelAusAntwort } from '../src/core/title-tag'

const FAELLE: [string, string[]][] = [
  // etwas bauen
  ['kannst du mir mal ne app bauen wo ich meine ausgaben eintragen kann und am ende vom monat ne übersicht bekomme', ['App: Ausgaben eintragen', 'App für Ausgaben', 'Ausgaben-App bauen']],
  ['ok also pass auf ich brauche ein script was alle bilder in nem ordner kleiner macht', ['Script: Bilder verkleinern']],
  ['bau mir eine webseite für mein café mit öffnungszeiten und karte', ['Webseite für Café bauen']],
  ['bau mir tetris in python', ['Tetris in Python bauen']],
  ['mach mir ein snake spiel das im browser läuft', ['Snake-Spiel erstellen', 'Snake-Spiel im Browser']],
  ['bau ne to do liste app mit react', ['Todo-Liste-App mit React bauen']],
  ['mach nen discord bot der musik abspielt', ['Discord-Bot: Musik abspielen']],
  ['ich will ein haushaltsbuch programm in c++ mit gui', ['Haushaltsbuch-Programm in C++ bauen']],
  ['baue mir ein tool mit dem ich pdf dateien analysieren kann', ['Tool: PDF-Dateien analysieren']],
  ['schreib mir ein programm das elf dateien liest', ['Programm: ELF-Dateien lesen']], // „elf“ ist auch ein Zahlwort, vor „Dateien“ gilt das Dateiformat
  ['ich brauche einen timer für die küche', ['Timer für Küche bauen']],
  ['schreib mir n bash script das jeden tag ein backup macht', ['Bash-Script: Backup erstellen']],
  ['ich brauche ne excel tabelle für meine arbeitszeiten', ['Excel-Tabelle für Arbeitszeiten']],
  ['ich will abnehmen mach mir nen trainingsplan', ['Trainingsplan erstellen']],
  ['mach ne präsentation über den klimawandel', ['Präsentation über den Klimawandel']],
  ['ich brauch ne regex für ein datum', ['Regex für Datum']],
  ['mach aus der excel tabelle ein diagramm', ['Diagramm aus Excel-Tabelle erstellen']],
  ['yo kannst du mir ne playlist app machen die spotify nutzt', ['Playlist-App: Spotify nutzen']],
  ['Füge eine Funktion sub() in src/math.ts hinzu und prüfe den Build', ['Funktion sub() in math.ts hinzufügen']],
  // etwas aendern
  ['das sieht irgendwie kacke aus mach mal die farben anders', ['Farben ändern']],
  ['mach den button größer', ['Button vergrößern']],
  ['mach die seite fürs handy schöner', ['Seite fürs Handy verschönern']],
  ['der hintergrund soll dunkelblau sein', ['Hintergrund dunkelblau machen']],
  ['ich will dass die werkzeugleiste sich die höhe merkt', ['Werkzeugleiste: Höhe merken']],
  ['ich will das der kalender auf dem handy auch benachrichtigungen schickt wenn was fällig ist', ['Kalender: Benachrichtigungen schicken', 'Benachrichtigungen auf dem Handy schicken', 'Benachrichtigungen schicken']],
  ['füg nen dark mode hinzu', ['Dark Mode hinzufügen']],
  ['bau login mit google ein', ['Login mit Google einbauen']],
  ['die farben gefallen mir nicht', ['Farben ändern']],
  ['passe die breite der spalten an', ['Breite der Spalten anpassen']],
  ['wie bekomme ich den rand weg', ['Rand entfernen']],
  ['kannst du die geschwindigkeit der suche verbessern', ['Geschwindigkeit der Suche verbessern']],
  ['kannste mal die ganzen console logs aus dem code raus machen', ['Console Logs entfernen']],
  ['räum mal den code auf', ['Code aufräumen']],
  ['benenn die dateien im ordner fotos nach datum um', ['Dateien nach Datum umbenennen', 'Dateien im Ordner Fotos umbenennen']],
  ['ich hab hier ne csv mit kunden kannst du die nach plz sortieren', ['CSV mit Kunden sortieren', 'CSV nach PLZ sortieren']],
  ['schreib den code in rust um', ['Code in Rust umschreiben']],
  ['der text ist zu klein mach den größer', ['Text vergrößern']],
  ['ey diese scheiß animation nervt mach die weg', ['Animation entfernen']],
  ['ich habe zwei tabellen und will die zusammenführen', ['Zwei Tabellen zusammenführen', 'Tabellen zusammenführen']],
  ['bitte die überschriften etwas kleiner', ['Überschriften verkleinern']],
  ['der dunkle modus sieht scheiße aus', ['Dunklen Modus verschönern']],
  ['kannst du mir helfen das wlan passwort zu finden', ['WLAN-Passwort finden']],
  ['schreib mir eine sql abfrage die alle kunden ohne bestellung zeigt', ['SQL-Abfrage: Kunden anzeigen']],
  ['kannst du die excel datei in ein pdf umwandeln', ['Excel-Datei umwandeln', 'Excel-Datei in PDF umwandeln']],
  ['benutz lieber postgres statt sqlite', ['Postgres statt SQLite benutzen']],
  // Fehler und Probleme
  ['mein laptop wird mega heiß beim zocken', ['Laptop wird heiß beim Zocken', 'Laptop wird heiß']],
  ['warum zeigt die liste keine einträge an', ['Liste zeigt keine Einträge']],
  ['die mails kommen doppelt an', ['Mails kommen doppelt an']],
  ['der server antwortet mit 502', ['Server antwortet mit 502']],
  ['fix den fehler in src/app.ts wo er beim start abstürzt', ['Fehler in app.ts beheben']],
  ['der button geht nicht', ['Button geht nicht']],
  ['ey der login geht net mehr fix das mal', ['Login geht nicht mehr']],
  ['fuck das scheiß menü geht schon wieder nicht auf', ['Menü geht nicht auf']],
  ['die app stürzt beim start ab', ['App stürzt beim Start ab']],
  ['warum ist mein laptop so langsam wenn ich den browser offen hab', ['Laptop ist langsam']],
  ['beim speichern kommt immer ein fehler', ['Fehler beim Speichern']],
  ['ich hab ein problem mit meinem drucker der druckt nur leere seiten', ['Problem mit Drucker']],
  ['hilfe mein docker container startet nicht', ['Docker-Container startet nicht']],
  ['das tablet verbindet sich nicht mit dem drucker', ['Tablet verbindet sich nicht mit Drucker']],
  ['wieso wird die datenbank nicht gefunden', ['Datenbank wird nicht gefunden']],
  ['npm run build schlägt fehl mit TS2345', ['npm run build schlägt fehl']],
  ['der test in foo.test.ts schlägt fehl', ['Test in foo.test.ts schlägt fehl']],
  ['fehler 404 auf der startseite', ['Fehler 404 auf der Startseite']],
  ["TypeError: Cannot read properties of undefined (reading 'map')\n    at App (src/App.tsx:12:5)\n    at renderWithHooks (node_modules/react-dom/index.js:1:2)", ['TypeError in App.tsx']],
  ['Traceback (most recent call last):\n  File "rechner.py", line 3, in <module>\nZeroDivisionError: division by zero', ['ZeroDivisionError in rechner.py']],
  // Fragen
  ['was ist der unterschied zwischen rust und go', ['Unterschied zwischen Rust und Go']],
  ['wie kann ich pdfs in word umwandeln', ['PDFs in Word umwandeln']],
  ['kannst du mir erklären wie promises in javascript funktionieren', ['Wie Promises in JavaScript funktionieren']],
  ['wie funktioniert der kv cache in llama.cpp', ['Wie KV-Cache in llama.cpp funktioniert']],
  ['erkläre mir quantenphysik', ['Quantenphysik erklären']],
  // Alltag
  ['schreib mir ein gedicht über den herbst', ['Gedicht über den Herbst schreiben']],
  ['schreib eine email an meinen vermieter wegen der heizung', ['Email an Vermieter schreiben']],
  ['ich brauche hilfe bei meiner bewerbung als koch', ['Bewerbung als Koch']],
  ['wir müssen unbedingt die rechnungen vom letzten jahr sortieren', ['Rechnungen vom letzten Jahr sortieren']],
  ['plan mir ne reise nach italien', ['Reise nach Italien planen']],
  ['kannst du mein lebenslauf überarbeiten', ['Lebenslauf überarbeiten']],
  ['such mir mal den besten laptop unter 1000 euro raus', ['Laptop unter 1000 Euro heraussuchen']],
  ['übersetz die readme auf englisch', ['Readme auf Englisch übersetzen']],
  // Gegenprüfung: das Ding ganz oder gar nicht (kein „Passwort bauen“, kein „Excel läuft nicht“)
  ['bau mir einen passwort generator als html seite', ['Passwort-Generator bauen']],
  ['ich brauche einen qr code generator', ['QR-Code-Generator bauen']],
  ['mein excel makro läuft seit dem update nicht', ['Excel-Makro läuft nicht seit dem Update']],
  ['mein excel dingsbums läuft nicht', ['']],
  ['vergleiche mal nextjs und remix für einen onlineshop', ['Next.js und Remix vergleichen']],
  ['vergleiche mal nextjs und qwik', ['Next.js und Qwik vergleichen', '']],
  ['ersetz überall das wort benutzer durch kunde', ['Wort Benutzer durch Kunde ersetzen']],
  ['benenne die variable user in kunde um', ['Variable user in Kunde umbenennen']],
  ['python oder java was soll ich lernen', ['Python oder Java lernen']],
  ['schreib mir eine geschichte über einen drachen der angst vor feuer hat', ['Geschichte über Drachen schreiben']],
  ['programmier einen chatbot für meine website der fragen zu produkten beantwortet', ['Chatbot für Website programmieren']],
  ['was ist der beste laptop für studenten', ['Laptop für Studenten']],
  // … Maße, Verneinung und das, was das Tuwort trifft, gehören dazu
  ['warum ist die zip 200 mb groß', ['ZIP ist 200 MB groß']],
  ['warum dauert der build 5 minuten', ['Build dauert 5 Minuten']],
  ['mach das logo 20 pixel kleiner', ['Logo verkleinern']],
  ['die ssd hat nur noch 5 gb frei', ['']],
  ['das passwort feld zeigt die punkte nicht an', ['Passwort-Feld zeigt Punkte nicht an']],
  ['das menü überlappt den text auf kleinen bildschirmen', ['Menü überlappt Text']],
  ['der kalender zeigt den falschen monat an', ['Kalender zeigt falschen Monat an']],
  ['excel zeigt die zahlen als datum an', ['Excel zeigt Zahlen als Datum an']],
  ['die suche findet nur ganze wörter', ['']],
  ['enter schickt die nachricht nicht ab', ['']],
  ['die checkbox lässt sich nicht anklicken', ['Checkbox lässt sich nicht anklicken']],
  ['das logo ist nicht mittig', ['Logo ist nicht mittig']],
  ['die tests laufen auf dem ci nicht', ['Tests laufen nicht auf dem CI']],
  ['die umlaute werden in der pdf falsch dargestellt', ['Umlaute in der PDF falsch dargestellt']],
  ['die preise werden im warenkorb doppelt berechnet', ['Preise im Warenkorb doppelt berechnet']],
  ['ich will ne mail kriegen wenn der bitcoin unter 50000 fällt', ['Mail kriegen', '']],
  ['mach die schlange grün statt blau', ['Schlange grün machen']],
  ['kannst du die liste exportierbar machen', ['Liste exportierbar machen']],
  ['gibt es eine möglichkeit die liste zu exportieren', ['Liste exportieren']],
  ['der sound knackt beim abspielen', ['']],
  ['wenn ich auf speichern klicke stürzt die app ab', ['App stürzt ab']],
  // … Eigenschaften und Richtungen klein, Namen richtig
  ['die uhrzeit ist um eine stunde falsch', ['Uhrzeit ist falsch']],
  ['die schrift ist viel zu dünn man kann nix lesen', ['Schrift ist zu dünn']],
  ['der toast verschwindet zu schnell', ['Toast verschwindet zu schnell']],
  ['schieb die buttons nach oben', ['Buttons nach oben verschieben']],
  ['das fenster springt nach rechts wenn ich scrolle', ['Fenster springt nach rechts']],
  ['alle links sind kaputt', ['Links sind kaputt']],
  ['such mir den film mit den sprechenden bären', ['Film mit sprechenden Bären suchen']],
  ['meine nvme wird nicht erkannt', ['NVMe wird nicht erkannt']],
  ['programmier mir ein vier gewinnt spiel', ['Vier-gewinnt-Spiel programmieren']],
  ['mach alles wieder rückgängig', ['']],
  ['mach das ding schneller', ['']],
  ['formulier das freundlicher', ['']],
  // ordentlich geschrieben und englisch
  ['Das Menü überlappt den Text auf kleinen Bildschirmen.', ['Menü überlappt Text']],
  ['Warum ist die EXE 300 MB groß?', ['EXE ist 300 MB groß']],
  ['Kannst du die Klasse UserService in zwei Klassen aufteilen?', ['Klasse UserService aufteilen']],
  ['Kannst du mir bitte ein Python-Skript schreiben, das CSV-Dateien zusammenführt?', ['Python-Skript: CSV-Dateien zusammenführen']],
  ['Behebe bitte den Absturz in render.cpp, wenn das Fenster minimiert wird', ['Absturz in render.cpp beheben']],
  ['can you fix the bug in main.cpp where the loop never ends', ['Fix bug in main.cpp', 'Bug in main.cpp beheben']],
  // kein sicherer Titel
  ['schau dir das mal an und sag mir was du davon hältst', ['']],
  ['da tut sich auch ganz lange einfach nichts bis man das mal anklickt oder so', ['']],
  ['ne ich mein das andere', ['']],
  ['bitte mach die suche oben rechts hin', ['']],
  ['das ist falsch', ['']],
  ['mein kind lernt gerade das einmaleins hast du ideen', ['']],
  ['alter was für ein scheiß code', ['']],
  ['bau mir was cooles', ['']],
  ['hier ist ein screenshot', ['']],
  ['kannst du mir sagen wie spät es ist', ['']],
  ['wie alt wird ein hamster', ['']],
  ['die kopfzeile soll beim scrollen oben bleiben', ['', 'Kopfzeile beim Scrollen']],
  ['rechne mir aus wie viel ich im monat sparen muss', ['']],
  ['lass die schlange schneller werden', ['']],
  ['mach weiter', ['']], ['moin', ['']], ['test', ['']], ['hallo forge wie gehts dir', ['']], ['ja genau so', ['']], ['nochmal', ['']], ['', ['']], ['😂😂', ['']], ['```\nint main() {}\n```', ['']]
]

describe('Titel aus den eigenen Worten', () => {
  it(`${FAELLE.length} Nachrichten, wie man sie tippt: ein guter Titel oder „Neuer Chat“`, () => {
    const falsch: string[] = []
    for (const [text, ok] of FAELLE) {
      const t = autoTitle(text)
      const ist = isDefaultTitle(t) ? '' : t
      if (!ok.includes(ist)) falsch.push(`${text.slice(0, 60)} → ${ist || '(nichts)'}`)
    }
    expect(falsch).toEqual([])
    expect(FAELLE.length).toBeGreaterThanOrEqual(80)
  })
  it('nie ein halber Satz: höchstens 6 Wörter und 42 Zeichen, kein „…“, erster Buchstabe groß', () => {
    for (const [text] of FAELLE) {
      const t = autoTitle(text)
      if (isDefaultTitle(t)) continue
      expect(t.length).toBeLessThanOrEqual(42)
      expect(t.split(/\s+/).length).toBeLessThanOrEqual(6)
      expect(t).not.toMatch(/…|\.$/)
      expect(t).toMatch(/^(?:\p{Lu}|npm|[\w-]+\.\w+)/u)
    }
  })
  it('hatThema: Gruß, Test, Fortsetzung haben keins', () => {
    for (const t of ['moin', 'hallo moiin', 'hallooo', 'hallo forge', 'test', 'mach weiter', 'weiter', 'danke', 'ok', 'schau dir das mal an', 'ja mach', '']) expect(`${t}: ${hatThema(t)}`).toBe(`${t}: false`)
    for (const t of ['der drucker spinnt', 'regex für ein datum', 'fix src/app.ts', 'was hältst du von typescript']) expect(`${t}: ${hatThema(t)}`).toBe(`${t}: true`)
  })
})

describe('Güte eines Titels (eigene Worte, Tag, Nachfrage)', () => {
  it('2 bis 6 Wörter, Ding und Tätigkeit', () => {
    for (const t of ['Ausgaben-App bauen', 'Farben ändern', 'Script: Bilder verkleinern', 'Unterschied zwischen Rust und Go', 'Snake mit Highscore', 'Fix login redirect', 'Tetris-Klon']) expect(`${t}: ${titelBrauchbar(t)}`).toBe(`${t}: true`)
  })
  it('nichts Allgemeines, kein einzelnes Wort, kein Satz, nichts Abgeschnittenes', () => {
    for (const t of ['Ding und Tätigkeit in 2–6 Wörtern', 'Ding und Tätigkeit', 'Hilfe beim Projekt', 'Benutzeranfrage', 'Code-Änderungen', 'Fehler beheben', 'Neue Aufgabe', 'Begrüßung und Test', 'Tetris', 'Ne app bauen wo ich meine…', 'Kannst du mir helfen', 'Ich will eine App', 'Mach mal die Farben anders', 'App mit sehr vielen Funktionen für jeden Tag', 'Webseite für die', '']) {
      expect(`${t}: ${titelBrauchbar(t)}`).toBe(`${t}: false`)
    }
  })
  it('Antwortet das Modell auf die Titel-Frage normal, ist der Satz kein Titel', () => {
    for (const t of ['Gut, erledigt', 'Alles klar', 'Okay, fertig']) expect(`${t}: ${titelBrauchbar(t)}`).toBe(`${t}: false`)
    for (const a of ['Der Mond hat 3474 km Durchmesser', 'Die Tests laufen jetzt alle grün', 'Mars ist rot', 'Es gibt drei Dateien', 'Mars liegt weiter außen.', 'Tests laufen wieder.', 'Mars ist rot.', 'Der Mond hat 3474 km Durchmesser.', '**Login geht jetzt.**']) expect(`${a} -> ${titelAusAntwort(a)}`).toBe(`${a} -> `)
    for (const t of ['Login geht nicht', 'Was ist ein Monoid', 'Warum ist der Himmel blau', 'Server läuft nicht mehr', 'Tests laufen lassen', 'Mond und Mars', 'Fertige App hochladen']) expect(`${t}: ${titelBrauchbar(t)}`).toBe(`${t}: true`)
    for (const [a, t] of [['Mond-Durchmesser berechnen.', 'Mond-Durchmesser berechnen'], ['Login geht nicht', 'Login geht nicht'], ['Was ist ein Monoid', 'Was ist ein Monoid'], ['<titel>Links sind kaputt</titel>', 'Links sind kaputt']] as const) expect(titelAusAntwort(a)).toBe(t)
  })
  it('nicht einfach der Satz des Benutzers und nicht das Beispiel aus der Regel', () => {
    expect(titelBrauchbar('Der Login geht nicht mehr richtig', ['der login geht nicht mehr richtig'])).toBe(false)
    expect(titelBrauchbar('Unterschied zwischen Rust und Go', ['was ist der unterschied zwischen rust und go'])).toBe(true)
    expect(titelBrauchbar('Ausgaben-App bauen', ['bau mir tetris'])).toBe(false)
    expect(titelBrauchbar('Ausgaben-App bauen', ['bau ne app für meine ausgaben'])).toBe(true)
  })
  it('kürzen an der Wortgrenze, ohne „…“ und ohne hängendes Wort', () => {
    expect(clipTitle('Ausgaben-App mit Monatsübersicht und Kategorien bauen')).toBe('Ausgaben-App mit Monatsübersicht')
  })
})
