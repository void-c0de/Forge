// Kopie der noetigen Vertragstypen aus src/core/types.ts (keine Laufzeit-Abhaengigkeit zum Desktop-Code).
// Bei Aenderungen am Vertrag hier nachziehen.
import type { BgTaskInfo, ChatImage, MemoryRef, SessionRunRecord, SteerAnzeige, StepDiff, StepExtra, StepImage } from '../../../src/core/types'
export type { BgTaskInfo, ChatImage, MemoryRef, SessionRunRecord, SteerAnzeige, StepDiff, StepExtra, StepImage }

export type Role = 'system' | 'user' | 'assistant' | 'tool'
export type Mode = 'auto' | 'manual' | 'accept_edits' | 'plan'

export interface ToolCall { id: string; name: string; arguments: Record<string, unknown> }

export interface ChatMessage {
  role: Role
  content: string
  reasoning?: string
  toolCalls?: ToolCall[]
  toolCallId?: string
  toolName?: string
  ok?: boolean
  attachments?: string[]
  directives?: string[]
  tokens?: number
  createdAt: number
  runId?: string
  // Welle 24: Lesebestaetigung (nur Benutzer-Nachrichten): sent / read / failed; fehlt = gelesen (Vorlage: src/core/types.ts)
  delivery?: MessageDelivery
  // Welle 31: Bilder der Nachricht (Datei liegt auf dem PC; die App zeigt nur einen Chip „Bild: name“)
  images?: { name: string; file: string; mime: string; w?: number; h?: number; tokens: number }[]
  // Welle 74: zitierte Stellen als Daten (src/core/zitat.ts); als Text stehen sie vorn in content
  zitate?: import('../../../src/core/zitat').NachrichtZitate
  // Welle 84: Nachricht waehrend des Laufs (Kennung) bzw. Antwort zwischendurch (src/core/zwischen.ts)
  steerId?: string
  zwischen?: import('../../../src/core/zwischen').ZwischenAntwort
  imagesDropped?: boolean
  /** Welle 74, nur Anzeige: Dauer (Werkzeug bzw. Nachdenken), Unterschied und Bilder des Schritts. */
  ms?: number
  extra?: StepExtra
  // Welle 74: versteckte Titel-Nachfrage (nie anzeigen)
  hidden?: 'title' | 'wieder'
}
/** Welle 24: Zustell-Status einer Benutzer-Nachricht (Lesebestaetigung). */
export type MessageDelivery = 'sent' | 'read' | 'failed'

export interface ContextStats {
  contextWindow: number
  // Welle 15 Punkt 8: server = n_ctx vom Server, settings = Einstellung, estimated = Rueckfall (Anzeige "geschätzt")
  contextWindowSource?: 'server' | 'settings' | 'remembered' | 'estimated'
  usedTokens: number
  usedPct: number
  lastPromptTokens: number
  lastCompletionTokens: number
  tokensPerSecond: number
  lastResponseMs: number
  compressThresholdPct: number
  // KV-Cache (Welle 12/13): optional, aeltere PCs senden sie nicht
  cacheTokens?: number
  promptEvalTokens?: number
  promptEvalMs?: number
  cacheHitPct?: number
  lastCacheMissReason?: string
  cacheTip?: string
  cacheHistory?: CacheRound[]
  pendingCache?: CachePrediction
}

export interface CacheRound { at: number; cacheTokens: number; promptEvalTokens: number; promptEvalMs: number; cacheHitPct: number; miss: boolean; reason?: string }
export interface CachePrediction { reuseTokensEst: number; newTokensEst: number; reason?: string }


