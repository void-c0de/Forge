# Vertragstypen (`src/core/types.ts`) & Android-App (`mobile/`)

> **Einzige Quelle der Wahrheit:** `src/core/types.ts` (2916 Zeilen) definiert alle Schnittstellen, Zod-Schemas und Konstanten für Core, Main, Preload und Renderer. Wer eine Schnittstelle ändert, prüft zuerst `src/core/types.ts` (und `SPEC.md`).

---

## Landkarte von `src/core/types.ts` (nach Bereichen)

| Bereich | Zeilen (ca.) | Zentrale Typen & Konstanten |
|---|---|---|
| Nachrichten, Bilder, Aufwand | L5–L148 | `Role`, `ToolCall`, `ChatMessage`, `ChatImage`, `MessageDelivery`, `ReasoningEffort`, `EffortChoice`, `ContextLimits`, `DEFAULT_CONTEXT_WINDOW`, `DEFAULT_MAX_TOOL_ROUNDS = 80`, `DEFAULT_VERIFY_TIMEOUT_SEC = 600` |
| Modell & Lauf-Optionen | L149–L384 | `ModelConfig`, `UsageStats`, `Mode` (`auto`/`manual`/`accept_edits`/`plan`), `RunOptions`, `AskQuestion`, `AskAnswer`, `PermissionDecision`, `SteerMessage`, `SteerSource`, `KeywordRulesApi`, `CompressMethod` |
| Lauf-Events & Stats | L385–L579 | `RunEvent` (Discriminated Union aller Live-Events), `RUN_END_REASONS` / `RunEndReason`, `ContextStats`, `WaitPhase`, `CacheRound`, `QualityProfile`, `EngineReport`, `PrewarmResult`, `AgentCore` |
| Tools & Hintergrundprozesse | L580–L704 | `ToolResult`, `ToolContext`, `BackgroundApi`, `BackgroundInfo`, `NotesApi`, `ToolDefinition` (`name`, `kind`, `description`, `parameters`, `readActions?`, `run`) |
| Einstellungen (Zod) | L705–L1400 | `ModelConfigSchema`, `ServerConfigSchema`, `WebConfigSchema`, `KnowledgeConfigSchema`, `McpConfigSchema`, `CommandRuleSchema`, `CustomKeywordRuleSchema`, `SettingsSchema` → `Settings` & `DEFAULT_SETTINGS` |
| Sitzungen, Projekte, Hooks | L1401–L1564 | `Session`, `SessionSummary`, `SessionMeta`, `RunSummary`, `ProjectDeleteResult`, `ForgeHooksSchema`, `ForgeProjectConfigSchema` (`forge.json`) |
| Server, Nutzung, Web | L1565–L1682 | `ModelInfo`, `ForgeError`, `ModelsInfo`, `ServerStatus`, `UsageEvent`, `UsageOverview`, `WebSearchHit`, `WebFetchResult` |
| Memory, Wissen, Skills, Anhänge | L1683–L1807 | `MemoryPoint`, `MemoryIndex`, `MemoryApi`, `KnowledgeHit`, `KnowledgeSourceStatus`, `KnowledgeProvider`, `KnowledgeApi`, `SkillInfo`, `SkillsApi`, `Attachment` |
| Backups, Diff, Sandkasten, Git | L1808–L1930 | `EditPreview`, `DiffLine`, `DiffHunk`, `FileBackupApi`, `RunChange`, `RunChanges`, `SandboxInfo`, `GitRunInfo`, `ForkResult`, `FileSuggestion` |
| Fokus, Direktiven, Lernen, Web-Save | L1931–L2071 | `LoopGuardKind`, `READ_TOOLS`, `RunTask`, `Directives`, `CustomKeywordRule`, `LearnFileOptions`, `LearnFileResult`, `LearnProgress`, `SavedPages` |
| Verify, Qualität, Reflexion, Notizen | L2072–L2271 | `CriticVerdict`, `TestGuardResult`, `VerifyPromptState`, `VerifyProjectInfo`, `Difficulty`, `Reflection`, `VerifyTier`, `RepoSymbol`, `KnownFix`, `HARNESS_*_PREFIX`-Konstanten |
| Steuern, Plan, Regeln, Rewind, Hooks | L2272–L2430 | `SLASH_COMMANDS`, `InitDraft`, `RewindPreview`, `RewindResult`, `RunFileDiff`, `RunFileCompare`, `HookApproval`, `HooksState`, `ChatSearchHit` |
| Updates, Komfort, Doktor, Backup | L2431–L2711 | `UpdateManifest`, `UpdateStatus`, `UpdateVersionList`, `PromptTemplate`, `DiffStat`, `DoctorReport`, `InterruptedRun`, `BackupPreview`, `BackupListing`, `AppCommand` |
| Unabhängiger Prüfer & Bg-Tasks | L2712–L2916 | `ProjectProfile`, `PrueferResult`, `PrueferTestInfo`, `RefereeVerdict`, `TrustLevel`, `TrustReport`, `PrueferQuestion`, `PrueferChoice`, `PrueferState`, `BgTaskStatus`, `BgTaskInfo` |

---

## Android-App (`mobile/`) & Sync mit PC

