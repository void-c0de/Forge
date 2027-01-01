// Welle 28: Daten der Seite „Was kann Forge?“ (PC: components/FeaturesDialog.tsx, App: mobile/src/components/FeaturesSheet.tsx
// importiert dieselbe Datei). Rein und ohne Importe, damit die App sie mitnutzen kann. Spaetere Wellen ergaenzen hier einfach
// Eintraege. Pruefung in test/welle28-funktionen.test.ts: jedes `kuerzel` gibt es in lib/shortcuts.ts, jedes `ausprobieren` ist ein
// Eintrag der Befehls-Palette (lib/palette.ts bzw. registerPaletteItems) oder TRY_PALETTE.
//
// Felder: kuerzel = ShortcutId aus lib/shortcuts.ts (die Anzeige liest die eigene Belegung live), tasten = feste Eingabe (z. B.
// „/plan“ oder „Strg+Enter“), ausprobieren = ID eines Palette-Eintrags (z. B. 'act:new', 'set:feld:ui.fontSize'), nurPc = in der App nicht
// verfuegbar (die App-Liste zeigt es trotzdem, mit dem Hinweis „am PC“), nurApp = nur in der Android-App.

export type FeatureArea = 'bedienen' | 'chat' | 'agent' | 'engine' | 'system' | 'app' | 'einstellungen'

export const FEATURE_AREAS: readonly { id: FeatureArea; title: string; intro: string }[] = [
  { id: 'bedienen', title: 'Bedienen', intro: 'Schnell ans Ziel – mit Tastatur, Palette und Schnellbefehlen.' },
  { id: 'chat', title: 'Chat', intro: 'Schreiben, steuern, zurückspulen und Ergebnisse ansehen.' },
  { id: 'agent', title: 'Agent & Qualität', intro: 'Wie Forge arbeitet und dafür sorgt, dass das Ergebnis wirklich stimmt.' },
  { id: 'engine', title: 'Engine & Kontext', intro: 'Das Modell schnell und sparsam halten – ohne Server-Einstellungen anzufassen.' },
  { id: 'system', title: 'System', intro: 'Forge auf deinem Rechner: Updates, Infobereich, Sicherung.' },
  { id: 'app', title: 'Android-App', intro: 'Forge vom Handy aus steuern – nur im Heimnetz bzw. VPN.' },
  { id: 'einstellungen', title: 'Einstellungen', intro: 'Was du in den Einstellungen findest (jedes Feld hat einen Hilfetext).' }
]

export interface Feature {
  id: string
  area: FeatureArea
  name: string
  /** 1–2 Sätze, einsteigerfreundlich. */
  text: string
  kuerzel?: string
  tasten?: string
  ausprobieren?: string
  /** Weitere Suchwoerter (nicht angezeigt). */
  stichworte?: string
  nurPc?: boolean
  nurApp?: boolean
}

/** Besondere Ausprobieren-Aktion: die Befehls-Palette selbst oeffnen (sie ist kein Eintrag in sich selbst). */
export const TRY_PALETTE = 'palette'

