# Forge – Gestaltung (verbindlich ab Welle 74)

Freigegebene Fassung. Vorlage zum Anklicken: `docs/design/entwurf.html` (im Browser öffnen, „Lauf abspielen“ drücken),
Bilder: `entwurf-*.png` (`rueckfrage`, `hintergrund`, `aenderungen` stammen aus einer etwas volleren Zwischenfassung: dort gelten nur die
Rückfrage-Karte bzw. der Reiter-Inhalt rechts). **Bei Zweifel gilt die Vorlage.** Maße, Farben und Abstände stehen dort im CSS. Die obere helle/dunkle Leiste
(„Entwurf / So ist es heute / Glut …“) gehört nicht zur App.

## Grundsätze
1. **Farbe heißt etwas.** Die Signalfarbe (`--live`, Standard „Glut“) steht nur dort, wo gerade etwas arbeitet, wo Forge auf den
   Benutzer wartet oder wo etwas unnötig neu gelesen wurde. Grün/Rot nur für Zeilen +/−, Tests grün/rot, Fehler. Alles andere ist neutral.
2. **Eine Zeile je Schritt, nichts verschachtelt.** Symbol, Verb, Ziel, Ergebnis rechts, Pfeil. Kein Sammelkasten „5 Schritte“, in den man
   erst hineinklicken muss. Ein Klick klappt den Inhalt direkt darunter auf.
3. **Keine Dekoration.** Kein Farbverlauf, kein Leuchten, keine Partikel, kein 3D-Logo, kein Glas/Blur, kein Schimmer, keine Emoji oder
   Unicode-Zeichen als Symbole (nur die SVG-Symbole der Vorlage, 16 px, Strich 1,5).
4. **Bewegung nur als Lebenszeichen:** der Punkt und das Laderad bei laufenden Schritten, Text läuft gleichmäßig ein. Sonst höchstens
   120–160 ms Deckkraft. `prefers-reduced-motion` schaltet alles ab. Während das Modell rechnet, keine Dauer-Animation über 2 Bilder/s
   außer dem Text (GPU gehört dem Modell).
5. **Nichts verdeckt etwas.** Seitenfenster schieben, statt zu überlagern (ab 1180 px Fensterbreite). Hinweise stehen in der Zeile über dem
   Eingabefeld, nie über dem Text; in Einstellungen und Gedächtnis unten am Rand. Dabei verschiebt sich nichts. Menüs werden am Fensterrand gedreht, nie abgeschnitten.
6. **Ein Ort je Sache, ein Name je Sache.** Zahlen: Zeile unter dem Eingabefeld → Klick → kleines Fenster → „Ganze Analyse öffnen“.
7. **Sichtbar ist nur, was gerade zählt; der Rest kommt nach einem Klick.** Knöpfe wie „In den
   Hintergrund“ stehen nie dauerhaft da, sondern im aufgeklappten Schritt bzw. in der aufgeklappten Etappen-Zeile.
8. **Klartext.** Kurze deutsche Sätze, Tätigkeitswörter auf Knöpfen, keine Fachkürzel ohne Erklärung.

**Für den, der alles zusammenzieht:** Zwei Prüfer lesen den fertigen Teil schon vorab gegen. Ihre bestätigten Befunde bekommst du als Liste (eventuell erst während deiner Arbeit:
vor dem Abliefern den gemeinsamen Zweig hereinholen und die Liste abarbeiten, jeden Punkt abhaken oder widerlegen).

## Nichts kürzen
**Nichts wird gekürzt, weggelassen oder vereinfacht, ohne vorher die ausdrückliche Zustimmung des Benutzers einzuholen.** Das gilt für alle:
- Nichts aus diesem Dokument, aus den Entwürfen und von den bisherigen Funktionen wird weggelassen, vereinfacht oder durch etwas Kleineres ersetzt. Auch keine Prüfung und kein Test.
- Was nicht fertig wurde oder nicht geht, steht im Bericht unter „skipped“, mit Grund. Wer alles zusammenzieht, baut es fertig. Was dann noch offen ist, wird dem
  Benutzer vor der Auslieferung einzeln vorgelegt; er entscheidet, nie ein Agent.

## Unzensiert

Forge bewertet, filtert und kommentiert keine Inhalte: keine Wortlisten, keine eingebauten Ablehnungen, keine Moral-Hinweise, weder im Systemprompt noch in Nebenaufrufen oder der Oberfläche. Was
das Modell antwortet, entscheidet allein das Modell. Der technische Schutz für PC und Dateien bleibt (Freigaben je Modus, „Nur lesen“, Systemordner, Schleifen-Bremse, Token beim Fernzugriff).

## Leistung (Grenzwerte für jedes Teil, Abnahme am Ende)
Forge darf den PC nicht bremsen: stabile 60 Bilder/s bei sehr wenig Last auf Grafikkarte, Prozessor und Arbeitsspeicher, denn beides teilt es sich mit dem
Modell. Gemessen wird mit `scripts/leistung.mjs` in der gebauten App, Chat mit 1.500 Nachrichten; **jedes Teil misst sich selbst mit und ohne seine Änderung.**

| Zustand | Grenze |
|---|---|
| Nichts läuft, Fenster sichtbar | 0 Bilder/s, unter 0,1 % eines Kerns, höchstens 5 Aufwachvorgänge/s |
| Fenster verdeckt oder minimiert | keine Zeitgeber unter 10 s, Vorschau-Seite angehalten, auch während das Modell schreibt keine Zeichenarbeit |
| Modell schreibt, 100 Tok/s | gleichmäßig 60 Bilder/s, unter 15 % eines Kerns, keine Aufgabe über 50 ms |
| Speicher: Fenster + Grafikprozess | nicht über 230 + 145 MB (Stand der neuen Ausgabe), wächst über 2 Stunden Dauerlauf nicht |
| Großen Chat öffnen | unter 300 ms |

- **Einmalige Effekte** (Titelwechsel, rollende Zahlen, gleitende Zeilen, Pille am Handy) sind erlaubt: nur `transform`/`opacity`, höchstens gut eine Sekunde, danach 0 Bilder. Schreibt das Modell gerade, darf der
  Effekt die 60 Bilder nicht stören; dann muss er sparsamer gebaut werden.
- **GSAP, Vorschau, Dateibaum, Analyse, Terminal** werden erst geladen, wenn man sie braucht. Die Vorschau-Seite ist ein eigener Prozess: ist ihr Reiter zu, wird sie nach kurzer Zeit angehalten, dann entladen.
- **Handy:** 60 Bilder/s beim Wischen und Schreiben auf einem Mittelklasse-Gerät, im Hintergrund kein CPU-Verbrauch und kein Suchen.
- Wer eine Grenze reißt, behebt die Ursache. Grenzwerte werden nicht angehoben, und es wird auch nichts weggelassen (siehe „Nichts kürzen“).

## Farben (nur in `styles/tokens.css`, sonst nirgends Farbwerte)
Hell | Dunkel – `--bg` #fcfcfb | #171716 · `--side` #f3f2ef | #1c1c1b · `--up` #ffffff | #222220 · `--hov` #e9e7e2 | #2a2a28 ·
`--line` #e0ded8 | #2e2e2b · `--line2` #cbc8c0 | #41403c · `--ink` #1c1b19 | #ebeae6 · `--ink2` #5b5852 | #aeaca5 · `--ink3` #726f68 | #8b8982 ·
`--ok` #2c7a4b | #76b98f · `--bad` #b93a31 | #e5827a · `--addbg` #e6f3ea | #1d2b22 · `--delbg` #fae9e7 | #331f1d ·
Grautreppe für Balken `--g1` #d6d3cb | #454440 · `--g2` #a5a29a | #7a7871 · `--g3` #6b6862 | #b6b4ac · `--g4` #1c1b19 | #f0efeb ·
Knopf im Schalter auf „Aus“ `--knopf-aus`: `--up` | `--ink2` (gesperrt: `--up` und blass).
Signalfarbe `--live`: **Glut** #c2461c | #f07d50 (Standard), Patina #0f766b | #56bfae, Stahl #2f5fae | #7fa8e6.
Einstellungen → Aussehen: Hell / Dunkel / wie Windows (Standard: Dunkel, wie bisher) und die Signalfarbe.

