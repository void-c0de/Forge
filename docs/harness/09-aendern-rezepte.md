# Änderungs-Rezepte: Hinzufügen, Ändern & Entfernen im Forge Harness

> **Schnellreferenz für LLMs:** Exakte Datei-Checklisten für jede typische Änderung am Harness — damit nichts vergessen wird und `typecheck`, `test:verify` und `build` beim ersten Mal grün sind.

---

## Rezept 1: Neues Tool hinzufügen / Tool entfernen

### Hinzufügen
1. **Tool-Datei anlegen:** `src/core/tools/<name>.ts` — exportiert `ToolDefinition` (`name`, `kind`: `'read'|'write'|'exec'|'web'`, kurze `description`, JSON-Schema `parameters`, optional `readActions`, `async run(args, ctx)`).
   - Pfad-Zugriffe immer über `resolveInCwd(ctx.cwd, path)` (`tools/paths.ts`).
   - Kein `electron`-Import! Wenn Main-Funktionen nötig sind (wie bei `browser_check` oder `ask_user`), ein optionales API-Interface in `ToolContext` (`src/core/types.ts`) definieren und in `src/main/runs.ts: runOptionsFor()` injizieren.
2. **Registrieren (`src/core/tools/registry.ts`):**
   - Tool importieren und **GANZ AM ENDE** von `ALL_TOOLS` anhängen (**KV-Cache-Regel!** Niemals mitten in `ALL_TOOLS` einfügen).
   - Falls das Tool je nach Argumenten unterschiedlich riskant ist, `callKind()` anpassen.
   - Falls das Tool Projektdateien ändert: `src/core/tools/edit-tools.ts` (`FILE_EDIT_TOOLS`) prüfen.
   - Falls es ein reines Lese-Tool ist: ggf. in `READ_TOOLS` (`src/core/types.ts`) aufnehmen.
3. **UI-Darstellung (optional, aber sauber):**
   - `src/renderer/src/components/ToolCard.tsx`: Icon + `shortArgs()` + ggf. Spezial-Rendering in `renderOutput()`.
   - `src/renderer/src/components/ChatView.tsx`: lesbarer Schritt-Text in `stepLabel()`.
   - `src/renderer/src/components/TaskList.tsx`: Kurzargument-Schlüssel falls nötig.
4. **Tests:** Unit-Test in `test/<name>.test.ts` (ohne echtes Modell / mit Temp-Ordner).

### Entfernen
1. Aus `ALL_TOOLS` (`src/core/tools/registry.ts`), `callKind()`, `READ_TOOLS` / `FILE_EDIT_TOOLS` entfernen.
2. Verweise in `src/core/agent.ts`, `src/main/runs.ts`, `ToolCard.tsx`, `ChatView.tsx`, `docs/llm/werkzeuge.md` aufräumen.
3. Tool-Datei + zugehörige Tests entfernen bzw. anpassen.

---

## Rezept 2: Neuen IPC-Kanal hinzufügen / entfernen

1. **Kanalname:** In `src/core/ipc-channels.ts` unter `export const IPC = { ... }` eintragen.
2. **Typen:** Eingabe-/Rückgabe-Interfaces in `src/core/types.ts` definieren.
3. **Main-Handler:** In `src/main/ipc.ts` (oder eigenem `src/main/<feature>-wire.ts`, registriert in `src/main/index.ts`) via `ipcMain.handle(IPC.NEU, (_e, args) => ...)` mit **Zod-Validierung** der Argumente.
   - Bei Push-Events (Main → Renderer): über `broadcast(IPC.NEU_CHANGED, payload)` (`src/main/services.ts`).
4. **Preload-Vertrag & Brücke:**
   - `src/preload/api.ts`: Methode in `ForgeApi` ergänzen.
   - `src/preload/index.ts`: Methode auf `ipcRenderer.invoke(IPC.NEU, ...)` bzw. `ipcRenderer.on(...)` verdrahten.
5. **Mock-API synchron halten:** `src/renderer/src/state/mockApi.ts` — dieselbe Methode implementieren (sonst Typecheck-Fehler!).
6. **Renderer-Store:** Aktion in `src/renderer/src/state/store.ts` über `getApi()...` aufrufen.
7. **Fernzugriff (nur falls Android-App es braucht):** In `src/main/remote.ts` explizit in `ALLOWED_CALLS` (bzw. `FORWARD_EVENTS`) aufnehmen und Sicherheitsgrenzen prüfen!

---

## Rezept 3: Neue Einstellung (`Settings`) hinzufügen / entfernen

1. **Schema & Typ (`src/core/types.ts`):**
   - Feld mit `.default(...)` in `SettingsSchema` (bzw. Sub-Schema wie `AgentConfigSchema`, `WebConfigSchema`, `UiConfigSchema`) ergänzen.
   - Interface `Settings` synchron ergänzen (`DEFAULT_SETTINGS` wird automatisch per `SettingsSchema.parse({})` erzeugt).
2. **Verwendung:**
   - Im Core über `RunOptions` (in `src/main/runs.ts: runOptionsFor()` aus `settings` durchreichen).
   - Falls plattformabhängiger Pfad (Windows vs. Linux): `PER_OS_FIELDS` in `src/core/paths/map.ts` prüfen.
   - Falls geheim (Token/Passwort): **NIEMALS** in `settings.json` speichern, sondern Electron `safeStorage` nutzen (Vorbild: `src/main/updater-wire.ts`).
