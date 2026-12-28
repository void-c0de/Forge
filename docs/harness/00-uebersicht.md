# Forge Harness – Gesamtübersicht & Architektur (Stand: Welle 57)

> **Zweck dieser Dokumentation:** Vollständige, für `search_docs` (BM25) optimierte Code-Referenz des Forge Coding-Agent-Harness. Ein LLM kann damit jede Datei, Schnittstelle, Regel und Erweiterungsstelle sofort finden, um Features hinzuzufügen, zu ändern oder zu entfernen.

## Inhaltsverzeichnis (`docs/harness/`)

| Datei | Inhalt |
|---|---|
| `00-uebersicht.md` | Schichtenmodell, Datenfluss, Persistenz, harte Regeln, Build & Test |
| `01-agent-kern.md` | `ForgeAgent` (`agent.ts`), Schleife, Systemprompt, Direktiven, Etappen, Schleifen-Bremse, Kritiker, Reflexion |
| `02-werkzeuge-tools.md` | Alle 32 Tools (`ALL_TOOLS`, `registry.ts`), Edit-Schutz, Syntax, LSP, MCP, Headless-Browser |
| `03-llm-kontext-cache.md` | OpenAI-SSE-Client, KV-Cache-Diagnose, Engine-Info, Kompression, Read-Ledger, Repo-Karte |
| `04-verify-pruefer-git.md` | Verify, Baseline (`test:verify`), Gestufte Prüfung, Test-Wächter, Unabhängiger Prüfer, Git-Checkpoints, Sandkasten |
| `05-gedaechtnis-wissen-skills.md` | Memory-Store, Auto-Lernen, Regel-Hierarchie (`FORGE.md`), Wissensquellen (BM25), Skills, Hooks, Freigaben |
| `06-main-prozess-ipc.md` | Electron-Main (`runs.ts`, `ipc.ts`, `gpu-slot.ts`, `bg-tasks.ts`, `server.ts`, `remote.ts`, `updater.ts`), alle IPC-Kanäle, Preload |
| `07-renderer-ui-store.md` | React-UI, `store.ts` (Smooth-Streaming), `mockApi.ts`, alle Komponenten & `lib/*`-Helfer |
| `08-typen-vertrag-mobile.md` | `src/core/types.ts` (Vertrag), `SettingsSchema`, `RunEvent`, Android-App (`mobile/`) & Sync-Punkte |
| `09-aendern-rezepte.md` | Schritt-für-Schritt-Checklisten zum Hinzufügen, Ändern & Entfernen + Test-Strategie & Fallen |

---

## Schichtenmodell (4 Schichten + Mobile)

```text
src/core/       Reines TypeScript, KEIN Electron-Import! Voll mit vitest testbar.
                Enthält: types.ts, agent.ts, tools/, llm/, context/, verify/,
                memory/, knowledge/, skills/, prompts/, review/, lsp/, mcp/, git/, diff/

src/main/       Electron-Hauptprozess (Node + Electron).
                Startet ForgeAgent (runs.ts), verwaltet GPU-Slot, Hintergrundaufgaben,
                IPC-Handler (ipc.ts + *-wire.ts), Persistenz (%APPDATA%\Forge),
                llama-swap (server.ts), SearXNG, Fernzugriff (remote.ts), Auto-Update.

src/preload/    Sicherheitsbrücke (contextBridge) zwischen Main und Renderer.
                api.ts = Typ ForgeApi (Vertrag), index.ts = Implementierung gegen IPC.

src/renderer/   React 19 + TypeScript UI (electron-vite).
                state/store.ts (useSyncExternalStore, kein Redux/Zustand),
                state/mockApi.ts (Browser-Dev-Mock), components/, lib/, styles/.

mobile/         Android-App (Capacitor + React), verbindet sich per WebSocket
                mit src/main/remote.ts (Port 7420, Token, nur Heimnetz/VPN).
```

## Datenfluss (Renderer ↔ Main ↔ Core)

1. **Aufruf (Renderer → Main):** Komponente ruft Funktion aus `src/renderer/src/state/store.ts` auf → `getApi()` (`window.forge.*` aus `src/preload/index.ts`) → `ipcRenderer.invoke(IPC.XYZ, args)` → Handler in `src/main/ipc.ts` (oder Modul-Verdrahtung `*-wire.ts` / `register*Ipc()`).
2. **Ausführung (Main → Core):** `src/main/runs.ts` holt den GPU-Slot (`gpu-slot.ts`), baut `RunOptions` (`runOptionsFor`), startet `agent.run(opts, emit)` in `src/core/agent.ts`.
3. **Events (Core → Main → Renderer & App):** `agent.ts` ruft `emit(event: RunEvent)` auf → `runs.ts` persistiert Nachrichten, aktualisiert Backups/Stats und sendet via `broadcast(IPC.RUN_EVENT, event)` (`services.ts` → `bus.ts`) an alle Electron-Fenster und verbundene Android-Clients (`remote.ts`).
4. **Live-Anzeige (Renderer):** `store.ts` empfängt `handleEvent(e)`, puffert Tokens im `StreamPacer` (`requestAnimationFrame`) und benachrichtigt React-Komponenten per `useStore(selector)`.

