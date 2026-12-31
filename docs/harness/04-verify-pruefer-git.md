# Verify, Baseline, Unabhängiger Prüfer, Git-Checkpoints & Sandkasten

> **Module:** `src/core/verify/*`, `src/core/git/*`, `src/core/diff/*`, `src/main/pruefer*.ts`, `src/main/git-checkpoints.ts`, `src/main/sandbox.ts`, `scripts/verify-baseline.mjs`.

---

## Prüfbefehl-Erkennung & Auswahl (`verify/detect.ts`, `verify/verify-choice.ts`)

- **`detectVerifyCommand(cwd)` (`verify/detect.ts`):** Sucht in fester Priorität nach dem Prüfbefehl:
  1. `<cwd>/forge.json` (`{"verify": "<befehl>"}`, geprüft mit `ForgeProjectConfigSchema` & `checkForgeJsonText`).
  2. Projekterkennung (`verifyCandidates` / `suggestVerifyCommand`): `package.json` (scripts: `typecheck`/`test`/`build`), `pytest`, `CMakeLists.txt` (`CMAKE_VERIFY`), `Cargo.toml`, `Makefile`, `go.mod`, usw.
- **`verify-choice.ts`:** Speichert einmalige Nutzer-Entscheidung je Projekt (`VERIFY_CHOICE_FILE`: `'set'` → schreibt `forge.json`, `'none'` → kein Prüfbefehl, `VERIFY_NEUTRAL` prüft nur Syntax geänderter Dateien).
- **Tool `propose_verify` (`tools/propose_verify.ts`):** Wenn Forge selbst keinen Prüfbefehl erkennt, darf das Modell einen vorschlagen → zeigt `VerifyPromptCard` in der UI.

## Verify gegen Ausgangsstand / Baseline (`verify/baseline.ts`, `scripts/verify-baseline.mjs`)

- **Problem gelöst (Welle 57):** Bestehende, plattformbedingt bekannte rote Tests (Liste je Plattform: `test/bekannt-rot-win32.json`, `test/bekannt-rot-linux.json`) sollen `verify` nicht rot machen.
- **`verify/baseline.ts`:** `parseRedsFromOutput` extrahiert fehlgeschlagene Testnamen aus Vitest/Pytest/Jest/etc.-Ausgaben; `createVerifyBaseline` vergleicht gegen eine gespeicherte Baseline je Projekt+Commit+Plattform und erkennt wackelige Tests. **Berichtigung (Welle 92): Dieses Modul ist im Agenten NICHT eingebunden** (Treffer nur in der Datei selbst und in `test/w57-verify-baseline.test.ts`); in Aufträgen hat es nie gewirkt.
- **`verify/vorher-rot.ts` (Welle 92, im Agenten wirksam):** Tests, die schon vor dem Auftrag rot waren, zählen nicht gegen den Auftrag. Erst bei der ersten Ablehnung am Abschluss: Gratis-Fall (Auftrag beginnt auf dem Dateibaum, auf dem der letzte endete) oder ein Prüflauf in einer Wegwerf-Kopie des Stands vor dem Auftrag. Als „schon vorher rot“ gilt ein Test nur mit derselben ersten Fehlerzeile; nennt die Kopie keine Tests oder ist dort über die Hälfte rot, bleibt rot rot. Einzelheiten: SPEC.md, Abschnitt 3.12.
- **`scripts/verify-baseline.mjs` (`npm run test:verify`):** Führt die Testsuite aus und bewertet sie gegen die Baseline (im Forge-Repo selbst der Standard-Prüfbefehl laut `forge.json`). Unter Linux läuft sie bei jedem Push auf `master` in `.github/workflows/pruefung.yml` (hält kein Release auf).

## Verify-Qualitätsmodule (`src/core/verify/`)

| Datei | Aufgabe & wichtige Exporte |
|---|---|
| `verify/tiers.ts` | Gestufte Prüfung (`detectTiers`, `runTiers`, `affectedTests`, max `TIER_MAX_TEST_FILES = 12`): erst Typecheck/Lint → betroffene Tests → erst dann voller Prüfbefehl (`VERIFY_TIERS_GREEN`). |
| `verify/errorsites.ts` | `parseErrorSites` + `formatErrorContext`: zieht bis zu `ERROR_CONTEXT_MAX_SITES = 4` `Datei:Zeile`-Fehlerstellen aus Compiler-/Test-Ausgaben und liefert je ±20 Zeilen Kontext direkt mit. |
| `verify/testguard.ts` | Test-Wächter (`checkTestGuard`, `parseTestCount`, `scanTestChanges`, `deletedTestFilesByCommand`): verhindert, dass das Modell Tests löscht, mit `.skip` überspringt oder Assertions auskommentiert (außer `userAllowsTestRemoval`). |
| `verify/repro.ts` | Erst-Reproduzieren (`isFixIntent`, `ReproTracker`): bei Bugfix-Aufträgen (`fix`/`broken`/`debug`) verlangt der Harness erst einen roten Nachweis vor dem Fix (max `REPRO_MAX_REJECTIONS = 2`). |
| `verify/web-assist.ts` | Fehler-getriggerte Auto-Recherche (`runErrorWebAssist`, `buildErrorSearchQuery`, `researchContextHint`): sucht bei API-/Import-/Versionsfehlern (`TS2305`, `TS2307`, `ModuleNotFoundError` …) oder 2× rotem Verify leise über lokales SearXNG (max 3,5 s, nie fatal) und legt `[Harness] Web-Hinweis zum Fehler` bei. |