Die Android-App ist ein eigenständiges Vite + React + Capacitor-Projekt in `mobile/` (eigene `package.json`, eigene Tests `mobile/test/`, eigener Build `npm --prefix mobile run build`).

### Kommunikation mit dem PC (`src/main/remote.ts`)
- Verbindung per WebSocket (Standard-Port `7420`, JSON-Protokoll `REMOTE_PROTOCOL = 2`, nur private LAN/VPN-Adressen).
- **Anmeldung (Welle 74, `src/core/remote-sicher.ts`, von PC und App gemeinsam benutzt):** `hi` → `challenge` (PC beweist mit HMAC, dass er den Token kennt) →
  `auth` (App beweist es ebenso) → ab `hello` ist jede Nachricht AES-256-GCM-verschlüsselt. Der Token geht nie über das Netz. Alte Apps (`auth` mit Token) gehen am neuen
  PC weiter; die neue App benutzt den alten Weg nur zur Adresse aus dem QR-Code und nur, solange die Kopplung keine `pcId` hat. Änderst du Texte oder Reihenfolge dort,
  passen alte und neue Seite nicht mehr zusammen: Versionsnummer erhöhen.
- **PC finden:** `src/main/finden.ts` sagt den PC per mDNS (`_forge._tcp`, nie der Token) an, solange der Fernzugriff lauscht. App: `ForgeFindenPlugin.java` → `mobile/src/lib/finden.ts`;
  `verbinden.ts` versucht alle bekannten Adressen und Funde gleichzeitig, `state/verbindung.ts` hält den Zustand für die Bildschirme.
- **Koppeln per Antippen:** `src/main/kopplung.ts` ↔ `mobile/src/lib/koppeln.ts`, Dialog am PC `components/KopplungFrage.tsx`. `REMOTE_PAIR_*` nie in `ALLOWED_CALLS`/`FORWARD_EVENTS`.
  Beide Seiten bestätigen: „Erlauben“ am PC, „Stimmt“ am Handy (`koppelnStimmt`), sonst wird der Token verworfen.
- **Regeln beim Ändern:** Fremde Felder vor der Anmeldung nur mit `text()` lesen (nie `String(x)`), Ziele nur über `zielErlaubt`/`zielMerkbar` anwählen, nach der Anmeldung in der App nie Klartext
  annehmen, `apply()`/`stop()` nur über die gemeinsame Kette. Angriffe sind in `test/w74-verbinden-angriff.test.ts` nachgestellt, der Alltag am Handy in `mobile/test/w74-alltag.test.ts`.
- **`ALLOWED_CALLS` (Whitelist in `src/main/remote.ts`):** Nur hier freigegebene IPC-Kanäle darf die App aufrufen! Sensible PC-Kanäle (z. B. `SETTINGS_SET` für Server-Pfade, `HOOKS_*`, `DATADIR_*`, `BACKUP_*`, `MCP_TEST`, `UPDATE_SEND_TOKEN`) sind bewusst **nicht** freigegeben.
- **`FORWARD_EVENTS` (`src/main/remote.ts`):** Definiert, welche Main-Broadcasts (z. B. `RUN_EVENT`, `RUN_LIST_CHANGED`, `SESSIONS_CHANGED`, `PRUEFER_CHANGED`, `PERMISSION_RESOLVED`, `ASK_RESOLVED`) ans Handy weitergeleitet werden.
- **Bilder-Upload (Welle 54):** `IPC.ATTACH_VISION` und `IPC.ATTACH_SAVE_IMAGE` sind freigegeben (`MAX_MSG_BYTES = 16 MB`), Handy verkleinert Fotos > 1600 px lokal (`mobile/src/lib/image-upload.ts`).

### Gespiegelte / geteilte Dateien (PC ↔ Mobile)
Einige reine UI-Logik-Dateien werden zwischen PC und App geteilt oder per Test auf Gleichheit geprüft:
- `src/renderer/src/lib/codeview.ts` ↔ `mobile/src/lib/codeview.ts`
- `src/renderer/src/lib/trust.ts` ↔ `mobile/src/lib/trust.ts`
- `src/renderer/src/lib/features.ts`, `lib/takt.ts`, `lib/strom.ts`, `lib/live-schreiber.ts`, `lib/markdown.ts`, `lib/waitphases.ts`, `lib/titel-effekt.ts`, `components/schritte/sicht.ts`, `components/gedaechtnis/{art,daten}.ts`, `components/ui/{Icon,Zahl}.tsx`
  importiert die App direkt. Diese Dateien dürfen `core/types.ts` und `state/store.ts` nur als Typ einbinden, sonst wächst die App um die Prüfregeln (zod) bzw. den Store des PCs.
  Werte für beide liegen in kleinen Dateien ohne Importe (`core/lern-tags.ts`, `core/befehle.ts`).
- `src/core/run-end.ts` ↔ `mobile/src/state/reducer.ts` (`runEndToast`)

**Regel bei Änderungen:** Wenn du eine dieser Dateien, `RunEvent`, `PrueferState`, `AskQuestion` oder `remote.ts` änderst, prüfe auch `mobile/` (`npm --prefix mobile test && npm --prefix mobile run build`).
