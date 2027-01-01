// Welle 74: Alle Einstellungen als EINE Liste - Seiten, Suche, Zurücksetzen und der Test "keine Einstellung ist verschwunden" lesen sie.
// hilfe = ein kurzer Satz, immer sichtbar. mehr = der Rest, erst nach einem Klick auf "Mehr".
import { hostPlatform, isWindows } from '../../../../core/platform'
import type { SettingsTab } from '../../state/store'
import { ALTE_NAMEN } from './altnamen'

export type SeitenId = 'allgemein' | 'modell' | 'verhalten' | 'aussehen' | 'wissen' | 'system'
interface Basis { key: string; name: string; hilfe: string; mehr?: string; /** weitere Woerter fuer die Suche */ suche?: string; nur?: 'win32' | 'linux'; /** Wert, solange nichts gespeichert ist */ sonst?: unknown; /** wirkt nur, wenn dieser Schalter an ist */ braucht?: string }
export interface SchalterFeld extends Basis { art: 'schalter' }
export interface ZahlFeld extends Basis { art: 'zahl'; min: number; max: number; schritt?: number; einheit?: string; /** Text im leeren Feld; leer = kein eigener Wert */ leer?: string }
export interface TextFeld extends Basis { art: 'text'; platzhalter?: string; geheim?: boolean; liste?: 'modelle'; max?: number; /** leer geht nicht */ pflicht?: boolean; /** http(s)-Adresse; ohne http:// davor setzt Forge es selbst */ adresse?: boolean; /** leer = Eintrag weglassen */ leerWeg?: boolean }
export interface WahlFeld extends Basis { art: 'wahl'; werte: readonly { v: string; t: string }[]; /** Denkstufen: angeboten wird, was das Modell für neue Chats kennt; werte gelten nur, solange das unbekannt ist */ stufen?: boolean }
/** Eigener Abschnitt mit mehr als einem Bedienelement; keys = welche Einstellungen er bedient. */
export interface BlockFeld { art: 'block'; block: BlockId; name: string; hilfe: string; mehr?: string; suche?: string; keys: readonly string[]; nur?: 'win32' | 'linux' }
export type BlockId =
  | 'melden' | 'ton' | 'oeffnenMit' | 'tasten' | 'vorlagen' | 'verbindung' | 'server' | 'pruefbefehl' | 'pruefer' | 'freigaben' | 'hooks' | 'stichwoerter'
  | 'farben' | 'zoom' | 'gedaechtnis' | 'suchprobe' | 'lernen' | 'mcp' | 'handy' | 'handyMehr' | 'updateSuche' | 'neuigkeiten' | 'updates' | 'sicherung' | 'daten' | 'sprechMikro' | 'sprechModell'
export type Feld = SchalterFeld | ZahlFeld | TextFeld | WahlFeld | BlockFeld
export interface Abschnitt { id: string; titel: string; felder: readonly Feld[] }
export interface Seite { id: SeitenId; titel: string; oben: readonly Abschnitt[]; erweitert: readonly Abschnitt[]; /** Zeile neben "Öffnen" */ dahinter: string }

const WIN = isWindows()
const OS = hostPlatform() === 'win32' ? 'Windows' : hostPlatform() === 'darwin' ? 'macOS' : 'Linux'
const sch = (key: string, name: string, hilfe: string, mehr?: string, o: Partial<SchalterFeld> = {}): SchalterFeld => ({ art: 'schalter', key, name, hilfe, ...(mehr ? { mehr } : {}), ...o })
const zahl = (key: string, name: string, hilfe: string, min: number, max: number, o: Partial<ZahlFeld> = {}): ZahlFeld => ({ art: 'zahl', key, name, hilfe, min, max, ...o })
const text = (key: string, name: string, hilfe: string, o: Partial<TextFeld> = {}): TextFeld => ({ art: 'text', key, name, hilfe, ...o })
const wahl = (key: string, name: string, hilfe: string, werte: [string, string][], o: Partial<WahlFeld> = {}): WahlFeld => ({ art: 'wahl', key, name, hilfe, werte: werte.map(([v, t]) => ({ v, t })), ...o })
const block = (b: BlockId, name: string, hilfe: string, keys: string[] = [], o: Partial<BlockFeld> = {}): BlockFeld => ({ art: 'block', block: b, name, hilfe, keys, ...o })

