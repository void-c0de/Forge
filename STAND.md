# STAND – Forge (zuletzt 2027-01-01, Welle 96 Sprechen statt tippen; Welle 95 Gruß ist kein Auftrag, gleicher Anfang für alle neuen Chats; Welle 94 „high“ denkt gründlicher; Welle 93 „low“ denkt kürzer; Welle 91 Etappen-Karte, PC-Mitteilungen, Rückweg ohne git, Fahrplan Teil 3; Welle 89 Arbeitskopien, Skills und MCP; Welle 88 Weniger Fragen, mehr Schutz; Welle 87 Weniger Warten; Welle 86 Dateien und Abstürze sicherer; Welle 85 Das Modell versteht, Forge baut; Welle 84 Forge antwortet zwischendurch; Welle 83 Zwölf kleine Verbesserungen (erster Hotfix); Welle 82 Erster Stand dieses Repositorys; Welle 81 Stufen wie vom Modell, Hotfix-Patches; Welle 80 /update vom Handy; Welle 79 Denkstufen sofort; Welle 78 Jedes Modell, Neuigkeiten-Fenster; Welle 77 Gegenprobe und Alltagsfehler; Welle 76 Neues Logo und Korrekturen; Welle 75 Schnelle Korrekturen; Welle 74 Das neue Forge; Welle 73 Kein ständiges Neu-Einlesen; Welle 72 Builds repariert und leichter; Welle 71 Leichtgewicht: 60 fps, Ruhe, Engine-Vorrang; Welle 70 Strata-Engine; Welle 69 Zusammenfassung ohne Verlust, Denk-Budget; Welle 66 Erweiterte LSP-Sprachserver (Rust, Go, C#, Luau/Lua, GLSL-Shader, CSS, HTML, JSON, Bash); Welle 65 Push-Benachrichtigungen auf Android: Foreground-Service, Chat-Nachrichten- & Prüfer-Push, Tap-to-Open-Chat; Welle 64 Einmaliger Feststeck-Web-Stupser mitten im Lauf auch ohne verify; Welle 63 Zwischenfragen im Lauf beantworten ohne Flow zu unterbrechen; Welle 62 Proaktive Recherche- & Plan-Disziplin vor dem Bauen; Welle 61 Qwen-4-35B-A3B-Turbo: Adaptive Thinking-Bremse, Hybrid-Append-Only-Schutz, Anti-Rausch-Filter, edit_file symbol & Frischer-Ansatz-Pivot; Welle 60 Speed-Paket: clevere Tool-Diät, Batch-read_file + parallele Read-Tools, deterministischer Scout & Lauf-Röntgen; Welle 59 skalierbare Seitenleisten, Panels & Eingabefeld + Harness-Code-Doku; Welle 58 leerer Chat-Titel auf dem PC fixed; Welle 57 verify gegen Ausgangsstand (Baseline) + Lernqualitaet; Welle 56 Chat-Titel-Nachschlag; …

## Welle 96 – Sprechen statt tippen (01.01.2027)
- **Mikro-Knopf** am Eingabefeld (`src/renderer/src/components/eingabe/`, `src/main/sprache*`): Aufnahme mit Pegel und Zeit, Text abschnittsweise, am Ende an der Schreibmarke, nie von selbst abgeschickt. Kürzel Strg Umschalt Leertaste.
- **Modell:** Parakeet TDT 0.6b v3 int8 (CC-BY-4.0, NVIDIA) über sherpa-onnx 2.0.4, Sprechpausen mit Silero VAD. Im Vergleich mit Whisper und Qwen3-ASR rund fünfmal schneller (kurzer Satz rund 0,25 s), 3,9 % Wortfehler bei echten deutschen Aufnahmen, kein erfundener Text bei Stille.
- **Eigener Prozess** auf dem Prozessor mit höchstens 2 Fäden, startet beim ersten Sprechen, endet nach 5 Minuten Ruhe. Belegt unter 1 GB.
- **Download** einmalig rund 683 MB, nur nach Klick, feste Fassungen mit Prüfsumme (Ausnahme c in CLAUDE.md, Regel 5). Ton wird nie gespeichert. Nur das Forge-Fenster darf ans Mikrofon.
- **Geprüft:** Gegenprobe (fünf Mängel behoben), ganze Reihe auf GitHub 4.998 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Handy 453 grün. Unter echtem Windows laden Bibliothek und Modell, und ein Testsatz wird fehlerfrei erkannt.
  Die Windows-Reihe hatte 734 grün und einen roten Test (Schrägstriche in der Erwartung), der danach angepasst wurde. Hülle unverändert, kleiner Hotfix nur für den PC.
- **Offen:** echtes Mikrofon und echte Stimme am PC des Benutzers, Virenscanner. Sehr leise Sprache kann am Satzanfang fehlen. Fachwörter trifft es zu rund 70 %, eine eigene Wortliste ist möglich. Als Nächstes: Gesprächsmodus mit Hörproben.

## Welle 95 – Ein Gruß ist kein Auftrag, neue Chats starten schneller (01.01.2027)
- **Anlass:** Auf „hi“ nahm das Modell einen abgebrochenen Arbeitsstand aus dem Gedächtnis auf und baute los. Das erste Wort kam nach 66 Sekunden.
- **Text:** Der Systemprompt sagt „Bittet er in diesem Chat um etwas …“ und „Gibt seine Nachricht keine Arbeit vor, antworte kurz und ohne Werkzeug“. Der Überblick heißt „Früheres zum Nachschlagen, kein Auftrag“, Einträge schreiben „Damals offen“. Forge selbst deutet weiter kein Wort.
- **Anfang:** Systemprompt und Werkzeugliste sind für alle neuen Chats gleich. Ordner, Prüfbefehl und Projektregeln stehen in „[Harness] Projekt …“ direkt vor der ersten Nachricht (`ChatMessage.vorab`, `buildProjektBlock`), auch nach dem Zusammenfassen und bei Ordnerwechsel.
  In der Nachstellung liest ein zweiter neuer Chat in einem anderen Ordner bei Strata 17 statt 5.245 Token neu, bei Qwen 29 statt 687.
- **Alte Chats** behalten ihren Anfang und lesen nichts neu ein.
- **Geprüft:** Gegenprobe ohne Fund im Code, ganze Reihe am PC 4.937 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, sechs Fenster-Tests unter xvfb grün, Handy 453 grün, Windows auf GitHub grün, Typecheck und Build. Hülle unverändert, kleiner Hotfix nur für den PC.
- **Offen:** Verhalten am echten Modell (`npm run smoke`, „hi“, „mach weiter“). Projekte mit eigenen Skills haben weiter einen eigenen Anfang. „Harness-Hinweise anzeigen“ zeigt den Teil „Projekt“ nicht.

## Welle 94 – „high“ darf gründlicher denken (01.01.2027)
- **Messung** mit NemoChonk-95B über Strata (Modell-Chat des Benutzers): Die Stufen wirken, Strata hält `reasoning_budget_tokens` ein und nimmt einen eigenen Schlusssatz. Denk-Token bei einer Rechenaufgabe: low 276, high 7.504. Abgeschnittene Antworten waren falsch.
- **Folge:** „high“ bekommt je Schritt 8.192 und beim Ändern 16.384 Token statt 4.096 und 8.192. low und medium bleiben, xhigh und max haben weiter keine Grenze von Forge.
- **Geprüft:** ganze Reihe am PC 4.912 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, drei Fenster-Tests unter xvfb grün, Handy 453 grün, Typecheck und Build. Ein Windows-Lauf war für diese Zahlen nicht nötig.
- **Offen:** Es war eine Aufgabe und je Stufe ein Lauf, die Messreihe (Schritt 21) steht aus. NemoChonk liest unter rund 1.024 neuen Token auf einem langsamen Weg der Engine (34 Token rund 2 s, 388 in 7,4 s, 3.100 in rund 12 s; Angaben des Modell-Chats, keine saubere Reihe).
  Jede zusätzliche Anfrage kostet dort also mindestens rund 2 s; gebündelte Werkzeug-Aufrufe lohnen sich. Die Schwelle liegt am Server, nicht in Forge.

## Welle 93 – „low“ denkt wirklich kürzer (31.12.2026)
- **Anlass:** Mit „low“ grübelte das Modell lange über ein „okay cool“. Die Grenze je Schritt (4.096, beim Ändern 8.192 Token) war für low, medium und high gleich, nur das Wort ging ans Modell.
- **Jetzt** gelten bei „low“ und „minimal“ 1.024 und beim Ändern 2.048 Token (`src/core/llm/thinking-budget.ts`). Nach rotem Prüflauf und bei eigener Vorgabe setzt Forge weiter keine Grenze. Nur ein Feld der Anfrage, nichts wird neu eingelesen.
- **Nummer:** 92 ist ausgelassen (Tests `w92-*` gehören zu Welle 91).
- **Geprüft:** ganze Reihe am PC 4.912 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, drei Fenster-Tests unter xvfb grün, Handy 453 grün, Typecheck und Build. Windows lief für diese eine Zahl nicht vorab, nur für Welle 91.
- **Offen:** Wirkung am echten Modell. Ein Server, der `reasoning_budget_tokens` nicht kennt, beachtet die Grenze nicht. Schritt 22 (Werte für medium und high) wartet auf die Messreihe.

## Welle 91 – Etappen-Karte, PC-Mitteilungen, Rückweg ohne git, Fahrplan Teil 3 (31.12.2026)
- **Nummer:** 90 ist ausgelassen (die Tests `w90-*` gehören zu Welle 89). Tests und SPEC-Stellen mit 92 gehören hierher.
- **Etappen-Karte** nach Entwurf „Am Eingabefeld“, PC und App (`eingabe/Etappen.tsx`, `lib/etappen.ts`). Meldet das Modell keine laufende Etappe, zeigt die Anzeige die erste offene als laufend. Der Ring dreht in Vierteln, Dauer-Animationen bleiben verboten.
- **Mitteilungen am PC:** Zwischensätze des Modells, wenn kein Forge-Fenster vorn ist, je Chat ersetzt die neue die alte, höchstens eine in 20 Sekunden, Schalter `ui.notifyProgress` (`src/core/mitteilung.ts`). „Fertig“ nennt Chat und ersten Satz. Das installierte Forge setzt jetzt seine Windows-Kennung.
- **Nachricht im Lauf** unterbricht Nachdenken und Zwischentext nicht mehr, sie kommt nach dem laufenden Schritt dran. **`/komprimieren`** zeigt Beginn, Zeit und Ergebnis im Chat, die Zeile geht nie ans Modell.
- **Gedächtnis-Suche:** Fehlen einzelne Suchwörter, kommt der am besten passende Eintrag statt eines Fehlers.
- **Umlaute unter Windows:** Ausgaben werden je Zeile als UTF-8, OEM oder Windows-1252 gelesen (`ausgabe-kodierung.ts`), ohne `chcp`. **Rückweg ohne git:** getrennter Speicher im Datenordner (`git/ablage.ts`), Grenzen 20.000 Dateien, 200 MB, 8 s.
- **Start:** Der Stand vor dem Auftrag entsteht neben der Modellanfrage, erst der erste ändernde Schritt wartet darauf (15.000 Dateien: 2,3–2,6 s vorher, rund 0,1 s jetzt bis zur Anfrage).
- **Doktor:** eingebaute Beschleunigung (MTP), Genauigkeit des Server-Zwischenspeichers, wahrscheinlicher Cache-Fehler des Servers. Nur Anzeige, Forge ändert nichts am Server.
- **Fahrplan:** 16b Bündel-Satz fest im Systemprompt, 21 Messreihe (`npm run messen`, `docs/messreihe.md`, 16 Aufgaben), 23/24 Kürzen ohne Modell und Zusammenfassung mit Tatsachen von Forge, 25 schon vorher rote Tests (`verify/vorher-rot.ts`), 26 Skills mit Fassungen und Zahlen (`skills/lernen.ts`).
- **Geprüft:** jeder Teil mit unabhängiger Gegenprobe, ganze Reihe am PC 4.910 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Windows auf GitHub 646 grün,
  Handy 453 grün, Typecheck und Build. Hülle unverändert, deshalb kleiner Hotfix für PC und App.
- **Offen:** `npm run smoke`, die Messreihe mit dem Modell des Benutzers, danach Schritt 22 (Denk-Budget) und die Entscheidung, ob das Falten aus Schritt 23 so bleibt. Paketnamen prüfen vor dem Installieren ist nicht gebaut: Es bräuchte eine Netzabfrage, die Regel 5 verbietet.
  Die App stapelt ihre Zwischenstände noch. Ein Test, den ein abgebrochener Auftrag selbst gebrochen hat, gilt nach einem Neustart von Forge als „schon vorher rot“ (er wird beim Namen genannt). In git-Projekten stellt git beim Zurücksetzen Zeilenenden nach der Einstellung `autocrlf` des Benutzers her.

## Welle 89 – Arbeitskopien, Skills und MCP, Fahrplan Schritte 14 bis 20 (31.12.2026)
- **Schritt 14, verschobene Zeilen:** Zeigen alte Zeilennummern auf zwei mögliche Stellen, entscheidet Forge nach dem Inhalt (`src/core/tools/zwei-stellen.ts`), sonst fragt es das Modell einmal nach. Eine Änderung, die Zeilen verschiebt, nennt dem Modell eine frische
  Prüfsumme. Derselbe Aufruf noch einmal ändert die angekündigte Stelle, also keine Schleife. In der Messreihe an erfundenem Quelltext: vorher bis zu 878 von 887 verschobenen Aufrufen falsch, jetzt 0; dafür rund 69 von 100 mit einer Nachfrage, mit der frischen Prüfsumme 4 von 887.
- **Schritt 15, Fehler:** Nach einer Änderung stehen die neuen Fehler zuerst, ältere werden gezählt. **Schritt 16:** Nach dem Umbenennen laufen die Prüfungen für alle betroffenen Dateien (Teil b, ein Satz im Systemprompt, ist nicht gebaut).
- **Schritt 17, Umriss:** Java, C#, Kotlin sowie `memo`/`forwardRef`.
- **Schritt 18, Skills:** Mehrzeilige Beschreibungen, Beilagen über `use_skill` mit `name="<skill>/<Pfad>"`, geladene Anleitungen kommen nach dem Kürzen einmal wieder (`src/core/skills/wieder.ts`).
- **Schritt 19, MCP:** Kurze Liste, ganzes Schema auf Abruf, Server gleichzeitig und zusammen höchstens 3 s, Fehlschlag 5 Minuten gemerkt. Fund aus dem Windows-Lauf: Beenden während eines hängenden Starts ließ einen zweiten Prozess zurück, behoben.
- **Schritt 20, Arbeitskopien:** Folgeaufträge bleiben in der offenen Kopie. Dabei gefunden und behoben: Datei-Werkzeuge waren in der Kopie ganz gesperrt, gleich lange Änderungen in derselben Sekunde fehlten, Übernehmen nahm einen alten Stand.
- **Damit ist Teil 2 des Fahrplans fertig** (Schritte 14 bis 20, ohne 16b). Die Tests der Schritte 18 und 19 heißen `w90-*`, eine Welle 90 gibt es dazu nicht.
- **Geprüft:** jeder Teil mit unabhängiger Gegenprobe, ganze Reihe am PC 4.592 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Windows auf GitHub 311 grün,
  Handy 433 grün, Typecheck und Build. Hülle unverändert, deshalb kleiner Hotfix, nur für den PC.
- **Offen:** `npm run smoke`, `node scripts/einlese-tempo.mjs`. Ob echte Modelle die frische Prüfsumme nutzen, ist nicht gemessen; tun sie es nicht, kostet Schritt 14 öfter eine Runde. Übergeht ein Modell die Nachfrage, kann die angekündigte Stelle die falsche sein.
  Als Nächstes: Messung mit dem Modell des Benutzers (Schritt 21), danach Teil 3.

## Welle 88 – Weniger Fragen, mehr Schutz, Fahrplan Schritte 1, 11 und 12 (31.12.2026)
- **Schritt 11:** Reine Anzeige-Befehle im Projekt fragen nicht mehr und laufen im Plan-Modus. „In diesem Auftrag immer“ gilt bei MCP je Werkzeug.
- **Schritt 12:** Löschen, Verschieben oder Überschreiben außerhalb des Projekts fragt in jedem Modus (`src/core/tools/befehl-aussen.ts`). Eine Frage je Befehl, sie zeigt Befehl und Ziel. Temp-Ordner und Forges Bereich bleiben frei. Skripte und Programme
  sind von außen nicht zu sehen. Gegenprobe mit über 700 üblichen Befehlen: keine Frage.
- **Schritt 1, Messlatte:** Prompt-Anfang als Datei im Test, Zähler je Werkzeug in `werkzeug-zahlen.json` (nur Zahlen, einmal je Laufende), mehr Felder in der Ergebniszeile von `bench-forge`, neues `scripts/einlese-tempo.mjs`.
- **Unter echtem Windows geprüft** (GitHub, `rd /s /q`, `del`, Junction): fragt, und ohne Ja bleibt alles stehen. Kurznamen (`RUNNER~1`) löst Forge richtig auf.
- **Damit ist Teil 1 des Fahrplans fertig** (Schritte 1 bis 13).
- **Geprüft:** jeder Teil mit unabhängiger Gegenprobe, ganze Reihe am PC 4.494 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Windows auf GitHub 213 von 213,
  Handy 433 grün, Typecheck und Build. Hülle unverändert, deshalb kleiner Hotfix.
- **Offen:** `npm run smoke` und `node scripts/einlese-tempo.mjs` am PC des Benutzers. Pfade mit anderen Variablen (`%APPDATA%`) und einige seltene Schreibweisen erkennt die Prüfung nicht (Liste in SPEC.md). Als Nächstes: Teil 2 (Schritte 14 bis 20).

## Welle 87 – Weniger Warten, Fahrplan Schritte 6 bis 10 und 13 (31.12.2026)
- **Schritt 6:** „Verlauf zusammenfassen“ und „Alte Ausgaben entfernen“ setzen nur den Stand fürs Modell (`src/main/kompression.ts`), der sichtbare Chat bleibt. `/komprimieren <Text>` gibt einen Schwerpunkt mit.
- **Schritt 7:** Ein Abzweig übernimmt den zusammengefassten Stand, auch wenn nur das wörtlich behaltene Ende wegfällt (`viewFor`). In der Nachstellung statt rund 44.900 unter 1.024 Token neu.
- **Schritt 8:** `use_skill` und `mcp` ohne Zeilenkappung, einzeiliges JSON nur umbrochen, ab 12.000 Zeichen mit Datei.
- **Schritt 9:** Wach, solange ein Auftrag rechnet (`src/main/wach.ts`, Schalter unter Verhalten, an). Entwicklungsserver und verschobene Befehle zählen nicht.
- **Schritt 10:** Am Zeitlimit zieht `run_command` in den Hintergrund um (höchstens 4 Prozesse, 30 Minuten), Stopp beendet ihn. Von sehr langer Ausgabe bleiben Anfang und Ende. Wartet eine Nachricht, kehrt `read_output` sofort zurück.
- **Schritt 13:** Ablehnungen zeigen die passendste Stelle, alle Fehler auf einmal und die erlaubten Werkzeugnamen.
- **Arbeitskopien, Fund aus dem Windows-Lauf:** Lag der Projektordner hinter einer Verknüpfung oder einem Windows-Kurznamen (`RUNNER~1`), arbeitete der Lauf außerhalb der Kopie. Den Unterordner nennt jetzt git selbst (`src/core/git/sandbox.ts`).
- **Prüfung:** neuer Job `windows` in `pruefung.yml` (Befehle, Prozesse, Dateien echt unter Windows), vor dem Herausgeben auf dem Arbeitszweig gestartet.
- **Geprüft:** jeder Teil mit unabhängiger Gegenprobe, ganze Reihe am PC 4.410 grün, rot nur bench-forge und thinking-notes aus `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Windows auf GitHub 129 von 129,
  Handy 433 grün, Typecheck und Build. Hülle unverändert, deshalb kleiner Hotfix.
- **Offen:** `npm run smoke`. Ein losgelöster Rest-Prozess (`start /b`) lässt sich unter Windows nicht immer beenden. Nach einem Abzweig zeigt die Kontext-Anzeige bis zum nächsten Auftrag zu viel. Als Nächstes: Schritte 11 und 12.

## Welle 86 – Dateien und Abstürze sicherer, Fahrplan Schritte 2 bis 5 (31.12.2026)
- **Schritt 4, Dateien:** Ändern behält Kodierung (UTF-8, BOM, UTF-16, Windows-1252) und Zeilenende je Zeile (`src/core/tools/datei-text.ts`, `src/core/zeilenenden.ts`). Was nicht verlustfrei geht, wird nicht geschrieben.
- **Schritt 5, nichts verschwindet:** Arbeitskopien mit Änderungen bleiben in jedem Alter. Ein Checkpoint ohne Stand danach wird beim Start abgeschlossen, aber nur, wenn seitdem kein Auftrag, kein Commit und kein Zweigwechsel im Ordner war.
- **Schritt 2, Schleifen-Bremse:** Gezählt werden Runden statt Aufrufe, auch im Fenster. Mehrere gleiche Fehlschläge in einer Antwort zählen einmal; scheitert dasselbe in sechs Runden, hält sie wie bisher an.
- **Schritt 3, Abbruch:** Jeder Aufruf ohne Ergebnis bekommt am Ende des Verlaufs eines (`src/core/offene-aufrufe.ts`), Früheres bleibt unverändert.
- **Geprüft:** jeder Teil mit unabhängiger Gegenprobe (sie fand unter anderem, dass der Rückweg spätere Arbeit mitgenommen hätte; behoben), ganze Reihe am PC 4.348 grün, rot nur bench-forge und thinking-notes aus
  `bekannt-rot-linux.json`, neun Fenster-Tests unter xvfb grün, Handy 433 grün, Typecheck und Build. Hülle unverändert, deshalb kleiner Hotfix.
- **Offen:** `npm run smoke`. Die Suche (grep, outline) zeigt bei Windows-1252 weiter Ersatzzeichen. Nach einem Absturz sieht das Fenster die nachgetragenen Ergebnisse erst nach dem Neuladen des Chats. Als Nächstes: Fahrplan Schritte 6 bis 13.

## Welle 85 – Das Modell versteht, Forge baut nur (31.12.2026)
- **Anlass:** Forge suchte nach Wörtern („Fahrrad“, „safe“) und legte dem Modell Unpassendes bei. Grundsatz des Benutzers: Forge ist die Anzeige, das Modell der Motor. Forge reagiert nur auf Befehle, Knöpfe, @datei, #Quelle, „Prüfbefehl: …“ und eigene Stichwörter.
- **Gedächtnis:** Arbeitsstand nach jedem Auftrag mit Änderungen (ohne Modellaufruf, `agent.arbeitsstand`, Schalter „Festhalten, was gebaut wurde“, neu und an), ein Überblick je Chat, voller Text über `search_docs`. Seite mit Filter „Gebaut“, Knopf „Weiterbauen“, Schalter „In jedem Chat zeigen“.
- **Kern:** Wortregeln weg, neuer Systemprompt (höchstens 800 Token), Auftrag endet ohne Pflicht-Überschrift, „Weitermachen“ und „Anders versuchen“ als echter Befehl. Titel-Dateien unverändert, dazu einmal je Chat der Hinweis, dass der Titel nur ein Schild ist. Vertrag: SPEC.md „Welle 85“.
- **Entfallen, mit dem Ja des Benutzers (Ersatz):** „nur lesen“/„ohne Prüfung“ im Satz (/plan, Schalter), „Update bitte Forge“ als Satz (/update, Knopf), Dateinamen ohne @ (@datei), Lernen aus Fehlern (Arbeitsstand, `remember`), Vorabsuche in Wissensquellen
  (`search_docs`, #Quelle), „Erst reproduzieren“, Kurzdenken bei kurzen Nachrichten (Aufwand-Menü), Plauder-Sperre, getipptes „weiter“ als Knopf-Ersatz. Sechs Schalter ohne Wirkung sind aus der Oberfläche entfernt.
- **Entfernte Tests** (Gegenstand entfallen): knowledge-relevanz, autolearn, reflection-learn, w57-lernqualitaet, w63-steer-questions, w64-stuck-web-nudge, w11-ui.
- **Geprüft:** unabhängige Gegenprobe (22 Sätze getauscht: die Anfrage bleibt sonst Zeichen für Zeichen gleich; ein echter alter Chat geht ohne Neu-Einlesen weiter), ganze Reihe am PC 4.281 grün, rot nur bench-forge und thinking-notes aus
  `bekannt-rot-linux.json`. Drei Prüfungen der Neuigkeiten waren rot, weil die Datei im Lauf geändert wurde, danach grün. Alle neun Fenster-Tests unter xvfb grün, darunter neu der ganze Weg „bauen, festhalten, Überblick, Weiterbauen“ (`test/w85-gedaechtnis-weg-e2e.test.ts`). Handy 433 grün, Typecheck und Build.
- **Offen:** Probe mit echtem Modell (`npm run smoke`, Plan Schritt 8). Bis dahin bleiben Lese-Budget und der Anstoß bei bloßer Ankündigung. Alte App am neuen PC: „Weitermachen“ kommt nur als Wort an. „Weiterbauen“ geht bei „In den Hintergrund“ nicht mit.

## Welle 84 – Forge antwortet zwischendurch (31.12.2026)
- **Wunsch des Benutzers:** Wie Claude soll Forge während der Arbeit antworten und Wünsche in denselben Auftrag aufnehmen.
- **Jetzt:** Eine Nachricht während des Auftrags steht sofort als Blase im Chat, das Modell antwortet kurz und arbeitet weiter. Wünsche bleiben über Etappen, Zusammenfassen und „Weitermachen“ Teil der Aufgabe. Kern in `src/core/zwischen.ts`,
  Vertrag in SPEC.md 3.18a, Einstellung `agent.zwischenantwort` (Standard an). Ob der Auftrag enden soll, entscheidet das Modell; Forge deutet keine Wörter.
- **Geprüft:** zwei unabhängige Gegenproben (Kern, Oberfläche), ganze Reihe am PC (4.523 grün, rot nur die vier aus `bekannt-rot-linux.json` und fünf Fenster-Tests ohne Bildschirm), alle Fenster-Tests unter xvfb grün, darunter der ganze Weg mit Handy, PC
  und Mock-Modell, Handy 425 grün, Typecheck und Build. Kein Neu-Einlesen mit den Vorlagen von Qwen 3.8, Qwen 4, NemoChonk und Muse (Nachstellung).
- **Offen:** echtes Modell: schreibt es die Zeile „Kommt dazu: …“ zuverlässig? Ohne sie fehlt nur die Zeile. Danach: Welle 85 „Das Modell versteht, Forge baut“.

## Welle 83 – Zwölf kleine Verbesserungen, erster Hotfix über den schnellen Weg (30.12.2026)
- **Anlass:** Die zwölf sichtbaren Vorschläge aus der Design-Prüfung. Der Benutzer hat sie am Entwurf alle angenommen.
- **PC, Chat:** „Jetzt senden“ bricht nichts mehr ab. Gelöschte Chats liegen 30 Tage im Papierkorb (`src/main/papierkorb.ts`), auch vom Handy gelöschte und die eines gelöschten Projekts. Fenster „Gelöschte Chats“ unter „Alle Befehle“,
  Einstellung `ui.keepDeletedChats`. Die Wartezeile zeigt nur noch Tätigkeit, Prozent und Zeit, alles Genaue steht im Hilfetext.
- **PC, Seiten:** Hinweise verschieben nichts mehr, Doktor mit „Das braucht dich“ oben, Kreuz zum Schließen in Einstellungen und Gedächtnis, weicher Rand bei verdeckten Reitern, ausgeschaltete Schalter besser zu sehen.
- **Handy:** Klarer Text im Eingabefeld während der Arbeit, wichtigster Schritt beim Verbinden oben, Punkt an „Chats“, wenn Forge wartet, Chat-Liste ohne PC gut lesbar. Dazu behoben: Abschlusszeile an der falschen Stelle, lange Titel neben der Nadel.
- **Geprüft:** drei Teile je mit unabhängiger Gegenprobe, danach ganze Reihe am PC (4.385 grün, rot nur die vier aus `bekannt-rot-linux.json`; ein Test mit 200 MB lief unter Last in die Zeitgrenze, einzeln grün), nach den
  letzten Korrekturen 502 betroffene Tests grün, sieben Fenster-Tests unter xvfb, Handy 415 grün, Typecheck und Build. Der schnelle Job auf GitHub lief mit diesem Stand zum ersten Mal und hat den Patch veröffentlicht.
- **Offen:** `npm run smoke` (echtes Modell) und ein echtes Handy. „Antwort zwischendurch“ kommt als großes Update.

## Welle 82 – Erster Stand dieses Repositorys (28.12.2026)
- **Inhalt** wie Welle 81, dazu die Prüfung auf Privates, neutrale Beispiele und die Suche nach llama-swap und SearXNG (Abschnitt weiter unten).
- **Nummern** zählen weiter: Windows 118, Linux 127, App 80. Installierte Fassungen finden das Update von selbst.
- **Geprüft:** ganze Reihe am PC (4.312 grün, rot nur die vier aus `bekannt-rot-linux.json`), Handy 396 grün, Typecheck und Builds, `scripts/privat.mjs` mit der Wortliste des Benutzers.
- **Offen:** 12 sichtbare Vorschläge aus der Design-Prüfung, `npm run smoke`, der erste echte Hotfix über den schnellen Job.

## Welle 81 – Stufen wie vom Modell, kleine Hotfixes, 94 kleine Mängel (28.12.2026)
- **Nichts umbenennen** (Wunsch des Benutzers): Denkstufen und Modellnamen stehen überall wörtlich so da, wie Modell und Server sie nennen. Quelle ist die Liste in `/v1/models` (`meta.llamaswap`: `denkstufen`, `denkstufe_vorgabe`,
  `denkstufe_aus`, gepflegt vom Modell-Chat des Benutzers), dann die Chat-Vorlage, dann „unbekannt“. Gelesen nur in `src/core/llm/modell-liste.ts`. Qwen bekommt Byte für Byte dasselbe wie vorher (75.600 Fälle verglichen), laufende
  Chats werden nicht neu eingelesen. „none“ gibt es auf Strata nur, wo der Quelltext es belegt (NemoChonk); am echten Modell nicht geprüft.
- **Kleine Hotfixes** (Wunsch des Benutzers): Nummern in `build/ausgabe.json` (`scripts/ausgabe.mjs`), Name „Build 117 - Hotfix 1“. Bei einem Hotfix baut nur der schnelle Job in `windows.yml` und veröffentlicht die `app.asar` (1,5 MB) als
  `forge-windows-patch`; der Updater tauscht nur sie, passt die Hülle nicht (`scripts/huelle.mjs`), geht nur ein großes Update. Startet die neue Fassung nicht, kommt die alte zurück. Nur für fest installiertes Forge unter Windows.
- **94 kleine Mängel** aus der Design-Prüfung (Checkliste Impeccable) an PC und Handy behoben, je mit Gegenprobe. Einzelheiten in SPEC.md. 12 sichtbare Vorschläge warten auf das Ja des Benutzers.
- **CLAUDE.md** Regel 1b an die neuen Nummern angepasst.
- **Geprüft:** ganze Reihe am PC (4.253 grün, rot nur die vier aus `bekannt-rot-linux.json`), sieben Fenster-Tests unter xvfb, Handy 395 grün, Typecheck und Builds. `npm run leistung` (1.500 Nachrichten): Ruhe 0 Bilder und 0,9 ms/s,
  Schreiben 60/60 Bilder, längster Schritt 15 ms, Öffnen 106 bis 154 ms. Build 115 und 116 finden Build 117 mit ihrem unveränderten Code.
- **Offen:** Die Hilfsskripte für Hotfixe laufen erst in der Windows-Action dieses Baus unter echtem Windows (rot = kein Release). Der schnelle Job lief noch nie auf GitHub. `npm run smoke` (echtes Modell), echtes Handy. Neues Repo (`u-sauber-2`).

## Welle 80 – „/update“ aktualisiert den PC wirklich (Hotfix, 28.12.2026)
- **Anlass:** Der Benutzer schrieb am Handy `/update`, am PC passierte nichts. Ursache seit Welle 67: Der Befehl installierte „Build N aus der Versionsliste“. Die Liste lädt nur, wenn am PC die Einstellungen offen waren, sonst brach er ab.
  Der alte Test tauschte den Updater aus und übersah das.
- **Jetzt:** `Updater.installiereUndMelde()` installiert das gefundene Angebot. Geantwortet wird, sobald geladen ist (kurz vor dem Neustart), wenn noch ein Auftrag läuft oder mit dem Grund, wenn es scheitert.
- **Geprüft:** `w67-update-befehl.test.ts` jetzt mit dem echten Updater gegen ein nachgestelltes GitHub (Erfolg, kaputter Download, Auftrag läuft, schon aktuell), alle Updater-Tests, Typecheck, Build. Echtes Windows: der Weg ab dem Hilfsskript läuft
  bei jedem Bau in der Action, der ganze Weg vom Handy noch nicht.

## Welle 79 – Denkstufen sofort im Modell-Menü (Hotfix, 28.12.2026)
- **Anlass:** Bild des Benutzers: bei NemoChonk stand „Forge kennt die Denkstufen dieses Modells noch nicht“. Forge las sie erst mit dem ersten Auftrag, das Menü fragte nicht selbst nach.
- **Jetzt:** Ist das Modell geladen, liest Forge seine Denkstufen beim Öffnen des Menüs (`profileNachsehen` in `runs.ts`, über `models:info` mit `refresh`, PC und Handy). Nicht geladene Modelle werden nie dafür geladen; das Menü sagt es dann.
- **Muse-Vorlage lesbar** (Fund aus dem Modell-Chat des Benutzers): Das Jinja-Paket kennt keine Tests mit einem Wert dahinter (`is sameas false`, `is eq 'a'`, `is in liste`, `is divisibleby 2`). `vorlage.ts` schreibt sie gleichbedeutend um, nur in
  `{{ }}`/`{% %}`, nie in Zeichenketten. `is sameas false` wird `is false` (nicht `== false`, das träfe auch leeren Text). Geprüft mit der Original-Vorlage von Muse 1.5 30B: low, medium, high, xhigh (Vorgabe xhigh).
- **Geprüft:** neue Tests mit der echten NemoChonk-Vorlage, betroffene Tests am PC und am Handy, Typecheck und Build für beide. Bewusst nicht die ganze Reihe (kleiner Eingriff). Echtes Strata nicht getestet.

## Welle 78 – Jedes Modell läuft, Neuigkeiten-Fenster, Updates ohne Schlüssel (28.12.2026)
- **Anlass:** NemoChonk (Mistral 5 Nano, Strata) drehte sich im Kreis. Forge schaltete ab Runde 2 das Nachdenken ab (`enable_thinking=false`). Die Vorlage kennt das nicht: Strata nahm die Denkstufe vorne weg (ganzer Chat neu gelesen) und
  hängte ein leeres `[THINK][/THINK]` an. „Hoch“ wurde außerdem zu „max“. Mit der echten Vorlage nachgestellt, am echten Modell nicht bewiesen.
- **Modell-Profil** (`src/core/llm/modell-profil.ts`, `vorlage.ts`, `src/main/modell-profile.ts`): liest `chat_template` und Vorgaben aus `/props` und rendert die Vorlage lokal (`@huggingface/jinja` 0.5.13, eigener Thread, 4 s, 400 MB, 256 KB).
  Forge schickt nur, was die Vorlage kennt; was vorne im Prompt steht, bleibt je Chat gleich (`Session.modellVorn`). Unbekannt = nichts Eigenes. Qwen 3.x und Qwen 4 Byte für Byte wie bisher.
- **Wiederholungs-Bremse** (`src/core/review/text-wiederholung.ts`, `src/core/llm/gebremst.ts`): nur zeichengenau derselbe Abschnitt am Stück (mindestens 8-mal, ganze Sätze ab 6000 Zeichen, alles andere ab 30.000, nie in Tabellen und Werkzeugaufrufen). 1. und 2. Mal läuft der Auftrag weiter, erst das
  3. ohne Fortschritt hält an. Schalter `agent.repeatGuard`. Gegenprobe `scripts/bremse-gegenprobe.mjs`: 194 MB und in der Gegenprobe weitere 500 MB echte Dateien, 0 Fehlalarme.
- **Neuigkeiten-Fenster** nach dem freigegebenen Entwurf (`core/neuigkeiten.ts`, `NewsButton.tsx`, `mobile/src/blatt/Update.tsx`): einmal von selbst nach einem Update, Zeichen oben rechts, Nachlesen unter System, echte Build-Nummern.
- **Handy, `/update`:** geht an den PC (`updateCommandOf`), die App sucht zugleich nach sich selbst; ohne PC öffnet sich „App-Update“.
- **Updates ohne Schlüssel** (Entscheidung des Benutzers, Regel 5(b) angepasst):
  - **PC und Handy** fragen GitHub auch ohne Token: ist das Projekt öffentlich, gehen Suchen, Versionsliste und Laden ohne Zugang. Gleiche zwei Anfragen je Suche, Schalter „Automatisch nach Updates suchen“ stellt sie ab.
  - **Noch privat (404):** ruhiger Satz mit „Zugang eintragen“, von selbst nur einmal am Tag. **Limit (403/429):** Satz mit Uhrzeit, danach von selbst weiter. **Token abgelehnt (401):** einmal ohne ihn, erst wenn auch das nicht geht, ist er schuld.
    Regeln in `src/core/update-pause.ts` (geteilt), Vertrag in SPEC.md 3.21 und 3.22. „Jetzt suchen“ geht immer, das Feld heißt „Zugang zu GitHub (optional)“. Beide nennen sich bei GitHub nur „Forge-Updater“.
- **Geprüft:** ganze Reihe am PC (4.023 grün, rot nur die 5 aus `bekannt-rot-linux.json`), Fenster-Tests unter xvfb, ganze Handy-Reihe, Typecheck und Build für beide. Nachgestellt mit der echten NemoChonk-Vorlage: mehrere Aufträge,
  Titel, Zusammenfassen und „Auftrag endet mit Fehler, danach neue Nachricht“: gleicher Prompt-Anfang, nichts doppelt gelesen. Zwei unabhängige Gegenproben, ihre Funde sind behoben.
- **`/update`:** erkennt jetzt auch „update forge bitte“ und andere Wortstellungen (`updateCommandOf`).
- **Offen:** Echtes NemoChonk, echtes Windows, echtes Handy, `npm run smoke` und `npm run dist` (Cloud). Welle 79 (94 kleine Mängel aus der Design-Prüfung) ist in Arbeit auf `u-79-*`.

## Für die Öffentlichkeit – Prüfung vor dem Hochladen, Build-Nummern, Suche nach dem Modell-Server (27.12.2026)
- **Prüfung auf Privates:** `scripts/privat.mjs` (`npm run privat`, läuft in `test/privat.test.ts` mit) kennt nur allgemeine Muster: Ordner mit Benutzernamen, echte E-Mail-Adressen, Links auf private Seiten,
  Schlüssel (GitHub, OpenAI, Anthropic, AWS, Hugging Face, Google, GitLab, npm, Groq, Slack, WireGuard, Anmelde-Token). Eigene Wörter stehen in `.git/privat-woerter.txt` oder in der Datei aus `FORGE_PRIVAT`, nie im
  Repository. `.githooks/pre-push` prüft damit Autor, Committer, Commit-Text, Etiketten und neue Zeilen aller Commits, die der Server noch nicht hat (gefragt wird der Server selbst), und nennt die Befehle, die es beheben.
  - **Gelesen wird der Inhalt**, nicht das, was git für binär hält: UTF-16 (so schreibt „>“ in Windows PowerShell), Dateien mit `-diff` in `.gitattributes`, Dateinamen mit Backslash oder Anführungszeichen.
  - **Von selbst dabei** sind Anmeldename, Rechnername und der Name aus `git config --global` dieses PCs. Eine Zeile `!wort` in der Wortliste nimmt ein harmloses Wort aus.
  - **Ohne Wortliste** lehnt der Hook jeden Push ab, sobald `build/oeffentlich.txt` im Repository liegt. In einer Cloud-Sitzung oder ohne eigene Wörter bestätigt `node scripts/privat.mjs --ohne-liste` das einmal je Klon.
  - **Fremde Historie:** Liegt auf dem Server schon etwas, muss jeder Anfang der gepushten Historie dort bekannt sein.
- **Nummern:** zählen in `build/ausgabe.json` einfach weiter (Welle 81), unabhängig von den Laufnummern der Actions.
- **Android-Bau** bricht ohne Signierschlüssel, mit falschem Passwort oder mit einem anderen Schlüssel als bisher sofort ab, statt eine App zu veröffentlichen, die kein Handy als Update annimmt.
- **App-ID** ist `app.forge.desktop`. Vorhandene Installationen und Menüeinträge werden übernommen bzw. ersetzt (`build/installer.nsh`, `main/open-with.ts`).
- **llama-swap und SearXNG** (`main/programme-suchen.ts`): Üblich ist der Benutzerordner. Liegt dort unter Windows nichts, sucht Forge an den Dateinamen und trägt den Fund ein. Ist nur eines der beiden
  llama-swap-Felder ausgefüllt, wird das andere ergänzt. Gemerkt wird erst eine vollständige Suche und nur, was nicht zu finden war (nach dem Zurücksetzen der Seite findet Forge es wieder); der Modell-Server wartet nur, bis
  llama-swap gefunden ist. Eine eigene `llama-swap.yaml` geht vor einer bloßen `config.yaml`, ein Hinweis nennt den gefundenen Ordner.
- **Linux-Einrichtung** (`scripts/setup-linux-llm.sh`): nimmt die Chat-Vorlage aus der bisherigen `config.yaml` oder aus der Nähe des Modells und sagt, welche.
- **Geprüft:** Typecheck, Build, 40 betroffene Testdateien (804 grün, 8 übersprungen, weil sie echtes Windows brauchen), Handy 318 grün, natives Update-Plugin grün. `test/privat.test.ts` lädt mit echtem `git push` in Wegwerf-Repositorys hoch und
  tippt die Befehle aus der Ablehnung nach. Der Schritt mit dem Signierschlüssel lief mit einem erfundenen Schlüssel. Aktualisieren, Entfernen und eine fehlende Entfernen-Datei: Setup mit kleinen Platzhalter-Programmen unter wine.
- **Nicht geprüft:** echtes Windows (die Windows-Action prüft Setup und Menüeinträge), echter Bau auf GitHub, Suche der Ordner auf einem echten PC.

## Für die Öffentlichkeit – Updates ohne Schlüssel (27.12.2026)
- **PC und Handy** fragen GitHub auch ohne Token: ist das Projekt öffentlich, gehen Suchen, Versionsliste und Laden ohne Zugang. Gleiche zwei Anfragen je Suche, Schalter „Automatisch nach Updates suchen“ stellt sie ab.
- **Noch privat (404):** ruhiger Satz mit „Zugang eintragen“, von selbst nur einmal am Tag. **Limit (403/429):** Satz mit Uhrzeit, danach von selbst weiter. **Token abgelehnt (401):** einmal ohne ihn, erst wenn auch das nicht geht, ist er schuld.
  **Release kurz weg** (jeder Build legt es neu an): PC und Handy wissen noch, dass GitHub schon ohne Zugang geantwortet hat; das Angebot bleibt, gesucht wird im gewohnten Abstand.
  Regeln in `src/core/update-pause.ts` (geteilt), Vertrag in SPEC.md 3.21 und 3.22. „Jetzt suchen“ geht immer, das Feld heißt „Zugang zu GitHub (optional)“. Beide nennen sich bei GitHub nur „Forge-Updater“.
- **Geprüft:** `test/updates-ohne-zugang.test.ts` und `mobile/test/updates-ohne-zugang.test.ts` (Attrappen statt GitHub), JVM-Test des Plugins.
- **Entschieden (27.12.2026):** Der Benutzer erlaubt Updates ohne Token; CLAUDE.md Regel 5(b) ist angepasst.
  veröffentlichte Fassung. Nicht getestet: echtes GitHub ohne Anmeldung, echtes Handy.

## Für die Öffentlichkeit – beide Teile zusammen geprüft (27.12.2026)
- **Geprüft:** Typecheck und Build für PC und Handy, 44 Testdateien beider Teile (891 grün, 8 brauchen echtes Windows), ganzer Handy-Lauf (328 grün), natives Update-Plugin. Ganzer PC-Lauf in vier Teilen: 3881 grün, rot nur die
  5 bekannten aus `test/bekannt-rot-linux.json` und 5 Fenster-Tests ohne Bildschirm; diese laufen unter xvfb grün, auch die übrigen Fenster-Tests der Wellen 74 bis 77. `w74-vorschau-haenger-e2e` war unter Last einmal rot,
  allein zweimal grün.
- **Bekannt rot unter xvfb:** `w18d-exact` (Inline-Code im App-Chat: `white-space`), schon vor diesen beiden Teilen.
- **Offen:** nichts aus diesem Teil.

## Für die Öffentlichkeit – zweite Gegenprobe (27.12.2026)
- **Behoben:** Lücken in der Prüfung auf Privates und in der Update-Suche, die Suche nach llama-swap nach dem Zurücksetzen, der Schlüssel-Vergleich im Android-Bau. Ein doppeltes „Mit Forge öffnen“ erkennt Forge an Beschriftung
  und Startangabe (`main/open-with.ts`, `build/installer.nsh`). Die Einstellungen nennen den üblichen Ort von llama-swap richtig.
- **Geprüft:** Typecheck und Builds für PC und Handy, ganzer PC-Lauf ohne Fenster-Tests (3.901 grün, rot nur die 5 aus `bekannt-rot-linux.json`), ganzer Handy-Lauf (329 grün), natives Update-Plugin, der Teil des Entferners unter wine.
  `npm run privat` und der Hook liefen auch über mehr als 600 Commits auf einmal (15 Sekunden).
- **Fenster-Tests unter xvfb:** einzeln grün. Laufen mehrere zugleich auf einem Bildschirm, wird `welle18c-projekte-e2e` manchmal rot (echte Mausklicks); das war vorher genauso.
- **Nicht geprüft:** echtes Windows, echtes Handy, echtes GitHub, echtes Modell.

## Welle 77 – Gegenprobe der großen Prüfungen, 28 Alltagsfehler behoben (27.12.2026)
- **Prüfen:** `verify/verschluckt.ts`: endet ein Prüfbefehl mit 0, obwohl seine Leitung bzw. „|| true“ rote Tests verschluckt, ist er rot. Skripte, die bekannt rote Tests selbst bewerten, behalten recht.
- **Gespräch:** abgerissene oder beim Nachdenken angehaltene Antwort bleibt im Verlauf (nur angehängt), Sprung aus der Suche in lange Chats, Text beim Bearbeiten geht nicht verloren, Warten hinter einer offenen Frage wird
  gesagt, „Nicht zugestellt“ und Fehlermeldungen widersprechen sich nicht mehr.
- **Kern:** Umsehen in Nur-lesen-Ordnern fragt nicht mehr; `settings.json`, `projects.json` und Chats werden bei Schäden oder Sperren nie still überschrieben; nach hartem Ende geht der letzte Chat auf.
- **Vorschau:** sagt, wenn die Seite Teile aus dem Internet laden wollte (sie bleiben gesperrt, CLAUDE.md Regel 5).
- **Handy:** Chat läuft nach „Erlauben“ mit, Hinweis auf Fragen hinter Fenstern, abgerissene Verbindung, Projekte ohne Chat, „Neue Chats starten in“ vom PC, „Für diesen Auftrag“ gilt für alle Änderungen bzw. alle Befehle.
- **Windows:** nach einem neuen Logo liest Windows seine Symbole einmal neu (`symbol-auffrischen.ts`).
- **Geprüft:** ganze Suite 3.814 grün, 5 bekannt rot (`bekannt-rot-linux.json`), Fenster-Tests unter xvfb grün, Handy 318 grün, Typecheck und Builds ohne Fehler. `npm run leistung` (1.500 Nachrichten): Ruhe 0 Bilder und 0,6 ms/s, Schreiben 60/60 Bilder, längster Schritt 13 ms, Öffnen 236 ms.
- **Offen:** Abweichungen vom Entwurf werden dem Benutzer einzeln vorgelegt (die Liste hat er).
  Nicht getestet: echtes Windows, echtes Handy, echtes Modell (`npm run smoke`).

## Welle 76 – Neues Logo, Funde der großen Prüfungen (27.12.2026)
Auf Wunsch des Benutzers vor der zweiten Gegenprobe ausgeliefert; deren Funde kommen als nächste Welle.
- **Logo:** Vorlage des Benutzers, Form und Farben einmal in `src/core/logo.json`, `npm run icons` erzeugt alle Symbole; das `.ico` ist seine Datei. Infobereich (`tray-icon.ts`) und Seitenleiste (`ForgeZeichen.tsx`) zeichnen dieselbe Form.
- **Updates von Hand:** `UpdateSuche` oben auf der Seite System; lag nach dem Umbau unter „Erweitert“. Hinweise auf Einstellungsseiten stimmen wieder (`test/w75-hinweise.test.ts`).
- **Chat:** rote Tests nie als grün (auch hinter `| tail`), Warteschlange sagt worauf sie wartet, Fehler in Worten, Vermerk „[unterbrochen …]“ nur noch fürs Modell (`prompts/schnitt.ts`, `ohneVermerk`).
- **Leistung in langen Chats:** höchstens 60 Einträge stehen im Chat (vorher 150), Stichwort-Muster nur einmal übersetzt (kalt 34 statt 153 ms).
- **Vorschau am PC:** hängende und lärmende Seiten (`preview-haenger.ts`, `seite-welt.ts`), keine Namensabfragen und kein UDP nach draußen, keine versteckten Dateien über Verknüpfungen.
- **Handy:** Vorschau-Funde (Text im richtigen Feld, kein Druckfenster am PC, hängende Seite), Regeln gehen nicht verloren, Antworten einzeln kopierbar, „⋮“ in den Einstellungen.
- **Kern:** „Nur lesen“ erkennt verpackte Befehle (PowerShell, cmd, bash), Platzhalter und übergeordnete Ordner, im Zweifel Rückfrage (`tools/nur-lesen.ts`). Chat-Ablage, Entwürfe und Zeitleiste überstehen
  gesperrte und beschädigte Dateien. Nach dem Nachstoßen endet der Lauf bei derselben Antwort. Neue Ordner wählt man nur am PC. Laufenden Chat löschen: „Stoppen und löschen“. Neuer Chat ohne Ordner wird vorgewärmt.
- **Unzensiert** als Entscheidung in `docs/design/DESIGN.md` festgehalten.
- **Geprüft:** ganze Suite 3.713 grün, 5 bekannt rot (`bekannt-rot-linux.json`), die Fenster-Tests unter xvfb grün; Handy 301 grün; Typecheck und beide Builds ohne Fehler.
- **Offen:** zweite Gegenprobe, Abweichungen vom Entwurf mit dem Benutzer.
  Nicht getestet: echtes Windows, echtes Handy, echtes Modell (`npm run smoke`).

## Welle 75 – Zwei schnelle Korrekturen nach dem großen Umbau (27.12.2026)
- **Unterbrechen:** Schrieb das Modell beim „Jetzt senden“ gerade nur einen Werkzeug-Aufruf, blieb diese Zeile unter der neuen Nachricht stehen. Der Kern meldet jetzt `round_restart`
  (`agent.ts`), und jede eingespeiste Nachricht räumt die alte Runde weg: offener Chat (`store.ts`), andere Chats (`lauf-live.ts`), Neuladen (`lauf-puffer.ts`), App (`reducer.ts`).
- **Handy-Vorschau schließen (Fund der Prüfer, Blocker):** Zwei Sekunden danach stand am PC ein Fehlerfenster, Forge antwortete erst nach OK. `handy-seite.ts` fasst ein entferntes Fenster nicht mehr an.
- **Geprüft:** neue Tests vorher rot, jetzt grün: `welle47-jetzt-senden`, `w74-ausgabe-chat`, `w74-ganz`, `mobile/test/reducer`, `w74-handy-ganzer-weg-e2e` (gebaute App). Ganze Suite: 3.487 grün, 5 bekannt rot (`bekannt-rot-linux.json`), die Fenster-Tests unter xvfb grün; Handy 275 grün; Typecheck und beide Builds ohne Fehler.
- **Offen:** Die großen Prüfungen laufen noch. Sicherheit und Handy sind durch, ihre übrigen Funde (u. a. „Nur lesen“ bei Befehlen, DNS aus der Vorschau, Endlosschleife in der Vorschau) kommen gesammelt als nächste Welle.
  Danach Leistungs-Abnahme (`npm run leistung`) und die Abweichungen vom Entwurf mit dem Benutzer. Nicht getestet: echtes Windows, echtes Handy, echtes Modell (`npm run smoke`).

## Welle 74 – Das neue Forge (kompletter Umbau, PC und Handy)
- **Verbindlich:** `docs/design/DESIGN.md` mit den Entwürfen `entwurf.html` (PC) und `entwurf-handy.html`. Regel: nichts kürzen ohne ausdrückliche Zustimmung des Benutzers. Offene Punkte werden ihm einzeln vorgelegt.
- **Aussehen und Aufbau:** Leiste, Kopf, Seitenfenster (Vorschau, Änderungen, Analyse, Hintergrund, Dateibaum), Schritt-Zeilen, rollende Zahlen, 6 Einstellungs-Seiten, Seite „Gedächtnis“. 3D-Graph, `three`, `framer-motion` entfernt.
- **Ausgabe:** ein Takt fürs Fenster (`lib/takt.ts`), laufender Text am React-Baum vorbei. Gemessen in der gebauten App (Linux, 1.500 Nachrichten, 100 Tok/s): 60 statt 34 bis 54 Bilder/s, 12 bis 15 statt 34 bis 47 %
  eines Kerns, in Ruhe 0 Bilder/s, Fenster 227 statt 336 MB. `npm run leistung`.
- **Ordner:** mehrere je Projekt mit Rechten. **Vorschau:** echte Seite, Zeitleiste, „Zeigen und ändern“, ruht, wenn sie niemand sieht. **Hintergrund:** Schritte und Aufträge direkt verschieben.
- **Zitieren**, **Chat-Reihenfolge** (`lastUserAt`), **Titel** in mehreren Anläufen (nur angehängt, 0 Token neu gelesen am nachgebauten Server), **Prüfbefehl** wählt Forge still.
- **Verbindung:** feste PC-Kennung, mDNS (nur bei eingeschaltetem Fernzugriff), gegenseitiger Nachweis, danach verschlüsselt; Verbinden per Antippen. Mehrere PCs. App-Update ohne PC.
- **Auslieferung:** zusätzlich `Forge-Setup.exe` (feste Installation), `Forge.exe` bleibt.
- **Vor den vier großen Prüfungen herausgegeben.** Bild und Bedienung, „nichts verloren“, Leistung und Cache, Sicherheit laufen danach; Funde kommen als Welle 75.
- **Nicht geprüft:** echtes Windows (nur GitHub-Bau), echtes Handy, Heimnetz/VPN, echtes Modell (`npm run smoke`), echte Grafikkarte.

## Nur noch 3 Versionen je System auf GitHub (26.12.2026, zwischen Welle 73 und 74)
- Es bleiben nur die aktuelle Version und die zwei davor. `--keep 3` in `windows.yml`, `linux.yml`, `android.yml`; `UPDATE_VERSIONS_KEEP` und `KEEP_DEFAULT` = 3.
  Jeder neue Build löscht den ältesten von selbst.
- **Aufgeräumt:** die alten APK-Kopien im Artefakt-Speicher gelöscht. Die 36 überzähligen Build-Releases (Windows bis b106, Linux bis b115, App bis b67) löscht der nächste Build jedes Systems
  von selbst (`prune-tags.txt`) und kürzt dabei `versions.json`; aus der Cloud-Sitzung ist das Löschen von Releases gesperrt.
- **Geprüft:** `test/welle36-update-versionen.test.ts`, Typecheck. Ohne neuen Build ausgeliefert (`[skip ci]`), an der App ändert sich nichts Sichtbares.

## Welle 73 – Kein ständiges Neu-Einlesen, Plaudern ohne „Fertig“
(Im Code und in den Testnamen heißt dieser Teil noch „Welle 72“ bzw. `w72a`/`w72b`.)
- **Prompt-Anfang fest (`src/core/prompts/prompt-start.ts`, `Session.promptStart`):** Systemprompt und Tool-Liste bleiben im ganzen Chat gleich, auch nach Neustart und Abzweig. Die Stichwort-Tool-Diät (`smart-select.ts`) ist gelöscht. Modus, „nur lesen“, neuer Prüfbefehl, Regeldateien und Schalter stehen als „[Harness] …“ am Ende; gesperrt wird beim Aufruf (`tools/tool-off.ts`, `planRefusal` in `tools/registry.ts`).
- **Nebenaufrufe zahm (`runs.ts`, `bg-tasks*.ts`, `idle-gate.ts`):** Vorwärmen erst beim Tippen, Prüfer nur bei echter Pause und mit gesichertem Slot, `/bg` nutzt denselben Prompt-Anfang und weicht dem Hauptchat sofort, Lernen nach „fertig“ und abbrechbar, Kritiker nach Grün nur im Profil „Gründlich“ (`SETTINGS_VERSION` 4).
- **Strata:** kein erfundener RAM-Cache; `tool_choice: "none"` nur noch bei erkanntem llama-server, sonst `"auto"` (auch wenn Strata ohne llama-swap läuft).
- **Plaudern:** `isPlainChat` (`agent.ts`): Antwort ohne Tool auf eine Nachricht ohne Auftrag beendet den Lauf, kein Hinweis „Kein Tool-Call“. `plainFinish` (`run-end.ts`): „## Fertig“ ohne Änderung und Prüfung wird als normaler Text gezeigt (PC und App). Keine Hinweise „verify grün/rot“ mehr. Systemprompt: verify nach einer zusammengehörigen Änderung, immer vor dem Abschluss.
- **Gemessen (nachgebaute Server, 4 Zeichen = 1 Token):** Standard-Chat 300.349 → 65.070 gelesene Token, doppelt 235.274 → 0. Ein-Chat-Sitzung 55.569 → 8.908. Kurzer Chat ohne Ordner (Gruß, Server starten, Server beenden) als Test: unter 600 statt 12.007 neue Token.
- **Tests:** `w72a-chat-waechter` (Prompt-Anfang byte-gleich), `w72a-plan-sperre`, `w72a-*`, `w72b-*`, `w73-plauderei`.
- **Offen:** Nicht mit echtem Strata/Qwen geprüft, `npm run smoke` und `npm run dist` nicht gelaufen (Cloud). Unabhängige Gegenprobe folgt. Chats von vor dem Update lesen einmal neu ein. Ohne `--slot-save-path` startet der automatische Prüfer nicht von selbst.

## Welle 72 – Builds repariert, Forge leichter (keine sichtbare Änderung)
- **Handy-Updates:** `android.yml` ohne `upload-artifact` (alte APKs füllten den Speicher, der Schritt brach vor dem Release ab). `NEUIGKEITEN.json` löst jetzt auch den App-Build aus.
- **Start:** Wissensgraph (`three`, `@react-three/*`) erst beim Öffnen (`React.lazy` in `App.tsx`), Oberfläche verkleinert: Startdatei 5,26 → 1,54 MB, `app.asar` 62,8 → 12,2 MB. Nur `undici`, `ws`, `zod` bleiben Laufzeit-Abhängigkeiten.
- **Prüfung auf GitHub:** neuer Workflow `pruefung.yml` (Typecheck + `verify-baseline` gegen `test/bekannt-rot-linux.json`), hält keine Releases auf.
- **Test:** `test/w72-bau.test.ts` (3D nicht in der Startdatei, keine unnötigen Abhängigkeiten, Startfarbe = `--bg`, Workflow-Filter).
- **Geprüft:** Typecheck, Build, ganze Suite (nur bekannte rote), gepackte Linux-App gestartet. Nicht geprüft: gepackte Forge.exe unter Windows.
- **In Arbeit (eigene Zweige):** `w72a`/`w72b` Neu-Einlesen abstellen, `w74` neues Aussehen nach `docs/design/` (Zweig `w74-basis`).
- **Prüfbericht vom 26.12. (Welle 71 nachgemessen):** Ein normaler Chat mit 6 Nachrichten las 300.000 statt 66.000 Token. Hauptursache: die eigene Notiz „Erkannte Stichwörter“ schaltet über die Tool-Diät (`smart-select.ts`) ein Werkzeug frei und ändert so den Prompt-Anfang; dazu Moduswechsel, automatischer Prüfer, `/bg` mit anderem Prompt, Vorwärmen beim Anklicken alter Chats.

## Welle 71 – Leichtgewicht: Forge nimmt dem Modell weniger Leistung weg (`lokal`, in `master`)
- **Anlass:** Sichtbares, untätiges Forge zeichnete im Takt des Monitors und nahm der Grafik und dem Modell spürbar Leistung weg.
- **Live-Text höchstens 60 Bilder/s (`state/store.ts`, `lib/stream-blocks.ts`):** Timer statt Monitortakt. Teure Bilder (lange Codeblöcke) werden von selbst seltener, höchstens 250 ms Abstand. Verstecktes Fenster: alle 500 ms.
- **Fertige Blöcke bleiben im DOM (`components/Markdown.tsx`, `lib/markdown.ts`):** Je Bild werden nur die letzten zwei Blöcke neu gelesen, vorher die ganze Antwort. Denktext in Stücken. `lib/motionfx.ts` überspringt den Live-Text.
- **Ruhe (`lib/ruhe.ts`, `styles/polish.css`):** Während das Modell rechnet, ohne Fokus oder 20 s ohne Eingabe stehen alle Dauer-Animationen. Lebenszeichen: Punkte und Kreisel wechseln einmal je Sekunde. Hintergrund mit 15 Bildern/s statt im Monitortakt, ohne GSAP. Kein `backdrop-filter` mehr am Eingabefeld.
- **Vorrang für die Engine (`src/main/engine-priority.ts`, nur Windows):** Solange das Modell rechnet, läuft `strata`/`llama-server` „höher als normal“, Forges Fenster- und Grafikprozess „niedriger als normal“. Der Hauptprozess bleibt unverändert, weil Kindprozesse das erben würden. Aus mit `FORGE_ENGINE_PRIORITY=0`.
- **Weniger Nebenarbeit:** kein `tasklist`/`netstat`, während das Modell rechnet; kein unbestimmter Balken in der Taskleiste; Werkzeug-Drossel prüft zuerst die Uhr.
- **Schalter:** Einstellungen → „Leichtgewicht: höchstens 60 fps“ (`ui.limitFps`, Standard an). Aus = Text wieder im Monitortakt, Deko läuft auch ohne Fokus.
- **Gemessen in echtem Forge** (E2E, leeres Profil, Strata): das Modell schreibt rund ein Zehntel schneller, die Eigenlast beim Schreiben ist rund 40 % kleiner.
- **Geprüft:** `npm run typecheck` und `npm run build` grün, `npm run test:verify` grün (41 rot, alle bekannt), neu `test/w71-leicht.test.tsx`; Smoke gegen den Mock-Server bestanden. Drei Taskleisten-Erwartungen in den Welle-18-Tests bewusst angepasst (kein Dauer-Balken mehr).
- **Offen:** noch nicht in der gepackten Forge.exe ausprobiert.

## Welle 70 – Strata-Engine besser unterstützt (`lokal`, in `master`)
- **Kleine Bilder doppelt so groß (`src/main/images.ts`):** png/jpg bis 512 × 512 Pixel Fläche werden beim Speichern verdoppelt (gilt für alle Modelle). Gemessen mit Strata: 5 von 5 statt 4 von 5 Angaben richtig gelesen.
- **Chat-Cache bei Strata (`src/core/llm/engine.ts`, `openai-client.ts`):** Forge erkennt Strata am Startbefehl aus `/running`. Beim Zusammenfassen und Lernen geht dann `tool_choice: "auto"` statt `"none"` hinaus, sonst liest Strata den ganzen Chat neu ein (7–9 s bei 10.000 Token). Bei llama.cpp unverändert.
- **Übrig gebliebene Prozesse (`src/main/server.ts`):** `strata` und `strata-nemochonk` werden erkannt. „Beenden“ stoppt den Python-Starter (`strata.py serve`) samt Kindern.
- **Geprüft:** `npm run typecheck` und `npm run build` grün, `test/w70-strata.test.ts` 13/13. `npm run test:verify` meldete 1 neuen roten Test (`welle30-core`, „waitWatch meldet …“, zeitabhängig, lief neben einem ladenden Modell); danach einzeln 5 von 5 Mal grün.
- **Offen:** In der laufenden Forge.exe noch nicht ausprobiert, `npm run smoke` nicht gelaufen.

## Welle 69 – Zusammenfassen ohne Verlust, Denk-Budget wirkt (`lokal`, in `master`)
- **Zusammenfassung:** ohne Nachdenken und mit 4096 statt 1024 Token; eine leere Antwort ist ein Fehler, statt den Verlauf stillschweigend zu ersetzen.
- **Denk-Budget:** Feldname `reasoning_budget_tokens` (llama.cpp las `reasoning_budget` nie), Bremse 4096/8192 statt 768/2048.
- **KV-Cache:** Harness-Texte schalten keine Spezial-Werkzeuge mehr frei; Prüfer und Lernen behalten die Bilder im Verlauf.

## Nachtrag zu Welle 67 – „/update“ im „/“-Menü + Update-Check auf dem PC belegt
- **`update` in `SLASH_COMMANDS` ergänzt (`src/core/types.ts`):** Aliasse `aktualisieren`/`updaten`; der Befehl stand schon in `startRun`, fehlte nur im Menü-Eintrag. Gilt damit auch für das Handy (gleiche Quelle, Welle 68).
- **Updater-Check auf dem PC live belegt:** Check meldet „Build 105 ist verfügbar“, `canInstall: true`.
- **Geprüft:** `npm run typecheck`, `vitest` (23 Tests der betroffenen Dateien), `npm run build` – grün (2643 passed).


## Welle 66 – Erweiterte LSP-Sprachserver (`gemini/w66-lsp-expansion`)
- **10 neue Sprachserver in `LSP_SERVERS` (`src/core/lsp/manager.ts`):**
  Zusätzlich zu `clangd` (C/C++), `typescript-language-server` (TS/JS) und `pyright` (Python) erkennt und startet Forge jetzt bei Bedarf automatisch (nur wenn auf dem PC installiert, sonst stiller Rückfall):
  `rust-analyzer` (`.rs`), `gopls` (`.go`), `csharp-ls` (`.cs`), `luau-lsp` (`.luau`), `lua-language-server` (`.lua`), `glsl_analyzer` (`.glsl`/`.vert`/`.frag`/`.comp`/`.geom`), `vscode-css-language-server` (`.css`/`.scss`/`.less`), `vscode-html-language-server` (`.html`/`.htm`), `vscode-json-language-server` (`.json`/`.jsonc`) und `bash-language-server` (`.sh`/`.bash`/`.zsh`).
- **Tests:** `test/w66-lsp-expansion.test.ts` (2 Tests) + bestehende LSP-Tests (`w33-lsp`, `w34-lsp-setup`). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.
- **Merge auf `master` (Fast-Forward) + Altrot-Baseline:** 4 Altrote von Welle 65 (`fixloop`, `thinking-notes`, `welle21-ui`, `welle27-cache`) in `test/bekannt-rot-win32.json` aufgenommen – sie waren schon auf dem Stand davor identisch rot. Volle Prüfung danach grün (2638 passed).

## Welle 68 – Befehlsliste („/“-Menue) auch auf dem Handy
- **Was:** Im Mobile-Composer (`mobile/src/screens/Chat.tsx`) zeigt bei „/“ jetzt dieselbe Befehlsliste wie am PC. Neue Quelle `mobile/src/lib/slash-commands.ts` nutzt die PC-Helfer (`src/renderer/src/lib/commands.ts` + `SLASH_COMMANDS`) – die Listen können nicht divergieren. Antippen: Befehle ohne Argument werden direkt gesendet, Befehle mit Argument füllen „/befehl “ zum Ergänzen. CSS `.cmd-bar`/`.cmd-opt` in `mobile/src/styles/app.css`.
- **Tests:** `test/w68-mobile-befehle.test.ts` (3 Tests). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün (2643 passed).

## Welle 67 – „/update“: Forge per Befehl aktualisieren
- **Steuerbefehl in `startRun` (`src/main/runs.ts`):** `/update`, „Update bitte Forge“ oder „Forge aktualisieren“ läuft ohne Agenten/Modell/GPU: `updater.check()`, bei vorhandenem Update `updater.install({ whenIdle: true, build })`. Benutzer- + Antwort-Nachricht landen per RUN_EVENT im Chat (PC und Android-App/Fernzugriff), Auftrag erscheint als „Forge aktualisieren“ in der Laufliste und ist sofort fertig.
- **Tests:** `test/w67-update-befehl.test.ts` (2 Tests: Befehlserkennung, Ablauf mit stubbed Updater). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.
- **Fallen gelöst:** `updater-wire.ts` las `app.isPackaged` beim Modulstart; electron-Mocks in 18 Test-Suites haben keinen `app`-Export (der Zugriff auf die Bindung wirft). Jetzt in try/catch gewickelt.

## Welle 65 – Push-Benachrichtigungen auf Android (`gemini/w65-mobile-push`)
- **Akkuschonender Android Foreground-Service (`mobile/android/app/src/main/java/de/forge/remote/ForgeKeepAliveService.java`, `ForgeKeepAlivePlugin.java`, `MainActivity.java`, `AndroidManifest.xml`):**
  Leiser `dataSync`-Foreground-Service mit 2-h-Sicherheits-WakeLock, der automatisch NUR aktiv ist, solange mindestens ein Auftrag läuft/wartet. Verhindert, dass Android im Hintergrund/Sperrbildschirm den WebSocket einfriert – 100 % lokal über Heimnetz/WireGuard ohne Cloud/FCM.
- **Erweiterte Push-Trigger & Tap-to-Open (`mobile/src/lib/native.ts`, `mobile/src/state/reducer.ts`, `mobile/src/state/store.ts`, `mobile/src/App.tsx`):**
  Eigener High-Priority-Benachrichtigungskanal (`forge_alerts`, Ton + Vibration). Benachrichtigt jetzt bei: (a) Freigabe nötig, (b) `ask_user`-Rückfrage, (c) Prüfer-Frage (`mehrdeutig`), (d) **echtem Text/Antworten des Modells an den Benutzer** (`assistantNotifyPreview`), und (e) Auftrag fertig/abgebrochen. Feuert im Hintergrund oder wenn ein anderer Chat aktiv ist; Antippen öffnet direkt die betroffene Sitzung.
- **Tests:** `mobile/test/welle65-push.test.ts` (3 Tests) + gesamte `mobile`-Testsuite + `mobile` Typecheck & Build – grün.

## Welle 64 – Einmaliger Feststeck-Web-Stupser mitten im Lauf (`gemini/w64-stuck-web-nudge`)
- **Feststeck-Web-Stupser ohne `verify` (`src/core/verify/web-assist.ts`, `src/core/agent.ts`):**
  `stuckWebNudge` holt das Modell einmalig pro Lauf aus dem lokalen Tunnel, wenn `web_search`/`web_fetch` noch nicht genutzt wurde und entweder (a) `run_command` ≥ 2× in Folge scheitert, (b) die Schleifen-Bremse eine Wiederholungs-Warnung auslöst oder (c) ≥ 6 Runden ohne Fortschritt vergangen sind. Rät gezielt zu einer kurzen `web_search(..., fetch_top=1)`-Abfrage (GitHub Issues, Reddit, Doku) – max. 1× pro Lauf, 0 ms Overhead, KV-Cache 100 % stabil.
- **Tests:** `test/w64-stuck-web-nudge.test.ts` (3/3), `w62-research-first` (4/4), `w51-smart-web-research` (7/7). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.

## Welle 63 – Zwischenfragen im Lauf beantworten ohne Flow-Verlust (`gemini/w63-steer-questions`)
- **Zwischenfragen-Erkennung + Flow-Anker (`src/core/agent.ts`, `src/core/types.ts`):**
  `isSteerQuestion` erkennt deterministisch (0 Extra-LLM-Aufrufe, KV-Cache 100 % stabil), ob eine während des Laufs eingespeiste Nachricht eine Zwischenfrage ist (`?` oder deutsche/englische Fragewörter). In diesem Fall nutzt `steerMessage` den neuen Hinweis `HARNESS_STEER_QUESTION_NOTE` samt Anker auf den letzten Arbeitsschritt (`Laufender Stand: <tool> <arg>`): Das Modell antwortet zuerst kurz in 1–3 Sätzen im normalen Text direkt auf die Frage und macht im **selben** Schritt mit dem nächsten Tool-Call nahtlos im Flow weiter. Reine Steuer-Anweisungen nutzen weiter `HARNESS_STEER_NOTE` (mit optionaler 1-Satz-Bestätigung).
- **Tests:** `test/w63-steer-questions.test.ts` (3/3), `test/welle47-jetzt-senden.test.ts` (4/4), `test/welle14-core.test.ts` Steuern-Gruppe (3/3) – grün (3 bekannte Windows-Baseline-Fehler bei `run_background`/`taskkill.exe` in `welle14-core` unverändert). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.

## Welle 62 – Proaktive Recherche- & Plan-Disziplin (`gemini/w62-research-first-workflow`)
- **Erst Recherchieren → Hypothese & Mini-Plan → Gezielt Bauen (`src/core/verify/web-assist.ts`, `src/core/agent.ts`):**
  `researchContextHint` greift jetzt breit bei externen Technologien, Bugs, Architektur-, Setup- und Best-Practice-Fragen (auch im Profil „Schnell“, 0 ms Overhead, nur im `runContext` → KV-Cache 100 % stabil; bleibt still bei Smalltalk und trivialen lokalen Umbenennungen). Rät klar zu einer kurzen `web_search(..., fetch_top=1)`-Runde (offizielle Doku, GitHub Issues, Reddit, StackOverflow, Foren), einer kurzen Hypothese + Mini-Plan vor dem ersten Edit und gezieltem Abschluss statt blindem Durchprobieren.
- **Recherche-Schritt im „Frischer Ansatz“-Pivot (`src/core/verify/fresh-retry.ts`):**
  Nach ≥ 2 roten `verify`-Versuchen fordert der Pivot das Modell gezielt auf, Fehlermeldung/API zuerst kurz per `web_search(fetch_top=1)` nachzuschlagen.
- **Klarere `web_search`-Beschreibung (`src/core/tools/web_search.ts`):**
  Nennt direkt Doku, GitHub, Reddit, Foren und `fetch_top=1` (weiter unter dem W33-Größenlimit von 16.950 Bytes).
- **Tests:** `test/w62-research-first.test.ts` (4) + `w51-smart-web-research` (7) + `w61-qwen4-turbo` (7) + `w33-werkzeugliste` (3) = 21/21 grün. Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.

## Welle 61 – Qwen 4 35B-A3B Turbo-Paket (`gemini/w61-qwen4-turbo`)
- **Adaptive Thinking-Bremse pro Runde (`src/core/llm/thinking-budget.ts`, `src/core/agent.ts`, `src/main/runs.ts`, `src/core/types.ts`):**
  Steuert ausschließlich das Request-Feld `reasoning_budget` (Systemprompt & `reasoning_effort` bleiben unverändert → 100 % KV-Cache-stabil): Orientierungs-/Suchrunden ohne Edit knapp (`768` Tokens), Editier-Phase mittel (`2048` Tokens), nach rotem `verify` voll ungebremst. Respektiert explizite Nutzer-Vorgaben (`baseBudget`, `xhigh`, `noThinking`, `settings.agent.adaptiveThinking`, Standard `true`).
- **Hybrid-Append-Only-Schutz (`src/core/agent.ts`):**
  Für Hybrid-Modelle (`isHybridModel(familyOf(opts.model))`, z. B. Qwen 4 35B-A3B) wird vorzeitige `early`-In-Place-Kompression unterhalb der echten Kompressionsschwelle übersprungen, damit Hybrid-KV-Checkpoints nicht unnötig verworfen werden.
- **Anti-Rausch-Filter für rotes `verify` (`src/core/tools/noise-filter.ts`, `src/core/tools/verify.ts`):**
  Extrahiert bei langen roten `verify`-Ausgaben (> 45 Zeilen) gezielt die echten Fehlerblöcke + Kontext (±2/+4 Zeilen) + Summary und blendet grüne Pass-Zeilen/npm-/Vite-Rauschen für das Modell aus (volle Ausgabe bleibt über `full` für die UI erhalten).
- **Symbol-basiertes Editieren in `edit_file` (`src/core/tools/edit_file.ts`):**
  Neuer optionaler Parameter `symbol="<Name>"` ersetzt ganze Funktionen/Methoden/Klassen direkt über `findSymbolRange` ohne Zeilennummern-Raten (bei unbekanntem Symbol kommt der Datei-Umriss als Hilfe; Tool-Liste bleibt unter dem W33-Größenlimit).
- **„Frischer Ansatz“-Pivot (`src/core/verify/fresh-retry.ts`, `src/core/agent.ts`):**
  Nach ≥ 2 roten `verify`-Versuchen in Folge ergänzt Forge den Eskalations-Hinweis um einen kompakten Perspektivwechsel (Ziel + aktueller Fehler + geänderte Dateien + Aufforderung, die festgefahrene Hypothese zu verwerfen).
- **Tests:** `test/w61-qwen4-turbo.test.ts` (7 Tests) + `test/w60-speed-and-xray.test.ts` (8) + `test/w33-werkzeugliste.test.ts` (3). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.

## Welle 60 – Speed-Paket & Lauf-Röntgen (`gemini/w60-speed-and-xray`)
- **Clevere, intuitive & KV-Cache-stabile Tool-Diät (`src/core/tools/smart-select.ts`, `src/core/agent.ts`, `src/main/runs.ts`):**
  Blendet seltene Spezial-Tools (`crawl_site`, `save_page`, `github_*`, `http_request`, `keyword_rules`, `learn_from_file`) sowie nicht benötigte Fähigkeits-Tools (`propose_verify` bei vorhandenem Verify, `use_skill` ohne Skills) im normalen Coding-Alltag aus und spart damit ~1.100–1.500 Prompt-Tokens je Request. Sobald der aktuelle Auftrag ODER der bisherige Chat-Verlauf eine Gruppe thematisch anspricht (Deutsch + Englisch), wird sie automatisch freigeschaltet und bleibt für die ganze Sitzung aktiv (sticky → 100 % KV-Cache-stabil; Reihenfolge von `ALL_TOOLS` unverändert). Abschaltbar über `settings.agent.smartToolDiet` (Standard `true`).
- **Batch-`read_file` + parallele Lese-Tools (`src/core/tools/read_file.ts`, `src/core/agent.ts`):**
  `read_file` unterstützt jetzt `files: [{ path, start_line?, end_line?, symbol? }, …]` (bis zu 5 Dateien parallel in einer Runde, abwärtskompatibel zu `path`, Schema bleibt unter dem W33-Limit von 16.950 Bytes). Ruft das Modell ≥ 2 zustandslose Lese-Tools (`list_files`, `grep`, `outline`, `search_docs`, `use_skill`, lesendes `find_symbol`) in einer Runde auf, laufen sie parallel per `Promise.all` bei exakt gleicher Ergebnis-Reihenfolge.
- **Deterministischer Scout vor Runde 1 (`src/core/context/scout.ts`, `src/core/context/repomap.ts`, `src/core/agent.ts`):**
  Sucht vor Runde 1 ohne LLM-Aufruf per `RepoMap` nach passenden Dateien/Symbolen zur Nutzer-Anfrage (nur wenn nicht schon Dateien angehängt/erwähnt wurden) und legt Top-4-Treffer kompakt als `[Harness] Scout – passende Stellen` in den `runContext` (nie in den Systemprompt → KV-Cache unberührt). Abschaltbar über `settings.agent.scout` (Standard `true`).
- **Lauf-Röntgen / Run X-Ray (`src/core/telemetry.ts`, `src/core/types.ts`, `src/core/agent.ts`, `src/renderer/src/state/store.ts`, `src/renderer/src/components/ChatView.tsx`, `src/renderer/src/styles/app.css`):**
  Misst je Lauf `totalMs`, `prefillMs`, `thinkingMs`, `outputMs`, `toolsMs`, `verifyMs`, `rounds`, `toolCalls`, `cacheHitPct`, `toolsOffered`, `scoutFiles` und zeigt eine dezente, aufklappbare Zeile samt proportionalem Zeitbalken unter der `DoneCard`.
- **Tests:** `test/w60-speed-and-xray.test.ts` (8 Tests) + `test/w33-werkzeugliste.test.ts` (3 Tests). Geprüft: `npm run typecheck`, `vitest`, `npm run build` – grün.

## Welle 59 – Skalierbare Seitenleisten, Panels & Eingabefeld + Harness-Code-Doku (`master`)
- **Skalierbare Seitenleisten, Panels & Textbox (`src/renderer/src/lib/resize.ts`, `Sidebar.tsx`, `Composer.tsx`, `PreviewPane.tsx`, `SidePanels.tsx`, `App.tsx`, `styles/app.css`):**
  Linke Seitenleiste (180–560 px; ganz nach links ziehen < 120 px klappt ein, im eingeklappten Zustand nach rechts ziehen klappt auf), rechte Datei-Vorschau (260–900 px), rechte Slide-In-Panels (Terminal/Web/Dateien/Änderungen, 280–960 px) sowie das Eingabefeld (Höhe 40–480 px am oberen Rand, Breite 480–1400 px am linken/rechten Rand) lassen sich flüssig per Pointer-Capture ziehen. Doppelklick auf jeden Griff setzt die Größe weich per GSAP (`power3.out`, beachtet `animOn()`) zurück; kurzes GSAP-Einrast-Feedback beim Loslassen.
- **Update- & Backup-sichere Speicherung (`src/core/types.ts`, `src/renderer/src/state/store.ts`):**
  Alle selbst gewählten Größen liegen in `settings.ui.panelSizes` (`%APPDATA%\Forge\settings.json`, zusätzlich in `localStorage` gecacht) und bleiben bei Updates, Dual-Boot und ZIP-Datensicherung erhalten.
- **Vollständige Harness-Code-Doku für `search_docs` (`docs/harness/00-uebersicht.md` .. `09-aendern-rezepte.md`):**
  10 kompakte, BM25-optimierte Referenzdateien als lokale Wissensquelle für lokale LLMs.
- **Tests:** `test/resize-panels.test.ts` (4 Tests). Geprüft: `npm run typecheck`, `npx vitest run test/resize-panels.test.ts`, `npm run build` – grün.

## Welle 58 – Leerer Chat-Titel auf dem PC fixed (`master`)
- **Ursache:** `TitleReveal` verbirgt den Titel während der Wisch-Animation (`.tr-new` per `clip-path: inset(0 100% 0 0)`,
  `.tr-ch` per `opacity: 0`). Läuft die GSAP-Timeline fest (Fenster versteckt/minimiert, rAF gedrosselt, GSAP pausiert),
  feuert `onComplete` nie – der Titel bleibt für immer unsichtbar („leerer Titel“ im Workspace-Chat auf dem PC,
  obwohl die Sitzungsdaten den Titel hatten).
- **Fix (`src/renderer/src/components/TitleReveal.tsx`):** Sicherheitsnetz-Fallback – nach `REVEAL_TOTAL_S + 0.35 s`
  (~1,27 s) erzwingt `setRun(null)`, damit der Titel immer als normaler Text sichtbar ist; zusätzlich Checks
  `revealAllowed()` im Timeline-Effekt (verstecktes Fenster = nicht animieren, sofort zeigen).
- **Geprüft:** `npx vitest run test/welle26b-reveal.test.tsx` (11 grün), Typecheck grün, Voll-verify grün. Steht auf `master`/`origin/master`; Wackler gemeldet: `w19-pruefer` (Python) rot nur unter Volllast.

## Welle 57 – verify gegen Ausgangsstand (Baseline) & Lernqualitaet (`forge`)
- **Prüfbefehl gegen Ausgangsstand (`src/core/verify/baseline.ts`, `scripts/verify-baseline.mjs`, `npm run test:verify`):**
  verify ist nur rot, wenn ein Test NEU rot ist (Vergleich mit der Baseline je Projekt+Commit+Plattform, Cache
  `.forge/tmp/verify-baseline.json`). Bekannt rote Tests (`test/bekannt-rot-win32.json`) machen verify nicht mehr rot und werden
  nicht repariert, solange der Auftrag es nicht verlangt. Wackelige Tests (mal rot, mal grün bei gleichem Code) werden in der
  Historie gemerkt und gemeldet statt „repariert“. Tests: `test/w57-verify-baseline.test.ts` (12).
- **Feste Projektregeln in `FORGE.md` (liest Forge bei jedem Auftrag):** Abschnitt „## Prüfen“ (nur NEU rot,
  während der Arbeit nur Tests der geänderten Dateien, fremde Fehlschläge melden und weitermachen, Wackler nicht reparieren,
  max. 2 Versuche pro Fehler) und „## Umfang“ (nur Auftrag ändern, bei >3 Dateien erst Plan nennen).
- **Lernqualitaet (`src/core/memory/learn.ts`, `reflection-learn.ts`, `own-test-learn.ts`):**
  `isFormulatedRule` als Sprach-Gate – Gelerntes nur als deutsch formulierter Regel-Satz (deutsche Funktionswörter, keine
  englischen Denk-Marker the/but/actually/wait …, keine Messzeilen „exit in …“, keine ⎯-Trennlinien; echte Fehlerzeilen taugen).
  Reflexions-Titel = der Fehler selbst, sonst „Fehler: Ursache war …“ (nie „exit in 1428ms: …“). `ownTestThought` übernimmt
  reasoning-Sätze nur, wenn sie deutsch formuliert sind. Tests: `test/w57-lernqualitaet.test.ts` (7).
- **Smooth-Stream-Pacer wieder wirksam (`src/renderer/src/state/store.ts`):** Der W56-Nebeneffekt
  `if (applyPendingTokens()) void 0` im Token-Case hob den Pacer aus – entfernt; `w50-smooth-streaming` +
  `w55-butter-smooth-streaming` wieder 8/8 grün.
- **Geprüft:** `typecheck`, `test:verify` (37 rot, alle bekannte Baseline), `build` – grün.

## Welle 56 – Chat-Titel darf nach dem ersten Lauf nachgeholt werden (`forge`)
- **Vollsuite-Baseline:** `master` ist unter Windows bei 4268/4296 Tests (31 rote Dateien – alle Plattform-/Timing-Tests:
  Linux-Befehle wie `rm`/`cp`/`python3`, Timeouts, CRLF). `forge` hat dieselben 31 plus `welle18c-projekte-e2e` (flaky,
  allein 3/3 grün). Keine Regression durch Welle 56.
- **Nachschlag-Schalter `modelTitleRetry` (`src/core/types.ts`, `src/core/agent.ts`, `src/main/runs.ts`):**
  Der Titel-Handschlag (Welle 42) galt nur im ERSTEN Lauf eines Chats – sendet der Nutzer „Hallo“ oder kommt der aussagekräftige
  Titel erst später, blieb der schwache Titel für immer stehen. `runOptionsFor` setzt jetzt `modelTitleRetry`, solange der Chat-Titel
  aussagekräftig fehlt (`titleWeak`: Platzhalter/schwach, nicht umbenannt, nicht schon vom Modell); der Agent-Kern lässt die
  feste Titel-Regel dann auch in späteren Läufen zu.
- **Schwache Modell-Titel beenden den Nachschlag nicht (`src/main/sessions.ts`):**
  `applyModelTitle` lehnt Titel, die `isWeakTitle` sind, ab (`titleSource` bleibt ungesetzt) – ein späterer Lauf darf erneut liefern.
- **Titel-Regel präzisiert (`src/core/title-tag.ts`):**
  `TITLE_RULE` nimmt das Thema aus der ersten aussagekräftigen Nutzer-Nachricht im Verlauf (Gruß/„Test“ ohne Thema → aktuelle
  Anfrage); nur wenn alles kein Thema hat, gibt es keinen Titel. Token `<titel>3–6 Wörter zum Thema</titel>` unverändert.
- **Tests:** `test/w56-titel-retry.test.ts` (6 Tests: `titleWeak`, Nachschlag über `startRun`, Agent-Kern mit/ohne Schalter via
  Mock-Server; ausschließlich erfundene Testdaten). Alle 17 Welle-42-Titeltests bleiben grün. Geprüft: `typecheck`, `vitest`, `build`.
- **Nachtrag:** Die temporäre Debug-Datei `test/probe.test.ts` (Suche nach dem Vite-Import-Fehler in `release-manifest.mjs`:
  CRLF-Dateien mit Shebang wurden von Vite nicht importiert – nur Probe-Test, keine Regression) wurde wieder entfernt;
  Typecheck ist damit wieder grün. Alle Commits der Welle liegen auf dem Branch `forge`.
- **Windows-Kompatibilität der Suite (Nebeneffekte, keine Wellen-Inhalte):** `scripts/release-manifest.mjs` und
  `release-versions.mjs` verloren den Shebang (Vite-Import-Fehler „Unexpected #!“ – unter Node/CI unbenutzt, dort als
  Skript gestartet); `test/sandbox.test.ts` nutzt `rmSync` statt `rm` (gibt es unter Windows nicht);
  `test/welle28-neuigkeiten.test.ts` findet `sh` auch ohne PATH (Git-for-Windows-`sh.exe`);
  `test/fork.test.ts` nutzt `ping` statt `sleep` unter cmd; `web_save` erkennt Systemordner auch bei
  Laufwerks-Auflösung (`/etc` → `C:\etc`); CRLF-Vergleiche normiert in `forge-json-verify`, `github`, `welle25-icons`.
  Damit weniger rote Dateien auf Windows – die restliche Baseline (Linux-only-/Timing-Tests) bleibt wie auf `master`.

## Welle 55 – Butterweiches 60/120-Hz-Streaming, laufende Aufträge in den Hintergrund & grep-Hänger-Fix (`gemini/butter-smooth-streaming`)
- **Kritischer Streaming-Bug behoben + echter 60/120-Hz-PLL-Pacer (`src/renderer/src/state/store.ts`, `src/renderer/src/lib/stream-blocks.ts`, `src/renderer/src/lib/background.ts`):**
  Ursache für das 4–6-Wörter-Aufpoppen gefunden: `chimeOnEvent` rief bei jedem einzelnen IPC-`token`-Event `getState()` auf, und `getState()` leerte über `applyPendingTokens()` heimlich den Token-Puffer ohne Listener-Benachrichtigung – dadurch sah `stepLiveTokens()` im `requestAnimationFrame` einen leeren Puffer und zeichnete erst alle 120–250 ms mehrwortige Blöcke auf einmal! `getState()` und unbeteiligte `set()`-Aufrufe fassen den Token-Puffer nicht mehr an; `StreamPacer` regelt über echte `dt`-Framezeit und geglättete Token-Geschwindigkeit (`estCps`) auf 1–2 Zeichen je 60/120-Hz-Frame (sowohl im Gedankenfluss als auch in der Antwort).
- **Sprungfreies Live-Markdown, offener Gedankenfluss & synchrones Mitscrollen (`src/renderer/src/components/Markdown.tsx`, `src/renderer/src/components/ChatView.tsx`, `src/renderer/src/styles/polish.css`, `src/renderer/src/styles/app.css`):**
  Ein einziger stabiler `.md.md-live`-Container statt wechselnder `<FrozenBlock>`/`<LiveTail>`-Knoten (verhindert Listen-Umnummerierung, Un-Freezing und Margin-Sprünge). `LiveAnswer` nutzt wieder synchrones `useLayoutEffect(onGrow)` (verhindert das 2-Frame-Auf-/Ab-Springen beim Zeilenumbruch). `Reasoning` klappt während des Live-Denkens automatisch auf (mit Live-Cursor und `tabular-nums`) und nach Beginn der Antwort wieder sauber zu.
- **Laufenden Auftrag direkt in den Hintergrund schieben (`src/renderer/src/components/Composer.tsx`, `src/renderer/src/state/store.ts`, `src/main/bg-tasks.ts`, `src/main/bg-tasks-wire.ts`):**
  Während ein Auftrag im Hauptchat läuft, steht direkt neben `■ Stop` jetzt der Knopf **`↘ Hintergrund`** (`moveActiveRunToBackground`) – übergibt den Auftrag samt bisherigem Sitzungs-Verlauf nahtlos an `bgTaskManager` und macht den Hauptchat sofort frei.
- **`grep`-Hänger in großen/ignorierten Ordnern behoben (`src/core/tools/grep.ts`):**
  Explizite Unterpfade (z. B. `.forge/tmp/ausgabe`) setzen `--no-ignore-vcs`, `max_results` beendet `rg` sofort ohne Pipe-Warten, ein `rg`-Timeout fällt nicht mehr in den langsamen JS-Scan zurück, und der JS-Fallback prüft `signal.aborted` + 12 s / 15.000-Dateien-Limit.
- **Tests:** `test/w55-butter-smooth-streaming.test.tsx` + aktualisiertes `test/w50-smooth-streaming.test.tsx`.

## Welle 54 – Bilder direkt aus der Android-App hochladen (`gemini/mobile-image-upload`)
- **Fernzugriff-Freigabe (`src/main/remote.ts`, `mobile/src/lib/types.ts`):**
  `IPC.ATTACH_VISION` und `IPC.ATTACH_SAVE_IMAGE` in `ALLOWED_CALLS` freigegeben (speichert nur geprüfte Bilder unter `<dataDir>/attachments`, kein Zugriff auf beliebige Host-Pfade; WebSocket-Limit `MAX_MSG_BYTES` auf 16 MB angehoben).
- **Bild-Auswahl, Verkleinerung & Vorschau in der App (`mobile/src/lib/image-upload.ts`, `mobile/src/screens/Chat.tsx`, `mobile/src/state/store.ts`, `mobile/src/components/Icon.tsx`, `mobile/src/styles/app.css`):**
  Neuer Bild-Knopf im Eingabefeld (öffnet Galerie/Kamera, Mehrfachauswahl bis 8 Bilder, zusätzlich Einfügen aus der Zwischenablage). Große Handy-Fotos (> 1600 px) werden vor dem Upload lokal per Canvas verkleinert; Vorschaustreifen mit Lade-Indikator und `×`-Entfernen über dem Eingabefeld. Bilder lassen sich mit oder ohne Text senden (auch während eines laufenden Auftrags über `RUN_STEER`).
- **Tests:** `mobile/test/welle54-bilder.test.ts` (ausschließlich erfundene Testdaten). Geprüft: PC `typecheck` + `build`, `mobile`-Tests und `mobile`-Build.

## Welle 53 – Hintergrund-Aufgaben mit Hauptchat-Vorrang und voll lesbare Zwischentexte (`gemini/bg-tasks-and-interim-text`)
- **Direkte Modell-Texte zwischen Tool-Calls nicht mehr abgedunkelt oder verschluckt (`src/renderer/src/components/ChatView.tsx`, `src/renderer/src/styles/app.css`):**
  `groupMessages` fasst nur noch stumme Tool-Züge (`!m.content.trim()`) in die vorherige Schrittgruppe zusammen. Sobald das Modell echten Text an den Benutzer schreibt (z. B. eine Handlungsaufforderung vor einem `read_output`), erscheint dieser als volle, reguläre Assistant-Antwort in voller Größe und Haupttextfarbe (`color: var(--text)`, `font-size: 1em`, `line-height: 1.6`) statt abgedunkelt/geschrumpft in `.step-note-text` oder gekürzt in `.step-note-mini`.
- **Hintergrund-Aufgaben wie bei Claude Code (`src/main/bg-tasks.ts`, `src/main/bg-tasks-wire.ts`, `src/main/gpu-slot.ts`, `src/core/agent.ts`):**
  Aufgaben lassen sich per `/bg <Aufgabe>` (Aliasse `/hintergrund`, `/background`) oder Knopf `⚙ Hintergrund` am Eingabefeld starten, sodass der Hauptchat sofort frei bleibt. Bei Git-Projekten arbeitet die Hintergrund-Aufgabe automatisch im isolierten Worktree-Sandkasten (`beginSandboxRun`, Diff/Übernehmen/Verwerfen über das bestehende `ChangesButton`/`ChangesPanel`). Über `RunOptions.beforeLlmCall` und `GPU_PRIORITY.Hintergrund = 25` (< `Auftrag = 50`) belegt sie die GPU nur für einzelne LLM-Runden, gibt sie für Tool-Aufrufe (Builds, Tests, Web-Suche) sofort wieder frei und pausiert automatisch („Pausiert – Hauptchat hat Vorrang“), sobald im Hauptchat gesendet wird.
- **UI & IPC (`src/core/ipc-channels.ts`, `src/preload/api.ts`, `src/preload/index.ts`, `src/renderer/src/state/store.ts`, `src/renderer/src/components/BgTasksBar.tsx`, `src/renderer/src/components/Composer.tsx`):**
  Kompakte, aufklappbare Hintergrund-Leiste (`BgTasksBar`) im Chat mit Live-Schritt, Stopp, Diff/Übernehmen, „Ins Gespräch“ und `×`.
- **Tests:** `test/w53-bg-tasks-and-interim.test.tsx` (ausschließlich erfundene Testdaten). Geprüft: `typecheck`, `w53-bg-tasks-and-interim`, `w7-ui`, `gpu-slot`, `build` sowie `mobile`-Tests und `mobile`-Build.

## Welle 52 – Prüfer-Hinweis schließbar und nicht mehr dauerhaft am Chat-Ende (`gemini/dismissable-pruefer-banner`)
- **Weg-x-barer Hinweis (PC & App: `src/renderer/src/components/PrueferCard.tsx`, `mobile/src/components/PrueferCard.tsx`):**
  Reine Prüfer-Hinweise ohne Vertrauensbericht (`phase === 'fehler'`, z. B. „Unabhängige Prüfung: Unterbrochen …“, sowie `phase === 'fertig'` ohne `report`) erhalten einen `×`-Schließen-Knopf und verschwinden nach Klick dauerhaft (in `localStorage` gemerkt, ohne störenden „wieder anzeigen“-Link).
- **Automatisches Ausblenden & Aufräumen (`src/renderer/src/components/ChatView.tsx`, `mobile/src/screens/Chat.tsx`, `src/main/pruefer-flow.ts`):**
  Sobald im Chat ein neuer Auftrag läuft oder nach dem Hinweis abgeschlossen wurde (`isStalePrueferNotice`), klebt der alte Fehler-/Unterbrochen-Hinweis nicht mehr am unteren Rand nach jeder neuen Ausgabe. `PrueferManager.onRunEnd` entfernt veraltete `fehler`-/`fertig`-ohne-Bericht-Dateien zusätzlich automatisch von der Platte.
- **Tests:** `test/w52-pruefer-notice.test.tsx` (ausschließlich erfundene Testdaten). Geprüft: `typecheck`, `w52-pruefer-notice`, `w19-schiedsrichter`, `build` sowie `mobile`-Tests und `mobile`-Build.

## Welle 51 – Intelligente Web-Recherche und Fehler-Auto-Suche (`gemini/smart-web-research`)
- **Cleveres `web_search` (`src/core/tools/web_search.ts`):**
  Automatische Sprachwahl (`searchLanguageFor`, gesteuert über `web.searchLang: 'auto' | 'de-DE' | 'all'`, Standard `'auto'`): technische Code-/API-/Fehlermeldungen suchen sprachübergreifend (`language=all` für englische Dokus und GitHub-Issues), deutsche Alltagsfragen weiter auf `de-DE`. Optionales `fetch_top` (`1..2`) liest die besten 1–2 Treffer-Seiten direkt in derselben Runde mit (auf 4.000 Zeichen/Seite gekürzt, ≤ 10 s Timeout, Fehler werden still übersprungen).
- **Leise Fehler-Auto-Recherche & Kontext-Anstoß (`src/core/verify/web-assist.ts`, `src/core/agent.ts`):**
  Scheitert `verify` mit einem API-/Import-/Versionsfehler (z. B. `TS2305`, `TS2307`, `TS2339`, `has no exported member`, `ModuleNotFoundError`, `CMake Error`) oder bleibt zweimal in Folge rot, schlägt Forge leise über das lokale SearXNG nach (bereinigt um lokale Pfade/Zeilennummern, ergänzt um Paketversionen aus `package.json`/`pyproject.toml`, max. 3,5 s, dedupliziert, nie fatal) und legt dem Modell 2–3 kompakte Treffer als `[Harness] Web-Hinweis zum Fehler` bei. Bei Fragen zu externen Bibliotheken/Versionen/Dokus gibt `researchContextHint` zudem einen einzeiligen Anstoß im `runContext` (Systemprompt bleibt byte-stabil → KV-Cache bleibt vollständig erhalten). Im Schnell-Profil (`autoLearnStrict`) und bei normalen Läufen ohne Fehler entsteht 0 Overhead.
- **Einstellungen & optionales `web_search` ohne Rückfrage (`src/core/types.ts`, `src/core/agent.ts`, `src/renderer/src/components/SettingsDialog.tsx`):**
  Unter Einstellungen → Internet: Auswahl `Suchsprache (web_search)`, Schalter `web.autoErrorResearch` (Standard an) und `web.allowSearchNoAsk` (Standard aus; erlaubt `web_search` in `manual`/`accept_edits` ohne Rückfrage, während `web_fetch` weiter nachfragt).
- **Tests:** `test/w51-smart-web-research.test.ts` (ausschließlich erfundene Testdaten). Geprüft: `typecheck`, `w51-smart-web-research`, `web`, `agent`, `w33-werkzeugliste`, `w19-schiedsrichter`, `welle28-neuigkeiten`, `build` sowie `mobile`-Tests und `mobile`-Build.

## Welle 50 – Flüssiges, iGPU-freundliches Text-Streaming (`gemini/smooth-streaming`)
- **Inkrementelles Live-Markdown & Block-Einfrieren (`src/renderer/src/lib/stream-blocks.ts`, `src/renderer/src/lib/markdown.ts`, `src/renderer/src/components/Markdown.tsx`):**
  `splitLiveMarkdownBlocks` zerlegt wachsende Antworten sicher an Blockgrenzen (nie innerhalb offener Code-Zäune, Listen, Zitate oder Tabellen) in
  eingefrorene Blöcke (`<FrozenBlock>` mit `React.memo`, `renderMarkdownCached` inkl. klickbarer Dateipfade und CSS `contain: content`) sowie einen kurzen
  offenen Rest (`<LiveTail>` mit schnellem `renderMarkdownLiveTail` ohne teure Pfad-RegExes). Fertige Absätze/Codeblöcke bleiben im DOM unverändert
  (minimaler Zeichenbereich für die iGPU, dGPU bleibt über `winIgpu` weiterhin komplett frei fürs Modell).
- **Adaptiver Smooth-Stream-Pacer & Takt-Entkopplung (`src/renderer/src/state/store.ts`, `src/renderer/src/components/ChatView.tsx`):**
  `stepLiveTokens` gibt gepufferte Tokens im `requestAnimationFrame`-Takt proportional frei (`smoothStepChars`, UTF-16-Surrogate-sicher über
  `sliceSafeUtf16`), sodass auch stoßweise Token-Bursts ruhig und gleichmäßig fließen; `updateTps` funkt nicht mehr per 250-ms-`setInterval` mit
  `applyPendingTokens()` dazwischen, sondern läuft im selben Frame-Commit mit. `LiveAnswer` nutzt `useEffect` statt synchronem `useLayoutEffect`.
- **Optische Glättung & Umschaltbarkeit (`src/core/types.ts`, `src/renderer/src/styles/polish.css`, `src/renderer/src/components/SettingsDialog.tsx`):**
  Schreib-Cursor (`▍`, auch innerhalb offener Codeblöcke) + kurzes 75-ms-Einblenden am Live-Rest (respektiert `prefers-reduced-motion`).
  Eigener Schalter `ui.smoothStreaming` („Flüssiges Text-Streaming“, Standard an) unter Einstellungen → Darstellung; `winIgpu` bleibt unverändert.
- **Tests:** `test/w50-smooth-streaming.test.tsx` (5 Tests, ausschließlich erfundene Testdaten). Geprüft: `typecheck`, `w50-smooth-streaming`,
  `w47-langer-chat-perf`, `welle28-neuigkeiten`, `build` sowie `mobile`-Tests und `mobile`-Build grün.

## Welle 49 – Nachrichten zurückziehen, bearbeiten, Rückgängig senden (fertig)
- IPC `run:steer-cancel`, `run:steer-edit` (steer state `cancelled`, erneutes `pending` mit neuem Text), `run:edit-message` (`stopSessionRuns` + `editRunMessage` in `rewind.ts`, nie vor die Start-Nachricht, `notStored` bei wartendem Lauf); alle in ALLOWED_CALLS.
- PC: ✎/✕ in `SteerList`, „Bearbeiten“ während des Laufs mit `RunEditBox` (Dateien zurücksetzen standardmäßig aus), Toast „Gesendet. Rückgängig“ 5 s. App: ✎/✕, „Bearbeiten“ im laufenden Auftrag (`composerInsert`).
- Grenzen: Anhänge kommen nicht ins Eingabefeld zurück; mockApi kennt die neuen Kanäle nicht. SPEC „Falsch gesendet? Korrigieren“.
- CI: Android-Build installiert jetzt auch die PC-Abhängigkeiten (`npm ci --ignore-scripts` im Wurzelordner, ohne Electron-Download) – geteilter Code (Typen aus `src/core`, Test auf `src/main/remote`) brach sonst den App-Build.
- Tests: `welle49-korrigieren-main` (8), `-ui` (9), `mobile/test/welle49-korrigieren` (5).

## Welle 48 – MCP-Client & Bridge, Headless-Browser-Check, Symbol-Lesen & Git-Diff (`gemini/mcp-browser-tools`)
- **MCP-Client & Bridge ohne KV-Cache-Aufblähung (`src/core/mcp/client.ts`, `src/core/mcp/manager.ts`, `src/core/tools/mcp.ts`,
  `src/main/mcp-wire.ts`, `src/renderer/src/components/McpSettings.tsx`):** Vollständiger JSON-RPC-2.0-MCP-Client ohne Fremdabhängigkeiten für
  `stdio` (Newline-JSON + `Content-Length`, Windows-`.cmd`-Shims, `roots/list`, `ping`, sauberes Beenden + 10-Minuten-Leerlauf-Stopp) und
  Streamable `http` (`POST` JSON + `text/event-stream`/SSE + `Mcp-Session-Id`). Statt externe MCP-Schemas in `ALL_TOOLS` zu kippen, hängt
  genau ein stabiles `mcp`-Werkzeug hinten an (`list` | `call` | `read_resource`), wird ohne aktive Server gar nicht erst mitgeschickt (0 Tokens)
  und legt die kompakte Server-/Tool-Übersicht nur in den `runContext` (Systemprompt bleibt byte-stabil). Im `plan`-Modus sind `list`,
  `read_resource` sowie `readOnly`-Server erlaubt. Neuer Reiter „MCP“ in den Einstellungen mit Live-„Verbindung testen“ (`IPC.MCP_TEST`, nur lokal).
- **Headless-Browser-Inspektor (`src/core/tools/browser_check.ts`, `src/main/browser-check.ts`):** `browser_check` öffnet `http(s)://`-URLs oder
  Projekt-HTML-Dateien (`path`, aufgelöst über `resolveInCwd`; rohes `file://` in `url` ist gesperrt) in einem versteckten, isolierten
  `BrowserWindow` (`sandbox: true`, flüchtige Session-Partition) und liefert Konsolen-/Laufzeitfehler, kaputte Netzwerk-Requests (HTTP ≥ 400),
  Layout-/0px-`<canvas>`-Diagnose, CSS-Selektor-Prüfung, optional `eval` (`callKind === 'exec'`, im `plan`-Modus gesperrt) sowie Screenshots nach
  `.forge/tmp/`. Schalter `agent.browserCheck` (Standard an).
- **Symbol-Lesen & Git-Arbeitsbaum ohne Shell (`src/core/context/symbol-range.ts`, `src/core/git/working-tree.ts`, `src/core/tools/read_file.ts`,
  `src/core/agent.ts`):** `read_file` akzeptiert `symbol="Name"` bzw. `Klasse.methode` / `Klasse::methode` (exakter Start..Ende-Block über
  Klammer-/Kommentar-/String-Scanner für TS/JS/C/C++/Rust/Go und Einrückungs-Scanner für Python) sowie `git_diff=true` (inkl. neuer `??`-Dateien,
  auch im `plan`-/`manual`-Modus ohne Shell-Freigabe). Zusätzlich nennt `runContext` uncommittete Dateien in einer Zeile (`gitWorkingTreeNote`).
- **Risiko-basierter Prüfer-Auslöser & `<titel>`-Härtung (`src/main/pruefer-flow.ts`, `src/main/runs.ts`, `src/core/agent.ts`):** Reine Doku-/CSS-Änderungen
  ohne Code-Datei (`< 3` Etappen) lösen keinen Blind-Tester aus; Projekte ohne echten Prüfbefehl (`VERIFY NEUTRAL` ohne aktive Prüftests) werden
  hingegen schon ab 1 geänderten Code-Datei abgesichert. Sendet das Modell auf einen Gruß nur `<titel>…</titel>`, entfällt der unnötige Zweitversuch;
  `sysParts` erfasst `Direkter Stil`, `Modell-Titel`, `MCP` und `Browser`. Handbuch `docs/llm/werkzeuge.md` aktualisiert.
- **Nur lokal (Regel 5, von Claude ergänzt):** `src/core/local-url.ts` – `browser_check` nimmt nur localhost/Heimnetz-URLs, das Prüffenster blockiert alle externen Anfragen (CDN usw., als BLOCKIERT gemeldet), MCP-HTTP nur lokal. Test `test/w48-lokal-only.test.ts`; `set-mcp` in der Funktionen-Seite.
- **Tests:** `test/w48-mcp-browser-tools.test.ts` (9 Tests, ausschließlich erfundene Testdaten). Geprüft auf aktuellem `origin/master` (Welle 44):
  `typecheck`, `build`, `w48-mcp-browser-tools`, `w33-werkzeugliste`, `forge-json-verify`, `welle43-pruefbefehl`, `welle42-modelltitel`,
  `welle28-neuigkeiten` sowie `mobile`-Tests grün.
- **Härtung & App-Parität (aus Geminis Ideenliste, von Claude gebaut):** `engine.ts` `effectiveCacheRamMiB` (llama-server-Standard `--cache-ram` 8192 MiB bei fehlendem Flag; Schalter `agent.ramCacheDefault`), `slotKnownCold` nur bei 'evicts'; `Session.promptFlags` hält „Direkter Stil“/„Modell-Titel“ je Chat fest (`agent.chatPromptFreeze`); Integrationstest Chat-Cache A→B→A + Beenden (`test/w48b-runs.test.ts`); App: `model_title` live, Chip Profil/Aufwand (`mobile/src/lib/tune.ts`).
- **Sandkasten-Lauf (`agent.sandbox`, Standard aus):** `src/core/git/sandbox.ts`, `src/main/sandbox.ts`; git worktree unter `<daten>/worktrees/<runId>` inkl. uncommitteter Änderungen, Übernehmen (git apply bzw. merge-file je Datei, Konflikte markiert, Staging unberührt) / Verwerfen in der Änderungsansicht, Aufräumen beim Start. Systemprompt byte-stabil (`promptCwd`, `runNote`). Grenzen: absolute Pfade in Shell-Befehlen umgehen ihn; App kann noch nicht übernehmen.

## Welle 47 – Lange Chats flüssig, Etappen-Karten, „Jetzt senden“ (fertig)
- Render: Token-Bündelung je Frame (`store.ts` flushLiveTokens), memoisierte Zeilen (`ChatView.tsx`), letzte 150 Zeilen + „Ältere Nachrichten anzeigen“, Markdown-Cache (`lib/markdown.ts`). Gemessen (happy-dom, 2000 Nachrichten): Token 182 ms → 1,1 ms, Öffnen 1747 → 556 ms.
- Etappen-Karten: `src/core/stage-cards.ts` (aus gespeicherten Nachrichten, nichts im Prompt), Karte nach jeder Etappe + Pille; App `StageCardView`.
- „Jetzt senden“: `ForgeAgent.interrupt` bricht nur die laufende Modellanfrage ab, Teiltext bleibt markiert (`HARNESS_INTERRUPTED_NOTE`, KV-Präfix bleibt), IPC `run:steer-now` (auch Fernzugriff), Knopf PC + App, Umschalt+Strg+Enter. SPEC 3.18.
- CI-Fix: `stage-cards.ts` ohne Import aus `types.ts` (zog zod in den App-Build, Android-CI rot).
- Android-CI baut jetzt auch bei Änderungen in `src/core/**` und `src/renderer/src/lib/**` (geteilter Code der App).
- Neu dev-Abhängigkeit `happy-dom` 21.0.4 (für Perf-Tests) → `npm install` nötig.
- Offen: Main-Prozess schreibt die ganze Sitzungsdatei je Nachricht neu (`appendMessages`), bei Riesen-Chats 10–30 ms je Nachricht.
- Tests: `w47-langer-chat-perf`, `w47-etappen-karten`, `welle47-jetzt-senden(-main)`. tsc, vitest (bekannte 6 rot), build + mobile build grün.

## Welle 46 – Abgleich PC/App (fertig)
- `runs.ts` `startRunRemote`: RUN_START aus der App bei laufendem Auftrag im selben Chat = steer statt zweitem Auftrag; `abortRun` → `{ok,status}`, wartender Auftrag sendet `done/aborted`; nach Benutzer-Stopp verfallen offene Steuer-Nachrichten (`steer` state `dropped`).
- App/PC: `liveRunFor` – laufender vor wartendem Auftrag; App-Stopp erst nach PC-Bestätigung, sonst Nachstopp/Neuladen.
- Offener Verdacht: PC-Fenster rendert in sehr langen Chats (1600+ Nachrichten) bei jedem Token alles neu → Anzeige hängt hinterher. Noch nicht gemessen.
- Tests: `test/sync-pc-app.test.ts` (4), `mobile/test/sync-pc-app.test.ts` (8), `welle14-ui` erweitert. tsc, vitest (bekannte 6 rot), build + mobile build grün. smoke/dist offen (Windows/llama-swap).
- Gegenprobe lokaler Claude (Windows): gleiche Ursache (Steuer-Nachricht → Folgeauftrag nach Stopp) bestätigt; sein Regressionstest in `test/welle14-runs.test.ts` übernommen, Test-cwd unter Windows korrigiert (lief dort nie).
- Hinweis: Geminis MCP-Zweig `gemini/mcp-browser-tools` ist Welle 48.

## Welle 45 – App: Etappen-Anzeige live und korrekt (fertig)
- Ursache: Snapshot nach Neuverbindung enthielt keine Etappen; Anzeige blieb nach Lauf-Ende ohne Zeitlimit stehen.
- `src/main/remote.ts`: merkt Etappen + Notizblock je laufendem Run, im Snapshot enthalten, bei done/error entfernt.
- `mobile/src/lib/stages.ts` (stageView/endStages/mergeSnapshotStages), Reducer `tasksEnded`, `resyncOnResume()` bei App-Rückkehr.
- Ende: 4 s „Alle Etappen fertig“ bzw. „Etappen beendet – x/n erledigt“, dann weg.
- Tests: `mobile/test/etappen-sync.test.ts` (11), `test/remote-server.test.ts` (+1). tsc, vitest (bekannte 6 rot), build + mobile build grün.

## Welle 44 – Oberfläche feiner (Politur)
- `src/renderer/src/styles/polish.css` (nach app.css): Tokens (Radien, Schatten, Fokus, `--text-3`, `--sb-w` 244px), `--text-2` #989ba6 (AA),
  Fokus-Ringe, Scrollleisten, Toasts über dem Composer, einheitliche Menüs + Einblenden, Titelleiste schmal (≤960px), Wissensgraph-Kopf.
  Fehler: globale textarea-Regel traf den Composer (Stichwort-Markierung unsichtbar); Settings-Tab-Markierung (Effekt hängt jetzt an `open`).
  Offen: Toast kann bei 1100×750 „Speichern“ im Dialog verdecken; Heatmap auf der Startkarte noch altes Blau.
## Welle 43 – Prüfbefehl ohne Rätselraten
- `verifyCandidates` (detect.ts, Rangfolge build.bat/.cmd > .ps1 > .sln > gradlew | build.sh > gradlew, meson, tsc, g++), CMake neu
  `cmake -S . -B build && cmake --build build`. Karte `VerifyPromptCard.tsx` (Übernehmen schreibt forge.json, gilt im Lauf), Werkzeug
  `propose_verify` + Ereignis `verify_proposal`, forge.json nur mit „verify“ → Karte statt Datei. Entscheidung je Projekt
  (`verify-prompts.json`, `src/core/verify/verify-choice.ts`), Hinweis max. 1× je Sitzung, „ohne Prüfbefehl“ eigener statischer Satz.
  Einstellungen `VerifySettings.tsx` (IPC `verify:info`). Handbuch docs/llm aktualisiert. Test `test/welle43-pruefbefehl.test.ts`.
  Mobil: nur „Nie fragen“, keine Modell-Vorschläge.
- Regel 1b in CLAUDE.md: Wellen-Nummern und Gemini-Zweige.
- Geprüft (43+44 zusammen): typecheck, build grün; vitest 2568 grün, 6 rot = bekannte Umgebungs-Tests. Offen: `npm run smoke` + `npm run dist`,
  Karte/Einstellungen in der echten App ansehen.

## Welle 42 – Chat-Titel vom Modell (Handschlag) + Ursache „Titel ändert sich nicht“
- Ursache: Regel-Titel nur solange „Neue Unterhaltung“ und nur aus der ersten Nachricht → „Hallo“/„Test“ blieb für immer; die Titelleiste
  zeigte den Chat-Titel gar nicht. Fix: `isWeakTitle` (title.ts), schwache Auto-Titel werden ersetzt; Titelleiste mit GSAP-Wisch (`ChatTitle`).
- Modell-Titel: statische Regel `TITLE_RULE` (`src/core/title-tag.ts`, Platzhalter `{{titleRule}}`), `<titel>…</titel>` in der ersten Antwort,
  Stream-Filter (auch geteilt/im Denken), gespeichert sauber + `ChatMessage.titleTag`, beim Senden an derselben Stelle wieder eingesetzt
  (Präfix byte-gleich). `applyModelTitle` (sessions.ts, `titleSource='model'`, nie bei umbenannten). Schalter `ui.modelTitle` (Standard an).
- Test `test/welle42-modelltitel.test.ts`. Geprüft: typecheck, build grün; vitest 2559 grün, 6 rot = bekannte Umgebungs-Tests.
  Offen: `npm run smoke` mit echtem Modell (hält Qwen sich an das Tag?).

## Welle 41 – Rechtsklick-Menü für Dateien im Chat
- Ein `FileContextMenu` + `useFileContextMenu` (in App.tsx), Stellen markieren nur `data-file-path` (+ `data-run-id`): Tool-Karten, `.file-link`,
  Pfade/Inline-Code in Antworten (Existenz erst beim Rechtsklick), Geänderte Dateien, Änderungen-Panel, Dateien-Panel, Anhänge, Vorschau.
- Main: `src/main/file-menu.ts` (IPC `file:menuStat`/`file:menuAction`), Pfad-Wächter `src/core/file-guard.ts` (nur Projektordner bzw.
  `<Daten>/attachments`, realpath gegen Symlinks, Windows ohne Groß/klein), nicht per Fernzugriff; ausführbare Dateien werden nur gezeigt.
- Test `test/w41-file-menu.test.tsx`. Geprüft: typecheck, build grün; vitest 2542 grün, 6 rot = bekannte Umgebungs-Tests. In der echten App
  noch nicht gesehen.

## Welle 40 – Denk-Aufwand im Chat wählen (Menü am Modell-Chip)
- `src/core/effort.ts` (Reihenfolge Lauf > Chat-Wahl > festgelegt > Einstellung), `Session.effortPick`, `applyChatEffort` übernimmt die
  ausdrückliche Wahl als neuen Pin; „Aus“ = Denken aus bei gleicher Stufe (Präfix bleibt). Stufe `high` neu (Qwen 4; Qwen 3.8 gesperrt,
  sonst xhigh), alte Stufen senden unverändert. Menü in `TitleBar.tsx` mit GSAP (`lib/gsapfx.ts`), Tastatur, reduzierte Bewegung.
  Mobil: keine Auswahl (keine Modell-Ansicht). Test `test/w40-aufwand.test.tsx`. Optik in der echten App noch nicht gesehen.
- Geprüft: typecheck, build grün; vitest 2527 grün, 6 rot = bekannte Umgebungs-Tests.

## Welle 39 – Cache-Fresser (Gemini-Hinweise geprüft) + Eingabefeld-Komfort
- Geprüft: Auto-Prüfer läuft NICHT nach jedem Auftrag (nur ≥3 Etappen/Dateien) – aber ohne Slot-Save verdrängt er den Chat → `src/main/idle-gate.ts`:
  automatischer Prüfer erst nach 60 s Ruhe, pausiert bei Tippen/Senden (gpu-slot `gate`), Kosten ehrlich angezeigt.
- Lernen: Fremd-Prompt bei vollem Kontext (stimmte) → übersprungen; Auto-Lernen nur bei rot→grün/Korrektur/Wächter/Quellen (`learn.ts`, agent.ts).
- Komprimierte Ansicht persistent `<daten>/kv-ansichten/<id>.json` (`src/main/compressed-views.ts`), Schlüssel-Prüfung, Löschen mit dem Chat.
- Chat-Wechsel: `src/main/chat-slots.ts` (nur mit --slot-save-path, LRU 4, gleiches Modell, Selbstabschaltung < 80 % Treffer, Speichern beim
  Beenden ≤ 15 s), Schalter `agent.chatSlots`. NUR mit Attrappen getestet – Verdrahtung runs.ts/Beenden ohne automatischen Test.
- Doktor: Warnung bei supports_preserve_reasoning=false (Hybrid), Hinweis --chat-template-file, kein Export, YAML nie angefasst.
- Profil `agent.profile` gruendlich|schnell (+ je Chat, + je Lauf), Chip in `TitleBar.tsx`, `src/main/quality-profile.ts`. Test `test/w39-cache-killer.test.ts`.
- Eingabefeld: @-Erwähnung (gab es) + .gitignore (`src/core/gitignore.ts`), Symbole aus der Repo-Karte, Tab; Einfüge-Chip
  (`lib/pastechips.ts`, ab 25 Zeilen/2000 Zeichen, nur im Speicher); „Geänderte Dateien“ unter der Fertig-Karte mit Diff +
  Einzeldatei-Zurücksetzen (`backups.ts` fileCompare/restoreFile, IPC run:file-compare/run:restore-file, nicht per Fernzugriff).
  Test `test/qol-mention-paste-changes.test.tsx`.
- Geprüft: typecheck, build grün; vitest 2511 grün, 6 rot = bekannte Umgebungs-Tests. Offen: `npm run smoke` + `npm run dist` lokal.

## Welle 38b – Merge `gemini/harness-tools` (geprüft von Claude) + Schalter
- Review: old_text-Edits, Selbstheilung, Hash-Suche ±5, LSP-Umbenennen (Prüfer-Sperre, Plan-Modus über callKind), ripgrep mit Rückfall – ok.
- Neu: `agent.projectToolPath` (Standard an) → `setProjectToolPath` in `run_command.ts`, gesetzt je Lauf in `runs.ts`; aus = kein
  .venv/node_modules/.bin vorne in PATH (fremde Repos). Test in `test/w38-harness-tools.test.ts`.
- Geprüft: typecheck, build grün; vitest 2473 grün, 6 rot = bekannte Umgebungs-Tests.

## Welle 38 – Selbstheilende Edits, `old_text`, LSP-Umbenennung, `ripgrep` & Projekt-Toolchain (`gemini/harness-tools`)
- **Selbstheilung bei abgelehnten Edits (`src/core/tools/edit_file.ts`, `src/core/tools/multi_edit.ts`):** Wird `edit_file` oder
  `multi_edit` abgelehnt, weil die Datei noch nicht gelesen oder seit dem letzten Lesen extern verändert wurde, liefert die Fehlermeldung
  sofort den aktuellen ±10-Zeilen-Ausschnitt mit Zeilennummern und `hash(...)` mit und trägt die Datei in `ctx.readCache` ein – das Modell
  spart eine komplette `read_file`-Zwischenrunde und kann den Edit direkt wiederholen.
- **±5-Zeilen Fuzzy-Hash-Korrektur (`edit_file.ts`, `multi_edit.ts`, `preview.ts`):** Stimmt `expected_hash` nicht auf `start_line..end_line`,
  prüft Forge ein ±5-Zeilen-Fenster auf einen *eindeutigen* exakten Hash-Treffer gleicher Zeilenzahl und korrigiert Off-by-one-Verschiebungen
  automatisch (mehrdeutige oder weiter entfernte Stellen werden wie bisher abgelehnt).
- **Textbasiertes Suchen & Ersetzen (`old_text` → `new_content` in `edit_file`, `multi_edit`, `preview.ts`, `learn.ts`):** Beide Edit-Werkzeuge
  akzeptieren optional `old_text` statt `start_line`/`end_line`: erst exakter Treffer, sonst eindeutiger einrückungs- und
  Leerzeichen-toleranter Treffer mit automatischer Einrückungs-Anpassung von `new_content`. Werkzeugliste bleibt unter dem Budget (`<= 16700`).
- **Projektweite LSP-Umbenennung (`new_name` in `find_symbol`, `src/core/lsp/client.ts`, `src/core/lsp/manager.ts`, `src/core/agent.ts`,
  `src/core/tools/registry.ts`):** `textDocument/rename` (`WorkspaceEdit` über `changes` und `documentChanges`, UTF-16-Offsets + CRLF-Erhalt
  in `applyLspTextEdits`), Synchronisierung verwandter Projektdateien vor dem Aufruf, Sperre im `plan`-Modus (`callKind === 'write'`),
  Berechtigungsabfrage im `manual`-Modus, harter Schreibschutz für `.forge/pruefer/`, Rückgängig-Sicherungen (`prepareFileWrites`) und
  `file_changed`-Events für alle geänderten Dateien. Außerdem wartet `LspClient.stop()` kurz auf das Prozessende (behebt Windows-`EBUSY` beim
  Aufräumen temporärer Testordner).
- **`ripgrep`-Schnellpfad in `grep` (`src/core/tools/grep.ts`):** Nutzt `rg --json` (falls im `PATH`, inkl. `.cmd`-Shims unter Windows),
  beachtet `.gitignore` im Projekt (`--no-ignore-parent`), bricht nach `max_results` sofort ab, pflegt `readLedger.noteGrep` und fällt ohne
  `rg` oder bei JS-Lookaround-RegEx nahtlos auf den eingebauten Node-Scanner zurück.
- **Lokale Projekt-Toolchain automatisch im `PATH` (`src/core/tools/run_command.ts`, `src/core/tools/background.ts`):** `projectToolEnv`
  stellt vorhandene `.venv`/`venv` (`Scripts` unter Windows, `bin` unter Linux/macOS – auch nach `/etc/profile` in `bash -lc`) sowie
  `node_modules/.bin` (inkl. Projekt-Wurzel bei Aufrufen in Unterordnern) automatisch vor `PATH` und setzt `VIRTUAL_ENV`. Handbuch
  `docs/llm/werkzeuge.md` aktualisiert.
- **Tests:** `test/w38-harness-tools.test.ts` (10 Tests, ausschließlich erfundene Testdaten). Geprüft: `npm run typecheck` grün,
  `npm run build` grün, `w38-harness-tools`, `w33-werkzeugliste`, `w33-lsp`, `w33-multi-edit`, `tools`, `fixloop`, `welle14b-core`,
  `welle28-neuigkeiten` grün; Mobile-Tests grün.

## Welle 37 – Titel, Sortierung, Ordner→Projekt, Rechtsklick
- **Titel:** `src/core/title.ts` überspringt Füllsätze („Ich habe ein Problem.“), entfernt Einleitungen/Ordner-Phrasen, „X zu bauen“ → „X“;
  weiter ohne Modellaufruf, manuelle Titel bleiben. PC-Store übernimmt Titel aus der Liste (App-Erstnachricht).
- **Sortierung:** `lib/history.ts` neue/nicht gezogene Projekte oben, Chats neueste zuerst, Angepinntes oben; mobil nach neuestem Chat je Gruppe.
- **Ordner→Projekt:** `src/core/project-root.ts` (+ Kopie `mobile/src/lib/project-root.ts`, Gleichheits-Test), `createSession` ordnet
  Unterordner dem Projekt zu (`Session.project`), sonst neues Projekt oben; Schalter `ui.autoProject` (Standard an); `adoptFolder`.
- **Rechtsklick:** Chats + Projektkopf (Shift+F10/Kontextmenü-Taste), „In Projekt verschieben“, „Umbenennen“ (`ui.projectNames`),
  „Ordner im Explorer zeigen“. Test `test/qol-chats-projekte.test.tsx` (19). Offen: Projektnamen/Verschieben in der Handy-App; echte
  Mausklicks nur über E2E (lokal rot); projects.json weiter max. 20.
- Geprüft: typecheck, build grün; vitest 2462 grün, 6 rot = bekannte Umgebungs-Tests; mobile 177 grün.

## Welle 36 – Emojis, Relevanz für Wissen/Gedächtnis, Galaxie nicht mehr schwarz + Versionswahl + Prüfbefehl/Handbuch
- **Galaxie schwarz:** `frameloop='never'` solange das Modell (auch Nebenaufrufe/Vorwärmen) arbeitet → kein einziges Bild. Neu
  `src/renderer/src/lib/framegate.ts` (`galaxyFrameMode`): busy = `demand` + Standbild, FrameKick nach Moduswechsel, WebGL-Kontextverlust
  mit Meldung + „Neu aufbauen“. Test `test/galaxy-schwarz.test.ts`. In der echten App noch nicht gesehen (kein GPU hier).
- **Emojis:** `src/core/emoji-data.ts` (gemoji 8.1.0, MIT, 1913 Kürzel, offline), `src/core/emoji.ts` (Umwandlung ohne Code/Uhrzeiten,
  Autovervollständigung), marked-Erweiterung `src/core/emoji-marked.ts` (PC + mobile), `EmojiMenu.tsx` im Composer, Emoji-Leiste mobil.
  Tests `test/emoji.test.ts`, `mobile/test/emoji.test.ts`.
- **Relevanz:** Wissens-Auto-Suche mit absoluter `relevance` + Stoppwörtern + Bezeichner-Regel (`isRelevantAutoHit`), Gedächtnis
  `selectForTask` (fremde Projekte nur bei klarer Überschneidung, max. 6 Regeln/8 Punkte), Kontext-Kopfzeilen „optional, nur wenn passend“,
  `KNOWLEDGE_PROMPT_RULE` einmalig neu (statisch). Schalter `knowledge.autoSearchStrict` (Standard an). Test `test/knowledge-relevanz.test.ts`.
- **Versionswahl (PC):** CI erstellt zusätzlich `<tag>-b<run>`-Releases (Vorabversion) + `versions.json` (neueste 15) am festen Release,
  ältere Build-Releases werden gelöscht (`scripts/release-versions.mjs`, nur Tags `<tag>-b<zahl>`). `updater.ts`: `listVersions()`,
  `install({build})`, Festhalten in `<daten>/update-pin.json` (nicht settings.json), `unpin()`. UI in `UpdateSettings.tsx`. Android: keine
  Auswahl in der App (Downgrade verboten), APKs nur zum Herunterladen. Test `test/welle36-update-versionen.test.ts`. CI-Teil erst beim
  nächsten echten Build bewiesen. Befund: ältere Builds verwerfen beim Speichern neuere Einstellungs-Schlüssel.
- **Prüfbefehl/Handbuch:** eine Meldung überall (`NO_VERIFY_HELP`/`NO_VERIFY_PROMPT` in types.ts: Format `{"verify": "<befehl>"}`, gilt nach
  Freigabe sofort, kein Raten), `checkForgeJsonText` (detect.ts, aus den zod-Schemas), verify liest forge.json im selben Lauf neu
  (`verifyAtStart`), grünes `verify target` zählt ohne Prüfbefehl als Nachweis (nur Build/Test-Befehle), `suggestVerifyCommand`
  (build.bat/.cmd/.ps1/.sh, *.sln, gradlew). Handbuch `docs/llm/*.md` gebündelt (`src/core/tools/handbook.ts`), `search_docs source="forge"`
  + Rückfall ohne Wissensquellen. Test `test/forge-json-verify.test.ts` (inkl. Drift-Prüfung Doku↔Schema).
- Geprüft (alles gemerged): typecheck, build grün; vitest 2443 grün, 6 rot = bekannte Umgebungs-Tests (Electron-E2E, bench-forge --mock).
  Offen: `npm run smoke` + `npm run dist` lokal (Agent-Kern geändert), Galaxie in der echten App ansehen.

## Welle 35b – Merge von `gemini/cache-fixes` mit Schaltern (geprüft von Claude)
- Gemini-Zweig nach Review in `master` gemerged. Geändert gegenüber dem Zweig:
  - `agent.criticSkipGreen` Standard **aus** (Qualitätsrisiko „grün, aber unvollständig“, erst Benchmark task6/task7).
  - Neu abschaltbar: `agent.compactVerify` (grünes verify als 1 Zeile, Standard an; aus = volles Log wie früher, `verify.ts` über
    `ToolContext.compactVerify`) und `agent.directStyle` (Stil-Satz + „Lese-Tools gebündelt in EINER Antwort“, Standard an; Platzhalter
    `{{style}}` in `system.ts`). Denktext bleibt über „Denktext im Verlauf behalten“ (Auto/An/Aus) schaltbar.
  - `.githooks/pre-push`: erster Push eines neuen Zweigs vergleicht jetzt gegen `merge-base` mit `<remote>/master` (vorher immer leer → abgelehnt).
- Test: `test/w35-cache-fixes.test.ts` (+ Schalter-Test). typecheck, build grün; vitest 2371 grün, 6 rot = dieselben Umgebungs-Tests wie
  auf master (Electron-E2E, bench-forge --mock). Offen: `npm run smoke` mit echtem Modell, Benchmark für criticSkipGreen.

## Welle 35 – KV-Cache-Fixes, schlankes grünes verify & direkter Systemprompt (`gemini/cache-fixes`)
- **Punkt 1 (`keepReasoning: 'auto'` für alle Modellfamilien, `src/core/llm/engine.ts`, `src/main/runs.ts`):** `keepReasoningFor` koppelt
  `auto` nicht mehr an `family === 'qwen4'`, sondern direkt an `engine?.preserveReasoning` (`/props` `supports_preserve_reasoning`).
  `applyChatReasoning` hält den Wert je Sitzung (`Session.keepReasoning`) auch für `Qwen 3.8` (`default`) fest, damit ein späteres
  Entladen des Modells den Präfix der Unterhaltung nie mitten im Chat kippt. Meldet der Server `false` oder nichts, bleibt es wie bisher aus.
- **Punkt 2 (Kritiker-Faltung + `criticSkipGreen`, `src/core/llm/openai-client.ts`, `src/core/agent.ts`, `src/core/types.ts`, `SettingsDialog.tsx`):**
  1. `HARNESS_CRITIC_PREFIX` faltet nach einem `tool`-Ergebnis (z. B. `autoVerify`) an dieses Ergebnis (`toOpenAiMessages`), statt eine neue
     `user`-Nachricht zu senden, die bei Qwen-Vorlagen alle bisherigen Schritte neu rendert.
  2. Neue Einstellung `agent.criticSkipGreen` („Kritiker bei sauberem grünem Test überspringen“, Standard `true`, mit Hilfetext): Ist
     `verify` echt grün, keine Todo-Position offen und `diffRedFlags` leer, entfällt die Kritiker-Runde komplett. Bei offenen Punkten, ohne
     grünes `verify` oder bei Platzhaltern (`TODO`/`FIXME`) im Diff läuft der Kritiker weiter.
- **Punkt 3 (`prewarmSession` mit `onlyIfCold: true`, `src/main/runs.ts`):** `prewarmSession` ruft `warmSession` mit `onlyIfCold: true` auf.
  Liegt das Präfix schon vollständig auf dem Server-Slot (`slotReuse`), sendet Forge keinen `max_tokens: 1`-Request mehr – Hybrid-Modelle
  verschieben ihren Zustand nicht um 1 Token und vermeiden den anschließenden Checkpoint-Rücksprung (~512 Tokens). `keepWarmTick` behält
  `onlyIfCold: false`, damit der 25-Minuten-Keepalive den `ttl`-Timer in `llama-swap` tatsächlich zurücksetzt.
- **Punkt 4 (Sitzungs-Präfix stabil halten, `src/core/agent.ts`, `src/core/memory/project.ts`, `src/core/prompts/directive-patterns.ts`):**
  1. `stableAdditiveLines` hält den statischen Wissensquellen-/Skills-Block (`extras`) innerhalb einer laufenden Sitzung (`messages.length > 0`)
     stabil, wenn nur neue Quellen hinzukommen (z. B. `crawl_site`/`save_page`); neue Quellen wandern in den angehängten `runContext`.
  2. In laufenden Unterhaltungen (`messages.length > 0`) ändern die einmaligen Stichwörter „alles lesen“ (`readAll`) und „ohne Etappen“
     (`stages: false`) nicht mehr Systemprompt oder `openAiTools`, sondern wirken rein zur Laufzeit im Lauf.
- **Punkt 5 (Grünes `verify` als 1 Zeile im Modell-Kontext, `src/core/tools/verify.ts`, `src/core/agent.ts`):** Volles grünes `verify`
  liefert in `output` nur noch eine kompakte Zeile (`VERIFY GRÜN: exit 0 in Xms · N passed (N)`), während `result.full` weiterhin die
  ungekürzte Ausgabe für Terminal/Tool-Karte, `verify_result` und den Test-Wächter (`parseTestCount`) trägt.
- **Punkt 6 (Slot sichern/laden beim Datei-Lernen + Systemprompt + Windows-Port-Abbruch):**
  1. `learnPaths` (`src/main/learn.ts`) sichert und lädt mit gesetztem `--slot-save-path` den Hauptchat-Slot über `withSavedSlot`
     (`slotAction('save'|'restore')`), genau wie der Prüfer; ohne Flag unverändert `rewarmActiveSession()`.
  2. `buildSystemPrompt` (`src/core/prompts/system.ts`) enthält im festen Schlussblock den knappen Satz für rein technische, direkte
     Antworten ohne Moral-Floskeln, Belehrungen oder ungebetene Warnhinweise.
  3. `fetchEngineInfo` (`src/core/llm/engine.ts`) bricht bei echtem Verbindungsfehler auf `/running` sofort ab (spart unter Windows ~4 s
     tote SYN-Retrys); `welle15-platform-runs.test.ts` und `welle30-runs.test.ts` nutzen `tmpdir()` statt festem `/tmp/...`.
- **Tests:** `test/w35-cache-fixes.test.ts` (9 Tests, ausschließlich erfundene Testdaten). Beweis: `npm run typecheck` grün,
  `npm run build` grün, alle KV-Cache-/Agent-/Windows-CI-Tests grün (`w35-cache-fixes`, `kv-langlauf`, `kvcache-diagnose`, `welle27-cache`,
  `welle27-ui`, `welle32-reasoning`, `welle32-runs`, `quality-gate`, `tiered-repomap-fixes`, `w19-schiedsrichter`, `learn-main`,
  `welle15-win-replace`, `welle15-platform-win`, `welle16-win-gpu`, `welle28-funktionen`), App: `npm run build` + 174 Tests grün.
- **Offen am PC:** Gegenprüfung durch Claude auf Zweig `gemini/cache-fixes`, danach Merge in `master`, `npm run smoke` (mit
  laufendem `llama-swap`) und `npm run dist`.

## Fix Doktor: Fehlalarm „Template rendert frühere Runden neu“ (fertig)
- `engineItem` (src/main/doctor.ts) prüfte nur auf „verändert frühere Runden“ und traf damit auch die Erfolgsmeldung „… verändert frühere Runden nicht“. Jetzt nur bei „Achtung: Anhängen verändert frühere Runden“. Test in welle27-cache.

## Welle 34 – Sprachserver ohne Handarbeit (fertig, gegen erfundene Mini-Projekte getestet)
- **Nichts im Projekt:** neue Datei `src/core/lsp/config.ts` stellt jeden Sprachserver je Projekt automatisch ein; geschrieben wird
  nur im Forge-Datenordner (`<data>/lsp/<projekt-hash>/`, Hash ohne Groß-/Kleinschreibung unter Windows).
- **clangd:** echte `compile_commands.json` (Wurzel, `build*/`, `out/`) bzw. `compile_flags.txt` wird bevorzugt (`build/` →
  `--compile-commands-dir=<build>`). Sonst erzeugt Forge eine `compile_commands.json` (je Quell-/Headerdatei ein Eintrag, Header mit
  `-x c++-header`, relative `-I` zum Projekt) und startet clangd mit `--compile-commands-dir=<datenordner>`. Standard: CMake
  (`cmakeStandard` aus `cxx-flags.ts`), dann AUFGABE.md/Inhalt (`<format>`, concepts → c++20), sonst c++17 (C-Projekt: c11).
  Include-Pfade: `.`, `include/`, `src/` und Ordner per `#include` eingebundener Header. Neue Datei → Datenbank neu und Befehle per
  `workspace/didChangeConfiguration` (`compilationDatabaseChanges`), kein Neustart. Damit gehen clangd-Diagnosen wieder ans Modell;
  der Filter für Umgebungsmeldungen (fehlende System-Header) bleibt. Ohne Datenordner wie bisher kein clangd.
- **TypeScript/JavaScript:** ohne `tsconfig`/`jsconfig` `initializationOptions` + Einstellungen `implicitProjectConfiguration`
  (checkJs aus, allowJs, ES2022, NodeNext).
- **Python (pyright):** ohne `pyrightconfig.json` Einstellungen `python.analysis.extraPaths` (`.`, `src`) und erkannte venv
  (`.venv`/`venv`, Windows `Scripts\python.exe`). Der Client beantwortet `workspace/configuration` jetzt mit diesen Werten.
- **Anzeige:** Doktor-Punkt „Sprachserver (LSP)“ zeigt z. B. „clangd: Flags automatisch erzeugt (c++17, 3 Include-Pfade)“, für TS
  „abgeleitetes Projekt“, für pyright „Suchpfade ., src · venv .venv“. Datenordner wird in `src/main/index.ts` gesetzt.
- **Tests:** `test/w34-lsp-config.test.ts` (6, erfundene Mini-Projekte, Mini-Sprachserver statt clangd/pyright). Beweis: tsc grün,
  build grün, vitest 2368 grün; rot nur `bench-forge --mock` und `w18a-autoscroll-e2e` – beide schon vor dieser Welle rot in dieser
  Umgebung (mit `git stash` geprüft).


## Welle 33 B – Ausbau: multi_edit, Ausgaben in Datei, LSP, schlanke Tool-Liste (fertig, gegen erfundene Testdaten getestet)
- **B1 multi_edit (fertig):** neues Tool `multi_edit` (`src/core/tools/multi_edit.ts`): mehrere Änderungen in EINER Datei, atomar
  (ungültiger Bereich, Überlappung oder Hash-Konflikt → nichts geschrieben). Nummern beziehen sich auf den Stand vor dem Aufruf;
  Lese-Pflicht wie `edit_file` (Lesespeicher, sonst `expected_hash` je Änderung), Ausschnitt ±3 mit `hash(a-b)` je Block und neue
  Positionen, Lese-Buch (Welle 27) je Änderung. Im Agenten wie `edit_file` (`isFileEditTool`, `src/core/tools/edit-tools.ts`):
  Sicherung, Diff-Vorschau mit wählbaren Blöcken (Teilannahme = eine Änderung über den Bereich), afterEdit-Hooks, Syntaxprüfung,
  Fokus „nur <datei>“, Reflexions-Sperre, Lernen (`describeChange`). Oberfläche: Karte/Code-Ansicht (PC + App). Tool-Liste: hinten
  angehängt (einmalige Präfix-Änderung, alles davor byte-gleich). Tests: `test/w33-multi-edit.test.ts` (8).
- **B2 Große Ausgaben in Datei (fertig):** `run_command` und `verify` über der Kürzungsgrenze schreiben die volle Ausgabe nach
  `<Projekt>/.forge/tmp/befehl-<id>.log` (`.gitignore` mit `*` → nie versioniert; höchstens 20 Logs, ältere gelöscht). Im Kontext:
  Kopf, Ende, Fehlerzeilen wie bisher + Pfad + Hinweis „read_file … mit start_line/end_line“. Die Oberfläche bekommt die ungekürzte
  Fassung (`tool_result.full`, bis 200 kB: Terminal-Fenster und Tool-Karte, solange im Speicher), die App nicht (Fernzugriff entfernt
  das Feld). Einstellung „Lange Befehlsausgaben in eine Datei“ (`agent.outputToFile`, Hilfetext, Standard an). Schreiben scheitert →
  still nur gekürzt. Tests: `test/w33-ausgabe-datei.test.ts` (5).
- **B3 LSP-Code-Intelligenz (fertig):** eigener schlanker Client (`src/core/lsp/client.ts`, stdio JSON-RPC) und Manager
  (`src/core/lsp/manager.ts`) für clangd, typescript-language-server und pyright-langserver, sofern im PATH. Start je Projekt bei
  Bedarf, Zeitlimits (Start 15 s, Diagnosen 4 s, Navigation 6 s), Ende nach 10 min Leerlauf/beim Beenden von Forge, höchstens 4.
  Nach write/edit/multi_edit: höchstens 3 Fehler an der Tool-Ausgabe (`[Harness] Sprachserver`), nur wenn die Syntax nicht schon rot
  ist; Umgebungsmeldungen (fehlende Header/Module) ausgelassen, clangd nur mit Compile-Datenbank (sonst Scheinfehler). Navigation:
  `find_symbol` bekam `path`+`line` (Fundstelle → genaue Definition + Verwendungen per LSP); ohne Fundstelle Verwendungen der
  Definition per LSP. Bewusst kein eigenes neues Tool (find_symbol erweitert, kleineres Präfix). Fehlt der Server → stiller Rückfall
  (Repo-Karte/Wortsuche). Einstellung „Sprachserver nutzen (LSP)“ (`agent.lsp`, Hilfetext), Doktor-Punkt „Sprachserver (LSP)“ mit
  Installationshinweis. Tests: `test/w33-lsp.test.ts` (6, erfundener Mini-Server `test/fixtures/fake-lsp.cjs`).
- **B4 Schlanke Werkzeug-Liste – bewusst OHNE Nachladen (tool_search/load_tools):** geprüft: llama.cpp rendert das `tools`-Array im
  Chat-Template ganz vorn im Systemblock (Qwen: „# Tools <tools>…“); jede Änderung mitten im Verlauf macht den kompletten KV-Präfix
  ungültig (voller Neu-Einlese-Lauf), und die Tool-Grammatik lässt nur Namen aus der gelieferten Liste zu – ein „am Ende angehängtes“
  Tool gibt es dort nicht. Stattdessen (wie im Auftrag als Rückfall vorgesehen): Beschreibungen/Parameter-Texte der seltenen Tools
  gekürzt (crawl_site, save_page, github_fetch_repo – Test-Parameter `url` aus dem Schema, http_request, learn_from_file,
  keyword_rules, run_background, read_output): Tool-Liste 17.809 → 16.588 Zeichen (≈ −7 %, ≈ 300 Tokens), Reihenfolge unverändert.
  Tests: `test/w33-werkzeugliste.test.ts` (3: Größe, Reihenfolge/kein Nachlade-Tool, byte-gleiche Liste in jeder Anfrage).
- **Präfix:** Welle 33 B ändert den Prompt-Anfang einmalig (multi_edit hinten, find_symbol mit path/line, kürzere Texte); danach
  wieder byte-stabil (Präfix-Tests grün).
- Beweis: `tsc` grün, `npm run build` grün, `xvfb-run -a npx vitest run` grün bis auf `bench-forge --mock` und
  `w18a-autoscroll-e2e` (beide vorbestehend, auch auf master rot); App: `npm run build` + Tests grün.
- **Offen am PC:** `npm run smoke` + `npm run dist` am PC (Agent-Kern geändert); optional clangd/typescript-language-server/
  pyright installieren (Doktor zeigt, was fehlt) und einen Auftrag mit Typfehler ausprobieren.

## Welle 33 A – Vertrauensbericht kompakt + Prüfsummen-Befund (fertig, gegen erfundene Testdaten getestet)
- **Platz:** Die Karte steht beim geprüften Lauf (PC: unter dessen Fertig-Karte, `ChatView.prueferIndex`; App: nach dem letzten Block
  des Laufs, `Chat.prueferBlockKey`), nicht mehr fest am Ende; ohne bekannte Position wie bisher am Ende. Läuft die Prüfung, bleibt
  die einzeilige Fortschrittszeile.
- **Minimiert als Standard:** eine Zeile („🛡 Vertrauensbericht: nur kompiliert · 0/1 grün · 6 selbst prüfen · 7 nicht geprüft ▸“,
  `trustLine`), Klick klappt mit GSAP auf/zu. Rot, manipuliert oder „Prüfer konnte nicht testen“: Zeile rot markiert, bleibt zu.
- **Schließen (×):** Es bleibt der Link „Vertrauensbericht anzeigen“; am PC zusätzlich Strg+K → „Vertrauensbericht“. Zustand
  (zu/offen/geschlossen) je Sitzung und Bericht nur in der Oberfläche (`localStorage` „forge.trustView“, höchstens 200 Einträge) –
  geht nie ans Modell.
- **Kein Hochspringen:** Das Mitscrollen hängt nicht am Prüfer; liest man weiter oben, sagt der Knopf „Zum Ende springen“
  „Prüfbericht da“ (PC und App).
- **Prüfsummen-Befund „Prüftest wurde nach dem Anlegen verändert“ – Ursache belegt:** ein echter Schreibzugriff über einen Umweg.
  Der Schreibschutz sperrte nur Befehle, die `.forge/pruefer` nennen; Formatierer über das ganze Projekt (`black .`, `ruff format .`,
  `prettier --write .`, `gofmt -w .`) per `run_command` oder als `onFinish`/`afterEdit`-Hook aus forge.json nehmen `.forge` nicht aus
  und schrieben die Prüftests um (zweimal = beide Testdateien). **Fix:** Vor jedem Befehl (`exec`-Tools in `dispatchTool`) und jedem
  Hook merkt sich Forge die unveränderten Prüftests, danach werden Änderungen sofort zurückgeschrieben und der Verursacher im Manifest
  vermerkt (`changedBy`); das Modell bekommt einen Hinweis in der Tool-Ausgabe (Präfix unverändert). Geht das nicht (Hintergrundprozess),
  nennt der Bericht „Verändert durch: …“. Zusätzlich zählen BOM, CRLF und Leerzeilen am Dateiende nicht mehr (ältere Manifeste gelten
  weiter).
- Tests: `test/w33-pruefsumme.test.ts` (4: Formatierer per run_command/Hook, Verursacher im Bericht, BOM/CRLF/alte Manifeste),
  `test/w33-vertrauensbericht.test.tsx` (8: minimiert, auf/zu/geschlossen gespeichert, Strg+K, rote Markierung, Position PC/App,
  kein Auto-Scroll, „Prüfbericht da“). Beweis: `tsc` grün, `npm run build` grün, `xvfb-run -a npx vitest run` grün bis auf
  `bench-forge --mock` (vorbestehend, auch auf master rot); App: `npm run build` + 175 Tests grün.
- **Offen am PC:** am PC ansehen (Karte zu/auf/schließen, Strg+K); `npm run dist`.

## Welle 32 – Qwen 4: kein Neu-Einlesen pro Runde (fertig, gegen den Mock-Server getestet)
- **Ursache A (bestätigt im Code):** `toOpenAiMessages` schickte den Denktext früherer Antworten nie mit, der KV-Cache hält ihn aber;
  ab der vorigen Antwort wich der Prompt jede Runde ab, Hybrid-Modelle springen nur zu Checkpoints zurück (~2k neu je Runde).
  **Fix:** Einstellung „Denktext im Verlauf behalten“ (`model.keepReasoning` auto/on/off, Hilfetext). auto = an bei Familie qwen4, wenn
  `/props` `chat_template_caps.supports_preserve_reasoning` meldet (`EngineInfo.preserveReasoning`, je Modell in `engine-info.json`
  gemerkt). Bei auto je Chat fest (`Session.keepReasoning`, `runs.ts applyChatReasoning` beim Laufstart und beim Vorwärmen). Wenn an:
  jede assistant-Nachricht trägt `reasoning_content` genau wie erzeugt; `dropToolOutputs` entfernt ihn weiter (nur dort); KV-Hash und
  Token-Schätzung zählen ihn mit. Qwen 3.8: Body byte-gleich (Test).
- **Ursache B (bestätigt):** Die props-Probe wartete vor jedem Lauf bis 4 s, auch mit gemerktem n_ctx. **Fix:** gemerkt → sofort damit
  rechnen, `/props` im Hintergrund (nach der ersten Antwort abgeholt, keine zweite Probe); nur ohne gemerkten Wert blockiert sie.
- **Ursache C (im Code bestätigt, im Betrieb nicht messbar):** Prüfer, Unabhängige Prüfung, Lernen aus Datei, Zusammenfassen,
  Engine-Werte (Kontext-Dialog/Doktor) und der Modell-Health-Check nach Serverstart nutzten `settings.model` statt des Chat-Modells; ein
  `startRun` ohne Modell überschrieb das Chat-Modell mit der Einstellung. Bei abweichender Einstellung ließ das llama-swap tauschen.
  **Fix:** `currentModelId()` (Lauf → zuletzt aktiver Chat → Einstellung), Prüfer mit dem Modell seiner Sitzung (`sessionModelId`),
  Zusammenfassen mit dem Chat-Modell, `startRun` ohne Modell = Modell des Chats. Wartezeile nennt bei „Modell geladen“ den Grund
  („Wechsel von X“ bzw. „war entladen – ttl N s Leerlauf bzw. Neustart“, aus `/running`; PC und App über `waitphases.ts`).
- **Punkt 4:** Prognose beim Hybrid-Rücksprung (`isHybridModel`: Qwen 4, Architektur qwen35 …): Denktext der letzten Antwort nicht
  mitgeschickt → `checkpointRollback` (`--checkpoint-min-step` aus `/running`, sonst 512) wird abgezogen, Grund „Checkpoint-Rücksprung
  ~N Tokens“; die Deutung nach der Antwort wertet das nicht als Fehltreffer.
- Tests: `test/welle32-reasoning.test.ts` (17: Body an/aus, Präfix Runde N ⊂ N+1 inkl. Denktext über zwei Nachrichten, Qwen 3.8 ohne
  Feld, Kompression, props nicht blockierend, Grund-Texte, Prognose), `test/welle32-runs.test.ts` (3: Chat Qwen 4 bei Einstellung
  Qwen 3.8 – keine Anfrage mit anderer Modell-ID; Denktext je Chat fest). Mock-Server: `preserveReasoning`, `propsDelayMs`, `propsRequests`.
  Beweis: `tsc` grün, `npm run build` grün, `xvfb-run -a npx vitest run` 2328 grün – rot nur `bench-forge --mock` (vorbestehend) und
  `w18a-autoscroll-e2e` (wackelig, einzeln grün); App: `npm run build` + 175 Tests grün.
- **Offen am PC:** zwei kurze Nachrichten mit Qwen 4 hintereinander – die zweite sollte nur wenige Dutzend Tokens neu einlesen;
  im Kontext-Dialog „Denktext im Verlauf: ja“ prüfen. `npm run smoke` + `npm run dist` (Agent-Kern geändert) am PC.

## Welle 31 Teil 2 – Bilder als Anhang, nur bei Modellen mit Bildverständnis (fertig, gegen den Mock-Server getestet)
- **Fähigkeit:** `EngineInfo.vision` aus `/props` `modalities.vision` (llama.cpp) bzw. `--mmproj`/`-mm` in `cmd` von `/running`
  (`engine.ts`); neue Einstellung „Bilder verstehen“ (`model.vision`: auto/on/off, Standard auto, Hilfetext). `runs.ts resolveWire`
  setzt `ModelConfig.visionOk` beim Laufstart; Qwen 3.8 ohne mmproj gilt als nicht fähig – dort bleibt alles wie bisher.
- **Speichern** (`src/main/images.ts`): Magic-Bytes (png/jpg/gif/webp), höchstens 10 MB, png/jpg über 1568 px Kante per Electron
  `nativeImage` verkleinert (gif/webp unverändert), Datei `<data>/attachments/<sha256>.<ext>` – nie base64 in der Session-JSON.
  `ChatMessage.images?: { name, file, mime, w?, h?, tokens }[]` (Vertrag in `types.ts`, `SPEC.md`). Aufräumen: `deleteSession` und
  `purgeTrash` löschen Bilder ohne Verweis (Papierkorb hält sie für „Rückgängig“). Daten-Export/-Import nimmt `attachments/` mit.
- **Anhängen (PC):** 📎, Ziehen (`dropfiles.ts planDrop(…, vision)`) und Strg+V (`Composer.tsx planPaste`) nehmen Bilder nur bei fähigem
  Modell an, sonst Ablehnung „aktuelles Modell versteht keine Bilder“. Bilder ohne Pfad (Zwischenablage) über den neuen IPC
  `attachments:saveImage` (base64, Grenze 10 MB) → Datei-Referenz; Fähigkeit `attachments:vision`, Vorschau `attachments:imageUrl`.
  Chips mit Mini-Vorschau, in der Nutzer-Nachricht das Vorschaubild. Steuer-Nachrichten tragen Bilder ebenfalls. App: Chip „Bild: name“.
- **Senden** (`openai-client.ts toOpenAiMessages`): fähiges Modell → `content: [{type:'text'}, {type:'image_url', image_url:{url:'data:…'}}]`
  (Lader mit Speicher-Cache `core/llm/images.ts`), sonst Text mit „[Bild: name – nicht gesendet, Modell ohne Bildverständnis]“.
  Harness-Falten unberührt. KV-Hash mit `forge-image:<sha>` statt base64. Tokens: Schätzung je Bild (Patches à 28 px, sonst 1024).
- **Kompression** (`dropToolOutputs`, gilt auch für `compressNow`): Bilder vor den letzten 4 Modellrunden → „[Bild: name – beim
  Komprimieren entfernt]“ + `imagesDropped` (Datei und Anzeige bleiben, Chat blendet den Platzhalter aus); im tail bleiben sie und zählen
  zur Schwelle. Lernen, Prüfer und Kritiker bekommen keine Bilder (`ChatRequest.noImages` → Text-Platzhalter).
- Tests: `test/welle31-images.test.ts` (15) + `welle31-images-main.test.ts` (Aufräumen über `deleteSession`/`purgeTrash`);
  angepasst: `attachments.test.ts` (Ablehnung ohne, Annahme mit Bildverständnis), `welle14c-ui.test.tsx` (neuer Ablehnungstext, `images`
  im Plan). Mock-Server: `content`-Arrays (Text verbunden, Bilder gezählt), `/props` mit `modalities` (`engine.vision`).
  Beweis: `tsc` grün, `npm run build` grün, `xvfb-run -a npx vitest run` 2308 grün – rot nur `bench-forge --mock` (vorbestehend, versteckte
  Tests 0/0 in dieser Umgebung) und einmal `w18a-autoscroll-e2e` (wackelig, einzeln wiederholt grün); App: `npm run build` + 175 Tests grün.
- **Bewusst anders:** Das Laufzeit-Feld heißt `wireFamily` (die Einstellung heißt `family`) bzw. `visionOk` (Einstellung `vision`).
  Komprimierte Bilder bleiben als `images` + `imagesDropped` in der Nachricht (sonst verschwänden Anzeige und Datei). Die Token-Schätzung
  je Bild wird nicht eigens kalibriert – der bestehende Anker (usage.prompt_tokens des Servers) korrigiert die Summe ab der nächsten
  Antwort. Kritiker und Lernen ohne Bilder heißt bei Chats mit Bildern: diese Nebenaufrufe weichen ab dem ersten Bild vom Hauptpräfix ab.
- **Offen am PC:** ein Lauf mit Qwen 4 und Bild-Anhang; im Doktor „Bilder: ja“ prüfen.

## Welle 31 Teil 1 – Qwen 4: Denkstufe je Modellfamilie (fertig, gegen den Mock-Server getestet)
Anlass: Forge schickte ohne Einstellung `reasoning_effort: "medium"` (oben und in `chat_template_kwargs`); Qwen 4 (llama.cpp) kennt nur
low/high/xhigh bzw. „none“ und lehnt „medium“ mit 400 ab.
- **`src/core/llm/model-caps.ts`** (ohne Electron): `modelFamily(id, arch?, einstellung)` → `qwen4 | default` (Regex `qwen[\s._-]?4` auf die
  Modell-ID bzw. die Architektur aus `/props`; Qwen 3.8 / `qwen35` = default). `wireEffort`: default unverändert, qwen4 low→low,
  **medium→high**, xhigh→xhigh, Denken aus → `{ top: "none" }` (kein `reasoning_effort` in `chat_template_kwargs`, kein `enable_thinking`).
- **Neue Einstellung „Modellfamilie“** (`model.family`: auto/qwen3/qwen4, Standard auto, Hilfetext) als Rückfall, wenn der Name nichts verrät.
- **`openai-client.ts`:** `requestEffort`/`templateKey` nutzen die Familie (`familyOf`: beim Laufstart aufgelöstes `wireFamily`, sonst
  Einstellung + ID + zuletzt gelesene Architektur – so senden auch Lernen, Prüfer und Zusammenfassen passend). **Qwen 3.8: Body
  byte-gleich wie bisher** (Test vergleicht Feldreihenfolge und JSON). KV-Hash folgt dem gesendeten Wert.
- **Im Chat konstant (KV-Cache):** `Session.effort` speichert weiter die Benutzer-Stufe; die Abbildung ist deterministisch. Bei Qwen 4
  schickt nur „Nachdenken: aus“ für den ganzen Chat `none`. `noThinking` je Runde (adaptiv, Nebenaufrufe) wirkt bei Qwen 4 nur, wenn der
  Template-Selbsttest `effortEarly === false` meldet (`ModelConfig.effortSwitchOk`, gesetzt in `runs.ts resolveWire` beim Laufstart und
  beim Vorwärmen); sonst bleibt der Chat-Wert und der Doktor/Kontext-Dialog nennt das.
- **Template-Selbsttest** (`engine.ts`): prüft die Stufen der Familie (Qwen 4: low/high/xhigh/none, „none“ ohne kwargs); ein 4xx auf eine
  Stufe ist ein Befund („Vom Server abgelehnt: Stufe X“), kein Absturz. Schlüssel des Tests enthält die Familie.
- **Anzeige:** Einstellungen → Verbindung „Denk-Aufwand“: bei Qwen 4 „Mittel (empfohlen) → high bei Qwen 4“ (+ Hilfetext).
  `EngineReport.model` im Doktor und Kontext-Dialog: erkannte Familie, gesendete Stufe, Hinweis zum adaptiven Nachdenken.
- Tests: `test/welle31-effort.test.ts` (14) – Familien-Erkennung, wireEffort, Qwen-3.8-Body byte-gleich, Qwen 4 gegen strengen Mock
  (`qwen4Strict` lehnt „medium“ mit 400 ab) ohne 400, Denken aus = „none“, ganzer Chat (Hauptrunden adaptiv, Kritiker, Lernen,
  Vorwärmen, Zusammenfassung) mit demselben Wert, adaptiv mit/ohne `effortSwitchOk`, Template-Selbsttest mit Qwen-4-Stufen und Ablehnung.
  `llm.test.ts`, `kv-langlauf`, `prewarm`, `welle27-cache` unverändert grün. Typecheck, Build grün; volle Suite grün bis auf
  `bench-forge --mock` (versteckte Tests 0/0 – schon vor dieser Welle rot in dieser Umgebung, nicht durch Welle 31).
- **Offen am PC:** `npm run smoke` mit Qwen 3.8; ein Lauf mit Qwen 4; im Doktor Familie und Stufe ansehen. Hinweis: Bei Qwen 4
  mit Stufe vorne im Template denken auch Nebenaufrufe (Lernen 400 Tokens) – falls Lernen dort leer bleibt, bitte melden.

## Welle 30 – Wartezeit ehrlich anzeigen, Nutzer-Läufe nie hinter Nebenaufrufen (fertig, gegen den Mock-Server getestet)
Anlass: „Modell verarbeitet den Kontext (26,8k) · 2:34“ ohne jeden Einlese-Fortschritt (der Server hat den Prompt gar nicht bearbeitet),
dazu „Liest Kontext ein 85 % … Cache ~88 %“ direkt nach einem Etappenwechsel (frischer Kontext = alles neu, Prognose falsch).
- **Punkt 1 – Wartezeile in Phasen** (PC `ChatView.tsx` `WaitingLine`, App `screens/Chat.tsx` `WaitLine`, gemeinsame Logik ohne Importe
  `src/renderer/src/lib/waitphases.ts`): „Wartet auf: <Halter des GPU-Slots>“ → „Vorbereitung (…)“ → „Modell wird geladen (llama-swap)“ →
  „Server rechnet noch an einem anderen Auftrag (… Tokens eingelesen)“ → „Liest Kontext ein … %“ → „Kontext eingelesen – denkt nach …“.
  Jede Phase zeigt ihre eigene Dauer, darunter ein Untertitel, wie lange jede Phase gedauert hat; der Kontext-Dialog speichert die Phasen
  je Runde (`CacheRound.phases`, Spalte „Wartezeit“). Neue `wait_progress`-Phasen `gpu_wait`/`prep`/`server_busy`/`slot_check` (Typen in
  `src/core/types.ts` und `mobile/src/lib/types.ts`). Beobachtung `src/core/llm/wait-watch.ts` (`RunOptions.waitWatch`, Main schaltet sie
  ein): nur während des Wartens vor dem ersten Fortschritt, alle 2 s, nur lesend `GET /running` und – nur bei geladenem Modell –
  `GET /upstream/<m>/slots` (ohne llama-swap `/slots`); ein Slot mit `is_processing` gilt als fremd, solange dieselbe `id_task` bleibt.
  Endet sofort beim ersten Fortschritt/Token bzw. am Ende. Meldungen vor der Lauf-ID (Main meldet „Wartet auf …“ direkt beim Start) merken
  sich PC-Store und App-Reducer und übernehmen sie, sobald `runs.start` antwortet.
- **Punkt 2 – Auftrag hat Vorrang** (`src/main/gpu-slot.ts`, `runs.ts` `pump`): Vorrang Auftrag > Prüfer-Fix/Zusammenfassen > Prüfer >
  Lernen > Vor-/Nachwärmen > Warmhalten. Ein startender Auftrag bricht Lernen (`learn.ts`, wird nachgeholt: `runPreemptible` startet die
  Datei neu) und Vor-/Nachwärmen sofort ab. Rechnet der Prüfer, gilt die neue Einstellung „Wenn der Prüfer rechnet …“ (Agent-Tab, Hilfetext):
  fragen (Standard, Frage „Prüfung pausieren und weiterarbeiten?“ in der Wartezeile mit „Antwort merken“), pausieren oder abwarten.
  Pausiert = der laufende Prüfer-Aufruf bricht ab und wird nach dem Auftrag neu gestellt (`pruefer.ts`). Knopf „Vorziehen“ bei anderen
  verdrängbaren Haltern. Kanal `run:gpuYield` (PC, App, Fernzugriff freigegeben). Nach jedem Abbruch prüft der Auftrag über `/slots`, ob der
  Server frei ist (höchstens 5 s, Phase „Prüft, ob der Server frei ist“).
- **Punkt 3 – Vorbereitung mit Zeitmessung:** Main (Server-Start, Modellliste, Engine-Werte, git-Checkpoint) und Agent (Datei-Verweise,
  Wissenssuche, GitHub, Systemprompt/Regeln, Wissensquellen, Repo-Karte, props-Probe): über 2 s → „Vorbereitung (<Schritt>)“ in der
  Wartezeile und als Phase der ersten Cache-Runde.
- **Punkt 4 – ttl:** „Modell war entladen“ (0 %) gab es schon (Welle 27); Vorwärmen beim Tippen lädt das Modell vor. Neu: „Modell warm
  halten, solange Forge offen ist“ (Standard **aus**, Hilfetext: kostet dauerhaft VRAM) – alle 25 min das Hauptpräfix der zuletzt aktiven
  Sitzung (max_tokens 1, hängt nur an), nur ohne Lauf und bei freiem GPU-Slot, niedrigster Vorrang (`keepWarmTick`/`startKeepWarm`).
- **Punkt 6 – Etappen ohne frischen Kontext** (`agent.ts`): jede Etappe setzt den Verlauf fort, der Etappen-Hinweis wird angehängt (der
  erste faltet sich wie jeder Harness-Hinweis an das noch nie gesendete set_tasks-Ergebnis). Runde N ist Präfix von Runde N+1, auch über
  Etappenwechsel und Neuversuch; Server-Zählung (Anker) und komprimierter Kopf gehen mit. Kompression an der Schwelle bzw. einmal beim
  Etappenwechsel ab 85 % der Schwelle (`STAGE_COMPRESS_NEAR`). Semantik unverändert: Etappe nur mit Änderung erledigt, ein Neuversuch,
  offene Todos, Kritiker je Etappe. Der nächste Lauf hängt ebenfalls nur an (kein „Nach Etappen“-Neuaufbau mehr).
- **Punkt 7 – Prognose** (`kvcache.ts` `predictCache`): rechnet immer gegen den letzten Request, der wirklich im Slot liegt (`prevSlot`),
  egal von welchem Absender; Ausnahme bleibt „RAM-Cache hält den eigenen Stand nachweislich“.
- Hilfetexte: Etappen-Schalter neu formuliert, „Was kann Forge?“ +3 Einträge (Ehrliche Wartezeile, Vorrang, Warmhalten). SPEC.md ergänzt.
- **Bewusst anders:** Die Frage beim Prüfer ist eine einfache Karte direkt in der Wartezeile (keine ask_user-Mechanik – der Lauf wartet
  noch vor dem Agenten). „Fremder Auftrag“ wird heuristisch erkannt (beschäftigter Slot ohne eigenen Fortschritt seit 2 s, gleiche
  `id_task`), Forge kennt die eigene `id_task` nicht. Wartephasen unter 0,5 s (Untertitel: unter 1 s) werden nicht aufgeführt.
  Server/llama-swap/YAML unverändert.
- **Tests:** `test/welle30-core.test.ts` (Vorrangfolge, Verdrängen, runPreemptible, /running- und /slots-Phasen gegen den Mock, sauber
  beendet, Agent mit Phasen in der Cache-Runde, keine Abfrage ohne waitWatch, langsame Vorarbeit, Etappen hängen nur an inkl. Neuversuch,
  Kompression einmal beim Etappenwechsel, ehrliche Prognose), `test/welle30-runs.test.ts` (Halter in der Wartezeile, Frage + Antwort merken,
  pausieren/abwarten, Lernen und Nachwärmen brechen ab, Stopp beim Warten, Kanal für die App, Warmhalten nur mit Einstellung, hängt nur an),
  `test/welle30-ui.test.tsx`, `mobile/test/welle30.test.ts`. Angepasst: `stages.test.ts`, `thinking-notes.test.tsx`,
  `kvcache-diagnose.test.ts`, `kv-langlauf.test.ts`, `welle13b-ui.test.tsx`. Mock-Server: `/slots` und `/upstream/<m>/slots`
  (`slotsList`), `/running` als Funktion. tsc, vitest (xvfb), build, App build + vitest grün.
- **Offen am PC:** echter Lauf mit Etappen gegen llama-swap (`npm run smoke`, `npm run dist`) – braucht das Modell; prüfen, ob
  „Server rechnet noch an einem anderen Auftrag“ bzw. „Wartet auf …“ im echten Fall erscheint.

## Welle 28 – „Was kann Forge?“ + Neuigkeiten (fertig, gegen Mock-GitHub getestet)
- **Protokoll-Datei `NEUIGKEITEN.json`** (Repo-Wurzel): `{ eintraege: [{ id, welle, datum, titel, punkte }] }`, neueste zuerst, höchstens
  8 Stichpunkte in einfacher Sprache. Rückwirkend befüllt: 18, 18b, 18c, 18d, 19–24, 25, 25b, 26, 27 und 28 (Quelle STAND.md). Logik
  `src/core/neuigkeiten.ts` (rein, nur der JSON-Import; die App importiert dieselbe Datei über `mobile/src/lib/neuigkeiten.ts`,
  `resolveJsonModule` in `mobile/tsconfig.json`). **Regel**: CLAUDE.md Regel 1 um einen Satz ergänzt; `.githooks/pre-push` warnt (blockiert
  nicht), wenn STAND.md geändert ist, NEUIGKEITEN.json aber nicht.
- **Update-Karte** (PC `UpdateButton.tsx`, App `UpdatePill.tsx`): zeigt „Neu in diesem Update“ mit den Stichpunkten statt der
  Commit-Betreffe. CI: `scripts/release-manifest.mjs --neuigkeiten NEUIGKEITEN.json` (`readNews`, in windows.yml/linux.yml/android.yml)
  legt die neuesten 30 Einträge als `neuigkeiten: { eintraege }` ins manifest.json. Der Updater (PC `offerNews` in `src/main/updater.ts`,
  App `offerNews` in `mobile/src/lib/updater.ts`) vergleicht mit der eigenen eingebauten neuesten ID: alle Einträge davor sind neu
  (mehrere = gruppiert, neueste oben); unbekannte ID → Datum. Altes Manifest ohne Feld bzw. nichts Neues → bisherige Commit-Liste.
  Keine zusätzliche Anfrage (Test zählt die Anfragen gegen Mock-GitHub). Schema: `UpdateManifestSchema.neuigkeiten` (kaputt = weg),
  `UpdateOffer.news/newsOlderOmitted`.
- **Knopf „Neuigkeiten“** (PC `components/NewsButton.tsx` oben rechts neben dem Update-Knopf; App `components/NewsSheet.tsx` im
  Status neben der UpdatePill): immer sichtbar und dezent (Stern mit Tooltip), nach einem Update lila Punkt mit sanftem GSAP-Puls (pausiert,
  wenn das Modell rechnet bzw. bei reduzierter Bewegung), bis er einmal geöffnet wurde. Gemerkt: PC `settings.ui.newsSeenId`/`newsToastId`,
  App Preferences `forge.newsSeenId`/`forge.newsToastId` (`lib/news-store.ts`). Dialog/Sheet: die letzten 10 Updates mit Titel, Datum,
  Stichpunkten, aufklappbar (neueste und seit dem letzten Öffnen neue sind offen). Erster Start nach einem Update: einmal der Hinweis
  „Forge wurde aktualisiert – Neuigkeiten ansehen“ (PC mit Knopf im Toast). Auch im Menü ⋯ und in der Palette („Neuigkeiten“).
- **Seite „Was kann Forge?“** (`components/FeaturesDialog.tsx`, Daten `lib/features.ts` ohne Importe, damit die App sie mitnutzt):
  7 Bereiche (Bedienen, Chat, Agent & Qualität, Engine & Kontext, System, Android-App, Einstellungen), 87 Funktionen mit 1–2 Sätzen,
  Tastenkürzel live aus der eigenen Belegung (`shortcuts.ts`), feste Eingaben (/plan, /init, /vorlage, /modell, /lernen, /pruefen,
  /compact, /neu …), Suche (Umlaute egal), „Ausprobieren“ = genau der passende Palette-Eintrag (`currentPaletteItems` in
  CommandPalette.tsx, keine neue Logik; nicht verfügbar → Knopf aus mit Hinweis). Erreichbar über Strg+K → „Funktionen“, Menü ⋯
  „Was kann Forge?“ und die Tastenkürzel-Übersicht. GSAP: Einblendung des Dialogs wie überall (motionfx) + gestaffelte Bereiche.
  Jede Angabe gegen Code/STAND geprüft. App: Sheet mit derselben Liste (Hinweis „am PC“), ohne Ausprobieren; Karte „Hilfe“ im Status.
- Dialog-Zustand ohne Eingriff in `state/store.ts` (`lib/flag.ts`, useSyncExternalStore); Palette-Einträge über `registerPaletteItems`.
- Tests: `test/welle28-neuigkeiten.test.ts` (JSON gültig: Pflichtfelder, neueste zuerst, eindeutige IDs, Wellen 18–28; Logik; CI-Skript
  mit Temp-Repo inkl. Schema-Annahme; Workflows; CLAUDE.md; pre-push warnt nur), `test/welle28-funktionen.test.tsx` (Kürzel existieren,
  Ausprobieren-Aktionen existieren in der Palette, Pflicht-Punkte, Suche, Palette findet „Funktionen“/„Neuigkeiten“, Hervorhebung an →
  nach dem Öffnen aus, Update-Karte mit Neuigkeiten/gruppiert/Rückfall), `test/welle15-updater.test.ts` +3 (Mock-GitHub),
  `mobile/test/welle28.test.ts` (Sheet, Hervorhebung + Hinweis, Funktionen-Sheet, Karte), `mobile/test/welle15-app-updater.test.ts` +1.
  Angepasst: `welle15-ui` (Knopf neben dem Update-Knopf), `welle18-ui` (weitere Palette-Erweiterungen). Geprüft: tsc, xvfb-run vitest
  (alle; die Electron-E2E `w18a-autoscroll` war im Gesamtlauf einmal rot und einzeln grün, wie in Welle 26), npm run build, mobile build + vitest.
- Offen: Ansicht im echten Fenster/Handy nicht per Screenshot geprüft; die App bekommt neue Neuigkeiten erst mit dem nächsten App-Build
  (android.yml baut weiter nur bei Änderungen unter mobile/). Nach dem Zusammenführen mit master: Einträge für Welle 26b (Titel sofort +
  Wisch-Animation) und Welle 29 (DRI_PRIME) ergänzt, Funktion „Automatische Titel“ nennt die Wisch-Animation.

## Welle 29 – DRI_PRIME wirkt auf die Oberfläche (Linux, fertig, mit Fake-sysfs getestet)
- **Problem:** Electron beachtet DRI_PRIME nicht. Unter Wayland nimmt Chromium die Karte des Monitors (auf PCs mit zwei Grafikchips oft die große). Die Animationen belegten so VRAM der LLM-Karte, das führte zu vollem VRAM und Hängern des Desktops.
- **Fix:** `src/main/gpu.ts` `renderNodeForDriPrime` übersetzt DRI_PRIME in einen Render-Knoten. `index.ts` setzt ihn ganz am Anfang per `app.commandLine.appendSwitch('render-node-override', …)`.
  - Unterstützte Formen:
    - `pci-0000_05_00_0` (auch mit `!`): über `/dev/dri/by-path/pci-0000:05:00.0-render`, sonst über den sysfs-Link
    - `vendor:device`
    - eine Zahl: die einzige Karte ohne boot_vga
  - Hat der Benutzer selbst `--render-node-override` angegeben, setzt Forge nichts.
  - Reihenfolge: eigener Schalter → DRI_PRIME → eigene iGPU-Wahl.
- **Doktor „Grafik der Oberfläche“:** zeigt den wirklich genutzten Knoten aus `/proc/<GPU-Prozess>/cmdline` (`app.getAppMetrics`), mit Treiber, VRAM und PCI-Adresse.
  - Warnung, wenn der Knoten die große Karte ist, wenn kein Override gesetzt ist (zwei Karten) oder wenn DRI_PRIME nicht zuordenbar ist.
- **Tests:** `test/welle29-dri-prime.test.ts` (11, Fake-sysfs/by-path). tsc, vitest und build grün. Die E2E-Tests waren im parallelen Gesamtlauf einmal rot und einzeln grün.
- **Offen am PC:** Forge per Doppelklick starten, im Doktor muss der Knoten der Prozessor-Grafik stehen; dazu `journalctl` beobachten.

## Welle 26b – automatischer Titel sofort beim Senden + Wisch-Animation (fertig, ohne Modell getestet)
**Ursache des Fehlers** („Neue Unterhaltung · läuft“ während des ganzen Laufs): Der Titel wurde erst in `appendMessages` gesetzt, wenn
der Agent die Benutzer-Nachricht ausgab (`core/agent.ts`, nach GPU-Slot, Serverstart, Modell-Laden, Gedächtnis-/Wissenssuche,
Repo-Karte), und `runs.ts` sendete danach **kein** `SESSIONS_CHANGED`. Der Renderer lud die Liste direkt nach `runs.start` (zu früh) und
erst wieder bei done/error; sein optimistischer Titel galt nur für `state.session`, nicht für die Seitenleiste. Die App bekam den Titel
im Lauf nie und zeigte im Kopf `text.slice(0, 60)`. Alte Sitzungen mit Nachrichten und Standardtitel bekamen nie einen Titel.
Roter Test vorher: `test/welle26b-titel.test.ts` (5 von 6 rot: Liste „Neue Unterhaltung“, kein `sessions:changed`, kein Nachtragen).
- **Fix Hauptprozess**: `startRun` → `applyAutoTitle` (speichert sofort) + `SESSIONS_CHANGED` an Fenster und App; Rückgabe additiv
  `{ runId, title }`. `listSessions` trägt bei Altsitzungen (eigene Nutzer-Nachricht, Standardtitel, nicht umbenannt) den Titel
  nach (updatedAt bleibt). Regel zentral in `core/title.ts` (`titleForSend`, `titleFromUserContent`, `withSessionTitle`), kein Modell.
  Umbenannt (`titleManual`, jetzt auch in `SessionSummary`) bleibt; leer/nur Emoji bleibt „Neue Unterhaltung“.
- **Renderer**: `send` setzt den Titel optimistisch an Sitzung **und** Seitenleiste, die Antwort von `runs.start` hat das letzte Wort
  (`applySessionTitle`); Entwurf (Strg+N) über `expectReveal`. `mockApi` gleich.
- **App**: Titel aus der `run:start`-Antwort in Liste und Chat-Kopf (`applyTitle`), `refreshSessions` gleicht den Kopf ab
  (`syncOpenTitle`), kein `slice(0, 60)` mehr. Mock gleich.
- **TitleReveal** (PC `components/TitleReveal.tsx`, App `mobile/src/components/TitleReveal.tsx`, Logik `lib/titlereveal.ts` in beiden
  identisch): alter Titel weich nach rechts aus (opacity, x, Blur), neuer per `clip-path inset(0 100% 0 0) → inset(0 0% 0 0)`
  (expo.out) mit leuchtendem Lila-Blau-Streifen (#8b5cf6 → #7c9cf5) an der Kante, Buchstaben gestaffelt (eigene Spans, max. 64,
  y/Blur → scharf, power3.out), am Ende Glanz-Sweep; ~0,9 s, einmalig, danach wieder reiner Text mit Ellipsis. Nur beim echten
  Wechsel (Modul-Store je Ort + Sitzungs-ID): nicht beim ersten Rendern, Scrollen, Neu-Mount, Umbenennen. Reduced-Motion/Animationen
  aus/Fenster versteckt: sofort, keine Timeline. Keine framegate-Pause (Titel wechselt genau beim Laufstart; kurz, keine Dauerlast).
  `aria-label` = voller Titel, Spans `aria-hidden`. Eingesetzt: PC Seitenleiste (Kopfzeile zeigt keinen Chat-Titel), App
  Sessions-Liste und Chat-Kopf.
- **Tests**: `test/welle26b-titel.test.ts` (startRun → sofort in der Liste + Meldung, umbenannt bleibt, Altsitzung nachgetragen, leer),
  `test/welle26b-store.test.ts` (Seitenleiste optimistisch, Entwurf, umbenannt), `test/welle26b-reveal.test.tsx` (nur beim Wechsel,
  Reduced-Motion, Timeline-Aufbau gegen gsap-Nachbau, aria-label, Ellipsis-CSS, PC = App), `mobile/test/welle26b-titel.test.ts`
  (App-Liste und Chat-Kopf übernehmen den Titel). Kontaktbogen mit Playwright aus echter Timeline + CSS (6 Zeitpunkte).
- Beweis: `tsc` grün, `xvfb-run -a npx vitest run` grün, `npm run build` grün, `mobile: npm run build && npx vitest run` grün.
  Offen: `npm run smoke`/`npm run dist` am PC (Agent-Kern nicht geändert, nur `runs.ts`-Start).

## Welle 27 Teile A, B, D – kein unnötiges Neu-Einlesen, ehrliche Cache-Anzeige, Engine-Werte lesen (Punkte 1–7, 14–20, fertig, gegen Mock getestet)
Ursache laut Engine-Protokoll: ein Slot, kleiner Zwischenspeicher, Hybrid-Modell mit nur 8 Checkpoints –
jeder fremde Nebenaufruf zwischen zwei Hauptrunden verdrängt den Hauptverlauf, jede Änderung weiter vorne springt auf einen alten
Checkpoint. Forge ändert keine Server-Flags; Engine-Werte nur lesend.
- **1 Fix-Lauf mit frischem kleinem Kontext** (`RunOptions.freshContext`, `startRun({ fresh })` aus `pruefer-wire`): System + Tools +
  Auftrag (Aufgabe, Befunde, `changedFilesBlock`: geänderte Dateien des Laufs mit Umriss) statt 50k Verlauf. Nachrichten tragen `fixRun`
  (im Chat sichtbar wie bisher); spätere Läufe sehen den Fix-Lauf nur als Auftrag + „[Ergebnis des Fix-Laufs]“ (`collapseFixRuns`,
  deterministisch, hinten angehängt, `coverKeys` hält den komprimierten Stand gültig). Grund im Kontext-Dialog: „Fix-Lauf: frischer
  kleiner Kontext (gewollt)“, danach „Nach dem Fix-Lauf: wieder der volle Verlauf (gewollt)“.
- **2 Prüfer gebündelt**: kein Nachwärmen mehr nach Blind-Tester, Reparatur und jedem Schiedsrichter; genau ein Rückwechsel am Ende.
- **3/14 Lernen am Laufende**: `flushLearn` nicht mehr zwischen Etappen (eigener Systemprompt), sondern einmal am Laufende auf dem
  Hauptpräfix + angehängter Aufgabe (`learnConversation`, nur unterhalb der Kompressionsgrenze, sonst kurzer eigener Prompt; Fix-Lauf:
  sein eigener Kontext). **Zusammenfassung** (Kompression) ebenso als Fortsetzung des Verlaufs (`SUMMARY_HARNESS_PREFIX`, an die letzte
  Tool-Ausgabe gefaltet, `tool_choice none`); scheitert sie, wie bisher mit eigenem Prompt. Der Prüfer bleibt fremd (Unabhängigkeit).
- **4/16 Nachwärmen der Lauf-Sitzung** (`rewarmSession`): am Laufende bzw. nach dem Prüfer mit Sitzung/Modus/Modell des Chats (nicht des
  offenen Fensters), wartet in der GPU-Sperre, bricht ab, sobald ein Auftrag startet, und sendet nichts, wenn der Platz den Stand schon
  hält (`prewarm onlyIfCold`, `PrewarmResult.alreadyWarm`). Gesperrt, solange der Prüfer der Sitzung arbeitet (`setRewarmBlocked`).
- **5 Systemprompt stabil**: Prüfbefehl mit Dateiliste (`node --check a.js && …`, `py_compile …`) steht nur in fester Form im Präfix
  (`verifyPromptForm`), die Liste bildet `ctx.verifyCommand` bei jedem verify neu – eine neue Datei ändert den Systemprompt nicht.
  Steuerwörter, die das Präfix ändern (nur lesen, Prüfbefehl:, alles lesen, Etappen an/aus), gelten beim Vorwärmen
  (`prefixDirectiveOpts`, Entwurf aus dem Eingabefeld über `run:prewarm { draft }`, Schlüssel `prefixDirectiveSig`).
- **6 Ehrliche Prognose** (`predictCache` mit dem echten Slot-Inhalt, `slotReuse`): fremder/abgebrochener Aufruf → ~0 % mit Grund
  („Forge-Zwischenaufruf (Unabhängiger Prüfer) … – RAM-Cache 2 GB zu klein für 50k“ bzw. „… noch nicht gemessen“); abgebrochenes
  Vorwärmen zählt nicht als gefüllt (`lastForTag` überspringt es, Untergrenze über den Eintrag davor); Modell entladen → 0 %. Punkt
  „vorgewärmt“ wird nach jedem fremden Aufruf gelöscht (`kv:slotDisplaced`). App: Grund in der Wartezeile.
- **7 Kontext-Dialog**: Tabelle mit „aus Cache“ (cache_n), „neu eingelesen“ und „neu eingelesen wegen …“ je Runde (auch ohne
  Fehltreffer: „neue Nachrichten angehängt“, „Erster Aufruf dieses Chats seit dem Start von Forge“); App: Liste „wegen: …“.
- **15 Huckepack-Kompression**: hält der Platz den Hauptverlauf bekanntermaßen nicht (fremder Aufruf ohne Rückweg aus dem RAM-Cache,
  Modell laut `/running` entladen) und ist der Verlauf über 25k, werden vor dem ersten Request alte Tool-Ausgaben gekürzt (Ziel 15k,
  ohne Modellaufruf). Unbekannter Stand (Neustart von Forge) zählt nicht.
- **17 Engine-Werte** (`src/core/llm/engine.ts`, neu): `GET /running` (cmd → `--cache-ram`, `--ctx-checkpoints`,
  `--checkpoint-min-step`, `--parallel`, `--slot-save-path`, `-c`, ttl) und `/props` (Architektur; nur bei geladenem Modell, sonst würde
  llama-swap laden). RAM-Cache-Passung lernt Forge aus cache_n nach Nebenaufrufen (`learnRamFit`, gespeichert in
  `engine-info.json` je Plattform+Modell) – keine festen MiB/Token, keine Plattform-Annahme.
- **18 Template-Selbsttest** (`runTemplateTest`, `POST /upstream/<modell>/apply-template` bzw. `/apply-template`, erfundene
  Nachrichten, einmal je Modellstart): steht die Denkstufe vorne, bleibt sie je Chat fest (`Session.effort`, Hinweis im Chat); prüft
  „Runde N Präfix von N+1“. Ergebnis im Doktor (Punkt „Engine (KV-Cache)“) und im Kontext-Dialog; 404 → still übersprungen.
- **19 Byte-Gleichheit**: Tests belegen Runde N ⊂ Runde N+1, letzte Anfrage Lauf 1 ⊂ Vorwärmen ⊂ erste Anfrage Lauf 2 – auch nach
  Etappen und nach einem Fix-Lauf.
- **20 Slot sichern/laden** (`withSavedSlot`, nur wenn `--slot-save-path` im cmd): vor dem Prüfer `/slots/0?action=save`
  (`forge-<sitzung>.bin`), danach `restore` + Nachwärmen; cache_n < 80 % → für die Sitzung aus. Nur eigene `forge-*.bin` werden gelöscht.
- Tests: `test/welle27-cache.test.ts` (22: Fix-Prompt klein, Zusammenklappen, Prognose 0 % mit Grund, abgebrochenes Vorwärmen,
  Slot-Meldung, Grund je Runde, cmd-Parser, /running, RAM-Passung, Template-Selbsttest, Doktor, Slot-Save/Restore inkl. Rückfall,
  Systemprompt bei neuer JS-Datei, Steuerwörter beim Vorwärmen, Präfix-Ketten, Huckepack nur bei kaltem Slot, Lernen am Ende mit
  Hauptpräfix), `test/welle27-ui.test.tsx` (4); Mock-Server um `/running`, `apply-template`, `/slots/0`, `/upstream/<m>/props`
  erweitert; `welle13c-abschluss.test.ts` an die Zusammenfassung als Fortsetzung angepasst. Geprüft: tsc, vitest (xvfb), build,
  mobile build + vitest.
- Offen: `smoke` und `dist` (echtes Modell), task9 erneut am PC (Einlesezeit vergleichen); ob `apply-template`/`/running cmd`
  bei der installierten llama-swap-Version so antworten, zeigt der Doktor.

## Welle 25b – Holo-Effekt wie ein Ausweis-Siegel (fertig, Vorschau mit Playwright geprüft)
- **Winkelabhängige Folie** (`lib/holo.ts`, PC = App): aus der geglätteten Neigung entstehen drei neue CSS-Variablen –
  `--holo-i` (Leuchtkraft, periodisch 0,6..1,0, Maximum in Ruhelage und alle 11°, **nie unsichtbar**), `--holo-hue` (Farbphase,
  14° Farbton je Grad Neigung → schon 3° Neigung = deutlicher Farbwechsel) und `--holo-shift` (wanderndes Pastell-Band, 4 % je
  Grad). Glättung, Begrenzung, Pause- und Sichtbarkeits-Logik unverändert; reduzierte Bewegung = statisch mit mittlerer
  Leuchtkraft 0,8 ohne Farbwandern. Das Verblassen zu Weiß im Referenzvideo war ein Artefakt (unscharf) und ist bewusst NICHT
  nachgebaut.
- **Holo-Siegel** (`mobile/src/components/HoloSeal.tsx`, CSS `.holo-seal` in der gemeinsamen `styles/holo.css`): kleines
  abgerundetes Rechteck mit perlweißer Grundplatte, Pastell-Regenbogen-Folie (nahtlos kachelnder, schräg gedrehter Verlauf +
  gegenläufiges Glanzband), feinen Beugungslinien, Schrift ausgespart (SVG-Maske `sealMask`, `textLength` hält Maske und
  Prägung deckungsgleich) und geprägt (dunkle Kante, Lichtkante wandert mit). Hochkant oder quer; `holo=false` = gedämpft grau.
- **Forge Pass** (App-Status): Siegel „VERBUNDEN“ (Holo) bzw. „OFFLINE“ (gedämpft, ohne Holo) hochkant rechts mit Hilfetext,
  Forge-Logo als Holo-Prägung (Folie auf die Logo-Form maskiert), feines diagonales Sicherheitslinien-Muster (`GUILLOCHE_URL`,
  zwei verdrehte Wellenlinien-Scharen, Deckkraft 0,09, abschaltbar per `guilloche={false}`). Karte bleibt dunkel; Folie auf der
  Karte jetzt dezent (Deckkraft 0,13 × Leuchtkraft), kräftig nur auf dem Siegel.
- **Holo-Logo** (Koppelbildschirm, PC Willkommen): Folie mit `--holo-i` und `--holo-hue` – blitzt beim Kippen auf und wechselt die
  Farbe statt konstant zu schimmern.
- Tests: `test/welle25b-holo.test.ts` (Leuchtkraft max/min/nie unter 0,6, Farbwandern bei 3°, Reduced Motion, Masken,
  Guilloche, PC und App rechnen über ein Neigungsraster identisch, CSS), `mobile/test/welle25b.test.ts` (Siegel, Forge Pass
  verbunden/offline, Guilloche abschaltbar, Folie Karte dezent/Siegel kräftig), `test/welle25-holo.test.ts` angepasst.
- Vorschau: Playwright-Render der echten Komponenten + CSS bei 8 Neigungen (lokal im Scratch-Ordner, keine Bilder im Repo).

## Welle 27 Teil C – Kontext-Wachstum durch Lesen (Punkte 8–13, fertig, gegen Mock getestet)
- **8 Bereichs-Dedup** (`src/core/context/read-ledger.ts`, neu; `ToolContext.readLedger`): Forge merkt sich je Datei, welche Zeilen in
  welcher Fassung in welcher Tool-Ausgabe stehen. Steht ein angefragter Bereich unverändert und **ungekürzt** im aktuellen Verlauf,
  liefert `read_file` nur „Zeilen a-b unverändert seit Schritt N (siehe dort)“ (Kopfzeile + `hash(a-b)` bleiben); bei Überlappung nur
  die fehlenden/geänderten Zeilen plus Verweis. Nach `edit_file` an anderer Stelle werden die Nummern verschoben („dort als Zeilen
  100-150, seitdem um +2 verschoben“). Ausgaben, die `dropToolOutputs`/Umriss gekürzt oder die Zusammenfassung entfernt hat, zählen nicht
  mehr (`toolOutputInContext`); unbemerkte Änderungen (run_command, Hook, write_file) verwerfen das Buch der Datei (Datei-Hash). Kurze
  bekannte Stücke (< 6 Zeilen) werden mitgeliefert. Abschaltbar mit dem Schleifen-Wächter (`loopGuard: false`). Append-only: frühere
  Nachrichten bleiben unverändert.
- **9 `edit_file` liefert den Ausschnitt**: neue Zeilen ±3 im `NNN|`-Format mit `hash(a-b)` und „Zeilen ab X (vorher ab Y) um ±k
  verschoben“; große Einfügungen (> 60 Zeilen) nur die Ränder. Der Ausschnitt zählt für den Dedup als im Verlauf; `dropToolOutputs`
  kürzt ihn wie bisher zu „[Ausgabe entfernt – N Zeilen, ok]“.
- **10 Lese-Zähler je Datei** (ganzer Lauf, kein Reset durch Änderungen; grep anteilig: 40 gezeigte Zeilen = 1 Lesung): ab 4 Hinweis an
  der Ausgabe, ab 8 bei Bereichen über 40 Zeilen nur Umriss (später nur als Verweis) + seit dem letzten Lesen per edit_file geänderte
  Zeilen, die nicht mehr im Verlauf stehen, mit Hinweis „grep, dann gezielt höchstens 40 Zeilen lesen“ (kleine Bereiche gehen weiter).
- **11 `grep`**: Parameter `context` (wie `-C`, Standard 0, max 5; Kontext `pfad-zeile- text`, Gruppen `--`), Zeichengrenze 6000 über
  `trimOutput(…, maxChars)`.
- **12** `read_file` Standard 120 Zeilen ab `start_line` (max 300; kleine Dateien ohne Bereich weiter ganz), dazu Zeichengrenze 11 000
  (am Ende kürzen statt Mitte – sonst hielte das Buch ungesehene Zeilen für bekannt). `run_command` max 8000 Zeichen
  (`RUN_COMMAND_MAX_CHARS`; verify und andere Tools weiter 12 000).
- **13 Systemprompt** Regel 2: „Nach edit_file nicht neu lesen – die neuen Zeilen stehen mit Nummern in der Ausgabe.“ (einmalige
  Präfixänderung, Tool-Beschreibungen read_file/edit_file/grep ebenso).
- Messung (Test, task9-ähnlich: 1500 Zeilen, 30 Lesungen à 120 Zeilen, 10 Edits): Tool-Ausgabe ~47 700 → ~13 100 Tokens (−72 %).
- Tests: `test/welle27-lesen.test.ts` (19, u. a. Dedup-Notiz, Teilüberlappung, Dedup nach Edit, kein Dedup nach Kompression,
  Ausschnitt, Zähler 4/8, grep -C, Grenzen, Agent mit Mock-Server); angepasst `loopguard.test.ts` (Kompressionstest füllt den Verlauf
  mit anderen Dateien), `readdiet.test.ts` (max 300). Geprüft: tsc, vitest (xvfb), build.
- Offen: `smoke` mit echtem Modell + task9 erneut am PC (Einlesezeit vergleichen).

## Welle 26 – Automatische Chat-Titel (ohne Modell) + Live-Schritt als Code-Block (fertig, gegen Mock getestet)
- **A. Titel regelbasiert** (`src/core/title.ts`, `autoTitle`): KEIN LLM-Aufruf (ein Slot in llama-swap, kein Verdrängen des
  Prompt-Caches), 0 Tokens, der Titel geht nie ans Modell. Code-Blöcke, Stacktraces, Pfad-Listen, Tabellen, Harness-Block und
  Anhänge zählen nicht; bei Spezifikationen gilt die erste aussagekräftige Überschrift (nicht „Kontext“/„Details“), sonst der erste
  Satz mit Inhalt. Grüße, Höflichkeiten, Emojis und Einleitungen (DE/EN: „Ich will/möchte/brauche …“, „Kannst du bitte …“,
  „Schreib/Bau mir …“, „I want …“) fallen weg. Muster: „Tool, mit dem ich X kann“ → „Tool: X“, „Fix den Bug in a.ts, wo …“ → „Bug in
  a.ts beheben“, Fragen bleiben Fragen ohne „?“, eingefügter Fehler → „Fehler: TypeError …“, nur Code → „Code: <erste Zeile>“.
  Dateinamen/Befehle bleiben klein (parser.ts, npm …), Akronyme/Sprachen bleiben. Max. 48 Zeichen an der Wortgrenze mit „…“, kein
  Punkt am Ende; Fallback = bisheriges Verhalten (erste 60 Zeichen).
  Beispiele: „Ich will ein Tool, mit dem ich PDF-Dateien analysieren kann“ → „Tool: PDF-Dateien analysieren“; „Fix den Bug in
  parser.ts wo …“ → „Bug in parser.ts beheben“; „Kannst du mir erklären, wie Promises in JavaScript funktionieren?“ → „Wie Promises in
  JavaScript funktionieren“; „Hallo! Kannst du mir bitte ein Python-Skript schreiben, das CSV-Dateien zusammenführt? Danke!“ →
  „Python-Skript, das CSV-Dateien zusammenführt“; „# Spezifikation: Rechnungs-Export als CSV …“ → „Rechnungs-Export als CSV“.
- **Nie überschreiben:** neues Feld `Session.titleManual` (gesetzt von Umbenennen bzw. `setSessionMeta` mit Titel); alte Sitzungen
  ohne Feld behalten ihren Titel (ersetzt wird wie bisher nur „Neue Unterhaltung“). Gleiche Regel im Hauptprozess
  (`sessions.appendMessages`/`sessionTitleFor`), Laufliste (`runs.ts`), PC-Store (sofortiger Titel) und Browser-Mock. Die App setzt
  keine Titel selbst (kommt vom PC).
- **B. Live-Schritt-Anzeige** (rein Anzeige, kein Token, Modell-Request unverändert): Ursache – Befehle standen in einzeiligen
  `nowrap`-Kopfzeilen (App `.step-h .arg`/Live-Zeile, PC `.step-text`/`.tool-arg`), Zeilenumbrüche verschmolzen („# SizeOfHeaders (4)
  at 0x4c # CheckSum…“), und das Live-Ereignis `tool_pending` machte aus `\n` ein Leerzeichen. Jetzt:
  - `pendingPathFromArgs` behält `\n`/`\t` (nur Anzeige-Ereignis; Kopfzeilen bleiben einzeilig: erste Zeile „(+N Zeilen)“).
  - Neuer Block **CodeLive** (App `mobile/src/components/CodeLive.tsx`, PC `src/renderer/src/components/CodeLive.tsx`, Logik
    `lib/codeview.ts` je Seite, ein Test vergleicht beide): Kopf „$ python3 - <<'EOF'“ bzw. Datei (write_file/edit_file), Rumpf
    bytegenau über ExactPre (pre-wrap, tab-size 4, Monospace, Steuerzeichen sichtbar, Kürzung > 20 000 Zeichen nur mit Hinweis),
    dezente Hervorhebung mit dem vorhandenen highlight.js. Eingeklappt max. 12 Zeilen mit Ausblendverlauf und Hinweis „N von M Zeilen
    ausgeblendet – antippen zeigt alles“; während des Streamings scrollt der Block ans Ende (Verlauf dann oben). Antippen/Klick klappt
    auf/zu.
  - Eingebaut: App – Live-Schritt beim Streamen, laufender Schritt (auch bei zugeklappter Gruppe), aufgeklappter Schritt; PC –
    Live-Zeile `w8-live-step` und laufender Schritt in der Schrittliste (aufgeklappt zeigt die Werkzeug-Karte die Argumente wie bisher).
- **Tests** `test/welle26-titel.test.ts` (41: viele erfundene DE/EN-Prompts, Spezifikation, Pfade, Stacktrace, Code, Emoji, leer,
  Länge, Umbenennen/alte Sitzungen, Titel nicht im Request), `test/welle26-anzeige.test.tsx` (PC), `mobile/test/welle26.test.ts`
  (App): `\n` im textContent, pre-wrap/tab-size im CSS, Einklappen mit Hinweis, Aufklappen, Live-Scroll, Kürzungshinweis,
  Live-Ereignis behält Umbrüche. Testing Library ist im Projekt nicht installiert (keine neue Abhängigkeit) – statisches Rendern
  mit `renderToStaticMarkup`, Auf-/Zuklappen über beide Zustände. Geprüft: tsc, xvfb-run vitest (alle; die Electron-E2E
  `w18a-autoscroll` war einmal unter Last rot und einzeln grün), npm run build, mobile build + vitest. Nicht mit echtem Modell getestet.

## Welle 25 – Neues Logo + Holo-Effekt (fertig, ohne Modell getestet)
- **Logo**: glühendes, facettiertes Metall-„F“ (9° geneigt, Fasen mit Licht/Schatten, Grat-Facetten, Verlauf Lila #8b5cf6 → Blau
  #7c9cf5), oberes Balkenende glüht (#ff9a4d → #ffd27a) mit Funke. Unter 48 px eine vereinfachte, kräftigere Fassung (lesbar bei 16/24 px).
  Master-SVGs `assets/logo/forge.svg`, `forge-fg.svg` (Safe-Zone 66/108), `forge-bg.svg` (#0e0f1a + Lila-Schimmer), `forge-mono.svg`,
  `forge-glyph.svg`.
- **Generator** `scripts/icons.mjs` (`npm run icons`, devDeps `@resvg/resvg-js`, `png-to-ico`; ersetzt `scripts/make-icon.mjs`). Erzeugt
  und eingecheckt: `build/icon.png` (512) + `build/icon.ico` (16–256), Android `mipmap-*/ic_launcher(_round|_foreground|_background|_monochrome).png`
  (mdpi–xxxhdpi), `mipmap-anydpi-v26/ic_launcher*.xml` mit `<monochrome>` (Themed Icon ab Android 13), `drawable-*/ic_stat_forge.png`
  (weiß/transparent), alle `splash.png` (port/land), `values/ic_launcher_background.xml` (#0E0F1A); Capacitor-Roboter
  (`drawable-v24/ic_launcher_foreground.xml`, `drawable/ic_launcher_background.xml`) entfernt; Splash-Hintergrund in styles.xml #0E0F1A.
  Außerdem `src/renderer/src/lib/logo.ts` + `mobile/src/lib/logo.ts` (Inline-SVG + Maske) und das statische Logo im Lade-Splash
  (`src/renderer/index.html`). Tray-/Dateimanager-Symbol (`src/main/tray-icon.ts`) zeichnet denselben Umriss (Test vergleicht).
- **Holo-Komponente** (`lib/holo.ts` PC = App, `styles/holo.css` PC = App, Test prüft Gleichheit): Ebenen Logo, Holo-Folie
  (Regenbogen-Pastell, color-dodge, auf Logo-Form maskiert), Glitzer (feTurbulence), Glanzlicht (radial an der Lichtposition), Kantenlicht.
  CSS-Variablen `--rx/--ry/--px/--py/--nx/--ny` → `perspective(600px) rotateX/rotateY`. App: `deviceorientation` ohne Plugin,
  Kalibrierung beim Einblenden, rAF-Lerp, ±15°, Leerlauf-Drift ohne Sensor, Antippen = Glanz-Sweep + Haptik-Tick. PC: `pointermove`,
  Zurückfedern beim Verlassen des Fensters, 30 fps (framegate). Listener nur bei Sichtbarkeit (IntersectionObserver + visibilitychange),
  Pause wenn das Modell arbeitet, `prefers-reduced-motion` = statisch. Kein WebGL.
- **Einsatzorte**: App-Koppelbildschirm (`Pair.tsx`, Logo 140 px über dem Schriftzug), App-Status: Karte **„Forge Pass“**
  (`components/ForgePass.tsx`, 1,586:1, Gerät aus dem User-Agent, Build + Commit, PC, „verbunden seit“ – neues Store-Feld `connectedAt`),
  PC-Willkommen-Seite (`HoloLogo.tsx` über dem Titel).
- **Tests** `test/welle25-holo.test.ts`, `test/welle25-icons.test.ts`, `test/welle25-ui.test.tsx`, `mobile/test/welle25.test.ts`, angepasst
  `test/welle18-tray-icon.test.ts` (nur erfundene Daten, Sensor/Fenster/rAF als Attrappen). Geprüft: tsc, vitest (alle), npm run build,
  mobile build + vitest, `npx cap sync android`. Der Gradle-Bau (aapt) läuft nur in der CI (lokal kein Android-SDK).
- Am PC und Handy: App updaten → neues Homescreen-Symbol (Android 13+: „Design-Symbole“ einfarbig). Koppel-Seite bzw. Status → Forge Pass
  öffnen und das Handy neigen. PC: `npm run dist` für das neue Forge.exe-Symbol.

## Fix App: riesiges Symbol in Warteschlange/Steuer-Nachricht (fertig)
- Ursache: `<Icon className="">` in `.queue-item` hatte keine Größe, das SVG füllte die ganze Breite und verdeckte den Text.
- Fix: `.queue-item > svg { 16px; flex: none }` in `mobile/src/styles/app.css`, Test `mobile/test/queue-icon.test.ts`. Mobile-Tests und -Build grün.

## Welle 24 – Lesebestätigung an Benutzer-Nachrichten + „Weiter“ in der App für alle Endgründe (fertig, gegen Mock getestet)
- **Status je Benutzer-Nachricht** (Feld `ChatMessage.delivery`, Logik `src/core/delivery.ts`, App-Kopie `mobile/src/lib/delivery.ts`):
  ✓ **gesendet** (angenommen bzw. in der Warteschlange), ✓✓ **gelesen** in Forge-Lila (erster Einlese-Fortschritt `wait_progress prompt`
  bzw. erstes Token bzw. Laufende ohne Abbruch; Steuer-Nachrichten erscheinen erst beim Einspeisen und gelten damit als gelesen),
  **! nicht zugestellt** (Lauf-Start fehlgeschlagen bzw. fataler Fehler vor dem Einlesen) mit Knopf „Neu senden“. Ohne Feld (alte Chats) = gelesen.
- **Main** (`runs.ts`, `deliveryTracker`): die Nachricht mit `runId` des Laufs wird als „gesendet“ gespeichert; der Wechsel wird in der
  Sitzung gespeichert (`sessions.setMessageDelivery`) und als Lauf-Ereignis `delivery { runId, createdAt, state }` an PC und App gemeldet.
  Das Feld geht nie ans Modell (`toOpenAiMessages`), der KV-Präfix bleibt byte-gleich.
- **Anzeige** neben Kopieren/Bearbeiten/Zurückspulen (`MessageActions.DeliveryStatus`): relative Zeit („vor 1 Minute“, absolute Zeit als
  Tooltip), Häkchen mit Tooltip „Gelesen von Forge“ / „Gesendet“ / „Wartet in der Warteschlange“ / „Nicht zugestellt …“. App:
  `UserStatus` unter der eigenen Nachricht (Antippen zeigt den Text, kein Hover).
- **Zusatz „Weiter“ in der App:** Die App verpasste das Laufende oft (im Hintergrund/Verbindung weg) – dann fehlte die Karte, z. B. am
  Rundenlimit. Jetzt steht Endgrund und „Weiter“ in der Laufliste (`RunSummary.endReason/canContinue/endMessage`); die App ergänzt die
  Karte daraus beim Verbinden und bei jeder Listenänderung (`offersFromRuns`, nur der jüngste Lauf je Chat, geschlossene Karten kommen
  nicht wieder). Absturz-Fortsetzen: `run:interrupted`/`run:interruptedDismiss` sind für die App freigegeben (`offersFromInterrupted`,
  gleicher Text wie am PC). Endgrund-Liste `RUN_END_REASONS` an PC und App, ein Test vergleicht Liste und Texte.
- **Tests** `test/welle24-lesebestaetigung.test.ts`, `test/welle24-runs.test.ts`, `test/welle24-ui.test.tsx`, `mobile/test/welle24.test.ts`
  (nur erfundene Daten): gesendet → gelesen (Fortschritt, erstes Token), Modell-Laden zählt nicht, Fehlstart → nicht zugestellt, Abbruch
  bleibt gesendet, Steuer-Nachricht ohne Feld, Tooltips, relative Zeit, Feld nicht im Request, Speichern in der Sitzung, Main meldet und
  speichert, Store am PC (sofort gesendet, Start scheitert → nicht zugestellt, Neu senden), App-Reducer/Anzeige, Karte „Weiter“ für jeden
  Endgrund (Ereignis und verpasstes Ende aus der Laufliste), Absturz-Hinweis, Endgrund-Liste PC = App. Geprüft: tsc, vitest (alle),
  npm run build, mobile build + vitest. Nicht mit echtem Modell getestet (smoke braucht llama-swap).

## Welle 23 – Schleifen-Bremse auch bei erfolgreichen Wiederholungen (fertig, gegen Mock getestet)
Anlass: In task9 hat das Modell rund 30-mal abwechselnd `readelf -S /bin/ls | grep "[ 2]"` und `xxd -s 0xb421b8 -l 64 /bin/ls`
ausgeführt, immer grün und mit derselben Ausgabe. Die Bremse zählte bisher nur rote Schritte.
- **Erkennung** (`src/core/review/loop-brake.ts`, `LoopBrake.observeRepeat`, `loopOutputKey`): Schlüssel = Befehl bzw. Tool + Argumente
  (Leerraum vereinheitlicht, `exactCallKey`) + Hash der Ausgabe ohne Laufzeiten („exit 0 in 429ms“, „1.2s“), Uhrzeiten, Datumsangaben
  und Harness-Anhänge. Kommt derselbe Schlüssel 3-mal in den letzten 10 Schritten vor, zählt er als Wiederholung, egal ob grün oder rot
  (A-B-A-B eingeschlossen). Lesende Befehle (readelf, xxd …) zählen hier mit; Lese-Tools (read_file, grep …) bleiben beim
  Lese-Wächter (`repeatIgnore` im Agenten), Ablehnungen, Zeitlimits und NEUTRAL-verify zählen nicht.
- **Stufen** wie bisher: ab 3 Hinweis an der Tool-Ausgabe („Du führst dieselben Befehle mit demselben Ergebnis wiederholt aus – die
  Antwort ändert sich nicht. Nutze das Ergebnis und mach mit dem nächsten Schritt weiter.“), ab 6 hält der Lauf an (Grund `loop`) und
  die Rückfragen-Karte aus Welle 21 („Schleife erkannt“: Weiter / Anders versuchen / Stopp / Sonstiges) fragt; der Kartentext nennt
  jetzt beide Fälle (PC und App). Der höhere Zähler (fehlgeschlagen bzw. gleiches Ergebnis) bestimmt den Hinweis.
- **Fortschritt setzt zurück**: eine Datei geändert, eine neue Ausgabe (Schlüssel im Fenster noch unbekannt), verify grün, eine
  Nachricht des Benutzers. Die task8-Folge (verschiedene sed-Korrekturen, wechselnde Fehler) bleibt still.
- Hinweise nur an Tool-Ausgaben, KV-Präfix unverändert.
- **Tests** `test/welle23-schleife.test.ts` (nur erfundene Daten; im Agenten-Test ersetzen kleine Skripte „readelf“/„xxd“ die echten
  Programme): A-B-A-B grün → Hinweis bei 3, Anhalten bei 6; gleiche Befehle mit anderer Ausgabe still; selten wiederholt still; Lese-Tools
  und Ablehnungen zählen nicht; Rücksetzen durch Datei, neue Ausgabe, Benutzer; task8-Folge still; Agent: Hinweis/Anhalten an der
  Tool-Ausgabe, Grund loop, Präfix byte-gleich. Geprüft: tsc, vitest (alle), npm run build, mobile build + vitest. Nicht mit echtem
  Modell getestet (smoke braucht llama-swap).

## Welle 21 – Rückfragen mit Antwort-Auswahl wie Claude Desktop (fertig, gegen Mock getestet)
- **1. Tool `ask_user`** (`core/tools/ask_user.ts`, Logik `core/ask.ts`): 1–4 Fragen, je Überschrift, Fragetext, 2–4 Optionen (Label +
  kurze Beschreibung), `multiSelect`, optional empfohlen (Label/Index oder „(empfohlen)“ am Label). „Sonstiges“ mit Freitext fügt Forge
  selbst an (vom Modell genannte „Sonstiges/Andere“ fallen weg). kind `read`, keine Berechtigungsfrage, im Plan-Modus erlaubt. Steht am
  ENDE der festen Tool-Liste (einmalige Präfix-Änderung, danach byte-stabil). Systemprompt (TAIL): „Rückfragen mit Auswahl nur über
  ask_user und nur bei echter Mehrdeutigkeit – nie für Bestätigungen …“. Die Rückfrage per Text bleibt erlaubt.
- **2. Ablauf:** `RunOptions.askUser` / `ToolContext.askUser`; der Agent meldet `ask_user { runId, askId, questions }` und wartet ohne
  Zeitlimit. Main (`runs.ts`: `pendingAsks`, `replyAsk`, `pendingAskList`) prüft die Antwort gegen die Fragen (`sanitizeAskAnswers`), meldet
  `ask:resolved` an alle Geräte; Stopp bzw. Laufende beantwortet offene Fragen mit null („nicht beantwortet“), auch ohne Host bricht das
  Tool beim Abbruch-Signal sofort ab. Tool-Ergebnis: „Antwort des Benutzers: Frage 1 (Überschrift): A, C; Sonstiges: …“. Ohne Kanal
  (Bench/Tests/Vorwärmen) entscheidet das Modell selbst. IPC `ask:reply`, `ask:pending`, `ask:resolved`.
- **3. Karte am PC** (`components/AskCard.tsx`): Radio-Buttons bzw. Checkboxen, Beschreibung darunter, „Empfohlen“-Marke, „Sonstiges“
  immer mit Textfeld, mehrere Fragen als Reiter; Tasten 1–4 wählen (Ziffer danach = Textfeld), Enter sendet, Pfeile wechseln die Frage,
  Esc zurück zu den Tasten. Forge-Lila, GSAP-Einblendung (`popIn`), „Auftrag stoppen“. Benachrichtigung + Taskleisten-Blinken, wenn das
  Fenster nicht im Fokus ist („Forge hat eine Frage“). Schiedsrichter „mehrdeutig“ (PrueferCard) und „Schleife erkannt“ (LoopCard,
  Sonstiges = eigene Anweisung → `continueWith`) nutzen dieselbe Karte (`lib/ask-cards.ts`).
- **4. App:** Sheet `AskSheet` mit derselben Form (`AskForm`, Logik-Kopie `mobile/src/lib/ask.ts`, `ask-cards.ts`), Push-Benachrichtigung
  im Hintergrund, Antwort über den Fernzugriff (Kanäle `ask:reply`/`ask:pending` in ALLOWED_CALLS, `ask:resolved` in FORWARD_EVENTS,
  offene Fragen im Verbindungs-Schnappschuss). Schiedsrichter- und Schleifen-Karte ebenfalls mit der Form. Mock (PC und App): Stichwort
  „rückfrage“/„frag mich“ im Auftrag zeigt erfundene Beispiel-Fragen.
- **Tests:** `test/welle21-ask.test.ts` (Schema, Bereinigung, Single/Multi, Sonstiges, KV-Präfix, Systemprompt, Kopien gleich, echter
  Agent gegen Mock-Server: Pausieren/Fortsetzen, Stopp während der Frage, Plan-Modus, ohne Kanal, ungültige Fragen), `welle21-runs.test.ts`
  (Main: Warten, Prüfung der Antwort, ask:resolved, Stopp, Fernzugriff-Freigabe), `welle21-ui.test.tsx` (Karte, Store, Schiedsrichter,
  Schleife, App-Reducer), `mobile/test/welle21.test.ts`. Angepasst: Plan-Tool-Liste (`agent.test.ts`), Kompressions-Test (Fenster 21000
  wegen längerer Tool-Liste), Schleifen-Karte PC/App (Optionen statt Knöpfe). Geprüft nach dem Zusammenführen mit Welle 20/22: tsc,
  `xvfb-run -a npx vitest run` (2008 grün), `npm run build`, `mobile`: build + vitest (132 grün). Nicht geprüft: echtes Modell
  (`npm run smoke`), `npm run dist`, echtes Handy, Windows lokal (CI).

## Welle 22 – Unabhängiger Prüfer: Fehler aus task8 (fertig, gegen Mock und echtes g++ getestet)
Anlass: Bei task8 (C++17, header-only, AUFGABE.md) meldete der Prüfer „ungeprüft“ mit 0 gelaufenen Tests; der echte Masken-Fehler in
`sign_extend` blieb unentdeckt.
- **1. Spracherkennung:** `project-profile.ts` erkennt header-only C++ (nur `.h`) am Inhalt (`namespace`, `std::`, `template`,
  `class`, `constexpr`, `nullptr`, `<vector>`/`<cstdint>` …) oder an der Angabe „C++“ in Aufgabe/AUFGABE.md/README/SPEC.md. Standard:
  Aufgabe → Spezifikationsdatei → compile_commands.json/CMake → C++17 (`cxxStd`, `langNote` im Profil und im Prompt). Testendung immer
  `.cpp`; ein als `.c` gelieferter Test wird umbenannt (`normalizeTestNames`), gebaut mit `g++ -std=c++NN`, nie `gcc -std=c11`.
- **2. Blind-Tester:** bekommt den ERSTEN Benutzerauftrag des Chats (spätere eigene Aufträge als Ergänzung, „weiter“/Plan wie F2) und
  alle Spezifikationsdateien (AUFGABE.md, ANGABE*, SPEC*.md, README*, TASK*.md, docs/*.md und jede in der Aufgabe genannte Textdatei) im
  vollen Wortlaut, zusammen höchstens 40 000 Zeichen (gekürzt nur mit Hinweis). Header-Umriss findet jetzt auch einzeilige
  Inline-Funktionen, mehrzeilige Köpfe, Templates und Deklarationen; Körper kommen nie in den Prompt.
- **3. Technische Testfehler:** neues Modul `src/core/verify/test-repair.ts`. Scheitert ein Prüftest am Bau-Schritt mit Fehlern in der
  Testdatei selbst (Endung/Compiler, Standard, Include, Pfad, Linker, Namensraum, Syntax), wird er vor dem Schiedsrichter repariert –
  automatisch (`.c` → `.cpp`, Marke `// forge-std: c++NN`) oder über eine kurze Reparatur-Runde des Blind-Testers mit der Fehlermeldung
  (Erwartungen bleiben) – und erneut ausgeführt; höchstens 2 Reparaturen je Test. Fehler im Projektcode (z. B. im eingebundenen Header)
  sind kein Testfehler. Bleibt es technisch kaputt: „nicht ausgeführt (technisch)“ (Namensraum/Linker gehen an den Schiedsrichter, weil
  ein Symbol im Code fehlen kann). Der Schiedsrichter verwirft nur noch inhaltlich falsche Erwartungen. Eingriff in `referee.ts` nur am
  Schleifenanfang (`repairTechnical`, `markTechnicalLeft`).
- **4. 0 Tests gelaufen:** neue Einstufung `pruefer_fehler` – Kopf „Prüfer konnte nicht testen – Ursache: …“ (rot, PC und App), Ursache
  konkret (Kompilierfehler in den Tests mit erster Fehlerzeile, Werkzeug fehlt mit Installationsbefehl, Blind-Tester nicht erreichbar,
  alle verworfen …). Ein Kompilierfehler allein zählt nicht als gelaufener Test (`PrueferStep.build`). „ungeprüft“ bleibt nur bei
  abgelehnter Freigabe.
- **5. Regressionstest:** `test/w22-pruefer-task8.test.ts` (11): erfundenes header-only C++17-Projekt (`mem/bits.h` mit absichtlichem
  Masken-Fehler, AUFGABE.md mit `sign_extend(0xFFFF1F,5) == -1`), Mock-Blind-Tester liefert den Test als `.c` → als `.cpp` mit echtem
  `g++ -std=c++17` gebaut, rot an der Erwartung, Schiedsrichter-Mock code_falsch, Fix, danach belegt.
- **Tests:** zwei bestehende Erwartungen angepasst (leerer/werkzeugloser Bericht ist jetzt `pruefer_fehler`; Aufgabe = erster Auftrag +
  Auftrag des Laufs). Geprüft: tsc, `xvfb-run -a npx vitest run` (1987 grün), `npm run build`, `mobile`: build + vitest (129 grün). Nicht geprüft: echtes
  Modell (`npm run smoke`), `npm run dist`, Windows lokal (CI).

## Welle 20 – Feinschliff aus dem echten task8-Lauf (fertig, gegen Mock getestet)
- **1. Zusammenfassen/Bremse:** Die Anzeige „N× derselbe Befehl (rot)“ fasst nur noch wirklich identische Befehle zusammen
  (`exactCallKey`, Leerraum normalisiert; PC `core/review/loop-brake.ts`, App `mobile/src/lib/loop.ts`). Die Schleifen-Bremse zählt
  einen ähnlichen Befehl nur mit gleichem Fehler-Fingerabdruck – ein anderer Fehler ist Fortschritt (Pendeln zählt je Fehler getrennt).
  Die Bremse selbst bleibt drin (3 Hinweis, 6 Anhalten bei wirklich gleichem Fehler).
- **2. Testprogramme im Projekt:** neue Systemprompt-Regel 6b (einmalige Präfix-Änderung): eigene Test-/Probeprogramme nach /tmp bzw.
  %TEMP% oder `.forge/tmp/`. Erkennung `core/tools/stray-binaries.ts`: neue, ungetrackte a.out/*.o/*.obj/*.exe bzw. ELF/PE/Mach-O-
  Dateien nach einem ändernden `run_command` → Hinweis an der Tool-Ausgabe + Ereignis `stray_files`; die Fertig-Karte zeigt die Liste mit
  „Aufräumen“ (IPC `run:clean-stray`, `main/stray-files.ts` löscht nur gemeldete, noch binäre Dateien im Projekt; nie automatisch,
  nicht über den Fernzugriff). build/, node_modules/, .git/, .forge/ und git-ignorierte Dateien zählen nicht.
- **3. KV-Cache-Diagnose – Ursache gefunden:** Forge sendete Harness-Hinweise (Reflexion, Fehlerstellen, Lese-Budget, „Derselbe
  Fehler“, Denkaufwand, Abschluss abgelehnt nach Auto-Verify …) als eigene Benutzer-Nachricht direkt hinter dem Tool-Ergebnis. Eine
  Chat-Vorlage mit Denkblöcken (Qwen) rendert dann alle Schritte seit der letzten Benutzer-Nachricht ohne `<think>`-Block neu – der
  Server liest ab dort neu ein, obwohl die Nachrichten gleich sind. Forge sah „Präfix unverändert, kein Zwischenaufruf“ und meldete
  „Engine hat den Cache verworfen … --cache-ram“. Nachgestellt mit dem Mock (`MockTurn.thinkTemplate`): vorher 49 % Cache, ~4k neu,
  „Engine …“; jetzt 98 %. Behoben: `toOpenAiMessages` hängt solche Hinweise an das Tool-Ergebnis (Verlauf/Anzeige unverändert;
  Kritiker, Notizblock, Lernspeicher bleiben eigene Nachrichten). Diagnose erkennt den Fall (`templateRerender`, Grund „Chat-Vorlage
  hat die bisherigen Schritte neu gerendert …“). Alle Tipps ohne Server-Flags: „Server-Einstellungen nicht ändern; Ursache: …“.
- **4. Lernen:** Der Gewinner-Gedanke entstand nur bei verify rot → grün und je Etappe frisch; Rot/Grün des eigenen Tests per
  `run_command` (task8) wurde nie gelernt. Neu `core/memory/own-test-learn.ts`: Testbefehl ≥ 2× rot → Änderung → grün ergibt ohne
  Modellaufruf einen Punkt mit Gewinner-Gedanke und „Nicht die Ursache war“ (Fehlpfad), Tag `eigentest`, über Etappen hinweg
  (Einstellung „Gewinner-Gedanke merken“ `reflectionLearn`).
- **Tests:** `test/welle20.test.ts` (13), `test/welle20-ui.test.tsx` (3), mobile `welle18b` ergänzt; bestehende Tests an die neue
  Request-Form angepasst (Hinweis hängt an der tool-Nachricht). Geprüft: tsc, `xvfb-run -a npx vitest run` (1976 grün), `npm run build`,
  `mobile`: build + vitest (129 grün). Nicht geprüft: echtes Modell (`npm run smoke`), `npm run dist`, Windows lokal (CI).

## Gegenprüfung Welle 13–19: F2, F3, F4, F5, F6, F8, F9, F14 – Prüfer (fertig, gegen Mock und echtes esbuild/node getestet)
- **F2 Aufgabe:** `isContinuationText` (pruefer-flow.ts) erkennt „weiter“/„ja“ (confirm), „Weiter – anders versuchen“ und „Setze die
  Schritte oben um.“. Automatischer Start, Knopf und Stichwort prüfen dann gegen die ursprüngliche Aufgabe (`taskFromMessages`, bei
  „Plan umsetzen“ samt Schritten des Plans).
- **F4 Regressionsschutz:** Einstellung „Prüftests bei verify mitlaufen lassen“ (`agent.prueferRegression`, Standard an, mit Hilfetext),
  in Einstellungen › Qualität „Prüftests verwalten“ (Liste je Projekt des offenen Chats: Übernehmen, Verwerfen, Alles zurücksetzen;
  neues Modul `src/core/verify/pruefer-manage.ts`, IPC `pruefer:tests`/`pruefer:testsAction`, nur PC). „manipuliert“ ist im verify ein
  Hinweis, kein Rot; nach dem Lauf zeigt die Prüfer-Karte (PC und App) einmal je Stand „Prüftests wurden verändert“ mit Übernehmen /
  Verwerfen / Später. Prüfsumme mit vereinheitlichten Zeilenenden (`testHash`, alte Manifeste gelten weiter).
- **F3 Ausgangsstand:** Beim ersten Prüfer-Lauf eines Projekts wird jede strenge Projekt-Prüfung (tsc, clippy, go vet, dotnet,
  shellcheck) als Ausgangsstand ins Manifest geschrieben (Meldungen ohne Zeilennummern). Danach zählen nur neue Meldungen als Befund
  (der Fix-Auftrag bekommt nur diese); ohne neue Meldung „schon vorher rot“ – eigener Satz im Bericht und Zeile in der Karte.
  Grenze: Beim allerersten Lauf gehören auch Meldungen aus dem gerade erledigten Auftrag zum Ausgangsstand.
- **F5 Freigaben:** Plan-Modus = kein Fix-Lauf, Befunde nur im Bericht (`stopped: 'nur_bericht'`); Fix-Läufe werden nie mehr zu
  „auto“ hochgestuft. Modus „manuell“: eine Freigabe-Karte je Prüfung mit der Befehlsliste (`plannedCommands`), vorher läuft nichts
  (auch kein `--help`); abgelehnt = Tests bleiben ungeprüft liegen. `--help` wird nur bei `kind = cli` eingesammelt.
- **F6 TS-Prüftests:** zuerst mit esbuild bündeln (`--bundle --packages=external`, Projekt-esbuild oder im PATH), sonst `tsx --test`,
  erst zuletzt `node --experimental-strip-types` (dann „esbuild fehlt“ mit Installationsbefehl).
- **F8 Prüfsummen-Kopie:** `writeManifest` schreibt zusätzlich nach `<Daten>/pruefer-pruefsummen/<sha256(Projektpfad)>.json`; diese
  Kopie ist maßgeblich. `rm -rf .forge/pruefer` oder gemeinsam umgeschriebene Tests + Manifest ergeben „manipuliert“.
- **F9 + F14:** Ergebnis-Zwischenspeicher je Testdatei (Prüfsumme + Fingerabdruck der Projektdateien: Pfad, Größe, Änderungszeit;
  nur grün/rot) im verify; `.forge/pruefer/build/.gitignore` mit `*` (keine Kompilate im git-Checkpoint).
- **Tests:** `test/gegenpruefung-pruefer-f2-f14.test.ts` (17 Tests), `w19-schiedsrichter`/`w19-pruefer` an das neue Verhalten angepasst.
  Geprüft: tsc, `xvfb-run -a npx vitest run`, `npm run build`, `mobile`: build + vitest. Nicht geprüft: echtes Modell (smoke), Windows lokal (CI).

## Gegenprüfung Welle 13–19: F1, F7, F10, F11 (fertig, gegen Mock und echtes g++ getestet)
- **F1 Kompilier-Riegel:** Neues Modul `src/core/tools/cxx-flags.ts` liest Standard und Flags (`-std`, `-D/-U`, `-I/-isystem/-iquote/-include`)
  aus `build/compile_commands.json` bzw. `compile_commands.json`, sonst `CMAKE_CXX_STANDARD`/`cxx_std_XX` (C: `CMAKE_C_STANDARD`/`c_std_XX`)
  aus `CMakeLists.txt`, sonst C++17/C11. Gilt für Einzelprüfung, Header und einbindende Dateien. Kennt der Compiler ein Projekt-Flag
  nicht, ist die Prüfung „übersprungen“ statt rot. Hat verify den echten Build (`cmake --build build`/`make`) nach der letzten Änderung
  grün ausgeführt, werden rote Syntax-Einträge verworfen (Hinweis „rote Syntaxprüfung verworfen“). Der Endgrund „Kompilierfehler
  ungelöst“ nennt jetzt „geprüft mit -std=… (Quelle)“.
- **F10 Prüftests:** C/C++ ohne `-Werror` (Standard/Flags wie F1), Java `javac -Xlint:all` ohne `-Werror`. Warnungen stehen getrennt
  in `PrueferFileResult.warnings`, im Regressionsschutz-Text und in der Prüfer-Karte („n Compiler-Warnungen (kein Fehler)“).
- **F7:** `isReadOnlyCommand` nutzt `hasShellChain` aus `permissions.ts`: `;`, einzelnes `&`, Zeilenumbruch, Backticks, `$(`, `<`
  gelten nie als „nur lesend“.
- **F11 Kontext-Überlauf:** `contextOverflowInfo` (openai-client) erkennt HTTP-4xx/Fehler-Chunk „exceeds the available context size“
  bzw. `context_length_exceeded` und liest `n_ctx`/`n_prompt_tokens`. Der Agent merkt das echte n_ctx (Schwellen neu,
  `onContextWindowMeasured`), komprimiert sofort (auch unter der Schwelle) und sendet genau einmal neu. Scheitert auch das: Endgrund
  mit „Weiter“ (canContinue) statt nacktem HTTP-400-Text. KV-Präfix unverändert (Kompression wie bisher).
- **Tests:** `test/gegenpruefung-w13-19.test.ts` (11 Tests, ohne Fix alle 10 Befund-Tests rot), `test/w19-pruefer.test.ts` angepasst
  (unbenutzte Variable = grün mit Warnung). Mock-Server: `errorBody` für eigene Fehlerantworten. Geprüft: tsc, `xvfb-run -a npx vitest run`
  (1943 grün), `npm run build`. Nicht geprüft: echtes Modell (smoke) und Windows-Lauf lokal (CI).

## Welle 19 Punkte 3–6 – Schiedsrichter, Vertrauensbericht, Regressionsschutz, Auslöser, SearXNG (fertig, gegen Mock getestet)
- Punkt 3 `src/core/verify/referee.ts`: Schiedsrichter im dritten frischen Kontext (System + eine Nachricht, keine Werkzeuge) sieht
  nur Aufgabe, roten Test, Fehlermeldung und den umschließenden Code-Block der Fehlerstelle (`codeSitesFor`/`enclosingBlock`, auch
  node-TAP-Stacks und `file:///C:/…`); JSON-Urteil code_falsch/test_falsch/mehrdeutig (unlesbar → mehrdeutig). `runPrueferFlow`:
  code_falsch → Fix-Lauf des Entwickler-Agenten (normaler Lauf im Chat, Auftrag `fixInstruction`, löst selbst keinen Prüfer aus),
  danach alle Prüftests erneut; rote strenge Projekt-Prüfung (tsc/clippy/…) zählt ohne Schiedsrichter als Code-Fehler;
  test_falsch → `discardPrueferTest` (Datei weg, Manifest `discarded` mit Grund); mehrdeutig → Frage an den Benutzer (Karte PC/App:
  „Test hat recht – Code anpassen“ / „Test ist falsch“ / „Überspringen“, optionale Antwort geht mit an den Fix-Lauf). Höchstens 3
  Runden, Schleifen-Bremse (gleiche Fehlerausgabe nach einem Fix, Dice ≥ 0,95) bricht ab, Stopp jederzeit.
- Punkt 4 Vertrauensbericht (`buildTrustReport`): Einstufung „durch unabhängige Tests belegt / teilweise belegt / nur
  kompiliert/gestartet / ungeprüft“ nur aus der Ausführung, Kennzahlen (Testdateien grün/rot, Fälle, Sonderfälle, gefunden/behoben,
  Runden), verworfene Tests mit Begründung, „nicht geprüft“ (fehlende Werkzeuge mit apt-/winget-Befehl), Checkliste. Karte am PC
  (`components/PrueferCard.tsx`, Logik `lib/trust.ts`) und in der App (`mobile/src/components/PrueferCard.tsx`, `lib/trust.ts`).
  Regressionsschutz: `runPrueferRegression` – jedes volle verify führt die gespeicherten Prüftests mit aus (rot/Zeitlimit/manipuliert
  = VERIFY ROT, auch ohne Prüfbefehl; fehlendes Werkzeug zählt nicht als rot, steht aber da).
- Punkt 5 Auslöser: Regel `pruefer` in der Regeltabelle („prüf das unabhängig“, „kann ich dem trauen?“, „teste das richtig“, „check
  nochmal“, „unabhängige Prüfung“; „Prüfer“ allein zählt nicht) – nach dem Lauf startet die Prüfung, Aufgabe = vorige echte
  Benutzernachricht bzw. die Nachricht selbst, wenn sie mehr als der Auslöse-Satz ist. Knopf „Unabhängig prüfen“ unter jeder
  Fertig-Karte (PC) bzw. unter dem letzten grünen Auftrag (App). Automatisch nach Läufen mit ≥ 3 Etappen oder ≥ 3 geänderten Dateien
  (Einstellung Agent → „Unabhängig prüfen nach größeren Aufträgen“, Standard an, mit Hilfetext). Main: `src/main/pruefer-flow.ts`
  (PrueferManager ohne Electron: Stand je Chat unter `<Daten>/pruefer/<sessionId>.json`, „läuft“ nach Neustart = unterbrochen),
  `src/main/pruefer-wire.ts` (IPC `pruefer:start/state/answer/stop`, Ereignis `pruefer:changed`, auch über den Fernzugriff),
  `runs.ts` `onRunEnd`/`waitForRun`. `runPrueferFlowLive`: Blind-Tester und Schiedsrichter über die GPU-Slot-Sperre, danach
  nachwärmen; Systemprompt/Tool-Liste unverändert.
- Punkt 6 `web_search`: bei 0 Treffern oder ohne Antwort eine Wiederholung nach 3 s (`SEARX_RETRY`), `unresponsive_engines` als
  „Blockierte bzw. stumme Suchmaschinen: google (CAPTCHA), …“ in der Tool-Ausgabe.
- Tests: neu test/w19-schiedsrichter.test.ts (27: Urteil-Parser, Prompt-Inspektion ohne fremde Körper, Weichen code_falsch/
  test_falsch/mehrdeutig, Abbruch nach 3 Runden, Schleifen-Bremse, Projekt-Prüfung, Stopp, Einstufungen, fehlendes Werkzeug mit
  Installationsbefehl, Regressionsschutz im verify mit echtem node, manipuliert, End-zu-End mit Mock-Server (Blind-Tester →
  Schiedsrichter → Fix → grün), Stichwörter, automatischer Auslöser, Manager mit Frage/Antwort/Fix/unterbrochen, Fernzugriff,
  SearXNG-Wiederholung/unresponsive_engines), test/w19-ui.test.tsx (3: Berichtskarte, Frage, Knopf, App-Gleichheit), web.test.ts
  ohne 3-s-Wartezeit. tsc, xvfb-run vitest (alle grün), npm run build, mobile build + vitest grün. Smoke/dist nicht möglich (kein
  llama-swap im Container).


## Welle 19 Punkte 0–2 – Unabhängiger Prüfer: Profil, Blind-Tester, Ausführung (fertig, ohne echtes Modell nur gegen den Mock getestet)
- Punkt 0 `src/core/verify/project-profile.ts`: `detectProjectProfile` erkennt Sprachen (C, C++, Python, JS, TS, Go, Rust, Java,
  C#, bash, Config), Build-System (cmake, make, npm, pip, cargo, go, maven, gradle, dotnet), Test-Framework (vitest, jest, mocha,
  node:test, pytest, unittest, cargo-test, go-test, junit, xunit/nunit/mstest, ctest, bats) und Projektart (bibliothek, cli,
  web-server, skript, config, gui = GUI/Spiel/Hardware) aus Build-Dateien, Abhängigkeiten, Importen und Einstiegspunkten (bis 7
  Ebenen tief, Maven-Layout). Testsprache je Hauptsprache ohne Framework: assert.h/cassert, `node:test` (`.pruefer.mjs`/
  `.pruefer.ts`, kein `.test.`-Name – sonst sammelt vitest/jest des Projekts sie ein), unittest bzw. pytest, `go test`,
  `cargo test`, Java mit `java -ea`, C#-Prüfprojekt, bash `set -euo pipefail`. Fehlende Werkzeuge (PATH-Suche ohne Prozess,
  Windows mit PATHEXT) kommen als `MissingTool` mit apt- und winget-Befehl; Bericht-Satz „konnte nicht ausgeführt werden, weil X
  fehlt … Installieren: …“ (`missingToolText`).
- Punkt 1 `src/core/verify/blind-tester.ts`: `extractPublicInterface` liefert nur Signaturen aus dem Umriss (`stripBody`
  schneidet Funktions-, Methoden-, Pfeil-Körper und nicht-literale Werte technisch ab; Typen bleiben), einzeilige Doc-Kommentare,
  HTTP-Routen (Express/Fastify, Flask/FastAPI, Go, Spring, ASP.NET, Rust; nur Methode + Pfad), README/docs (gekürzt), Metadaten
  (package.json bin, Crate-Name, go-Modul, project.scripts) und `--help`-Ausgaben (`collectCliHelp`, nur wo das Programm --help
  sicher behandelt, Zeitlimit). Projekt-eigene Tests und Entwickler-Verlauf werden nie übergeben. `blindTesterMessages`: frischer
  Kontext (System + eine Benutzernachricht, keine Werkzeuge) mit Testarten je Projektart (Unit mit Begründung, CLI mit
  Argumenten/Ausgabe/Exit-Code, Web mit Start/echtem HTTP/sauberem Beenden, Skript/Config mit Temp-Ordner/Syntax/Trockenlauf,
  GUI nur Logik + Checkliste) und Pflicht-Grenzfällen (leer, 0, 1, Max, negativ, Überlauf, EOF, fehlerhafte Eingabe, fehlende
  Datei). `parseBlindTests` liest Dateien (Namen abgesichert), Fälle und „nicht automatisch prüfbar“; `writeBlindTests` legt sie
  in `.forge/pruefer/` ab (ältere bleiben, Regressionsschutz) mit Prüfsummen-Manifest.
- Schreibschutz `src/core/verify/pruefer-guard.ts`, Prüfung im Tool-Registry (`dispatchTool`): write_file/edit_file und jedes
  schreibende Tool mit Pfad-Argument in `.forge/pruefer/` bzw. auf `.forge` selbst, run_command/run_background mit jeder Erwähnung
  von `.forge/pruefer` (auch `\`), Löschen/Verschieben von `.forge`, `.forge/*`, `git clean -d` ohne `-e .forge` → abgewiesen
  mit deutscher Meldung. Zweite Schicht: geänderte, gelöschte oder untergeschobene Testdateien (sha256 ≠ Manifest) ergeben
  „manipuliert“ und laufen nicht. Tool-Liste/Systemprompt unverändert (KV-Präfix stabil).
- Punkt 2 `src/core/verify/pruefer-run.ts`: echte Ausführung mit Zeitlimit (Standard 120 s, Projekt-Prüfungen 300 s), Ergebnis nur
  aus Exit-Code und Ausgabe: C/C++ `-Wall -Wextra -Werror -g` + `-fsanitize=address,undefined -fno-sanitize-recover=all` (nicht
  unter Windows/MinGW), Python mypy (falls vorhanden) + `-X dev` (unittest per discover, pytest, Skript), JS/TS `node --test`
  (TS mit `--experimental-strip-types`) + `tsc --noEmit` als Projekt-Prüfung, Go `go vet` + `go test -race` (ohne gcc ohne -race,
  vermerkt; Testdatei wird ins Paket aus `// forge-ziel:` kopiert und danach entfernt), Rust `cargo test --test` (Kopie nach
  tests/, danach entfernt) + `cargo clippy -D warnings`, Java `javac -Xlint:all -Werror` + `java -ea`, C# eigenes Prüfprojekt
  mit TreatWarningsAsErrors + `dotnet build -warnaserror`, bash `bash -n` + `bash -eu` (+ shellcheck). „Keine Tests gelaufen“
  (node, unittest, go, cargo) zählt als rot. Umgebung: FORGE_PROJEKT, FORGE_PRUEFER_TMP (frischer Temp-Ordner), PYTHONPATH.
- Main `src/main/pruefer.ts`: `runBlindCheck` (Kern, ohne Electron testbar) und `runIndependentCheck` (Einstellungen, Modellserver,
  Modell-ID-Rückfall). Der Blind-Tester-Aufruf hält die GPU-Slot-Sperre („Prüfer“, eigener cacheTag), danach wird die aktive
  Unterhaltung nachgewärmt; die Tests laufen ohne Slot. Noch nicht verdrahtet: Schiedsrichter (Punkt 3), Vertrauensbericht-Karte
  (Punkt 4), Auslöser/Knopf/IPC (Punkt 5), SearXNG (Punkt 6).
- Tests: neu test/w19-pruefer.test.ts (28, nur erfundene Mini-Projekte): Profil je Projektart (C++/CMake, CMake+SDL, Python ohne
  Tests, Python-Paket mit pytest, Node-CLI, Express/TS, Go, Rust-Bibliothek, Bash, Config, Java/Maven, C#-Web, pygame), fehlende
  Werkzeuge mit apt/winget; Prompt-Inspektion im Mock-Server (keine Körper, keine Entwickler-Tests, keine Werkzeuge, nur System +
  Benutzer, GPU-Slot gehalten, danach nachgewärmt); Schreibschutz über dispatchTool und Befehlsliste; Manifest „manipuliert“;
  Pläne je Sprache inkl. Windows-Varianten; echte Läufe Python (grün/rot/Zeitlimit/0 Tests), Node (0 Tests/rot), C (ASan,
  -Werror, grün), Go, Rust, Java (-ea), TS, bash. tsc, xvfb-run vitest (alle), npm run build grün. Smoke/dist nicht möglich
  (kein llama-swap im Container; Agent-Schleife selbst unverändert, nur die Registry-Prüfung kam dazu).

## Welle 18d – Bytegenaue Anzeige von Code und Ausgaben (fertig, PC und App)
- Neu `src/renderer/src/lib/exact.ts` (gleich in `mobile/src/lib/exact.ts`): `visibleControls` macht nur Steuerzeichen sichtbar
  (U+0000–U+001F → Control Pictures ␀ …, DEL → ␡; `\n`/`\t` bleiben, `\r\n` = Zeilenumbruch, einzelnes `\r` = ␍), sonst
  Zeichen für Zeichen gleich. `clipText`/`clipLabel`: Kürzung nur der Anzeige, immer sichtbar „… (N Zeichen gekürzt, vollständig
  anzeigen)“ mit Aufklappen (head + rest = Original). `data-raw` (encodeURIComponent) trägt das Original für „Kopieren“.
- Inline-Code `white-space: pre-wrap`, Codeblöcke `pre` (Zeilennummern bleiben bündig, waagerecht scrollbar), `tab-size: 4`.
  Code-Spans: nur die CommonMark-Regel von marked. Fehler behoben: marked 18 liefert Code-Spans roh – das alte Zurückwandeln
  machte aus einem echten `&lt;` ein `<`.
- Komponente `ExactPre` (PC `components/ExactText.tsx`, App `mobile/src/components/ExactText.tsx`) für Werkzeug-Ausgaben und
  Argumente (ToolCard), Terminal- und Web-Panel, Syntax-Karte (rote Zeile aufklappbar mit ganzer Ausgabe), Anhänge im Chat,
  Berechtigungsvorschau (PC + App), Schritt-Ausgabe der App (statt still 6000 Zeichen). Diff (EditDiff) und Datei-Vorschau zeigen
  Steuerzeichen sichtbar und haben einen Kopieren-Knopf (Original). Kurzzeilen (Syntax, Schritt-Notiz) mit „…“ markiert.
- Kopieren (PC-Codeblock, Ausgaben, App-Codeblock) liest `data-raw` über `copySource`, nicht `textContent`.
- Was dem Modell gekürzt wird, bleibt unverändert (nur Anzeige geändert). KV-Präfix unberührt.
- Tests: neu test/w18d-exact.test.tsx (9, erfundener Prüf-String mit doppelten Leerzeichen, Tabs, führenden Leerzeichen,
  `|AB..|`, `<tag>`, `&amp;`, Backslash, `\0`, 300-Zeichen-Zeile) durch Chat-Inline-Code, Codeblock (mit/ohne Sprache),
  Tool-Ausgabe, Fertig-Karte, Syntax-Karte, Diff, Vorschau, Terminal-Panel und App-Chat (Inline, Block, Schritt-Ausgabe): im
  echten Chromium (Electron, xvfb) textContent exakt, berechnetes white-space pre/pre-wrap, data-raw = Original; dazu Kopieren-
  Knöpfe, CommonMark-Regel, sichtbare Kürzung. w18a-ui angepasst (data-raw enthält den Code). tsc, xvfb-run vitest, npm run
  build, mobile build + vitest grün. Smoke/dist nicht nötig (kein Agent-Kern).
- CI: Windows-Lauf war rot durch ein flackerndes Aufräumen in test/welle15-win-replace.test.ts (EBUSY beim Löschen des
  Temp-Ordners, der gestartete Prozess hielt ihn noch) – Aufräumen jetzt mit Wiederholungen und ohne Testfehler.

## Welle 17 – Compile-Gate schärfen, C++ zuerst (fertig, ohne echtes Modell nur gegen den Mock getestet)
- Punkt 1: Ändert das Modell einen Header, prüft Forge auch die .c/.cc/.cpp/.cxx, die ihn direkt einbinden (`"…/summe.h"`, `"summe.h"`, `<num/summe.h>`; ohne node_modules, build*, Punkt-Ordner, third_party). Höchstens 10 (Tests zuerst, 3 parallel, zusammen ≤ 60 s), Rest mit Zahl genannt; rot nennt die Datei. Damit fällt z. B. `initializer_list` mit `values[i]`/`values.empty()` in einer Schablone auf, die erst die .cpp instanziert.
- Punkt 2: Harter Riegel beim Abschluss: rote Syntaxprüfungen (Header inkl. einbindender Dateien) werden beim „## Fertig“ neu geprüft; noch rot → Ablehnung mit Liste und gekürzter Meldung, eigener Zähler `syntaxRejects` (max. 3), danach Ende `incomplete` mit Grund `compile_red` und Warnung „Kompilierfehler ungelöst“ (Toast PC + App, Hinweiszeile „Kompilier-Riegel“). Grüne Prüfung löscht den Eintrag (auch ein Fix in der einbindenden .cpp).
- Punkt 3: Abschluss-Build mit Linken (neue Einstellung „Abschluss-Build mit Linken“, Standard an, mit Hilfetext): CMake (ohne build/CMakeCache.txt erst `cmake -S . -B build`) oder Makefile, 60 s; Zeitüberschreitung/fehlendes Werkzeug/Fehler ohne Compilerzeile = übersprungen mit Hinweis; entfällt, wenn verify denselben Build grün ausgeführt hat; Compiler-/Linkerfehler zählen im selben Zähler.
- Punkt 4: Modell bekommt nur die ersten 3 Fehler (mit Codezeile und Caret, „(+N weitere Fehler)“), die UI-Karte das volle Log.
- Punkt 5 (tsc) nicht umgesetzt: prüft das ganze Projekt (fremde Typfehler würden den Riegel auslösen), selten unter 20 s – bleibt esbuild.
- Tests: neu test/welle17-compile-gate.test.ts (16, erfundene Mini-Projekte mit g++/make: Header-Fehler erst in der .cpp sichtbar, Include-Formen und ausgelassene Ordner, Header ohne Nutzer, zyklische Includes + Symlink-Schleife, Limit 10, Kürzung, Linkerfehler, Build > Zeitlimit übersprungen, Riegel 3× dann incomplete, grüne Prüfung löst, Fix in der .cpp löst den Header, Abschluss-Build rot→grün, kein Build bei gleichem verify bzw. Schalter aus, KV-Präfix unverändert). test/tiered-repomap-fixes: Testdatei kompiliert jetzt (fehlendes `#include <initializer_list>`, der Riegel lehnte sie zu Recht ab). tsc, xvfb vitest, build grün. Offen am PC: `npm run smoke`, task6 über Forge.

## Welle 16 – Windows wie Linux (fertig, ohne echtes Windows-Modell nur gegen Mocks bzw. die Windows-Action getestet)
- Windows: llama-swap mit gleichem Endpoint/Key/Modell-ID wie unter Linux, auch mit eigenem llama-server-Build. Kontextgröße und Tempo misst Forge, nichts ist hart eingetragen (SPEC.md 3.10).
- iGPU unter Windows: neue Einstellung „Forge auf der sparsamen Grafik (iGPU) darstellen (Windows)“ (Darstellung, Standard an, nur unter Windows sichtbar, mit Hilfetext). Beim Start und nach dem Speichern (nur gepackte Forge.exe, nicht im E2E-Modus) fragt Forge `%SystemRoot%\System32\reg.exe` ohne Shell ab (`HKCU\Software\Microsoft\DirectX\UserGpuPreferences`, Wertname = Pfad der laufenden Forge.exe) und schreibt `GpuPreference=1;` nur bei Abweichung (andere Einträge im Wert bleiben); danach einmal die Windows-Benachrichtigung „ab dem nächsten Start“. Ausschalten entfernt nur Forges eigene Wahl, eine andere Wahl des Benutzers (z. B. Hohe Leistung) bleibt. Fehler von reg.exe werden nur geloggt, der Start läuft weiter. Kein --disable-gpu (Galaxie/WebGL bleibt).
- Portable Forge.exe entpackt jetzt in einen festen Ordner (`%TEMP%\Forge-void-c0de`, electron-builder `portable.unpackDirName`) statt in eine je Build neue Zufalls-ID – sonst wäre der Registry-Wert nach jedem Update falsch gewesen (erster Start wieder auf der großen Grafik, neuer Hinweis, alte Einträge sammeln sich).
- Zuletzt gemessene Kontextgröße: jedes vom Server gelesene n_ctx landet je Plattform+Modell in `<Datenordner>/engine-info.json` (nur bei Änderung). Antwortet `/props` nicht (Kaltstart), gilt: Einstellung → zuletzt gemessen → 77824. So stimmt die Grenze schon im ersten Auftrag. Ring, Kontext-Dialog (mit Erklärung), „Verbindung testen“ und App zeigen „zuletzt gemessen“. Gilt auch beim Komprimieren. KV-Cache-Präfix unberührt (n_ctx steht nicht im Prompt).
- Tests: neu test/welle16-windows.test.ts (11: reg-Befehle mit gemocktem execFile – System32-Pfad, Pfad mit Leerzeichen/Umlauten als ein Argument, kein Schreiben bei gleichem Wert, Zusammenführen, Entfernen beim Ausschalten, fremde Wahl bleibt, Linux/relativer Pfad nichts, Fehler und Ausnahmen werden nie weitergereicht; engine-info je Plattform/Modell, kaputte Datei; probeWindow Server → zuletzt gemessen → 77824; Agent-Lauf über Proxy ohne /props mit 81920/61920; Anzeige-Texte), test/welle16-win-gpu.test.ts (nur Windows, in der Windows-Action: echtes reg.exe mit erfundenem Pfad, wird wieder entfernt). Nur erfundene Testdaten. tsc, build, xvfb vitest 111 Dateien/1524 grün (8 skip). Offen am PC: echter Windows-Start (Benachrichtigung, Task-Manager zeigt GPU 0 = iGPU für Forge), Kaltstart-Anzeige „zuletzt gemessen“.

## Gegenprüfung Welle 15 Punkt 8 – Plattform-Neutralität (adversarial, behoben)
- Sicherheit Windows: Befehle, Prüfbefehl, Hooks und Hintergrund-Prozesse starteten `cmd.exe` ohne Pfad mit dem Projektordner als Arbeitsordner – Node/libuv sucht unter Windows ZUERST dort. Eine `cmd.exe` in einem fremden Repo lief so statt der echten (bei jedem Befehl, auch bei freigegebenen wie „git status“). Jetzt `%SystemRoot%\System32\cmd.exe` (`windowsCmdExe`).
- Sicherheit Windows: git-Checkpoints starteten `git` ohne Pfad im Projektordner – eine `git.exe`/`git.com` im Repo lief vor JEDEM Auftrag ohne Rückfrage. Jetzt nur git aus absoluten PATH-Einträgen (`gitExecutable`, wie libuv erst .com, dann .exe; kein git → Checkpoint entfällt still).
- Update-Hilfsskript: Stufe 1 startete Stufe 2 mit `cmd.exe` ohne Pfad (cmd sucht zuerst im Ordner der Forge.exe, z. B. Downloads; PATH ohne System32 → Forge beendet, nichts ersetzt). Jetzt `%FORGE_SYS%\cmd.exe`; Stufe 1 nur über einen absoluten ComSpec, sonst System32.
- Modell-Rückfall speicherte das am Auftragsbeginn gelesene Sitzungsobjekt – nach Serverstart und Modellabfrage (bis zu Minuten). Ein in der Zeit umbenannter/angehefteter Chat fiel auf den alten Stand zurück. Jetzt frisch gelesen.
- llama-swap.yaml: Alias-Liste auf derselben Einrückung wie „aliases:“ (gültiges YAML) wurde übersehen → Forge nahm ein anderes Modell statt des Alias. Behoben. „geschätzt“-Hinweis nennt den Rückfallwert aus DEFAULT_CONTEXT_WINDOW statt fester Zahl.
- Geprüft und verworfen: Punkte (a)–(d) korrekt (Ping nur bei „verbunden“, Antwort im selben Takt wie der Live-Puffer, Schreibweise der Platte, Einfügen an einer Position); Token nicht in settings:get/Fernzugriff/Fehlermeldungen (eigene Datei, Update-Kanäle nicht freigegeben); sha256/Größe, .part/atomar, kein Downgrade (Build-Vergleich) unverändert; cmd-Suche im Projektordner für vom Modell ausgeführte Befehle (z. B. `gradlew`) bleibt wie im Terminal (gewollt, mit Freigabe); Toast in der App je Rückfall (danach nutzt die App das vorhandene Modell, also einmal je Sitzung).
- Tests: neu test/welle15-gegenpruefung.test.ts (12: cmd-/git-Pfad unter win32 mit Attrappe, PATH relativ/Anführungszeichen/UNC/.com, git ohne PATH startet nichts, Update-Skript, ComSpec relativ, yaml-Aliase, Hinweistext; 9 am alten Stand rot), test/welle15-gegenpruefung-runs.test.ts (1: Umbenennen während der Modellabfrage bleibt; alter Stand rot); Windows-Action: welle15-platform-win +1 (untergeschobene cmd.exe/git.exe/git.com im Projekt laufen nie), welle15-win-replace mit fremder cmd.exe neben der Forge.exe. Nur erfundene Testdaten. tsc, build, xvfb vitest 109 Dateien/1513 grün (7 skip).


## Welle 15 Punkt 8 – Plattform-Neutralität + offene Punkte aus den Prüfungen (fertig, ohne echtes Modell/Handy nur gegen Mocks getestet)
- Modell-ID: Kennt der Modell-Server die eingestellte ID nicht (/v1/models), nimmt Forge das vorhandene Modell (exakt → Alias/unlisted laut llama-swap.yaml → gleiche ID bis auf Groß/Klein → geladenes → einziges → erstes) und sagt es: Toast einmal je Paar, Titelleiste zeigt das genutzte Modell (Chip mit gelbem Rahmen + Hinweis in der Liste), App: Toast und „Modell … (statt …)“ im Status. Gilt für Auftrag (neues Ereignis model_fallback, Sitzung merkt sich das Modell, Einstellung bleibt), Vorwärmen (dasselbe Modell, still), Zusammenfassen und Lernen. Vorher scheiterte jeder Request (z. B. anderer Modellname auf dem Linux-Rechner). Liste nicht abrufbar → ID unverändert.
- Kontextfenster: ContextStats.contextWindowSource (server/settings/estimated). Meldet der Server n_ctx nicht, steht im Ring, im Kontext-Dialog (mit Erklärung, wie man den echten Wert einträgt) und in der App „geschätzt“; „Verbindung testen“ nennt Quelle und Modell-Hinweis.
- Plattform-Prüfung (alle Stellen mit win32/linux/.exe/taskkill/DRI_PRIME): taskkill/tasklist/netstat jetzt mit vollem Pfad aus %SystemRoot%\System32 (Node sucht sonst nur in PATH – ohne System32 blieben fremde Modellserver unerkannt = GPU-Regel, Prozessbäume liefen weiter); Update-Hilfsskript ruft tasklist/find/PING mit vollem Pfad (ein Unix-„find“ aus Git/MSYS2 vorne im PATH ließ das Warten durchlaufen), Stufe 1 über %ComSpec%. Schalter „Oberfläche auf iGPU rendern“ nur noch unter Linux (unter macOS wirkungslos); Update-Text nennt für andere Systeme keinen falschen Release. Geprüft ohne Änderung: iGPU/DRI_PRIME nur in Linux-Zweig (index.ts), Prozessnamen unter Linux exakt (/proc comm/argv0), Windows tasklist ohne Groß/Klein, Pfadvergleiche über path.relative bzw. platform.ts, Updater nur windows/linux, searxng/Datenordner je Plattform.
- (a) Handy nach dem Aufwachen: Eine tote Verbindung galt als „verbunden“ (Aufrufe hingen 20 s). Jetzt schickt die App beim Zurückkehren ein Lebenszeichen (remote:ping, Frist 4 s, doppeltes Resume = ein Ping); ohne Antwort wird der Socket sofort ersetzt. Alte PCs antworten „nicht erlaubt“ – zählt als lebendig.
- (b) Neuverbinden: Tokens zwischen REMOTE_SNAPSHOT und SESSION_GET gingen verloren (Live-Text wurde nach SESSION_GET mit dem alten Snapshot überschrieben; ein inzwischen beendeter Lauf galt wieder als laufend). Jetzt übernimmt die App den Snapshot sofort, spätere Tokens hängen sich an, SESSION_GET ersetzt nur noch den Verlauf; der PC liest den Live-Puffer erst nach dem Warten auf die Laufliste und sendet im selben Takt.
- (c) Windows: FORGE.md eines Unterordners kam doppelt in den Kontext, wenn das Modell den Ordner unterschiedlich schrieb (src/Sub vs. src/sub); ein anders geschriebener Projektpfad fand gar keine Regeln. Jetzt Schreibweise der Platte, Kette ab dem Projektordner, „schon im Kontext?“ ohne Groß/Klein (Windows/macOS), Linux exakt.
- (d) Zwei eingefügte Dateien (ohne Pfad, z. B. aus dem Browser) standen in umgekehrter Reihenfolge (jede wurde an der noch alten Cursorposition eingefügt). Jetzt erst alle lesen, dann gemeinsam in Auswahl-Reihenfolge einfügen.
- KV-Cache unberührt (Modell-ID steht nicht im Präfix; Unterordner-Regeln weiter nur an Tool-Ausgaben). Regel 5a: nur erfundene Testdaten.
- Tests: neu test/welle15-platform.test.ts (17: yaml-Aliase, Modellwahl, fallback/Refresh mit Fake-llama-swap, Hinweistexte, probeWindow, Agent-Quelle server/settings/estimated über Proxy ohne /props, Systempfade, Quelltext-Prüfungen, Unterordner win32/linux, remote:ping, Snapshot mit Tokens während des Wartens, insertBlocks), welle15-platform-runs (3: Ereignis + Modell im Auftrag, kein Hinweis bei vorhandener ID, Vorwärmen), welle15-platform-ui (4: Toast einmal, Chip, Kontext-Dialog/Ring „geschätzt“), welle15-platform-win (3, nur Windows – in der Windows-Action: Unterordner auf NTFS, Systemprogramme, Zeitlimit beendet den Prozessbaum), mobile/test/welle15-platform (7: Ping/Ersetzen/alter PC/Abbruch, Tokens nach Snapshot, beendeter Lauf, model_fallback; 5 davon am alten Stand rot), welle15-updater angepasst. tsc, build, xvfb vitest 107 Dateien/1500 grün (6 skip), mobile build + 103 grün, clip-check 0 Funde. Offen am PC: echtes Handy nach Standby (Ping), anderer Modellname am Linux-Rechner, Windows-Projekt mit FORGE.md in Unterordnern.


## Prüfung Welle 15 Punkt 5/6 – Auto-Update der Android-App (adversarial, behoben)
- Neustart verlor die geladene APK: `cleanup(keep)` verglich den kanonischen Pfad (/data/data/…) mit dem Listenpfad aus `getCacheDir()` (/data/user/0/… ist auf Android ein Symlink) – der Start löschte genau die APK, die er behalten sollte (gerade nach dem Erlauben „Unbekannte Apps installieren“, wenn Android die App beendet). Jetzt kanonischer Vergleich (JVM-Test mit Symlink-Cache, alter Stand nachweislich falsch).
- Download nicht atomar: geladen wurde direkt unter dem Endnamen, ein gescheiterter Download (zu groß, Abbruch, Netz) löschte dabei eine vorhandene fertige APK gleichen Namens. Jetzt `<name>.part`, Umbenennen erst nach vollständigem Lesen, bei Fehlern nur die .part-Datei weg. Antwort an JS erst nach dem Aufräumen (sonst „Es läuft schon ein Download“ bei sofortigem neuem Versuch).
- Token-Schutz nativ erzwungen: Das Plugin schickte den Token an jede https-Adresse, die JS übergab (nur JS prüfte api.github.com). Jetzt nur `https://api.github.com` (Standard-Port), sonst `INSECURE_URL` ohne Anfrage. Obergrenze 200 MB für die APK (JS und nativ).
- Wettläufe: Android meldet die Rückkehr in die App doppelt (visibilitychange + appStateChange) – zwei parallele `resume()` konnten die Meldung während „installing“ auf „Erlaubt – jetzt Installieren tippen“ zurücksetzen; Doppeltipp auf „Installieren“ öffnete zwei Android-Dialoge. Jetzt `resume` einmal gleichzeitig, Installationsdialog nur einmal.
- „Erneut versuchen“ nach wiederhergestellter, dann verschwundener APK (Cache geleert) meldete „Kein Update verfügbar – bitte zuerst prüfen“ (fehlendes `pending`); jetzt reicht das Angebot (Download fragt ohnehin frisch ab).
- PC-Rückfrage „An Handy senden“ behauptete, der Token könne „nur die Releases lesen – sonst nichts“; Contents: Read-only liest das ganze Repository. Text korrigiert.
- Geprüft und verworfen: Token in Protokollen (Release-Build ohne Capacitor-Aufruf-Log; remote.ts protokolliert ohne Inhalt; nie im Zustand), Downgrade (Build-Vergleich + versionCode = run_number), Pfad-Injection (Name per Regex, Pfade nur im Update-Ordner – jetzt auch im JVM-Test), ws:// im Heimnetz (gleiche Verbindung wie die Kopplung, nur private Adressen), Android 6 (unter API 24 nur Hinweis), Preferences in der Android-Sicherung (wie die Kopplung; bewusst so gelassen).
- Tests: neu mobile/test-native (JVM-Test des echten Plugin-Quelltexts mit Attrappen, HTTPS-Testserver, 23 Prüfungen; läuft in der Action Android-APK vor dem Bau und lokal über mobile/test/welle15-native-plugin.test.ts, ohne JDK übersprungen), welle15-app-updater +4 (doppeltes resume, Doppeltipp, verschwundene APK, Riesen-manifest – alle 4 am alten Stand rot). Nur erfundene Daten.

## Welle 15 Punkt 5/6 – Auto-Update der Android-App + Token vom PC (fertig, ohne echten Token nur gegen Mock-GitHub getestet)
- Prüfung gegen das Release forge-remote (manifest.json, platform android, *.apk) wie am PC: neuer Build = höhere Build-Nummer + anderer Commit, Änderungen seit dem eigenen Build. 15 s nach dem Start, alle 6 h und beim Zurückkehren in die App (wenn fällig) – nur mit Token, Schalter „Automatisch nach Updates suchen“ an und in der Android-App; sonst keine einzige Anfrage. 401 → „Update-Token abgelaufen oder ungültig – neuen eintragen (Status → Updates)“ als Toast + Warnknopf oben rechts; Ablaufdatum wird gezeigt, 7 Tage vorher Hinweis.
- Eigenes Capacitor-Plugin mobile/android/.../ForgeUpdatePlugin.java (in MainActivity registriert): GET mit Token nur an api.github.com, Weiterleitungen selbst und ohne Token verfolgt (nur https); APK-Download in cacheDir/updates mit Fortschritt, sha256 und Größengrenze, Abbrechen; Installation per FileProvider + ACTION_VIEW (sha256 vorher erneut geprüft), Recht REQUEST_INSTALL_PACKAGES; fehlt „Unbekannte Apps installieren“, zeigt die App den Hinweis mit „Einstellung öffnen“ (ACTION_MANAGE_UNKNOWN_APP_SOURCES für Forge) und installiert nach dem Zurückkehren sofort. Geprüfte APK übersteht einen Neustart der App (Android beendet sie u. U. beim Erlauben); nach erfolgreicher Installation räumt der Start den Cache auf. Lokal mit Android-SDK gebaut (assembleRelease grün).
- Oberfläche: Knopf „↑ Update“ oben rechts (Sitzungen, Status, Galaxie; im Chat kompakt) mit Lila-Blau-Verlauf und GSAP-Glanz (pausiert im Hintergrund/während eines Auftrags/reduzierte Bewegung), Beschriftung je Zustand (Lädt 42 %, Prüft …, Erlauben, Installieren); Karte „Update Build N“ (Änderungen, Fortschritt, Abbrechen, Erlaubnis-Hinweis, Fehler, Hinweis zum Signierschlüssel); Status → Karte „Updates“: Version (Build/Commit), Token-Feld (Preferences = privater App-Speicher, nie im Zustand der Oberfläche) mit Schritt-für-Schritt-Anleitung, Schalter, „Jetzt prüfen“ – jedes Feld mit Hilfetext. Entkoppeln behält den Update-Zustand.
- Token vom PC (optional, sicher): Einstellungen → Updates → „Token an die Handy-App geben“ listet die verbundenen Handys, „An Handy senden“ (mit Rückfrage) schickt den Token über die bestehende angemeldete Fernzugriffs-Verbindung an genau dieses Gerät – nur bei privater Adresse (Heimnetz/VPN), nie über forward/an alle, Kanal nicht aus der App aufrufbar, Protokoll ohne Inhalt. Die App prüft, speichert, meldet „Update-Token vom PC „…“ übernommen“ und prüft sofort. Hilfetext am PC angepasst (vorher „nie an die Handy-App“).
- CLAUDE.md Regel 5 (b) nennt jetzt auch die App (Token in Preferences, Übergabe nur auf Klick). SPEC.md 3.22, START.txt, mobile/README.md ergänzt. clip-check um 6 Update-Bildschirme erweitert (Mock ?mock=1&update=1&updphase=…).
- Bewusst nicht: kein stilles Installieren (geht unter Android ohne Geräteverwaltung nicht – Android fragt einmal „Installieren?“); kein Knopf auf dem Koppel-Bildschirm (Token-Eingabe braucht die Kopplung); Android 6 (unter API 24) installiert nicht selbst (Hinweis auf die Release-Seite); Preferences sind nicht zusätzlich verschlüsselt (privater App-Speicher wie die Kopplung; Android-Sicherung kann sie wie die Kopplung enthalten).
- Tests: neu mobile/test/welle15-app-updater.test.ts (23, Mock-GitHub mit zwei Servern + Node-Attrappe des Plugins: ohne Token/Schalter aus/Browser keine Anfrage, Angebot, Token nie am Download-Server, 401, falsche Plattform/APK/fremde Adresse, sha falsch, unvollständig, Erlaubnis fehlt → Einstellung → weiter, Dialog abgebrochen, Neustart mit geladener APK, neuerer Build verwirft alte APK, Zeitplan), welle15-app-store (4, Token vom PC über das Ereignis, ungültige Tokens, Entkoppeln), welle15-app-ui (3, Karten als HTML); test/remote-server (+2 pushToDevice: nur ein Gerät, öffentliche Adresse abgelehnt, nicht aus der App aufrufbar), welle15-wire (+1), welle15-ui (+2). Nur erfundene Daten. tsc, build, xvfb vitest 102 Dateien/1476 grün (1 skip), mobile build + 91 grün, clip-check 0 Funde. Offen am PC: Token in der App eintragen (oder vom PC senden), nächster App-Build → Knopf → „Jetzt aktualisieren“ → einmal Installieren erlauben → neue Version läuft (echtes Handy).

## Prüfung Welle 15 – Auto-Update PC (adversarial, behoben)
- Download: Ließ sich die Update-Datei nicht anlegen (Forge.new.exe gesperrt, Ordner ohne Schreibrecht – unter Windows meldet die Vorabprüfung ACLs nicht – oder Platte voll), stürzte der Hauptprozess mit einem unbehandelten Fehler ab und die Karte hing für immer bei „Lädt …“ (auch Abbrechen half nicht). Jetzt FileHandle mit klarer Meldung, fsync vor dem Umbenennen.
- „Jetzt aktualisieren“ lud über die Asset-Adresse der letzten Prüfung (bis 6 h alt). Das Release wird bei jedem Push neu angelegt → 404 und verwirrende Meldung. Jetzt wird vor dem Download frisch abgefragt (lädt den neuesten Build; ist das Release nicht mehr neuer: Hinweis statt Fehler).
- Windows-Hilfsskript: losgelöst gestartet hat cmd keine Konsole – tasklist/find/ping hätten jede Sekunde eigene Konsolenfenster geöffnet; außerdem lag sein Arbeitsordner im Temp-Ordner des portablen Entpackers (blieb liegen). Jetzt zwei Stufen in einer unsichtbaren Konsole (Stufe 2 per start /b, außerhalb des Job-Objekts von Forge), /v:off, cwd = Ordner der exe; Forge beendet sich erst, wenn Stufe 1 fertig ist (Fehler = Meldung, kein Beenden). Neuer Test test/welle15-win-replace.test.ts führt das Skript in der Windows-Action echt aus (Pfad mit Leerzeichen, Umlauten, &, (), %, !; gesperrte exe; Konsolenfenster).
  Beleg aus der Windows-Action: mit der alten, losgelösten Art meldet ein Hilfsprogramm der Stufe 2 ein sichtbares Konsolenfenster (IsWindowVisible = True). Endet der startende Prozess, bevor Stufe 1 fertig ist, wird Stufe 1 mitgerissen (im ersten Testlauf gesehen) – deshalb wartet Forge auf Stufe 1.
- Kein Zeitlimit bis die Download-Antwort beginnt (ewig 0 %) → Zeitlimit; vorzeitiges Verbindungsende hieß „Prüfsumme stimmt nicht“ → „Download unvollständig“; Zeitlimits kamen als englischer Text → deutsche Meldung.
- Token: unsichtbare Zeichen aus dem Kopieren (z. B. U+200B) ergaben „keine Internetverbindung“ → klare Meldung beim Speichern; tmp-Datei des Tokens ohne Schlüsselbund kurz für alle lesbar → von Anfang an 0600. Neuer Token während einer laufenden Prüfung mit dem alten wurde als „ungültig“ gemeldet → wartet jetzt und prüft neu.
- Reste abgebrochener Updates (Forge.new.exe, .<AppImage>.update-*) werden beim Start gelöscht (älter als 10 min). Release-Link nur auf github.com. 401 beim Installieren nur ein Toast statt zwei; Release beim Installieren nicht mehr neuer → Hinweis-Toast.
- Verworfen (geprüft, kein Fehler): Downgrade (Build-Nummer muss steigen und Commit verschieden), Token-Leck über Fernzugriff/settings:get/Logs (Kanäle nicht freigegeben, Status ohne Wert, Meldungen ohne Token), Pfad-Injection über manifest.file (nur Namensvergleich, Ziel kommt aus PORTABLE_EXECUTABLE_FILE/APPIMAGE), Linux-Austausch (rename im selben Ordner atomar, altes AppImage bleibt eingehängt), Regel 5a (nur erfundene Testdaten).
- Tests: test/welle15-updater.test.ts +10 (Datei nicht anlegbar, neu gebautes Release, nicht mehr neuer, Zeitlimits, unvollständig, Stufe 1 abwarten/Fehler, Token-Wechsel, Release-Link, Reste), welle15-wire +3, welle15-ui +1, welle15-win-replace (2, nur Windows – in der Windows-Action). Offen am PC wie zuvor: echter Durchlauf mit Token auf Windows und Linux.

## Welle 15 – Auto-Update PC (Windows portable Forge.exe, Linux AppImage) (fertig, ohne echten Token nur gegen Mock-GitHub getestet)
- Build-Kennung: Actions setzen FORGE_BUILD (run_number) und FORGE_SHA (Commit) → `__FORGE_BUILD__`/`__FORGE_SHA__` (electron-vite und mobile/vite), Anzeige im ⋯-Menü und in Einstellungen → Updates. Jedes Release (forge-windows, forge-linux, forge-remote) bekommt manifest.json (scripts/release-manifest.mjs: Build, Commit, Datum, Größe, sha256, Commit-Betreffs seit dem letzten Build – Desktop ohne mobile/, App nur mobile/ – plus Verlauf der letzten 20 Builds). Workflows: fetch-depth 0, Veröffentlichung nacheinander (concurrency), Tag auf den gebauten Commit.
- src/main/updater.ts (ohne Electron, testbar): GitHub-API mit dem Lese-Token, manifest.json als Asset, Build-Vergleich; Download-Weiterleitung ohne Token, fremde Asset-Adressen abgelehnt. Prüfung 20 s nach dem Start und alle 6 h, nie während eines Auftrags (5 min später), nur mit Token + „Automatisch nach Updates suchen“ + gepackter App – sonst keine einzige Anfrage. 401 → „Update-Token abgelaufen oder ungültig – neuen eintragen“ (Toast + Warnknopf oben rechts), Ablaufdatum des Tokens wird gezeigt, 7 Tage vorher Hinweis.
- Installieren: Download mit Fortschritt, Größe + sha256 geprüft (falsch → nichts ersetzt), dann Linux: neue Datei neben $APPIMAGE, chmod 755, atomar umbenennen, Neustart; Windows: Forge.new.exe neben der exe, .cmd in %TEMP% wartet auf das Ende von Forge, ersetzt die exe (Wiederholung, solange gesperrt), startet neu, löscht sich. Läuft ein Auftrag: Frage „Nach dem Auftrag aktualisieren?“ (lädt sofort, tauscht danach). npm run dev, deb/tar.gz/Ordner: kein Austausch, nur Hinweis.
- Oberfläche: Knopf „↑ Update“ oben rechts (nur mit Update, Lila-Blau-Verlauf, GSAP-Glanz alle ~5 s, pausiert per framegate/verstecktem Fenster/Animationen aus), Karte „Update Build N“ mit Änderungen, Fortschritt, Abbrechen, Fehler; Einstellungen → Updates: Version/Build/Commit, Token-Feld (safeStorage: Windows-Anmeldung bzw. Schlüsselbund; ohne Schlüsselbund nur Dateirechte mit Hinweis; nie in settings.json, nie an die App), Schritt-für-Schritt-Anleitung (Fine-grained, nur Repo Forge, Contents: Read-only), „Automatisch nach Updates suchen“, „Jetzt prüfen“. Update-Kanäle nicht im Fernzugriff.
- CLAUDE.md Regel 5: Ausnahme (b) Update-Prüfung bei GitHub (nur mit Token des Benutzers, abschaltbar). SPEC.md 3.21, START.txt ergänzt.
- Bewusst nicht in diesem Paket: Android-App-Updater und Token-Übergabe PC → App (inzwischen umgesetzt, s. oben), Plattform-Neutralität (Punkt 8).
- Tests: neu test/welle15-updater.test.ts (26, Mock-GitHub auf 127.0.0.1: kein Token → keine Anfrage, neuer Build → Angebot, Token nie am Download-Server, 401, sha falsch → Abbruch, Austausch Linux/Windows, Warten auf Auftragsende, Abbrechen, Zeitplan), test/welle15-wire.test.ts (9, safeStorage-Attrappe, Fernzugriff ausgeschlossen), test/welle15-ui.test.tsx (15), test/release-manifest.test.ts (9, Temp-git-Repo). Nur erfundene Daten. tsc, build, xvfb vitest 102 Dateien/1457 grün (1 skip, E2E grün), mobile build + 61 grün. Offen am PC: Token eintragen, nächster Push → Knopf erscheint → ein Klick → neue Version läuft (Windows und Linux am echten Rechner).


## Prüfung Welle 14 Teil 3 (adversarial, behoben)
- Ziehen/Einfügen: .ts-Dateien wurden als „keine Textdatei“ abgelehnt, weil Windows sie als video/vnd.dlna.mpeg-tts (Linux video/mp2t) meldet; .svg als Bild. Bekannte Text-Endungen zählen jetzt vor dem MIME-Typ (Main prüft den Inhalt ohnehin auf NUL-Bytes).
- HTML-Vorschau: änderte ein Lauf nur das CSS, blieb die Vorschau beim alten CSS (HTML-Text gleich → CSS nicht neu gelesen). Jedes Neuladen zählt jetzt rev hoch und liest das CSS neu.
- Hooks: onFinish lief nach Etappen auch, wenn keine Etappe etwas geändert hatte (im zweiten Versuch gilt „ohne Änderung“ als erledigt) – jetzt nur mit Änderungen. Eine kaputte forge.json ohne „hooks“ zeigte die Karte „Hooks fehlerhaft“ – jetzt kein Hooks-Fehler. Die Freigabe-Karte zeigt unsichtbare Zeichen und Richtungs-Steuerzeichen sichtbar als ⟨U+XXXX⟩ (ein Befehl kann nicht harmlos aussehen), Zeilenumbrüche bleiben sichtbar.
- Volltextsuche: Sprung zur Nachricht nutzt createdAt (lokale Hinweiszeilen verschoben den Index); nicht geschlossene Anführungszeichen beim Tippen („"rote Ba“) liefern jetzt Treffer statt nichts.
- Geprüft, ohne Änderung: KV-Cache (Hooks nur an Tool-Ausgaben, Präfix byte-gleich), Regel 5a (Suche nur Main/Oberfläche, kein Tool, nicht im Fernzugriff), srcdoc-iframe unter der Fenster-CSP in Electron gerendert (sandbox="" ohne Skripte). Bewusst so: Hooks wie „npm run lint“ führen Projektdateien aus, die das Modell ändern kann – wie verify.
- Tests: test/welle14c-core.test.ts (+2: Etappen/onFinish, Anführungszeichen; kaputte forge.json ohne Hooks) und test/welle14c-ui.test.tsx (+4: Text-Endungen vor MIME, CSS-Neuladen/rev, Sprung über createdAt, sichtbare Steuerzeichen). tsc, build, xvfb vitest 98 Dateien/1398 grün (1 skip).

## Welle 14 Teil 3 – Dateien ziehen, Volltextsuche, HTML-Vorschau, Hooks (fertig, nicht mit echtem Modell getestet)
- Dateien ziehen/einfügen: Textdateien irgendwo ins Fenster ziehen oder (aus dem Dateimanager kopiert) mit Strg+V einfügen → Anhang wie 📎 (Pfad über webUtils.getPathForFile, Linux auch file://-Liste/Nautilus); ohne Pfad (z. B. aus dem Browser) → Textblock mit Code-Zaun an der Cursorposition. Ordner, Bilder, Binärdateien mit Meldung abgelehnt. Main: will-navigate nur innerhalb der App (eine gezogene Datei öffnet nie als Seite).
- Volltextsuche über Chats: Suchfeld links sucht ab 2 Zeichen zusätzlich im sichtbaren Text aller Unterhaltungen (Nutzer + Antworten; ohne Harness, Anhänge, Tool-Ausgaben, Nachdenken), Wörter/„Phrasen“, Abschnitt „Im Verlauf gefunden“ mit hervorgehobenen Ausschnitten, Klick springt zur Nachricht (kurz hervorgehoben). Nur Main-Prozess für die Oberfläche (session:search, Index im Speicher je Datei) – kein Tool, nichts in RunOptions, kein Kern-Modul, nicht im Fernzugriff (Regel 5a, per Test abgesichert).
- HTML-Live-Vorschau: .html im Vorschau-Bereich als Seite (Umschalter Vorschau/Code, ↻), iframe sandbox="" + srcdoc, CSP ohne Netz, base target=_blank, lokale Stylesheets eingebettet; ändert ein Lauf die Datei oder ihr CSS, lädt sie neu. Skripte laufen bewusst nicht (CSP des Fensters gilt auch im srcdoc-iframe; für JS ↗ extern öffnen). Nebenbei: „Extern öffnen“ baut unter Linux den Pfad mit / statt \.
- Hooks pro Projekt (forge.json "hooks"): afterEdit (z. B. Formatieren, {file}/FORGE_FILE, Hinweis an der Tool-Ausgabe, verändert der Hook die Datei → erst neu lesen), beforeCommand (Exit ≠ 0/Zeitlimit sperrt run_command/run_background/verify mit Ziel, keine Rückfrage, nichts ausgeführt), onFinish (nach erfolgreichem Lauf mit Änderungen). Laufen NUR nach Freigabe genau dieser Fassung (Prüfsumme in <Datenordner>/hook-approvals.json): Karte im Chat (Freigeben/Ablehnen/Später), jede Änderung an forge.json (auch vom Modell) → neue Freigabe nötig. Einstellungen → Agent: Schalter „Hooks aus forge.json ausführen“ (Hilfetext) + Liste der Entscheidungen. Ergebnisse im Terminal-Panel, Hinweiszeilen am Lauf, Toast bei Sperre/Fehler. Fehlerhafte Hooks reißen „verify“ in forge.json nicht mit. KV-Cache: nichts im Präfix, nur an Tool-Ausgaben angehängt.
- Bewusst nicht: Suche und Hooks-Freigabe in der Android-App (nur PC; Hook-Ereignisse ignoriert die App still), Skripte in der HTML-Vorschau, Bilder aus dem Projekt in der Vorschau, Bilder als Anhang (kein Bild-Modell).
- Tests: neu test/welle14c-core.test.ts (16: Hooks-Format/Prüfsumme/Muster, Agent-Läufe mit afterEdit/beforeCommand/onFinish gegen den Mock inkl. Präfix-Stabilität, Freigabe-Zustände, Volltextsuche, Regel 5a, Navigationsschutz) und test/welle14c-ui.test.tsx (13), nur erfundene Daten. tsc, build, xvfb vitest 98 Dateien/1392 grün (1 skip, E2E grün); Android-App unverändert. Offen am PC: npm run smoke, Ziehen aus Explorer/Nautilus am echten Rechner, ein Formatier-Hook am echten Projekt.


## Prüfung Welle 14 Teil 2 (adversarial, behoben)
- Hunks/edit_file: Teilannahme verlor eine Leerzeile am Ende des ersetzten Bereichs (Vorschau rechnete mit anderem Zeilenende als edit_file). Blöcke jetzt aus genau den Zeilen, die edit_file ersetzt/schreibt.
- Änderungspanel: Blockansicht nur noch für echte UTF-8-Dateien – das Verwerfen hätte Umlaute einer Windows-1252-Datei in „�“ verwandelt (auch in behaltenen Blöcken). Sonst Hinweis, „Rückgängig“ setzt ganz zurück.
- Zurückspulen: Projekt im Unterordner eines Repos – git-Pfade (Repo-Wurzel) und Sicherungs-Pfade (Projekt) jetzt gleich geschrieben, keine doppelten Dateien in Vorschau/Ergebnis. Startet während des Zurücksetzens ein Auftrag (z. B. aus der App), wird der Verlauf nicht gekürzt (Meldung nennt Zurückgesetztes und die Kopie).
- /init: Speichern schreibt in das Projekt, für das der Vorschlag erstellt wurde (vorher: nach Strg+N in das gerade offene).
- Datenordner zusammenführen: globale FORGE.md wird mitgenommen, wenn sie im Ziel fehlt.
- Tests: neu test/pruefung-welle14b.test.ts (7) + 1 in welle14b-ui (nur erfundene Daten). tsc, build, xvfb vitest 96 Dateien/1363 grün (1 skip, E2E grün). Offen am PC wie oben: npm run smoke, /init und Zurückspulen am echten Projekt.

## Welle 14 Teil 2 – /init, Regel-Hierarchie, Zurückspulen, Hunks (fertig, nicht mit echtem Modell getestet)
- /init: Vorschlag für die FORGE.md des Projekts ohne Modell (Prüfbefehl, Projektart, README-Absatz, Skripte, Ordner, Repo-Karte), Dialog zum Bearbeiten, gespeichert erst mit „Speichern“ (nicht, wenn die Datei sich seit dem Vorschlag geändert hat). Erneutes /init ersetzt nur die eigenen Abschnitte; Kopf, eigene Abschnitte und „Gelernt (Forge)“ bleiben.
- Regel-Hierarchie: globale FORGE.md im Datenordner (Einstellungen → Agent → Globale Regeln, wandert beim Datenordner-Wechsel mit), CLAUDE.md/AGENTS.md (Repo-Wurzel über .git, dann Projekt; gleicher Inhalt einmal) fest sortiert im Systemprompt (global → Projekt-FORGE.md → CLAUDE.md → AGENTS.md); ohne Dateien byte-gleich wie vorher, Vorwärmen identisch. FORGE.md in Unterordnern wird beim Betreten (read/write/edit/list/outline/grep) an die Tool-Ausgabe angehängt – einmal je Kontext, nie im Präfix. Abschaltbar („Regel-Dateien laden“, Hilfetext).
- Zurückspulen bis Nachricht N (Knopf an eigenen Nachrichten): Vorschau (Nachrichten, Dateien je Auftrag), dann Sicherungen der Aufträge ab N rückwärts zurück, git-Checkpoint für den Rest (Befehle), Konflikte bleiben unangetastet, Verlauf 0..N-1, optional Kopie „(vor dem Zurückspulen)“, Text wieder im Eingabefeld. runId an der Auftrags-Nachricht (geht nie ans Modell); ältere Verläufe über Sicherungs-Zeitpunkte. Nachricht wird per createdAt/Text eindeutig gefunden (lokale Hinweiszeilen verschieben den Index).
- Hunks: Berechtigungskarte zeigt ab 2 Änderungsblöcken je Block einen Haken, „Ausgewählte übernehmen“ schreibt nur diese (prüft, dass die Blöcke noch dieselben sind), Modell bekommt die abgelehnten Blöcke genannt und muss vor dem nächsten edit_file neu lesen. Änderungspanel: „Blöcke …“ je geänderter Datei, abgewählte Blöcke zurück auf den Stand vor dem Lauf (Prüfsumme, Dateirechte bleiben, danach weiter rückgängig machbar).
- Nebenbei: wackeliger Test (Hintergrund-Puffer, process.exit verwarf Pipe-Ausgabe) stabil; Hinweiszeile „Teilweise übernommen“ auch in der Android-App.
- Bewusst nicht: Zurückspulen/Hunks/init in der Android-App (nur PC; Freigaben aus der App bleiben ganz/gar nicht), CLAUDE.md/AGENTS.md in Unterordnern (nur FORGE.md).
- Tests: neu test/welle14b-core.test.ts (15), welle14b-main.test.ts (10), welle14b-runs.test.ts (2), welle14b-ui.test.tsx (7), mobile +1 (nur erfundene Daten). tsc, build, xvfb vitest 95 Dateien/1356 grün (1 skip, E2E grün), mobile build + 61 grün. Offen am PC: npm run smoke, /init und Zurückspulen am echten Projekt.

## Prüfung Welle 14 Teil 1 (adversarial, behoben)
- Sicherheit: Dauerhafte Freigaben – ein Zeilenumbruch wurde beim Vergleich zu einem Leerzeichen, „npm run *“ gab so „npm run build<Umbruch>rm -rf …“ ohne Rückfrage frei. Jetzt zählt ein Umbruch als Verkettung, mehrzeilige Befehle bekommen keine Freigabe; ein Muster beginnt nie mit * („*“ hätte jedes Programm freigegeben); Muster über 500 Zeichen werden abgelehnt.
- Lauf hing: „Immer erlauben“ bei einem Befehl über 500 Zeichen ließ die IPC-Prüfung scheitern – die Erlaubnis kam nie an. Jetzt nimmt der Hauptprozess die Antwort immer an (Regel mit Meldung abgelehnt), der Knopf erscheint nur für zulässige Befehle, und kommt eine Antwort nicht an, erscheint die Karte wieder.
- Beenden von Forge: Während llama-swap gestoppt wird, startete pump() noch wartende Aufträge bzw. einen Folgeauftrag aus Steuer-Nachrichten – jetzt nicht mehr.
- Steuern: Kam „eingespeist“ vor der Antwort auf run:steer an, stand die Nachricht bis zum Laufende als „wartend“ da (PC und App) – behoben.
- Plan: eingerückte Unterpunkte wurden eigene Todo-Punkte (jetzt nur oberste Ebene); bei „weiter“ nach „Umsetzen“ sahen Kritiker/Etappen nur „Setze die Schritte oben um.“ – jetzt mit den Schritten; „Ändern“ setzt /plan VOR schon getippten Text (angehängt lief die Nachricht im normalen Modus); App erkennt Pläne wie der PC (auch Aufzählung/Checkboxen).
- Etappen: laufende Hintergrund-Prozesse stehen im Hinweis der nächsten Etappe (frischer Kontext kannte sie nicht). Einstellungen: ungültiges Muster beim Bearbeiten wird zurückgesetzt statt leer stehen zu bleiben, Felder mit Hilfetext.
- Verworfen: Stopp mit wartender Steuer-Nachricht startet einen Folgeauftrag – gleiche Logik wie die Warteschlange (geht nach dem Abbruch raus, „Jetzt senden“ baut darauf). KV-Cache: Systemprompt/Tool-Liste unverändert, Etappen-Hinweis nur im frischen Etappen-Kontext.
- Tests: welle14-core +5, welle14-runs +3, welle14-ui +4, mobile welle14 +2 (nur erfundene Daten). tsc, build, xvfb vitest 91 Dateien/1321 grün (1 skip, E2E grün), mobile build + 60 grün.

## Welle 14 Teil 1 – Steuern, Plan → Umsetzen, Hintergrund-Befehle, dauerhafte Freigaben (fertig, nicht mit echtem Modell getestet)
- Steuern während des Laufs (PC und Android-App): Enter im laufenden Auftrag speist die Nachricht vor der nächsten Modellrunde ein (IPC run:steer, Event steer pending/injected/deferred), nichts bricht ab; Antwort ohne Tool-Call bei wartender Nachricht ist kein Abschluss. Liste „wird vor der nächsten Runde eingespeist“ über dem Eingabefeld; Strg+Enter bzw. „Einreihen“/„Danach“ = für danach. Endet der Lauf vorher, wird ein Folgeauftrag gestartet (und als aktiver Lauf übernommen). Etappen/Kritiker/Zusammenfassung kennen die Hinweise; „weiter“ hält sie nie für die Aufgabe.
- Plan → Umsetzen/Ändern: nach einem Plan-Lauf (Modus Plan oder /plan, ≥ 2 Schritte) Karte mit „Umsetzen“ (Schritte → Todo-Liste, Abschluss erst wenn abgehakt, Modus Plan → Standardmodus; „weiter“ findet die Liste wieder) und „Ändern“ (/plan im Eingabefeld). RunSummary.mode, run:start fromPlan, core/prompts/plan.ts.
- Hintergrund-Befehle: Tools run_background / read_output / stop_process (fest hinter run_command; im Plan-Modus nicht in der Liste; read_output/stop_process fragen nie). Begrenzter Puffer, inkrementelles Lesen, wait_for/wait_sec; Aufräumen samt Kindern am Laufende (auch Abbruch/Fehler, mit Hinweis) und beim Beenden von Forge (Windows taskkill /t /f, Linux Prozessgruppe).
- Dauerhafte Freigaben pro Befehlsmuster und Projekt (agent.commandRules): Karte „Immer erlauben: <Befehl>“ (PC) bzw. „Immer erlauben in diesem Projekt“ (App), Main speichert nur passende Muster; Einstellungen → Agent → „Dauerhafte Freigaben“ (Liste je Projekt, bearbeiten/löschen/hinzufügen, Hilfetext, speichert sofort). * deckt nie &&, ||, ;, |, >, <, Backticks, $( ab. Pfad-Zuordnung Windows↔Linux gilt mit.
- KV-Cache: Systemprompt unverändert; Tool-Liste einmalig um 3 Tools länger (stabile Reihenfolge); Steuer-Nachrichten nur angehängt. kv-langlauf-Test auf 43 % nachkalibriert (mehr Tool-Tokens). START.txt und SPEC.md 3.18 ergänzt.
- Tests: neu test/welle14-core.test.ts (16), test/welle14-runs.test.ts (4), test/welle14-ui.test.tsx (7), mobile/test/welle14.test.ts (5). tsc, build, xvfb vitest 91 Dateien/1309 grün (1 skip, E2E grün), mobile build + 58 grün. Offen am PC: npm run smoke, Steuern/Hintergrund-Server mit echtem Modell, Windows-Abbruch (taskkill) am echten Rechner. Nicht in diesem Paket: Welle 14 Punkte 5–12.

## Welle 13c – „Hört nicht mehr mittendrin auf“ (fertig, nicht mit echtem Modell getestet)
- Abschluss nur mit `## Fertig` oder echter Rückfrage; frei enden nur Plan-Modus, Smalltalk/Wissensfrage, reine Fragen und Antworten nach abgelehnter Freigabe. Sonst Hinweis „Kein Tool-Call …“ (nudges max. 3 je Lauf, zurück bei Fortschritt), Auto-Verify nur bei echtem Abschlussversuch.
- Offene Punkte: set_tasks todo=true als leichte Todo-Liste (auch kleine Aufgaben), Notizblock-Checkboxen; Abschluss mit offenen Punkten abgelehnt, danach Kritiker auch ohne Diff, sonst nach 3x incomplete (open_todos). Rückfragen ausgenommen.
- Zähler getrennt (Token-Limit, verify, Wächter), Reset nach grünem verify/neuer Änderung, Reflexion zählt nicht, emptyRetries je Runde zurück. finish_reason fehlt = wie length.
- Harness-Texte (Reflexion, Lese-Budget, Denkbudget-Ende, Systemprompt Regel 9 + Rückfrage nur vor der ersten Änderung) verlangen den Tool-Call im selben Schritt; Präfix stabil (einmaliger Cache-Neuaufbau).
- „weiter“/Fragen übernehmen die Denkstufe des vorigen Laufs (auch aus dem Verlauf); Kritiker/Etappen/Zusammenfassung bekommen die ursprüngliche Aufgabe; Etappe nur mit Änderung erledigt, sonst einmal neu (zweiter Versuch kennt die Änderung); summarize mit Rückfall dropToolOutputs, Auftrag wörtlich + erledigt/offen/nächster Schritt.
- Parser: nackte `<function=…>`, JSON-Blöcke bekannter Tools, `<tool_call>` im Denktext; unvollständig/`{_raw}` -> Hinweis „Datei in Teilen schreiben“.
- verify-Zeitlimit eigene Einstellung (600 s), Status ZEITLIMIT = kein Rot. Endgrund als Assistant-Nachricht `## Nicht abgeschlossen`, done.reason/canContinue, Toast je Grund und Knopf „Weiter“ am PC und in der Android-App. Rundenlimit 80 (Modellrunden, 40 migriert, SETTINGS_VERSION 3).
- Stichwörter: Verneinungs-/Objektprüfung für nur lesen/ohne verify, Plan-/Frage-Hinweis entfällt bei Auftragsverben, Wissensfrage ohne Fehlerbezug.
- Tests: neu test/welle13c-abschluss.test.ts (59), test/welle13c-ui.test.tsx (4), mobile reducer (+4); bestehende Mock-Skripte auf `## Fertig` umgestellt, wo das Modell abschließt. tsc, build, xvfb vitest 86 Dateien/1267 grün (1 skip, E2E grün), mobile build + 53 grün. Offen am PC: npm run smoke, mehrstufige Aufgabe mit echtem Modell.

## Prüfung Welle 13c (fertig, nicht mit echtem Modell getestet)
- Selbstfragen („Liegt es am Cache oder am Parser?“, „Warum gibt sie null zurück?“, „Welche Datei …?“) galten als Rückfrage und beendeten den Lauf wieder mittendrin – jetzt nur Anrede (du/Sie groß, nicht am Satzanfang) und „soll ich/darf ich …“.
- „### Erledigt“ neben „### Offen/Nächste Schritte“ ist ein Zwischenstand, kein Abschluss (`## Fertig` gilt immer).
- Grünes verify ohne neue Änderung setzte Hinweise und Ablehnungen (offene Punkte, Wächter) zurück -> Schleife bis zum Rundenlimit; jetzt Fortschritt nur nach Änderung.
- „weiter“ übernimmt die offene Todo-Liste der ursprünglichen Aufgabe (vorher galt ein „## Fertig“ mit offenen Punkten nach „weiter“ als fertig).
- Am Token-Limit abgeschnittene Tool-Aufrufe (`{_raw}`) zählen zum Token-Limit (vorher bis zu 80 Runden mit je Max. Tokens).
- Kritiker bekommt bei offenen Punkten den Diff auch ohne verify, Kopf nennt die offenen Punkte.
- Oberfläche: altes „Weiter“-Angebot verschwindet nach einem späteren Laufende derselben Sitzung (PC und App); „Prüfbefehl jetzt ausführen“ meldet ein Zeitlimit nicht als rot; verify neutral mit Syntaxfehlern bleibt rot.
- Tests: test/welle13c-pruefung.test.ts (12), test/welle13c-pruefung-ui.test.tsx (3), mobile reducer (+1). tsc, build, xvfb vitest 88 Dateien/1282 grün (1 skip, E2E grün), mobile build + 54 grün.

## KV-Cache, Vorwaermen, iGPU (fertig)
- Cache-Diagnose: timings/cached_tokens, Trefferquote + Grund + Tipp (Wartezeile, Kontext-Ring, Dialog 20 Runden, Nutzung). Harness-Fixes: Kompression mit Abstand + gemerkt, FORGE.md stabil im Systemprompt, Etappen gleiche Tools, Lernaufruf nach Abschluss. Langlauf-Praefixtest.
- Vorwaermen (agent.prewarm), Systemprompt+Tools -25 % Tokens, Smalltalk immer sichtbare Antwort (leerer content -> Wiederholung ohne Denken), Harness-Zeilen versteckt.
- Linux: Oberflaeche auf iGPU (render-node-override, ui.renderOnIgpu), Animationen pausieren waehrend Lauf, 30 fps, WebGL-Freigabe; SearXNG erst per HTTP pruefen.
- Fix 'Engine verworfen': Lernaufrufe setzen die Unterhaltung fort (gleiches Praefix, gleiche Tools, tool_choice none), Nachwaermen nach Lernen aus Datei, Diagnose erkennt Zwischenaufrufe/abgebrochenes Vorwaermen. vitest 1112 gruen (E2E-Erwartung tool_choice none nachgezogen).
- verify ohne Pruefbefehl = NEUTRAL (kein Rot, keine Reflexion/Repro/Waechter), Syntaxcheck geaenderter Dateien als Abschluss-Tor; Erkennung erweitert (node --check, py_compile, build/lint/typecheck); forge.json vom Modell nur mit Freigabe; Karte 'Pruefbefehl uebernehmen'. vitest 1118 gruen.
- Tests: vitest 1110 gruen (1 skip), E2E gruen (Lernaufruf jetzt nach Abschluss). Offen am PC: journalctl -k | grep 'pin failed' = 0, smoke.

## KV-Cache-Diagnose + Harness-Ursachen fuer "Kontext verarbeiten dauert lange" (fertig, nicht mit echtem Modell getestet, nicht committet)
- Messen (src/core/llm/kvcache.ts, openai-client.ts): llama.cpp-timings (cache_n/prompt_n/prompt_ms, auch im Stream-Schlusschunk) bzw. usage.prompt_tokens_details.cached_tokens; robust ohne beides. Register des zuletzt gesendeten Prompts je Server (ein Cache-Platz bei --parallel 1) und je Absender (cacheTag: main:<Sitzung>, Kritiker, Lernen, Lernen aus Datei, Zusammenfassung).
- ContextStats: cacheTokens, promptEvalTokens, promptEvalMs, cacheHitPct, lastCacheMissReason, cacheTip, cacheHistory (letzte 20 Runden je Sitzung, RunOptions.cacheHistory), pendingCache (Prognose vor dem Request). Gruende: Etappe/Kompression (gewollt), Modell, Denkaufwand, Systemprompt geaendert (Modus/Pruefbefehl/FORGE.md/...), Tool-Liste, Verlauf vorne geaendert bei Nachricht N, Zwischenaufruf/anderer Chat, Modell neu geladen, Engine hat Cache verworfen - je mit Tipp.
- Anzeige: Wartezeile "Modell verarbeitet den Kontext · Cache ~98 % · ~412 neu" (gelb + "Neuaufbau: Grund"), sonst "letzte Runde: Cache 98 % · 412 neu (1,2 s)"; Kontext-Ring gelber Punkt + Grund/Tipp im Panel; Kontext-Dialog Liste der letzten 20 Runden + Ø; Nutzungsuebersicht Kachel "Cache-Quote (Ø)".
- Audit/behoben: (1) Kompression mit Abstand (Ziel Schwelle x 0,75: 4/2/1 Tool-Runden behalten, dann zusammenfassen) statt jede Runde knapp unter der Schwelle neu zu kuerzen; (2) komprimierter Stand wird je Sitzung gemerkt und im naechsten Lauf wieder gesendet (vorher: jede Nachricht in langen Chats kuerzte/zusammenfasste neu = kompletter Neuaufbau + Zusatzaufruf); (3) FORGE.md: gelernte Regeln aenderten nach jedem erfolgreichen Lauf den Systemprompt -> jetzt Stand zu Sitzungsbeginn im Systemprompt, neue Zeilen in der Kontext-Nachricht; (4) Etappen mit eigenem Systemprompt/Tool-Liste -> jetzt identisch (set_tasks meldet dort "nicht verfuegbar"). Geprueft und ok: reasoning_effort konstant (Denkaufwand je Runde nur ueber reasoning_budget + Harness-Text), enable_thinking nur am Ende, keine Zeitstempel/Zaehler vorne, Kritiker/Reflexion/Notizblock/Fehlerstellen/bekannte Loesung/Repo-Karte nur angehaengt. Bewusst: Zwischenaufrufe (Lernen, Zusammenfassung) belegen den Platz -> --cache-ram.
- Adversariale Pruefung (test/kv-langlauf.test.ts, 4 Tests): langer Lauf gegen den Mock (>10 Runden, Tool-Ausgaben, verify rot->gruen, Reflexion, Kritiker-Befund, Notizblock, Lernen, Auto-Kompression an der Schwelle, 2 Folgenachrichten, Vorwaermen) - jedes Request-Paar exaktes Praefix oder Abweichung mit angezeigtem Grund; chat_template_kwargs je Runde gleich (nur enable_thinking bei adaptivem Denken). Dabei behoben: (5) learnFromFix lief mitten im Lauf (Zwischenaufruf -> naechste Agenten-Runde las ALLES neu) -> jetzt nach der Rundenschleife (Reflexions-Lernen bleibt sofort); (6) Kalibrierung startete jeden Lauf bei 1 -> bei ueberschaetzender Schaetzung unnoetige Kompression gleich beim ersten Request der naechsten Nachricht; jetzt je Sitzung gemerkt; (7) Folgenachricht nach Etappen wurde als gelber Fehltreffer "Verlauf vorne geaendert (Kompression/Ersetzung)" gemeldet -> jetzt gewollter Neuaufbau "Nach Etappen" (nur ohne Vorwaermen). learn/autolearn/kvcache-diagnose-Tests an die neue Reihenfolge angepasst. Nicht pruefbar: chat_template_lokal_agentic.jinja (nicht im Repo).
- START.txt: Abschnitt "KONTEXT VERARBEITEN DAUERT LANGE?" (Anzeige, Gruende, --cache-reuse 256, --cache-ram 16384, --parallel 1, ttl, kein zweiter Client). SPEC.md 5 + 5.1.
- Mock-Server simuliert einen Cache-Platz (timings aus gemeinsamem Praefix, cacheDrop, loadMs, cachedTokensInUsage). Tests: test/kvcache-diagnose.test.ts (17), test/cache-display.test.tsx (8), stages.test.ts angepasst. Offen am PC: npm run smoke, Anzeige mit echtem llama-swap ansehen.


## Welle 12 (fertig): Coding-Qualitaet
- Kritiker-Runde, Test-Waechter, Repro-Pflicht (rot->gruen), Denkaufwand nach Schwierigkeit, Reflexion nach rot, Notizblock, gestufte Pruefung, Repo-Karte/find_symbol, Fehler-Fingerabdruck, git-Checkpoints, Bench-Vergleich je Schalter; Einstellungen -> Qualitaet.
- Gewinner-Gedanke -> Wissenspunkt (reflection-learn.ts): letzte Reflexion vor Gruen + falsche Faehrten, Tag reflexion/fingerprint, beim gleichen Fehler zuerst als Hinweis; agent.reflectionLearn. test/reflection-learn.test.ts; vitest 72/1061 gruen.
- Unabhaengige Pruefung: 12 Schwachstellen gefunden, 11 behoben, bei einer nur das Symptom abgefangen. vitest 71 Dateien/1057 gruen, E2E gruen. Offen: smoke + bench:vergleich mit echtem Modell.

## Welle 12 – unabhaengige Pruefung (fertig, nicht mit echtem Modell getestet)
- Behoben: Kritiker-Runde nur mit sichtbarem Diff (Frage, bei der nur "npm test" lief, wurde sonst zur Arbeitsrunde); in Etappen prueft der Kritiker nur die Etappe (sonst "Mangel: Etappe 2 fehlt" schon in Etappe 1). Erst reproduzieren lehnt nur ab, wenn das Modell Dateien geaendert hat; ein vorheriges "npm test" per run_command verhindert den roten Nachweis nicht mehr. Denkaufwand-Hinweise nicht im Plan-Modus. Zurueckgehaltene Aenderung (Reflexion) + sofort "Fertig" endet nicht mehr still als Erfolg (einmal abgelehnt).
- Test-Waechter ohne Fehlalarme bei: Umbenennen foo.test.ts -> bar.test.ts, node_modules-Pfaden, "fit(" in Python, Zusammenfassen zu it.each/parametrize; gekuerzte go-Ausgabe liefert keine falsche Testzahl, ctest-Skips aus der Liste am Ende.
- Gestufte Pruefung: fehlendes Werkzeug (exit 127/9009, "No module named", cmd.exe-Meldung) = Stufe ausgelassen statt rot; eslint/ruff/flake8/mypy nur fuer Dateien in den Zielpfaden des vollen verify ("eslint src" lintet scripts/ nicht).
- git-Checkpoints: "Commit erstellen" lehnt ab, wenn seit dem Lauf ein anderer Branch ausgecheckt ist (nie Commit auf fremden Branch).
- Tests: test/welle12-pruefung.test.ts (16: alle Schalter zusammen, stures Modell endet nach <=10 Anfragen, KV-Cache ueber 3 Nachrichten inkl. Kritiker, Harness unsichtbar, Smalltalk/Plan, Windows/Linux per process.platform, git-Branches). tsc (+ mobile), build, xvfb vitest 71 Dateien/1057 gruen (1 skip), E2E Electron gruen. Offen am PC: npm run smoke, npm run bench:vergleich.

## Welle 12d – git-Checkpoints + Bench-Vergleich + Doku (fertig, nicht mit echtem Modell getestet)
- git-Checkpoints (src/core/git/checkpoint.ts, src/main/git-checkpoints.ts, Verdrahtung runs.ts/backups.ts): nur wenn der Projektordner in einem git-Repo liegt und dort nicht ignoriert ist, nicht im Plan-Modus. Vor dem Lauf Schnappschuss des ganzen Arbeitsbaums (inkl. unversionierter Dateien) ueber einen temporaeren Index -> refs/forge/<runId> (die letzten 20); Branch, Staging und Arbeitsbaum bleiben unberuehrt. Laufende: zweiter Schnappschuss, Dateiliste per git diff, Commit-Vorschlag (Betreff = erste Zeile der Aufgabe + Dateiliste) nur nach gruenem Abschluss. Panel "Aenderungen": Abschnitt git-Checkpoint mit bearbeitbarem Vorschlag, "Commit erstellen" (nur Dateien des Laufs, Identitaet des Benutzers, nie push) und "Ueber git zuruecksetzen" (git restore --worktree, neu angelegte loeschen, Konflikte bleiben). IPC run:git-commit / run:git-undo, RunChanges.git. Kein Modellaufruf, Kern/Systemprompt/Tool-Liste unveraendert. Einstellung agent.gitCheckpoints (an).
- Bench (scripts/bench-forge.mjs): BENCH_SWITCHES um gitCheckpoints ergaenzt; --compare [liste] faehrt "alle an" + je "ohne <schalter>" nacheinander, --repeat N, Tabelle (bestanden, Differenz zu "alle an", fertig, verify-Runden, Dauer, Tokens) auf der Konsole + bench-out/vergleich-<task>-<zeit>.md, results.jsonl mit variant. npm run bench:vergleich.
- Einstellungen: neuer Tab "Qualität" mit allen Welle-12-Schaltern (aus dem Tab Agent verschoben) + git-Checkpoints, Zwischenueberschriften. START.txt-Abschnitt "WELLE 12 - QUALITAET", SPEC.md 1.5 + 3.15.
- Tests: test/git-checkpoints.test.ts (9, echte git-Repos im Temp-Ordner, erfundene Daten), bench-forge.test.ts (+1, Vergleich mit Ersatz-Laeufer). tsc (+ mobile), build, vitest 70 Dateien/1041 gruen (1 skip). Offen am PC: npm run smoke, npm run bench:vergleich -- --task <task6/task7> (echtes Modell, Stunden).

## Welle 12c – schneller pruefen, Code finden, bekannte Loesungen (fertig, nicht mit echtem Modell getestet)
- Gestufte Pruefung (src/core/verify/tiers.ts): verify des Modells nach Aenderungen -> erst Typecheck/Lint (tsc, eslint, mypy, ruff, flake8, cargo check, go vet) und betroffene Tests (vitest/jest/mocha/node --test/pytest/go test; foo.ts -> foo.test.ts, test_foo.py, importierende Tests). Nur Werkzeuge, die das volle verify selbst ausfuehrt (inkl. npm-Skripte), JS-Werkzeuge ueber node "node_modules/..." (kein npx). Rot -> volles verify uebersprungen (zaehlt als rot); gruen -> volles verify beim Abschluss bzw. beim naechsten verify ohne Aenderung. forge.json "tiers" fuer eigene Befehle ({files}). Windows (cmd.exe, python) und Linux (bash, python3/venv). Einstellung agent.tieredVerify (an).
- Repo-Karte + find_symbol (src/core/context/repomap.ts, src/core/tools/find_symbol.ts): Symbolindex aus outline.ts, einmal je Projekt gebaut, danach nur Geaendertes neu; find_symbol = Definition + Verwendungen; ab 25 Quelldateien kompakte Karte der wichtigsten Module in der Kontext-Nachricht. Einstellung agent.repoMap (an, steuert auch die Tool-Liste -> je Sitzung fest).
- Fehler-Fingerabdruck (src/core/memory/fingerprint.ts): verify rot -> bis zu 3 normalisierte Fehlerkerne, Suche im Lernspeicher (Tag fehler:<key> exakt, sonst aehnlicher Fehlerkern) -> Hinweis "derselbe Fehler wurde am ... so geloest". Einstellung agent.knownFixes (an). learn.ts: Normalisierung als normalizeErrorLine ausgelagert (Verhalten gleich).
- Oberflaeche: drei Schalter mit Hilfetext, ToolCard zeigt "Schnellprüfung grün" (und VERIFY ZIEL GRÜN jetzt gruen statt rot), Hinweiszeilen tiered/known_fix, Schritt "Sucht Symbol". Bench: --off tieredVerify,repoMap,knownFixes.
- Tests: test/tiered-repomap-fixes.test.ts (24, Mock-Server, erfundene Daten, KV-Cache-Pruefung). tsc (+ mobile), build, vitest 69 Dateien/1031 gruen (1 skip). Offen: npm run smoke + npm run bench vor/nach (mit --off) am PC.

## Welle 12b – Denkweise + Notizblock (fertig, nicht mit echtem Modell getestet)
- Schwierigkeit schaetzen (src/core/prompts/effort.ts): Absicht + Dateizahl + Umfang -> leicht/mittel/schwer. leicht = Denk-Budget 2048 je Runde, schwer = Hinweis "gruendlich" + Nachdenken nach jedem Rot, 2x rot in Folge -> Nachricht "Denkaufwand sehr hoch (xhigh)" + Nachdenken an. Nur Request-Felder (enable_thinking, reasoning_budget) und Harness-Text; Systemprompt/reasoning_effort/Tool-Liste unveraendert (KV-Cache). Einstellung agent.effortHints (an).
- Reflexion nach rot (src/core/review/reflection.ts): nach verify rot drei Zeilen Hypothese/Beleg/Aenderung vor der naechsten Datei-Aenderung, sonst einmal zurueckgehalten; gleiche Hypothese wie ein frueherer roter Versuch -> "Ansatz wechseln". Einstellung agent.reflection (an).
- Notizblock (Tool notes, src/core/tools/notes.ts): append/set/read, max. 4000 Zeichen, nur im Speicher; in jeder Etappe und nach jeder Kompression wieder eingefuegt; aufklappbar in der Etappen-Karte (TaskList). Einstellung agent.notes (an).
- Bench: scripts/bench-forge.mjs --off criticReview,testGuard,reproFirst,effortHints,reflection,notes schaltet Bausteine einzeln aus (steht als off in results.jsonl); Mock-Skript schreibt nach Rot die drei Reflexionszeilen.
- Tests: test/thinking-notes.test.tsx (20, inkl. KV-Cache ueber 3 Nachrichten); test/e2e-electron.test.ts pinnt Kritiker/Repro/Reflexion aus (Skript = klassischer Fix-Loop; war mit den 12a-Standardwerten rot). tsc, build, vitest 68 Dateien/1007 gruen (1 skip). Offen: npm run smoke + npm run bench vor/nach (mit --off) am PC.

## Welle 12a – Qualitaet am Abschluss (fertig, nicht mit echtem Modell getestet)
- Kritiker-Runde vor "Fertig" (src/core/review/critic.ts): nach gruenem verify ein Modellaufruf ohne Tools mit Aufgabe + Diff (Schnappschuss vor der ersten Aenderung) + festem Pruefauftrag; "KRITIK: MÄNGEL" -> neue Arbeitsrunde, max. 2 Runden. Einstellung agent.criticReview (an).
- Test-Waechter (src/core/verify/testguard.ts): Testanzahl aus verify (vitest/jest/pytest/cargo/ctest/mocha/go), neue skip/only/xit/ignore, entfernte Testfaelle, auskommentierte asserts, geloeschte Testdateien -> Abschluss abgelehnt. Aus, wenn der Benutzer das Loeschen selbst verlangt. Einstellung agent.testGuard (an).
- Erst reproduzieren (src/core/verify/repro.ts, verify target=<befehl>): nur bei Absicht fix/broken/debug rot->gruen-Nachweis Pflicht, max. 2 Ablehnungen, dann mit Warnung. Einstellung agent.reproFirst (an). Systemprompt/Tool-Liste unveraendert (KV-Cache), Hinweise unsichtbar; Anzeige als loop_guard-Hinweiszeile.
- Tests: test/quality-gate.test.ts (33); vitest 67 Dateien/987 gruen (1 skip), tsc + build gruen. Offen: npm run smoke + npm run bench vor/nach (Schalter einzeln) am PC.

## Erkennung + Windows-Wissen unter Linux (fertig)
- Harness-Hinweise im Chat unsichtbar (harness-display.ts, Desktop+App), Modell bekommt sie weiter; Chips standardmaessig aus.
- Erkennung als Regeltabelle RULES (directive-patterns.ts): viele Absichten DE/EN, Smalltalk/Wissensfrage sperren Tools, Verneinung beachtet; eigene Stichwoerter in Einstellungen (agent.keywordRules) mit Testfeld.
- Linux findet Windows-Forge-Daten (udisksctl, lsblk), Dialog 'gemeinsam nutzen', Merge mit Sicherung, Nur-Lesen-Erkennung, fstab-Helfer.
- Tool keyword_rules: Modell kann eigene Stichwoerter listen/testen/anlegen/aendern/loeschen (Freigabe in manual/accept_edits, Plan nur lesen), Einstellungen aktualisieren live (SETTINGS_CHANGED). test/keyword-tool.test.ts; vitest 66/954 gruen.
- Tests: vitest 65 Dateien/935 gruen (1 skip), mobile 38 gruen, E2E gruen. Ungetestet: echte NTFS-Partition, smoke.

## Linux-Port + Dual-Boot-Daten (fertig)
- Linux: AppImage/deb/tar.gz (npm run dist:linux), bash in run_command (Prozessgruppe), /proc-Prozesserkennung, llama-swap/SearXNG-Pfade je System, Systemprompt plattformgerecht; LINUX.md, START.txt.
- Gemeinsamer Datenordner (datadir.json-Zeiger, Kopieren ohne Loeschen, forge.lock) + Pfad-Zuordnung Windows<->Linux (src/core/paths/map.ts).
- GitHub Action linux.yml baut das AppImage und veroeffentlicht es als Release 'forge-linux' (Electron-Binaerdatei vorab geladen, --publish never).
- scripts/setup-linux-llm.sh: richtet llama.cpp (Vulkan, Grafikkarte automatisch gewaehlt) + llama-swap + config.yaml mit einem Befehl ein (ungetestet auf echter Hardware).
- Linux-Server-Fix: 'Server stoppen' beendet unter Linux auch von aussen gestartete llama-swap/llama-server (SIGTERM->SIGKILL, ServerStatus.canStop); Zombies zaehlen nicht; Standard-Config ~/llama-swap/llama-swap.yaml wenn config.yaml fehlt. Echttest test/server-linux-real.test.ts (echte Prozesse, /proc).
- Tests: vitest 57 Dateien/536 gruen, E2E gegen AppImage gruen. Ungetestet: echte ROCm-Hardware, smoke, Windows-dist.

## Fernzugriff (in Arbeit)
- Server-Seite fertig: src/main/remote.ts (WebSocket, Token, nur Heimnetz/VPN, Sperre nach 5 Fehlversuchen), bus.ts, remote-wire.ts, IPC REMOTE_*, PERMISSION_RESOLVED, SESSIONS_CHANGED.
- CLAUDE.md: feste Regel 5a (niemals Chats/Wissensstand lesen ohne ausdrueckliche Erlaubnis).
- Galaxie-Kamera passt sich an die Punktmenge an (Bounding-Sphere, far/near, Zoom-Grenzen); test/galaxy-camera.test.ts (2500 Punkte).
- Einstellungen -> Fernzugriff: Schalter, QR-Kopplung, Geraeteliste, Token neu, FRITZ!Box-WireGuard-Anleitung (auch START.txt); test/remote-server.test.ts 7 gruen; xvfb vitest 48 Dateien/406 gruen.
- Android-App mobile/ (Capacitor 7, React, GSAP, Three.js): Koppeln (QR), Sitzungen, Chat live, Freigaben, Galaxie, Status, Benachrichtigungen; mobile npm test 17 gruen.
- APK baut .github/workflows/android.yml und veroeffentlicht sie als Release 'forge-remote'; versionCode = Laufnummer; Signierung aus Secrets FORGE_KEYSTORE_B64/FORGE_KEYSTORE_PASSWORD (Anleitung mobile/README.md).
- Action-Fix: setup-android@v3 entfernt (vorinstalliertes SDK), Actions auf v5. Secrets angelegt (Benutzer).
- Fix: QR-Code fehlte (CSP blockierte data:-Bilder) -> img-src 'self' data:.
- Desktop: GSAP-Animationen + Glut-Willkommensbildschirm aus der App (lib/gsapfx.ts, lib/ember.ts, Welcome.tsx); aus bei ui.animations=false/prefers-reduced-motion.
- Sidebar ohne 'Verlauf'-Kopf, Navigationszeilen wie Claude Desktop; Nutzungskarte (UsageCard.tsx) auf dem Willkommensbildschirm.
- Fix: Sitzungs-Menue (⋯) wurde von Nachbarzeilen ueberdeckt (hover-transform) -> offenes Element z-index 60, Menue mit Einblendung.
- Mobile: Clipping behoben (Koppelbildschirm, Querformat, grosse Schrift, Tastatur, Android-15-Edge-to-Edge), npm run clip-check (10 Viewports, 0 Funde), mobile npm test 17 gruen.
- Desktop: mehr GSAP (lib/motionfx.ts: Menues, Dialoge, Nachrichten, Freigabe-Puls, Aufklapp-Hoehen, Zaehler/Heatmap Nutzungskarte, Knopf-Druck/Funke, gleitender Einstellungs-Tab-Indikator); vitest 50 Dateien/424 gruen.
- Desktop-Wissensgraph neu (GalaxyView + components/graph/**, lib/graph.ts): 3D-Force-Layout, Kanten (Tags/Projekt/Titel), Communities mit Legende, Zeitachse mit Play, Supernova bei neuen Punkten, Markierung neuester Knoten; Universum/Nebel/weisse Bloom-Punkte/Kern bleiben. Tests test/graph-*.test.ts; vitest 51 Dateien/439 gruen.
- Neu-Chat wie Claude Desktop: 'Neu' = Entwurf ohne Sitzung (Standard 'Kein Ordner' -> <Forge>/workspace/<Datum>), Sitzung erst beim ersten Senden; Chip-Leiste Lokal/Ordner/Ordner hinzufuegen (FolderChips.tsx); Sidebar: Projektkoepfe mit +, Drag&Drop-Reihenfolge (ui.projectOrder), Abschnitt 'Chats'. test/new-chat-draft.test.tsx (15).
- Fix: 'Projekt löschen' entfernte nichts (Gruppen kommen aus den Sitzungen) -> loescht nach Rueckfrage alle Unterhaltungen des Projekts und nimmt es aus der Liste; Ordner bleibt.
- Mobile: Modus-Umschalter repariert (Sheet per Portal, Liste mit Beschreibung); Wissensgraph wie Desktop (Kanten, Communities-Sheet, Zeitachse, Supernova, neuester Knoten, Touch, max. 1500 Punkte). mobile npm test 36 gruen, clip-check 0 Funde.
- Agent: Smalltalk-Erkennung (isSmallTalk: 'hallo', 'test', 'danke' ...) -> kein Gedaechtnis/Wissen einspeisen, Hinweis 'normal antworten, keine Tools'; Systemprompt-Regel 0 (nicht jede Nachricht ist ein Auftrag). test/smalltalk.test.ts. Nicht mit echtem Modell getestet (npm run smoke am PC).
- Offen: Echttest Handy.

## Fertig und geprueft
- Phase 1: Agent-Kern (Streaming, Tool-Calling + Text-Fallback), Tools read/list/grep/write/edit (Zeilen-Pruefsumme)/run/verify,
  Fix-Loop-Zwang (kein "fertig" ohne gruenes verify, Ansatzwechsel nach 3 gleichen Fehlern), Kontextverwaltung + Kompression,
  Modi Auto/Manuell/Bearbeitungen automatisch/Plan, Sitzungen/Einstellungen unter %APPDATA%\Forge.
- Welle 2: rahmenloses Fenster mit eigener Titelleiste, Panels mit Animationen (framer-motion), Hilfetexte in den Einstellungen,
  Modell-Liste live von llama-swap (/v1/models + Namen aus llama-swap.yaml), llama-swap-Autostart mit Fremdserver-Schutz,
  "Computer wach halten", Nutzungsuebersicht, web_search (SearXNG 127.0.0.1:8888) + web_fetch, Kontext-Ring.
- Phase 3: Memory-Galaxie (Wissenspunkte als Markdown + 3D-Ansicht Three.js, Tool `remember`).
- Paketierung: `npm run dist` -> `dist\win-unpacked\Forge.exe`, Desktop-Verknuepfung `Forge.lnk`.
- Tests: typecheck gruen, vitest 75/75 (inkl. Electron-E2E gegen Mock), `npm run smoke` mit echtem Modell BESTANDEN
  (2026-10-03: 17,9 s, Schritte read/list/read/read/edit/verify gruen, Kontext 98,3k erkannt).
- Fix 2026-10-03: Kontextfenster wird nach der ersten Antwort nachgelesen (llama-swap laedt beim ersten Probe noch); Galaxie-Leerhinweis.
- Messtor 2026-10-03 (echtes Modell Qwen3.8-27B-lokal, ueber `npm run bench`): task6 24/24 (16 Schritte, 1 verify-Runde,
  702 s), task7_kernel 24/24 (18 Schritte, 2 verify-Runden, 544 s) => 48/48, Ziel >= 44/48 erreicht. One-Shot-Referenz war 1/24 + 24/24.
  Ergebniszeilen: `bench-out\results.jsonl`. Harness `scripts/bench-forge.mjs` (verify = nur Include-Syntaxtest, versteckte Tests danach).
- Fix aus der Messung: Antwort am Token-Limit (`finish_reason=length`) ist kein Abschluss mehr (Hinweis + neue Runde, nach 3x incomplete);
  Standard "Max. Tokens" 4096 -> 16384 (Denkmodell verbrauchte 4096 komplett in <think>, Lauf endete mit 0 Schritten als "success").
- Lernspeicher (rot -> Fix -> gruen => Regel als Wissenspunkt, Tags Sprache/Projekttyp/fehler:<key>, Dedup): Regel-Aufruf ohne
  Denkphase (`chat_template_kwargs.enable_thinking=false`, 400 Token). Mit 150 Token + Denken kam nie eine Regel (echt gemessen).
  Echter Einzelaufruf liefert jetzt eine Regel; ein kompletter Lauf mit gespeicherter Regel ist noch NICHT real beobachtet
  (task7 lief vor dem Fix, task6 war beim ersten verify gruen).
- Kontext-Ring: nur Ring, Hover-Panel mit Live-Tempo, Markierung bei entfernten Tool-Ausgaben.
- Tests 2026-10-03: typecheck gruen, vitest 84/84, build gruen, `npm run smoke` BESTANDEN (27,1 s, 7 Schritte).
- Linse Fix-Loop+Modi (2026-10-03): per vitest belegt (a) Abschluss ohne gruenes verify wird abgelehnt, auch
  nach rot + abgelehnter Reparatur (3 Ablehnungen -> incomplete, nie success); (b) Plan: write/edit/run/verify werden verweigert,
  Dateisystem unveraendert, verify-Marker nie geschrieben, keine Rueckfrage; (c) Manuell: abgelehntes run_command/edit_file laeuft
  nicht (auch ohne askPermission-Callback), verify fragt nie; (d) Lernspeicher lernt nur nach rot->gruen und die Regel aus Lauf 1
  steht in Lauf 2 im Systemprompt; (e) Kontext-Ring rendert ohne sichtbaren Text (react-dom/server + Inline-Snapshot, kein jsdom;
  Zahlen nur im aria-label). Neu: test/modi.test.ts, test/context-ring.test.tsx, Store-Export setStateForTests, vitest nimmt .test.tsx.
  Tests: typecheck gruen, vitest 96/96, build gruen.
- Linse Regeln+Privatsphaere (2026-10-03): remember-Tool lehnt Dateiinhalte/Code-Dumps ab (Code-Zaun, >6 Zeilen,
  >600 Zeichen); automatisch gelernte Regeln ohne Projektpfade (cleanRule). Positivbefund per grep ueber src/: kein Listener
  ausser 127.0.0.1, kein Fetch ausserhalb lokal ausser web_fetch/web_search (SearXNG), kein fremder Serverstart, keine Telemetrie,
  alle Datei-Tools ueber resolveInCwd. Nicht geaendert (Produktentscheidung offen): nicht-lokale Basis-URL wird nur gewarnt, nicht gesperrt.
- Welle 4 (2026-10-03): Benchmark-Ergebnis Forge mit echtem Modell = 48/48 (task6 24/24, 16 Schritte, 702 s, 12.241 Tokens;
  task7_kernel 24/24, 18 Schritte, 544 s, 10.456 Tokens; Seed 1). Regel 1 technisch erzwungen: `.githooks/pre-push` lehnt Pushes ab,
  deren Commits STAND.md nicht aendern (`npm run hooks` = `git config core.hooksPath .githooks`). START.txt: Bench-Abschnitt repariert
  (literales CR in `bench-out\results.jsonl`) + Stand-Regel. Abschlusstests: typecheck gruen, vitest 96/96, build gruen, `npm run dist` neu
  (Forge.exe 2026-10-03).
- Welle 5 (2026-10-03): Linse Fix-Loop+Sicherheit in "Fertig" uebernommen: edit_file ohne Hash schreibt nur bei
  unveraenderter, zuvor gelesener Datei (tools.test Fall 1-4); write_file setzt jetzt den Lesespeicher (Fall 5, vorher 1 Runde verschenkt);
  Modus plan fuehrt nichts Schreibendes aus (modi.test); Denk-Budget 8192 / Denk-Aufwand medium kommen als reasoning_budget,
  reasoning_budget_message, reasoning_effort, chat_template_kwargs im Request an (llm.test gegen Mock). Grep src/: kein Listener in Forge,
  alle fetch-Ziele Einstellungs-URLs (Standard 127.0.0.1) oder web_fetch per Tool, Datei-Tools nur innerhalb cwd (resolveInCwd).
  Messzahlen (bench-out
esults.jsonl, echtes Modell Qwen3.8-27B-lokal, alle Seed 1): task6 24/24 (16 Schritte, 1 verify-Runde,
  702,09 s, 12.241 Tokens); task7_kernel 24/24 (18 Schritte, 2 verify-Runden, 544,26 s, 10.456 Tokens); Vorlauf task6 vor dem
  Max-Tokens-Fix 0/24 (0 Schritte, 121,8 s). Mock-Laeufe (Seed 1) 1/24 wie erwartet (Mock schreibt keinen echten Code).
  Lernspeicher-Beweis: per vitest belegt (rot->Fix->gruen erzeugt Regel, Regel aus Lauf 1 steht in Lauf 2 im Systemprompt); ein ECHTER
  Lauf mit gespeicherter Regel ist weiterhin nicht beobachtet (ein zweiter Lauf endete ohne Ergebniszeile). Welle-5-Tests: typecheck gruen,
  vitest 111/111 (16 Dateien), build gruen, `npm run dist` neu (Forge.exe 2026-10-03).

- Cloud-Pruefung 2026-10-03 (Linux-Container, kein Modell): master -> typecheck gruen, build gruen, vitest 111/111 nach
  Fixes in scripts/bench-forge.mjs: --no-sandbox nur als root unter Linux (wie smoke.mjs/E2E) und g++-Standard plattformabhaengig
  (Windows weiterhin C:\mingw64\bin\g++.exe, sonst `g++`; BENCH_GXX ueberschreibt). Der Container brauchte zusaetzlich pytest (pip).

- Welle 6 (2026-10-03, PLAN-W6.md, Cloud-Container ohne Modell): Wissensstuetzen fuer das Modell.
  * Wissensquellen (RAG, lokal, steckbar): `src/core/knowledge/` – chunk.ts (Dateien sammeln: Endungen, maxFileKb, Ignore
    node_modules/.git/out/dist/build/target/__pycache__/.venv, keine Symlinks, Binaer-NUL-Pruefung, max 20.000 Dateien und
    100 MB Text je Quelle -> sonst "Quelle zu gross – Ordner eingrenzen oder Endungen beschraenken"; Abschnitte an Zeilengrenzen
    mit startLine/endLine; Tokenizer mit camelCase/snake_case-Teilen), local.ts (BM25-Index je Quelle als JSON unter
    %APPDATA%\Forge\knowledge\<id>.json, atomar, Cache nach mtime, Score 0..1), provider.ts (Registry, 'local' vorregistriert).
    Tool `search_docs` (Ausgabe `1. Quelle/datei:a-b (Score 0,83)` + Abschnitt, deutsche Fehlertexte), Auto-Suche vor dem ersten
    Request (knowledgePromptBlock: max 3 Treffer, < 1,5k Token, Pflichtsatz "nutze search_docs, bevor du eine unbekannte API raetst",
    abschaltbar ueber Einstellung autoSearch). Main: KnowledgeManager (Quellen in settings.knowledge.sources, sequenzielle
    Index-Warteschlange, Status indexing/error per KNOWLEDGE_CHANGED, Start-Indizierung fuer Quellen ohne Index nicht blockierend).
  * Skills-Ordner: `src/core/skills/store.ts` – SKILL.md mit Kopf (`name:`/`description:` oder YAML-Front-Matter), global
    %APPDATA%\Forge\skills\<name>\SKILL.md und je Projekt <cwd>\.forge\skills\<name>\SKILL.md (Projekt gewinnt), Namen nur
    [a-z0-9_-] (ungueltige Ordner werden weder gelistet noch geladen), Anleitung auf 12.000 Zeichen gekuerzt, Skill-Liste im
    Systemprompt (max 40), deutsches Beispiel `beispiel/SKILL.md` beim ersten Oeffnen des globalen Ordners. Tool `use_skill`.
    IPC SKILLS_OPEN_FOLDER (project) oeffnet nur Ordner in bekannten Projekten.
  * Referenzdateien anhaengen: `src/main/attachments.ts` (max 8 Dateien, UTF-8, Binaer nach Endung/NUL -> "Binaerdatei – nicht
    angehaengt", Kuerzung auf 60.000 Zeichen mit Hinweis, FILES_PICK-Dialog). agent.ts: Nutzer-Nachricht = Eingabe +
    `[Anhang: name]` + Code-Block (Zaun wird laenger als jede Backtick-Folge im Inhalt, damit Markdown-Doku den Block nicht
    vorzeitig schliesst); `message.attachments` traegt die Namen, der Verlauf speichert den vollen Text.
  * UI: Einstellungen-Tabs "Wissen" (Quellenliste an/aus, Dateien/Abschnitte/zuletzt indiziert, Fehler rot, Spinner beim Indizieren,
    Ordner hinzufuegen/Neu indizieren/Entfernen, Felder maxResults/chunkChars/maxFileKb/autoSearch mit Hilfetext, "Suche testen")
    und "Skills" (Liste global/Projekt, Ordner oeffnen, Formathilfe); Composer-Bueroklammer mit Chips (max 8); Nutzer-Bubble zeigt
    Chips und klappt den Anhang-Block ein; Tool-Karten fuer search_docs (Trefferliste, Klick -> Vorschau nur wenn die Quelle wirklich
    im Projektordner liegt, sonst Text) und use_skill (Markdown); Drei-Punkte-Menue "Wissen & Skills". Mock-API spielt alles nach.
  * Vertrag: `KnowledgeApi.autoSearch?: boolean` additiv aufgenommen (types.ts, PLAN-W6 Abschnitt 1). package.json/Preload unveraendert.
  * Wie getestet: typecheck gruen, `xvfb-run -a npx vitest run` 165/165 (20 Dateien; neu test/knowledge.test.ts 23, test/skills.test.ts 12,
    test/attachments.test.ts 11, src/renderer/src/w6-ui.test.ts 8; Electron-E2E und Mock-E2E weiter gruen), build gruen.
    Prueffunde der Integration behoben und je mit Test belegt: Skill-Liste = Lookup-Namensmenge; dynamischer Anhang-Zaun;
    Treffer-Vorschau nur bei Pfad-Trennzeichen (C:\proj2 liegt nicht in C:\proj); Projekt-Skills-Ordner nur in bekannten Projekten;
    Gesamtgrenze je Wissensquelle. Grep-Positivbefund: kein Electron-Import unter src/core, keine Netzzugriffe in den neuen Dateien,
    search_docs liest nur aus dem Index-JSON. UI-Screenshots (Mock, 1280x820) wurden vom UI-Agenten angesehen (Layoutfehler behoben).
- Nachbesserung 2026-10-03 (nach Welle 6): Live-Tempo wieder LINKS NEBEN dem Kontext-Ring (nicht nur im Hover-Panel);
  Klick auf ein Projekt oeffnet die letzte Sitzung dieses Ordners (vorher immer neue Sitzung), "+" am Projekt = neue Sitzung dort,
  "x" entfernt das Projekt aus der Liste (IPC project:remove, loescht nichts); Versionszeile im Drei-Punkte-Menue
  "Forge <version> · <git-commit> · <build-zeit>" (IPC app:info, Konstanten aus electron.vite.config.ts) - damit sieht man sofort,
  ob die laufende Exe den aktuellen Stand hat. Tests: typecheck gruen, vitest 165/165, build gruen.
- Bedienung wie Claude Code (2026-10-03): (1) Warteschlange - waehrend ein Lauf aktiv ist, stellt Enter die Nachricht
  in eine Liste ueber dem Eingabefeld (bearbeiten, entfernen), sie wird nach dem Lauf automatisch gesendet; "Jetzt senden" bricht den
  Lauf ab und schickt sie sofort (nur Renderer, store.queued). (2) Auswahl-Leiste - Text in einer Antwort markieren -> "Antworten"/"Zitieren";
  Antwortfeld: Strg+Enter = Zitat + Antwort ins Eingabefeld (Kontext), Enter = sofort senden (Korrektur nach Rueckmeldung). Beides im Mock mit Playwright geprueft
  (Reihenfolge 1->2->3, Jetzt-senden, Zitat im Eingabefeld). Tests: typecheck gruen, vitest 165/165, build gruen.

- Welle 7 (2026-10-03, Bedienung wie Claude Code/Desktop, PLAN-W7.md; Cloud-Container, integriert von Fable):
  (a) Eingabe: "/"-Menue ueber dem Feld (Pfeile/Enter/Tab/Esc, Filter) mit /neu /plan /verify /komprimieren /modell /skill /export,
  "@datei" mit Vorschlagsliste (files:suggest, 150 ms entprellt; Auswahl haengt die Datei als Anhang an, Ordner -> @ordner/), Entwurf je Chat,
  Pfeil hoch im leeren Feld = letzte eigene Nachricht (src/renderer/src/lib/commands.ts, SlashMenu.tsx, FileMention.tsx, Composer.tsx).
  (b) Kern: Diff-Vorschau (src/core/tools/preview.ts, max. 4000 Zeichen) im permission_request; Sicherung vor der ersten Aenderung je
  Datei (backup.before) + Event file_changed; Auto-Verify: sagt das Modell "Fertig" nach Aenderungen ohne gruenes verify, fuehrt der
  Harness verify selbst aus (Tool-Aufruf harness_verify_N an der Abschluss-Antwort) - gruen = done success/verifyGreen, rot =
  Zurueckweisung + Fix-Loop weiter (3-Ablehnungen-Grenze bleibt; kein Auto-Verify im Plan-Modus, bei finish_reason=length, ohne
  Pruefbefehl, bei autoVerify=false). verify laeuft am Ende automatisch (Einstellungen -> Agent ->
  "Auto-Verify", Standard an); von Hand per /verify oder Menue ... -> "Pruefbefehl jetzt ausfuehren".
  (c) Main: Sicherungen unter <dataDir>/backups/<runId>/ (index.json + n.bak, letzte 20 Laeufe, nur Pfade in cwd), RUN_CHANGES/RUN_UNDO;
  Fork (session:fork, Abzweig vor einer Nachricht), Export als Markdown (ohne Tool-Rohausgaben/Denktext/Anhanginhalte), files:suggest,
  verify:now; Benachrichtigung + Taskleisten-Blinken nur bei ui.notifications und unfokussiertem Fenster, Fensterposition in window.json.
  (d) UI: Nachrichten-Aktionen Bearbeiten (Abzweig + senden), Kopieren, Neu generieren; Diff in der Erlaubnis-Karte; Panel "Aenderungen"
  mit Laufauswahl, Vorschau, "Rueckgaengig" mit Bestaetigung; Einstellungen Auto-Verify/Sicherungen/Benachrichtigungen/Fensterposition;
  Menue ... mit "Aenderungen des letzten Laufs", "Unterhaltung exportieren", "Pruefbefehl jetzt ausfuehren"; START.txt Abschnitt BEDIENUNG.
  Integration - behobene Pruefbefunde: (1) Datenverlust-Risiko bei Rueckgaengig: runs.ts ruft beim Laufende finishRunBackup -> der
  Store merkt sich je Datei den Nachher-Stand (SHA-1); weicht eine Datei spaeter ab (naechster Lauf/Handarbeit), gilt sie als Konflikt
  (RunChange.conflict), wird gelistet und von Rueckgaengig NICHT ueberschrieben (alles im Konflikt -> undo wirft, canUndo=false).
  (2) /plan setzte den Sitzungsmodus dauerhaft: RUN_START hat jetzt keepSessionMode, runs.ts laesst session.mode dann unveraendert;
  sendOnce schaltet den UI-Modus nicht mehr um. (3) Fertig-Karte trotz rotem Auto-Verify: ChatView zeigt kein "Fertig", wenn an der
  Nachricht ein harness_verify-Aufruf ohne ok haengt oder der Lauf an dieser Stelle nicht mit success endete (HARNESS_VERIFY_ID jetzt in
  core/types.ts, HARNESS_AUTO_VERIFY_RED aus core/index exportiert). (4) Race im Aenderungen-Panel: fetchChanges laedt nach einem
  waehrend des Abrufs eingetroffenen 'done' noch einmal nach; RunChanges.undone kommt ausdruecklich vom Main (isUndone-Heuristik weg).
  (5) Menue "Aenderungen des letzten Laufs" ruft openChanges() (oeffnet, waehlt letzten Lauf) statt togglePanel. (6) backupApi.before
  wirft vor Bereitschaft des Stores eine deutsche Meldung -> Agent zeigt nicht-fatalen Hinweis statt still ohne Sicherung zu schreiben.
  (7) Rueckgaengig prueft vor dem Schreiben/Loeschen realpath des Zielordners gegen realpath(cwd) (Symlink/Junction nach aussen).
  (8) Hilfetexte an "Ja, zuruecksetzen"/"Abbrechen", Kommentar file_changed (nur write_file/edit_file). Aufgeraeumt: vite.renderer.tmp.mjs
  (temporaere Vite-Config) aus dem Repo entfernt.
  Tests: typecheck 0 Fehler, `xvfb-run -a npx vitest run` 26 Dateien / 232 Tests gruen (neu: preview 7, backups 13 inkl. Konflikt/
  Symlink, autoverify 7, fork 17, notify 7, w7-ui 17), `npm run build` gruen. Browser-Pruefung der UI-Teile mit Mock-API + Playwright
  durch die Agenten (Screenshots im Scratchpad, nicht im Repo). Electron-E2E gegen Mock gruen. NICHT gelaufen (kein Modell/Windows im
  Container): `npm run smoke`, `npm run dist`.

- Welle 8 "Fokus-Modus" (2026-10-03, Workflow: CORE-A Fable / CORE-B Opus / UI-C Opus / SYS-D Sonnet, Pruefer, Integration Fable).
  Anlass: Qwen3.8-27B bei einem grossen C++-Projekt - liest/denkt/liest, nach Kompression dieselben Dateien erneut,
  15,7k Denk-Tokens bis zum Token-Limit, "Schreibt main.cpp" erst sichtbar, wenn der ganze Tool-Call da ist.
  (1) Live-Schritt: `tool_pending`-Event schon waehrend der Tool-Call gestreamt wird (Name sofort, Pfad aus dem Teil-JSON,
  150-ms-Drossel in openai-client) -> Shimmer-Zeile "Schreibt main.cpp ..." statt "Arbeitet ...". (2) Schleifen-Waechter: identisches
  Lesen (gleiches Tool + Argumente; read_file zusaetzlich Datei-Hash, grep/list/outline nach jeder Aenderung wieder frei) wird nicht
  ausgefuehrt, Kurzantwort `HARNESS_REREAD_NOTE`; Lese-Budget (Standard 8, 0 = aus): N Lesevorgaenge ohne Aenderung -> Harness-Hinweis
  "jetzt schreiben". Nach Kompression ist erneutes Lesen erlaubt (Praefix `[Ausgabe entfernt`/`[Ausgabe gekürzt`). (3) Kompression
  behaelt von read_file-Ausgaben einen Umriss (Pfad, Zeilenbereich, Signaturen) statt alles zu loeschen. (4) Tool `outline`
  (Signaturen mit Zeilennummern fuer TS/JS/Py/C/C++/C#/Java/Rust/Go) + Systemprompt "erst outline/grep, dann read_file-Bereich".
  (5) Etappen: Tool `set_tasks` (nur grosse Aufgaben, einmal am Anfang) -> jede Etappe laeuft mit FRISCHEM Verlauf
  [system, Aufgabe, Etappen-Hinweis mit Dateien + Kurzfassung der erledigten Etappen]; maxToolRounds je Etappe; `tasks`-Events,
  Etappen-Karte im Chat; Abschluss "## Fertig - N Etappen" als Nachricht. (6) Nachdenken: Einstellung `model.thinking`
  adaptiv (Standard) / auto / aus und `/denken`. Adaptiv = Denken nur in der ersten Runde einer Aufgabe/Etappe und nach dem Hinweis
  "Ansatz wechseln"; nach Tool-Ergebnissen/verify rot ohne Denken (enable_thinking=false); nach Abschnitt am Token-Limit laeuft die
  naechste Runde ohne Nachdenken. Einstellungen Agent-Tab: Schleifen-Waechter, Lese-Budget, Etappen (mit Hilfetexten); START.txt
  Abschnitt "Grosse Projekte". Vertrag: src/core/types.ts Abschnitt Welle 8, PLAN-W8.md.
  Pruefbefunde eingearbeitet: grep/list/outline nach Aenderung wieder lesbar, runs.ts reicht loopGuard/readBudget/stages durch,
  Etappen-Zusammenfassung als Assistant-Nachricht, tool_pending in agent.ts eingehaengt, Plan-Modus-Variante der Reread-Note,
  OUTLINE_PREFIX importiert, tool_pending nur fuer aktiven Lauf, Etappen bei Abbruch nicht ewig "laufend", stepLabel fuer outline/set_tasks.
  Tests: typecheck 0 Fehler, vitest 28 Dateien / 271 Tests gruen (neu: loopguard 12, stages 9, outline, thinking 3, w8-ui; llm +4),
  Electron-E2E unter xvfb gruen, `npm run build` gruen. Echte App gegen Mock (Scratchpad w8-test.mjs): outline -> read -> identisches
  read abgefangen -> set_tasks (2 Etappen) -> Etappe 1 mit 3 Nachrichten Verlauf, Live-Schritt "Schreibt main.cpp ..." im Screenshot,
  Denken nur in Runde 1 je Etappe (Request-Bodies geprueft), Etappe 2, done success. NICHT gelaufen (kein Modell/Windows):
  `npm run smoke`, `npm run dist`.
- Nachtrag Welle 8: Wartezeile zeigt jetzt "Modell verarbeitet den Kontext (50,3k
  Tokens) · 1:45" mit laufender Zeit (store.waitSince: ab Nutzer-Nachricht/Tool-Ergebnis bis zum ersten Token), ab 90 s Hinweis
  (Modell laedt oder Kontext wird komplett neu gerechnet - z. B. nach geaendertem Systemprompt durch ein Update). typecheck/build/E2E gruen.
- Nachtrag Welle 8: Schrittgruppe laufend KOMPAKT (eine Zeile je Schritt, aktueller Schritt schimmert, Kopf
  "<Schritt> · N Schritte · läuft"), Klick = breit mit Tool-Karten. Zwischenschritte: Nachdenken/Kurztext zwischen Tool-Zuegen bleiben
  in der Gruppe sichtbar (kompakt als kursive Zeile "Überlegt (~N Denk-Tokens) · Text", breit als aufklappbares "Überlegt" + Text).
  Aufeinanderfolgende Tool-Zuege werden jetzt auch mit Text zusammengefasst (ausser "## Fertig"). Echte App gegen Mock + E2E gruen.
- Nachtrag Welle 8: summarize()
  entfernt zuerst alte Tool-Ausgaben und fasst den Verlauf STUECKWEISE zusammen (Stueck ~60 % des Kontextfensters, dann
  Gesamtzusammenfassung; ohne Nachdenken). Test in core.test.ts (4 Aufrufe bei 4k-Fenster, jeder passt).
- Bench-Aufgabe `bench-tasks/kernel_multi`: 6 vorhandene,
  voneinander abhaengige Header (kernel/types, hal, mm, sched, ipc, drivers; seed/), Agent schreibt nur main.cpp (Boot-Reihenfolge,
  3 Tasks producer/consumer/watchdog ueber IPC-Kanal, Konsolen-Log, Exit-Codes); verify.mjs = g++ bauen + ausfuehren; 13 versteckte
  pytest-Pruefungen (Ausgabezeilen, Reihenfolge, 5 Nachrichten, Seitenrechnung, Header unveraendert). Harness scripts/bench-forge.mjs
  kann jetzt seed/ (ins Projekt kopieren), verify.mjs (eigener Pruefbefehl, BENCH_PROJ) und solution/ (Mock-Loesung). Mock-Lauf durch
  die echte App: success, 13/13, 5 Schritte. Aufruf mit Modell: `npm run bench -- --task bench-tasks/kernel_multi` (braucht g++ unter
  C:\mingw64\bin oder BENCH_GXX, python mit pytest). Vergleich Denken: einmal mit `/denken adaptiv`, einmal `/denken auto`
  (Einstellung wirkt auch im Bench, eigener Datenordner nimmt die Standard-Einstellung adaptiv -> fuer auto vorher in
  bench-out/<task>/data/Forge/settings.json setzen oder Einstellungen-Tab vor dem Lauf).
- Nachtrag Welle 8 (2026-10-04): (1) Memory-Galaxie als 3D-Sonnensystem (Opus-Agent): weicher Kern mit Fresnel-
  Glühen statt grellem Bloom, Wissenspunkte als beleuchtete Kugeln auf geneigten Umlaufbahnen (gleiche Tags = gleiche Bahnebene,
  Radius nach Alter/uses), feine Bahnringe, Orbit-Kamera mit Traegheit (Ziehen kreist um den Kern, Scrollen zoomt), Sternfeld +
  3 Nebelwolken mit Parallaxe; Hover/Klick/Fokus/Filter wie bisher; Mock hat jetzt 17 Beispielpunkte. Screenshots im Scratchpad.
  (2) "Neu gemerkt"-Karten anderer Chats erschienen in jedem neuen Chat -> nur Laeufe der aktuellen Unterhaltung (oder unbekannte).
  (3) outline zaehlt nicht mehr ins Lese-Budget; Hilfetext sagt, dass der Hinweis keine Sperre ist.
  (4) Stichwoerter (src/core/prompts/directives.ts, Einstellung agent.directives, Chips unter der Nutzer-Nachricht): Dateinamen im
  Text werden gefunden und als Anhang mitgegeben (<=150 Zeilen ganz, sonst Umriss; max 12 Dateien/40k Zeichen; fehlende gemeldet),
  "nur lesen" -> Plan-Modus, "ohne verify" -> kein Pruefzwang, "Pruefbefehl: x", "ohne Nachdenken"/"gruendlich nachdenken",
  "alles lesen" -> kein Lese-Budget, "nur <datei>" -> Schreiben nur in die genannten Dateien (HARNESS_FOCUS_PREFIX), "in Etappen"/
  "ohne Etappen", "merke dir", "recherchiere" -> Hinweise ans Modell. START.txt Abschnitt "Stichwoerter". Tests: directives.test.ts (6).
  Gesamt: typecheck gruen, vitest 31 Dateien / 280 Tests gruen (inkl. Electron-E2E unter xvfb), build gruen. smoke/dist auf Windows offen.
- Nachtrag Galaxie: Wissensknoten sind jetzt weisse, pulsierende Sterne (kleiner weisser Kern mit Tiefentest +
  Point-Sprite mit Halo, vier feinen Strahlen und Phase je Stern aus der ID) statt matter Planeten. Screenshot galaxy3.png im Scratchpad.
- Seiten-Reader (2026-10-04): web_fetch kann Seiten ueber einen Reader-Dienst laden (Standard
  https://r.jina.ai/, Einstellung web.reader = lokal | auto | reader, web.readerUrl). lokal (Standard) = nichts verlaesst den Rechner,
  Modell-Anfrage reader="reader" wird dann abgelehnt; auto = erst lokal, bei leerer JS-Huelle (<500 Zeichen oder "enable JavaScript")
  ueber den Reader; reader = immer. Kopfzeile "Geladen über: Seiten-Reader ...". Hilfetext warnt, dass die URL an die Cloud geht
  (Regel 5 in CLAUDE.md bleibt als Standard gewahrt, Abweichung nur per Benutzer-Einstellung). Tests web.test.ts +3.
  An SearXNG/web_search wurde NICHTS geaendert (Dateien seit Welle 2 unveraendert) - wenn die Suche bei dir nicht mehr geht, laeuft
  SearXNG (Python-Prozess auf 127.0.0.1:8888) nicht.
- Wissensquelle ansprechen: Stichwort "#Name" / "Wissen: Name" /
  "aus der Quelle Name" -> Harness sucht in genau dieser Quelle (6 Treffer zur Nachricht) und haengt sie als "Wissen: Name" an;
  unbekannte Namen als Chip "Wissensquelle unbekannt". Tests directives.test.ts +2. Gesamt 283 Tests gruen, build gruen.
- 2026-10-04: SearXNG startet mit dem Modell-Server mit (`src/main/searxng.ts`, Hook `afterStart` im ServerManager):
  wenn Forge llama-swap startet und Port 8888 zu ist, wird `<SearXNG-Ordner>\run_searxng.py` per pythonw.exe
  unsichtbar und losgeloest gestartet (Log searxng.log dort). Laeuft es schon oder fehlt der Ordner, passiert nichts, der
  Serverstart bricht nie ab. Tests `test/searxng.test.ts` (4) gruen, typecheck gruen, vitest 293/294 (der eine rote
  `fork.test.ts` Zeitlimit-Test ist ein Altfehler: `exec sleep` ist sh-Syntax und laeuft unter cmd nicht; unabhaengig davon).
- Stichwoerter blau hervorgehoben: gemeinsame Muster in src/core/prompts/directive-patterns.ts (ohne Node-Importe),
  `directiveSpans()` liefert Textbereiche; Eingabefeld hat einen Spiegel-Div hinter dem Textfeld (Schrift transparent, Caret sichtbar,
  Scroll synchron), Nutzer-Bubble rendert dieselben Bereiche. Dateien hellblau, Stichwoerter akzentblau, #Wissen heller. Screenshots
  kw-composer.png/kw-chat.png im Scratchpad; Tests 49 (directives/web/ui) gruen, build gruen.
- Fix SearXNG-Mitstart (2026-10-04): DEFAULT_SEARXNG_DIR stand in einfachen Anfuehrungszeichen mit einfachen Backslashes
  ('D:\Ordner\searxng' ergibt 'D:Ordnersearxng') -> Ordner "nicht gefunden", SearXNG startete nie. Jetzt verdoppelt.
  Zusaetzlich ensureSearxng beim App-Start (index.ts), nicht nur beim eigenen llama-swap-Start - sonst blieb die Suche aus, wenn
  llama-swap schon von aussen lief. Hinweis dist-Fehler EPERM dxil.dll: Forge.exe lief noch -> vorher Stop-Process -Name Forge.
- Fix Eingabefeld (rote Rechtschreib-Welle neben dem Text, Cursor im Wort): Spiegel-Div und Textfeld haben jetzt
  pixelgleiche Schrift/Abstaende/Umbruchregeln, Spiegelbreite = clientWidth des Feldes (ResizeObserver, ohne Scrollbalken), Scroll
  synchron; Rechtschreibpruefung im Feld aus (spellCheck=false - sie malte unter die unsichtbare Schrift). Per Screenshot mit
  rot getoentem Textfeld geprueft: deckungsgleich.
- Welle 9 (2026-10-05, Workflow: CORE-A Fable / CORE-B Opus / UI-C Opus / SYS-D Sonnet, Pruefer, Integration Fable), Anlass:
  Laeufe lasen und dachten sehr lange, statt zu beheben; "Hintergrundaufgaben" im Verlauf half nicht, x sprang in den Chat.
  (1) Fehlerstellen: bei verify rot (Modell oder Auto-Verify) zieht `verify/errorsites.ts` Datei:Zeile aus gcc/clang/MSVC/tsc/
  Python/Rust/Go/Node/pytest-Ausgaben (nur unter cwd, max 4, Traceback = letzte Frames) und haengt +-20 Zeilen (`>NNN|` markiert)
  als Harness-Nachricht an: "Behebe genau diese Stellen; nicht erneut lesen." (2) Syntaxpruefung (`tools/syntax.ts`) sofort nach
  write/edit nur fuer diese Datei: C/C++ g++ -fsyntax-only (Header per Include-Stub, C-Projekte als C11), TS/JS esbuild (nur Dev-
  Version), Python ast.parse (kein __pycache__), JSON (JSONC uebersprungen); fehlende Werkzeuge/externe Includes = uebersprungen,
  nie Falsch-Rot; Ergebnis haengt am Tool-Ergebnis, Event `syntax_check`, rote Zeile im Chat (letzter Stand je Datei).
  (3) Lese-Diaet: read_file > 200 Zeilen ohne Bereich -> Umriss + Hinweis, kein Hash; Schleifen-Waechter erkennt wiederholte
  Umriss-Lesung. (4) Projektgedaechtnis FORGE.md (`memory/project.ts`): in den Systemprompt (6k, zuletzt ersetzt), Abschnitt
  "## Gelernt (Forge)" wird vom Harness gepflegt (Dedup, max 60). (5) Auto-Lernen `learnFromRun` am Laufende (ein Aufruf ohne
  Nachdenken, 0-2 REGEL-Zeilen, Filter >= 6 Woerter, Dedup 0,7, nur wenn Aenderungen + Problem oder >= 2 Dateien ohne eigenes
  remember; kein Doppellernen mit learnFromFix); UI zeigt waehrenddessen "Merkt sich: Erkenntnisse aus diesem Lauf".
  (6) Verlauf wie Claude Desktop (`lib/history.ts`, `SessionItem.tsx`): Suche (Titel/Tags/Projekt), Angeheftet, nach Projekt
  gruppiert (Kopf: + neuer Chat, ... entfernen), Lauf-Status im Eintrag statt "Hintergrundaufgaben", Abzweig-Badge (parentId),
  Hover-Aktionen (... Umbenennen/Anheften/Tags/Export/Loeschen, x = Ja/Nein inline ohne Chat-Wechsel), Klick-Effekt ohne
  Verschieben, Tags als Chips; IPC SESSION_SET_META. (7) Eingabefeld scrollt beim Umbruch mit. (8) Einstellungen Agent-Tab: vier
  Schalter mit Hilfetexten. Pruefbefunde eingearbeitet (Falsch-Rot bei externen Includes/JSX in .js/JSONC/C-Headern/Windows 9009,
  Parser continue statt break, Schwere nur aus Gruppe, runs.ts reicht Optionen durch, Menue-Schliessen capture, Doppel-Commit,
  stale rote Zeile, Platzhalter in FORGE.md). Offen: ...-Menue kann am untersten Eintrag abgeschnitten sein; esbuild im Dist
  nicht enthalten (TS/JS-Pruefung dort uebersprungen, Hilfetext sagt es). Tests: typecheck 0 Fehler, vitest 36 Dateien / 335
  Tests + 1 skip gruen (neu: errorsites, syntax, readdiet, project-memory, autolearn, w9-ui), Electron-E2E + Bench-Mock unter xvfb
  gruen, build gruen. Screenshots w9-*.png im Scratchpad. NICHT gelaufen (kein Modell/Windows): smoke, dist.
- Welle 10 (2026-10-05, drei Agenten parallel: CORE-A Fable / CORE-B Opus / SYS-C Sonnet, Integration Fable): Seiten speichern, GitHub lesen
  (1) `save_page {url, dir?, name?, reader?, register?}`: Seite (lokal oder ueber Seiten-Reader) als Markdown mit Kopf (Titel, Quelle,
  Datum) in Zielordner (Argument > Einstellung web.saveDir > <Projekt>/docs/web; Systemordner verweigert). (2) `crawl_site {url, dir?,
  depth?, max_pages?, same_path_only?, include?, exclude?, register?}`: BFS gleiche Domain, robots.txt, 2 parallel, 150 ms Pause,
  Limits aus Einstellungen (Standard 50 Seiten, Tiefe 2, hart 500), Ablage <dir>/<domain>/<url-pfad>.md + index.md, am Ende als
  Wissensquelle <domain> registriert (KnowledgeApi.addSource, gleicher Pfad = neu indizieren). (3) GitHub (`tools/github.ts`):
  `github_search` (code/repos/issues; Code-Suche braucht bei GitHub einen Token -> ohne Token Ausweichen auf Repo-Suche mit Hinweis),
  `github_read` (README+Baum, Ordner, Datei mit Bereich, >200 Zeilen Umriss), `github_fetch_repo` (git clone --depth 1, sonst Tarball
  + tar; .git entfernt; subdir; overwrite; Wissensquelle owner/repo); Limit-403 -> verstaendliche Meldung; Schalter web.githubEnabled,
  Token web.githubToken (lokal). (4) Stichwort `github:owner/repo` oder GitHub-URL -> README + Dateibaum als Anhang "GitHub: owner/repo",
  Chip, blaue Hervorhebung (kw-github). save/crawl/fetch_repo sind kind 'write' (Plan-Modus gesperrt, manuell fragt). Einstellungen
  Internet-Tab: Speicherordner, Crawl-Limits, GitHub-Schalter, Token (Passwortfeld, Anleitung). START.txt Abschnitt Welle 10.
  Tests: web-save 10, github 11, directives +2 (alle ohne Netz: lokaler http-Server / gestubbtes fetch / file://-Clone); gesamt
  typecheck 0 Fehler, vitest 40 Dateien / 359 Tests + 1 skip gruen inkl. Electron-E2E unter xvfb, build gruen. NICHT gelaufen:
  smoke/dist (Windows), Tarball-Weg ohne git, echter Crawl gegen das Internet.
- Fix Eingabefeld (2026-10-05): Der Spiegel hinter dem
  Textfeld zeigte den Text und das Feld hatte transparente Schrift - jede Rendering-Abweichung (Windows) verschob Cursor/Auswahl
  gegen den sichtbaren Text. Jetzt umgekehrt: das Textfeld zeigt den echten Text mit echtem Cursor/Auswahl, der Spiegel ist
  unsichtbar und liefert nur eine blaue Hinterlegung unter Stichwoertern/Dateien/#Wissen/github:. Versatz damit unmoeglich.
- Stichwort "crawlen" (crawle/scrape/speichere die Seite/Doku/als Wissensquelle speichern + URLs der Nachricht) -> Chip "crawlen"
  bzw. "Seite speichern", Harness-Hinweis mit crawl_site/save_page und den URLs. Stichwort-Uebersicht in der App: `/stichwörter`
  (auch /keywords, /hilfe) und Drei-Punkte-Menue "Stichwörter anzeigen" -> Dialog KeywordHelp.tsx mit allen Stichwoertern.
- http_request: Tool mit Methode/Headern/Body/JSON, Antwort mit Status, Ratelimit-Headern,
  formatiertem JSON, gekuerzt; Binaer nicht angezeigt; GET mit Body abgelehnt. Tests http-request.test.ts (4, lokaler Server).
- Fakten aus Quellen: RunLearnLog sammelt gelesene Quellen (web_fetch/save_page/
  search_docs/github_read/http_request mit Ausschnitt), learnFromRun fragt zusaetzlich bis 3 "FAKT: … (Quelle: …)" ab (ohne
  Quellenangabe verworfen), speichert mit Tags fakt/quelle:<host>/verifiziert|unverifiziert und in FORGE.md; Recherche-Laeufe
  ohne Aenderung lernen jetzt auch. Tests autolearn.test.ts +2.
- KV-Cache-Fix: Adaptives Denken
  schickte in Runde 1 `chat_template_kwargs.reasoning_effort`, danach nur `enable_thinking:false` - das Qwen-Template rendert den
  Aufwand in den Systemprompt, der Prompt-ANFANG aenderte sich, llama.cpp verwarf den Cache und rechnete jede Runde alles neu.
  Jetzt: reasoning_effort immer gleich mitschicken, enable_thinking nur zusaetzlich; `cache_prompt:true` ausdruecklich.
  Erwartung: nach Runde 1 nur noch die neuen Tokens (Tool-Ergebnis) je Runde, Wartezeile unter 1-2 s. Offen: Engine-Flags
  pruefen (--cache-reuse, Slots), Sache des Modell-Servers.
- KV-Cache Teil 2 (ein Slot, Vergleich ab dem Prompt-Anfang): Der Systemprompt aenderte sich
  bisher bei JEDER neuen Nachricht (Gedaechtnis-Treffer und Wissens-Treffer haengen von der Aufgabe ab) -> ganzer Chat neu gerechnet.
  Jetzt: Systemprompt je Sitzung identisch (Regeln, Tools, Quellenliste, Skills, FORGE.md); aufgabenabhaengige Bloecke stehen in
  einer Harness-Nachricht "[Harness] Kontext für diesen Lauf" direkt hinter der Nutzer-Nachricht (auch in Etappen). Test
  kvcache.test.ts belegt: zwei Laeufe mit verschiedenen Aufgaben -> Systemprompt byte-identisch. Empfehlung fuer den Modell-Server:
  --cache-ram 16384, --cache-reuse 256, -ub 1024 (setParams ueberschreibt Client-Temperatur auf 0,6 - Zusatzaufrufe wollen 0).
- Welle 11 (2026-10-06, drei Agenten parallel: CORE-A Fable / MAIN-B Opus / UI-C Sonnet, Integration Fable): aus Dateien lernen
  (1) Lernkern `memory/learn-files.ts`: Textdateien (LEARN_FILE_EXTS, JSON formatiert, HTML->Text, max 2 MB) in Abschnitte (3,5k
  Zeichen, an Ueberschriften, max 24) -> je Abschnitt ein Modellaufruf ohne Nachdenken (600 Token) -> REGEL (Tags importiert/datei/
  regel), FAKT mit Quelle datei#abschnitt (fakt, unverifiziert), LINK = jede URL der Datei als eigener Punkt (link, quelle:<host>,
  Titel = Beschreibung aus Modell/Markdown-Linktext/Host+Pfad, Body URL+Kontext). Dedup 0,7 gegen Lernspeicher; Link-Dublette
  ergaenzt den vorhandenen Punkt. followUrls: bis maxUrls Seiten laden (fetchPage, 20 s) und daraus Fakten mit Quelle <url> (max 3
  Abschnitte je Seite). Fortschritt per Callback. (2) Tool `learn_from_file {path, mode, follow_urls, max_points}` (Datei oder Ordner,
  nicht rekursiv, max 20; Pfad darf ausserhalb des Projekts liegen). (3) Main `main/learn.ts`: Lernordner (Einstellungen -> Wissen ->
  "Lernen aus Dateien"), Index learned-files.json (Hash, nur Neues/Geaendertes), Warteschlange (ein Lernvorgang zugleich),
  ensureModelServer (aus runs.ts herausgezogen) vor dem Lernen, Ordner als Wissensquelle registrieren, Autostart 15 s nach dem
  App-Start (wartet, wenn ein Auftrag laeuft; nicht im E2E), IPC MEMORY_LEARN_FILES (Datei-Dialog mehrfach)/LEARN_DIR/LEARNED_FILES/
  Fortschritt. (4) UI: Galaxie-Knopf "Aus Datei lernen" + Fortschrittszeile, Wissen-Tab Abschnitt mit Lernordner/Schaltern/
  "Ordner jetzt lernen"/"Alles neu lernen"/Liste gelernter Dateien, `/lernen <pfad>`, Stichwort "lerne aus <datei>"/"merke dir alles
  aus <datei>" (Chip "lernen", Hinweis learn_from_file), KeywordHelp, stepLabel, START.txt. runs.ts reicht learnOptions
  (memory.followUrls/maxUrlsPerFile) durch. Tests: learn-files 13, learn-main 4, w11-ui, agent.test Plan-Liste um learn_from_file;
  gesamt typecheck 0 Fehler, vitest 45 Dateien / 394 Tests + 1 skip gruen inkl. Electron-E2E unter xvfb, build gruen; Screenshots
  w11-settings/w11-galaxy im Scratchpad. NICHT gelaufen: echtes Lernen mit Modell (Windows), smoke, dist.
  Hinweis Kosten: ~10-20 s je Abschnitt beim 27B; eine 30-kB-Datei = ~9 Abschnitte = 2-3 Minuten.

## Offen (naechste Wellen)
- Welle 8 auf Windows: `npm run smoke`, `npm run smoke -- --hard`, `npm run dist`; dann echte Probe am C++-Projekt: Denk-Tokens je Runde
  (nur Runde 1 hoch), Lese-Budget-Hinweis, Etappen-Karte. Denk-Budget (reasoning_budget) greift offenbar nicht - pruefen, ob der llama.cpp-Build das Feld kennt; sonst Denk-Aufwand `low` + adaptiv.
- Welle 7 auf Windows: `npm run smoke` (agent.ts geaendert: Auto-Verify, Vorschau, Sicherung) und `npm run dist` (Forge.exe neu); dann
  echte Probe von Rueckgaengig (Konflikt-Fall: Datei nach dem Lauf von Hand aendern -> muss "Konflikt" zeigen und unangetastet bleiben),
  Windows-Benachrichtigung/Blinken, Fensterposition.
- Welle 7 Rest: Nach einem Neustart von Forge liegt die Laufliste nur im Speicher -> Panel "Aenderungen" zeigt alte Laeufe nicht (die
  Sicherungen auf der Platte bleiben); fehlt: IPC "Laeufe je Sitzung" aus den Sicherungen. /verify-Ergebnis ist nur eine lokale
  [Harness]-Zeile (verschwindet beim Neuladen des Verlaufs). Styles von SlashMenu/MessageActions stehen als <style>-Bloecke in den
  Komponenten statt in app.css. Unter Linux beendet das Zeitlimit von runShell Kindprozesse nicht sicher (Windows: taskkill /t, ok).
  Von Hand getippte @pfad ohne Auswahl aus der Liste werden nicht angehaengt (gewollt).
- Welle 6 auf Windows mit echtem Modell: echte Probe Vulkan-Header als Quelle, Frage zu vkCreateDevice ueber search_docs (smoke/dist
  zusammen mit Welle 7 nachholen).
- Auto-Treffer (knowledgePromptBlock) aendern den Systemprompt je Nutzer-Nachricht -> llama.cpp kann den Prefix-KV-Cache nicht
  wiederverwenden (beim 27B spuerbar laengere Prompt-Verarbeitung). Option: Treffer an die Nutzer-Nachricht haengen oder nur bei der
  ersten Nachricht einer Sitzung. Erst messen.
- KNOWLEDGE_ADD ohne path nutzt dialog.showOpenDialog ohne Elternfenster; Main-Teil (src/main/knowledge.ts) ist nicht unit-getestet.
- Lernspeicher real beweisen: Seed-2-Lauf wiederholen (`npm run bench -- --task <Aufgabenordner> --seed 2`, danach
  `--memory-from bench-out/task7_kernel/data/memory` auf das naechste C++-Projekt) und pruefen, ob die Regel im Systemprompt landet.
- Echte Messung mit Denk-Aufwand medium (task7, mehrere Seeds): erste Antwort denkt bisher sehr lang (8.417 Tokens / 252 s).
  Ob llama-server b11166 reasoning_budget pro Request auswertet, ist unbewiesen; Serverflag --reasoning-budget bleibt die sichere Stellschraube.
- web_fetch kennt keine Sperre fuer private Adressen (127.0.0.1, 192.168.x, ::1) - Modell koennte lokale Dienste (llama-swap,
  SearXNG) per Tool ansprechen. Rein lokal, kein Datenabfluss. Produktentscheidung.
- Produktentscheidung: nicht-lokale Modell-URLs hart ablehnen (Regel 5) statt nur zu warnen?
- Lesen von verify.mjs ausserhalb des Projekts wird (gewollt) verweigert; Modell versucht es jedes Mal einmal (1 Runde verschenkt).
  Idee: Hinweis im Systemprompt/forge.json, dass der verify-Befehl nicht lesbar ist.
- UI: "Neu gemerkt"-Karte fuer automatisch gelernte Regeln ist eingebaut; test/learned-rules-ui.test.tsx im Typecheck pruefen.

## Bekannt / Hinweise
- Den angezeigten Modellnamen nimmt Forge aus der Konfiguration von llama-swap.
- Portable Einzel-Exe braeuchte einen NSIS-Download (electron-builder); aktuell dir-Ziel ohne Downloads.

## App-Abgleich + Windows-Build (2026-10-14)
- Android-App auf Desktop-Stand: verify neutral, Pruefbefehl-Karte (aus der Ferne nur "Nie fragen"), eigene Waechter-Texte (Kritiker/Reflexion/Denkaufwand), Notizblock, Aenderungen mit Rueckgaengig/git-Commit/git-Zuruecksetzen (mit Rueckfrage), Kontext/KV-Cache-Uebersicht.
- Fernzugriff: neu freigegeben verify:prompt, verify:set (nur never), run:git-commit, run:git-undo, run:prewarm, project:remove; Event settings:changed geschwaerzt. Gesperrt bleiben datadir:*, windata:*, app:relaunch, project:pick.
- Neu: .github/workflows/windows.yml baut portable Forge.exe -> Release forge-windows.
- Getestet: tsc, vitest 1120/1 skip, build, mobile build gruen. Nicht auf Geraet getestet.

## Lebendiger Lila-Blau-Hintergrund + mehr GSAP (2026-10-14)
- Desktop: Aurora (components/Aurora.tsx, lib/aurora.ts) – 4 Lila/Violett/Blau-Flecken, nur transform/opacity, pausiert bei verstecktem Fenster/laufendem Modell, reduced-motion statisch; Einstellung "Lebendiger Hintergrund" (ui.aurora). Neue Akzentfarben, Verlauf auf Senden/Knöpfen/Titel, Glas-Eingabefeld mit Fokus-Glühen, Lichtstreif beim Senden, Untertitel Wort für Wort.
- Android-App: gleiche Aurora + Farben, Schalter im Status-Screen (localStorage).
- Getestet: tsc, vitest 1125/1 skip, build, mobile build+44 Tests; Screenshots unter xvfb. Offen: Ember (orange) neben Violett am echten Rechner prüfen; Glas-Blur auf schwachen Handys prüfen.

## Welle 13a – Sofort-Fehler Handy/Kontext-Dialog (2026-10-14)
- Handy-Text doppelt/dreifach behoben (mobile/src/lib/client.ts): immer hoechstens ein Socket; Nachrichten/close/error abgeloester Sockets werden ignoriert; retryNow() oeffnet keinen zweiten Socket, solange einer offen ist oder sich oeffnet (haengt er > 10 s, wird er ersetzt); open() loest einen vorhandenen Socket ab. App sendet eine feste, zufaellige deviceId (pairing.ts, Preferences).
- PC (src/main/remote.ts): meldet sich dasselbe Geraet neu an (deviceId, alte Apps: Name + Adresse), wird die alte Verbindung mit Code 4008 geschlossen; die App verbindet darauf nicht selbst zurueck (kein Ping-Pong), Resume/"Neu verbinden" geht weiter.
- "vorgewärmt ✓" verrutscht nicht mehr: am Ring nur ein kleiner gruener Punkt mit Tooltip; Text im Hover-Panel und im Kontext-Dialog (Zeile "Vorwärmen").
- Kontext-Dialog: Knopf "Jetzt vorwärmen" direkt unter "Kompression jetzt auslösen" (run:prewarm, erzwingt auch bei gleichem Stand), Meldungen wie die App (Server aus, Auftrag laeuft, ausgeschaltet, abgebrochen), gesperrt waehrend eines Laufs; Hilfetext im Dialog und in den Einstellungen angepasst.
- Getestet: tsc, vitest 1139/1 skip (neu: test/prewarm-ui.test.tsx, Geraete-Ersatz in test/remote-server.test.ts), build, mobile build + 49 Tests (Fake-WS: zwei Resume-Ereignisse -> genau ein Socket, jedes Token einmal; echter Socket ohne Absturz). Nicht auf Geraet getestet.
- Adversariale Pruefung 13a (behoben): Knopf "Jetzt vorwärmen", Zeile "Vorwärmen" und Punkt am Ring beachten jetzt Laeufe in JEDER Unterhaltung (ein Modell-Platz; vorher nur die offene); startet irgendwo ein Lauf, gilt der vorgewaermte Stand als verdraengt (sonst falscher Punkt und kein Nachwaermen); aendert sich der Stand waehrend des Knopf-Aufrufs, wird automatisch nachgewaermt; Vorwaermen in den Einstellungen aus -> Knopf gesperrt mit Hinweis. PC: ersetzte Verbindung fuehrt keine Aufrufe mehr aus; gleiches Geraet = Kennung + Name (per Android-Sicherung kopierte Kennung auf anderem Handy meldet nicht gegenseitig ab). Tests: prewarm-ui +6, remote-server +2. tsc, vitest 1147/1 skip, build, mobile build + 49 gruen.

## Welle 13b – Vorgaben des Modell-Servers (2026-10-15)
- Stream-Watchdog in zwei Phasen (core/llm/openai-client.ts): jede Anfrage schickt return_progress; Einlesephase bricht erst nach 300 s ohne jeden Fortschritt ab, Generierphase nach 120 s ohne neues Token, kein Gesamt-Timeout; eigener undici-Dispatcher ohne 300-s-Header-/Body-Timeout (undici jetzt Abhaengigkeit). Fehler-Chunks (data {"error"} und llama.cpp "error:") und Stream ohne finish_reason/[DONE] werden erkannt (LlmStreamError). Wartezeile: "Liest Kontext ein … 42 % (21k / 50k Tokens, 20k aus dem Cache)".
- Neuversuche (chatCompletionWithRetry, Agent-Hauptaufruf): 2 Versuche mit Backoff (2 s/5 s) bei Netzwerkfehler, 5xx, Fehler-Chunk, Watchdog, Stream ohne Ende - nie nach dem Einlesen (Fortschritt 100 % oder erstes Token). Dann fataler Fehler mit canContinue: Karte mit Knopf "Weiter" unter dem Verlauf (schickt "weiter").
- Server-Vorgaben: Denk-Budget Standard 0 (nichts senden, Server 16384), Temperatur nur wenn gesetzt (Lernaufrufe 0), max_tokens 32768; "leicht" setzt kein Budget mehr, nur "(Reasoning effort: low)" im Harness-Hinweis (Template-Schalter bleibt -> KV-Cache). Einstellungen: Felder leer = Server-Vorgabe/automatisch, Hilfetexte neu. settingsVersion 2 + migrateSettings stellt alte Standardwerte (0.2 / 16384 / 8192 / 40 %) beim Laden um.
- Kontext: n_ctx zuerst per GET /upstream/<modell>/props (n_ctx bzw. default_generation_settings.n_ctx), dann /props, Rueckfall 77824; Kaltstart einmal mit Geduld nachgefragt. Schwellen aus n_ctx (contextLimits): Kompression ab n_ctx - 20000 (≈57k), Ring gelb + Hinweis ab Grenze - 7000 (≈50k), Banner "Neuen Chat beginnen" ≈60k; compressThresholdPct nur noch als Ueberschreibung.
- Echte Tokenzahl: reasoning zaehlt nicht mehr; Anzeige = usage.prompt_tokens + Schaetzung der neuen Nachrichten, ohne Server-Zaehlung Schaetzung inkl. Tool-Definitionen (kalibriert). /tokenize bewusst nicht genutzt (optional, kein Mehrwert neben usage).
- Ein GPU-Slot (src/main/gpu-slot.ts): Auftraege (pump wartet, Abbruch im Warten = aborted), Lernen aus Dateien (je Datei), Zusammenfassen und Vorwaermen (weicht aus). Komprimieren waehrend eines Laufs gesperrt (UI + Main), nach dem Zusammenfassen nachgewaermt, waehrenddessen angehaengte Nachrichten bleiben (N6, mergeCompressed).
- Modell laedt: vor dem Lauf GET /running -> "Modell wird geladen (bis ~60 s)"; Serverstart ueber /health (Rueckfall /v1/models), nach eigenem Start /upstream/<modell>/health mit Geduld.
- Effekte pausieren auch bei Nebenaufrufen (llm:busy aus chatCompletion -> isModelBusy). iGPU: DRI_PRIME gesetzt -> keine eigene Wahl; sonst kleinster VRAM, Treiber i915/xe bzw. AMD-APU, boot_vga, Rueckfall i915.
- Fremder Server nur, wenn :8080 belegt und die PID nicht von Forge stammt (PID-Datei <Datenordner>/llama-swap.pid, Port-Besitzer per /proc/net/tcp, netstat, lsof); andere Modellserver (anderer Port) verhindern weiter jeden Start (GPU-Regel, ServerStatus.otherModelProcesses). Stoppen eines fremden Servers beendet nur den Port-Besitzer samt Kindern.
- Kleinigkeiten: leere Antwort uebernimmt den Denktext nicht als Antwort; Kuerzungshinweis nennt read_file start_line/end_line und grep; read_file prueft die Groesse vor dem Lesen (> 4 MB -> Hinweis).
- Mock-Server: prompt_tokens wie ein echter Server (gerenderter Prompt / 4), neue Optionen stallMs/progress/hangAfter*/errorChunk/noEnd. Angepasst (bewusst geaenderte Standards): llm, core, agent, thinking-notes, welle12-pruefung, context-ring, server (fremd per Port), learn-main (GPU-Slot), kv-langlauf/kvcache-diagnose/stages (echte Tokenzahl inkl. Tools), smalltalk-visible.
- Getestet: tsc, vitest 83 Dateien / 1196 gruen (1 skip; neu test/welle13b-llm|main|ui), build, E2E Electron gruen (mit neuem Build). Mobile unveraendert. Offen am PC: npm run smoke mit echtem llama-swap (Fortschrittsanzeige, n_ctx 77824, Neuversuch), Screenshots Kontext-Dialog/Weiter/Banner, journalctl -k | grep "pin failed" = 0.
- Adversariale Pruefung 13b (behoben): llama.cpp-Fortschritts-Chunks tragen delta {role, content:null} - galten als erstes Token (Prompt schon beim 0-%-Fortschritt "eingelesen": kein Neuversuch, Leerlauf-Uhr statt Einlese-Uhr, falsche Erste-Token-Zeit); Mock sendet jetzt genau dieses Format. "Stopp" waehrend "Modell wird geladen" (frischer Serverstart, /upstream/<modell>/health bis 2x120 s) wirkt jetzt (Lauf vor dem Agenten abbrechbar, Agent startet nicht). Kompressions-Ergebnis ueberschreibt keine inzwischen gewechselte Unterhaltung. Einstellungsfelder Temperatur/Kompression begrenzen beim Tippen nicht mehr nach unten ("5" auf dem Weg zu "50" wurde "10"), 0 bei Kompression = automatisch. Fehlermeldung behauptet "Neuversuche gescheitert" nur, wenn neu versucht wurde. Windows: netstat ohne "-p TCP" (IPv6-Sockets), read_file-Hinweis mit PowerShell statt sed/head. PID-Datei merkt das System (Dual-Boot: Windows-PID macht unter Linux keinen fremden Prozess zu "eigen"). Server-Pille erklaert "anderer Modell-Server auf anderem Port". Banner "Neuer Chat" je Unterhaltung. Tests: welle13b-llm +3, welle13b-main +2 (Faelle), welle13b-ui +3, neu test/welle13b-runs.test.ts. tsc, vitest 84 Dateien / 1204 gruen (1 skip), build, E2E gruen. Mobile unveraendert.

- Lesbarkeit: Commit-Vorschlag und andere Textfelder dunkel mit hellem Text, Markierung lila mit weisser Schrift.

- Update-Knopf direkt neben Minimieren/Maximieren/Schliessen, Pruefung stuendlich.

- Smoke-Test: Auftragsstart bis 30 s, echter Lauf bis 15 min, Diagnose (letzte Hinweise) bei Timeout.

## Welle 18 – fertig
Die Pakete wurden einzeln fertiggestellt und nach master gemerged (siehe FERTIG).
Unfertige, ungetestete Zwischenstaende liegen als WIP-Commits auf origin:
- FERTIG (in master, Branch geloescht): a-chat (Welle 18 Paket A + Idee 18 App) - Mittelklick-Schnellscrollen (Blink-Schalter
  `MiddleClickAutoscroll` in `main/blink.ts`, mit vorhandenen enable-blink-features zusammengefuehrt; Ersatz `lib/autoscroll.ts`
  mit lila Anker, Tempo nach Abstand, Ende mit Klick/Esc/Rad, nicht in Eingabefeldern; Einstellung `ui.middleClickScroll`);
  schwebender Knopf "Zum Ende springen" mit Zaehler bzw. "Neue Antwort" (Mitscrollen nur unten); Code-Bloecke mit Sprache,
  Kopieren (ohne Zeilennummern), Zeilennummern ab 2 Zeilen, klickbaren Pfaden (Klick Vorschau, Strg+Klick bzw. Knopf in der
  Vorschau: eigener Editor `ui.editorCommand`, Standard `code`, ohne Shell, Rueckfall `shell.openPath`); Vorlagen in
  `<Datenordner>/templates.json` mit Platzhaltern ({datei}, {projekt}, {datum}), `/vorlage`, Menue am Eingabefeld, Tab
  Einstellungen -> Vorlagen (nicht ueber den Fernzugriff). App: Zum-Ende-Knopf mit Zaehler, Antwort/Code kopieren mit Rueckfall.
  Anheften/Archivieren in der App gehoert zu Paket B. Getestet: tsc (PC + mobile), xvfb-run vitest (1638 gruen, inkl. E2E
  Electron w18a-autoscroll-e2e), npm run build, mobile build + vitest (123 gruen). Smoke/dist (Windows) noch offen.
- FERTIG (in master, Branch geloescht): b-bedienung (Welle 18 Paket B + Ideen 17/18) - Befehls-Palette Strg+K (`lib/palette.ts`:
  Chats, Projekte, Einstellungs-Tabs, Aktionen wie Server starten/stoppen, Modus, neuer Chat, Vorwaermen, Komprimieren, Updates,
  Vorlagen aus Paket A mit Platzhaltern; Erweiterungen z. B. Forge-Doktor ueber `registerPaletteItems`), Tastenkuerzel aus einer
  Liste (`lib/shortcuts.ts`), Uebersicht Strg+/, eigene Belegung im Tab Einstellungen -> Tastenkuerzel (Konflikt-Warnung,
  Zuruecksetzen); Zoom Strg +/−/0 und Strg+Mausrad im Hauptprozess (`core/ui-zoom.ts`, `main/session-extras.ts`, gespeichert als
  `ui.zoom`), Schriftgroesse Chat/Code und kompakter Modus (Darstellung); Chats archivieren (eigener Bereich), Loeschen mit Toast
  "Rueckgaengig" 10 s (Papierkorb `sessions/papierkorb`, endgueltig danach bzw. beim Neustart); Diff-Zaehler +/− und Status-Punkt je
  Chat in der Seitenleiste (`runRecords`, aus den Sicherungen). App: anheften/archivieren (⋯ bzw. lange druecken, Archiv unten),
  zusammengefuehrt mit "Ohne Projekt" und Projekt-Loeschen aus 18c. Wissen bleibt immer unberuehrt. Getestet: tsc (PC + mobile),
  xvfb-run vitest (1682 gruen), npm run build, mobile build + vitest (129 gruen); Tests welle18-main/-ui, mobile welle18-app.
  Smoke/dist (Windows) noch offen.
- FERTIG (in master): c-robust (Welle 18 Paket C) - Forge-Doktor (`main/doctor.ts` ohne Electron,
  Verdrahtung `main/robust-wire.ts`, Dialog `DoctorDialog.tsx` mit Ampel und "Was tun?" je Punkt; Menue ⋯ und Befehls-Palette):
  Node, Python, g++/clang, git, make/cmake, llama-swap Pfad/Config/Server/Modell-ID/n_ctx, verwaiste llama-server, SearXNG,
  Update-Token, iGPU (Linux render-node bzw. Windows-Registry, nur lesen), freier Speicher, Datenordner-Sperre. Verwaister
  Modellserver (`main/server.ts`): Stoppen beendet auch die llama-server-Kinder (Linux Gruppe + ppid aus /proc, Windows
  `taskkill /T`); llama-server ohne llama-swap und nicht auf :8080 gilt als verwaist, Meldung `OrphanNotice.tsx` mit "Beenden"
  nach Rueckfrage - nur genau diese PID, nie pkill/killall. Absturz-Fortsetzen: Markierung `<Datenordner>/laufende-auftraege.json`
  (`main/run-marker.ts`), beim Start Hinweis mit "Weiter" in der Unterhaltung (Absturz bzw. "Forge wurde geschlossen").
  Datensicherung (`main/data-backup.ts`, `main/zip.ts`, `BackupPane.tsx` unter Einstellungen -> Daten): Export als .zip (Chats,
  Wissen, Einstellungen ohne Token, Vorlagen, Freigaben), Import mit Vorschau (nur Zaehlungen), Zusammenfuehren oder Ersetzen
  (vorher Sicherung des bisherigen Stands), optionale woechentliche automatische Sicherung, hoechstens 5 Staende in
  `<Datenordner>/datensicherung`. Nur der Hauptprozess liest die Dateien, kein Agent (5a); alle Kanaele nicht ueber den
  Fernzugriff. Getestet: tsc, xvfb-run vitest (1767 gruen; welle18c-backup/-doctor/-runmarker/-runs/-server/-ui/-zip),
  npm run build, mobile build + vitest (129 gruen). Smoke/dist (Windows) noch offen.
- FERTIG (in master, Branch geloescht): b18-schleife (Welle 18b) - Schleifen-Bremse `core/review/loop-brake.ts`: fast gleicher
  fehlgeschlagener Aufruf (Befehlsanfang + Zieldatei oder >80 % Trigramm-Aehnlichkeit, ohne Zahlen/Hex/Heredoc) bzw. gleicher
  Gedankensatz; ab 3 Hinweis an der Tool-Ausgabe (nie im Praefix), ab 6 Ende `incomplete`/Grund `loop` mit Karte "Schleife erkannt"
  (Weiter / Anders versuchen / Stopp) am PC und in der App; Fortschritt (andere Datei, verify gruen, neuer Fehler, Nutzer-Nachricht)
  setzt zurueck; "N× derselbe Befehl (rot)" aufklappbar im Schritt-Panel (PC + App). Vorwaermen leerer Chats mit Platzhalter
  `PREWARM_PLACEHOLDER` (Mock-Vorlage wirft ohne user wie Qwen3/Jinja), Server-Fehler nur als leise Notiz im Kontext-Dialog.
  Getestet: tsc, xvfb-run vitest (1566 gruen), npm run build, mobile build + vitest (109 gruen); Tests welle18b-schleife/-ui,
  mobile/test/welle18b. Smoke/dist (echtes Modell, Windows) noch offen.
- FERTIG (in master, Branch geloescht): c18-projekte (Welle 18c) - neuer Kanal `project:delete` (auch App/Fernzugriff): Projekt
  dauerhaft weg (projects.json jede Schreibweise + Chats), Dialog am PC und Sheet in der App fragt "Nach Ohne Projekt verschieben"
  (Standard, Verlauf bleibt) oder "Mitloeschen", Hinweis "Gelerntes Wissen bleibt erhalten."; laeuft ein Auftrag, aendert sich nichts;
  alle Fenster und die App laden nach `sessions:changed` neu. Feste Regel: Chat/Projekt loeschen und Archivieren fassen memory/,
  Lernpunkte, Wissensquellen, learned-files.json, FORGE.md nie an (Test prueft Byte fuer Byte, erfundene Daten).
  Getestet: tsc, xvfb-run vitest (1582 gruen, inkl. E2E Electron welle18c-projekte-e2e), npm run build, mobile build + vitest
  (116 gruen). Smoke/dist (Windows) noch offen.
- FERTIG (in master): d-hintergrund (Welle 18 Paket D + Ideen 15/16) - Symbol im Infobereich
  (`main/background-wire.ts`, Logik ohne Electron in `background-state.ts`/`tray-icon.ts`): Fenster zeigen/verstecken,
  Serverstatus als Farbpunkt, Server starten/stoppen (nie ein zweiter Modellserver), laufender Auftrag (Klick zeigt den Chat),
  Beenden mit Rueckfrage bei laufendem Auftrag; "Beim Schliessen in den Infobereich" (Standard aus). Taskleiste: Fortschritt
  waehrend eines Laufs (unbestimmt bzw. Einlese-/Lernfortschritt), Overlay (Windows) bzw. Zaehler-Abzeichen (Linux) bei wartender
  Freigabe. "Mit Forge oeffnen" (`main/open-with.ts`, `launch-args.ts`, Standard aus): HKCU-Kontextmenue fuer Ordner (Windows),
  Nautilus-Skript/Dolphin-Servicemenue/Nemo-Aktion (Linux), Single-Instance-Lock reicht den Ordner an das offene Fenster
  (neuer Chat-Entwurf). Leiser Zweiklang beim Fertigwerden nur ohne Fokus (`renderer/lib/background.ts`, Standard aus).
  Einstellungen -> Darstellung mit Hilfetexten (`BackgroundSettings.tsx`); Kanaele nicht ueber den Fernzugriff; im E2E-Modus aus.
  Getestet: tsc, xvfb-run vitest (1865 gruen; welle18-background-state/-background-wire/-launch-args/-open-with/-tray-icon/
  -background-ui/-win-openwith), npm run build, mobile build + vitest (129 gruen). Smoke/dist (Windows) noch offen.
Alle Pakete A-D, 18b und 18c sind in master. Offen geplant: Welle 18d bytegenaue Anzeige (Plan liegt vor).
