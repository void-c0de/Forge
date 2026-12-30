# Electron-Main-Prozess, IPC-Kanäle & Preload-Brücke

> **Kern-Dateien:** `src/main/index.ts`, `src/main/ipc.ts`, `src/main/runs.ts`, `src/main/gpu-slot.ts`, `src/main/bg-tasks.ts`, `src/main/sessions.ts`, `src/main/settings.ts`, `src/main/server.ts`, `src/main/remote.ts`, `src/core/ipc-channels.ts`, `src/preload/api.ts`, `src/preload/index.ts`.

---

## Hauptprozess-Start & Verdrahtung (`src/main/index.ts`, `src/main/ipc.ts`)

1. `main/index.ts`:
   - Prüft Single-Instance (`background-wire.ts: initSingleInstance`), wendet iGPU-Auswahl (`gpu.ts` Linux `DRI_PRIME`, `gpu-win-wire.ts` Windows-Registry), Blink-Flags (`blink.ts: MiddleClickAutoscroll`), Navigation-Guard (`nav-guard.ts`) und Fenster-Geometrie (`notify.ts: restoreWindowBounds`) an.
   - Registriert alle IPC-Module über `registerIpc()` (`ipc.ts`) sowie die spezialisierten `register*Ipc()`-Module (`backups`, `fork`, `rewind`, `knowledge`, `skills`, `learn`, `rules`, `hooks`, `pruefer-wire`, `bg-tasks-wire`, `sandbox`, `git-checkpoints`, `stray-files`, `attachments`, `chat-search`, `chat-comfort`, `file-menu`, `session-extras`, `remote-wire`, `updater-wire`, `datadir-ipc`, `windata-ipc`, `robust-wire`, `background-wire`, `mcp-wire`, `notify`).
   - Beim Beenden: `saveChatSlotOnQuit()`, `shutdownRuns()`, `killAllChildren()`, `killAllBackground()`, `stopSharedMcp()`, `keepAwakeShutdown()`.
2. `main/bus.ts` & `main/services.ts`:
   - `bus.ts` ist die Electron-freie Drehscheibe (`handlers`, `addSink`, `emitToSinks`) zwischen Electron-IPC und dem WebSocket-Fernzugriff (`remote.ts`).
   - `services.ts` hält die zentralen Singletons: `broadcast`, `serverManager`, `usageStore`, `memoryStore`, `keepAwake*`.

---

## Run-Manager, GPU-Slot & Hintergrundaufgaben

### `src/main/runs.ts` (1498 Zeilen)
Zentrale Schaltstelle für alle Agent-Läufe:
- **`startRun` / `startRunRemote`:** Validiert Session, legt Eintrag in der Warteschlange an, setzt `runMarker` (`run-marker.ts` für Absturz-Wiederaufnahme), triggert `pump()`.
- **`runOptionsFor`:** Baut das vollständige `RunOptions`-Objekt für `ForgeAgent.run()` (inkl. `model` via `resolveWire` + `applyChatEffort`/`applyChatReasoning`, `promptFlags` + `modelTitleRetry` via `titleWeak`, `qualityProfile` via `quality-profile.ts`, `knowledge`, `memory`, `skills`, `hooks`, `backup`, `steer`, `askUser`, `browserCheck`, `mcp`, `lsp`).
- **`execute`:** Sichert/lädt Chat-Slot (`chat-slots.ts`), startet ggf. Modell-Server (`ensureServer`), läuft `agent.run`, persistiert neue Nachrichten + Usage + Diff-Stats (`sessions.ts`, `usage.ts`), löst `onRunEnd` aus (z. B. für Auto-Prüfer).
- **Steuern im Lauf:** `steerRun`, `steerNow` (unterbricht Antwort via `agent.interrupt`), `steerCancel`, `steerEdit`.
- **Prewarm & Keep-Warm:** `prewarmSession`, `rewarmActiveSession`, `startKeepWarm` — hält KV-Cache warm, pausiert bei aktivem Lauf oder gesperrtem Slot.
- **Berechtigungen & Rückfragen:** `pendingPermissions`, `replyPermission`, `pendingAskList`, `replyAsk`, `replyGpuYield`.