// ---- Welle 19: unabhaengiger Pruefer (Auszug aus src/core/types.ts) ----
export type PrueferStatus = 'gruen' | 'rot' | 'zeitlimit' | 'nicht_ausgefuehrt' | 'manipuliert'
export type RefereeKind = 'code_falsch' | 'test_falsch' | 'mehrdeutig'
export type TrustLevel = 'belegt' | 'teilweise' | 'kompiliert' | 'ungeprueft' | 'pruefer_fehler'
export interface RefereeVerdict { file: string; verdict: RefereeKind; reason: string; question?: string; round: number }
export interface TrustReport {
  task: string; at: number; level: TrustLevel; levelText: string; summary: string
  tests: number; green: number; red: number; cases: number; edgeCases: string[]
  found: number; fixed: number; rounds: number; verdicts: RefereeVerdict[]
  discarded: { file: string; reason: string }[]; notChecked: { what: string; why: string }[]; checklist: string[]
  files: { file: string; status: PrueferStatus; reason?: string; warnings?: number }[]
  /** Gegenpruefung F3: schon vor dem ersten Pruefer-Lauf rot (kein Befund). */
  preexisting?: string[]
  stopped?: 'max_runden' | 'schleife' | 'abgebrochen' | 'fix_fehlgeschlagen' | 'nur_bericht' | 'nicht_freigegeben'; error?: string
  /** Welle 22: Ursache bei level "pruefer_fehler" (kein einziger Test gelaufen). */
  cause?: string
  /** Welle 22: technisch reparierte Prueftests. */
  repaired?: { file: string; kind: string; how: string }[]
}
/** kind: freigabe = Modus manuell, Befehle erlauben (F5); manipuliert = Pruefetests von aussen geaendert (F4). */
export interface PrueferQuestion { id: string; file: string; question: string; reason: string; excerpt: string; kind?: 'freigabe' | 'manipuliert'; commands?: string[] }
export type PrueferChoice = 'code' | 'test' | 'skip' | 'erlauben' | 'ablehnen' | 'uebernehmen' | 'verwerfen'
export interface PrueferState {
  sessionId: string; runId?: string; trigger: 'knopf' | 'stichwort' | 'automatisch'
  phase: 'laeuft' | 'frage' | 'fertig' | 'fehler'; progress: string; round: number
  question?: PrueferQuestion; report?: TrustReport; startedAt: number; updatedAt: number
}
export interface RunChange { path: string; kind: 'created' | 'modified'; backedUp: boolean; conflict?: boolean; /** Zeilen, fehlt = nicht vergleichbar */ added?: number; removed?: number }
export interface GitFileChange { path: string; kind: 'created' | 'modified' | 'deleted'; conflict?: boolean }
export interface GitRunInfo {
  root: string; branch: string | null; head: string | null; before: string; after?: string
  files: GitFileChange[]; suggestion?: string; committed?: string; undone?: boolean
}
export interface RunChanges { runId: string; sessionId: string; cwd: string; changes: RunChange[]; canUndo: boolean; undone?: boolean; git?: GitRunInfo; /** Lauf in einer Kopie: open = wartet auf Übernehmen oder Verwerfen */ sandbox?: { state: 'running' | 'open' | 'applied' | 'discarded' } }
export interface PrewarmResult { ok: boolean; skipped?: 'off' | 'busy' | 'server' | 'aborted' | 'later'; promptTokens?: number; cachedTokens?: number }

// Welle 18b: 'loop' = Schleifen-Bremse (Hinweiszeile) bzw. Endgrund "Schleife erkannt" (Karte Weiter / Anders versuchen / Stopp)
export type LoopGuardKind = 'reread' | 'read_budget' | 'critic' | 'test_guard' | 'repro' | 'effort' | 'reflection' | 'hypothesis' | 'tiered' | 'known_fix' | 'nudge' | 'todo' | 'partial' | 'compile' | 'loop'
/** Welle 13c: warum ein Lauf unvollstaendig endete (Vorlage: src/core/types.ts RunEndReason). */
// Welle 24: dieselbe Liste wie am PC (test/welle24-lesebestaetigung.test.ts vergleicht beide)
export const RUN_END_REASONS = ['round_limit', 'token_limit', 'verify_red', 'guard', 'open_todos', 'no_answer', 'tools_refused', 'stage_failed', 'compile_red', 'loop'] as const
export type RunEndReason = (typeof RUN_END_REASONS)[number]
export type RunTaskStatus = 'open' | 'running' | 'done' | 'failed'
export interface RunTask { id: string; title: string; files: string[]; status: RunTaskStatus; summary?: string }