## Zeichen (Logo)

Helles „F“ mit glühendem Balken auf Anthrazit. Form und Farben stehen nur in `src/core/logo.json`; `npm run icons` macht daraus alle Symbole (Windows, Linux,
Android, Startbild), Seitenleiste und Infobereich zeichnen dieselbe Form. Das `.ico` ist seine Datei, unverändert. Der Balken ist die einzige Stelle, an der die Signalfarbe nichts meldet.

## Schrift
IBM Plex Sans (400/500/600) und IBM Plex Mono (400/500), **lokal mitgeliefert** (keine Netzanfrage), Ersatz `system-ui, "Segoe UI"`.
Größen: 12 (Nebenzeit, Kürzel) · 13 (Ergebnis rechts, Statuszeile) · 14 (Oberfläche) · 15 (Antworttext, Eingabe; Zeilenhöhe 1,62) · 22 (Überschrift).
Nur im Fenster „Neuigkeiten“ (Welle 78): 26 für das neueste Update, 16 für die drei davor.
Die bestehende Einstellung für die Schriftgröße skaliert alles gemeinsam. Radien 6/8/14, Schatten nur bei schwebenden Menüs.

## Aufbau
- **Links (252 px, ziehbar, einklappbar):** Forge · Neuer Chat (Strg N) · Suchen · Projekte mit ihren Chats · unten Gedächtnis und Einstellungen.
  Chatzeile: laufender Chat hat links den Punkt; wartet er auf den Benutzer, steht der Punkt still und hat einen Ring. Nur beim offenen Chat stehen rechts die geänderten Zeilen (+39 −13), sonst nichts, damit der
  Titel Platz hat; bei Maus darüber „⋯“, im Tooltip voller Titel, Zeilen und Zeit.
  Rechtsklick/⋯: Umbenennen (F2), Verschieben nach …, Oben anheften, Exportieren, Löschen (Entf) mit „Rückgängig“ (danach noch 30 Tage unter
  „Alle Befehle“ → „Gelöschte Chats zurückholen“). Ziehen auf ein Projekt verschiebt.
  Titel im Kopf anklicken = umbenennen. Abzweige („vor dem Zurückspulen“) stehen eingerückt unter ihrem Chat, nicht als eigene Hauptzeile.
- **Leisten-Knöpfe:** ganz links und ganz rechts im Kopf je ein Knopf, der die linke bzw. rechte Leiste ein- und ausfährt (Strg B / Strg J). Das
  übliche Symbol (Rahmen mit Streifen, rechts gespiegelt), passend zum Zustand animiert: Leiste offen = Streifen breit und gefüllt, Leiste zu =
  Streifen schmal am Rand und leer (0,22 s, gleichzeitig gleitet die Leiste). Aufbau siehe `.door` in der Vorlage. Das ✕ in der Reiterzeile
  gibt es nur, wenn das Seitenfenster den Kopf überdeckt (unter 1180 px).
- **Kopf (46 px):** Leisten-Knopf, Titel, Projekt … rechts: Weltkugel (Vorschau) · +39 −13 (Änderungen) · „● 1“ (Hintergrund, nur wenn etwas läuft) · Fensterknöpfe.
  Nach einem Update ganz vorn rechts „● Neuigkeiten“, bis es gelesen ist; im Chat unter 700 px Kopfbreite nur der Punkt.
- **Mitte (Spalte 720 px):** Nachrichten des Benutzers rechts als ruhige Fläche, Antworten als Text ohne Kasten.
- **Zwischendurch geschrieben:** Die eigene Nachricht steht sofort als normale Blase im laufenden Chat, darunter klein und grau „Forge liest das gleich“. Bis dahin liegen darüber
  „Jetzt senden“, „Bearbeiten“, „Zurückziehen“ (Maus oder Tab). Die Antwort ist gewöhnlicher Text, nie ein Schritt; steckt ein Wunsch darin, folgt eine ruhige Zeile in der
  Spalte der Schritte: Uhr „Kommt gleich dazu: …“, Haken „Erledigt: …“, ✕ „Nicht geschafft: …“, + „Kam dazu: …“ (alle Symbole grau). Nichts davon verschiebt die Blase, wenn Forge sie liest.
- **Warten:** eine kurze Zeile: was Forge gerade macht, Prozent, Zeit („Liest den Verlauf ein, 25 %  0:15“). Zahlen, Gründe und Vorstufen stehen im Hilfetext. Wird
  etwas noch einmal gelesen, steht „noch einmal“ in der Signalfarbe da.
- **Ende eines Laufs:** nur wenn etwas geändert oder geprüft wurde, **eine** Zeile: „Fertig in … · 3 Dateien geändert +39 −13 › · 49 Tests grün ·
  Statistik“. Klick auf die Dateien klappt je Datei eine Zeile auf (Name, +/−, Balken; Klick öffnet den Unterschied rechts). Eine reine Antwort
  (Gespräch, Geschichte, Frage) bekommt **keinen** Fertig-Block und keinen Rahmen. Rot, abgebrochen oder unvollständig steht genauso klar da.
- **Eingabefeld:** Text, „+“ (Datei/Bild, @, /, Im Hintergrund starten), Modus, Modell mit Denk-Stufe, Senden. Läuft etwas: Stopp in
  Signalfarbe. Getippter Text während eines Laufs: Enter speist ein, kleiner Pfeil öffnet „Jetzt senden“ / „Einreihen“.
  Darüber bei Bedarf: Etappen-Zeile (ohne Etappen: „Arbeitet seit 14 Sek.“), aufgeklappt mit der Liste und „Auftrag in den Hintergrund“;
  Rückfrage des Modells; Hinweis mit „Rückgängig“/„Ansehen“.
- **Statuszeile darunter:** `Ø 78 Tok/s ● 82 Tok/s` | `Cache 84 %` | `▬ Kontext 28 %`. Der Durchschnitt steht links,
  daneben mit Punkt der Live-Wert (0, wenn nichts läuft; zählt auch, während das Modell Code in Dateien schreibt). Schritte, Token und Zeiten stehen im
  kleinen Fenster. Klick auf jede Gruppe öffnet das kleine Fenster aus der Vorlage.
- **Seitenfenster rechts (ein Fenster, vier Reiter):** Vorschau · Änderungen · Analyse · Hintergrund, Breite ziehbar und gemerkt
  (Vorschau standardmäßig 46 % des Fensters, sonst 420 px). Terminal, Dateien und Web-Ergebnisse sind weitere Reiter, die erst erscheinen,
  wenn man sie öffnet. Der gewählte Reiter ist immer ganz zu sehen; wo Reiter verdeckt sind, läuft die Zeile weich aus.