3. **UI (`src/renderer/src/components/einstellungen/felder.ts`):**
   - Ein Eintrag mit Namen und kurzem deutschem **Hilfetext** (Regel 7 in `CLAUDE.md`) im passenden Abschnitt; Seite, Suche, Palette und Zurücksetzen kommen von selbst. `test/w74-einstellungen.test.tsx` schlägt an, wenn ein Schalter des Schemas fehlt.
4. **Entfernen:** Aus `SettingsSchema`, `Settings`, `felder.ts` und allen Aufrufstellen entfernen (Zod strippt unbekannte Alt-Felder aus bestehenden `settings.json` beim Laden automatisch).

---

## Rezept 4: Neues `RunEvent` hinzufügen

1. **Union erweitern:** `export type RunEvent = ...` in `src/core/types.ts`.
2. **Emittieren:** `emit({ type: 'mein_event', runId, ... })` in `src/core/agent.ts` (oder `src/main/runs.ts`).
3. **Main-Verarbeitung:** In `src/main/runs.ts` (Event-Listener um `agent.run`) prüfen, ob das Event persistiert oder ignoriert werden soll.
4. **Renderer-Store:** In `src/renderer/src/state/store.ts: handleEvent(e)` den neuen `case` behandeln.
5. **Optional Mobile:** Falls die App das Event braucht, `mobile/src/state/reducer.ts` ergänzen (`IPC.RUN_EVENT` ist bereits in `FORWARD_EVENTS`).

---

## Rezept 5: Neues Stichwort / Direktive oder Slash-Befehl

### Stichwort / Direktive
1. **Erkennung (`src/core/prompts/directive-patterns.ts`):** Regel in `KEYWORDS` / `RULE_GROUPS` ergänzen (muss Node-frei bleiben, weil die UI es direkt für blaue Hervorhebung `Highlight.tsx` und `KeywordHelp.tsx` importiert!).
2. **Typ (`src/core/types.ts`):** Falls neues Feld in `Directives`, dort ergänzen.
3. **Wirkung (`src/core/prompts/directives.ts` & `src/core/agent.ts`):** Hinweistext in `directivesNote()` und Auswertung in `runDirectiveOpts()` / `ForgeAgent.run()`.

### Slash-Befehl (`/befehl`)
1. `SLASH_COMMANDS` in `src/core/types.ts` + Beschreibung in `src/renderer/src/lib/commands.ts`.
2. Ausführung im `Composer.tsx` (beim Absenden via `parseSlashCommand`).

---

## Rezept 6: Quality-Gate / Harness-Regel im Agent-Kern ändern

- **Typische Orte in `src/core/agent.ts`:**
  - *Vor Tool-Aufruf:* Schleifen-Bremse (`review/loop-brake.ts`), Berechtigungs-Check, `beforeCommand`-Hook.
  - *Nach Datei-Edit:* `ReadLedger`, `markRepoFileDirty`, `syntaxCheck` (`tools/syntax.ts`), LSP-Diagnose, `afterEdit`-Hook.
  - *Nach `verify`:* `errorsites.ts`, `fingerprint.ts`, `web-assist.ts`, `reflection.ts`, `learn.ts`.
  - *Vor Abschluss (ohne Tool-Calls):* Nudge, offene Todos/Notizen, `repro.ts`, Compile-Reject, Auto-Verify / `tiers.ts`, `testguard.ts`, `stray-binaries.ts`, `critic.ts`, `onFinish`-Hook.
- **KV-Cache-Check:** Neue Hinweise immer als User-Nachricht mit `[Harness] ...`-Präfix einfügen, **niemals** den Systemprompt dynamisch umschreiben!
- **UI-Ausblendung:** Alles mit `[Harness]`-Präfix wird von `src/core/prompts/harness-display.ts` (`isHarnessMessage`) automatisch sauber für den Benutzer gefiltert.

---

## Test-Strategie & häufige Fallen

- **Während der Entwicklung (schnell):**
  ```powershell
  npx vitest run test/<dein-test>.test.ts
  ```
- **Abschluss-Prüfung (Pflicht laut `forge.json`):**
  ```powershell
  npm run typecheck
  npm run test:verify
  npm run build
  ```
- **Test-Regeln:**
  - Tests laufen **ohne echtes Modell** gegen `test/mock-openai-server.mjs` oder injizierte Fakes.
  - Niemals echte Nutzer-Daten (`%APPDATA%\Forge`) lesen oder verändern — immer `mkdtempSync` + erfundene Testdaten verwenden.
  - Bekannt rote Plattform-Tests (`test/bekannt-rot-win32.json`, `test/bekannt-rot-linux.json`) nicht anfassen; `npm run test:verify` meldet automatisch nur **NEU** rote Tests als Fehler.
- **Häufigste Fallen:**
  1. `electron` in `src/core/` importiert → bricht alle Core-Tests!
  2. Neues Tool mitten in `ALL_TOOLS` eingefügt → zerstört KV-Cache-Präfix!
  3. `ForgeApi` in `src/preload/api.ts` geändert, aber `mockApi.ts` vergessen → `typecheck` rot!
  4. `applyPendingTokens()` in `store.ts` aus `getState()`/`set()` aufgerufen → zerstört 60/120-Hz-Smooth-Streaming!
  5. `STAND.md` vor `git push` nicht aktualisiert → `.githooks/pre-push` lehnt Push ab!
  6. Neues npm-Paket: nur was der Main-Prozess zur Laufzeit lädt, gehört in `dependencies` (landet in der fertigen App). Pakete der Oberfläche bündelt vite → `devDependencies`. Große nur per `import()` nachladen (`test/w72-bau.test.ts`).