export interface MemoryPoint {
  id: string
  title: string
  body: string
  tags: string[]
  links: string[]
  project: string | null
  createdAt: number
  updatedAt: number
  uses: number
  /** Welle 74: Chat, in dem der Punkt entstand. */
  sessionId?: string
  /** Punkt aus einem nur lesbaren gemeinsamen Datenordner. */
  readOnly?: boolean
  /** Welle 85: 'benutzer' = steht am Anfang jedes neuen Chats, 'stand' = Arbeitsstand, den Forge nach einem Auftrag festhält. Ein älterer PC schickt beides nicht. */
  art?: 'benutzer' | 'stand'
  stand?: import('../../../src/core/types').Arbeitsstand
}

/** Welle 74: ein Chat heisst jetzt anders (wie src/core/types.ts). by 'forge' = automatisch, 'user' = selbst umbenannt. */
export interface TitleChanged { sessionId: string; from: string; to: string; by: 'forge' | 'user' }
/** Antwort auf „Titel neu finden“; spaeter = nach der naechsten Antwort in diesem Chat. */
export interface RetitleResult { state: 'neu' | 'gleich' | 'spaeter' | 'leer'; title: string }

export type RunEvent =
  | { type: 'token'; runId: string; text: string; channel: 'content' | 'reasoning' }
  | { type: 'message'; runId: string; message: ChatMessage }
  | { type: 'tool_call'; runId: string; call: ToolCall }
  | { type: 'tool_result'; runId: string; callId: string; name: string; ok: boolean; output: string; durationMs: number; full?: string; extra?: StepExtra }
  | { type: 'tool_output'; runId: string; callId: string; text: string }
  | { type: 'memory_applied'; runId: string; points: MemoryPoint[]; tokens?: number }
  | { type: 'verify_result'; runId: string; ok: boolean; command: string; output: string; durationMs: number; attempt: number; neutral?: boolean; timeout?: boolean }
  | { type: 'context_stats'; runId: string; stats: ContextStats }
  | { type: 'permission_request'; runId: string; call: ToolCall; preview?: unknown; why?: string }
  | { type: 'file_changed'; runId: string; path: string; kind: 'created' | 'modified' }
  | { type: 'compressed'; runId: string; removedTokens: number; method: 'drop_tool_outputs' | 'summarize' }
  | { type: 'done'; runId: string; status: 'success' | 'incomplete' | 'aborted'; finalMessage: string; verifyGreen: boolean; reason?: RunEndReason; canContinue?: boolean; standText?: string }
  | { type: 'behoben'; runId: string; key: string; meldung: string; dateien: string[] }
  | { type: 'error'; runId: string; message: string; detail?: string; fatal: boolean; hinweis?: boolean; canContinue?: boolean }
  | { type: 'memory'; runId: string; point: MemoryPoint }
  | { type: 'tool_pending'; runId: string; index: number; name: string; path?: string }
  | { type: 'loop_guard'; runId: string; kind: LoopGuardKind; detail: string }
  | { type: 'tasks'; runId: string; tasks: RunTask[]; todo?: boolean }
  | { type: 'notes'; runId: string; text: string } // Welle 12b: Notizblock des Modells
  | { type: 'syntax_check'; runId: string; path: string; ok: boolean; output: string; durationMs: number }
  // Welle 14: Steuern waehrend des Laufs (pending = wartet auf die naechste Runde, injected = eingespeist, deferred = als neuer Auftrag)
  // Welle 74: unterbrochene Antwort beginnt noch einmal; Ergebnis eines verschobenen Befehls hinten an einen ruhenden Chat
  | { type: 'round_restart'; runId: string }
  | { type: 'note'; runId: string; sessionId: string; message: ChatMessage }
  | ({ type: 'steer'; runId: string; id: string; text: string; state: 'pending' | 'injected' | 'deferred' | 'dropped' | 'cancelled'; zitate?: import('../../../src/core/zitat').NachrichtZitate } & SteerAnzeige)
  | { type: 'wunsch'; runId: string; id: string; text: string; stand: import('../../../src/core/zwischen').WunschStand }
  // Welle 15 Punkt 8: gewuenschte Modell-ID fehlt auf dem Server - der Lauf nutzt "used" (Hinweis text)
  | { type: 'model_fallback'; runId: string; wanted: string; used: string; text: string }
  // Welle 42 (App: Welle 46b): Titel vom Modell aus der ersten Antwort - ersetzt den Regel-Titel einmal (nie einen umbenannten)
  | { type: 'model_title'; runId: string; title: string }
  | { type: 'title_exchange'; runId: string; sessionId?: string; messages: ChatMessage[]; title: string } // Welle 74: versteckte Titel-Nachfrage
  // Welle 21: Rueckfrage des Modells (ask_user) - der Lauf wartet auf die Antwort (Sheet mit Antwort-Auswahl)
  | { type: 'ask_user'; runId: string; askId: string; questions: AskQuestion[] }
  // Welle 13b (Vorlage PC): Wartezustand vor dem ersten Token (Modell laedt / Einlese-Fortschritt / Neuversuch)
  // Welle 30: Wartezeile in Phasen (gpu_wait = wartet auf den GPU-Platz, prep = Vorbereitung, server_busy = fremder Auftrag im Server,
  // slot_check = prueft, ob der Server frei ist); ask = Frage "Prüfung pausieren und weiterarbeiten?"
  | { type: 'wait_progress'; runId: string; phase: 'gpu_wait' | 'prep' | 'model_loading' | 'server_busy' | 'slot_check' | 'prompt' | 'retry'; processed?: number; total?: number; cache?: number; attempt?: number; maxAttempts?: number; detail?: string; holder?: string; preemptible?: boolean; ask?: boolean; taskId?: number }
  // Welle 24: Lesebestaetigung der Benutzer-Nachricht des Laufs (gelesen / nicht zugestellt)
  | { type: 'delivery'; runId: string; createdAt: number; state: MessageDelivery }