## Persistenz & Dateisystem (`%APPDATA%\Forge` bzw. `~/.config/Forge`)

- `settings.json` — Einstellungen (`SettingsSchema` in `src/core/types.ts`, geladen/gespeichert in `src/main/settings.ts`, atomar via `core/fs-atomic.ts`).
- `sessions/<sessionId>.json` — Chat-Verläufe (`src/main/sessions.ts`).
- `projects.json` — Liste bekannter Projektordner.
- `memory/<id>.md` + `memory/index.json` — Wissenspunkte (`src/core/memory/store.ts`).
- `knowledge/<sourceId>.json` — BM25-Indizes lokaler Wissensquellen (`src/core/knowledge/local.ts`).
- `skills/<name>/SKILL.md` — Globale Skills (zusätzlich `<cwd>/.forge/skills/`).
- `FORGE.md` — Globale Regeln (zusätzlich `<cwd>/FORGE.md`, `CLAUDE.md`, `AGENTS.md`).
- `backups/<runId>/` — Vorher-Sicherungen je Lauf (`src/main/backups.ts`).
- `worktrees/<runId>/` — Isolierte Git-Sandkästen (`src/core/git/sandbox.ts`).
- `attachments/<sha256>.<ext>` — Gespeicherte Bild-Anhänge (`src/main/images.ts`).
- `views/<sessionId>.json` — Persistierte komprimierte Verläufe (`src/main/compressed-views.ts`).
- `usage.json`, `engine-info.json`, `hook-approvals.json`, `learned-files.json`, `templates.json`, `laufende-auftraege.json`, `datensicherung/*.zip`.
- **Im Projektordner `<cwd>`:** optional `forge.json` (`verify`, `hooks`), `FORGE.md`, `.forge/pruefer/` (schreibgeschützte Prüfer-Tests), `.forge/tmp/` (Baseline-Cache, Log-Spills).

## Harte Architektur- & Sicherheitsregeln

1. **Kein Electron in `src/core/`:** Alles in `src/core/` bleibt reines TypeScript/Node (oder sogar komplett Node-frei, wenn der Renderer es importiert wie `types.ts`, `platform.ts`, `ask.ts`, `directive-patterns.ts`, `harness-display.ts`).
2. **KV-Cache Byte-Stabilität (sehr wichtig!):** llama.cpp läuft mit `--parallel 1`. Systemprompt (`prompts/system.ts`) und Tool-Liste (`ALL_TOOLS` in `tools/registry.ts`) MÜSSEN byte-stabil bleiben! Dynamischer Kontext gehört in `runContext` (erste User-Nachricht / Lauf-Kontext), NICHT in den Systemprompt. Neue Tools NUR am Ende von `ALL_TOOLS` anhängen!
3. **Ein GPU-Slot (`gpu-slot.ts`):** Nur ein LLM-Request gleichzeitig. Prioritäten: Hauptchat (`Auftrag = 50`) > Hintergrundaufgaben (`Hintergrund = 25`) > Nebenarbeit (Prüfer, Lernen, Prewarm). Nie einen zweiten `llama-server` starten!
4. **Privatsphäre & Lokalität:** Listener nur `127.0.0.1` (Ausnahme: `remote.ts` nur mit Token + privaten Adressen, Standard AUS; `updater.ts` nur GitHub-Releases, ohne oder mit Nutzer-Token, abschaltbar, keine Angaben über den Benutzer). Update-Token nur in `safeStorage`, nie in `settings.json`.
5. **Wissen ist unantastbar:** Chat löschen, Projekt löschen und Archivieren löschen NIEMALS `memory/`, `knowledge/`, `learned-files.json`, `FORGE.md` oder `skills/`.
6. **Build & Prüfbefehl (`forge.json`):**
   - Vollprüfung: `npm run typecheck && npm run test:verify && npm run build`
   - Einzeltest während Arbeit: `npx vitest run test/<datei>.test.ts`
   - `npm run test:verify` (`scripts/verify-baseline.mjs`) prüft gegen die Baseline der Plattform (`test/bekannt-rot-win32.json` bzw. `-linux.json`); nur NEU rote Tests machen `verify` rot.
   - Echte GPU-Smoke: `npm run smoke` (nur bei Änderungen am Agent-Kern mit laufendem llama-swap).
   - Paket bauen: `npm run dist` (erzeugt `Forge.exe`).
   - Stand-Pflicht (`.githooks/pre-push`): Jeder Push muss `STAND.md` ändern (nach jeder Welle auch `NEUIGKEITEN.json` aktualisieren).
