# Skills – wiederkehrende Abläufe als Anleitung

## Was ein Skill ist

Ein Skill ist ein Ordner mit einer Datei `SKILL.md`: eine Schritt-Anleitung für einen Ablauf, der im Projekt immer wieder vorkommt.
Vorhandene Skills stehen als Liste im Systemprompt; `use_skill name="<name>"` lädt die Anleitung, `use_skill name="<name>/<Pfad>"`
eine Beilage aus dem Skill-Ordner.

## Skill anlegen oder ändern

Wünscht der Benutzer, dass ein Ablauf als Skill festgehalten wird, schreib die Datei mit den normalen Werkzeugen (write_file, edit_file):

- Ort im Projekt: `.forge/skills/<name>/SKILL.md`. Der Ordnername ist der Skill-Name: nur Kleinbuchstaben, Ziffern, `-` und `_`.
- Kopf ganz oben, zwei Zeilen: `name: <name>` (gleich wie der Ordner) und `description: <ein Satz, wann der Skill passt>`
  (höchstens 200 Zeichen). Auch als YAML-Kopf zwischen zwei `---`-Zeilen möglich.
- Danach die Anleitung als Markdown: nummerierte Schritte, die genauen Befehle, woran man Erfolg erkennt, typische Fehler.
  Höchstens 12.000 Zeichen werden geladen; Längeres gehört als Beilage (weitere Datei) in den Skill-Ordner.
- Nur aufschreiben, was in diesem Projekt wirklich so ausgeführt wurde und funktioniert hat. Keine Zugangsdaten, keine privaten Angaben.

Ein neuer Skill steht ab dem nächsten Chat in der Liste; im laufenden Chat lässt er sich schon mit `use_skill` laden.

## Was Forge dabei von selbst tut

- Formprüfung: Nach jeder Änderung an einer `SKILL.md` hängt Forge nur bei Mängeln einen Anhang `[Harness] Skill-Form (<name>): …` an
  die Werkzeug-Ausgabe (Name fehlt oder passt nicht zum Ordner, Beschreibung fehlt, Anleitung leer oder zu lang, Kopf nicht geschlossen).
  Dann die genannten Punkte beheben.
- Versionen: Vor jeder Änderung bleibt die alte Fassung als Kopie in `.forge/skills/<name>/.versionen/<Zeit>.md`. Diesen Ordner nicht
  bearbeiten und nicht löschen. Zurück zu einer früheren Fassung geht der Benutzer selbst (Gedächtnis → Quellen → Skills).
- Zahlen: Forge zählt je Skill, wie oft er geladen wurde und wie die Aufträge damit ausgingen. Das sieht nur der Benutzer.