// Welle 21: Rueckfragen mit Antwort-Auswahl (Vertrag wie src/core/types.ts)
export interface AskOption { label: string; description?: string }
export interface AskQuestion { header: string; question: string; options: AskOption[]; multiSelect: boolean; recommended?: number; /** „Darf Forge in den Ordner … schauen?“: voller Pfad */ folder?: { name: string; path: string } }
export interface AskAnswer { selected: number[]; other?: string }
export interface AskPrompt { runId: string; askId: string; questions: AskQuestion[] }

export interface Session {
  id: string
  title: string
  cwd: string
  mode: Mode
  model: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  stats: ContextStats | null
  /** Welle 91: Zeilen „Verlauf zusammengefasst: …“ im Chat (keine Nachrichten, gehen nie ans Modell). */
  kuerzungen?: import('../../../src/core/kuerzung').Kuerzung[]
  tags?: string[]
  pinned?: boolean
  parentId?: string
  /** Welle 26b: vom Benutzer umbenannt (keine Wisch-Animation). */
  titleManual?: boolean
  /** Projekt-Zuordnung vom PC ('' = lose unter „Ohne Projekt“, Pfad = Projekt, fehlt = aus cwd). */
  project?: string
  /** "Ohne Projekt" (am PC "Kein Ordner"): Chat in einem eigenen Arbeitsordner, gehoert zu keinem Projekt */
  noFolder?: boolean
  /** Welle 39: Qualitaetsprofil des Chats; fehlt = Einstellung am PC (agent.profile). */
  profile?: QualityProfile
  /** Welle 27: festgehaltene Denkstufe des Chats (nur wenn das Template sie vorne im Prompt rendert). */
  effort?: ReasoningEffort
  /** Welle 40: ausdruecklich gewaehlter Aufwand des Chats ('off' = kein Nachdenken); fehlt = Einstellung bzw. festgehaltene Stufe. */
  effortPick?: EffortChoice
  /** Welle 81: was vorne im Prompt steht und deshalb gilt (siehe src/core/effort.ts vornGilt). */
  modellVorn?: import('../../../src/core/types').Session['modellVorn']
  /** Welle 74: Messwerte und Zeilen je beendetem Auftrag (runId). */
  runRecords?: Record<string, SessionRunRecord>
}

/** Welle 39/40 (Vorlage: src/core/types.ts): Qualitaetsprofil und Aufwand (Denkstufe). */
export type QualityProfile = 'schnell' | 'gruendlich'
/** Woertlich das Wort des Modells (Welle 81); 'off' = kein Nachdenken. */
export type ReasoningEffort = string
export type EffortChoice = ReasoningEffort | 'off'
/** Welle 46b: was die App von den PC-Einstellungen fuer Profil/Aufwand braucht (aus settings:get, geschwaerzt). */
export interface TuneDefaults { profile: QualityProfile; reasoningEffort?: ReasoningEffort; thinking?: 'auto' | 'adaptive' | 'off' }

