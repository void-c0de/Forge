// IPC-Kanalnamen (SPEC 3.7). Von Main und Preload importiert.
export const IPC = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',
  SETTINGS_CHANGED: 'settings:changed', // main -> Fenster (nicht Fernzugriff), payload: Settings (z. B. Stichwort vom Modell angelegt)
  LLAMA_SWAP_FOUND: 'settings:llama-swap-found', // main -> Fenster (nicht Fernzugriff), payload: string (Ordner, den Forge selbst gefunden und eingetragen hat)
  MODELS_LIST: 'models:list',
  MODEL_PROBE: 'model:probe',
  SESSION_LIST: 'session:list',
  SESSION_GET: 'session:get',
  SESSION_CREATE: 'session:create', // invoke({ cwd, mode }) -> Session; cwd '' = "Kein Ordner": Main legt <Forge-Daten>/workspace/<JJJJ-MM-TT> an (Session.noFolder)
  SESSION_DELETE: 'session:delete',
  SESSION_RENAME: 'session:rename',
  SESSION_RETITLE: 'session:retitle', // Welle 74: invoke(id) -> RetitleResult („Titel neu finden“)
  PROJECTS_LIST: 'projects:list',
  PROJECT_PICK: 'project:pick',
  PROJECT_REMOVE: 'project:remove', // (cwd) => string[] (nur aus der Liste, loescht nichts auf der Platte)
  PROJECT_DELETE: 'project:delete', // Welle 18c: ({ cwd, chats: 'delete'|'move' }) => ProjectDeleteResult (Projekt dauerhaft weg; Wissen bleibt)
  APP_INFO: 'app:info', // () => { version, commit, builtAt }
  RUN_START: 'run:start', // invoke({ sessionId, userInput, mode, model, attachments?, keepSessionMode?, fromPlan? }) -> { runId }; keepSessionMode (Welle 7): Modus nur fuer diesen Lauf; fromPlan (Welle 14): letzte Antwort = Plan -> Todo-Liste
  STEP_ABORT: 'step:abort', // Welle 74: invoke({ runId, callId }) -> boolean (nur diesen laufenden Schritt abbrechen, der Auftrag laeuft weiter)
  RUN_ABORT: 'run:abort', // invoke(runId) -> { ok, status? }; ok false = lief hier nicht (mehr) (Sync-Fix PC/App; aeltere Main-Prozesse: undefined)
  RUN_STEER: 'run:steer', // Welle 14: invoke({ runId, text, attachments?, now? }) -> { ok, id?, error? }; Nachricht in den laufenden Auftrag einspeisen (bricht nicht ab; Welle 47: now = sofort, unterbricht nur die Modellantwort)
  RUN_STEER_NOW: 'run:steer-now', // Welle 47: invoke({ runId, id }) -> { ok, error? }; wartende Steuer-Nachricht sofort einspeisen (unterbricht nur die laufende Modellantwort, nicht den Auftrag)
  RUN_STEER_CANCEL: 'run:steer-cancel', // Welle 49: invoke({ runId, id }) -> { ok, error? }; wartende Steuer-Nachricht zurueckziehen (ok false = schon beim Modell angekommen)
  RUN_STEER_EDIT: 'run:steer-edit', // Welle 49: invoke({ runId, id, text }) -> { ok, error? }; Text einer wartenden Steuer-Nachricht aendern (Anhaenge bleiben)
  RUN_EDIT_MESSAGE: 'run:edit-message', // Welle 49: invoke({ sessionId, messageIndex, createdAt?, text?, runId?, files?, keepCopy? }) -> EditRunMessageResult; Auftraege der Unterhaltung stoppen (kein Folgeauftrag), Verlauf vor die Nachricht kuerzen, Text zurueck
  RUN_PREWARM: 'run:prewarm', // invoke({ sessionId? | cwd?, mode, model, open? }) -> { ok, skipped?, promptTokens?, cachedTokens?, ttlSec? }; Kontext vorwaermen (nur ohne aktiven Lauf); open (Welle 72) = Chat nur geoeffnet: nichts senden, ausser eine gesicherte Slot-Datei laesst sich laden
  USER_ACTIVITY: 'user:activity', // Welle 72: invoke({ typing? }) - der Benutzer tippt/bewegt die Maus/scrollt (Fenster und App, gedrosselt); fuer "Benutzer weg" (Pruefer, Lernen) bzw. "Hauptchat hat Pause" (/bg)
  RUN_LIST: 'run:list',
  RUN_LIVE: 'run:live', // Welle 74: invoke() -> LaufendStand (Fenster neu geladen: was laufende Auftraege gerade schreiben)
  PERMISSION_REPLY: 'permission:reply', // invoke({ runId, callId, allow, always, rule? }); rule (Welle 14) = Befehlsmuster dauerhaft fuer das Projekt erlauben
  ASK_REPLY: 'ask:reply', // Welle 21: invoke({ runId, askId, answers: AskAnswer[] }) -> boolean (Antwort auf eine Rueckfrage ask_user)
  ASK_PENDING: 'ask:pending', // Welle 21: invoke() -> { runId, askId, questions }[] (offene Rueckfragen, z. B. nach Neuladen)
  RUN_GPU_YIELD: 'run:gpuYield', // Welle 30 Punkt 2: invoke({ runId, pause, remember? }) -> boolean (Halter des GPU-Slots vorziehen bzw. Pruefung pausieren)
  CONTEXT_COMPRESS: 'context:compress',
  CONTEXT_COMPRESS_ABORT: 'context:compress-abort', // Welle 91: invoke({ sessionId }) -> boolean; laufendes Zusammenfassen dieses Chats abbrechen (der Verlauf bleibt, wie er war)
  FILE_READ: 'file:read',
  FILE_OPEN_EXTERNAL: 'file:openExternal',
  RUN_EVENT: 'run:event',
  RUN_LIST_CHANGED: 'run:listChanged',

  // ---- Welle 2 (PLAN-W2.md) - Vertrag, Implementierung durch Agent CORE ----
  // Fensterknoepfe (rahmenloses Fenster). invoke ohne Argumente; IS_MAXIMIZED -> boolean.
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE: 'window:maximize', // toggelt: maximieren <-> wiederherstellen
  WINDOW_CLOSE: 'window:close',
  WINDOW_GEMERKT: 'window:gemerkt', // invoke() - die Oberflaeche hat etwas in localStorage abgelegt: bald auf die Platte (main/gemerkt.ts)
  WINDOW_IS_MAXIMIZED: 'window:isMaximized',
  WINDOW_MAXIMIZED_CHANGED: 'window:maximizedChanged', // main -> renderer, payload: boolean
  // Modell-Liste mit Ladezustand/Fehlerobjekt (MODELS_LIST bleibt string[] fuer Altcode)
  MODELS_INFO: 'models:info', // invoke(o?: { refresh?: boolean }) -> ModelsInfo
  // llama-swap-Server
  SERVER_STATUS: 'server:status', // invoke() -> ServerStatus
  SERVER_START: 'server:start', // invoke() -> ServerStartResult
  SERVER_STOP: 'server:stop', // invoke() -> ServerStatus (wirkt nur, wenn Forge gestartet hat)
  SERVER_STATUS_CHANGED: 'server:statusChanged', // main -> renderer, payload: ServerStatus
  // Welle 13b: rechnet das Modell gerade (auch Nebenaufrufe: Lernen, Zusammenfassen, Vorwaermen)? main -> renderer, payload: boolean
  LLM_BUSY: 'llm:busy',
  // Welle 27 Punkt 6: ein fremder Aufruf hat den einzigen Cache-Platz belegt (Pruefer, Lernen, anderer Chat) - main -> renderer,
  // payload: { tag, label?, prevTag? }. Der Punkt "vorgewärmt" gilt danach nicht mehr.
  KV_SLOT_DISPLACED: 'kv:slotDisplaced',
  // Welle 27 Punkte 17/18: Engine-Werte (GET /running, /props) und Template-Selbsttest fuer den Kontext-Dialog - invoke() -> EngineReport
  ENGINE_INFO: 'engine:info',
  // Computer wach halten (powerSaveBlocker), nur fuer diese Sitzung
  KEEP_AWAKE_SET: 'keepAwake:set', // invoke(on: boolean) -> boolean (neuer Zustand)
  KEEP_AWAKE_GET: 'keepAwake:get', // invoke() -> boolean
  // Nutzungsuebersicht
  USAGE_STATS: 'usage:stats', // invoke(o: { range: UsageRange }) -> UsageOverview
  // ---- Phase 3: Gedaechtnis ----
  MEMORY_LIST: 'memory:list', // invoke() -> MemoryPoint[]
  MEMORY_DELETE: 'memory:delete', // invoke(id: string | string[]) -> void
  MEMORY_UPDATE: 'memory:update', // Welle 74: invoke({ id, title?, body?, project? }) -> MemoryPoint | null
  MEMORY_RESTORE: 'memory:restore', // Welle 74: invoke(MemoryPoint | MemoryPoint[]) -> MemoryPoint bzw. MemoryPoint[] ("Rückgängig" nach dem Vergessen)
  MEMORY_ADD: 'memory:add', // invoke({ title, body, tags?, project? }) -> MemoryPoint (manuell aus der UI)
  MEMORY_OPEN_FOLDER: 'memory:openFolder', // invoke() -> void (Ordner im Explorer)
  MEMORY_CHANGED: 'memory:changed', // main -> renderer, payload: MemoryPoint[]
  // Welle 11: Lernen aus Dateien
  MEMORY_LEARN_FILES: 'memory:learnFiles', // invoke({ paths?: string[], options? }) -> LearnFileResult[] (ohne paths: Datei-Dialog, mehrere)
  MEMORY_LEARN_DIR: 'memory:learnDir', // invoke({ force?: boolean }) -> LearnFileResult[] (Lernordner aus den Einstellungen; force = auch Unveraendertes)
  MEMORY_LEARN_PROGRESS: 'memory:learnProgress', // main -> renderer, payload: LearnProgress
  MEMORY_LEARNED_FILES: 'memory:learnedFiles', // invoke() -> LearnedFilesIndex
  // ---- Welle 6 (PLAN-W6.md) ----
  KNOWLEDGE_LIST: 'knowledge:list', // invoke() -> KnowledgeSourceStatus[]
  KNOWLEDGE_ADD: 'knowledge:add', // invoke({ path?: string, name?: string }) -> KnowledgeSourceStatus | null (ohne path: Ordnerdialog)
  KNOWLEDGE_REMOVE: 'knowledge:remove', // invoke(id) -> void (Quelle + Index loeschen)
  KNOWLEDGE_UPDATE: 'knowledge:update', // invoke({ id, enabled?, name?, exts? }) -> KnowledgeSourceStatus
  KNOWLEDGE_REINDEX: 'knowledge:reindex', // invoke(id?: string) -> KnowledgeSourceStatus[] (ohne id: alle)
  KNOWLEDGE_SEARCH: 'knowledge:search', // invoke({ query, limit?, sourceId? }) -> KnowledgeHit[] (UI-Probe)
  KNOWLEDGE_CHANGED: 'knowledge:changed', // main -> renderer, payload: KnowledgeSourceStatus[]
  SKILLS_LIST: 'skills:list', // invoke({ cwd?: string }) -> SkillInfo[]
  SKILLS_OPEN_FOLDER: 'skills:openFolder', // invoke({ scope: 'global'|'project', cwd?: string }) -> void (legt Ordner + Beispiel an)
  SKILLS_READ: 'skills:read', // invoke({ name, cwd?: string }) -> string | null
  SKILLS_ZURUECK: 'skills:zurueck', // Welle 92: invoke({ name, scope, cwd?, version }) -> { gesichert: string | null } (frühere Fassung der SKILL.md zurückholen; jetziger Stand bleibt als Fassung)
  FILES_PICK: 'files:pick', // invoke() -> string[] (Datei-Dialog, Mehrfachauswahl, absolute Pfade)
  // ---- Welle 31: Bilder (nur bei Modellen mit Bildverstaendnis) ----
  ATTACH_VISION: 'attachments:vision', // invoke({ model? }) -> boolean (versteht das aktuelle Modell Bilder? Einstellung + Server)
  ATTACH_SAVE_IMAGE: 'attachments:saveImage', // invoke({ name, base64 }) -> { image: ChatImage, path } (Zwischenablage, Grenze 10 MB)
  ATTACH_IMAGE_URL: 'attachments:imageUrl', // invoke({ file } | { path }) -> string | null (Vorschau als data:-URL)
  // ---- Welle 74: angefangene Nachrichten (Text und Zitate) ----
  DRAFTS_LOAD: 'drafts:load', // invoke() -> Entwuerfe (je Chat, 'neu' = neuer Chat)
  DRAFTS_SAVE: 'drafts:save', // invoke({ id, text?, zitate? }) - ohne beides wird der Entwurf vergessen
  // ---- Welle 7 (PLAN-W7.md) ----
  SESSION_SET_META: 'session:set-meta', // Welle 9: invoke({ sessionId, meta: SessionMeta }) -> SessionSummary
  SESSION_FORK: 'session:fork', // invoke({ sessionId, messageIndex }) -> ForkResult (Nachrichten 0..messageIndex-1 kopiert)
  SESSION_EXPORT: 'session:export', // invoke({ sessionId }) -> string | null (Speichern-Dialog, Markdown ohne Tool-Rohdaten; null = abgebrochen)
  FILES_SUGGEST: 'files:suggest', // invoke({ sessionId, query, limit? }) -> FileSuggestion[] (Fuzzy-Suche im Projekt, ignoriert node_modules/.git/out/dist)
  RUN_CHANGES: 'run:changes', // invoke(runId) -> RunChanges
  RUN_UNDO: 'run:undo', // invoke(runId) -> RunChanges (stellt Sicherungen wieder her, loescht neu angelegte Dateien)
  RUN_GIT_COMMIT: 'run:git-commit', // invoke({ runId, message }) -> RunChanges (Welle 12d: Commit-Vorschlag annehmen, nur Dateien des Laufs, nie push)
  RUN_GIT_UNDO: 'run:git-undo', // invoke(runId) -> RunChanges (Welle 12d: ueber git auf den Stand vor dem Lauf zuruecksetzen, Index bleibt)
  RUN_SANDBOX_APPLY: 'run:sandbox-apply', // invoke(runId) -> RunChanges (Welle 46c: Sandkasten-Diff in den Projektordner uebernehmen, Konflikte melden)
  RUN_SANDBOX_DISCARD: 'run:sandbox-discard', // invoke(runId) -> RunChanges (Welle 46c: Sandkasten verwerfen, Worktree entfernen)
  RUN_SANDBOX_FILE: 'run:sandbox-file', // invoke({ runId, path }) -> RunFileCompare (Welle 46c: Diff einer Datei Ausgangsstand -> Sandkasten)
  VERIFY_NOW: 'verify:now', // invoke({ sessionId }) -> { ok: boolean; output: string; command: string } (Pruefbefehl ausserhalb eines Laufs)
  VERIFY_PROMPT: 'verify:prompt', // nur fuer aeltere Fassungen der App: immer null (Welle 74, keine Karte mehr)
  VERIFY_REMEMBERED: 'verify:remembered', // invoke() -> { cwd, command, at }[] (von Forge still gemerkte Pruefbefehle)
  VERIFY_SET: 'verify:set', // invoke({ sessionId? | cwd?, command?, none?/never?, reset?, removeVerify? }) -> boolean (forge.json schreiben bzw. Entscheidung je Projekt merken)
  VERIFY_INFO: 'verify:info', // Welle 43: invoke({ sessionId? | cwd? }) -> VerifyProjectInfo (Einstellungen → Agent → Prüfbefehl, Knopf „Erkennen“)
  NOTIFY_TEST: 'notify:test', // invoke() -> boolean (Test-Benachrichtigung aus den Einstellungen)
  // ---- Welle 14 Teil 2: /init, Regel-Hierarchie, Zurueckspulen, Hunks ----
  // ---- Welle 74: Projekte mit mehreren Ordnern, Dateibaum, Datei-Ansicht (Typen: core/ordner-types.ts) ----
  PROJECTS_INFO: 'projects:info', // invoke() -> ProjectInfo[] (Name, Ordner, Rechte; Reihenfolge wie PROJECTS_LIST)
  PROJECT_SAVE: 'project:save', // invoke({ path?, name, folders: { path, access, create? }[] }) -> ProjectInfo (anlegen bzw. „Ordner verwalten“)
  FOLDERS_GET: 'folders:get', // invoke({ sessionId } | { project }) -> ChatFolders
  FOLDERS_SET: 'folders:set', // invoke({ where, action: FolderAction }) -> FolderChange
  FOLDERS_CHECK: 'folders:check', // invoke(paths) -> FolderStatus[] (eingefuegte/hineingezogene Pfade)
  FOLDERS_NOTICE: 'folders:notice', // invoke() -> string | null (einmal: die Ordnerliste oder die angefangenen Nachrichten waren beschaedigt)
  FOLDERS_RECENT: 'folders:recent', // invoke() -> { name, path }[]
  FOLDERS_PICK: 'folders:pick', // invoke({ multi?, title? }) -> string[] (Ordnerfenster des Systems)
  FOLDER_REVEAL: 'folders:reveal', // invoke({ scope, path }) (im Explorer zeigen; Pfad wird geprueft)
  FOLDERS_CHANGED: 'folders:changed', // main -> alle, ohne Inhalt (Ordner, Namen oder Rechte neu laden)
  TREE_LIST: 'tree:list', // invoke({ scope, folder, dir, offset? }) -> TreeList (eine Ebene)
  TREE_SEARCH: 'tree:search', // invoke({ scope, query }) -> TreeSearch
  TREE_WATCH: 'tree:watch', // invoke({ scope, dirs, file? } | null) (sichtbare Ordner beobachten)
  TREE_CHANGED: 'tree:changed', // main -> dieses Fenster, payload: TreeChange
  FILE_VIEW: 'file:view', // invoke({ scope, path }) -> DateiAnsicht
  // Vorschau (Typen: core/vorschau-types.ts) - nur lokale Fenster, NICHT ueber Fernzugriff
  VORSCHAU_STAND: 'vorschau:stand', // invoke(sessionId) -> VorschauStand
  VORSCHAU_OEFFNE: 'vorschau:oeffne', // invoke({ sessionId, adresse }) -> { ziel? , fehler?, extern? }
  VORSCHAU_ZU: 'vorschau:zu', // invoke({ sessionId, zu }) (in diesem Chat nicht mehr von selbst oeffnen)
  VORSCHAU_PUNKT: 'vorschau:punkt', // invoke({ sessionId, id }) -> PunktAnsicht (frueherer Stand, Arbeitsordner bleibt unberuehrt)
  VORSCHAU_FOTO: 'vorschau:foto', // invoke({ sessionId, rect?, name? }) -> { image, path } | null
  VORSCHAU_AUFNAHME: 'vorschau:aufnahme', // invoke({ sessionId }) -> StepImage | null (Screenshot als Zeile im Chat)
  VORSCHAU_ZURUECK: 'vorschau:zurueck', // invoke({ sessionId, id }) -> { name, dateien, konflikte, rueck } („Ab hier weiter“)
  VORSCHAU_ZURUECK_WEG: 'vorschau:zurueckWeg', // invoke({ sessionId, rueck }) -> { dateien, konflikte } („Rückgängig“ dazu)
  VORSCHAU_NOTIZ: 'vorschau:notiz', // invoke({ sessionId, op: NotizOp, lauf? }) -> SeitenNotiz[]
  VORSCHAU_EXTERN: 'vorschau:extern', // invoke({ sessionId } | { url }) (im gewoehnlichen Browser, nur auf Klick)
  VORSCHAU_ANTWORT: 'vorschau:antwort', // invoke({ id, ok, text?, stumm? }) (Antwort auf confirm/prompt der Seite)
  VORSCHAU_RUHE: 'vorschau:ruhe', // invoke({ an, zu }) (Seite anhalten, solange sie niemand sieht)
  VORSCHAU_EREIGNIS: 'vorschau:ereignis', // main -> lokale Fenster, payload: VorschauEreignis
  PROJECT_INIT_DRAFT: 'project:init-draft', // invoke({ sessionId }) -> InitDraft (Vorschlag fuer <Projekt>/FORGE.md, schreibt nichts)
  PROJECT_INIT_SAVE: 'project:init-save', // invoke({ sessionId, content, expectCurrent? }) -> { path } (erst nach Freigabe durch den Benutzer)
  RULES_GLOBAL_GET: 'rules:global-get', // invoke() -> { path, content } (globale FORGE.md im Datenordner)
  RULES_PROJECT_GET: 'rules:project-get', // Welle 74: invoke({ cwd }) -> { path, content, exists } (FORGE.md eines Projekts aus der Liste)
  RULES_PROJECT_SET: 'rules:project-set', // Welle 74: invoke({ cwd, content, expectCurrent }) -> { path, content, exists }
  RULES_GLOBAL_SET: 'rules:global-set', // invoke({ content, expectCurrent? }) -> { path, content }
  SESSION_REWIND_PREVIEW: 'session:rewind-preview', // invoke({ sessionId, messageIndex }) -> RewindPreview
  SESSION_REWIND: 'session:rewind', // invoke({ sessionId, messageIndex, files, keepCopy }) -> RewindResult (Verlauf ab N weg, Dateien zurueck)
  RUN_FILE_DIFF: 'run:file-diff', // invoke({ runId, path }) -> RunFileDiff (Aenderungsbloecke Sicherung -> jetzt)
  RUN_REVERT_HUNKS: 'run:revert-hunks', // invoke({ runId, path, hunks, hash }) -> RunFileDiff (abgewaehlte Bloecke verwerfen)
  RUN_FILE_COMPARE: 'run:file-compare', // QoL: invoke({ runId, path }) -> RunFileCompare (ganzer Text vorher/jetzt fuer den Diff unter der Fertig-Karte; nicht ueber Fernzugriff)
  RUN_RESTORE_FILE: 'run:restore-file', // QoL: invoke({ runId, path, force? }) -> RunChanges (nur diese Datei auf den Stand vor dem Lauf; neu angelegte loeschen; nicht ueber Fernzugriff)
  RUN_CLEAN_STRAY: 'run:clean-stray', // Welle 20: invoke(runId) -> { removed: string[]; kept: string[] } (vom Lauf angelegte Testprogramme im Projekt loeschen; nur auf Klick, nicht ueber Fernzugriff)
  // ---- Welle 14 Teil 3: Volltextsuche ueber Chats, Hooks pro Projekt - NICHT ueber Fernzugriff freigegeben ----
  SESSION_SEARCH: 'session:search', // invoke({ query, limit? }) -> ChatSearchHit[] (nur Oberflaeche; der Agent hat keinen Zugriff)
  HOOKS_STATE: 'hooks:state', // invoke({ sessionId } | { cwd }) -> HooksState (Hooks aus forge.json + Freigabe-Stand)
  HOOKS_DECIDE: 'hooks:decide', // invoke({ sessionId | cwd, hash, approve }) -> HooksState (Freigabe genau dieser Hooks bzw. ablehnen)
  HOOKS_LIST: 'hooks:list', // invoke() -> HookApproval[] (Einstellungen: alle Entscheidungen)
  HOOKS_REVOKE: 'hooks:revoke', // invoke({ cwd }) -> HookApproval[] (Entscheidung loeschen - Forge fragt wieder)
  // ---- Welle 15: Auto-Update ueber GitHub-Releases (src/main/updater.ts) - NICHT ueber Fernzugriff freigegeben ----
  UPDATE_STATUS: 'update:status', // invoke() -> UpdateStatus
  UPDATE_CHECK: 'update:check', // invoke() -> UpdateStatus ("Jetzt suchen"; mit oder ohne Token)
  UPDATE_INSTALL: 'update:install', // invoke({ whenIdle, build? }) (build = Welle 36: gewaehlte Version) -> UpdateStatus (Download + sha256, dann Austausch; whenIdle = nach dem laufenden Auftrag)
  UPDATE_CANCEL: 'update:cancel', // invoke() -> UpdateStatus (Download bzw. Warten abbrechen)
  UPDATE_VERSIONS: 'update:versions', // Welle 36: invoke() -> UpdateVersionList (versions.json des Releases; mit oder ohne Token)
  UPDATE_UMZUG: 'update:umzug', // Welle 74: invoke({ start, whenIdle? }) -> UpdateStatus (einzelne Forge.exe fest installieren; start:false = "Später")
  UPDATE_UNPIN: 'update:unpin', // Welle 36: invoke() -> UpdateStatus ("Neueste wieder zulassen", danach sofort pruefen)
  UPDATE_SET_TOKEN: 'update:setToken', // invoke({ token }) -> UpdateStatus ('' = Token loeschen; gespeichert per safeStorage)
  UPDATE_STATUS_CHANGED: 'update:statusChanged', // main -> lokale Fenster, payload: UpdateStatus
  // Welle 15 (App): Update-Token an GENAU ein verbundenes Handy (nur lokales Fenster, nie im Fernzugriff aufrufbar)
  UPDATE_SEND_TOKEN: 'update:sendToken', // invoke({ clientId }) -> { device } (nur Geraete im Heimnetz/VPN)
  UPDATE_TOKEN_PUSH: 'update:tokenPush', // PC -> genau ein Geraet (RemoteServer.pushToDevice), payload { token, pc }; nie an alle
  // ---- Fernzugriff (Android-App) ----
  REMOTE_STATUS: 'remote:status', // invoke() -> RemoteStatus
  REMOTE_SET_ENABLED: 'remote:setEnabled', // invoke(on: boolean) -> RemoteStatus (erzeugt beim ersten Mal das Token)
  REMOTE_NEW_TOKEN: 'remote:newToken', // invoke() -> RemoteStatus (neues Token, alle Geraete getrennt)
  REMOTE_KICK: 'remote:kick', // invoke(clientId) -> RemoteStatus
  REMOTE_PAIR_STATE: 'remote:pairState', // invoke() -> KopplungsFrage | null (nur lokale Fenster, nie aus der App)
  REMOTE_PAIR_ASK: 'remote:pairAsk', // main -> renderer, payload: KopplungsFrage | null (null = erledigt oder abgelaufen)
  REMOTE_PAIR_REPLY: 'remote:pairReply', // invoke({ id, erlauben }) -> boolean (nur lokale Fenster, nie aus der App)
  REMOTE_STATUS_CHANGED: 'remote:statusChanged', // main -> renderer, payload: RemoteStatus
  REMOTE_SNAPSHOT: 'remote:snapshot', // nur App: invoke() -> { runs, permissions, live } (Zustand beim Verbinden)
  REMOTE_PING: 'remote:ping', // nur App: invoke() -> { t } - Lebenszeichen beim Zurueckkehren in die App (Pruefung Welle 15)
  REMOTE_SEITE: 'remote:seite', // nur App: invoke({ sessionId, breite, adresse? }) -> SeitenBild (Webseite des Projekts als Bild in Handy-Breite, main/handy-dienste.ts)
  // Dieselbe Seite bedienbar (core/handy-seite.ts, main/handy-seite.ts), nur App: auf({ sessionId, breite, hoehe, dichte, dunkel?, adresse? }) -> SeiteOffen,
  // bild({ id, nach }) -> SeitenStand (wartet bis zu 8 s auf etwas Neues), tun({ id, nr, taten }) -> true, zu({ id })
  REMOTE_SEITE_AUF: 'remote:seite-auf',
  REMOTE_SEITE_BILD: 'remote:seite-bild',
  REMOTE_SEITE_TUN: 'remote:seite-tun',
  REMOTE_SEITE_ZU: 'remote:seite-zu',
  REMOTE_DATEI: 'remote:datei', // nur App: invoke({ name, base64 }) -> { path } (Datei vom Handy unter <Daten>/attachments/handy, hoechstens 8 MB)
  PERMISSION_RESOLVED: 'permission:resolved', // main -> alle, payload: { runId, callId } (Freigabe auf einem Geraet beantwortet)
  ASK_RESOLVED: 'ask:resolved', // Welle 21: main -> alle, payload: { runId, askId } (Rueckfrage beantwortet bzw. Lauf gestoppt)
  TITLE_CHANGED: 'session:title', // Welle 74: main -> alle, payload: TitleChanged (jeder Titelwechsel, von Forge oder vom Benutzer)
  SESSIONS_CHANGED: 'sessions:changed', // main -> alle, payload: null (Sitzungsliste von einem anderen Geraet geaendert)
  // ---- Gemeinsame Daten Windows <-> Linux (Dual-Boot) - NICHT ueber Fernzugriff freigegeben ----
  DATADIR_INFO: 'datadir:info', // invoke() -> DataDirInfo (aktiver Ordner, Zeiger, Sperr-Status)
  DATADIR_PICK: 'datadir:pick', // invoke() -> string | null (Ordnerdialog)
  DATADIR_CHECK: 'datadir:check', // invoke({ dir }) -> DataDirCheck (existiert, schreibbar, enthaelt Daten, Sperre)
  DATADIR_SET: 'datadir:set', // invoke({ dir: string | null, copy: boolean, overwrite: boolean }) -> DataDirSetResult (wirkt nach Neustart)
  DATADIR_TAKE_LOCK: 'datadir:takeLock', // invoke() -> DataDirInfo (Sperre bewusst uebernehmen)
  APP_RELAUNCH: 'app:relaunch', // invoke() -> void (Forge neu starten, z. B. nach Wechsel des Datenordners)
  // ---- Linux: Forge-Daten von Windows finden und gemeinsam nutzen (src/main/windata-ipc.ts) - NICHT ueber Fernzugriff ----
  WINDATA_SCAN: 'windata:scan', // invoke({ mount, interactive }) -> WinDataScan (Windows-Partitionen einbinden, Forge-Ordner suchen)
  WINDATA_OFFER: 'windata:offer', // invoke() -> WinDataScan | null (Angebot beim ersten Start; null = nichts anzubieten)
  WINDATA_ADOPT: 'windata:adopt', // invoke({ dir, drives }) -> WinAdoptResult (zusammenfuehren, Zeiger setzen; wirkt nach Neustart)
  WINDATA_DISMISS: 'windata:dismiss', // invoke() -> void ("Nicht mehr fragen")
  WINDATA_FSTAB_PREVIEW: 'windata:fstabPreview', // invoke({ device? }) -> FstabPlan (Vorschau der /etc/fstab-Zeile)
  WINDATA_FSTAB_APPLY: 'windata:fstabApply', // invoke({ device? }) -> { ok, message } (per pkexec eintragen, mit Sicherung)
  // ---- Welle 18 Paket A: Chat-Komfort - NICHT ueber Fernzugriff freigegeben (startet Programme am PC bzw. nur am PC verwaltet) ----
  // Welle 41: Rechtsklick-Menue fuer Dateien im Chat (nur Arbeitsordner der Sitzung bzw. <Daten>/attachments; NICHT ueber Fernzugriff)
  FILE_MENU_STAT: 'file:menuStat', // invoke({ sessionId, path }) -> FileMenuInfo (Pruefung erst beim Rechtsklick, nie beim Anzeigen)
  FILE_MENU_ACTION: 'file:menuAction', // invoke({ sessionId, path, action: 'open' | 'reveal' }) -> FileMenuActionResult
  FILE_OPEN_IN_EDITOR: 'file:openInEditor', // invoke({ sessionId, path, line? }) -> OpenInEditorResult (ui.editorCommand ohne Shell, Rueckfall Standardprogramm)
  TEMPLATES_LIST: 'templates:list', // invoke() -> PromptTemplate[] (<Datenordner>/templates.json)
  TEMPLATES_SAVE: 'templates:save', // invoke({ templates: PromptTemplate[] }) -> PromptTemplate[] (ganze Liste, geprueft, atomar)
  // ---- Welle 18 (Paket B): Loeschen mit "Rueckgaengig", Zoom - NICHT ueber Fernzugriff freigegeben ----
  SESSION_TRASH: 'session:trash', // invoke(id) -> { id, purgeAt } (verschwindet sofort aus allen Listen; endgueltig geloescht nach TRASH_KEEP_MS, ohne ui.keepDeletedChats nach TRASH_UNDO_MS + Puffer)
  SESSION_RESTORE: 'session:restore', // invoke(id) -> SessionSummary ("Rueckgaengig" und „Zurückholen“, solange noch nicht endgueltig geloescht)
  SESSION_TRASH_LIST: 'session:trash-list', // Welle 83: invoke() -> TrashedChat[] (neueste zuerst; nur am PC)
  SESSION_PURGE: 'session:purge', // Welle 83: invoke(ids: string[]) -> string[] (endgueltig geloescht; nur am PC)
  WINDOW_SET_ZOOM: 'window:setZoom', // invoke(factor) -> number (webContents.setZoomFactor, gespeichert als ui.zoom; Strg +/−/0 macht der Main selbst)
  // ---- Welle 18 C: Forge-Doktor, verwaister Modellserver, Fortsetzen nach Absturz, Datensicherung - NICHT ueber Fernzugriff ----
  DOCTOR_RUN: 'doctor:run', // invoke() -> DoctorReport (Ampel je Punkt mit "Was tun?")
  SERVER_KILL_ORPHAN: 'server:killOrphan', // invoke({ pid }) -> OrphanKillResult (nur eine gerade als verwaist erkannte PID; nie pkill)
  RUN_INTERRUPTED: 'run:interrupted', // invoke() -> InterruptedRun[] (Auftraege, die beim letzten Beenden noch liefen)
  RUN_INTERRUPTED_DISMISS: 'run:interruptedDismiss', // invoke({ sessionId }) -> InterruptedRun[] (Hinweis "Weiter" geschlossen)
  BACKUP_EXPORT: 'backup:export', // invoke() -> BackupExportResult | null (Speichern-Dialog; null = abgebrochen)
  BACKUP_PICK: 'backup:pick', // invoke() -> BackupPreview | null (Datei-Dialog + Vorschau)
  BACKUP_PREVIEW: 'backup:preview', // invoke({ file }) -> BackupPreview (nur zuletzt gewaehlte Datei oder automatische Sicherung)
  BACKUP_IMPORT: 'backup:import', // invoke({ file, mode }) -> BackupImportResult (merge = zusammenfuehren, replace = ersetzen; danach Neustart)
  BACKUP_LIST: 'backup:list', // invoke() -> BackupListing (automatische Sicherungen im Datenordner)
  BACKUP_NOW: 'backup:now', // invoke() -> BackupExportResult (jetzt in den Ordner der automatischen Sicherungen)
  BACKUP_OPEN_FOLDER: 'backup:openFolder', // invoke() -> void
  // ---- Welle 18 (Paket D): Hintergrund (src/main/background-wire.ts) - NICHT ueber Fernzugriff freigegeben ----
  APP_COMMAND: 'app:command', // main -> lokale Fenster, payload: AppCommand (openFolder = Ordner abholen, openSession = Chat zeigen)
  APP_TAKE_OPEN_FOLDER: 'app:takeOpenFolder', // invoke() -> OpenFolderTake (Ordner aus "Mit Forge öffnen", einmalig abholen)
  OPEN_WITH_STATUS: 'openWith:status', // invoke() -> OpenWithStatus ("Mit Forge öffnen" eingetragen? Einstellungen → Darstellung)
  // ---- Welle 19 Punkte 3-5: unabhaengiger Pruefer (src/main/pruefer-flow.ts) - auch ueber Fernzugriff (App) ----
  PRUEFER_START: 'pruefer:start', // invoke({ sessionId, runId? }) -> { ok: boolean; error?: string } (Knopf "Unabhängig prüfen")
  PRUEFER_STATE: 'pruefer:state', // invoke({ sessionId }) -> PrueferState | null (letzter Stand/Bericht dieses Chats)
  PRUEFER_ANSWER: 'pruefer:answer', // invoke({ sessionId, questionId, choice, note? }) -> boolean (Antwort auf "mehrdeutig")
  PRUEFER_STOP: 'pruefer:stop', // invoke({ sessionId }) -> boolean
  PRUEFER_CHANGED: 'pruefer:changed', // main -> renderer/App, payload: PrueferState
  PRUEFER_TESTS: 'pruefer:tests', // invoke({ sessionId }) -> { cwd, tests: PrueferTestInfo[] } | null (Gegenpruefung F4: "Prüftests verwalten")
  PRUEFER_TESTS_ACTION: 'pruefer:testsAction', // invoke({ sessionId, action: 'discard' | 'accept' | 'reset', file? }) -> boolean
  // ---- Welle 43: MCP-Server testen (nur lokale Fenster, NICHT ueber Fernzugriff freigegeben) ----
  MCP_TEST: 'mcp:test', // invoke(cfg: McpServerConfig) -> McpServerStatus
  // ---- Welle 53: Hintergrund-Aufgaben (wie bei Claude Code, lokal mit Hauptchat-Vorrang) ----
  BG_TASK_START: 'bgTask:start', // invoke({ sessionId?, cwd?, prompt, mode?, model?, sandbox?, attachments? }) -> BgTaskInfo (eigener Chat)
  BG_TASK_LIST: 'bgTask:list', // invoke({ sessionId? }) -> BgTaskInfo[]
  BG_TASK_STOP: 'bgTask:stop', // invoke({ id }) -> boolean
  BG_TASK_DISMISS: 'bgTask:dismiss', // invoke({ id }) -> boolean
  BG_TASK_MOVE: 'bgTask:move', // Welle 74: invoke({ runId }) -> { ok, error? } („In den Hintergrund“: laufender oder wartender Auftrag)
  BG_TASK_FRONT: 'bgTask:front', // Welle 74: invoke({ id }) -> { ok, error? } („Zurückholen“)
  BG_TASK_STEP: 'bgTask:step', // Welle 74: invoke({ runId, callId }) -> { ok, id?, error? } (nur diesen laufenden Befehl)
  BG_TASK_OUTPUT: 'bgTask:output', // Welle 74: invoke({ id, zusehen }) -> string (bisherige Ausgabe; zusehen = Neues als Ereignis schicken)
  BG_TASK_OUTPUT_ADDED: 'bgTask:outputAdded', // main -> renderer, payload: { id, text } (gebuendelt, nur waehrend zusehen)
  BG_TASKS_CHANGED: 'bgTask:changed', // main -> renderer, payload: BgTaskInfo[]
  // ---- Welle 96: Sprechen statt tippen (src/main/sprache-wire.ts) - nur lokale Fenster, NICHT ueber Fernzugriff freigegeben ----
  SPRACHE_STAND: 'sprache:stand', // invoke() -> SprachStand (geladen? wie viel? keine Anfrage ins Netz)
  SPRACHE_LADEN: 'sprache:laden', // invoke() -> SprachStand (Klick auf „Laden“: einzige Stelle, die Dateien holt; Fortschritt als Ereignis)
  SPRACHE_ABBRECHEN: 'sprache:abbrechen', // invoke() -> SprachStand (anhalten; das Geladene bleibt zum Fortsetzen)
  SPRACHE_LOESCHEN: 'sprache:loeschen', // invoke() -> SprachStand (Ordner <Datenordner>/sprache entfernen)
  SPRACHE_START: 'sprache:start', // invoke() -> SprachStart (Aufnahme beginnt; startet den Arbeiter, falls noetig)
  SPRACHE_TON: 'sprache:ton', // send(id, Float32Array) Fenster -> main: ein Stueck Ton (16 kHz, ein Kanal), nur im Arbeitsspeicher
  SPRACHE_ENDE: 'sprache:ende', // invoke({ id, verwerfen? }) -> string (ganzer Text; '' nach Verwerfen)
  SPRACHE_MIKRO: 'sprache:mikro', // invoke() -> MikroStatus (sperrt das System das Mikrofon?)
  SPRACHE_MIKRO_OEFFNEN: 'sprache:mikroOeffnen', // invoke() -> boolean (Windows: Datenschutz-Einstellungen des Mikrofons oeffnen)
  SPRACHE_EREIGNIS: 'sprache:ereignis' // main -> das aufnehmende Fenster, payload: SprachEreignis
} as const

/** Kanaele, nach denen sich die Sitzungsliste auf allen Geraeten aendert. */
export const SESSION_MUTATIONS: ReadonlySet<string> = new Set([
  IPC.SESSION_CREATE, IPC.SESSION_DELETE, IPC.SESSION_RENAME, IPC.SESSION_SET_META, IPC.SESSION_FORK, IPC.PROJECT_REMOVE
])