---

## Unabhängiger Prüfer (Blind-Tester + Schiedsrichter)

Ein mehrstufiges Verifikationssystem in frischen, isolierten Kontexten (Welle 19/22/33/52):

1. **Projekt-Profil (`verify/project-profile.ts`):** `detectProjectProfile` erkennt Sprache (`ProjectLang`), Projektart (`bibliothek`, `cli`, `web-server`, `skript`, `config`, `gui`), Build-System, Test-Framework, fehlende Tools (`missingTool`) und Spec-Dateien.
2. **Blind-Tester (`verify/blind-tester.ts`):** Ein frischer Kontext (keine Werkzeuge!) bekommt **nur** die Original-Aufgabe + extrahierte öffentliche Schnittstellen (`extractPublicInterface`, `collectCliHelp`) und schreibt unabhängige Prüftests in `.forge/pruefer/`.
3. **Schreibschutz (`verify/pruefer-guard.ts`, `verify/pruefer-manage.ts`):**
   - `prueferGuard` sperrt dem Entwickler-Agenten jeden Schreib-/Exec-Zugriff auf `.forge/pruefer/`.
   - SHA256-Manifest + Schatten-Manifest (`shadowManifestPath`) erkennen jede Manipulation (`tamperedTests`, Status `'manipuliert'`).
   - Nur der Benutzer kann über „Prüftests verwalten“ (`PrueferTests.tsx`) Tests verwerfen, übernehmen oder zurücksetzen.
4. **Ausführung (`verify/pruefer-run.ts`):** `runPrueferTests` führt die Prüftests mit strengen Compiler-/Runtime-Prüfungen und Zeitlimit (`PRUEFER_TIMEOUT_SEC`) aus.
5. **Technische Test-Reparatur (`verify/test-repair.ts`):** Scheitert ein Prüftest nur technisch (falscher Include, falscher C++-Standard, Linker, Syntax im Test), repariert `repairTechnical` bis zu `PRUEFER_MAX_REPAIRS`-mal den Test, bevor der Schiedsrichter urteilt.
6. **Schiedsrichter & Vertrauensbericht (`verify/referee.ts`):**
   - Dritter frischer Kontext urteilt: `code_falsch` | `test_falsch` | `mehrdeutig`.
   - Bei `code_falsch`: startet Fix-Runde des Entwickler-Agenten (`fixInstruction`, max `PRUEFER_MAX_ROUNDS = 3`).
   - Bei `mehrdeutig`: stellt Rückfrage an den Benutzer (`PrueferCard.tsx`, `PRUEFER_ANSWER`).
   - Erzeugt `TrustReport` mit Einstufung `TrustLevel` (`belegt` | `teilweise` | `kompiliert` | `ungeprueft` | `pruefer_fehler`).
7. **Main-Orchestrierung (`main/pruefer.ts`, `main/pruefer-flow.ts`, `main/pruefer-wire.ts`):**
   - `PrueferManager` steuert manuelle („Unabhängig prüfen“) und automatische Auslösung (`autoTriggerDue`, ab `PRUEFER_AUTO_MIN = 3` geänderten Code-Dateien oder Stichwort „unabhängig prüfen“), sichert/restauriert den GPU-Slot (`withSavedSlot`) und räumt veraltete Fehler-Hinweise bei neuem Lauf auf.

---

## Git-Checkpoints, Sandkasten-Worktrees & Diff-Hunks

- **Git-Checkpoints (`core/git/checkpoint.ts`, `main/git-checkpoints.ts`):**
  - Erstellt vor/nach einem Lauf einen versteckten Git-Snapshot unter `refs/forge/<runId>` (`beginCheckpoint`, `finishCheckpoint`, max `GIT_KEEP_REFS = 20`), ohne Branch oder Index anzufassen.
  - Nutzer kann per `RUN_GIT_COMMIT` nur die Dateien des Laufs committen (nie `git push`!) oder per `RUN_GIT_UNDO` zurücksetzen.
- **Sandkasten-Lauf (`core/git/sandbox.ts`, `main/sandbox.ts`):**
  - Isolierter `git worktree` unter `<dataDir>/worktrees/<runId>` (`refs/forge-sandbox/<runId>`, verlinkt `node_modules` etc. via `SANDBOX_LINK_DIRS`).
  - Genutzt für expliziten Sandkasten-Schalter im Composer **und** automatisch für Git-Hintergrundaufgaben (`bg-tasks-wire.ts`).
  - Übernahme/Verwerfen/Dateivergleich über `RUN_SANDBOX_APPLY`, `RUN_SANDBOX_DISCARD`, `RUN_SANDBOX_FILE` im `ChangesPanel.tsx`.
- **Git-Working-Tree (`core/git/working-tree.ts`):** `gitWorkingTreeNote` (1-Zeilen-Status für `runContext`), `readGitDiff`.
- **Diff & Hunks (`core/diff/hunks.ts`, `core/diff/stats.ts`):** `computeHunks`, `applyHunks` (für gezieltes Verwerfen einzelner Änderungsblöcke über `RUN_REVERT_HUNKS`), `countLineChanges` (`+added / -removed` für Seitenleisten-Badge).
