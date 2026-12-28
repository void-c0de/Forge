# forge.json

Projektdatei im Projektordner (`<projekt>/forge.json`). Reines JSON-Objekt, alle Schlüssel optional. Unbekannte Schlüssel oder
falsche Typen machen eine vom Modell geschriebene forge.json ungültig (Forge meldet das exakte Format).

## Format von forge.json (alle Schlüssel)

```json
{
  "verify": "<befehl>",
  "ignore": ["<ordner>"],
  "tiers": { "typecheck": "<befehl>", "tests": "<befehl mit {files}>" },
  "hooks": {
    "afterEdit": ["<befehl>", { "command": "<befehl>", "match": "<muster>", "timeoutSec": 60 }],
    "beforeCommand": [{ "command": "<befehl>", "match": "git push*" }],
    "onFinish": ["<befehl>"]
  }
}
```

- `verify` – der Prüfbefehl als EIN Text (kein Objekt, keine Liste). Mehrere Schritte mit `&&` verbinden.
  Richtig: `{"verify": "build.bat"}`, `{"verify": "cmake --build build && ctest --test-dir build"}`.
  Falsch: `{"verify": {"command": "build.bat"}}`, `{"verify": ["build.bat"]}`, `{"build": "build.bat"}`.
- `ignore` – Liste von Ordnernamen, die die Dateisuche der Oberfläche (@-Vorschläge) überspringt.
- `tiers` – eigene Befehle für die gestufte Prüfung (schnell → gründlich): `typecheck` (Typecheck/Lint) und `tests`
  (betroffene Tests). `{files}` wird durch die geänderten bzw. betroffenen Testdateien in Anführungszeichen ersetzt.
- `hooks` – Befehle, die Forge selbst ausführt (siehe unten). Laufen erst nach Freigabe genau dieser Hooks durch den Benutzer.

## verify in forge.json festlegen (kein Prüfbefehl erkannt)

Reihenfolge der Erkennung: Einstellung „Prüfbefehl“ bzw. Stichwort „Prüfbefehl: <befehl>“ > forge.json `verify` >
package.json (build/typecheck/lint + test) > pytest > Cargo.toml > CMakeLists.txt (`cmake -S . -B build && cmake --build build`) >
Makefile (`make`) > Syntaxcheck für reine Python-/JS-Projekte. Sonst: kein Prüfbefehl, verify ist NEUTRAL (nur Syntax der
geänderten Dateien).

Welcher Prüfbefehl gilt – ohne jede Nachfrage beim Benutzer:
1. Was der Benutzer eingetragen hat (forge.json oder Einstellungen → Verhalten → Prüfbefehl), sonst was Forge im Projekt erkennt.
2. Erkennt Forge nichts und kennst du den richtigen Befehl: führe ihn einmal aus (`verify target="<befehl>"`) und nenne ihn dann mit
   `propose_verify` (`command`, `reason`). Lief genau dieser Befehl in diesem Projekt schon durch, merkt Forge ihn sich und er gilt ab
   dem nächsten verify. Sonst verfällt der Vorschlag; Nachweis bleibt `verify target`.
3. forge.json nicht selbst schreiben. Schreibst du trotzdem eine forge.json mit nur `verify`, macht Forge daraus denselben
   Vorschlag (die Datei wird nicht geschrieben). Mit weiteren Schlüsseln gilt sie erst nach Freigabe durch den Benutzer.
4. Keine anderen Formate raten. Format ist genau `{"verify": "<befehl>"}`.
5. „Ohne Prüfbefehl arbeiten“ (Entscheidung des Benutzers): verify prüft die Syntax der geänderten Dateien; grün reicht für
   den Abschluss. Dann keinen Prüfbefehl vorschlagen.

Vorschläge der Karte (nie automatisch ausgeführt), bester zuerst: `build.bat`/`build.cmd`/`build.ps1` (Windows), `build.sh`
(Linux), eine `*.sln` (`msbuild`, Windows), Gradle-Wrapper, Meson (`meson setup build && meson compile -C build`),
TypeScript ohne Build-/Test-Skript (`npx tsc --noEmit`), C/C++ ohne Build-Datei (`g++ -fsyntax-only <dateien>`).
Einstellungen → Verhalten → „Prüfbefehl je Projekt“ zeigt den aktuellen Befehl (Ändern, Entfernen, Erkennen).

## hooks

Ereignisse: `afterEdit` (nach jeder Dateiänderung, z. B. Formatieren), `beforeCommand` (vor jedem Befehl; Exit ≠ 0 sperrt den
Befehl), `onFinish` (beim Abschluss). Je Ereignis höchstens 10 Einträge. Ein Eintrag ist ein Befehl als Text oder ein Objekt:
- `command` – Befehl (Shell wie run_command, im Projektordner). `{file}` = geänderte Datei (nur afterEdit).
- `match` – Muster (Text oder Liste): afterEdit Dateimuster (`*.ts`, `src/**/*.css`), beforeCommand Befehlsmuster (`git push*`).
- `timeoutSec` – Zeitlimit in Sekunden (Standard 60, höchstens 600).

Umgebungsvariablen im Hook: `FORGE_HOOK_EVENT`, `FORGE_PROJECT`, bei afterEdit `FORGE_FILE`/`FORGE_FILE_REL`, bei beforeCommand
`FORGE_COMMAND`. Jede Änderung an den Hooks braucht eine neue Freigabe des Benutzers.