export const SEITEN: readonly Seite[] = [
  {
    id: 'allgemein', titel: 'Allgemein', dahinter: 'Sprechen, Fenster, Tastenkürzel, Vorlagen, Editor',
    oben: [
      { id: 'chats', titel: 'Chats', felder: [
        wahl('agent.defaultMode', 'Neue Chats starten in', 'Wie viel Forge ohne Rückfrage darf. Unter dem Eingabefeld lässt sich das je Auftrag umstellen.', [['auto', 'Auto'], ['accept_edits', 'Nur Befehle fragen'], ['manual', 'Nachfragen'], ['plan', 'Plan']], { suche: 'standardmodus modus erlaubnis manuell rückfrage berechtigung rechte' }),
        sch('ui.modelTitle', 'Chats automatisch benennen', 'Das Modell gibt jedem Chat einen kurzen, passenden Titel.', 'Er kommt mit der ersten Antwort. Vergisst das Modell ihn, fragt Forge gleich danach einmal kurz nach: etwa eine Sekunde, nichts wird neu gelesen. Bis dahin steht ein Titel aus deiner Nachricht da oder „Neuer Chat“. Selbst umbenannte Chats bleiben, wie sie sind. Umschalten gilt für neue Chats.', { suche: 'titel chat-titel vom modell name' }),
        sch('ui.autoProject', 'Neue Chats dem Projekt zuordnen', 'Nach dem Ordner des Chats. Passt kein Projekt, legt Forge eines an.', 'Auch Unterordner zählen. Aus: Chats in Ordnern ohne Projekt stehen unter „Ohne Projekt“. Jeder Chat lässt sich später verschieben.', { suche: 'projekt ordner zuordnen' }),
        sch('ui.keepDeletedChats', 'Gelöschte Chats 30 Tage aufheben', 'So lange holst du sie unter „Alle Befehle“ mit „Gelöschte Chats zurückholen“ zurück.', 'Gilt auch für Chats, die du am Handy oder mit einem Projekt löschst. Bis dahin liegen sie noch im Datenordner, brauchen dort Platz und kommen mit in die Sicherung. Aus: Ein gelöschter Chat ist nach 10 Sekunden endgültig weg.', { suche: 'papierkorb löschen gelöscht wiederherstellen zurückholen endgültig privat' })
      ] },
      { id: 'melden', titel: 'Bescheid sagen', felder: [
        sch('ui.notifications', 'Benachrichtigungen', 'Wenn ein Auftrag fertig ist oder Forge auf dich wartet und das Fenster nicht vorn ist.', undefined, { suche: 'meldung hinweis taskleiste blinken' }),
        sch('ui.notifyProgress', 'Zwischenstände melden', 'Zeigt, was Forge gerade tut, solange ein Auftrag läuft und das Fenster nicht vorn ist.', 'Es ist der kurze Satz, den das Modell zwischen seinen Schritten ohnehin schreibt, etwa „Ich lege die Dateien an“. Ohne Ton und ohne Blinken. Je Chat steht immer nur der neueste Stand da, höchstens alle 20 Sekunden ein neuer. Er verschwindet, sobald der Auftrag fertig ist, Forge auf dich wartet oder du Forge nach vorn holst. Wirkt nur, wenn „Benachrichtigungen“ an ist.', { suche: 'zwischenstand fortschritt stand mitteilung push status' }),
        block('melden', 'Meldung ausprobieren', `Prüft, ob ${OS} Meldungen von Forge anzeigt.`, [], { mehr: WIN ? 'Erscheint nichts, ist in Windows unter „Einstellungen, System, Benachrichtigungen“ Forge oder „Nicht stören“ der Grund.' : 'Erscheint nichts, ist in den Systemeinstellungen „Nicht stören“ an oder Forge stummgeschaltet.', suche: 'test-benachrichtigung' }),
        sch('ui.doneSound', 'Leiser Ton, wenn ein Auftrag fertig ist', 'Nur, wenn das Fenster nicht vorn ist. Steigend heißt fertig, fallend heißt offen oder Fehler.', undefined, { suche: 'klang zweiklang' }),
        block('ton', 'Ton anhören', 'Spielt den Ton einmal ab, in der Lautstärke deines Systems.')
      ] }
    ],
    erweitert: [
      { id: 'sprechen', titel: 'Sprechen', felder: [
        block('sprechMikro', 'Mikrofon', 'Womit Forge zuhört, wenn du am Eingabefeld auf das Mikrofon klickst.', [], { suche: 'sprechen diktieren diktat spracheingabe stimme aufnahme pegel headset', mehr: `„Ausprobieren“ zeigt, ob etwas ankommt. ${WIN ? 'Bleibt der Balken still, ist das Mikrofon in Windows unter „Datenschutz und Sicherheit“, „Mikrofon“ gesperrt oder stummgeschaltet.' : 'Bleibt der Balken still, ist das Mikrofon in den Systemeinstellungen stummgeschaltet oder ein anderes gewählt.'} Ans Mikrofon darf nur Forge selbst, nie eine Seite in der Vorschau.` }),
        block('sprechModell', 'Spracherkennung', 'Schreibt auf, was du sagst. Läuft auf dem Prozessor deines PCs.', [], { suche: 'sprechen diktieren spracherkennung modell parakeet whisper mikrofon laden löschen speicherplatz sprache deutsch englisch', mehr: 'Deutsch, Englisch und gemischte Sätze erkennt sie von selbst, eine Sprache musst du nicht wählen. Der Ton wird nie gespeichert und geht nie ins Internet; das Netz braucht Forge nur einmal zum Laden. Die Grafikkarte bleibt frei für das Modell. Nach fünf Minuten ohne Sprechen gibt Forge den Arbeitsspeicher wieder frei. Die Dateien liegen im Datenordner unter „sprache“ und gehören nicht zur Sicherung.' })
      ] },
      { id: 'fenster', titel: 'Fenster', felder: [
        sch('ui.rememberWindow', 'Fensterposition merken', 'Forge startet mit Größe und Platz vom letzten Mal.'),
        sch('ui.sidebarCollapsed', 'Linke Leiste eingefahren', 'Forge merkt sich den Zustand auch fürs nächste Mal. Strg B fährt sie ein und aus.', undefined, { suche: 'seitenleiste einklappen' }),
        sch('ui.middleClickScroll', 'Schnell scrollen mit dem Mausrad', 'Mausrad drücken und die Maus bewegen: je weiter weg, desto schneller.', `Ein Klick oder Esc beendet es. In Eingabefeldern passiert nichts${WIN ? '' : ' (dort fügt der Mittelklick den markierten Text ein)'}.`, { suche: 'mittelklick schnellscrollen' }),
        sch('ui.trayIcon', 'Symbol im Infobereich', WIN ? 'Zeigt Forge unten rechts neben der Uhr, mit dem Stand des Modell-Servers.' : 'Zeigt Forge in der Leiste des Systems, mit dem Stand des Modell-Servers.', `${WIN ? 'Manchmal hinter dem kleinen Pfeil. Rechtsklick' : 'Unter GNOME nur mit der Erweiterung „AppIndicator“. Das Menü'} zeigt: Fenster, Server starten oder stoppen, laufender Auftrag, Forge beenden.`, { suche: 'tray' }),
        sch('ui.closeToTray', 'Beim Schließen weiterlaufen', 'Das Kreuz versteckt nur das Fenster. Aufträge und Server arbeiten weiter.', 'Zurück geht es über das Symbol im Infobereich oder indem du Forge noch einmal startest. Ganz beenden: Rechtsklick auf das Symbol. Braucht das Symbol im Infobereich.', { suche: 'minimieren infobereich', braucht: 'ui.trayIcon' }),
        sch('ui.taskbarProgress', WIN ? 'Fortschritt in der Taskleiste' : 'Fortschritt am Programmsymbol', 'Ein Balken am Forge-Symbol, solange etwas läuft.', WIN ? 'Wartet Forge auf dich, wird der Balken gelb und ein Ausrufezeichen erscheint.' : 'Geht mit Docks, die das können (Ubuntu-Dock, Dash to Dock, KDE), und mit dem Startmenü-Eintrag von Forge.'),
        block('oeffnenMit', WIN ? '„Mit Forge öffnen“ im Explorer' : '„Mit Forge öffnen“ im Dateimanager', 'Ein Eintrag im Rechtsklick-Menü von Ordnern. Er öffnet den Ordner als neuen Chat.', ['ui.openWithForge'], { mehr: WIN ? 'In Windows 11 unter „Weitere Optionen anzeigen“. Gilt nur für deinen Benutzer, Ausschalten entfernt den Eintrag.' : 'Für Nautilus (unter „Skripte“), Dolphin und Nemo. Ausschalten entfernt den Eintrag.', suche: 'explorer dateimanager rechtsklick' }),
        text('ui.editorCommand', 'Dateien öffnen mit', 'Programm für „Im Editor öffnen“. Leer nimmt das Standardprogramm.', { platzhalter: 'Standardprogramm', suche: 'editor-befehl code notepad', mehr: `Name oder ganzer Pfad, Pfade mit Leerzeichen in Anführungszeichen, zum Beispiel ${WIN ? '"C:\\Program Files\\Notepad++\\notepad++.exe" -n{zeile} {datei}' : 'gedit +{zeile} {datei}'}. Platzhalter: {datei}, {zeile}, {ordner}. Forge startet das Programm direkt, ohne Eingabeaufforderung. Findet es den Editor nicht, öffnet das Standardprogramm; Programme und Skripte führt Forge dabei nie aus.` })
      ] },
      { id: 'tasten', titel: 'Tastenkürzel', felder: [block('tasten', 'Eigene Tasten', 'Auf die Tasten klicken und die neuen drücken. Esc bricht ab.', ['ui.shortcuts'], { suche: 'tasten strg kürzel hotkey belegung tastatur shortcut tastenkombination', mehr: 'Ohne Strg, Alt oder Win geht nur eine F-Taste. Fest belegt sind Zoom (Strg Plus, Minus, 0), Enter, Esc und die Textbearbeitung.' })] },
      { id: 'vorlagen', titel: 'Vorlagen', felder: [block('vorlagen', 'Gespeicherte Aufträge', 'Was du öfter brauchst, einmal speichern und über „+“ am Eingabefeld einfügen.', [], { suche: 'vorlage template platzhalter', mehr: 'Auch mit /vorlage und dem Namen. {datei} wird zur Datei in der Vorschau, {projekt} zum Projektordner, {datum} zum heutigen Tag. Andere Wörter in geschweiften Klammern markiert Forge zum Überschreiben.' })] }
    ]
  },
  {
    id: 'modell', titel: 'Modell', dahinter: 'Server, Kontextgrenzen, Zwischenspeicher',
    oben: [
      { id: 'modell', titel: 'Modell', felder: [
        text('model.model', 'Modell für neue Chats', 'Je Chat wählst du es unter dem Eingabefeld.', { liste: 'modelle', pflicht: true, suche: 'standardmodell qwen' }),
        sch('server.autoStart', 'Server bei Bedarf starten', 'Läuft kein Modell-Server, startet Forge ihn beim Senden.', 'Nie, wenn schon ein fremder Server läuft.', { suche: 'llama-swap automatisch leistung grafikspeicher' }),
        sch('server.loadOnStart', 'Modell beim Start laden', 'Der erste Auftrag beginnt dann ohne Wartezeit.', 'Belegt den Grafikspeicher schon ab dem Start von Forge. Nie, wenn ein anderer Modell-Server läuft. Startet den Server nur, wenn „Server bei Bedarf starten“ an ist.', { suche: 'vorladen' }),
        block('verbindung', 'Verbindung prüfen', 'Fragt den Server nach Modell und Kontextfenster.', [], { suche: 'testen probe' })
      ] },
      { id: 'denken', titel: 'Nachdenken', felder: [
        sch('agent.effortHints', 'Nachdenken anpassen', 'Nach Fehlern denkt das Modell länger nach.', 'Ist die Prüfung zweimal rot, denkt das Modell besonders gründlich. Wie schwer dein Auftrag ist, schätzt Forge nicht mehr aus deinen Worten. Wirkt nicht, wenn Nachdenken aus ist.', { suche: 'denkaufwand nach schwierigkeit' }),
        wahl('model.thinking', 'Wann nachdenken', 'Zu Beginn und beim Wechsel des Ansatzes reicht fast immer.', [['adaptive', 'Zu Beginn und nach Fehlern'], ['auto', 'Vor jedem Schritt'], ['off', 'Nie, am schnellsten']], { sonst: 'adaptive', suche: 'adaptiv denken', mehr: 'Lässt sich das Nachdenken bei einem Modell nicht abschalten, hält Forge es stattdessen kurz.' }),
        wahl('model.reasoningEffort', 'Wie viel nachdenken', 'Vorgabe für neue Chats. Je Chat stellst du es im Modell-Menü um.', [['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh']], { sonst: 'medium', stufen: true, suche: 'wie gründlich denk-aufwand denkstufe effort niedrig mittel hoch sehr hoch', mehr: 'Die Wörter kommen vom Modell und gehen genau so an das Modell. Angeboten wird, was das Modell für neue Chats kennt. Kennt ein anderes Modell die Stufe nicht, nimmt Forge dort die nächstliegende oder seine eigene Vorgabe.' })
      ] }
    ],
    erweitert: [
      { id: 'server', titel: 'Server', felder: [
        text('model.baseUrl', 'Adresse', 'Sicher ist http://127.0.0.1:8080, das ist der Server auf diesem PC.', { pflicht: true, adresse: true, suche: 'basis-url url', mehr: 'Bei einer fremden Adresse gehen Nachrichten und Dateiinhalte an diesen Server.' }),
        text('model.apiKey', 'Schlüssel', 'Der eigene Server erwartet hier „local“.', { suche: 'api-key passwort' }),
        text('server.exePath', WIN ? 'Pfad zu llama-swap.exe' : 'Pfad zu llama-swap', 'Das Programm, das die Modelle lädt. Leer nimmt den üblichen Ort.', { platzhalter: 'üblicher Ort', mehr: WIN ? 'Üblich ist der Ordner llama-swap in deinem Benutzerordner. Liegt dort nichts, sucht Forge das Programm einmal selbst und trägt es hier ein.' : 'Üblich ist ~/llama-swap/llama-swap, sonst llama-swap aus dem PATH. Ein Windows-Pfad aus gemeinsamen Einstellungen wird unter Linux übergangen.' }),
        text('server.configPath', 'Liste der Modelle', 'Die Datei, aus der der Server seine Modelle kennt. Leer nimmt den üblichen Ort.', { platzhalter: 'üblicher Ort', suche: 'llama-swap.yaml konfiguration', mehr: WIN ? 'Üblich ist config.yaml im Ordner llama-swap in deinem Benutzerordner. Aus dieser Datei kommen auch die Anzeigenamen.' : 'Üblich ist ~/llama-swap/config.yaml. Aus dieser Datei kommen auch die Anzeigenamen.' }),
        sch('server.stopOnExit', 'Server beim Beenden stoppen', 'Gibt den Grafikspeicher frei. Fremde Server rührt Forge nie an.'),
        block('server', 'Stand des Servers', 'Läuft er, was ist geladen, starten und stoppen.', [], { suche: 'starten stoppen status server startet nicht' })
      ] },
      { id: 'grenzen', titel: 'Kontext und Antwort', felder: [
        zahl('model.contextWindow', 'Kontextfenster', 'So viel hat das Modell gleichzeitig im Blick. 0 fragt den Server.', 0, 2_000_000, { schritt: 1024, einheit: 'Token', mehr: 'Nur ändern, wenn der Server es nicht meldet. Ohne Angabe gelten 77.824.' }),
        zahl('model.maxTokens', 'Längste Antwort', 'Samt Nachdenken. 32.768 passt fast immer.', 256, 1_000_000, { schritt: 256, einheit: 'Token', suche: 'max tokens' }),
        zahl('model.reasoningBudget', 'Höchstens nachdenken', 'Danach soll das Modell antworten. 0 überlässt es dem Server.', 0, 1_000_000, { schritt: 1024, einheit: 'Token', sonst: 0, suche: 'denk-budget' }),
        zahl('model.temperature', 'Zufall', '0 ist vorhersehbar, 2 sehr zufällig. Leer überlässt es dem Server.', 0, 2, { schritt: 0.1, leer: 'vom Server', suche: 'temperatur kreativität' }),
        zahl('agent.compressThresholdPct', 'Verlauf zusammenfassen ab', 'Leer: Forge fasst zusammen, sobald nur noch Platz fürs Nachdenken und die Antwort ist.', 10, 95, { einheit: '%', leer: 'von selbst', suche: 'kompression schwelle verdichten', mehr: 'Eine Zahl gilt als Prozent des Kontextfensters.' }),
        sch('agent.adaptiveThinking', 'Suchrunden kurz halten', 'Beim bloßen Nachsehen denkt das Modell nur knapp nach.', undefined, { sonst: true, suche: 'thinking-bremse' }),
        wahl('model.keepReasoning', 'Frühere Gedanken mitschicken', 'Erspart vielen Modellen das neue Einlesen.', [['auto', 'Automatisch'], ['on', 'Immer'], ['off', 'Nie']], { sonst: 'auto', suche: 'denktext verlauf', mehr: 'Automatisch: an bei jedem Modell, dessen Vorlage frühere Gedanken darstellt, und im Chat danach fest. Immer und Nie gelten sofort, der Verlauf wird dann einmal neu eingelesen.' }),
        wahl('model.family', 'Modellfamilie', 'Bestimmt, wie Forge dem Modell sagt, wie viel es nachdenken soll.', [['auto', 'Von selbst erkennen'], ['qwen3', 'Qwen 3'], ['qwen4', 'Qwen 4']], { sonst: 'auto', mehr: 'Nur für ein Qwen-Modell, das Forge nicht erkennt. Bei allen anderen Modellen „Von selbst erkennen“ lassen.' }),
        wahl('model.vision', 'Bilder verstehen', 'Nur dann nimmt Forge Bilder an und schickt sie mit.', [['auto', 'Von selbst erkennen'], ['on', 'Ja'], ['off', 'Nein']], { sonst: 'auto', suche: 'vision bild anhang mmproj' })
      ] },
      { id: 'tempo', titel: 'Tempo und Zwischenspeicher', felder: [
        sch('agent.prewarm', 'Beim Tippen vorbereiten', 'Der Verlauf wird schon eingelesen, während du schreibst.', 'Nur wenn der Server läuft und gerade nichts anderes rechnet. Startest du einen Auftrag, hört das Vorbereiten sofort auf. Nur Anschauen löst nichts aus.', { sonst: true, suche: 'kontext vorwärmen' }),
        sch('agent.keepWarm', 'Modell geladen halten', 'Alle 25 Minuten eine winzige Anfrage, damit der Server es nicht entlädt.', 'Das Modell belegt dann durchgehend Grafikspeicher, auch wenn du lange nichts schreibst.', { suche: 'warm halten' }),
        sch('agent.chatPromptFreeze', 'Anfang je Chat festhalten', 'Umschalten mitten im Chat kostet dann kein neues Einlesen.', 'Regeln, Werkzeuge und Prüfbefehl stehen am Anfang jeder Anfrage. Ändert sich dort ein Wort, müsste das Modell den ganzen Chat neu lesen. Mit dieser Einstellung kommt die Änderung als kurzer Hinweis mit deiner nächsten Nachricht.', { sonst: true, suche: 'prompt cache' }),
        sch('agent.chatSlots', 'Beim Chat-Wechsel sichern', 'Zurück im alten Chat muss dann nichts neu gelesen werden.', 'Wirkt nur, wenn der Server mit --slot-save-path läuft (der Doktor zeigt es). Gesichert werden die vier zuletzt benutzten Chats. Klappt das Zurückholen nicht, schaltet Forge es bis zum nächsten Start ab.', { sonst: true, suche: 'zwischenspeicher slot kv-cache' }),
        sch('agent.ramCacheDefault', 'Mit dem Speicher des Servers rechnen', 'Der Server hebt Chats auch im Arbeitsspeicher auf. Forge kürzt dann nicht vorsorglich.', 'Ohne Angabe sind das 8 GB. Aus: Forge nimmt an, dass es diesen Speicher nicht gibt, und kürzt bei Unsicherheit früher.', { sonst: true, suche: 'ram-cache cache-ram' }),
        sch('agent.directStyle', 'Knapp und direkt arbeiten', 'Das Modell lässt Floskeln, Belehrungen und Entschuldigungen weg.', undefined, { sonst: true, suche: 'arbeitsstil systemprompt' })
      ] }
    ]
  },
  {
    id: 'verhalten', titel: 'Verhalten', dahinter: 'Prüfbefehl, Tests, Grenzen, Freigaben, Stichwörter',
    oben: [
      { id: 'pruefen', titel: 'Prüfen', felder: [
        sch('agent.autoVerify', 'Nach Änderungen prüfen', 'Führt vor „Fertig“ den Prüfbefehl des Projekts aus. Bei Rot arbeitet Forge weiter.', undefined, { suche: 'auto-verify test' }),
        sch('agent.criticReview', 'Noch einmal gegenlesen', 'Vor „Fertig“ liest das Modell seine Änderungen gegen die Aufgabe, höchstens zweimal.', 'Es sucht Vergessenes, Randfälle, Platzhalter und versehentlich Gelöschtes.', { suche: 'kritiker-runde critic reviewer' }),
        sch('agent.autoPruefer', 'Zweite Prüfung durch ein frisches Gespräch', 'Nach großen Aufträgen, wenn du weg bist. Gründlicher, kostet einmal neu einlesen.', 'Ein zweites Gespräch schreibt Tests nur aus deiner Aufgabe, ohne den Code zu kennen. Ist etwas rot, wird entschieden: Code falsch, Test falsch oder unklar. Von selbst startet das erst nach drei Minuten ohne Eingabe und nur, wenn der Server deinen Chat sichern kann. Sonst startest du es selbst mit „prüf das unabhängig“.', { sonst: true, suche: 'unabhängiger prüfer' }),
        wahl('agent.profile', 'Wie viel prüfen', 'Schnell lässt die zweite Prüfung und das Nachschlagen bei Fehlern weg.', [['gruendlich', 'Standard'], ['schnell', 'Schnell']], { sonst: 'gruendlich', suche: 'wie gründlich qualitätsprofil profil normal', mehr: 'Gilt für alle Chats, in denen du nichts anderes gewählt hast. Je Chat gibt es auch „Gründlich“: gegenlesen nach jedem Auftrag und auch aus gelesenen Quellen lernen.' })
      ] },
      { id: 'sicher', titel: 'Sicherheitsnetz', felder: [
        sch('agent.sandbox', 'In einer Kopie arbeiten', 'Du übernimmst die Änderungen am Ende.', 'Nur in Projekten mit git. Forge arbeitet in einer eigenen Kopie mit deinem jetzigen Stand, dein Ordner bleibt so lange unberührt. „Übernehmen“ spielt alles ein, „Verwerfen“ löscht die Kopie. Befehle mit ganzen Pfaden in deinen Ordner umgehen die Kopie.', { suche: 'sandkasten worktree isoliert' }),
        sch('agent.backups', 'Dateien vor der Änderung sichern', 'Damit „Rückgängig“ alles wiederherstellt. Die letzten 20 Aufträge.', undefined, { suche: 'sicherungen backup' })
      ] },
      { id: 'waehrend', titel: 'Während Forge arbeitet', felder: [
        sch('agent.zwischenantwort', 'Zwischendurch antworten', 'Du schreibst, Forge antwortet kurz und arbeitet weiter.', 'Steckt ein Wunsch darin, kommt er in denselben Auftrag. Abgebrochen wird dafür nichts: Forge denkt und schreibt den laufenden Schritt zu Ende und antwortet danach. Schneller geht es mit „Jetzt senden“ an der Nachricht, das unterbricht den Gedanken. Aus heißt: Deine Nachricht kommt vor dem nächsten Schritt als Hinweis dazu.', { sonst: true, suche: 'steuern zwischenfrage dazwischen nachricht während auftrag unterbrechen' }),
        sch('agent.wachBeimAuftrag', 'Wach bleiben, solange Forge arbeitet', 'Der Computer schläft nicht mitten im Auftrag ein. Der Bildschirm darf ausgehen.', 'Wartet Forge nur noch auf deine Antwort, darf der Computer schlafen. Die Frage steht danach noch da. Ist der Zugriff vom Handy an und der Computer am Netz, bleibt er auch dann wach, damit du von unterwegs antworten kannst. Im Akkubetrieb bleibt er nur wach, solange wirklich gerechnet wird. „Computer wach halten“ in der Befehlsliste gilt unabhängig davon und lässt auch den Bildschirm an.', { sonst: true, suche: 'ruhezustand standby schlafen energiesparen akku wachhalten' })
      ] }
    ],
    erweitert: [
      { id: 'pruefbefehl', titel: 'Prüfbefehl', felder: [
        block('pruefbefehl', 'Prüfbefehl je Projekt', 'Baut und testet das Projekt. Er steht in der forge.json.', [], { suche: 'verify befehl forge.json', mehr: '„Erkennen“ sucht Vorschläge und führt nichts aus. „Ohne Prüfbefehl“ heißt: Forge prüft nur die Schreibweise der geänderten Dateien und fragt nicht mehr.' }),
        text('agent.verifyCommand', 'Prüfbefehl für alle Projekte', 'Hat Vorrang vor dem des Projekts. Leer nimmt den des Projekts.', { platzhalter: 'der des Projekts', leerWeg: true, suche: 'verify-override' }),
        zahl('agent.verifyTimeoutSec', 'Prüfen höchstens', 'Danach bricht Forge ab. Das zählt nicht als Fehler im Code.', 1, 86400, { einheit: 'Sek.', suche: 'zeitlimit timeout verify' }),
        sch('agent.tieredVerify', 'Erst das Schnelle prüfen', 'Typen und passende Tests zuerst, alles andere am Ende.', undefined, { sonst: true, suche: 'gestufte prüfung' }),
        sch('agent.finalBuild', 'Am Ende einmal ganz bauen', 'Findet auch Fehler beim Zusammenbauen, mit CMake oder make.', 'Dauert es länger als 60 Sekunden, wird es ausgelassen. Hat der Prüfbefehl das schon getan, auch.', { sonst: true, suche: 'abschluss-build linken' }),
        sch('agent.syntaxCheck', 'Jede geänderte Datei sofort prüfen', 'Schreibfehler kommen in Sekunden zurück statt nach dem Bauen.', 'Für C, C++, TypeScript, JavaScript und Python. Fehlt das Werkzeug dafür, wird still ausgelassen.', { suche: 'syntaxprüfung' }),
        sch('agent.lsp', 'Sprachserver benutzen', 'Meldet dem Modell falsche Typen und unbekannte Namen, wenn einer installiert ist.', 'clangd für C und C++, typescript-language-server, pyright für Python. Der Doktor zeigt, welche gefunden wurden. Nach zehn Minuten ohne Arbeit werden sie beendet.', { sonst: true, suche: 'lsp clangd pyright' }),
        sch('agent.browserCheck', 'Webseiten im Hintergrund ansehen', 'Das Modell öffnet lokale Seiten unsichtbar und sieht Fehler und Bild.', undefined, { sonst: true, suche: 'headless browser browser_check screenshot' }),
        sch('agent.compactVerify', 'Grünes Ergebnis kurz halten', 'Das Modell bekommt nur eine Zeile, du siehst weiter alles.', undefined, { sonst: true }),
        sch('agent.errorContext', 'Fehlerstelle gleich mitgeben', 'Die Zeile aus der Meldung samt Umgebung, ohne Suchen.', undefined, { suche: 'fehlerstellen verify-fehler' })
      ] },
      { id: 'tests', titel: 'Tests und zweite Prüfung', felder: [
        sch('agent.criticSkipGreen', 'Gegenlesen auslassen, wenn alles grün ist', 'Nur wenn auch nichts offen und nichts auffällig ist.', 'Spart eine Runde Nachdenken. Etwas seltener fällt auf, wenn etwas grün, aber unvollständig ist.', { sonst: true, suche: 'kritiker überspringen', braucht: 'agent.criticReview' }),
        sch('agent.testGuard', 'Tests schützen', 'Verschwinden Tests oder werden sie abgeschwächt, sagt Forge es dem Modell.', 'Forge nennt es dem Modell einmal. Bleibt es dabei, steht „Test-Wächter“ sichtbar am Ende des Auftrags.', { suche: 'test-wächter skip' }),
        sch('agent.reflection', 'Nach Rot erst die Ursache nennen', 'Vermutung, Beleg und geplante Änderung, bevor weiter geändert wird.', undefined, { suche: 'reflexion hypothese' }),
        wahl('agent.prueferYield', 'Neuer Auftrag während der zweiten Prüfung', 'Was dann geschehen soll. Nach deinem Auftrag geht die Prüfung weiter.', [['ask', 'Nachfragen'], ['pause', 'Prüfung sofort pausieren'], ['wait', 'Schritt zu Ende prüfen']], { sonst: 'ask', suche: 'prüfer pausieren' }),
        sch('agent.prueferRegression', 'Diese Tests immer mitlaufen lassen', 'Damit ein späterer Auftrag nichts kaputt macht, was schon belegt war.', undefined, { sonst: true, suche: 'prüftests regression' }),
        block('pruefer', 'Tests der zweiten Prüfung', 'Was in diesem Projekt schon geprüft ist, und was damit geschehen soll.', [], { suche: 'prüftests verwalten' })
      ] },
      { id: 'grenzen', titel: 'Grenzen', felder: [
        zahl('agent.maxToolRounds', 'Runden je Auftrag', 'So oft darf das Modell antworten, dann kannst du mit „Weitermachen“ fortsetzen.', 1, 100000, { suche: 'max modellrunden' }),
        zahl('agent.commandTimeoutSec', 'Befehle höchstens', 'Danach bricht Forge den Befehl ab.', 5, 86400, { einheit: 'Sek.', suche: 'timeout zeitlimit' }),
        zahl('agent.maxOutputLines', 'Zeilen aus Ausgaben', 'Mehr bekommt das Modell nicht. Fehlerzeilen bleiben immer dabei.', 20, 100000, { einheit: 'Zeilen' }),
        sch('agent.outputToFile', 'Lange Ausgaben in eine Datei legen', 'Das Modell liest bei Bedarf nach, du siehst weiter alles.', 'Die Dateien liegen in .forge/tmp im Projekt, höchstens 20, und kommen nie ins git.', { sonst: true }),
        zahl('agent.readBudget', 'Lesen ohne Änderung', 'Nach so vielen Dateien soll das Modell schreiben. 0 schaltet den Hinweis ab.', 0, 50, { einheit: 'Dateien', suche: 'lese-budget' }),
        sch('agent.loopGuard', 'Im Kreis laufen verhindern', 'Bei Wiederholungen gibt es einen Hinweis, ab dem sechsten Mal fragt Forge dich.', undefined, { suche: 'schleifen-wächter schleifen-bremse' }),
        sch('agent.repeatGuard', 'Endlose Wiederholungen anhalten', 'Hängt das Modell in immer demselben Text fest, endet nur diese Antwort. Dann geht es von selbst weiter.', 'Forge greift erst ein, wenn derselbe Text viele Male direkt hintereinander kommt. Zweimal dasselbe zu sagen ist erlaubt, und wenn du selbst Wiederholungen verlangst, auch. Hängt es dreimal nacheinander fest, fragt Forge dich. Aus heißt: Forge greift nie ein.', { sonst: true, suche: 'endlosschleife dauerschleife schleife loop wiederholt sich hängt' }),
        sch('agent.stages', 'Große Aufträge in Etappen', 'Erst eine Liste, dann eins nach dem anderen.', undefined, { suche: 'teilschritte' }),
        sch('agent.notes', 'Notizblock für das Modell', 'Was es unterwegs herausfindet, bleibt bis zum Ende des Auftrags.', undefined, { suche: 'notes' }),
        sch('agent.projectToolPath', 'Werkzeuge aus dem Projekt nehmen', 'Zum Beispiel aus node_modules oder .venv, vor denen des Systems.', 'Bei fremden Projekten, die eigene Programme mitbringen, ist Aus sicherer.', { sonst: true })
      ] },
      { id: 'freigaben', titel: 'Freigaben', felder: [
        block('freigaben', 'Immer erlaubte Befehle', 'Diese Befehle laufen im jeweiligen Projekt ohne Rückfrage.', ['agent.commandRules'], { suche: 'dauerhafte freigaben erlaubnis', mehr: 'Ein * steht für beliebigen Text: „npm run *“ erlaubt alle npm-Skripte. Verkettete Befehle müssen genau so eingetragen sein. Am sichersten sind ganze Befehle, die nichts löschen. „Immer erlauben“ in einer Rückfrage legt hier einen Eintrag an.' }),
        sch('agent.gitCheckpoints', 'Stand vor jedem Auftrag in git festhalten', 'Unsichtbar für deinen Zweig. Danach schlägt Forge einen Commit vor.', 'Committet wird erst auf deinen Klick und nur, was der Auftrag geändert hat. „Zurücksetzen“ holt den Stand vorher zurück, auch bei Änderungen durch Befehle. Forge pusht nie.', { sonst: true, suche: 'checkpoints schnappschuss' }),
        sch('agent.hooks', 'Eigene Befehle des Projekts ausführen', 'Aus der forge.json, nur nach deiner Freigabe.', undefined, { sonst: true, suche: 'hooks' }),
        block('hooks', 'Freigegebene Befehle je Projekt', 'Ändert sich der Befehl, fragt Forge neu.', [], { suche: 'hooks afteredit beforecommand onfinish', mehr: 'afterEdit läuft nach jeder Änderung einer Datei, beforeCommand vor jedem Befehl (endet er mit Fehler, ist der Befehl gesperrt), onFinish nach einem geglückten Auftrag.' })
      ] },
      { id: 'stichwoerter', titel: 'Stichwörter', felder: [
        sch('agent.directives', 'Stichwörter erkennen', '„Prüfbefehl: …“ in einer eigenen Zeile und deine eigenen Stichwörter.', undefined, { suche: 'direktiven' }),
        sch('ui.highlightKeywords', 'Beim Tippen hervorheben', 'So siehst du vor dem Senden, was Forge ausführt.', undefined, { sonst: true, braucht: 'agent.directives' }),
        sch('ui.showDirectiveChips', 'Erkanntes unter der Nachricht zeigen', 'In kleiner Schrift.'),
        sch('ui.showHarnessMessages', 'Hinweise ans Modell zeigen', 'Was Forge dem Modell sagt. Nur zum Nachsehen bei Problemen.', undefined, { suche: 'harness fehlersuche' }),
        block('stichwoerter', 'Eigene Stichwörter', 'Kommt das Muster vor, bekommt das Modell deinen Hinweis.', ['agent.keywordRules'], { suche: 'regel muster regex', mehr: 'Groß und klein ist egal, * steht für beliebige Zeichen. Mit „Regex“ ist das Muster ein regulärer Ausdruck.' })
      ] }
    ]
  },
  {
    id: 'aussehen', titel: 'Aussehen', dahinter: 'Einzelne Schriftgrößen, Zoom, Abstände, Grafik',
    oben: [
      { id: 'farben', titel: 'Farben', felder: [
        block('farben', 'Hell und dunkel', 'Und die eine Farbe, die zeigt, wo gerade etwas arbeitet oder auf dich wartet.', ['ui.theme', 'ui.akzent'], { suche: 'theme dunkelmodus nachtmodus dark mode light signalfarbe glut patina stahl windows system' }),
        zahl('ui.fontSize', 'Schriftgröße', 'Oberfläche, Chat und Code wachsen gemeinsam. 14 ist normal.', 9, 24, { einheit: 'px', suche: 'schrift größer kleiner text' })
      ] },
      { id: 'zeigen', titel: 'Anzeigen', felder: [
        sch('ui.tempoZeigen', 'Token pro Sekunde anzeigen', 'Unter dem Eingabefeld.', 'Links der Durchschnitt des Auftrags, daneben, wie schnell das Modell gerade schreibt. Cache und Kontext bleiben immer da.', { sonst: true, suche: 'tempo statuszeile' }),
        sch('ui.vorschauAuto', 'Webseiten automatisch in der Vorschau öffnen', 'Sobald Forge eine baut oder ändert.', undefined, { sonst: true, suche: 'vorschau' }),
        sch('ui.animations', 'Bewegung', 'Weiche Übergänge. Aus: alles erscheint sofort.', undefined, { suche: 'animationen' }),
        sch('ui.grafikSchonen', 'Grafikkarte schonen', 'Der Prozessor zeichnet das Fenster, der Grafikspeicher bleibt ganz beim Modell.', 'Lohnt sich, wenn das Modell die Karte fast füllt. Schreiben und Scrollen kosten etwas mehr Prozessorzeit. Gilt nach einem Neustart von Forge.', { suche: 'gpu vram' })
      ] }
    ],
    erweitert: [
      { id: 'groessen', titel: 'Größen', felder: [
        zahl('ui.chatFontSize', 'Schrift im Chat', '0 wächst mit der Schriftgröße oben.', 0, 32, { einheit: 'px', sonst: 0 }),
        zahl('ui.codeFontSize', 'Schrift für Code', '0 wächst mit der Schriftgröße oben.', 0, 32, { einheit: 'px', sonst: 0 }),
        block('zoom', 'Zoom', 'Vergrößert das ganze Fenster. Auch mit Strg Plus, Strg Minus und Strg 0.', ['ui.zoom'], { suche: 'vergrößern' }),
        sch('ui.compact', 'Weniger Abstand', 'Mehr passt auf den Bildschirm, die Schrift bleibt gleich groß.', undefined, { suche: 'kompakter modus' })
      ] },
      { id: 'zeichnen', titel: 'Text und Grafik', felder: [
        sch('ui.smoothStreaming', 'Text gleichmäßig einlaufen lassen', 'Auch wenn das Modell ihn stoßweise liefert.', undefined, { sonst: true, suche: 'streaming flüssig' }),
        sch('ui.winIgpu', 'Fenster auf der sparsamen Grafik', 'Die Grafik des Prozessors zeichnet, die große Karte bleibt fürs Modell.', 'Setzt in Windows „Energiesparen“ für Forge. Gilt ab dem nächsten Start, Ausschalten entfernt den Eintrag.', { sonst: true, nur: 'win32', suche: 'igpu' }),
        sch('ui.renderOnIgpu', 'Fenster auf der sparsamen Grafik', 'Die Grafik des Prozessors zeichnet, die große Karte bleibt fürs Modell.', 'Nur wenn zwei Grafikkarten da sind. Gilt ab dem nächsten Start.', { sonst: true, nur: 'linux', suche: 'igpu' })
      ] }
    ]
  },
  {
    id: 'wissen', titel: 'Wissen & Werkzeuge', dahinter: 'Nachschlagen, Internet, GitHub, MCP',
    oben: [
      { id: 'gedaechtnis', titel: 'Gedächtnis', felder: [
        block('gedaechtnis', 'Was Forge weiß', 'Gemerktes, Regeln, Ordner zum Nachschlagen und Skills stehen auf der Seite „Gedächtnis“.', ['knowledge.sources'], { suche: 'wissen skills wissensquellen regeln forge.md galaxie' }),
        sch('agent.arbeitsstand', 'Festhalten, was gebaut wurde', 'Nach jedem Auftrag mit Änderungen: was entstand, wo es liegt, was offen ist.', 'Kostet keine Antwort des Modells. Die Einträge stehen auf der Seite „Gedächtnis“; ein neuer Chat im selben Ordner bekommt eine kurze Übersicht davon.', { suche: 'arbeitsstand gebaut merken weiterbauen' })
      ] },
      { id: 'netz', titel: 'Internet', felder: [
        sch('web.allowSearchNoAsk', 'Suchen ohne Rückfrage', 'Über deine eigene Suchmaschine. Ganze Seiten lädt Forge weiter nur nach Rückfrage.', undefined, { suche: 'web_search erlauben' }),
        sch('web.autoErrorResearch', 'Bei Fehlern nachschlagen', 'Scheitert die Prüfung an einer Bibliothek oder Version, sucht Forge kurz danach.', 'Höchstens 3,5 Sekunden, nur über deine eigene Suchmaschine. Normale Aufträge kostet es nichts.', { sonst: true, suche: 'api build fehler' })
      ] }
    ],
    erweitert: [
      { id: 'lernen', titel: 'Lernen', felder: [
        sch('agent.projectMemory', 'FORGE.md des Projekts benutzen', 'Aufbau, Prüfbefehl und Regeln des Projekts in jedem Auftrag.', undefined, { suche: 'projektgedächtnis' }),
        sch('agent.ruleFiles', 'Weitere Regeldateien benutzen', 'Deine Regeln für alle Projekte, CLAUDE.md, AGENTS.md und FORGE.md in Unterordnern.', undefined, { sonst: true, suche: 'regel-dateien globale regeln' }),
        sch('agent.knownFixes', 'Bekannte Lösungen nennen', 'Kommt eine Fehlermeldung wieder, erfährt das Modell, was damals geändert wurde.', undefined, { suche: 'fingerabdruck' }),
        sch('agent.repoMap', 'Übersicht des Projekts', 'Ein Verzeichnis aller Funktionen und Typen, damit das Modell weniger lesen muss.', undefined, { suche: 'repo-karte symbolsuche find_symbol' }),
        block('lernen', 'Aus Dateien lernen', 'Das Modell liest Textdateien und merkt sich Regeln, Fakten und Links.', [], { suche: 'lernordner einlesen', mehr: 'Alles bleibt auf diesem PC. Rechne mit 10 bis 20 Sekunden je Abschnitt.' }),
        text('memory.learnDir', 'Lernordner', 'Neue und geänderte Dateien daraus lernt Forge von selbst. Leer heißt aus.', { platzhalter: WIN ? 'C:\\Users\\name\\Notizen' : '/home/name/Notizen' }),
        sch('memory.learnOnStart', 'Lernordner beim Start lesen', 'Nach 15 Sekunden und nie, während ein Auftrag läuft.', undefined, { suche: 'beim start lernen' }),
        sch('memory.registerAsKnowledge', 'Lernordner auch zum Nachschlagen', 'Dann findet die Suche auch den ganzen Text.', undefined, { suche: 'wissensquelle eintragen' }),
        sch('memory.followUrls', 'Links in den Dateien folgen', 'Lädt genau diese Seiten aus dem Netz.'),
        zahl('memory.maxUrlsPerFile', 'Links je Datei', 'Mehr lädt Forge nicht.', 0, 50, { braucht: 'memory.followUrls' })
      ] },
      { id: 'nachschlagen', titel: 'Nachschlagen', felder: [
        block('suchprobe', 'Suche ausprobieren', 'Zeigt, was das Modell in deinen Ordnern finden würde.', [], { suche: 'suche testen' }),
        zahl('knowledge.maxResults', 'Treffer je Suche im Wissen', 'Mehr kostet Platz im Kontext.', 1, 20),
        zahl('knowledge.chunkChars', 'Länge eines Abschnitts', 'Kürzer ist genauer, länger zeigt mehr Zusammenhang.', 200, 8000, { schritt: 100, einheit: 'Zeichen', mehr: 'Gilt nach dem nächsten Einlesen.' }),
        zahl('knowledge.maxFileKb', 'Größte Datei', 'Größere übergeht Forge beim Einlesen.', 16, 8192, { schritt: 16, einheit: 'KB', mehr: 'Gilt nach dem nächsten Einlesen.' })
      ] },
      { id: 'internet', titel: 'Suchmaschine und Seiten', felder: [
        text('web.searxngUrl', 'Adresse der Suchmaschine', 'Deine eigene, sicher ist http://127.0.0.1:8888.', { suche: 'searxng' }),
        sch('web.searxngAutoStart', 'Suchmaschine mitstarten', 'Falls sie installiert ist und noch nicht läuft.', undefined, { sonst: true, suche: 'searxng websuche internet google' }),
        text('web.searxngDir', 'Ordner der Suchmaschine', 'Leer nimmt den üblichen Ort.', { platzhalter: 'üblicher Ort', suche: 'searxng', mehr: WIN ? 'Üblich ist der Ordner searxng in deinem Benutzerordner. Liegt er woanders, sucht Forge ihn einmal selbst.' : 'Üblich ist ~/searxng.' }),
        zahl('web.searchResults', 'Treffer je Suche im Web', 'So viele sieht das Modell.', 1, 20, { suche: 'websuche internet google' }),
        wahl('web.searchLang', 'Sprache der Suche', 'Code sucht Forge sonst überall, Alltagsfragen auf Deutsch.', [['auto', 'Automatisch'], ['all', 'Alle Sprachen'], ['de-DE', 'Nur Deutsch']], { sonst: 'auto' }),
        zahl('web.fetchTimeoutSec', 'Auf eine Seite warten', 'Danach gibt Forge auf.', 3, 120, { einheit: 'Sek.' }),
        zahl('web.fetchMaxChars', 'Zeichen je Seite', 'Längere Seiten werden gekürzt.', 1000, 200000, { schritt: 1000 }),
        wahl('web.reader', 'Leere Seiten über einen Dienst lesen', 'Manche Seiten zeigen ohne JavaScript nichts. Der Dienst erfährt dann ihre Adresse.', [['lokal', 'Nein, alles bleibt hier'], ['auto', 'Nur wenn die Seite leer ist'], ['reader', 'Immer']], { sonst: 'lokal', suche: 'reader jina' }),
        text('web.readerUrl', 'Adresse des Dienstes', 'Die Adresse der Seite hängt Forge hinten an.', { sonst: 'https://r.jina.ai/' }),
        text('web.saveDir', 'Ordner für gespeicherte Seiten', 'Leer nimmt docs/web im Projekt.', { platzhalter: 'docs/web im Projekt' }),
        zahl('web.crawlMaxPages', 'Seiten je Sammeln', 'So viele lädt Forge höchstens von einer Website.', 1, 500, { sonst: 50, suche: 'crawl' }),
        zahl('web.crawlDepth', 'Tiefe beim Sammeln', '0 nur die Startseite, 2 auch deren Links und wieder deren Links.', 0, 10, { sonst: 2, suche: 'crawl' })
      ] },
      { id: 'github', titel: 'GitHub', felder: [
        sch('web.githubEnabled', 'GitHub durchsuchen', 'Suchen, Dateien lesen und Projekte holen, 60 Anfragen je Stunde.', undefined, { sonst: true }),
        text('web.githubToken', 'GitHub für Projekte', 'Nur für private Projekte oder mehr Anfragen. Bleibt auf diesem PC und geht nur an GitHub.', { geheim: true, suche: 'token zugang zu github', mehr: 'Auf GitHub unter Settings, Developer settings, Personal access tokens, Fine-grained tokens anlegen, nur mit „Contents: Read“.' })
      ] },
      { id: 'mcp', titel: 'MCP-Server', felder: [block('mcp', 'Werkzeuge anderer Programme', 'Zum Beispiel für Datenbanken oder den Browser.', ['mcp.enabled', 'mcp.servers'], { suche: 'werkzeuge plugins stdio http' })] }
    ]
  },
  {
    id: 'system', titel: 'System', dahinter: 'Koppeln, Port, Zugang für Updates, Datenordner',
    oben: [
      { id: 'handy', titel: 'Handy', felder: [block('handy', 'Zugriff vom Handy', 'Nur im Heimnetz oder über VPN.', ['remote.enabled'], { suche: 'fernzugriff app android koppeln qr telefon smartphone wlan mobil' })] },
      { id: 'updates', titel: 'Updates und Sicherung', felder: [
        block('updateSuche', 'Version', 'Zeigt, welche Version läuft, und sucht auf Klick nach einem Update.', [], { suche: 'nach updates suchen jetzt prüfen manuell aktualisieren build' }),
        block('neuigkeiten', 'Neuigkeiten', 'Was die letzten Updates gebracht haben.', [], { suche: 'changelog änderungen was ist neu versionen verlauf' }),
        sch('ui.newsAuto', 'Nach Updates automatisch zeigen', 'Sonst erscheint oben rechts nur „Neuigkeiten“.', undefined, { suche: 'neuigkeiten fenster von selbst öffnen changelog' }),
        sch('updates.autoCheck', 'Automatisch nach Updates suchen', 'Fragt kurz nach dem Start und jede Stunde bei GitHub, ob es eine neue Version gibt. Über dich geht nichts hinaus.', 'Je Suche sind es zwei kurze Anfragen: welche Version die neueste ist und was darin neu ist. Forge nennt sich dabei nur „Forge-Updater“; GitHub sieht wie jede Webseite deine Internetadresse. Geladen wird ein Update erst auf deinen Klick. Ist Forge auf GitHub noch nicht öffentlich und kein Zugang eingetragen, fragt es nur einmal am Tag. Ausgeschaltet fragt Forge nie von selbst, nur wenn du „Jetzt suchen“ klickst.', { suche: 'aktualisieren automatisch' }),
        sch('backup.auto', 'Jede Woche sichern', 'Chats, Gedächtnis und Einstellungen, auf diesem PC. Die letzten fünf Stände bleiben.', 'Im Datenordner unter „datensicherung“. Nur wenn gerade kein Auftrag läuft. Braucht je Stand etwa so viel Platz wie deine Chats.', { sonst: false, suche: 'datensicherung backup' })
      ] }
    ],
    erweitert: [
      { id: 'handyMehr', titel: 'Handy verbinden', felder: [block('handyMehr', 'Koppeln', 'Koppeln, verbundene Geräte und der Weg von unterwegs.', ['remote.port', 'remote.lanOnly', 'remote.token'], { suche: 'port vpn fritz!box wireguard firewall token gerät telefon smartphone wlan mobil' })] },
      { id: 'version', titel: 'Zugang und andere Versionen', felder: [block('updates', 'Zugang zu den Updates', 'Optionaler Zugang zu GitHub, Zugang ans Handy geben, andere Versionen.', [], { suche: 'update token installieren version zurück' })] },
      { id: 'sicherung', titel: 'Sicherung', felder: [block('sicherung', 'In eine Datei sichern', 'Alles in eine Datei speichern oder daraus zurückholen.', [], { suche: 'export import backup wiederherstellen neuer pc umzug zurückholen' })] },
      { id: 'daten', titel: 'Datenordner', felder: [block('daten', 'Datenordner', 'Wo Forge Chats, Gedächtnis und Einstellungen ablegt.', ['data.pathMap', 'data.perOs'], { suche: 'dual-boot windows linux pfad zuordnung gemeinsam' })] }
    ]
  }
]