### `src/main/gpu-slot.ts` & `src/main/idle-gate.ts`
- **`createGpuSlot`:** Serialisiert alle LLM-Aufrufe auf den einen `llama.cpp`-Slot (`--parallel 1`).
- Prioritäten (`GPU_PRIORITY`): Hauptchat-Auftrag (`50`) > Hintergrundaufgabe (`25`) > Prüfer / Lernen / Prewarm.
- `runPreemptible` erlaubt es höherprioren Aufträgen, laufende Nebenarbeit sauber zu pausieren/verdrängen.
- `idle-gate.ts` (`userIdle`): verhindert, dass Nebenarbeit den KV-Cache-Slot verdrängt, während der Benutzer aktiv tippt.

### `src/main/bg-tasks.ts` & `src/main/bg-tasks-wire.ts` (Welle 53)
- `BgTaskManager`: startet unabhängige Hintergrundaufgaben (`/bg <Aufgabe>` oder Knopf `↘ Hintergrund` für laufenden Auftrag).
- Bei Git-Repos automatisch im isolierten Worktree-Sandkasten (`beginSandboxRun`).
- Nutzt `RunOptions.llmGate` mit `GPU_PRIORITY.Hintergrund = 25`: arbeitet in einem Block, sobald der Hauptchat 20 s Pause hat, belegt die GPU nur pro Modellaufruf und pausiert automatisch („Pausiert – Hauptchat hat Vorrang“), sobald der Hauptchat sendet.
- Lauf-Optionen aus `bgRunOptions` (`runs.ts`): derselbe eingefrorene Prompt-Anfang wie der Chat (`Session.promptStart`), eigener Absender `bg:<id>` im KV-Register.

---

## Weitere Main-Module (Kurzreferenz)

| Datei(en) | Aufgabe |
|---|---|
| `settings.ts`, `datadir.ts`, `datadir-ipc.ts`, `datamerge.ts`, `windata.ts`, `windata-ipc.ts` | Zod-validierte `settings.json`, Dual-Boot Windows↔Linux gemeinsamer Datenordner (Zeiger, Sperrdatei, Pfad-Mapping `core/paths/map.ts`, NTFS-Mount/fstab). |
| `sessions.ts`, `session-extras.ts`, `chat-search.ts`, `fork.ts`, `rewind.ts` | Sitzungs-CRUD, Papierkorb mit 10s-Undo (`TRASH_UNDO_MS`) und 30 Tagen Aufheben (`papierkorb.ts`), Volltextsuche, Fork, Export als Markdown, `@datei`-Fuzzy-Suggest, Zurückspulen (Verlauf + Dateien gemeinsam), `editRunMessage`. |
| `backups.ts`, `data-backup.ts`, `zip.ts` | Datei-Backups je Lauf (`backups/<runId>/`, Hunk-Diff/Restore) + komplette ZIP-Datensicherung (`datensicherung/`, Export/Import mit Vorschau, ohne Token). |
| `server.ts`, `models.ts`, `searxng.ts` | `llama-swap`-Prozessverwaltung (Status, Start/Stop, verwaister `llama-server`-Check `killOrphan`), `/v1/models` + `llama-swap.yaml`-Parsing + Kontext-Probe, lokales SearXNG (Port 8888). |
| `remote.ts`, `remote-wire.ts` | WebSocket-Server für Android-App (Port 7420, Token, nur private IPs, `ALLOWED_CALLS`-Whitelist, `FORWARD_EVENTS`, 16 MB Limit für Bilder). |
| `remote-anmeldung.ts`, `kopplung.ts`, `finden.ts` | Sichere Anmeldung und Verschlüsselung, Koppeln per Antippen (Zahl vergleichen, am PC erlauben), Ansage im Heimnetz (mDNS, nur bei eingeschaltetem Fernzugriff). Siehe 08. |
| `updater.ts`, `updater-wire.ts` | GitHub-Release-Auto-Update (`forge-windows`/`forge-linux`/`forge-remote`), SHA256-Prüfung, Versionen-Pinning. Geht ohne Token, sobald das Projekt öffentlich ist; Pausen bei 404 und Limit in `core/update-pause.ts`. Ein Token (freiwillig) liegt verschlüsselt via Electron `safeStorage`. |
| `doctor.ts`, `robust-wire.ts` | Forge-Doktor (Ampel-Checks: Tools, LSP, llama-swap, Server, Modelle, Waisen, SearXNG, Updates, GPU, Platte) + Absturz-Fortsetzen (`run-marker.ts`). |
| `background-state.ts`, `background-wire.ts`, `tray-icon.ts`, `open-with.ts`, `launch-args.ts`, `notify.ts` | System-Tray, Taskleisten-Fortschritt, „Mit Forge öffnen“ im Explorer/Dateimanager, Desktop-Benachrichtigungen. |
| `file-menu.ts`, `editor.ts`, `chat-comfort.ts`, `templates.ts`, `fs-bridge.ts`, `browser-check.ts` | Rechtsklick-Dateimenü, Öffnen im Editor (ohne Shell-Injection), Prompt-Vorlagen, Vorschau-Leser, isoliertes Headless-BrowserWindow für `browser_check`. |

