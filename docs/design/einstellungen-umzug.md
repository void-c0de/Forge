# Einstellungen: alter Platz, neuer Platz

Erzeugt und geprüft von `test/w74-einstellungen.test.tsx` (neu schreiben: `UMZUG_SCHREIBEN=1 npx vitest run test/w74-einstellungen.test.tsx`).
Ordner zum Nachschlagen, Skills, globale Regeln und gelernte Dateien stehen auf der Seite „Gedächtnis“.

| Früher unter | Schlüssel | Jetzt |
|---|---|---|
| Verbindung | `model.baseUrl` | Modell, Erweitert › Server › Adresse |
| Verbindung | `model.apiKey` | Modell, Erweitert › Server › Schlüssel |
| Verbindung | `model.model` | Modell › Modell › Modell für neue Chats |
| Verbindung | `model.contextWindow` | Modell, Erweitert › Kontext und Antwort › Kontextfenster |
| Verbindung | `model.temperature` | Modell, Erweitert › Kontext und Antwort › Zufall |
| Verbindung | `model.maxTokens` | Modell, Erweitert › Kontext und Antwort › Längste Antwort |
| Verbindung | `model.reasoningBudget` | Modell, Erweitert › Kontext und Antwort › Höchstens nachdenken |
| Verbindung | `model.reasoningEffort` | Modell › Nachdenken › Wie viel nachdenken |
| Verbindung | `model.family` | Modell, Erweitert › Kontext und Antwort › Modellfamilie |
| Verbindung | `model.vision` | Modell, Erweitert › Kontext und Antwort › Bilder verstehen |
| Verbindung | `model.keepReasoning` | Modell, Erweitert › Kontext und Antwort › Frühere Gedanken mitschicken |
| Verbindung | `model.thinking` | Modell › Nachdenken › Wann nachdenken |
| Server | `server.exePath` | Modell, Erweitert › Server › Pfad zu llama-swap |
| Server | `server.configPath` | Modell, Erweitert › Server › Liste der Modelle |
| Server | `server.autoStart` | Modell › Modell › Server bei Bedarf starten |
| Server | `server.stopOnExit` | Modell, Erweitert › Server › Server beim Beenden stoppen |
| Agent | `agent.defaultMode` | Allgemein › Chats › Neue Chats starten in |
| Agent | `agent.maxToolRounds` | Verhalten, Erweitert › Grenzen › Runden je Auftrag |
| Agent | `agent.commandTimeoutSec` | Verhalten, Erweitert › Grenzen › Befehle höchstens |
| Agent | `agent.verifyTimeoutSec` | Verhalten, Erweitert › Prüfbefehl › Prüfen höchstens |
| Agent | `agent.maxOutputLines` | Verhalten, Erweitert › Grenzen › Zeilen aus Ausgaben |
| Agent | `agent.compressThresholdPct` | Modell, Erweitert › Kontext und Antwort › Verlauf zusammenfassen ab |
| Agent | `agent.verifyCommand` | Verhalten, Erweitert › Prüfbefehl › Prüfbefehl für alle Projekte |
| Agent | `agent.autoVerify` | Verhalten › Prüfen › Nach Änderungen prüfen |
| Agent | `agent.loopGuard` | Verhalten, Erweitert › Grenzen › Im Kreis laufen verhindern |
| Agent | `agent.directives` | Verhalten, Erweitert › Stichwörter › Stichwörter erkennen |
| Agent | `agent.syntaxCheck` | Verhalten, Erweitert › Prüfbefehl › Jede geänderte Datei sofort prüfen |
| Agent | `agent.lsp` | Verhalten, Erweitert › Prüfbefehl › Sprachserver benutzen |
| Agent | `agent.browserCheck` | Verhalten, Erweitert › Prüfbefehl › Webseiten im Hintergrund ansehen |
| Agent | `agent.outputToFile` | Verhalten, Erweitert › Grenzen › Lange Ausgaben in eine Datei legen |
| Agent | `agent.finalBuild` | Verhalten, Erweitert › Prüfbefehl › Am Ende einmal ganz bauen |
| Agent | `agent.errorContext` | Verhalten, Erweitert › Prüfbefehl › Fehlerstelle gleich mitgeben |
| Agent | `agent.autoLearn` | Wissen & Werkzeuge › Gedächtnis › Aus Aufträgen lernen |
| Agent | `agent.projectMemory` | Wissen & Werkzeuge, Erweitert › Lernen › FORGE.md des Projekts benutzen |
| Agent | `agent.ruleFiles` | Wissen & Werkzeuge, Erweitert › Lernen › Weitere Regeldateien benutzen |
| Agent | `agent.readBudget` | Verhalten, Erweitert › Grenzen › Lesen ohne Änderung |
| Agent | `agent.stages` | Verhalten, Erweitert › Grenzen › Große Aufträge in Etappen |
| Agent | `agent.backups` | Verhalten › Sicherheitsnetz › Dateien vor der Änderung sichern |
| Agent | `agent.commandRules` | Verhalten, Erweitert › Freigaben › Immer erlaubte Befehle |
| Agent | `agent.hooks` | Verhalten, Erweitert › Freigaben › Eigene Befehle des Projekts ausführen |
| Qualität | `agent.criticReview` | Verhalten › Prüfen › Noch einmal gegenlesen |
| Qualität | `agent.criticSkipGreen` | Verhalten, Erweitert › Tests und zweite Prüfung › Gegenlesen auslassen, wenn alles grün ist |
| Qualität | `agent.compactVerify` | Verhalten, Erweitert › Prüfbefehl › Grünes Ergebnis kurz halten |
| Qualität | `agent.directStyle` | Modell, Erweitert › Tempo und Zwischenspeicher › Knapp und direkt arbeiten |
| Qualität | `agent.chatPromptFreeze` | Modell, Erweitert › Tempo und Zwischenspeicher › Anfang je Chat festhalten |
| Qualität | `agent.autoPruefer` | Verhalten › Prüfen › Zweite Prüfung durch ein frisches Gespräch |
| Qualität | `agent.projectToolPath` | Verhalten, Erweitert › Grenzen › Werkzeuge aus dem Projekt nehmen |
| Qualität | `agent.prueferRegression` | Verhalten, Erweitert › Tests und zweite Prüfung › Diese Tests immer mitlaufen lassen |
| Qualität | `agent.testGuard` | Verhalten, Erweitert › Tests und zweite Prüfung › Tests schützen |
| Qualität | `agent.reproFirst` | Verhalten, Erweitert › Tests und zweite Prüfung › Fehler erst zeigen, dann beheben |
| Qualität | `agent.effortHints` | Modell › Nachdenken › Nachdenken anpassen |
| Qualität | `agent.reflection` | Verhalten, Erweitert › Tests und zweite Prüfung › Nach Rot erst die Ursache nennen |
| Qualität | `agent.reflectionLearn` | Wissen & Werkzeuge, Erweitert › Lernen › Aus falschen Vermutungen lernen |
| Qualität | `agent.notes` | Verhalten, Erweitert › Grenzen › Notizblock für das Modell |
| Qualität | `agent.tieredVerify` | Verhalten, Erweitert › Prüfbefehl › Erst das Schnelle prüfen |
| Qualität | `agent.repoMap` | Wissen & Werkzeuge, Erweitert › Lernen › Übersicht des Projekts |
| Qualität | `agent.knownFixes` | Wissen & Werkzeuge, Erweitert › Lernen › Bekannte Lösungen nennen |
| Qualität | `agent.prewarm` | Modell, Erweitert › Tempo und Zwischenspeicher › Beim Tippen vorbereiten |
| Qualität | `agent.keepWarm` | Modell, Erweitert › Tempo und Zwischenspeicher › Modell geladen halten |
| Qualität | `agent.prueferYield` | Verhalten, Erweitert › Tests und zweite Prüfung › Neuer Auftrag während der zweiten Prüfung |
| Qualität | `agent.profile` | Verhalten › Prüfen › Wie viel prüfen |
| Qualität | `agent.chatSlots` | Modell, Erweitert › Tempo und Zwischenspeicher › Beim Chat-Wechsel sichern |
| Qualität | `agent.ramCacheDefault` | Modell, Erweitert › Tempo und Zwischenspeicher › Mit dem Speicher des Servers rechnen |
| Qualität | `agent.gitCheckpoints` | Verhalten, Erweitert › Freigaben › Stand vor jedem Auftrag in git festhalten |
| Qualität | `agent.sandbox` | Verhalten › Sicherheitsnetz › In einer Kopie arbeiten |
| Internet | `web.searxngUrl` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Adresse der Suchmaschine |
| Internet | `web.searxngAutoStart` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Suchmaschine mitstarten |
| Internet | `web.searxngDir` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Ordner der Suchmaschine |
| Internet | `web.searchResults` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Treffer je Suche im Web |
| Internet | `web.fetchTimeoutSec` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Auf eine Seite warten |
| Internet | `web.fetchMaxChars` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Zeichen je Seite |
| Internet | `web.searchLang` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Sprache der Suche |
| Internet | `web.autoErrorResearch` | Wissen & Werkzeuge › Internet › Bei Fehlern nachschlagen |
| Internet | `web.allowSearchNoAsk` | Wissen & Werkzeuge › Internet › Suchen ohne Rückfrage |
| Internet | `web.reader` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Leere Seiten über einen Dienst lesen |
| Internet | `web.readerUrl` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Adresse des Dienstes |
| Internet | `web.saveDir` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Ordner für gespeicherte Seiten |
| Internet | `web.crawlMaxPages` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Seiten je Sammeln |
| Internet | `web.crawlDepth` | Wissen & Werkzeuge, Erweitert › Suchmaschine und Seiten › Tiefe beim Sammeln |
| Internet | `web.githubEnabled` | Wissen & Werkzeuge, Erweitert › GitHub › GitHub durchsuchen |
| Internet | `web.githubToken` | Wissen & Werkzeuge, Erweitert › GitHub › GitHub für Projekte |
| MCP | `mcp.enabled` | Wissen & Werkzeuge, Erweitert › MCP-Server › Werkzeuge anderer Programme |
| MCP | `mcp.servers` | Wissen & Werkzeuge, Erweitert › MCP-Server › Werkzeuge anderer Programme |
| Wissen | `knowledge.sources` | Wissen & Werkzeuge › Gedächtnis › Was Forge weiß |
| Wissen | `knowledge.maxResults` | Wissen & Werkzeuge, Erweitert › Nachschlagen › Treffer je Suche im Wissen |
| Wissen | `knowledge.chunkChars` | Wissen & Werkzeuge, Erweitert › Nachschlagen › Länge eines Abschnitts |
| Wissen | `knowledge.maxFileKb` | Wissen & Werkzeuge, Erweitert › Nachschlagen › Größte Datei |
| Wissen | `knowledge.autoSearch` | Wissen & Werkzeuge › Gedächtnis › Vor dem Auftrag nachschlagen |
| Wissen | `knowledge.autoSearchStrict` | Wissen & Werkzeuge, Erweitert › Nachschlagen › Nur klar Passendes beilegen |
| Wissen | `memory.learnDir` | Wissen & Werkzeuge, Erweitert › Lernen › Lernordner |
| Wissen | `memory.learnOnStart` | Wissen & Werkzeuge, Erweitert › Lernen › Lernordner beim Start lesen |
| Wissen | `memory.registerAsKnowledge` | Wissen & Werkzeuge, Erweitert › Lernen › Lernordner auch zum Nachschlagen |
| Wissen | `memory.followUrls` | Wissen & Werkzeuge, Erweitert › Lernen › Links in den Dateien folgen |
| Wissen | `memory.maxUrlsPerFile` | Wissen & Werkzeuge, Erweitert › Lernen › Links je Datei |
| Stichwörter | `ui.showDirectiveChips` | Verhalten, Erweitert › Stichwörter › Erkanntes unter der Nachricht zeigen |
| Stichwörter | `ui.highlightKeywords` | Verhalten, Erweitert › Stichwörter › Beim Tippen hervorheben |
| Stichwörter | `ui.showHarnessMessages` | Verhalten, Erweitert › Stichwörter › Hinweise ans Modell zeigen |
| Stichwörter | `agent.keywordRules` | Verhalten, Erweitert › Stichwörter › Eigene Stichwörter |
| Fernzugriff | `remote.enabled` | System › Handy › Zugriff vom Handy |
| Fernzugriff | `remote.port` | System, Erweitert › Handy verbinden › Koppeln |
| Fernzugriff | `remote.lanOnly` | System, Erweitert › Handy verbinden › Koppeln |
| Fernzugriff | `remote.token` | System, Erweitert › Handy verbinden › Koppeln |
| Daten | `data.pathMap` | System, Erweitert › Datenordner › Datenordner |
| Daten | `data.perOs` | System, Erweitert › Datenordner › Datenordner |
| Daten | `backup.auto` | System › Updates und Sicherung › Jede Woche sichern |
| Updates | `updates.autoCheck` | System › Updates und Sicherung › Automatisch nach Updates suchen |
| Tastenkürzel | `ui.shortcuts` | Allgemein, Erweitert › Tastenkürzel › Eigene Tasten |
| Darstellung | `ui.fontSize` | Aussehen › Farben › Schriftgröße |
| Darstellung | `ui.theme` | Aussehen › Farben › Hell und dunkel |
| Darstellung | `ui.akzent` | Aussehen › Farben › Hell und dunkel |
| Darstellung | `ui.zoom` | Aussehen, Erweitert › Größen › Zoom |
| Darstellung | `ui.chatFontSize` | Aussehen, Erweitert › Größen › Schrift im Chat |
| Darstellung | `ui.codeFontSize` | Aussehen, Erweitert › Größen › Schrift für Code |
| Darstellung | `ui.compact` | Aussehen, Erweitert › Größen › Weniger Abstand |
| Darstellung | `ui.animations` | Aussehen › Anzeigen › Bewegung |
| Darstellung | `ui.smoothStreaming` | Aussehen, Erweitert › Text und Grafik › Text gleichmäßig einlaufen lassen |
| Darstellung | `ui.autoProject` | Allgemein › Chats › Neue Chats dem Projekt zuordnen |
| Darstellung | `ui.modelTitle` | Allgemein › Chats › Chats automatisch benennen |
| Darstellung | `ui.sidebarCollapsed` | Allgemein, Erweitert › Fenster › Linke Leiste eingefahren |
| Darstellung | `ui.notifications` | Allgemein › Bescheid sagen › Benachrichtigungen |
| Darstellung | `ui.rememberWindow` | Allgemein, Erweitert › Fenster › Fensterposition merken |
| Darstellung | `ui.renderOnIgpu` | Aussehen, Erweitert › Text und Grafik › Fenster auf der sparsamen Grafik |
| Darstellung | `ui.winIgpu` | Aussehen, Erweitert › Text und Grafik › Fenster auf der sparsamen Grafik |
| Darstellung | `ui.grafikSchonen` | Aussehen › Anzeigen › Grafikkarte schonen |
| Darstellung | `ui.tempoZeigen` | Aussehen › Anzeigen › Token pro Sekunde anzeigen |
| Darstellung | `ui.middleClickScroll` | Allgemein, Erweitert › Fenster › Schnell scrollen mit dem Mausrad |
| Darstellung | `ui.editorCommand` | Allgemein, Erweitert › Fenster › Dateien öffnen mit |
| Darstellung | `ui.trayIcon` | Allgemein, Erweitert › Fenster › Symbol im Infobereich |
| Darstellung | `ui.closeToTray` | Allgemein, Erweitert › Fenster › Beim Schließen weiterlaufen |
| Darstellung | `ui.taskbarProgress` | Allgemein, Erweitert › Fenster › Fortschritt am Programmsymbol |
| Darstellung | `ui.doneSound` | Allgemein › Bescheid sagen › Leiser Ton, wenn ein Auftrag fertig ist |
| Darstellung | `ui.openWithForge` | Allgemein, Erweitert › Fenster › „Mit Forge öffnen“ im Dateimanager |