export interface SessionSummary {
  id: string
  title: string
  cwd: string
  updatedAt: number
  createdAt?: number
  /** Welle 74: zuletzt vom Benutzer selbst beschrieben bzw. angelegt - danach ist die Liste sortiert (aeltere PCs schicken es nicht). */
  lastUserAt?: number
  tags?: string[]
  pinned?: boolean
  parentId?: string
  messageCount?: number
  noFolder?: boolean
  /** Welle 18: archiviert (eigener Bereich „Archiv“ ganz unten; aeltere PCs kennen es nicht). */
  archived?: boolean
  /** Welle 26b: Titel vom Benutzer gesetzt (keine Wisch-Animation). */
  titleManual?: boolean
  /** Projekt-Zuordnung vom PC ('' = lose unter „Ohne Projekt“, Pfad = Projekt, fehlt = aus cwd). */
  project?: string
  /** Zeilen, die Forge in diesem Chat geändert hat. */
  diff?: { added: number; removed: number }
  /** Ende des jüngsten Auftrags. */
  lastRun?: { status: RunSummary['status']; endedAt: number }
  stand?: { text: string; gut: boolean }
}

/** Welle 18c: Projekt loeschen (project:delete) - Chats mitloeschen oder nach "Ohne Projekt"; gelerntes Wissen bleibt immer. */
export type ProjectChatsAction = 'delete' | 'move'
export interface ProjectDeleteResult { projects: string[]; deleted: number; moved: number }

export interface RunSummary {
  runId: string
  sessionId: string
  title: string
  status: 'queued' | 'running' | 'success' | 'incomplete' | 'aborted' | 'error'
  startedAt: number
  endedAt?: number
  verifyGreen: boolean
  mode?: Mode // Welle 14: Plan-Lauf -> Karte "Umsetzen / Ändern"
  // Welle 24: Endgrund und "Weiter" (die App zeigt die Karte auch, wenn sie das Ende verpasst hat)
  endReason?: RunEndReason
  canContinue?: boolean
  endMessage?: string
  endDetail?: string
}
/** Welle 24: Auftrag, der beim letzten Beenden von Forge noch lief (Vorlage: src/core/types.ts InterruptedRun). */
export interface InterruptedRun { runId: string; sessionId: string; title: string; startedAt: number; reason: 'absturz' | 'beendet'; detectedAt: number }

export interface ForgeError { code: string; message: string; hint?: string }

export interface ServerStatus {
  state: 'stopped' | 'starting' | 'running' | 'foreign' | 'error'
  managedByForge: boolean
  pid: number | null
  baseUrl: string
  logPath: string | null
  startedAt: number | null
  foreignProcesses?: string[]
  error?: ForgeError
}
export type ServerStartResult = { ok: true; status: ServerStatus } | { ok: false; status: ServerStatus; error: ForgeError }

export interface ModelInfo { id: string; name?: string; loaded?: boolean; [k: string]: unknown }
export interface ModelsInfo {
  status: 'ok' | 'error'
  models: ModelInfo[]
  current: string
  fromCache: boolean
  fetchedAt: number | null
  error?: ForgeError
  // Welle 15 Punkt 8: eingestellte Modell-ID fehlt auf dem Server - Forge nutzt "used"
  fallback?: { wanted: string; used: string }
  /** Welle 40: Modellfamilie (Aufwand-Stufen) und ob das Template die Stufe vorne im Prompt rendert (null = unbekannt). */
  effortCaps?: import('../../../src/core/types').EffortCaps
  /** Welle 78: je Modell-ID (fehlt = alter Stand am PC). */
  effortCapsJe?: Record<string, import('../../../src/core/types').EffortCaps>
}

export type UsageRange = 'all' | '30d' | '7d'
export interface UsageOverview {
  range: UsageRange
  sessions: number
  messages: number
  toolRounds: number
  totalTokens: number
  promptTokens: number
  completionTokens: number
  activeDays: number
  peakHour: number | null
  favoriteModel: string | null
  byModel: { model: string; messages: number; tokens: number }[]
  days: { date: string; count: number; tokens: number }[]
  hours: number[]
}