export const hier = (f: { nur?: 'win32' | 'linux' }): boolean => !f.nur || f.nur === hostPlatform()
export const kennung = (f: Feld): string => (f.art === 'block' ? `block:${f.block}` : f.key)
export const keysVon = (f: Feld): readonly string[] => (f.art === 'block' ? f.keys : [f.key])

export interface Ort { seite: Seite; abschnitt: Abschnitt; feld: Feld; erweitert: boolean }
/** Alle Felder mit ihrem Ort, in Lesereihenfolge. */
export const ORTE: readonly Ort[] = SEITEN.flatMap((seite) => [
  ...seite.oben.flatMap((abschnitt) => abschnitt.felder.map((feld) => ({ seite, abschnitt, feld, erweitert: false }))),
  ...seite.erweitert.flatMap((abschnitt) => abschnitt.felder.map((feld) => ({ seite, abschnitt, feld, erweitert: true })))
])

/** Wohin alte Abschnittsnamen und die Spruenge aus Palette, Doktor und Hilfen fuehren: Seite und Feld bzw. Abschnitt. */
export const ZIELE: Record<SettingsTab, { seite: SeitenId; abschnitt?: string }> = {
  allgemein: { seite: 'allgemein' }, modell: { seite: 'modell' }, verhalten: { seite: 'verhalten' }, aussehen: { seite: 'aussehen' }, system: { seite: 'system' },
  verbindung: { seite: 'modell', abschnitt: 'server' }, server: { seite: 'modell', abschnitt: 'server' }, agent: { seite: 'verhalten' }, qualitaet: { seite: 'verhalten', abschnitt: 'pruefen' },
  internet: { seite: 'wissen', abschnitt: 'internet' }, mcp: { seite: 'wissen', abschnitt: 'mcp' }, wissen: { seite: 'wissen' }, skills: { seite: 'wissen', abschnitt: 'gedaechtnis' },
  stichwoerter: { seite: 'verhalten', abschnitt: 'stichwoerter' }, darstellung: { seite: 'aussehen' }, fernzugriff: { seite: 'system', abschnitt: 'handyMehr' }, daten: { seite: 'system', abschnitt: 'daten' },
  updates: { seite: 'system', abschnitt: 'updates' }, vorlagen: { seite: 'allgemein', abschnitt: 'vorlagen' }, tastenkuerzel: { seite: 'allgemein', abschnitt: 'tasten' }
}

const falten = (s: string): string => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
/** Suche ueber Namen, Hilfetexte und Suchwoerter: jedes Wort muss vorkommen, Treffer im Namen zuerst. */
export function suchen(q: string): Ort[] {
  const teile = falten(q).split(/\s+/).filter(Boolean)
  if (!teile.length) return []
  return ORTE.filter((o) => hier(o.feld))
    .map((o) => {
      const name = falten(o.feld.name)
      const alles = falten([o.feld.name, o.feld.hilfe, o.feld.mehr ?? '', o.feld.suche ?? '', o.abschnitt.titel, o.seite.titel, ...keysVon(o.feld).map((k) => ALTE_NAMEN[k] ?? ''), ...(o.feld.art === 'wahl' ? o.feld.werte.map((w) => w.t) : [])].join(' '))
      return { o, p: !teile.every((t) => alles.includes(t)) ? 0 : teile.every((t) => name.includes(t)) ? (name.startsWith(teile[0]!) ? 3 : 2) : 1 }
    })
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p)
    .map((x) => x.o)
}