- **Vorschau:** zeigt die gebaute Webseite wirklich an (Entwicklungsserver auf localhost oder HTML-Datei im Projekt), mit Neu laden, Adresse,
  Zeigen-und-ändern-Pfeil und „⋯“ (Handy-Breite, „Screenshot in den Chat“, „Im Browser öffnen“).
  **Zeitleiste** darunter: je Schritt, der etwas geändert hat, ein Punkt; ziehen zeigt die Seite in diesem Stand, „Ab hier weiter“ springt dorthin
  zurück (vorhandene Zwischenstände/Zurückspulen nutzen). **Zeigen und ändern** (Pfeil neben der Adresse,
  Strg Umschalt C): siehe eigener Abschnitt.
  Öffnet sich von selbst, wenn Forge eine Seite baut oder einen
  Entwicklungsserver startet (Einstellung, Standard an), lädt nach Änderungen neu, zeigt Fehler der Seite an. Nur lokale Adressen.
- **Bilder und Screenshots** stehen klein in ihrer Schritt-Zeile, nie groß im Chat: rechts die Auflösung(en), dann bis zu drei Vorschaubildchen
  (22 px hoch), davor „+2“, wenn es mehr sind. Mehrere Bilder nacheinander ergeben **eine** Zeile („Screenshots“). Klick auf die Zeile klappt alle Bilder
  mit Name und Auflösung auf, Klick auf ein Bild öffnet es groß (Pfeiltasten blättern, Esc schließt). Dasselbe gilt für Bilder, die der
  Benutzer anhängt, und für Bilder aus Werkzeugen und MCP.
- **Analyse:** Neu einlesen (Balken je Runde, farbig = unnötig neu gelesen, darunter der genaue Grund als Satz) · Zeit (Lesen, Denken,
  Werkzeuge, Schreiben) · Kontext · Token · dieser Lauf / dieser Chat / insgesamt. Für jeden Lauf, auch abgebrochene, auch nach Neustart.
- **Hintergrund:** oben „Auftrag direkt im Hintergrund starten“, darunter Läuft / Fertig über alle Chats. Ein laufender Befehl zeigt aufgeklappt
  seine Ausgabe live und darunter „In den Hintergrund“ und „Schritt abbrechen“. „Zurückholen“ bringt ihn wieder nach vorn.
- **Neuer Chat:** die letzten Chats, darunter das Eingabefeld mit der Projektleiste obendrauf (siehe „Projekt und Ordner wählen“). Sonst nichts.
- **Einstellungen:** 6 Seiten (Allgemein, Modell, Verhalten, Aussehen, Wissen & Werkzeuge, System) mit den wenigen wichtigen Schaltern,
  Rest unter „Erweitert“, Suchfeld, sofort gespeichert. Rechts oben ein Kreuz „Zurück zum Chat (Esc)“, im Gedächtnis genauso.

## Schritt-Zeilen: Verben
Nachgedacht (erster Satz als Vorschau, Dauer) · Gelesen (Zeilen) · Gesucht (Treffer) · Geändert (+/−) · Neu angelegt (+) · Ausgeführt
(Ergebnis in Worten oder „Fehler 1“) · Geprüft (49 grün / 2 rot) · Screenshot (Größe) · Im Web gesucht · Webseite gelesen · Gefragt (Antwort) ·
Gemerkt · Skill geladen. Läuft der Schritt: Gegenwart („Liest“, „Prüft“), Symbol in Signalfarbe, Laufzeit ab 3 Sekunden.
Aufgeklappt zeigt er, was wirklich passiert ist: die gelesene Stelle mit Zeilennummern, den Unterschied, Befehl samt Ausgabe, den ganzen Gedanken.
Nie rohes JSON.

**Ausnahmslos jeder Schritt ist aufklappbar**. Das steckt im Bauteil, nicht in der
einzelnen Schritt-Art: Eine Art ohne eigene Darstellung fällt auf „Angabe: Wert“ zurück, nie auf „nichts“ und nie auf JSON. Ein Test geht
alle Werkzeuge aus `ALL_TOOLS` durch und prüft, dass aufgeklappt lesbarer Inhalt erscheint. Darstellungen (zweiter Chat der Vorlage, `VIEW`):
- Gelesen: Zeilen mit Nummern, „… 36 Zeilen davor“. Gesucht: Treffer nach Datei, Fundstelle markiert. Geändert/Neu: Unterschied.
- Ausgeführt/Geprüft: Befehl, „Ohne Fehler · 3,1 Sek.“ oder „Fehler 6 · 0,3 Sek.“, Ausgabe mit grünen/roten Zeilen; lange Ausgabe gekürzt mit „Alles zeigen“.
- Gefragt: Frage, alle Möglichkeiten, die gewählte mit Haken. Etappen geplant: nummerierte Liste.
- Im Web gesucht: Titel, Adresse, Auszug. Webseite gelesen: Titel, Adresse, Text. Skill geladen: der Text des Skills.
- Werkzeug benutzt (MCP): Server, Angaben als Liste, Ergebnis als Tabelle oder Text. Gemerkt: Merksatz, Geltung, Ort.
- Verlauf zusammengefasst: Token vorher/nachher und was Forge sich gemerkt hat. Läuft im Hintergrund: Befehl, Stand, Weg dorthin.
- Läuft der Schritt noch: Live-Ausgabe, darunter die Knöpfe.

## Ergebniszahlen und Balken
Ergebniszahlen rollen ins Bild wie ein Zählwerk. Das sind: `+N`, `−N`, „N grün“, „N rot“, „N Tests grün“, „N Dateien geändert“ und „+N“ vor Bildern.
Nicht animiert: Zeiten, Zeilenzahl, Treffer, Auflösung, Tok/s, Cache, Kontext.
- Plus und Grün rollen nach oben, Minus und Rot nach unten. Jede Ziffer rastet einzeln ein, die letzte zuletzt (0,74 s, je Stelle +0,19 s,
  leichtes Überschwingen). Mehrere Zahlen starten nacheinander, 60 ms versetzt. Der Haken bei „Geprüft“ zeichnet sich danach.
- Während ein Schritt läuft, steht dort **kein** Ergebnis und das Verb in der Gegenwart („Ändert“). Erst fertig wird daraus „Geändert“ und die Zahl rollt hinein.
- Vorher steht dort **nichts**, auch das Wort dahinter nicht. Nie erst die fertige Zahl zeigen und danach animieren.
- Start erst, wenn die Zahl zu sehen ist (IntersectionObserver). Je Stelle wird der letzte Wert gemerkt: gleicher Wert steht still,
  neuer Wert rollt vom alten weiter (Kopf +39 → +55). Ein Chat, den man zum zweiten Mal öffnet, steht still.
- Nach dem Einrasten wieder normaler Text (kopierbar, keine Ebenen übrig). Nur `transform` und `opacity`.
- Balken wachsen von links (0,55 s), erst grün, dann rot, je Zeile 70 ms versetzt.
- `prefers-reduced-motion`: alles sofort fertig.

## Ordner (Dateibaum)
Ein Symbol und eine Bewegung für alle Stellen: Die Klappe des Ordners kippt auf, wenn er offen ist. Ein Baustein `Dateibaum`, mehrfach benutzt:
- **Seitenfenster, in jedem Reiter:** Knopf rechts oben, `Strg Umschalt E`. Der Baum fährt als Spalte (232 px) neben den Inhalt; ist es zu eng
  (Handy), legt er sich darüber. Suche oben, geänderte Dateien mit `+N −N`, geschlossene Ordner mit Änderungen haben einen grünen Punkt.
  Die Datei, die Forge gerade liest oder ändert, leuchtet in der Signalfarbe (bei geschlossenem Ordner der Ordner).
- **Kopf:** Der Projektname neben dem Titel ist derselbe Schalter. Unter 660 px nur das Symbol.
- **Klick auf eine Datei** zeigt sie im Seitenfenster, geänderte Zeilen grün markiert, Zahlen im Kopf führen zu „Änderungen“.
- **Nachricht:** `@` oder „+“ öffnet denselben Baum über dem Eingabefeld, Enter fügt ein. Ziehen aus dem Baum ins Eingabefeld geht auch.
- **Rechtsklick** auf eine Datei (Baum, Schritt-Zeile, Endzeile, Änderungen): Öffnen, Im Ordner zeigen, In die Nachricht einfügen, Pfad kopieren,
  Im Explorer zeigen, Im Editor öffnen.
