// Typ der Preload-API `window.forge` (Agent B definiert, Agent A implementiert in src/preload/index.ts).
// Vertragstypen kommen aus src/core/types.ts (einzige Quelle der Wahrheit, SPEC Abschnitt 3).
import type {
  
  VerifyProjectInfo,
  EngineReport,
  PrueferState,
  PrueferChoice,
  PrueferTestInfo,
  BgTaskInfo,
  ChatMessage, ChatImage, CompressMethod, ContextStats, Mode, ModelConfig, RunEvent, RunSummary, Session, SessionSummary, TrashedChat,
  Settings, ToolCall, Role, UsageStats, PrewarmResult,
  ModelInfo, ModelsInfo, ForgeError, ServerStatus, ServerStartResult, UsageRange, UsageOverview, UsageEvent, MemoryPoint,
  KnowledgeSourceStatus, KnowledgeHit, SkillInfo, Attachment,
  EditPreview, RunChanges, ForkResult, FileSuggestion, SessionMeta,
  InitDraft, RewindPreview, RewindResult, EditRunMessageResult, RunFileDiff, RunFileCompare, DiffHunk, DiffLine, PermissionDecision,
  LearnFileOptions, LearnFileResult, LearnedFilesIndex, LearnProgress, RemoteStatus, KopplungsFrage,
  DataDirInfo, DataDirCheck, DataDirSetResult, PathMapRule, WinDataScan, WinAdoptResult, FstabPlan, WinDataCandidate, NtfsPartition,
  ChatSearchHit, ChatSearchMatch, HooksState, HookApproval, ForgeHooks, HookEntry, HookEvent,
  UpdateStatus, UpdateOffer, UpdateBuildInfo, UpdateVersionList, ContextWindowSource,
  OpenInEditorResult, PromptTemplate, FileMenuInfo, FileMenuAction, FileMenuActionResult,
  OrphanKillResult, InterruptedRun, DoctorReport, BackupExportResult, BackupPreview, BackupImportMode, BackupImportResult, BackupListing,
  AppCommand, OpenFolderTake, OpenWithStatus, AskAnswer, AskQuestion,
  McpServerConfig, McpServerStatus
} from '../core/types'
import type { MikroStatus, SprachEreignis, SprachStand, SprachStart } from '../core/sprache'
export { DEFAULT_SETTINGS } from '../core/types'
export type {
  ChatMessage, CompressMethod, ContextStats, Mode, ModelConfig, RunEvent, RunSummary, Session, SessionSummary, ToolCall, Role, UsageStats,
  ModelInfo, ModelsInfo, ForgeError, ServerStatus, ServerStartResult, UsageRange, UsageOverview, UsageEvent, MemoryPoint,
  KnowledgeSourceStatus, KnowledgeHit, SkillInfo, Attachment,
  EditPreview, RunChanges, ForkResult, FileSuggestion,
  InitDraft, RewindPreview, RewindResult, EditRunMessageResult, RunFileDiff, RunFileCompare, DiffHunk, DiffLine, PermissionDecision,
  LearnFileOptions, LearnFileResult, LearnedFilesIndex, LearnProgress, RemoteStatus, KopplungsFrage,
  DataDirInfo, DataDirCheck, DataDirSetResult, PathMapRule, WinDataScan, WinAdoptResult, FstabPlan, WinDataCandidate, NtfsPartition,
  ChatSearchHit, ChatSearchMatch, HooksState, HookApproval, ForgeHooks, HookEntry, HookEvent,
  UpdateStatus, UpdateOffer, UpdateBuildInfo, ContextWindowSource,
  OpenInEditorResult, PromptTemplate, FileMenuInfo, FileMenuAction, FileMenuActionResult,
  AppCommand, OpenFolderTake, OpenWithStatus,
  McpServerConfig, McpServerStatus
}

export type { Settings }
// Welle 18c: Projekt loeschen
import type { RetitleResult, TitleChanged, ProjectChatsAction, ProjectDeleteResult, QualityProfile, EffortChoice } from '../core/types'
export type { ProjectChatsAction, ProjectDeleteResult }

