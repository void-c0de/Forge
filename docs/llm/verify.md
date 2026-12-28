# verify – Prüfen und Abschluss

## Ergebnisse von verify

Die erste Zeile der Ausgabe nennt den Status:
- `VERIFY GRÜN` – Prüfbefehl mit exit 0. Kompakt: `VERIFY GRÜN: exit 0 in <ms> · <n> passed (<gesamt>)`.
- `VERIFY ROT (exit <n>)` – Prüfbefehl fehlgeschlagen; Fehlermeldung wörtlich lesen, Ursache beheben, erneut verify.
- `VERIFY ROT (Stufe <i>/<n>: <stufe>, exit <c>)` – gestufte Prüfung: eine Schnellstufe (Typecheck/Lint oder betroffene Tests)
  ist schon rot, das volle verify wurde übersprungen. Ist die Schnellstufe grün, läuft das volle verify beim Abschluss.
- `VERIFY ROT (Prüfer-Tests)` – gespeicherte Tests des unabhängigen Prüfers (`.forge/pruefer/`) sind rot. Diese Dateien sind
  schreibgeschützt; den Code korrigieren, nicht die Tests.
- `VERIFY NEUTRAL` – kein Prüfbefehl: Forge prüft nur die Syntax der geänderten Dateien. Kein Rot, aber auch kein echter
  Build/Test; grün reicht für den Abschluss. Die Anleitung dazu („Kein Prüfbefehl festgelegt“) kommt nur einmal je Sitzung;
  hat der Benutzer „Ohne Prüfbefehl arbeiten“ gewählt, steht `ohne Prüfbefehl (so gewählt)` in der Kopfzeile und es gibt keine.
- `VERIFY ZEITLIMIT` – Zeitlimit überschritten: KEIN Rot, Ergebnis unbekannt. Gezielter prüfen (`verify target=…`) oder mit
  `## Fertig` abschließen und den Timeout nennen.
- `VERIFY ZIEL GRÜN` / `VERIFY ZIEL ROT` / `VERIFY ZIEL ZEITLIMIT` – Ergebnis von `verify target="<befehl>"`.

## verify target

`verify target="<befehl>"` führt nur diesen Befehl aus (z. B. einen einzelnen Test). Zweck: Nachweis rot → grün beim
Fehlerbeheben (vor dem Fix rot, danach grün). Ersetzt NICHT das volle verify – außer es gibt keinen Prüfbefehl: dann zählt ein
grüner Build-/Testbefehl als Ziel (z. B. `build.bat`, `make`, `g++ …`, `pytest …`) als Nachweis für den Abschluss.

## Kein Prüfbefehl – was tun?

1. Weiterarbeiten: nach Änderungen `verify` (Syntax) – grün reicht für `## Fertig`.
2. Stärkerer Nachweis: `verify target="<Build-/Testbefehl>"` (z. B. `verify target="build.bat"`).
3. Lief dieser Befehl einmal durch: `propose_verify` (`command`, `reason`). Forge merkt ihn sich still und nutzt ihn ab dem nächsten verify.
4. Nicht den Benutzer mit ask_user nach dem Prüfbefehl fragen und keine forge.json von Hand schreiben.

## Abschluss

- Abschluss nur, wenn verify nach der letzten Änderung grün (bzw. neutral ohne Syntaxfehler) war. Fehlt das, ruft Forge verify
  selbst auf (Auto-Verify); rot → Abschluss abgelehnt.
- Ein Abschluss ist eine Antwort ohne Tool-Call. Format:
  `## Fertig` / `- Geändert: <Dateien>` / `- Prüfbefehl: <Befehl> → grün` / `- Ergebnis: <1–3 Sätze>`.
- Vor dem Abschluss prüft Forge: Kompilierfehler (Syntaxprüfung, Abschluss-Build), rot → grün-Nachweis bei „Fehler beheben“
  (nur mit Prüfbefehl), Test-Wächter (keine Tests gelöscht/abgeschwächt, Testanzahl nicht gesunken), offene Todo-Punkte und
  ggf. eine Kritiker-Runde über den eigenen Diff.
- Stichwort „ohne verify“ in der Nachricht des Benutzers: kein Prüfzwang in diesem Lauf.