export const FEATURES: readonly Feature[] = [
  // ---- Bedienen ----
  { id: 'palette', area: 'bedienen', name: 'Alle Befehle', text: 'Sucht Chats, Projekte, Einstellungen, Aktionen und Vorlagen. Mit ↑/↓ wählen, Enter ausführen; „>“ am Anfang zeigt nur Aktionen.', kuerzel: 'palette', ausprobieren: TRY_PALETTE, stichworte: 'strg k suchen befehle palette', nurPc: true },
  { id: 'kuerzel', area: 'bedienen', name: 'Tastenkürzel', text: 'Übersicht aller Tastenkürzel. Die meisten kannst du in den Einstellungen selbst belegen.', kuerzel: 'shortcuts', ausprobieren: 'act:shortcuts', nurPc: true },
  { id: 'neuer-chat', area: 'bedienen', name: 'Neuer Chat', text: 'Öffnet einen leeren Entwurf. Der Chat entsteht erst beim ersten Senden. Auch mit /neu.', kuerzel: 'newChat', tasten: '/neu', ausprobieren: 'act:new' },
  { id: 'suche-im-chat', area: 'bedienen', name: 'In einem Chat suchen', text: 'Sucht im Text des offenen Chats und springt von Treffer zu Treffer. Enter geht weiter, Umschalt Enter zurück.', kuerzel: 'searchInChat', stichworte: 'finden treffer text', nurPc: true },
  { id: 'chat-suche', area: 'bedienen', name: 'Alle Chats durchsuchen', text: 'Das Suchfeld der Seitenleiste findet Titel, Tags, Projekte und ab 2 Zeichen auch Text in allen Chats. Klick springt zur Stelle.', kuerzel: 'searchChats', nurPc: true },
  { id: 'rechtsklick', area: 'bedienen', name: 'Rechtsklick-Menü in der Seitenleiste', text: 'Rechtsklick oder Umschalt F10 auf einen Chat oder ein Projekt: umbenennen, löschen, in ein Projekt verschieben, Ordner im Explorer zeigen und alles aus dem Punkte-Menü.', tasten: 'Umschalt F10', stichworte: 'kontextmenü rechte maustaste', nurPc: true },
  { id: 'auto-projekt', area: 'bedienen', name: 'Ordner werden Projekte', text: 'Ein neuer Chat landet beim Projekt seines Ordners (auch aus Unterordnern); sonst entsteht ein neues Projekt. Neue Chats und Projekte stehen immer oben, abschaltbar unter Einstellungen → Allgemein.', stichworte: 'sortierung reihenfolge neu oben', nurPc: true },
  { id: 'chat-wechsel', area: 'bedienen', name: 'Zwischen Chats wechseln', text: 'Chat darüber/darunter öffnen wie Tabs im Browser, oder zurück und vor zum vorher geöffneten Chat.', kuerzel: 'nextChat', stichworte: 'zurück vor navigation', nurPc: true },
  { id: 'eingabe', area: 'bedienen', name: 'Ins Eingabefeld springen', text: 'Setzt die Schreibmarke ins Eingabefeld, egal wo du gerade bist.', kuerzel: 'focusComposer', nurPc: true },
  { id: 'seitenleiste', area: 'bedienen', name: 'Linke Leiste ein- und ausfahren', text: 'Der Knopf ganz links oben fährt die Liste der Chats ein oder aus. Breite an der Kante ziehen, Doppelklick setzt sie zurück.', kuerzel: 'sidebar', ausprobieren: 'act:sidebar', nurPc: true },
  { id: 'seitenfenster', area: 'bedienen', name: 'Seitenfenster rechts', text: 'Ein Fenster mit vier Reitern: Vorschau, Änderungen, Analyse und Hintergrund. Terminal, Dateien und Web kommen dazu, wenn du sie über „Mehr“ (drei Punkte oben) öffnest.', kuerzel: 'sidePanel', ausprobieren: 'act:side', nurPc: true },
  { id: 'projekt-ordner', area: 'bedienen', name: 'Mehrere Ordner in einem Projekt', text: 'Im ersten Ordner baut Forge, jeden weiteren darf es nur lesen oder auch ändern – wie du es einstellst. Braucht Forge einen fremden Ordner, fragt es, statt aufzugeben.', stichworte: 'ordner projekt rechte lesen ändern hinzufügen außerhalb', ausprobieren: 'act:project', nurPc: true },
  { id: 'dateibaum', area: 'bedienen', name: 'Dateien des Projekts ansehen', text: 'Ein Klick auf den Projektnamen oben oder auf den Ordner im Seitenfenster klappt die Dateien auf. Ein Klick auf eine Datei zeigt sie.', kuerzel: 'tree', ausprobieren: 'act:tree', nurPc: true },
  { id: 'panels', area: 'bedienen', name: 'Panels: Dateien, Terminal, Web', text: 'Rechts: gelesene und geänderte Dateien, die Ausgaben der Werkzeuge und die letzten Web-Suchen.', kuerzel: 'filesPanel', ausprobieren: 'act:panel-files', stichworte: 'terminal web ausgaben', nurPc: true },
  { id: 'modus', area: 'bedienen', name: 'Modus wechseln', text: 'Auto, Nachfragen, Nur Befehle fragen oder Plan – bestimmt, wann Forge vor einer Änderung fragt. Gilt ab der nächsten Nachricht.', kuerzel: 'cycleMode', ausprobieren: 'act:mode:plan', stichworte: 'auto manuell plan freigabe' },
  { id: 'sprechen', area: 'bedienen', name: 'Sprechen statt tippen', text: 'Das Mikrofon neben „Senden“ schreibt auf, was du sagst: Der Text steht danach im Eingabefeld, abschicken musst du selbst. Läuft ganz auf deinem PC, die Stimme verlässt ihn nie. Beim ersten Mal lädt Forge die Spracherkennung (rund 683 MB).', kuerzel: 'sprechen', ausprobieren: 'set:feld:block:sprechModell', stichworte: 'mikrofon diktieren diktat stimme spracheingabe aufnahme', nurPc: true },
  { id: 'zoom', area: 'bedienen', name: 'Zoom und weniger Abstand', text: 'Strg +, Strg − und Strg 0 oder Strg und das Mausrad ändern die Größe; „Weniger Abstand“ zeigt mehr auf einmal.', tasten: 'Strg +', kuerzel: 'compact', ausprobieren: 'act:compact', nurPc: true },
  { id: 'slash', area: 'bedienen', name: 'Schnellbefehle mit „/“', text: '„/“ am Anfang des Eingabefelds öffnet das Menü der Schnellbefehle; Tab vervollständigt.', tasten: '/', stichworte: 'slash befehle', nurPc: true },
  { id: 'cmd-plan', area: 'bedienen', name: '/plan – nur planen', text: 'Forge plant die Aufgabe nur, ohne etwas zu ändern (Modus Plan für eine Nachricht). Danach kannst du den Plan umsetzen.', tasten: '/plan <Aufgabe>', nurPc: true },
  { id: 'cmd-init', area: 'bedienen', name: '/init – Projektregeln anlegen', text: 'Erstellt einen Vorschlag für die FORGE.md des Projekts (Prüfbefehl, Aufbau, Regeln). Gespeichert wird erst, wenn du ihn freigibst.', tasten: '/init', nurPc: true },
  { id: 'cmd-vorlage', area: 'bedienen', name: '/vorlage – gespeicherte Aufträge', text: 'Fügt eine Vorlage ein; Platzhalter wie {datei}, {projekt} und {datum} füllt Forge selbst. Ohne Namen: Liste.', tasten: '/vorlage <name>', ausprobieren: 'set:feld:block:vorlagen', nurPc: true },
  { id: 'cmd-modell', area: 'bedienen', name: '/modell – Modell wechseln', text: 'Wechselt das Modell für diesen Chat. Auch über die Modell-Auswahl.', tasten: '/modell <name>', nurPc: true },
  { id: 'cmd-lernen', area: 'bedienen', name: '/lernen – aus Dateien lernen', text: 'Forge liest Dateien oder einen Ordner und merkt sich das Wichtigste. Ohne Pfad öffnet sich ein Datei-Dialog.', tasten: '/lernen <pfad>', nurPc: true },
  { id: 'cmd-pruefen', area: 'bedienen', name: '/prüfen – Prüfbefehl ausführen', text: 'Führt den Prüfbefehl des Projekts (z. B. Tests) sofort aus, ohne einen Auftrag zu starten. Gleich: /verify.', tasten: '/pruefen', ausprobieren: 'act:verify', nurPc: true },
  { id: 'cmd-compact', area: 'bedienen', name: '/compact – Verlauf zusammenfassen', text: 'Macht im Gedächtnis des Modells Platz: alte Werkzeug-Ausgaben entfernen oder den Verlauf zusammenfassen. Gleich: /komprimieren.', tasten: '/compact', ausprobieren: 'act:compress-drop', stichworte: 'kontext komprimieren', nurPc: true },
  { id: 'cmd-weitere', area: 'bedienen', name: 'Weitere Schnellbefehle', text: '/export speichert den Chat als Markdown, /denken stellt das Nachdenken ein, /skill lädt einen Skill, /stichwörter zeigt, was Forge in einer Nachricht ausführt.', tasten: '/export', ausprobieren: 'act:keywords', nurPc: true },
  { id: 'stichwoerter', area: 'bedienen', name: 'Stichwörter in der Nachricht', text: 'Was du meinst, versteht das Modell selbst. Forge führt nur aus, was eine feste Schreibweise hat: „Prüfbefehl: …“ in einer eigenen Zeile, #Quelle, github:name/repo und deine eigenen Stichwörter. Sie werden beim Tippen hinterlegt.', ausprobieren: 'act:keywords', nurPc: true },

  // ---- Chat ----
  { id: 'steuern', area: 'chat', name: 'Steuern während des Auftrags', text: 'Schreib einfach weiter, während Forge arbeitet: Es bringt den laufenden Schritt zu Ende, antwortet dann kurz und macht weiter, ein Wunsch kommt gleich mit dazu. Abgebrochen wird dafür nichts. Alt Enter reiht die Nachricht für danach ein.', tasten: 'Enter / Alt Enter', stichworte: 'warteschlange einreihen zwischendurch antworten' },
  { id: 'jetzt-senden', area: 'chat', name: '„Jetzt senden“ während des Auftrags', text: 'Der Pfeil an einer wartenden oder eingereihten Nachricht gibt sie sofort in den laufenden Auftrag. Der läuft weiter, unterbrochen wird nur, was das Modell gerade denkt oder schreibt. Läuft ein Werkzeug, geht sie direkt danach hinein.', tasten: 'Umschalt Strg Enter', stichworte: 'sofort unterbrechen einspeisen steuern' },
  { id: 'rueckfrage', area: 'chat', name: 'Rückfragen-Karte', text: 'Ist eine Aufgabe mehrdeutig, fragt Forge mit Antwort-Möglichkeiten. Ankreuzen, mit 1–4 wählen oder unter „Sonstiges“ selbst schreiben.', stichworte: 'frage auswahl ask' },
  { id: 'lesebestaetigung', area: 'chat', name: 'Lesebestätigung', text: 'Fährst du über deine Nachricht, steht darunter: Uhr = gesendet, Haken = von Forge gelesen. „Nicht zugestellt“ bleibt immer sichtbar, mit Knopf „Neu senden“.', stichworte: 'haken gelesen uhr' },
  { id: 'weiter', area: 'chat', name: 'Knopf „Weitermachen“', text: 'Endet ein Auftrag vor dem Ziel (z. B. Rundenlimit oder Abbruch), sagt Forge warum und bietet „Weitermachen“ an.', stichworte: 'fortsetzen nicht abgeschlossen' },
  { id: 'abbrechen', area: 'chat', name: 'Auftrag stoppen', text: 'Stoppt den laufenden Auftrag dieses Chats (wie der Stopp-Knopf am Eingabefeld).', kuerzel: 'abortRun', stichworte: 'stop abbrechen' },
  { id: 'plan-umsetzen', area: 'chat', name: 'Plan → Umsetzen', text: 'Nach einem Plan erscheint eine Karte: „Umsetzen“ macht aus den Schritten eine Todo-Liste und legt los, „Ändern“ lässt dich den Plan anpassen.', stichworte: 'plan todo', nurPc: true },
  { id: 'zurueckspulen', area: 'chat', name: 'Zurückspulen', text: 'Knopf an deiner Nachricht: setzt Chat und geänderte Dateien auf den Stand vor dieser Nachricht zurück – mit Vorschau, auf Wunsch mit Kopie.', stichworte: 'rückgängig rewind', nurPc: true },
  { id: 'hunks', area: 'chat', name: 'Änderungen blockweise annehmen', text: 'Hat eine Änderung mehrere Blöcke, kannst du in der Freigabe-Karte einzelne abwählen. Im Panel „Änderungen“ lässt sich alles rückgängig machen.', kuerzel: 'changesPanel', ausprobieren: 'act:panel-changes', stichworte: 'hunks diff rückgängig', nurPc: true },
  { id: 'codebloecke', area: 'chat', name: 'Code-Blöcke', text: 'Mit Sprache, Zeilennummern und Kopieren-Knopf; Pfade sind klickbar (Vorschau, Strg und Klick öffnet im eigenen Editor). Alles wird zeichengenau angezeigt.', stichworte: 'kopieren editor', nurPc: true },
  { id: 'live-code', area: 'chat', name: 'Live-Code-Block', text: 'Was Forge gerade ausführt oder schreibt, erscheint live als Code-Block mit Zeilenumbrüchen. Lange Blöcke sind eingeklappt – Klick zeigt alles.' },
  { id: 'dateien-ziehen', area: 'chat', name: 'Dateien ziehen und einfügen', text: 'Textdateien ins Fenster ziehen oder mit Strg V einfügen hängt sie an. Mit „@“ im Eingabefeld hängst du eine Datei aus dem Projekt an.', tasten: '@', stichworte: 'drag drop anhang', nurPc: true },
  { id: 'html-vorschau', area: 'chat', name: 'Vorschau', text: 'Zeigt die Webseite, die Forge baut, wie sie wirklich ist, und lädt nach Änderungen neu. Unten die Zeitleiste: ziehen zeigt frühere Stände, „Ab hier weiter“ holt einen zurück.', ausprobieren: 'act:panel-preview', stichworte: 'vorschau webseite html browser server zeitleiste', nurPc: true },
  { id: 'zeigen', area: 'chat', name: 'Zeigen und ändern', text: 'In der Vorschau auf den Pfeil und dann auf eine Stelle der Seite klicken oder einen Bereich ziehen, dazuschreiben, was sich ändern soll. Mehrere Notizen lassen sich sammeln und zusammen senden.', kuerzel: 'zeigen', stichworte: 'notiz kommentar markieren webseite ändern pfeil', nurPc: true },
  { id: 'anheften', area: 'chat', name: 'Anheften, Archivieren, Rückgängig', text: 'Das Neueste steht oben; Chats und Projekte lassen sich anheften, Chats ins Archiv legen (auch in der App). Gelöschte Chats holt „Rückgängig“ gleich zurück, am PC „Alle Befehle“ noch 30 Tage lang. Gelerntes Wissen bleibt immer erhalten.', stichworte: 'archiv löschen papierkorb gelöschte chats wiederherstellen' },
  { id: 'titel', area: 'chat', name: 'Automatische Titel', text: 'Ein neuer Chat bekommt einen Titel aus deiner Nachricht, gleich danach einen passenderen vom Modell; geht es später um etwas anderes, wird er einmal angepasst. Selbst umbenannte Chats bleiben. Rechtsklick auf den Chat: „Titel neu finden“.', stichworte: 'umbenennen name modell titel neu finden' },
  { id: 'export', area: 'chat', name: 'Chat exportieren', text: 'Speichert den Chat als Markdown-Datei (ohne rohe Werkzeug-Ausgaben).', tasten: '/export', ausprobieren: 'act:export', nurPc: true },
  { id: 'vorlagen', area: 'chat', name: 'Vorlagen', text: 'Häufige Aufträge speichern und mit einem Klick am Eingabefeld, über die Palette oder mit /vorlage einfügen.', ausprobieren: 'set:feld:block:vorlagen', nurPc: true },

  // ---- Agent & Qualität ----
  { id: 'fertig', area: 'agent', name: 'Ende eines Auftrags', text: 'Das Modell entscheidet, wann es fertig ist: Antwortet es, ohne noch etwas auszuführen, ist der Auftrag zu Ende. Forge prüft danach nur Tatsachen: Ist die Prüfung grün, sind Punkte der Liste offen? Offene Punkte stehen in der Endzeile.' },
  { id: 'compile-gate', area: 'agent', name: 'Compile-Gate', text: 'Nach jeder Änderung prüft Forge die Syntax, bei Headern auch die Dateien, die sie einbinden. Bleibt etwas rot, wird „Fertig“ abgelehnt; optional baut Forge am Ende mit Linken.', ausprobieren: 'set:feld:agent.syntaxCheck', stichworte: 'syntax kompilieren build' },
  { id: 'pruefer', area: 'agent', name: 'Unabhängiger Prüfer', text: 'Ein zweiter Prüfer schreibt eigene Tests, ohne den Code des Entwicklers zu sehen, und führt sie wirklich aus. Start mit dem Knopf „Unabhängig prüfen“.', ausprobieren: 'set:feld:agent.autoPruefer', stichworte: 'blind tester schiedsrichter vertrauen' },
  { id: 'kritiker', area: 'agent', name: 'Kritiker-Runde', text: 'Vor „Fertig“ liest das Modell alle Änderungen noch einmal wie ein Reviewer: alles erledigt, Randfälle, nichts versehentlich gelöscht?', ausprobieren: 'set:feld:agent.criticReview', stichworte: 'review' },
  { id: 'schleife', area: 'agent', name: 'Schleifen-Bremse', text: 'Wiederholt das Modell denselben Schritt mit demselben Ergebnis, bekommt es einen Hinweis; danach hält Forge an und fragt dich, wie es weitergeht.', stichworte: 'schleife wiederholung loop' },
  { id: 'freigaben', area: 'agent', name: 'Freigaben', text: 'Je nach Modus fragt Forge vor Änderungen und Befehlen. „Immer erlauben“ merkt sich ein Befehlsmuster für dieses Projekt (Liste unter Einstellungen → Verhalten).', ausprobieren: 'set:feld:block:freigaben', stichworte: 'erlauben berechtigung' },
  { id: 'terminal', area: 'agent', name: 'Terminal', text: 'Die Ausgabe aller Befehle eines Auftrags in einem Reiter, zum Suchen und Kopieren.', kuerzel: 'terminalPanel', ausprobieren: 'act:panel-terminal', nurPc: true },
  { id: 'hintergrund', area: 'agent', name: 'Hintergrund', text: 'Starte einen Auftrag gleich nebenher (Strg Enter), schieb den laufenden dorthin oder nur einen langen Befehl. Der Reiter zeigt alles aus allen Chats, dort holst du es zurück oder stoppst es. Dein Chat hat immer Vorrang.', ausprobieren: 'act:panel-bg', stichworte: 'server prozess bg nebenher' },
  { id: 'hooks', area: 'agent', name: 'Hooks', text: 'In forge.json kannst du Befehle eintragen, die nach einer Änderung, vor einem Befehl oder am Ende laufen (z. B. Formatieren) – erst nach deiner Freigabe.', ausprobieren: 'set:feld:agent.hooks', nurPc: true },
  { id: 'regeln', area: 'agent', name: 'Regeln: FORGE.md, CLAUDE.md, AGENTS.md', text: 'Forge liest eine globale FORGE.md, die FORGE.md des Projekts und vorhandene CLAUDE.md/AGENTS.md und hält sich daran.', ausprobieren: 'act:memory', stichworte: 'projektgedächtnis' },
  { id: 'lernen', area: 'agent', name: 'Lernen und Gedächtnis', text: 'Forge hält nach jedem Auftrag mit Änderungen fest, was gebaut wurde, und lernt auf Wunsch aus Dateien. Ein neuer Chat bekommt eine kurze Übersicht; mit „Weiterbauen“ auf der Seite „Gedächtnis“ knüpfst du an eine Arbeit an.', tasten: '/lernen', ausprobieren: 'act:memory', stichworte: 'memory wissen galaxie' },
  { id: 'etappen', area: 'agent', name: 'Etappen', text: 'Große Aufgaben teilt Forge in Teilschritte; die Etappen laufen im selben Verlauf weiter (nichts wird neu eingelesen).', ausprobieren: 'set:feld:agent.stages' },

  // ---- Engine & Kontext ----
  { id: 'kontext-ring', area: 'engine', name: 'Kontext-Ring', text: 'Der Ring am Eingabefeld zeigt, wie voll das Gedächtnis des Modells ist. Klick öffnet den Kontext-Dialog mit Cache-Werten je Runde.', stichworte: 'kontext voll tokens', nurPc: true },
  { id: 'kompression', area: 'engine', name: 'Verlauf zusammenfassen', text: 'Wird der Kontext voll, kürzt Forge alte Werkzeug-Ausgaben oder fasst den Verlauf zusammen. Ab wann, stellst du unter Einstellungen → Modell ein.', tasten: '/compact', ausprobieren: 'act:compress-drop', stichworte: 'kompression komprimieren', nurPc: true },
  { id: 'vorwaermen', area: 'engine', name: 'Verlauf vorab einlesen', text: 'Sobald du zu tippen beginnst, liest das Modell Systemtext, Werkzeuge und Verlauf schon ein – die erste Antwort kommt schneller. Nur anklicken und lesen löst nichts aus.', ausprobieren: 'act:prewarm', stichworte: 'cache kv vorwärmen' },
  { id: 'wartezeile', area: 'engine', name: 'Ehrliche Wartezeile', text: 'Vor der ersten Antwort sagt Forge, worauf gewartet wird: Prüfer, Lernen, Vorbereitung, Laden des Modells oder ein anderer Auftrag. Zahlen, Gründe und Dauer stehen im Hilfetext der Zeile. Was noch einmal gelesen wird, steht in der Signalfarbe da.', stichworte: 'warten dauert lange phasen noch einmal einlesen' },
  { id: 'vorrang', area: 'engine', name: 'Dein Auftrag hat Vorrang', text: 'Startest du einen Auftrag, brechen Lernen und vorab Einlesen sofort ab (Lernen wird nachgeholt). Rechnet gerade der Prüfer, fragt Forge „Prüfung pausieren und weiterarbeiten?“.', stichworte: 'vorziehen pausieren prüfer' },
  { id: 'warmhalten', area: 'engine', name: 'Modell geladen halten', text: 'Auf Wunsch hält Forge das Modell geladen, solange Forge offen ist (alle 25 Minuten eine winzige Anfrage). Kostet dauerhaft Grafikspeicher, deshalb Standard aus.', ausprobieren: 'set:feld:agent.keepWarm', stichworte: 'ttl entladen vram warm halten' },
  { id: 'sparsam-lesen', area: 'engine', name: 'Sparsames Lesen', text: 'Dateiteile, die unverändert im Verlauf stehen, liest Forge nicht noch einmal; nach einer Änderung zeigt es die neuen Zeilen gleich mit.', stichworte: 'read lesen' },
  { id: 'cache-anzeige', area: 'engine', name: 'Ehrliche Cache-Anzeige', text: 'Forge sagt, wie viel aus dem Zwischenspeicher kommt und warum etwas neu eingelesen werden muss.', stichworte: 'cache prozent wartezeit' },
  { id: 'engine-test', area: 'engine', name: 'Engine-Selbsttest', text: 'Einmal je Modellstart prüft Forge die Chat-Vorlage des Modells mit erfundenen Nachrichten. Das Ergebnis steht im Doktor.', ausprobieren: 'act:doctor', stichworte: 'template vorlage', nurPc: true },
  { id: 'doktor', area: 'engine', name: 'Forge-Doktor', text: 'Prüft Werkzeuge, Modell-Server, Dienste und System und zeigt eine Ampel mit „Was tun?“ je Punkt.', ausprobieren: 'act:doctor', stichworte: 'diagnose hilfe ampel', nurPc: true },
  { id: 'verwaist', area: 'engine', name: 'Verwaister Modell-Server', text: 'Läuft noch ein alter llama-server ohne llama-swap, zeigt Forge einen Hinweis und beendet nach Rückfrage genau diesen einen Prozess.', ausprobieren: 'act:doctor', nurPc: true },
  { id: 'igpu', area: 'engine', name: 'Sparsame Grafik (iGPU)', text: 'Forge zeichnet die Oberfläche auf der Prozessor-Grafik, damit die große Grafikkarte frei fürs Modell bleibt.', ausprobieren: 'set:feld:ui.grafikSchonen', nurPc: true },
  { id: 'ein-server', area: 'engine', name: 'Nur ein Modell-Server', text: 'Forge startet nie einen zweiten Modell-Server. Starten und Stoppen über „Alle Befehle“ oder den Infobereich. Stimmt etwas nicht, steht unten links eine Zeile dazu.', ausprobieren: 'set:feld:block:server', stichworte: 'llama-swap starten', nurPc: true },

  // ---- System ----
  { id: 'updates', area: 'system', name: 'Auto-Update', text: 'Forge fragt kurz nach dem Start und jede Stunde bei GitHub nach einer neuen Version, lädt sie auf Klick, prüft die Prüfsumme und startet neu. Ohne Schlüssel, sobald Forge dort öffentlich ist. Über dich geht nichts hinaus; ein Schalter stellt die Suche ab.', ausprobieren: 'set:feld:block:updates', stichworte: 'aktualisieren token' },
  { id: 'neuigkeiten', area: 'system', name: 'Neuigkeiten', text: 'Zeigt, was die letzten Updates gebracht haben, mit Suche in den älteren. Nach einem Update geht das Fenster einmal von selbst auf; das lässt sich abschalten.', ausprobieren: 'act:news', stichworte: 'changelog was ist neu' },
  { id: 'tray', area: 'system', name: 'Symbol im Infobereich', text: 'Zeigt Server und laufenden Auftrag; auf Wunsch schließt das Fenster dorthin statt Forge zu beenden.', ausprobieren: 'set:feld:ui.trayIcon', stichworte: 'tray', nurPc: true },
  { id: 'taskleiste', area: 'system', name: 'Taskleiste', text: 'Fortschrittsbalken während eines Auftrags und ein Abzeichen, wenn Forge auf eine Freigabe wartet.', ausprobieren: 'set:feld:ui.taskbarProgress', nurPc: true },
  { id: 'open-with', area: 'system', name: '„Mit Forge öffnen“', text: 'Trägt Forge ins Kontextmenü für Ordner im Datei-Explorer bzw. Dateimanager ein (Standard aus).', ausprobieren: 'set:feld:block:oeffnenMit', nurPc: true },
  { id: 'ton', area: 'system', name: 'Ton und Benachrichtigung', text: 'Benachrichtigung, wenn ein Auftrag endet oder fragt, und auf Wunsch ein leiser Ton – nur wenn das Fenster nicht im Vordergrund ist.', ausprobieren: 'set:feld:ui.doneSound', nurPc: true },
  { id: 'sicherung', area: 'system', name: 'Datensicherung', text: 'Chats, Wissen, Einstellungen (ohne Token), Vorlagen und Freigaben als .zip sichern und wieder einspielen; optional wöchentlich automatisch.', ausprobieren: 'set:feld:block:sicherung', nurPc: true },
  { id: 'absturz', area: 'system', name: 'Nach Absturz fortsetzen', text: 'Wurde Forge während eines Auftrags beendet, bietet es beim nächsten Start „Weitermachen“ im Chat an.', stichworte: 'abgestürzt' },
  { id: 'wach', area: 'system', name: 'Computer wach halten', text: 'Verhindert den Ruhezustand, solange Forge läuft.', ausprobieren: 'act:awake', nurPc: true },
  { id: 'nutzung', area: 'system', name: 'Analyse', text: 'Was das Modell neu lesen musste und warum, wo die Zeit blieb, wie voll der Kontext ist und wie viele Token es waren: für einen Auftrag, einen Chat oder insgesamt. Alles lokal gezählt, als Text oder Tabelle zum Mitnehmen.', ausprobieren: 'act:usage' },

  // ---- Android-App ----
  { id: 'fernzugriff', area: 'app', name: 'Zugriff vom Handy', text: 'Die Android-App steuert Forge vom Handy: Chats lesen, Aufträge schicken, Freigaben erteilen. Nur im Heimnetz oder über das FRITZ!Box-VPN, mit Token; Standard aus. Einmal gekoppelt, findet das Handy den PC von selbst wieder.', ausprobieren: 'set:feld:block:handy', stichworte: 'fernzugriff handy android koppeln qr finden heimnetz verbinden' },
  { id: 'koppeln', area: 'app', name: 'Handy koppeln', text: '„Zugriff vom Handy“ am PC einschalten, in der App den gefundenen PC antippen, die Zahl vergleichen, am PC erlauben und am Handy auf „Stimmt“ tippen. Geht das nicht, den QR-Code in den Einstellungen unter „System“ scannen. Das ist nur einmal nötig.', ausprobieren: 'set:feld:block:handyMehr' },
  { id: 'app-steuern', area: 'app', name: 'Steuern, Rückfragen, Freigaben am Handy', text: 'Auch in der App: während des Laufs Nachrichten einspeisen, Rückfragen beantworten, Freigaben erteilen und mit „Weitermachen“ fortsetzen – mit Benachrichtigung.', nurApp: true },
  { id: 'app-wischen', area: 'app', name: 'Wischen am Handy', text: 'Im Chat nach rechts geht es zurück zur Liste, zwischen den Seiten nach links und rechts. Eine Chatzeile kurz nach rechts heftet an, weit nach rechts archiviert. Unten die Pille gedrückt halten und schieben.', nurApp: true },
  { id: 'app-fotos', area: 'app', name: 'Fotos am Handy', text: '„+“ und „Fotos“ zeigt deine neuesten Bilder direkt unter dem Eingabefeld. Sie gehen erst beim Senden zu deinem PC.', nurApp: true },
  { id: 'app-vorschau', area: 'app', name: 'Webseite am Handy bedienen', text: 'Der Blatt-Knopf im Chat zeigt die Seite, die Forge baut, und du bedienst sie wie jede andere: tippen, wischen, schreiben. Sie läuft auf deinem PC, dein Handy zeigt ihr Bild. Nur über die Verbindung der App, kein weiterer Zugang.', nurApp: true, stichworte: 'vorschau seite browser tippen' },
  { id: 'app-regeln', area: 'app', name: 'Regeln und Prüfbefehl am Handy', text: 'Unter Gedächtnis liest und änderst du deine Regeln, überall und je Projekt, mit „Rückgängig“. Dort steht auch, womit Forge ein Projekt prüft.', nurApp: true },
  { id: 'app-aussehen', area: 'app', name: 'Aussehen am Handy', text: 'Hell oder dunkel, Farbe und Schriftgröße stellst du in der App ein. Das gilt nur für dieses Handy.', nurApp: true },
  { id: 'app-update', area: 'app', name: 'App-Update', text: 'Die App sucht selbst bei GitHub nach Updates und installiert sie nach deiner Bestätigung, auch ohne PC. Ohne Schlüssel, sobald Forge dort öffentlich ist. Bis dahin schickt der PC deinen Zugang auf Klick an das gekoppelte Handy.', nurApp: true },

  // ---- Einstellungen ----
  { id: 'set-allgemein', area: 'einstellungen', name: 'Allgemein', text: 'Neue Chats, Benachrichtigungen, Fenster, Tastenkürzel und Vorlagen.', ausprobieren: 'set:allgemein', nurPc: true },
  { id: 'set-modell', area: 'einstellungen', name: 'Modell', text: 'Modell und Server, wie viel nachgedacht wird, Kontextgrenzen und Zwischenspeicher.', ausprobieren: 'set:modell', nurPc: true },
  { id: 'set-verhalten', area: 'einstellungen', name: 'Verhalten', text: 'Prüfen, gegenlesen, in einer Kopie arbeiten, Grenzen, Freigaben und Stichwörter.', ausprobieren: 'set:verhalten', nurPc: true },
  { id: 'set-aussehen', area: 'einstellungen', name: 'Aussehen', text: 'Hell und dunkel, Signalfarbe, Schriftgröße und was angezeigt wird.', ausprobieren: 'set:aussehen', nurPc: true },
  { id: 'set-wissen', area: 'einstellungen', name: 'Wissen & Werkzeuge', text: 'Lernen, Nachschlagen, Internet, GitHub und MCP-Server.', ausprobieren: 'set:wissen', nurPc: true },
  { id: 'set-system', area: 'einstellungen', name: 'System', text: 'Zugriff vom Handy, Updates, Sicherung und Datenordner.', ausprobieren: 'set:system', nurPc: true },
]

/** Fuer die Suche: klein, Umlaute als ae/oe/ue/ss. */
function fold(s: string): string {
  return s.toLocaleLowerCase('de-DE').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
}

/** Funktionen durchsuchen (alle Woerter muessen in Name, Text, Bereich, Tasten oder Stichworten vorkommen). */
export function filterFeatures(list: readonly Feature[], query: string): Feature[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return [...list]
  const areaTitle = new Map(FEATURE_AREAS.map((a) => [a.id, a.title]))
  return list.filter((f) => {
    const hay = fold(`${f.name} ${f.text} ${areaTitle.get(f.area) ?? ''} ${f.tasten ?? ''} ${f.stichworte ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}

/** Nach Bereichen gruppieren (Reihenfolge FEATURE_AREAS, leere Bereiche fallen weg). */
export function groupFeatures(list: readonly Feature[]): { area: (typeof FEATURE_AREAS)[number]; items: Feature[] }[] {
  return FEATURE_AREAS.map((area) => ({ area, items: list.filter((f) => f.area === area.id) })).filter((g) => g.items.length > 0)
}