// ---------------------------------------------------------------------------
// Preload-API (SPEC 3.8)
// ---------------------------------------------------------------------------
export interface ForgeApi {
  settings: { get(): Promise<Settings>; set(s: Settings): Promise<Settings>; onChanged?(cb: (s: Settings) => void): () => void; onLlamaSwapFound?(cb: (ordner: string) => void): () => void }
  // Welle 15 Punkt 8: source = woher das Kontextfenster stammt ('estimated' = Server meldet n_ctx nicht), modelFallback = eingestellte
  // Modell-ID fehlt auf dem Server (Forge nutzt used; text = Hinweis)
  models: { list(): Promise<string[]>; probe(): Promise<{ ok: boolean; contextWindow: number; source?: ContextWindowSource; error?: string; modelFallback?: { wanted: string; used: string; text: string } }> }
  sessions: {
    list(): Promise<SessionSummary[]>
    get(id: string): Promise<Session>
    create(o: { cwd: string; mode: Mode; loose?: boolean; /** „Weiterbauen“ ohne Ordner: Kennung des Gedächtnis-Eintrags, dessen Arbeitsordner weiter gilt */ gedaechtnisEintrag?: string; folders?: import('../core/types').ProjectFolder[] }): Promise<Session>
    delete(id: string): Promise<void>
    rename(id: string, title: string): Promise<void>
    /** Welle 74: „Titel neu finden“ - fragt sofort, wenn der Server den Chat noch im Speicher hat, sonst nach der naechsten Antwort. */
    retitle(id: string): Promise<RetitleResult>
    /** Welle 74: jeder Titelwechsel (von Forge oder selbst umbenannt), egal auf welchem Geraet. */
    onTitle(cb: (e: TitleChanged) => void): () => void
    // Welle 7
    fork(o: { sessionId: string; messageIndex: number }): Promise<ForkResult>
    export(o: { sessionId: string }): Promise<string | null>
    // Welle 9
    setMeta(o: { sessionId: string; meta: SessionMeta }): Promise<SessionSummary>
    // Welle 14 Teil 2: Zurueckspulen bis Nachricht N (Verlauf + Dateien). Optional (Mock/alte Hauptprozesse).
    // createdAt/text: so findet der Hauptprozess dieselbe Nachricht, auch wenn die Anzeige lokale Hinweiszeilen enthaelt
    rewindPreview?(o: { sessionId: string; messageIndex: number; createdAt?: number; text?: string }): Promise<RewindPreview>
    rewind?(o: { sessionId: string; messageIndex: number; createdAt?: number; text?: string; files: boolean; keepCopy: boolean }): Promise<RewindResult>
    /** Welle 14 Teil 3: Volltextsuche ueber alle Chats (Titel + sichtbarer Text von Nutzer/Assistent). Nur Oberflaeche. Optional. */
    search?(o: { query: string; limit?: number }): Promise<ChatSearchHit[]>
    /** Welle 18: Loeschen mit "Rueckgaengig" - verschwindet sofort, endgueltig erst nach purgeAt (Welle 83: 30 Tage). Optional (Mock/alte Hauptprozesse). */
    trash?(id: string): Promise<{ id: string; purgeAt: number }>
    /** Welle 18: "Rueckgaengig" nach trash (solange noch nicht endgueltig geloescht). */
    restore?(id: string): Promise<SessionSummary>
    /** Welle 83: geloeschte Chats, die sich noch zurueckholen lassen (neueste zuerst), und sofort endgueltig loeschen (liefert, was weg ist). */
    trashList?(): Promise<TrashedChat[]>
    purge?(ids: string[]): Promise<string[]>
  }
  projects: {
    list(): Promise<string[]>; pick(): Promise<string | null>; remove(cwd: string): Promise<string[]>
    /** Welle 18c: Projekt dauerhaft loeschen - Chats mitloeschen ('delete') oder nach "Ohne Projekt" ('move'); Wissen bleibt. Optional (Mock/alt). */
    delete?(o: { cwd: string; chats: ProjectChatsAction }): Promise<ProjectDeleteResult>
  }
  // Welle 15: build = Nummer der GitHub-Action (0 = lokal gebaut), sha = voller Commit (aeltere Hauptprozesse: fehlen)
  app: { info(): Promise<{ version: string; commit: string; builtAt: string; build?: number; hotfix?: number; sha?: string }> }
  /** Welle 15: Auto-Update ueber GitHub-Releases (nur am PC, nicht ueber den Fernzugriff). Optional (Mock/alte Hauptprozesse). */
  updates?: {
    status(): Promise<UpdateStatus>
    /** "Jetzt pruefen" (ohne Token keine Anfrage) */
    check(): Promise<UpdateStatus>
    /** Laden + sha256 pruefen + austauschen; whenIdle = erst nach dem laufenden Auftrag. Laeuft einer und whenIdle fehlt -> Fehler. */
    install(o: { whenIdle: boolean; build?: number }): Promise<UpdateStatus>
    cancel(): Promise<UpdateStatus>
    /** Token speichern (verschluesselt); '' = loeschen. Danach wird sofort geprueft. */
    setToken(o: { token: string }): Promise<UpdateStatus>
    onStatus(cb: (s: UpdateStatus) => void): () => void
    /** Welle 15 (App): gespeicherten Token an genau dieses verbundene Handy schicken (nur Heimnetz/VPN). Optional (alte Hauptprozesse). */
    sendToken?(o: { clientId: string }): Promise<{ device: string }>
    /** Welle 36: Liste der behaltenen Builds (versions.json); nur mit Token. Optional (alte Hauptprozesse). */
    versions?(): Promise<UpdateVersionList>
    /** Welle 36: "Neueste wieder zulassen" - Festhalten einer gewaehlten aelteren Version aufheben, danach sofort pruefen. */
    unpin?(): Promise<UpdateStatus>
    /** Welle 74 (Windows, einzelne Forge.exe): fest installieren (start) bzw. nicht noch einmal von selbst anbieten (start: false). */
    umzug?(o: { start: boolean; whenIdle?: boolean }): Promise<UpdateStatus>
  }
  runs: {
    // Welle 6: attachments = absolute Pfade angehaengter Referenzdateien (Main liest sie)
    // Welle 14: fromPlan = "Umsetzen" (letzte Antwort = Plan -> Todo-Liste)
    start(o: { sessionId: string; userInput: string; mode: Mode; model: string; attachments?: string[]; zitate?: import('../core/zitat').NachrichtZitate; keepSessionMode?: boolean; fromPlan?: boolean; /** „Weiterbauen“: dieser Gedächtnis-Eintrag liegt der Nachricht als Anhang bei */ gedaechtnisEintrag?: string; fortsetzen?: 'weiter' | 'anders'; profile?: QualityProfile; effort?: EffortChoice; sandbox?: boolean }): Promise<{ runId: string; title?: string }> // Welle 26b: title = Sitzungstitel nach dem Senden
    abort(runId: string): Promise<void>
    /** Welle 74: nur diesen laufenden Schritt abbrechen (der Auftrag läuft weiter). Fehlt = ältere Version. */
    abortStep?(o: { runId: string; callId: string }): Promise<boolean>
    /** Welle 14: Nachricht in den laufenden Auftrag einspeisen (vor der naechsten Modellrunde, bricht nicht ab). ok false = laeuft nicht mehr. Optional (Mock/alte Hauptprozesse). */
    steer?(o: { runId: string; text: string; attachments?: string[]; zitate?: import('../core/zitat').NachrichtZitate; now?: boolean }): Promise<{ ok: boolean; id?: string; error?: string }>
    /** Welle 47 "Jetzt senden": wartende Steuer-Nachricht sofort einspeisen (unterbricht nur die Modellantwort). */
    steerNow?(o: { runId: string; id: string }): Promise<{ ok: boolean; error?: string }>
    /** Welle 49: wartende Steuer-Nachricht zurueckziehen bzw. ihren Text aendern. ok false = schon beim Modell angekommen. */
    steerCancel?(o: { runId: string; id: string }): Promise<{ ok: boolean; error?: string }>
    steerEdit?(o: { runId: string; id: string; text: string }): Promise<{ ok: boolean; error?: string }>
    /** Welle 49: Bearbeiten waehrend des Laufs / Rückgängig senden - Auftraege stoppen (kein Folgeauftrag), Verlauf vor die Nachricht kuerzen. */
    editMessage?(o: { sessionId: string; messageIndex: number; createdAt?: number; text?: string; runId?: string; files?: boolean; keepCopy?: boolean }): Promise<EditRunMessageResult>
    /** Welle 30 Punkt 2: Halter des GPU-Slots vorziehen bzw. "Prüfung pausieren und weiterarbeiten?" beantworten (remember = merken). */
    gpuYield?(o: { runId: string; pause: boolean; remember?: boolean }): Promise<boolean>
    /** Kontext vorwaermen (System + Tools + Verlauf in den KV-Cache, max_tokens 1). Nur ohne aktiven Lauf und bei laufendem Server. */
    /** open (Welle 72) = Chat nur geoeffnet: es wird nichts gesendet, nur nachgesehen bzw. eine Slot-Sicherung geladen. */
    prewarm(o: { sessionId?: string; cwd?: string; /** selbst gewaehlte Ordner eines neuen Chats ohne Projekt */ folders?: import('../core/types').ProjectFolder[]; mode: Mode; model: string; open?: boolean }): Promise<PrewarmResult>
    /** Welle 72: der Benutzer ist da (gedrosselt gemeldet); typing = er tippt in einem Textfeld. */
    activity?(o: { typing: boolean }): Promise<void>
    list(): Promise<RunSummary[]>
    /** Welle 74: Text, Schritt und Etappen laufender Auftraege (nach dem Neuladen des Fensters). Optional (Mock). */
    live?(): Promise<import('../core/lauf-puffer').LaufendStand>
    onEvent(cb: (e: RunEvent) => void): () => void
    onListChanged(cb: (r: RunSummary[]) => void): () => void
    /** Welle 18 C: Auftraege, die beim letzten Beenden von Forge noch liefen (Hinweis "Weiter"). Optional (Mock/alte Hauptprozesse). */
    interrupted?(): Promise<InterruptedRun[]>
    dismissInterrupted?(o: { sessionId: string }): Promise<InterruptedRun[]>
  }
  // Welle 14: rule = Befehlsmuster dauerhaft fuer das Projekt erlauben ("Immer erlauben: npm test")
  // Welle 14 Teil 2: hunks = IDs der angenommenen Aenderungsbloecke (EditPreview.hunks); fehlt = ganze Aenderung
  permissions: { reply(o: { runId: string; callId: string; allow: boolean; always: boolean; rule?: string; hunks?: number[] }): Promise<void> }
  // Welle 21: Rueckfragen mit Antwort-Auswahl (Tool ask_user). reply -> false = schon beantwortet bzw. Lauf beendet.
  asks: {
    reply(o: { runId: string; askId: string; answers: AskAnswer[] }): Promise<boolean>
    pending(): Promise<{ runId: string; askId: string; questions: AskQuestion[] }[]>
    onResolved(cb: (p: { runId: string; askId: string }) => void): () => void
  }
  context: {
    /** Welle 91: id = Kennung der Zeile im Chat; before/after = Token vorher/nachher, text = die Zusammenfassung, wie das Modell sie bekommt (fehlen bei einem aelteren Hauptprozess). */
    compress(o: { sessionId: string; method: CompressMethod; /** Welle 87: Text hinter „/komprimieren“ */ fokus?: string; id?: string }): Promise<{ removedTokens: number; stats: ContextStats; before?: number; after?: number; text?: string }>
    /** Welle 91: laufendes Zusammenfassen dieses Chats abbrechen (fehlt bei einem aelteren Hauptprozess). */
    compressAbort?(o: { sessionId: string }): Promise<boolean>
  }
  files: {
    read(o: { sessionId: string; path: string }): Promise<{ path: string; content: string; language: string }>
    openExternal(absPath: string): Promise<void>
    /** Welle 18: Datei des Projekts im eigenen Editor oeffnen (ui.editorCommand), Rueckfall Standardprogramm. Optional (Mock/alt). */
    openInEditor?(o: { sessionId: string; path: string; line?: number }): Promise<OpenInEditorResult>
    /** Welle 41: Rechtsklick auf eine Datei im Chat - Pfad pruefen (nur Arbeitsordner/Forge-Anhaenge). Optional (Mock/alt). */
    menuStat?(o: { sessionId: string; path: string }): Promise<FileMenuInfo>
    /** Welle 41: Datei mit dem Standardprogramm oeffnen bzw. im Dateimanager zeigen. Optional (Mock/alt). */
    menuAction?(o: { sessionId: string; path: string; action: FileMenuAction }): Promise<FileMenuActionResult>
  }
  // ---- Welle 2 (PLAN-W2.md) ----
  window: {
    minimize(): Promise<void>
    maximize(): Promise<void> // toggelt
    close(): Promise<void>
    isMaximized(): Promise<boolean>
    onMaximizedChanged(cb: (maximized: boolean) => void): () => void
    /** Welle 18: Zoom setzen (1 = 100 %, begrenzt auf ZOOM_MIN..ZOOM_MAX) und als ui.zoom speichern; liefert den gesetzten Wert. Optional. */
    setZoom?(factor: number): Promise<number>
    /** Welle 77: etwas in localStorage abgelegt - bald auf die Platte schreiben, damit es auch einen Absturz uebersteht. Optional. */
    gemerkt?(): Promise<void>
  }
  modelsInfo: { get(o?: { refresh?: boolean }): Promise<ModelsInfo> }
  server: {
    /** genau: samt anderen Modell-Servern auf diesem PC (startet dafuer Hilfsprogramme); sonst nur „antwortet er noch?“. */
    status(o?: { genau: boolean }): Promise<ServerStatus>
    start(): Promise<ServerStartResult>
    stop(): Promise<ServerStatus>
    onStatusChanged(cb: (s: ServerStatus) => void): () => void
    /** Welle 13b: rechnet das Modell gerade (auch Lernen/Zusammenfassen/Vorwaermen)? Optional (aeltere Hauptprozesse/Mock). */
    onLlmBusy?(cb: (busy: boolean) => void): () => void
    /** Welle 27 Punkt 6: fremder Aufruf hat den Cache-Platz belegt ("vorgewärmt" gilt nicht mehr). Optional (Mock/alt). */
    onSlotDisplaced?(cb: (p: { tag: string; label?: string; prevTag?: string }) => void): () => void
    /** Welle 27 Punkte 17/18: Engine-Werte und Template-Selbsttest (Kontext-Dialog). Optional (Mock/alt). */
    engineInfo?(): Promise<EngineReport>
    /** Welle 18 C: verwaisten Modellserver beenden (nur eine PID aus ServerStatus.orphanModelProcesses). Optional (alte Hauptprozesse). */
    killOrphan?(o: { pid: number }): Promise<OrphanKillResult>
  }
  keepAwake: { set(on: boolean): Promise<boolean>; get(): Promise<boolean> }
  usage: { stats(o: { range: UsageRange }): Promise<UsageOverview> }
  // ---- Phase 3: Gedaechtnis ----
  memory: {
    list(): Promise<MemoryPoint[]>
    delete(id: string | string[]): Promise<void>
    add(o: { title: string; body: string; tags?: string[]; project?: string | null }): Promise<MemoryPoint>
    /** Welle 74: Eintrag an Ort und Stelle ändern bzw. nach dem Vergessen zurückholen. Fehlt = ältere Version. */
    update?(o: { id: string; title?: string; body?: string; project?: string | null; tags?: string[]; /** Welle 85: „In jedem Chat zeigen“ an (benutzer) bzw. aus (null) */ art?: 'benutzer' | null }): Promise<MemoryPoint | null>
    restore?(p: MemoryPoint): Promise<MemoryPoint>
    restoreAll?(p: MemoryPoint[]): Promise<MemoryPoint[]>
    openFolder(): Promise<void>
    onChanged(cb: (points: MemoryPoint[]) => void): () => void
    // Welle 11
    learnFiles(o?: { paths?: string[]; options?: LearnFileOptions }): Promise<LearnFileResult[]>
    learnDir(o?: { force?: boolean }): Promise<LearnFileResult[]>
    learnedFiles(): Promise<LearnedFilesIndex>
    onLearnProgress(cb: (p: LearnProgress) => void): () => void
  }
  // ---- Welle 6 (PLAN-W6.md) ----
  knowledge: {
    list(): Promise<KnowledgeSourceStatus[]>
    add(o?: { path?: string; name?: string }): Promise<KnowledgeSourceStatus | null>
    remove(id: string): Promise<void>
    update(o: { id: string; enabled?: boolean; name?: string; exts?: string[] }): Promise<KnowledgeSourceStatus>
    reindex(id?: string): Promise<KnowledgeSourceStatus[]>
    search(o: { query: string; limit?: number; sourceId?: string }): Promise<KnowledgeHit[]>
    onChanged(cb: (s: KnowledgeSourceStatus[]) => void): () => void
  }
  skills: {
    list(o?: { cwd?: string }): Promise<SkillInfo[]>
    openFolder(o: { scope: 'global' | 'project'; cwd?: string }): Promise<void>
    read(o: { name: string; cwd?: string }): Promise<string | null>
    /** Welle 92: frühere Fassung der SKILL.md zurückholen (nur auf Klick). gesichert = Fassung mit dem Stand von eben (zum Rückgängigmachen). Optional (App). */
    zurueck?(o: { name: string; scope: 'global' | 'project'; cwd?: string; version: string }): Promise<{ gesichert: string | null }>
  }
  files2: {
    pick(): Promise<string[]>
    suggest(o: { sessionId: string; query: string; limit?: number }): Promise<FileSuggestion[]>
    /** Welle 14 Teil 3: absoluter Pfad einer gezogenen/eingefuegten Datei (webUtils.getPathForFile); '' = keiner. Optional (Mock). */
    pathFor?(file: File): string
    /** Welle 31: versteht das aktuelle Modell Bilder? Optional (Mock/alte Hauptprozesse = nein). */
    vision?(o?: { model?: string }): Promise<boolean>
    /** Welle 31: Bild ohne Pfad (Zwischenablage) speichern -> Datei-Referenz + Pfad fuer die Anhangliste. */
    saveImage?(o: { name: string; base64: string }): Promise<{ image: ChatImage; path: string }>
    /** Welle 31: Vorschau (data:-URL) eines gespeicherten Bildes bzw. einer Bilddatei; null = keine. */
    imageUrl?(o: { file: string } | { path: string }): Promise<string | null>
  }
  // Welle 14 Teil 3: Hooks aus forge.json - laufen erst nach Freigabe genau dieser Hooks (Pruefsumme). Optional (Mock/alte Hauptprozesse).
  hooks?: {
    state(o: { sessionId?: string; cwd?: string }): Promise<HooksState>
    decide(o: { sessionId?: string; cwd?: string; hash: string; approve: boolean }): Promise<HooksState>
    list(): Promise<HookApproval[]>
    revoke(o: { cwd: string }): Promise<HookApproval[]>
  }
  // ---- Welle 7 ----
  changes: {
    get(runId: string): Promise<RunChanges>
    undo(runId: string): Promise<RunChanges>
    // Welle 12d: git-Checkpoints (nur wenn RunChanges.git vorhanden)
    gitCommit(o: { runId: string; message: string }): Promise<RunChanges>
    gitUndo(runId: string): Promise<RunChanges>
    // Welle 46c: Sandkasten-Lauf (nur wenn RunChanges.sandbox vorhanden). Optional (Mock/alte Hauptprozesse).
    sandboxApply?(runId: string): Promise<RunChanges>
    sandboxDiscard?(runId: string): Promise<RunChanges>
    sandboxFile?(o: { runId: string; path: string }): Promise<RunFileCompare>
    // Welle 14 Teil 2: Aenderungsbloecke einer Datei (Sicherung -> jetzt), abgewaehlte verwerfen. Optional (Mock/alte Hauptprozesse).
    fileDiff?(o: { runId: string; path: string }): Promise<RunFileDiff>
    revertHunks?(o: { runId: string; path: string; hunks: number[]; hash: string }): Promise<RunFileDiff>
    /** QoL: ganzer Text einer Datei des Laufs vorher/jetzt (Diff unter der Fertig-Karte). Optional (Mock/alte Hauptprozesse). */
    fileCompare?(o: { runId: string; path: string }): Promise<RunFileCompare>
    /** QoL: nur diese Datei auf den Stand vor dem Lauf (neu angelegte: loeschen). force = auch bei Konflikt. Optional. */
    restoreFile?(o: { runId: string; path: string; force?: boolean }): Promise<RunChanges>
    // Welle 20: vom Lauf angelegte Testprogramme im Projekt loeschen (Knopf "Aufräumen" der Fertig-Karte). Optional.
    cleanStray?(runId: string): Promise<{ removed: string[]; kept: string[] }>
  }
  // Welle 14 Teil 2: Regel-Hierarchie (globale FORGE.md) und /init (Vorschlag fuer die FORGE.md des Projekts). Optional.
  rules?: {
    getGlobal(): Promise<{ path: string; content: string }>
    setGlobal(o: { content: string }): Promise<{ path: string; content: string }>
    /** Welle 74: FORGE.md eines Projekts lesen und schreiben. Fehlt = ältere Version. */
    getProject?(o: { cwd: string }): Promise<{ path: string; content: string; exists: boolean }>
    setProject?(o: { cwd: string; content: string; expectCurrent: string }): Promise<{ path: string; content: string; exists: boolean }>
    initDraft(o: { sessionId: string }): Promise<InitDraft>
    initSave(o: { sessionId: string; content: string; expectCurrent?: string }): Promise<{ path: string }>
  }
  verify: {
    now(o: { sessionId: string }): Promise<{ ok: boolean; output: string; command: string }>
    /** Welle 74: von Forge still gemerkte Prüfbefehle, je Projekt einer. */
    remembered?(): Promise<import('../core/verify/gemerkt').GemerkterPruefbefehl[]>
    /** command -> forge.json schreiben; none/never -> „Ohne Prüfbefehl arbeiten“; reset -> Entscheidung vergessen (removeVerify: auch
     *  "verify" aus forge.json entfernen); forget/remember -> den gemerkten vergessen bzw. zurueckholen. sessionId oder cwd. */
    set(o: { sessionId?: string; cwd?: string; command?: string; never?: boolean; none?: boolean; reset?: boolean; removeVerify?: boolean; forget?: boolean; remember?: string }): Promise<boolean>
    /** Welle 43: Prüfbefehl je Projekt (Einstellungen); fehlt in aelteren Versionen */
    info?(o: { sessionId?: string; cwd?: string }): Promise<VerifyProjectInfo>
  }
  notify: { test(): Promise<boolean> }
  /** Welle 96: Sprechen statt tippen. Fehlt in aelteren Versionen und am Handy (dort hat die Tastatur ein Mikrofon). */
  sprache?: {
    stand(): Promise<SprachStand>
    /** einzige Stelle, die Dateien aus dem Internet holt: nur nach Klick auf „Laden“ */
    laden(): Promise<SprachStand>
    abbrechen(): Promise<SprachStand>
    loeschen(): Promise<SprachStand>
    start(): Promise<SprachStart>
    ton(id: number, samples: Float32Array): void
    ende(o: { id: number; verwerfen?: boolean }): Promise<string>
    mikro(): Promise<MikroStatus>
    mikroOeffnen(): Promise<boolean>
    onEreignis(cb: (e: SprachEreignis) => void): () => void
  }
  // ---- Welle 19: unabhaengiger Pruefer (Knopf unter der Fertig-Karte, Frage bei "mehrdeutig", Vertrauensbericht) ----
  pruefer: {
    start(o: { sessionId: string; runId?: string }): Promise<{ ok: boolean; error?: string }>
    state(o: { sessionId: string }): Promise<PrueferState | null>
    answer(o: { sessionId: string; questionId: string; choice: PrueferChoice; note?: string }): Promise<boolean>
    stop(o: { sessionId: string }): Promise<boolean>
    /** Gegenpruefung F4: "Prüftests verwalten" fuer das Projekt dieses Chats. */
    tests(o: { sessionId: string }): Promise<{ cwd: string; tests: PrueferTestInfo[] } | null>
    testsAction(o: { sessionId: string; action: 'discard' | 'accept' | 'reset'; file?: string }): Promise<boolean>
    onChanged(cb: (s: PrueferState) => void): () => void
  }
  // ---- Fernzugriff (Android-App) ----
  remote: {
    status(): Promise<RemoteStatus>
    setEnabled(on: boolean): Promise<RemoteStatus>
    newToken(): Promise<RemoteStatus>
    kick(id: string): Promise<RemoteStatus>
    /** Koppeln per Antippen: offene Anfrage eines Handys, Antwort des Benutzers (false = Anfrage gibt es nicht mehr). */
    pairState(): Promise<KopplungsFrage | null>
    pairReply(o: { id: string; erlauben: boolean }): Promise<boolean>
    onPairAsk(cb: (f: KopplungsFrage | null) => void): () => void
    onStatusChanged(cb: (s: RemoteStatus) => void): () => void
    onPermissionResolved(cb: (p: { runId: string; callId: string }) => void): () => void
    onSessionsChanged(cb: () => void): () => void
  }
  // ---- Gemeinsame Daten Windows <-> Linux (Dual-Boot) ----
  dataDir: {
    info(): Promise<DataDirInfo>
    pick(): Promise<string | null>
    check(o: { dir: string }): Promise<DataDirCheck>
    /** dir null = Standardordner. copy = aktuelle Daten vorher hineinkopieren (nie loeschen); overwrite = Abweichendes vorher sichern und ersetzen. */
    set(o: { dir: string | null; copy: boolean; overwrite: boolean }): Promise<DataDirSetResult>
    takeLock(): Promise<DataDirInfo>
    relaunch(): Promise<void>
    /** Linux: Windows-Partitionen einbinden (interactive = Passwortabfrage erlaubt) und Forge-Daten von Windows suchen. */
    winScan(o: { mount: boolean; interactive: boolean }): Promise<WinDataScan>
    /** Angebot beim Start (einmal je Programmstart); null = nichts anzubieten. */
    winOffer(): Promise<WinDataScan | null>
    /** Gefundenen Windows-Datenordner gemeinsam nutzen (Linux-Daten werden gesichert und zusammengefuehrt). */
    winAdopt(o: { dir: string; drives: { letter: string; mount: string | null }[] }): Promise<WinAdoptResult>
    /** „Nicht mehr fragen“ */
    winDismiss(): Promise<void>
    /** Vorschau der /etc/fstab-Zeile für „Windows-Laufwerk immer einbinden“ */
    fstabPreview(o?: { device?: string }): Promise<FstabPlan>
    fstabApply(o?: { device?: string }): Promise<{ ok: boolean; message: string }>
  }
  /** Welle 18 Paket A: Vorlagen (gespeicherte Auftraege). save ersetzt die ganze Liste (Main prueft, vergibt ids). Optional (Mock/alt). */
  templates?: {
    list(): Promise<PromptTemplate[]>
    save(o: { templates: Partial<PromptTemplate>[] }): Promise<PromptTemplate[]>
  }
  // ---- Welle 18 C (nur am PC, nicht ueber den Fernzugriff). Optional (Mock/alte Hauptprozesse). ----
  /** Forge-Doktor: Ampel je Pruefpunkt mit "Was tun?". */
  doctor?: { run(): Promise<DoctorReport> }
  /** Datensicherung: Export/Import als .zip (ohne Token), automatische Sicherung im Datenordner. */
  backup?: {
    /** Speichern-Dialog + Export; null = abgebrochen */
    export(): Promise<BackupExportResult | null>
    /** Datei-Dialog + Vorschau; null = abgebrochen */
    pick(): Promise<BackupPreview | null>
    /** Vorschau einer automatischen Sicherung (bzw. der zuletzt gewaehlten Datei) */
    preview(o: { file: string }): Promise<BackupPreview>
    /** merge = zusammenfuehren, replace = ersetzen (vorher Sicherung des bisherigen Stands); danach Neustart noetig */
    import(o: { file: string; mode: BackupImportMode }): Promise<BackupImportResult>
    list(): Promise<BackupListing>
    /** jetzt eine Sicherung in den Ordner der automatischen Sicherungen schreiben */
    now(): Promise<BackupExportResult>
    openFolder(): Promise<void>
  }
  /** Welle 18 (Paket D): Hintergrund - nur lokale Fenster, nicht ueber den Fernzugriff. Optional (Mock/alte Hauptprozesse). */
  background?: {
    /** Ordner aus "Mit Forge öffnen" einmalig abholen (nach dem Start bzw. nach dem Befehl openFolder); null = keiner. */
    takeOpenFolder(): Promise<OpenFolderTake>
    /** Ist "Mit Forge öffnen" im Explorer bzw. Dateimanager eingetragen? (Einstellungen → Darstellung) */
    openWithStatus(): Promise<OpenWithStatus>
    /** Befehle vom Hauptprozess: openFolder (Ordner abholen), openSession (Klick auf den laufenden Auftrag im Infobereich). */
    onCommand(cb: (c: AppCommand) => void): () => void
  }
  /** Welle 43: MCP-Server testen (nur lokale Fenster, nicht ueber Fernzugriff). Optional (Mock/alt). */
  mcp?: {
    test(cfg: McpServerConfig): Promise<McpServerStatus>
  }
  /** Welle 53: Hintergrund-Aufgaben (wie bei Claude Code, lokal mit Hauptchat-Vorrang). Optional (Mock/alt). */
  /** Welle 74: Projekte mit mehreren Ordnern, Dateibaum und Datei-Ansicht. Optional (aeltere Hauptprozesse). */
  folders?: import('../core/ordner-types').FoldersApi
  vorschau?: import('../core/vorschau-types').VorschauApi // Welle 74: Seite, Zeitleiste, „Zeigen und ändern“
  tree?: import('../core/ordner-types').TreeApi
  /** Welle 74: angefangene Nachrichten je Chat (Text und Zitate). */
  drafts?: {
    load(): Promise<import('../core/types').Entwuerfe>
    save(o: { id: string } & import('../core/types').Entwurf): Promise<void>
  }
  bgTasks?: {
    /** Welle 74: eigener Chat im Projekt von sessionId (oder in cwd), rechnet in den Pausen. */
    start(o: { sessionId?: string; cwd?: string; loose?: boolean; folders?: import('../core/types').ProjectFolder[]; prompt: string; mode?: Mode; model?: string; sandbox?: boolean; attachments?: string[]; zitate?: import('../core/zitat').NachrichtZitate }): Promise<BgTaskInfo>
    list(o?: { sessionId?: string }): Promise<BgTaskInfo[]>
    stop(o: { id: string }): Promise<boolean>
    dismiss(o: { id: string }): Promise<boolean>
    /** Welle 74: laufenden Auftrag in den Hintergrund bzw. zurück nach vorn, nur einen laufenden Befehl verschieben, Ausgabe ansehen. */
    move(o: { runId: string }): Promise<{ ok: boolean; error?: string }>
    front(o: { id: string }): Promise<{ ok: boolean; error?: string }>
    step(o: { runId: string; callId: string }): Promise<{ ok: boolean; id?: string; error?: string }>
    output(o: { id: string; zusehen: boolean }): Promise<string>
    onOutput(cb: (e: { id: string; text: string }) => void): () => void
    onChanged(cb: (tasks: BgTaskInfo[]) => void): () => void
  }
}

declare global {
  interface Window {
    forge: ForgeApi
  }
}