- **Linke Leiste:** Projekte klappen mit demselben Symbol auf und zu, zugeklappt steht die Zahl der Chats da (und ein Punkt, wenn einer läuft).
- **Neuer Chat:** Die Projektleiste am Eingabefeld wählt den Ordner.
Nur lesen: Namen kommen aus dem Projektordner, ignorierte Ordner (`.git`, `node_modules`) bleiben weg, große Ordner laden erst beim Aufklappen.

## Projekt und Ordner wählen
Ein Projekt ist ein Name und **ein oder mehrere Ordner**. Der erste ist der Hauptordner: dort baut Forge, dort laufen Befehle. Jeder weitere hat ein
Recht: „Nur lesen“ (Standard) oder „Darf ändern“. Ein Chat ohne Projekt kann eigene Ordner haben.
- **Neuer Chat: Die Projektleiste klebt oben am Eingabefeld** (nicht in der Seite darüber). Etwas schmaler als das Feld, eine Stufe
  dunkler, das Feld liegt darüber. Darin: Projekt mit Auswahl (Projekte mit Pfad, „Ohne Projekt“, „Neues Projekt …“), weitere Ordner (Schloss = nur
  lesen, Klick ändert das Recht), „Ordner hinzufügen“, rechts der volle Pfad des Hauptordners. Menüs gehen nach oben auf. Wächst das Feld, fährt die
  Leiste mit. Darüber nur „Zuletzt“ mit den letzten Chats. Im laufenden Chat steht das Projekt im Kopf, die Leiste entfällt.
- **Neues Projekt** (auch unten in der linken Leiste): Name und Ordner. „Ordner hinzufügen“, „Neuen Ordner anlegen“ (Ort wählbar, Name folgt dem
  Projektnamen) oder aus dem Explorer hineinziehen. Je Ordner: Rolle ändern, entfernen. Anlegen geht erst mit Name und Ordner. Rechtsklick auf ein
  Projekt → „Ordner verwalten …“ öffnet dasselbe Fenster.
- **Ordner wählen** (ein Baustein, überall derselbe): zuletzt benutzte zum Anhaken, mehrere auf einmal, Pfad einfügen, „Durchsuchen …“ = Windows-Fenster
  (`dialog.showOpenDialog` mit `openDirectory` und `multiSelections`). Schon enthaltene sind ausgegraut.
- **„+“ am Eingabefeld:** Dateien oder Fotos (Strg U) · Ordner hinzufügen · Datei aus dem Ordner (@) · Befehle (/) · Im Hintergrund starten.
- **Dateibaum:** bei mehreren Ordnern je Ordner eine Wurzel, Schloss bei „Nur lesen“, Rechtsklick ändert das Recht oder nimmt ihn heraus (der Ordner
  selbst bleibt unberührt). Unten „Ordner hinzufügen“. Im Kopf steht „+1“ neben dem Projektnamen.
- **Statt „Pfad außerhalb des Projekts“** (`src/core/tools/paths.ts`) fragt Forge: „Darf Forge in den Ordner … schauen?“ → „Ja, nur lesen“, „Ja, und dort
  auch ändern“, „Nein“. Nach dem Ja läuft derselbe Schritt weiter, nichts muss neu gesagt werden. Im Hintergrund wartet die Frage sichtbar.
Technik:
- Jeder Pfad wird gegen **alle** Ordner des Projekts geprüft (nach `realpath`, Verknüpfungen zählen mit ihrem Ziel). Schreiben, Ändern, Löschen und
  Zurücksetzen nur im Hauptordner und in Ordnern mit „Darf ändern“. Das gilt für alle Werkzeuge, die Suche und die Sicherungen gleich.
- **Keine Token, kein Neu-Einlesen:** Das Modell bekommt nur Name, Pfad und Recht. Kommt ein Ordner in einem laufenden Chat dazu, steht das als Hinweis
  **am Ende** des Verlaufs. Der Anfang des Prompts bleibt unverändert, sonst müsste der ganze Chat neu gelesen werden. Inhalte liest Forge erst bei Bedarf.
