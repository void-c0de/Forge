# Forge – Regeln fuer jeden Agenten (lokal und Cloud)

1. **Stand immer festhalten.** Nach jeder abgeschlossenen Welle/Aufgabe: `STAND.md` aktualisieren (was ist fertig, was offen,
   wie getestet), committen und auf GitHub pushen (`git push origin <zweig>`). Nichts bleibt nur lokal oder nur im Kopf.
   Nach jeder Welle zusätzlich einen Eintrag oben in `NEUIGKEITEN.json` (Stichpunkte für den Benutzer).
   Technisch erzwungen: .githooks/pre-push lehnt jeden Push ab, dessen Commits STAND.md nicht aendern (`npm run hooks` aktiviert ihn).
1b. **Wellen-Nummer & mehrere Agenten (Claude, Gemini):** Neue Welle = höchste `id` in `NEUIGKEITEN.json` auf `origin/master` + 1, direkt
   vor dem Merge geprüft. Kollidiert eine Nummer, benennt der später Mergende seine Welle um (STAND.md, NEUIGKEITEN.json, SPEC.md, Testnamen).
   Gemini arbeitet nur auf Zweigen `gemini/<thema>` (committen + pushen, nicht mergen); gemergt wird erst auf Go des Benutzers, nach Prüfung.
   Nummern stehen in `build/ausgabe.json`; vor jedem Herausgeben genau einmal hochzählen und mit committen: `node scripts/ausgabe.mjs hotfix`
   (kleiner Patch, heißt „Build 117 - Hotfix 1“) oder `gross alle` (großes Update, Build + 1). Änderungen am Updater, an `start.ts` oder den
   Hilfsskripten immer als großes Update (nur dort laufen die Windows-Tests). `package.json`-Version bleibt.
2. **Vor dem Arbeiten:** `git fetch && git status -sb`. Ist der Zweig "behind", zuerst `git pull`. Cloud-Zweige (`claude/...`)
   werden nach gruenem Test in `master` gemerged.
3. **Nie "fertig" ohne Beweis:** `npm run typecheck`, `npx vitest run`, `npm run build` muessen gruen sein; nach Aenderungen am
   Agent-Kern zusaetzlich `npm run smoke` (echtes Modell, braucht laufenden llama-swap) und `npm run dist` (Forge.exe neu).
4. **GPU-Regel:** Nie einen zweiten Modellserver starten. llama-swap (127.0.0.1:8080) ist der einzige; laeuft ein fremder
   llama-server, nichts starten. Tests ohne Modell laufen gegen den Mock-Server in `test/`.
5. **Privatsphaere:** Keine Chat-Verlaeufe/Sessions anderer Programme lesen. Forge-Daten liegen nur
   unter `%APPDATA%\Forge`. Keine Cloud-API-Aufrufe, Listener nur 127.0.0.1 - Ausnahmen: (a) der Fernzugriff fuer die
   Android-App (`src/main/remote.ts`), Standard AUS, nur mit Token, nur private Adressen (Heimnetz oder VPN);
   solange er AN ist, sagt sich der PC im Heimnetz per mDNS an (Kennung, Name, Port, nie der Token), damit das Handy ihn ohne QR-Code findet;
   (b) Update-Pruefung bei GitHub (auch ohne Token, abschaltbar; Entscheidung des Benutzers vom 27.12.2026):
   `src/main/updater.ts` (PC, kurz nach dem Start und stuendlich) bzw. `mobile/src/lib/updater.ts` + `ForgeUpdatePlugin.java`
   (App, alle 6 Stunden) fragen nur die Releases von void-c0de/Forge ab (api.github.com, Download ueber die signierte
   GitHub-Adresse ohne Token). Mitgeschickt wird nichts ueber den Benutzer, nur die Kennung "Forge-Updater". Mit "Automatisch
   nach Updates suchen" aus geht von selbst keine Anfrage hinaus, nur noch auf Klick. Ein Token ist nur noetig, solange das
   Repository privat ist; er liegt am PC verschluesselt (safeStorage), nie in settings.json, in der App im privaten App-Speicher
   (Capacitor Preferences). Vom PC an die App nur auf Klick des Benutzers, nur ueber die angemeldete Fernzugriffs-Verbindung an
   genau ein Geraet mit privater Adresse;
   (c) Spracherkennung (Entscheidung des Benutzers vom 01.01.2027): einmaliger Download von Bibliothek und Modell (Hugging Face,
   npm-Registry, feste Fassungen mit Pruefsumme) nur nach Klick auf "Laden" (`src/main/sprache*`). Der Ton verlaesst den PC nie, wird nie
   gespeichert und nie protokolliert.
5a. **FESTE REGEL - niemals Chats oder Wissen lesen:** Kein Agent (lokal oder Cloud) liest jemals Chat-Verlaeufe/Sitzungen
   (auch nicht die von Forge, z. B. `%APPDATA%\Forge\sessions`) und niemals den Wissensstand (Gedaechtnis `memory\`,
   gelernte Punkte, Wissensquellen-Inhalte, FORGE.md-Lerneintraege des Benutzers). Ausnahme NUR, wenn der Benutzer es im
   jeweiligen Auftrag ausdruecklich und explizit erlaubt. Tests arbeiten ausschliesslich mit erfundenen Testdaten.
6. **Modell:** Standard ist das abliterierte Qwen3.8-27B (`Qwen3.8-27B-lokal`). Kein nicht-abliteriertes Modell vorschlagen.
7. **Deutsch** in Oberflaeche, Hilfetexten, STAND.md und Commit-Nachrichten. Einsteigerverstaendlich: jedes Feld hat einen Hilfetext.
8. **Klein und gezielt aendern**, Vertrag in `SPEC.md`/`src/core/types.ts` einhalten, keine Umbauten ohne Grund.
9. **Ziel:** Fix-Loop, Messtor task6/task7 ueber Forge mindestens 44/48. Wunsch- und Ziellisten des Benutzers liegen ausserhalb des
   Repositorys und bleiben dort.
10. **Nichts kuerzen:** Ohne ausdrueckliche Bestaetigung des Benutzers wird nichts gekuerzt, weggelassen oder vereinfacht. Offene Punkte werden dem
   Benutzer einzeln vorgelegt; er entscheidet, nie ein Agent (`docs/design/DESIGN.md`, „Nichts kürzen“).
11. **Nichts Privates in Dateien und Commits:** keine echten Namen, Ordner, Mail-Adressen, Geraete oder Zitate des Benutzers. Vor dem Push `npm run privat`;
   der Hook (`npm run hooks`, einmal nach jedem Klonen) lehnt es sonst ab. Er verlangt die Wortliste des Benutzers (`.git/privat-woerter.txt`); fehlt sie
   einem Agenten in der Cloud, genuegt `node scripts/privat.mjs --ohne-liste`, und er achtet selbst umso genauer darauf. Liegt `build/oeffentlich.txt` im Repository, gehoert auch kein
   `Claude-Session:`-Link in Commit-Texte und Pull Requests.