---

## IPC-Kanäle (`src/core/ipc-channels.ts`) & Preload (`src/preload/`)

Alle ~130 Kanalnamen stehen zentral in `export const IPC = { ... }` in `src/core/ipc-channels.ts` (gruppiert nach Domäne):
- **Einstellungen & App:** `SETTINGS_*`, `APP_INFO`, `APP_RELAUNCH`, `APP_COMMAND`, `APP_TAKE_OPEN_FOLDER`, `WINDOW_*`, `KEEP_AWAKE_*`, `USAGE_STATS`.
- **Server & Modelle:** `MODELS_LIST`, `MODELS_INFO`, `MODEL_PROBE`, `SERVER_*`, `ENGINE_INFO`, `LLM_BUSY`, `KV_SLOT_DISPLACED`.
- **Sitzungen & Projekte:** `SESSION_*` (`LIST`, `GET`, `CREATE`, `DELETE`, `RENAME`, `SET_META`, `FORK`, `EXPORT`, `SEARCH`, `TRASH`, `RESTORE`, `REWIND*`), `SESSIONS_CHANGED`, `PROJECTS_LIST`, `PROJECT_PICK`, `PROJECT_REMOVE`, `PROJECT_DELETE`, `PROJECT_INIT_*`.
- **Läufe, Steuern, Rückfragen & Hintergrund:** `RUN_*` (`START`, `ABORT`, `STEER*`, `EDIT_MESSAGE`, `PREWARM`, `LIST`, `EVENT`, `LIST_CHANGED`, `GPU_YIELD`, `INTERRUPTED*`), `PERMISSION_*`, `ASK_*`, `CONTEXT_COMPRESS`, `BG_TASK_*`.
- **Dateien, Diffs, Git & Sandkasten:** `FILE_*`, `FILES_PICK`, `FILES_SUGGEST`, `ATTACH_*`, `RUN_CHANGES`, `RUN_UNDO`, `RUN_FILE_DIFF`, `RUN_REVERT_HUNKS`, `RUN_FILE_COMPARE`, `RUN_RESTORE_FILE`, `RUN_CLEAN_STRAY`, `RUN_GIT_*`, `RUN_SANDBOX_*`.
- **Verify, Prüfer, Hooks & Regeln:** `VERIFY_*`, `PRUEFER_*`, `HOOKS_*`, `RULES_GLOBAL_*`.
- **Wissen, Gedächtnis, Skills & MCP:** `MEMORY_*`, `KNOWLEDGE_*`, `SKILLS_*`, `MCP_TEST`.
- **System, Remote, Update & Sicherung:** `REMOTE_*`, `UPDATE_*`, `DATADIR_*`, `WINDATA_*`, `TEMPLATES_*`, `DOCTOR_RUN`, `BACKUP_*`, `NOTIFY_TEST`, `OPEN_WITH_STATUS`.

**Preload-Brücke:**
- `src/preload/api.ts`: definiert das komplette TypeScript-Interface `ForgeApi` (`window.forge`).
- `src/preload/index.ts`: verdrahtet jede Methode von `ForgeApi` per `contextBridge.exposeInMainWorld('forge', ...)` auf `ipcRenderer.invoke` / `ipcRenderer.on`.
- **Wichtig:** Jede Änderung an `ForgeApi` muss auch in `src/renderer/src/state/mockApi.ts` nachgezogen werden, damit `npm run typecheck` und Browser-Dev/UI-Tests grün bleiben!
