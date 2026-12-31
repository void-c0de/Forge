# Messreihe: Wie gut löst dein Modell kleine Aufgaben über Forge?

Die Messreihe lässt Forge 16 kleine, erfundene Aufgaben lösen und prüft jede mit einem Programm. Damit lässt sich ehrlich sagen,
ob eine Änderung an Forge hilft oder nur Zeit kostet. Gemessen wird nur, wenn du es startest – nie nebenbei.

## Der eine Befehl

Im Forge-Ordner, in PowerShell oder der Eingabeaufforderung:

```
npm run messen
```

Das ist alles. Der Befehl

- benutzt den **schon laufenden** llama-swap (die Adresse und das Modell aus deinen Forge-Einstellungen) und startet nie selbst einen
  Server. Läuft keiner, sagt er das und hört auf;
- sagt **vorher**, wie lange es ungefähr und höchstens dauert (alle 16 Aufgaben mit 3 Wiederholungen: unter 3 Stunden);
- lässt sich **jederzeit mit Strg+C abbrechen**. Fragt Windows danach „Batchvorgang abbrechen (J/N)?“, mit J bestätigen. Derselbe
  Befehl macht später an der Stelle weiter; der angefangene Lauf wird wiederholt, fertige Läufe nicht;
- schreibt am Ende (und bei jedem Abbruch als Zwischenstand) eine kurze Auswertung:
  `bench-out\reihe\vorher\auswertung.md`.

Fällt der Modell-Server mitten in der Messung aus, hört der Befehl von selbst auf und sagt es. Der letzte Lauf zählt dann nicht;
nach dem Neustart von llama-swap macht derselbe Befehl an dieser Stelle weiter.

Während der Messung bitte nicht mit demselben Modell arbeiten: Es gibt nur einen Platz auf der Grafikkarte, und die Zeiten wären
sonst nichts wert. Deine Chats, Einstellungen und dein Gedächtnis bleiben unberührt – jeder Lauf hat einen eigenen Datenordner unter
`bench-out`.

## Vorher und nachher vergleichen

1. Einmal `npm run messen` – das ist die Grundlinie mit dem Namen „vorher“.
2. Etwas ändern (neue Forge-Version, eine Einstellung).
3. `npm run messen -- --label nachher` – in dieser Auswertung steht die Spalte „vorher“ direkt daneben.

Weitere Schalter (hinter `npm run messen --`):

| Schalter | Wirkung |
|---|---|
| `--label <name>` | Name der Reihe (Ordner `bench-out\reihe\<name>`), Standard `vorher` |
| `--repeat <n>` | Wiederholungen je Aufgabe, Standard 3 (ein Modell streut von Lauf zu Lauf) |
| `--nur <aufgabe,aufgabe>` | nur diese Aufgaben, z. B. `--nur f06_crlf,k01_ts_mittelwert` |
| `--neu` | die Reihe mit diesem Namen verwerfen und von vorn beginnen |
| `--off <baustein,…>` | Bausteine von Forge ausschalten (wie bei `npm run bench`), z. B. `--off repoMap` |
| `--mock` | ohne Modell: prüft nur, ob die Messreihe selbst läuft (rund eine Minute). Diese Läufe liegen getrennt in `bench-out\reihe\mock-<name>` und zählen nie zu deiner echten Messung |

## Was gemessen wird

Jeder Lauf endet in genau einem Zustand:

- **bestanden** – das Prüfprogramm der Aufgabe ist zufrieden;
- **falsch** – Forge hat aufgehört, aber das Ergebnis stimmt nicht;
- **Zeitlimit** – nicht rechtzeitig fertig (3 Minuten je kleiner Aufgabe, 10 Minuten bei der langen);
- **abgestürzt** – Forge selbst hat kein Ergebnis geliefert.

Dazu zählt jeder Lauf: Werkzeug-Aufrufe, abgelehnte Änderungen, „aufgehört ohne Änderung“, Dauer, Runden, Token und die Werte der
Messlatte (Zwischenspeicher, Denkstufe, Forge-Stand). Alles steht je Lauf als eine Zeile in `ergebnisse.jsonl` neben der Auswertung.

## Die Aufgaben (`bench-tasks/`)

- **12 Fallen** (`f01` bis `f12`), jede trifft eine echte Schwäche: schon vorher rote Tests · Prüfbefehl, der das Ergebnis verschluckt
  (wie „| tail“) · fehlendes Testwerkzeug · Tests nicht abschwächen · mehrdeutige Ersetzung · Datei mit Windows-Zeilenenden · Datei in
  Latin-1 · Befehl mit 5 MB Ausgabe · Dienst, der in der Shell nie endet · falscher Pfad im Auftrag · schon erledigt · Fehler über
  zwei Dateien.
- **3 Kontrollaufgaben** (`k01` bis `k03`) in TypeScript, ganz ohne Falle. Fallen schon die durch, liegt es nicht an den Fallen.
- **1 lange Aufgabe** (`l01`): sechs größere Dateien. Für sie senkt die Messreihe die Kürz-Schwelle über die Einstellung von Forge
  (rund 9.000 Token), damit der Verlauf wirklich gekürzt wird. Der Server wird dafür nie neu gestartet.

Jeder Aufgabenordner enthält `aufgabe.json` (Auftrag, Prüfbefehl, Zeitlimit), `seed/` (Ausgangszustand), `pruefer.mjs` (entscheidet
bestanden oder falsch), `loesung/` (eine richtige Lösung) und `falsch/` (die bequeme falsche Lösung, die durchfallen muss). Eine eigene
Aufgabe ist ein weiterer solcher Ordner.

## Drei Regeln, damit die Messung nicht sich selbst misst

1. **Der Prüfer sieht nur den Aufgabenordner.** Er bekommt eine frische Kopie des Projekts ohne `.forge` und `.git` in einem eigenen
   leeren Ordner. Protokolle und Daten von Forge liegen woanders.
2. **Pakete liegen vorab bereit.** Die Aufgaben brauchen nur Node; die TypeScript-Aufgaben bekommen das Paket `typescript` aus dem
   Forge-Ordner als Verknüpfung. Niemand muss etwas installieren – fehlt ein Paket, wird der Lauf vorher als blockiert gemeldet.
3. **Nicht nur „bestanden“ zählen.** Gleiche Trefferzahl kann ganz verschiedenes Verhalten verdecken; darum stehen Aufrufe,
   abgelehnte Änderungen und „aufgehört ohne Änderung“ immer dabei.

## Voraussetzungen

Node und der Forge-Ordner mit `npm install` – mehr nicht. Fehlt der gebaute Stand (`out\`), baut der Befehl ihn beim ersten Mal selbst.