export interface PermissionPrompt { runId: string; call: ToolCall }
export interface LiveBuffer { content: string; reasoning: string; step: { name: string; path?: string } | null }
/**
 * Etappen-Fix: stages/notes = aktueller Etappen- bzw. Notizblock-Stand je laufendem Auftrag (aeltere PCs senden sie nicht).
 * Damit holt die App nach dem Neuverbinden/Aufwachen verpasste 'tasks'-Ereignisse nach.
 */
export interface RemoteSnapshot {
  runs: RunSummary[]; permissions: PermissionPrompt[]; live: Record<string, LiveBuffer>; asks?: AskPrompt[]
  stages?: Record<string, { tasks: RunTask[]; todo?: boolean }>; notes?: Record<string, string>
  /** Nachrichten, die in laufenden Auftraegen noch warten (Welle 74) */
  steer?: Record<string, ({ id: string; text: string; zitate?: ChatMessage['zitate'] } & SteerAnzeige)[]>
}

/** IPC-Kanaele (Auszug aus src/core/ipc-channels.ts). */
export const CH = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',
  SESSION_RENAME: 'session:rename',
  SESSION_FORK: 'session:fork',
  CONTEXT_COMPRESS: 'context:compress',
  FILE_READ: 'file:read',
  FILES_SUGGEST: 'files:suggest',
  TREE_LIST: 'tree:list',
  VERIFY_NOW: 'verify:now',
  SKILLS_LIST: 'skills:list',
  FOLDERS_GET: 'folders:get',
  FOLDERS_SET: 'folders:set',
  FOLDERS_RECENT: 'folders:recent',
  RUN_FILE_DIFF: 'run:file-diff',
  RUN_SANDBOX_APPLY: 'run:sandbox-apply',
  RUN_SANDBOX_DISCARD: 'run:sandbox-discard',
  REMOTE_SEITE: 'remote:seite',
  REMOTE_SEITE_AUF: 'remote:seite-auf',
  REMOTE_SEITE_BILD: 'remote:seite-bild',
  REMOTE_SEITE_TUN: 'remote:seite-tun',
  REMOTE_SEITE_ZU: 'remote:seite-zu',
  REMOTE_DATEI: 'remote:datei',
  STEP_ABORT: 'step:abort',
  ATTACH_IMAGE_URL: 'attachments:imageUrl',
  MEMORY_ADD: 'memory:add',
  MEMORY_UPDATE: 'memory:update',
  MEMORY_DELETE: 'memory:delete',
  VERIFY_SET: 'verify:set',
  VERIFY_REMEMBERED: 'verify:remembered',
  MEMORY_RESTORE: 'memory:restore',
  RULES_GLOBAL_GET: 'rules:global-get',
  RULES_GLOBAL_SET: 'rules:global-set',
  RULES_PROJECT_GET: 'rules:project-get',
  RULES_PROJECT_SET: 'rules:project-set',
  KNOWLEDGE_LIST: 'knowledge:list',
  BG_TASK_START: 'bgTask:start',
  BG_TASK_LIST: 'bgTask:list',
  BG_TASK_STOP: 'bgTask:stop',
  BG_TASK_DISMISS: 'bgTask:dismiss',
  BG_TASK_MOVE: 'bgTask:move',
  BG_TASK_FRONT: 'bgTask:front',
  BG_TASK_STEP: 'bgTask:step',
  BG_TASK_OUTPUT: 'bgTask:output',
  MODELS_INFO: 'models:info',
  SESSION_LIST: 'session:list',
  SESSION_GET: 'session:get',
  SESSION_CREATE: 'session:create',
  SESSION_DELETE: 'session:delete',
  SESSION_TRASH: 'session:trash', // Papierkorb: 10 Sekunden mit SESSION_RESTORE zurueckzuholen (am PC 30 Tage, Welle 83)
  SESSION_RESTORE: 'session:restore',
  SESSION_SET_META: 'session:set-meta',
  PROJECTS_LIST: 'projects:list',
  PROJECT_REMOVE: 'project:remove',
  PROJECT_DELETE: 'project:delete', // Welle 18c: { cwd, chats } -> ProjectDeleteResult
  RUN_CHANGES: 'run:changes',
  RUN_UNDO: 'run:undo',
  RUN_GIT_COMMIT: 'run:git-commit',
  RUN_GIT_UNDO: 'run:git-undo',
  RUN_PREWARM: 'run:prewarm',
  USER_ACTIVITY: 'user:activity', // Welle 72: Tippen/Scrollen in der App = "Benutzer ist da" ({ typing })
  RUN_START: 'run:start',
  RUN_ABORT: 'run:abort',
  RUN_INTERRUPTED: 'run:interrupted', // Welle 24: Auftraege, die beim letzten Beenden noch liefen (Karte "Weiter")
  RUN_INTERRUPTED_DISMISS: 'run:interruptedDismiss',
  RUN_STEER: 'run:steer', // Welle 14: Nachricht in den laufenden Auftrag einspeisen
  RUN_STEER_CANCEL: 'run:steer-cancel', // Welle 49: wartende Nachricht zurueckziehen
  RUN_STEER_EDIT: 'run:steer-edit', // Welle 49: Text einer wartenden Nachricht aendern
  RUN_EDIT_MESSAGE: 'run:edit-message', // Welle 49: Lauf stoppen, Verlauf vor die Nachricht kuerzen, Text zurueck (Bearbeiten/Rückgängig)
  RUN_STEER_NOW: 'run:steer-now', // Welle 47: wartende Nachricht sofort einspeisen (unterbricht nur die Modellantwort)
  RUN_LIST: 'run:list',
  PERMISSION_REPLY: 'permission:reply',
  ASK_REPLY: 'ask:reply', // Welle 21: Antwort auf eine Rueckfrage (ask_user)
  RUN_GPU_YIELD: 'run:gpuYield', // Welle 30: "Prüfung pausieren und weiterarbeiten?" / "Vorziehen" ({ runId, pause, remember? })
  ASK_PENDING: 'ask:pending',
  SERVER_STATUS: 'server:status',
  SERVER_START: 'server:start',
  SERVER_STOP: 'server:stop',
  KEEP_AWAKE_GET: 'keepAwake:get',
  KEEP_AWAKE_SET: 'keepAwake:set',
  USAGE_STATS: 'usage:stats',
  MEMORY_LIST: 'memory:list',
  REMOTE_SNAPSHOT: 'remote:snapshot',
  REMOTE_PING: 'remote:ping',
  // Welle 19: unabhaengiger Pruefer
  PRUEFER_START: 'pruefer:start',
  PRUEFER_STATE: 'pruefer:state',
  PRUEFER_ANSWER: 'pruefer:answer',
  PRUEFER_STOP: 'pruefer:stop',
  // Welle 54: Bild-Anhaenge aus der App
  ATTACH_VISION: 'attachments:vision',
  ATTACH_SAVE_IMAGE: 'attachments:saveImage',
  // Ereignisse PC -> App
  RUN_EVENT: 'run:event',
  RUN_LIST_CHANGED: 'run:listChanged',
  BG_TASKS_CHANGED: 'bgTask:changed',
  BG_TASK_OUTPUT_ADDED: 'bgTask:outputAdded',
  FOLDERS_CHANGED: 'folders:changed',
  SERVER_STATUS_CHANGED: 'server:statusChanged',
  MEMORY_CHANGED: 'memory:changed',
  MEMORY_LEARN_PROGRESS: 'memory:learnProgress',
  KNOWLEDGE_CHANGED: 'knowledge:changed',
  PERMISSION_RESOLVED: 'permission:resolved',
  ASK_RESOLVED: 'ask:resolved', // Welle 21: Rueckfrage beantwortet (anderes Geraet) bzw. Lauf gestoppt
  SESSIONS_CHANGED: 'sessions:changed',
  TITLE_CHANGED: 'session:title', // Welle 74: jeder Titelwechsel (TitleChanged)
  SESSION_RETITLE: 'session:retitle', // Welle 74: „Titel neu finden“ -> RetitleResult
  SETTINGS_CHANGED: 'settings:changed',
  PRUEFER_CHANGED: 'pruefer:changed', // Welle 19: Stand/Frage/Vertrauensbericht des unabhaengigen Pruefers
  // Welle 15: Update-Token vom PC an genau dieses Geraet (vom Benutzer am PC ausgeloest; nie an alle Geraete)
  UPDATE_TOKEN_PUSH: 'update:tokenPush'
} as const