- Ganze Laufwerke und Systemordner (`C:\`, `C:\Windows`, `%APPDATA%\Forge`) sind gesperrt, mit einem Satz warum.

## Gedächtnis (statt Galaxie)
Der 3D-Graph kommt nicht wieder, das Merken bleibt. Also: **Die Logik bleibt unverändert**
(automatisch lernen, passende Punkte je Auftrag, bekannte Lösungen, FORGE.md, Wissensquellen, Skills), **nur die Darstellung ist neu**. Der 3D-Graph samt
`three`/`@react-three/*`, Legende, Zeitachse und Nebel wird ersatzlos entfernt (PC und App). Kein Punkt geht verloren.
- **Eintrag „Gedächtnis“ unten links** über den Einstellungen, Seite in der Mitte (720 px) mit drei Reitern:
  - **Gemerkt:** Feld „Etwas merken …“, Suche, Filter (Alle, Regeln, Lösungen, Fakten, Nie benutzt). Liste nach Geltung: Überall, je Projekt, zuletzt
    „Aus Dateien gelernt“ mit **einer Zeile je Datei** (Name, Zahl der Einträge; es können viele hundert sein, darum nie einzeln in der Hauptliste). Zeile:
    Symbol der Art, Satz, „12 Mal“ (`uses`) bzw. „neu“/„nie“. Aufgeklappt: ganzer Text, Art, „Gilt für“ (umschaltbar), „Aus „Chat““ (springt hin), Bearbeiten,
    Vergessen mit „Rückgängig“. Rechtsklick wie überall. Tausende Einträge bleiben flüssig.
  - **Regeln:** die Regeltexte (überall und FORGE.md des Projekts), an Ort und Stelle bearbeitbar, sofort gespeichert.
  - **Quellen:** Ordner zum Nachschlagen (Stand, Größe, neu einlesen), „Ordner hinzufügen“ (gleicher Baustein), Skills mit Token-Zahl.
- **Im Chat** zwei normale Schritt-Zeilen mit dem Lesezeichen-Symbol, sonst nichts:
  - „Erinnert <Satz>“ am Anfang des Laufs, aufgeklappt alle benutzten Einträge (Klick öffnet sie im Gedächtnis) und die Token-Zahl.
  - „Gemerkt <Satz>“ dort, wo es passiert (auch nach dem Ende). Läuft: „Merkt sich“. Aufgeklappt sofort änderbar: Bearbeiten, Gilt für, Vergessen.
  Keine Karte, kein „NEU GEMERKT“ in Großbuchstaben, kein Stern, keine Farbe. „Bekannte Lösung“ und „Aus Datei gelernt“ sind ebenso normale Zeilen.
Angaben ehrlich: `uses` zählt, wie oft ein Eintrag mitgegeben wurde, also „benutzt“, nicht „geholfen“.

## Prüfen (verify) und Plaudern
Das Prüfen läuft im Stillen und meldet sich nicht bei jedem Satz.
- Geprüft wird weiter immer, bevor ein Auftrag mit Änderungen als fertig gilt. Zu sehen ist es nur als eine Schritt-Zeile („Geprüft npm test · 49 grün“) und in der
  Endzeile. Kein Hinweisfenster, keine Karte, das Wort „verify“ steht nirgends in der Oberfläche.
- Schnelle Zwischenprüfungen (Syntax, Typen) zeigen sich nur bei Fehlern.
- **Gruß, Frage, Plaudern:** nur die Antwort. Kein „Fertig“, kein Rahmen, keine Zeitangaben, kein „Unabhängig prüfen“ (Chat „Regex für ein Datum“ der Vorlage).
- „Unabhängig prüfen“, Kritiker, Prüfer: im „⋯“ der Endzeile bzw. über das Profil „Gründlich“, nie als Knopf unter jeder Antwort.
- Nachdenken heißt „Nachgedacht … 6 Sek.“, nicht „~17 Denk-Tokens“. Keine Doppelhaken unter Nachrichten; nur „Nicht zugestellt“ wird gemeldet.
- **Prüfbefehl findet Forge selbst, ohne zu fragen.** Welcher Befehl der richtige ist, muss niemand wissen, der Forge benutzt.
  Also: keine Karte, kein Knopf „Übernehmen“, nichts über dem Eingabefeld, nichts, was sich nach unten schiebt.
  - Reihenfolge: vom Benutzer eingetragen, dann im Projekt erkannt (Test-Script, Test-Ordner, Sprache), dann Vorschlag des Modells. Ein Vorschlag wird still übernommen, wenn noch keiner gilt und genau dieser Befehl
    in diesem Projekt schon einmal regulär gelaufen ist und durchlief. Sonst verfällt er ohne Meldung.
  - Zu sehen ist nur eine normale Schritt-Zeile an ihrer Stelle im Verlauf: „Gemerkt `npm test` prüft dieses Projekt“. Aufgeklappt: Ändern, Vergessen. Ebenso im Gedächtnis des Projekts und in den Einstellungen.
  - Keine zusätzlichen Rechte: ausgeführt wird er immer nach Berechtigung und Befehlsregeln wie jeder andere Befehl. In „Nur lesen“ und im Plan-Modus läuft nichts.
  - Bringt ein fremder Ordner selbst Befehle mit (forge.json, Hooks), bleibt die einmalige Vertrauensfrage bestehen. Das ist Sicherheit, kein Vorschlag. Sie steht ruhig über dem Eingabefeld und verschiebt den Text nicht.

## Chats ordnen und benennen (PC und Handy gleich)
Neue Chats stehen immer ganz oben; ein neuer Chat in einem vorhandenen Projekt bleibt in diesem Projekt. Titel entstehen klug und wenn nötig in mehreren Anläufen, der Wechsel
bekommt am PC und am Handy denselben GSAP-Effekt. Dieser Abschnitt gilt vor älteren Angaben zur Reihenfolge.
- **Eine Regel: das Neueste steht oben.** Neu = zuletzt angelegt oder zuletzt von MIR beschrieben (eigener Zeitstempel `lastUserAt`, für alte Chats aus der letzten eigenen Nachricht bzw. `createdAt`).
  Umbenennen, Öffnen, Lesebestätigungen, ein Lauf im Hintergrund oder ein neuer Titel verschieben nichts (heute tut das `updatedAt`).
- **PC-Leiste:** Blöcke = Projekte und „Ohne Projekt“, **alle nach ihrem neuesten Chat sortiert**, „Ohne Projekt“ steht nicht mehr fest unten. In jedem Block das Neueste oben. So steht ein neuer Chat
  immer ganz oben, in seinem Block. Angeheftete Chats bleiben oben in ihrem Block, angeheftete Projekte oben in der Leiste (in gezogener Reihenfolge; Ziehen eines Projekts heftet es an, „Lösen“ im Menü).
  Die alte feste Zieh-Reihenfolge (`ui.projectOrder`) hält nichts mehr unten fest: beim Update einmal verwerfen. Blöcke mit mehr als 8 Chats zeigen 8 und „Mehr (12)“.
- **Handy:** „Zuletzt“ (die 4 neuesten aus allen Ordnern), darunter die Ordner nach ihrem neuesten Chat; in jedem Ordner oben „Neuer Chat in <Ordner>“.
- **Anlegen:** „Neuer Chat“/Strg N = ohne Projekt (Projektleiste am Eingabefeld wechselt mit einem Klick). „+“ am Projekt (beim Überfahren, auch per Tastatur) = in diesem Projekt; er bleibt dort, der Block
  klappt auf und rutscht nach oben. Die Zeile steht sofort da, als „Neuer Chat“. Ein leerer neuer Chat je Ort genügt: noch einmal „Neuer Chat“ öffnet ihn, statt leere Zeilen zu sammeln.
- **Umordnen gleitet:** Zeilen fahren von ihrem alten an ihren neuen Platz (0,36 s), neue blenden ein. Vorlage: `gleiten` in `docs/design/quelle/titel-effekt.js`.
- **Titel in mehreren Anläufen** (Teil „titel“): sofort aus den eigenen Worten, aber nur wenn sicher; dann vom Modell in der ersten Antwort; fehlt er oder taugt er nichts, gleich nach dem Lauf eine kleine
  versteckte Nachfrage, die nur ANGEHÄNGT wird (nichts wird neu eingelesen); passt der Titel später klar nicht mehr, einmal schärfen. Höchstens drei Wechsel, nie nach eigenem Umbenennen. Ohne Thema
  bleibt „Neuer Chat“. Gut heißt: 2 bis 6 Wörter, Ding und Tätigkeit („Ausgaben-App bauen“), kein halber Satz, nichts Allgemeines. Rechtsklick: „Titel neu finden“.
- **Titel-Effekt „Glut“** (Vorlage: `titelWechsel` in `docs/design/quelle/titel-effekt.js`, Werte 1:1): alte Buchstaben sinken weg, neue steigen in der Signalfarbe auf und kühlen auf die Textfarbe ab, gut eine
  Sekunde, überall zugleich, wo der Titel gerade sichtbar ist (Leiste und Kopf, Liste und Chat-Kopf am Handy). Danach steht wieder normaler Text da. Mit GSAP auf beiden Seiten (am PC erst beim ersten
  Wechsel geladen, danach schläft es: 0 Bilder in Ruhe). Nur wenn Forge den Titel wechselt, nicht beim eigenen Umbenennen, nicht beim Öffnen alter Chats; „weniger Bewegung“ = ohne Effekt.

## Zitieren (PC und Handy)
Antworten lassen sich zitieren, am Handy schlicht, am PC mit einer kleinen Blase an der markierten Stelle: dort kann man Bilder anhängen und Dateien mit @ nennen. Das Zitat hängt danach
am Eingabefeld, man schreibt weiter und schickt alles zusammen ab.
Vorlage: beide Entwürfe (im Chat „Fehlende Stunde …“ Text markieren), Quelle `docs/design/quelle/zitat.js` und `zitat.css`, Maße und Wortlaut 1:1.
- **PC:** Text im Verlauf markieren (Antworten, eigene Nachrichten, Gedanken, geöffnete Schritte, Code, dazu Datei-Ansicht und Änderungen im Seitenfenster): an der Markierung erscheint eine kleine Leiste
  „Zitieren | Kopieren“. „Zitieren“ macht daraus **an derselben Stelle** die Blase (340 px): oben grau das Zitat (eine Zeile), Feld „Dazu schreiben, @ für Dateien“, Bilder (Knopf, Einfügen, Hineinziehen,
  mehrere), @ öffnet die vorhandene Dateisuche, „Anhängen“. Enter hängt an, auch ohne Notiz; Esc oder Klick daneben (wenn leer) schließt. Sie steht unter der Markierung, ohne Platz darüber, und läuft beim Scrollen mit.
- **Handy:** nur ein Knopf „Zitieren“. In der App als erster Eintrag in der Auswahl-Leiste von Android (neben Kopieren, Alles auswählen); klappt das auf einem Gerät nicht, der runde Knopf unter der
  Markierung wie im Entwurf. Kein Notizfeld, keine Blase: die Notiz ist der Text im Eingabefeld, Bilder kommen wie immer über „+“. Während Text markiert ist, wischt keine Seite.
- **Am Eingabefeld:** je Zitat eine Karte über dem Text (Zeichen, Zitat höchstens zwei Zeilen, darunter Notiz und kleine Bilder, ✕). Mehrere sind möglich, die Reihenfolge bleibt. Antippen springt zur Stelle, am PC
  öffnet es die Blase zum Ändern. Der Zeiger steht danach im Eingabefeld. Senden geht auch ohne eigenen Text. Zitate gehören zum Chat: Wechsel und Neustart verlieren sie nicht (wie der Entwurf im Eingabefeld).
- **Die Stelle bleibt markiert** (Signalfarbe, 26 %), bis gesendet oder entfernt ist. Mit CSS Custom Highlights, der Verlauf wird dafür nicht umgebaut.
- **In der Nachricht:** Zitat grau mit dünner Linie links (höchstens vier Zeilen, Klick zeigt alles und springt zur Quelle), darunter Notiz und Bilder, dann der eigene Text. Auch beim Einreihen, Ändern, Neu senden,
  Abzweigen, Export und in der Suche.
- **Ans Modell** geht es am Ende als Teil der eigenen Nachricht (Zitat als Markdown-Zitat mit Herkunft „aus deiner Antwort“ / Datei und Zeilen, dann Notiz, Bilder in dieser Reihenfolge, dann der Text). Vorher
  Gesendetes ändert sich nie, also wird nichts neu eingelesen. Lange Zitate werden für das Modell auf 2.000 Zeichen gekürzt (Anfang und Ende), weil der volle Text schon im Verlauf steht.
- Ersetzt die alte Auswahl-Leiste („Zitieren“/„Antworten“, `ChatView.tsx`) und das Einfügen von „> …“ in den Text; Rechtsklick „Zitieren“ nutzt denselben Weg.

## Handy-App
**Verbindliche Vorlage: `docs/design/entwurf-handy.html`** (bedienbar, bei 412 × 892 öffnen), lesbar in `docs/design/quelle/handy/aufbau.html` (Aufbau, Maße, Farben) und
`logik.js` (Abläufe). 1:1 übernehmen, mit echten Daten. **Dieser Abschnitt gilt vor jeder älteren Anweisung**, auch vor „Schritte als flache Zeilen“: das gilt nur am PC.
Aufbau nach dem Muster guter Chat-Apps fürs Handy: Zwischenschritte stehen zusammengefasst in einer Zeile, Fotos wählt man in einem eigenen Blatt. Farben, Schrift, Symbole und Namen sind die
von Forge; Logos, Namen, Zeichen, Bilder und Muster anderer Programme werden nicht übernommen.

- **Grundaufbau:** dunkler Boden (`--grund`), darauf die große Fläche (`--bg`) mit 30 px runden Ecken oben, die unter dem Kopf beginnt. Runde Knöpfe 50 px. Rechts im Kopf eine
  verbundene Gruppe: außen rund, innen 6 px, 2 px Fuge. Text im Chat 17,5 px. Neue Farbwerte (`--grund`, `--knopf`, `--card`, `--blass`) kommen in die Token-Datei der App.
- **Zwischenschritte: EINE ruhige Zeile je Block.** Alle Schritte zwischen zwei Antworttexten werden zu einer grauen Zeile: Symbol der wichtigsten Art, Satz („3 Dateien geändert,
  1 Befehl“, „6 Befehle ausgeführt (1 fehlgeschlagen)“), kleines Warndreieck, wenn etwas fehlschlug, Pfeil. Höchstens zwei Arten im Satz, Reihenfolge: geändert, Befehle, Prüfung,
  gelesen, gesucht. Was der Benutzer nicht erlaubt hat, zählt nicht mit, sondern steht dahinter („(1 nicht erlaubt)“); war es alles, steht dort „Nicht erlaubt: …“. Kein Rahmen, kein Aufklappen im Text. Auch „Erinnert“, „Gemerkt“ und Nachdenken stecken darin.
  - **Während es läuft** steht dort nur der aktuelle Schritt („Führt `npm test` aus ›“) mit drei kleinen Punkten in der Signalfarbe, rechts grau die Live-Tok/s. Die Zeile wechselt den
    Text, es kommen keine Zeilen dazu. Danach wird sie zum Satz.
  - **Antippen öffnet das Fenster von unten:** Titel ist der ganze Satz (mittig, zwei Zeilen erlaubt), darunter die Schritte: Symbol links, dünne senkrechte Linie zwischen den Symbolen,
    Satz in Schrift 500 (höchstens zwei Zeilen), darunter grau das Ergebnis, Pfeil rechts. „Fehlgeschlagen: …“ mit Warndreieck. Läuft der Block noch, wachsen die Schritte live, unten
    „In den Hintergrund“ und „Anhalten“.
  - **Schritt antippen** schiebt im selben Fenster den Inhalt herein (Zurück links): Datei-Ausschnitt mit Zeilennummern, Treffer, Unterschied, Befehl und Ausgabe, Bilder, Gedanken.
- **Screenshots** sind Ergebnis, kein Beiwerk: als wischbare Reihe (104 px hoch) direkt im Chat, Antippen zeigt sie groß, wischbar mit „2 von 5“.
- **Ende eines Laufs:** eine Zeile „✓ 49 Tests grün +39 −13 ›“ (ohne Tests: „3 Dateien geändert“), Zahlen rollen einmal ein. Antippen öffnet die Änderungen. Beim Plaudern gar nichts.
  Hat Forge zwischendurch eine Nachricht gelesen, läuft der Auftrag weiter: Die Zeile steht einmal, am echten Ende.
- **Kopf im Chat:** Zurück, Titel (gekürzt), Kontext-Ring mit Zahl (Signalfarbe nur, solange etwas läuft), Blatt-Knopf, „⋮“. **Unter dem Eingabefeld steht nichts:** Kontext, Cache,
  Tempo und Zeiten sind im Fenster „Nutzung“ hinter dem Ring.
- **Blatt-Knopf:** hohes Fenster mit Vorschau (echte Seite), Änderungen, Dateien. Die Seite ist **bedienbar**: tippen, wischen (folgt dem Finger sofort), schreiben (Zeile über der Tastatur), Auswahl und Datum
  mit den Mitteln des Handys, Fragen der Seite als ruhige Karte. Darunter schmal: Zurück, Adresse (Seitenwahl, ganze Seite als Bild, kopieren), neu laden.
- **Eingabefeld:** Karte (28 px Radius) über dem Text, der Text blendet darunter aus. Oben die angehängten Bilder 106 px mit 20 px Radius und weißem runden ✕, dann der Text, darunter
  „+“, die Modell-Pille (Name + Aufwand, wird gekürzt, überlappt nie) und rechts Senden bzw. Stopp (hell, rund). Wächst bis zu einem Drittel, ab vier Zeilen Pfeil zum Verkleinern.
  Kein eigener Mikrofon-Knopf: die Tastatur hat einen, und die Spracherkennung von Android ginge über eine Cloud.
  Leer steht darin „Auftrag oder Frage“, während Forge arbeitet „Hinweis an den laufenden Auftrag“ wie am PC. Passt das nicht in eine Zeile (schmales Handy, große Schrift): „Hinweis an den Auftrag“.
- **Nichts umbenennen (Welle 81, gilt auch am PC):** Werte aus Modell und Server stehen wörtlich da: Denkstufen wie `none`, `low`, `max`, Modellnamen wie vom Server. Keine
  Übersetzung, kein Kürzen im Text (zu lange Namen kürzt nur die Anzeige mit „…“). Eine kurze deutsche Erklärung darunter bzw. im Hinweis ist erlaubt.
- **Fotos:** „+“ → Fotos öffnet das Fenster direkt **unter** dem Eingabefeld (46 % Höhe, ohne Abdunkeln, das Feld rutscht nach oben und bleibt bedienbar): Griff, ✕ links, „Alle Fotos“ rechts,
  drei Spalten, 2 px Fuge, neueste zuerst. Dünner, ruhiger Rand: Bild 93 % groß, 15 px Radius, ringsum eine 1,5-px-Linie in der Signalfarbe mit hauchdünnem Abstand, unten rechts die Zahl (24 px, ploppt kurz auf); kein dunkler Rahmen. Rechts oben wird daraus der helle Knopf „2 Fotos hinzufügen“.
  Hochziehen macht es ganz groß, herunterziehen schließt.
  - Technik: eigenes kleines Capacitor-Plugin (`ForgeFotosPlugin.java`) mit MediaStore: Liste seitenweise, Vorschaubilder klein (rund 360 px, `loadThumbnail`), Original erst beim
    Hinzufügen (vorhandener Weg `image-upload.ts`). Rechte: `READ_MEDIA_IMAGES` und `READ_MEDIA_VISUAL_USER_SELECTED`, bis Android 12 `READ_EXTERNAL_STORAGE`. Gefragt wird erst beim ersten
    Öffnen; abgelehnt oder nur einzelne Bilder erlaubt: ruhiger Satz und „Alle Fotos“. „Alle Fotos“ öffnet die Fotoauswahl von Android (braucht kein Recht). Bilder verlassen das Handy
    nur zum eigenen PC und erst beim Senden.
- **„↓“** schwebt rund und mittig über dem Eingabefeld, sobald man mehr als 130 px über dem Ende ist. Sobald jemand hochwischt, läuft der Text nicht mehr mit; ganz unten wieder.
- **Eingereihte Nachricht:** schmale Karte über dem Feld mit „Jetzt“, Ändern, Zurückziehen.
- **Zwischendurch geschrieben:** wie am PC sofort eine normale Blase, darunter „Forge liest das gleich“; langer Druck: Kopieren, Jetzt senden, Ändern, Zurückziehen. Unter der Antwort
  dieselben ruhigen Wunsch-Zeilen (15 px, Symbol 18 px). Der Auftrag läuft weiter, seine Endzeile kommt erst am Ende.
- **„+“** öffnet ein kleines Fenster über dem Knopf: Kamera, Fotos, Dateien | Aus dem Projekt, Ordner hinzufügen | Berechtigung mit Wert. **„⋮“:** Einzelheiten, Hintergrund | Anheften,
  Umbenennen, Teilen | Archivieren, Löschen.
- **Fenster von unten:** 30 px runde Ecken, Griff, ✕ bzw. Zurück links, Titel mittig, Kartengruppen mit 2 px Fuge. Gewählt = Signalfarbe und Haken. Herunterwischen schließt. So für Modell →
  Aufwand, Berechtigung, Nutzung, PC, Einzelheiten.
- **Startseite:** Aufbau wie abgenommen: Knopf „PC“ links, Suche und „⋮“ rechts, groß „Chats“, darunter PC-Zeile, „Zuletzt“ (4), je Ordner eine Zeile mit Anzahl (zu, bis man sie öffnet; offen steht oben „Neuer Chat in <Ordner>“).
  Auch Ordner ohne Chats stehen da (Anzahl 0), wie in der Leiste am PC.
  Chatzeile: Titel, grau „Ordner · letzter Stand“, rechts Punkt (Signalfarbe = läuft oder wartet, voll = neu, Ring = ruhig). Unten schwebt „Neuer Chat“.
- **Verbindung (Punkt an der PC-Zeile): grün = verbunden, Signalfarbe = nicht.** Sucht: Punkt atmet, „Sucht im Heimnetz und über VPN“. Nicht da: „Nicht erreichbar, zuletzt heute, 14:02“. In
  beiden Fällen bleibt die Seite wie sie ist: Chatliste vom letzten Mal, eine Stufe leiser (Titel `--ink2`, zweite Zeile `--blass`, beides mindestens 4,5 zu 1; nur Punkte, Pfeile und Balken durchsichtig), ebenso „Hintergrund“; „Neuer Chat“ gesperrt mit „Sobald dein PC da ist“. Kein eigener Bildschirm, kein Zwang zum Scannen.
  Kommt der PC zurück, wird der Punkt mit einem kleinen Plopp grün. Antippen: Fenster mit Status, Heimnetz, VPN, „Jetzt suchen“, „Anderen PC verbinden“, „QR-Code scannen“.
  Wer gerade einen Chat liest, bleibt darin, wenn die Verbindung abreißt (Ring grau, Senden wartet). Nach drei Sekunden steht über dem Eingabefeld eine ruhige Zeile mit demselben Satz wie unter dem
  PC-Namen. „Anhalten“ sagt dann sofort „Keine Verbindung. Der Auftrag läuft am PC weiter.“ Zustände und Funktionen liefert das Teil „verbinden“ (`mobile/src/lib/verbinden.ts`, Store).
- **Erstes Mal („Verbinden“):** oben in jedem Zustand als eigener Absatz, was am PC zu tun ist („Zugriff vom Handy“ einschalten, beide einmal im selben WLAN), und nur dort; darunter gefundene PCs im Heimnetz, Antippen zeigt eine sechsstellige Zahl, dieselbe steht am PC neben „Erlauben“. Danach nie wieder nötig. QR-Code und Link sind der Ersatz.
- **App-Update** als Karte ganz oben auf der Startseite: „Update ist da · Build 72, 10 MB“ mit „Laden“, Balken, „Installieren“; Antippen des Textes zeigt die Neuigkeiten. **Geht in jedem Zustand,
  auch ohne PC und ohne Kopplung.** Weg, sobald nichts da ist.
- **Neuigkeiten** (Welle 78): Blatt von unten nach einem App-Update, einmal von selbst; danach „● Neuigkeiten“ als Pille neben „Chats“, bis es gelesen ist. Bei mehr als vier Punkten zuerst drei. Nachlesen in den Einstellungen.
- **Untere Leiste:** Chats, Hintergrund, Gedächtnis, Einstellungen. **Auch im offenen Chat sichtbar**, unter dem Eingabefeld. Ist die Tastatur offen, gleitet sie weg und das
  Feld sitzt direkt über der Tastatur; geht die Tastatur zu, kommt sie wieder.
  - **Kleiner Punkt in der Signalfarbe:** an „Chats“, solange dort ein Chat auf eine Antwort oder Erlaubnis wartet (nicht der, den man gerade offen hat); an „Hintergrund“, solange dort etwas läuft oder
    wartet. Ein Auftrag im Hintergrund zählt nur dort. Vorleser sagen dazu „dort wartet Forge auf dich“ bzw. „dort läuft etwas“.
  - **Pille:** das aktive Symbol liegt auf einer Pille (72 × 46). Antippen: sie federt hinüber. **Draufhalten (0,17 s) oder ziehen:** sie hebt ab (größer, heller, feiner Rand, kurzes Wabbeln, leichtes
    Vibrieren), folgt dem Finger, dehnt sich mit dem Tempo, darüber steht der Name; bei jedem Symbol ein kleines Ticken. Loslassen: sie rastet beim nächsten Symbol ein und wabbelt aus, die Seite
    wechselt. Drei Federn (Ort 300/28, Größe 340/13, Dehnung 260/11), Zahlen und Rechnung aus `logik.js` übernehmen. Nur `transform`; die Schleife schläft, sobald alles ruht.
- **Wischen wie in einer echten Android-App, alles folgt dem Finger 1:1** und rastet nach Weg oder Tempo ein (38 % oder 0,45 px/ms), sonst zurück:
  - Im Chat nach rechts: zurück zur Liste (die Liste liegt darunter, leicht versetzt und dunkler).
  - Zwischen den vier Seiten nach links/rechts, die Pille läuft mit.
  - Chatzeile nach rechts: kurz = anheften, weiter = archivieren (Fläche wird Signalfarbe, Ticken beim Wechsel, „Rückgängig“).
  - Fenster von unten: am Griff **und am Inhalt**, wenn er ganz oben steht. Fotofenster: hoch = groß.
  - Großes Bild: seitlich blättern, nach unten wegwischen. Eingabefeld nach unten: Tastatur zu.
  - Querlaufendes (Bilderreihe, Code) behält sein eigenes Wischen. Android-Zurück-Geste mit Vorschau (predictive back), wo Android sie anbietet.
  - Im Entwurf wird beim Wischen eine Kopie der Seite bewegt; in der App zwei echte Ebenen verwenden. Lange Chats dürfen dabei nicht neu aufgebaut werden, 60 Bilder je Sekunde auf einem Mittelklasse-Handy.
- **Einstellungen** mit denselben Namen und Werten wie am PC (Aussehen mit **Farbe: Glut (Standard), Patina, Stahl**, Modell, Verhalten), dazu Mitteilungen, Verbindung und Updates. Was der PC speichert,
  gilt auf beiden; Aussehen und Farbe gelten je Gerät. „Neue Chats starten in“ ist die Einstellung des PCs und gilt für jeden neuen Chat vom Handy, nicht die Berechtigung des letzten Chats.
- **Forge wartet auf dich**, aber Vorschau, Schritte oder ein Bild liegen über dem Chat: Meldung oben mit „Öffnen“, der Tipp räumt alles weg und zeigt die Karte. Sie bleibt stehen, bis der Chat wieder frei liegt oder nichts mehr wartet.
- **„Für diesen Auftrag“ erlauben** gilt für dieselbe Art: Dateiänderungen oder Befehle, nie beides (`src/core/freigabe-art.ts`, PC und Handy). Der Satz daneben sagt, was gilt.
- **Titel:** neuer Chat heißt „Neuer Chat“, bis es ein Thema gibt; dann wechselt er mit dem Glut-Effekt (siehe „Chats ordnen und benennen“).
- Zurück-Geste (schließt erst Fenster, dann Chat), Tastatur, sichere Ränder, große Schrift, 44 px Ziele, hell und dunkel, 360 px Breite. Bewegungen höchstens 0,3 s, nur `transform`/`opacity`.

## Größen ziehen
Ein Baustein `Griff` für linke Leiste, Seitenfenster und Eingabefeld: Linie beim Darüberfahren, Signalfarbe beim Ziehen, Doppelklick setzt zurück,
Pfeiltasten gehen auch. Leisten ganz an den Rand ziehen klappt sie ein (sie werden vorher blass). Breiten werden gemerkt.
- Linke Leiste 200–460 px (Standard 252), Chat bleibt immer mindestens 340 px breit.
- **Eingabefeld:** eine Zeile, wächst sanft mit dem Text (0,12 s) bis zu einem Drittel der Fensterhöhe, dann scrollt es innen. Am Griff oben
  ziehen: bis 70 %; der Griff ist zu sehen, sobald die Maus über dem Feld ist oder man schreibt. Ab vier Zeilen erscheint oben rechts ein Pfeil zum
  Verkleinern: Dann steht die erste Zeile in voller Höhe da, rechts weich ausgeblendet, daneben „40 Zeilen“. **Nie gequetscht, nie eine
  Scrollleiste.** Hineinklicken holt den Text zurück. Nach dem Senden wieder eine Zeile.
- **Der Verlauf hängt unten am Eingabefeld:** Wächst das Feld, rückt der Verlauf um genau so viel nach oben, schrumpft es, kommt er zurück. Was direkt
  über dem Feld stand, bleibt sichtbar, auch wenn man hochgescrollt hat. Beim Messen der Textfeldhöhe darf der Verlauf nicht springen.

## Zeigen und ändern (Notizen auf der Webseite)
Das wird oft benutzt und muss so leicht gehen wie Kommentare in guten Werkzeugen. Vorlage: Vorschau → Pfeil.
1. **Wählen:** Maus über ein Element → Rahmen in Signalfarbe mit verständlichem Namen („Überschrift“, nicht `h2.title`). Klick nimmt das
   Element, Ziehen nimmt einen Bereich, markierter Text nimmt den Text.
2. **Schreiben:** Das Notizfeld erscheint direkt neben der Stelle: Name, „Was soll sich hier ändern?“, „+“ (Bild; Einfügen aus der Zwischenablage
   geht auch), Haken „Gleich an Forge“, Senden. Enter sendet, Umschalt Enter neue Zeile, Esc bricht ab. Haken aus = nur merken, um
   mehrere Notizen zu sammeln und mit „Alle 3 an Forge senden“ zusammen abzuschicken.
3. **Marke:** An der Stelle bleibt eine nummerierte Marke. Signalfarbe = kommt dran / Forge arbeitet daran, Haken = geändert. Sie wandert mit dem
   Element, wenn die Seite sich ändert.
4. **Im Chat** steht die Notiz als Nachricht mit dem Namen der Stelle (Klick springt zur Marke), danach die normalen Schritt-Zeilen. Die Vorschau
   lädt neu, die Zeitleiste bekommt einen Punkt.
5. **Faden:** Klick auf die Marke zeigt Notiz, Antwort und ein Feld „Noch nicht ganz? Schreib, was fehlt“, dazu „Erledigt“ und „Löschen“
   (beides mit „Rückgängig“).
6. **Liste:** Sprechblase mit Zahl neben dem Pfeil (nur wenn es Notizen gibt): alle Notizen, Klick springt hin, „Alle an Forge senden“, „Alle
   erledigt“ mit „Rückgängig“, erledigte wieder einblenden.
Läuft gerade ein Auftrag, reiht sich die Notiz ein (wie eine eingespeiste Nachricht). Das Modell bekommt: Notiz, Name, Selektor, sichtbaren Text,
gekürztes HTML, wichtige berechnete Stile, Quelldatei und Zeile, wenn der Entwicklungsserver sie verrät (React/Vue/Svelte-Quellangabe,
sonst Suche nach Text und Klasse), Ausschnitt als Bild, wenn das Modell Bilder versteht. Notizen gehören zum Chat und überleben den Neustart.
- **Offene Notiz** (Klick auf die Marke): Die Stelle ist markiert und direkt an den Ecken ziehbar. Oben Haken (erledigt), „…“ und X. Unter „…“: Bearbeiten,
  Markierung verschieben, Löschen. Bearbeiten ändert den Text an Ort und Stelle; war die Notiz schon gesendet, heißt der Knopf „Speichern und neu senden“.
  Nach dem Verschieben fragt dasselbe Feld „Was stimmt hier noch nicht?“, es darf leer bleiben (dann wird nur die Stelle gemerkt). Alles bleibt eine Notiz mit
  Verlauf. Während Forge daran arbeitet, ist sie gesperrt.
- **Markierung nachbessern:** Solange die Notiz offen ist, hat die Markierung acht Griffe (vier Ecken sichtbar) und lässt sich in der Mitte verschieben.
  Name und Ziel der Notiz passen sich an („Bereich um Stundenverlauf“), das Notizfeld rückt nach.
