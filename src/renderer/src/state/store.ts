// Kleiner zentraler Zustand ohne Fremdbibliothek (useSyncExternalStore).
import { useSyncExternalStore } from 'react'
import type {
  ChatMessage, CompressMethod, ContextStats, Mode, RunEvent, RunSummary, Session, SessionSummary, Settings, ToolCall,
  ModelsInfo, ServerStatus, MemoryPoint, KnowledgeSourceStatus
} from '../../../preload/api'
import { DEFAULT_SETTINGS } from '../../../preload/api'
import { getApi } from './api'
import { parsePathRef, basename } from '../lib/paths'
import { chatTitel } from '../lib/history'
import { ladeZu } from './chatliste'
import { isDrawer, leaveViews, merkeChat, openDrawer, restoreLayout, startChat } from './layout'
import { liveAusgabeDazu, liveAusgabeEnde } from './live-ausgabe'
import { chatPlace } from '../../../core/project-root'
import type { ProjectFolder, TitleChanged, SteerAnzeige, StepExtra, RunTask, LoopGuardKind, LearnProgress, LearnFileResult, LearnFileOptions, PrewarmResult, CommandRule, RewindResult, EditRunMessageResult, InitDraft, HooksState, HookEvent, UpdateStatus, UpdateVersionList, InterruptedRun, PrueferState, PrueferChoice, AskAnswer, AskQuestion, BgTaskInfo, RunTelemetry, OffeneNachricht } from '../../../core/types'
import { contextLimits, isVerifyTimeoutOutput, PLAN_IMPLEMENT_TEXT } from '../../../core/types'
import { runEndToast } from '../../../core/run-end'
import { applyDelivery, weitermachenReicht } from '../../../core/delivery'
import { mitWunsch, steerKennungen } from '../../../core/zwischen'
import { kuerzenGesperrt, type Kuerzung } from '../../../core/kuerzung'
import { mitNachfrage, titleForSend, withSessionTitle } from '../../../core/title'
import { LOCAL_NOTICE_TAG, sameUserMessage } from '../../../core/prompts/harness-display'
import { LOOP_RETRY_TEXT } from '../../../core/review/loop-brake'
import type { ProjectChatsAction, ProjectDeleteResult, QualityProfile, EffortChoice, ReasoningEffort } from '../../../core/types' // Welle 18c
import { effortCapsOf, effortChoiceOf, mitStufenWahl, resolveEffort, vornGilt } from '../../../core/effort'
import type { ModelFamily } from '../../../core/llm/model-caps'
import type { AufwandAngebot, ModellVorn } from '../../../core/llm/modell-profil'
import { pathStyleKey } from '../../../core/platform'
import { CHAT_LAEUFT, TRASH_KEEP_MS, TRASH_UNDO_MS } from '../../../core/types'
import { clampZoom, stepZoom, zoomPercent } from '../../../core/ui-zoom'
import { applyLook } from '../lib/appearance'
import { tausend } from '../lib/tausend'
import { nextWait, type WaitMark, type WaitState } from '../lib/waitphases'
import { stromAbloesen, stromDazu, stromLeer, stromText, stromVorn, stromWeg } from '../lib/strom'
import { langsamAn } from '../lib/takt'
import { TeilJson } from '../../../core/teil-json'
import { startHintergrund } from './hintergrund'
import { beiText, LEER, naechster, rundeWeg, toolStatus, type LaufLive } from './lauf-live'
import { entwurfLeeren, entwurfOrdner } from './ordner'
import { ausEntwurfWirdChat, entwurfUmziehen, neuerChat, merkeNeueChats } from './neuer-chat'
import { gleicheBehalten, type Entwurf } from '../lib/leiste'
import { auftragOhneZitat, type NachrichtZitate } from '../../../core/zitat'
import { holeEntwuerfe, holeEntwurf, merkeEntwurf } from './entwuerfe'
import { setzeGemerkteAnhaenge } from './anhaenge'
import { setzeWeiterbau, weiterbauVon } from './weiterbauen'
import { gedaechtnisAnhangName } from '../../../core/memory/uebersicht'
import { setzeEntwuerfe, zitatOrt, zurueckInsFeld } from './zitate'
import { holeNichtZugestellte, nichtZugestellteZeile, merkeUnterwegs, merkeWartende, mitNichtZugestellten, nichtZugestellt, nachzueglerSpeicher, setzeOffene, unterwegsNach, vergissUnterwegs } from '../../../core/nachzuegler'
import { ZUGANG_NUR_WENN_PRIVAT } from '../../../core/update-pause'
import { ausgabeText, vergleicheAusgabe } from '../../../core/ausgabe'

export interface ToolMeta {
  status: 'running' | 'ok' | 'error' | 'denied'
  output?: string
  /** Welle 33 B2: ungekuerzte Befehlsausgabe (nur Oberflaeche; das Modell sah output + Log-Pfad). */
  full?: string
  durationMs?: number
  /** Welle 74: Startzeit (Laufzeit in der Schritt-Zeile) und Zusatzangaben (Unterschied, Bilder, Pruefbefehl). */
  at?: number
  extra?: StepExtra
}

/** why: warum gefragt wird, wenn der Modus allein es nicht erklaert. */
export interface PermissionPrompt { runId: string; call: ToolCall; why?: string }
/** Welle 21: offene Rueckfrage des Modells (Tool ask_user) - Karte mit Antwort-Auswahl. */
export interface AskPrompt { runId: string; askId: string; questions: AskQuestion[] }

/** rev (Welle 14 Teil 3, Pruefung): zaehlt jedes Neuladen - die HTML-Vorschau liest dann auch ihr CSS neu (gleicher HTML-Text). */
export interface PreviewFile { path: string; content: string; language: string; rev?: number }

/** Welle 18: action = Knopf im Hinweis (z. B. "Rückgängig"), ms = eigene Anzeigedauer, key = ersetzt einen Hinweis mit gleichem key. */
export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success'; action?: ToastAction; ms?: number; key?: string }
export interface ToastAction { label: string; run: () => void }

export interface QueuedMessage { id: number; text: string; attachments: string[]; at: number; zitate?: NachrichtZitate }

/** Ausgabe eines Tools (Terminal-Panel); Web-Tools zusaetzlich im Web-Panel. */
export interface ToolOutput { callId: string; name: string; args: Record<string, unknown>; output: string; ok: boolean; at: number; durationMs: number }

import type { PanelTab, ZusatzReiter } from './layout'
export type Panel = PanelTab | null
// Aufbau des Fensters (Seitenfenster, Dateibaum, Seiten): eigene Datei, hier mit ausgegeben, damit alle dieselbe Quelle benutzen
export * from './layout'
export * from './chatliste'

/** Abschnitte des Einstellungsdialogs (Welle 6: "wissen" und "skills" neu). */
export type SettingsTab =
  | 'allgemein' | 'modell' | 'verhalten' | 'aussehen' | 'system' // Seiten
  | 'verbindung' | 'server' | 'agent' | 'qualitaet' | 'internet' | 'mcp' | 'wissen' | 'skills' | 'darstellung' | 'fernzugriff' | 'daten' | 'stichwoerter' | 'updates' | 'vorlagen' | 'tastenkuerzel' // Abschnitte

export interface State {
  settings: Settings
  sessions: SessionSummary[]
  runs: RunSummary[]
  projects: string[]
  models: string[]
  session: Session | null
  mode: Mode
  model: string
  activeRunId: string | null
  /** Welle 74: Antwort bzw. Gedanke laeuft gerade ein - der Text selbst steht ausserhalb von React in lib/strom.ts */
  liveText: boolean
  liveDenkt: boolean
  liveRunde: number
  toolMeta: Record<string, ToolMeta>
  permissions: PermissionPrompt[]
  /** Welle 21: offene Rueckfragen (ask_user), der Lauf wartet auf die Antwort. */
  asks: AskPrompt[]
  alwaysAllow: Set<string>
  preview: PreviewFile | null
  previewError: string | null
  settingsOpen: boolean
  keywordHelpOpen: boolean // Welle 10: Stichwort-Uebersicht (/stichwoerter)
  /** Abschnitt, mit dem der Einstellungsdialog geoeffnet wird (z. B. Menue "Wissen & Skills" -> 'wissen'). */
  settingsTab: SettingsTab | `feld:${string}`
  /** zaehlt jeden Sprung in die Einstellungen (gleiches Ziel noch einmal = noch einmal hinspringen) */
  settingsNonce: number
  contextOpen: boolean
  toasts: Toast[]
  sidebarCollapsed: boolean
  // ---- Welle 2 ----
  modelsInfo: ModelsInfo | null
  modelsLoading: boolean
  serverStatus: ServerStatus | null
  serverBusy: boolean
  keepAwake: boolean
  /** Offener Reiter des Seitenfensters rechts; null = eingefahren (state/layout.ts). */
  panel: Panel
  /** Zuletzt benutzter Reiter (nie 'datei'): dorthin fuehrt ✕ in einer Datei und der Leisten-Knopf rechts. */
  panelLast: Exclude<PanelTab, 'datei'>
  /** Geoeffnete Zusatz-Reiter (Terminal, Dateien, Web). */
  extraTabs: ZusatzReiter[]
  /** Dateibaum neben dem Inhalt des Seitenfensters. */
  tree: boolean
  /** Diese Datei soll der Baum zeigen (Ordner aufklappen, hinscrollen); nonce = jedes Mal neu. */
  treeReveal: { path: string; nonce: number } | null
  /** Zugeklappte Projekte in der linken Leiste (Ordner; '' = Ohne Projekt). */
  projekteZu: string[]
  /** Projekte, die mit „Mehr (12)“ ganz aufgezogen sind (nur bis zum Neustart). */
  projekteGanz: string[]
  /** Schmales Fenster: linke Leiste liegt als Schublade ueber dem Chat. */
  drawerOpen: boolean
  /** Zaehlt hoch, wenn die Schreibmarke ins Eingabefeld soll (Start, neuer Chat, Chat geoeffnet). */
  fokusFeld: number
  webResults: ToolOutput[]
  toolOutputs: ToolOutput[]
  navHistory: string[] // Sitzungs-IDs in Besuchsreihenfolge
  navIndex: number
  maximized: boolean
  // ---- Phase 3 ----
  memory: MemoryPoint[]
  memoryNotes: Record<string, MemoryPoint[]> // runId -> in diesem Lauf neu gemerkte Punkte (Rainbow-Karte)
  /** runId -> gelernte Regeln, die der Core in den Systemprompt dieses Laufs eingespeist hat (Event 'memory_applied'). */
  appliedRules: Record<string, MemoryPoint[]>
  /** Welle 74: Groesse dieser Eintraege in Token (0 = unbekannt). */
  appliedTokens: Record<string, number>
  /** runId -> createdAt der Benutzer-Nachricht, mit der der Lauf begann (Zuordnung Lauf <-> Chat-Position). */
  runStartAt: Record<string, number>
  memoryOpen: boolean
  memoryFocus: string | null // Eintrag, der auf der Seite aufgeklappt ist
  liveTps: number // Live-Tempo waehrend des Streamings (geschaetzt aus Token-Events)
  // Warteschlange wie in Claude Code: waehrend ein Lauf aktiv ist, werden neue Nachrichten je Sitzung gesammelt
  // und nach dem Ende des Laufs automatisch gesendet. "Jetzt senden" gibt sie schon vorher in den laufenden Auftrag.
  queued: Record<string, QueuedMessage[]>
  // Text, der in das Eingabefeld eingefuegt werden soll (Zitat aus einer Antwort); nonce = jedes Mal neu
  composerInsert: { text: string; nonce: number; prepend?: boolean; inline?: boolean; mention?: { rel: string; abs: string }; dateien?: string[] } | null
  /** Welle 14 Teil 2: offener /init-Dialog (Vorschlag fuer die FORGE.md des Projekts). sessionId = Unterhaltung, fuer die der
   *  Vorschlag erstellt wurde (Pruefung: Speichern schreibt in DIESES Projekt, auch wenn inzwischen eine andere offen ist). */
  initDraft: (InitDraft & { sessionId?: string }) | null
  /** Welle 91: je Chat die Zeile zum Zusammenfassen bzw. Entfernen aus diesem Fenster - laufend oder gerade beendet (core/kuerzung.ts).
   *  Gespeicherte Zeilen stehen im Chat selbst (Session.kuerzungen); diese hier zeigt auch Fehlschlag und Abbruch. */
  kuerzend: Record<string, Kuerzung>
  // ---- Welle 6 ----
  /** Wissensquellen mit Live-Status (knowledge.onChanged: indexing-Spinner, Fehler, Zaehler). */
  knowledge: KnowledgeSourceStatus[]
  // ---- Welle 7 (UI-A) ----
  /** Entwurf im Eingabefeld je Sitzung (sessionId -> Text): beim Wechsel der Unterhaltung bleibt Angefangenes erhalten. */
  drafts: Record<string, string>
  // ---- Welle 8 (UI-C) ----
  /** Live-Schritt waehrend ein Tool-Call noch gestreamt wird ("Schreibt main.cpp …"); null = keiner. */
  liveStep: LiveStep | null
  /** runId -> Etappenliste (Event 'tasks', immer vollstaendig). */
  tasks: Record<string, RunTask[]>
  /** Welle 13c: runId -> die Liste ist eine leichte Todo-Liste des Modells (set_tasks todo=true), keine Etappen. */
  todoRuns: Record<string, boolean>
  /** Welle 8: seit wann der aktive Lauf auf das erste Token des Modells wartet (Kontextverarbeitung); null = streamt/Tool laeuft. */
  waitSince: number | null
  /** runId -> Eingriffe des Schleifen-Waechters (Event 'loop_guard'). */
  loopNotes: Record<string, LoopNote[]>
  /** Welle 12b: runId -> Notizblock des Modells (Tool notes, Event 'notes', immer vollstaendig). */
  runNotes: Record<string, string>
  /** Welle 9: runId -> Syntaxpruefungen nach write/edit (Event 'syntax_check'). */
  syntaxNotes: Record<string, SyntaxNote[]>
  /** Welle 11: laufender Lernvorgang (aus memory.onLearnProgress); null = keiner. */
  learnProgress: LearnProgress | null
  // ---- Neue Unterhaltung wie Claude Desktop ----
  /**
   * Gewaehlter Ordner fuer den Entwurf einer neuen Unterhaltung (session === null): "Neu" legt noch keine Sitzung an,
   * erst das erste Senden erstellt sie in diesem Ordner. null = "Kein Ordner" (Main legt einen neutralen Arbeitsordner an).
   */
  draftCwd: string | null
  /** Welle 74: neue Chats, in denen noch nichts abgeschickt wurde (state/neuer-chat.ts) - hoechstens einer je Ort. */
  entwuerfe: Entwurf[]
  /** Der offene davon; null = ein Chat ist offen oder das Startbild. */
  entwurf: string | null
  /** Kontext vorwaermen: zuletzt erfolgreich vorgewaermter Stand (prewarmKey) - am Ring ein gruener Punkt, "vorgewärmt ✓" im Panel/Dialog. */
  prewarmed: { key: string; at: number; promptTokens?: number } | null
  /** Karte "Kein Pruefbefehl" (einmal pro Projekt): Sitzung + Vorschlag; null = keine Karte. */
  /** Welle 19: Stand des unabhaengigen Pruefers je Chat (Fortschritt, Frage bei "mehrdeutig", Vertrauensbericht). */
  pruefer: Record<string, PrueferState>
  /** Welle 53: laufende und abgeschlossene Hintergrund-Aufgaben. */
  bgTasks: BgTaskInfo[]
  /** Welle 20: vom Lauf im Projekt angelegte Testprogramme (a.out, *.o …) je runId - Fertig-Karte mit Knopf "Aufräumen". */
  strayFiles: Record<string, string[]>
  /** Welle 60: Lauf-Roentgen (Zeit-Aufschluesselung je runId fuer die Fertig-Karte). */
  runTelemetry: Record<string, RunTelemetry>
  // ---- Welle 13b ----
  /** Rechnet das Modell gerade (auch Nebenaufrufe: Lernen, Zusammenfassen, Vorwaermen)? -> Effekte pausieren. */
  llmBusy: boolean
  /** Wartezeile des aktiven Laufs: Modell laedt / Einlese-Fortschritt / Neuversuch; null = nichts Besonderes. */
  waitProgress: WaitProgress | null
  /** Welle 30 Punkt 1: Phasen der aktuellen Wartezeit (Untertitel: wie lange jede Phase gedauert hat). */
  waitMarks: WaitMark[]
  /** sessionId -> Abbruch der Modellantwort, der sich mit "Weiter" fortsetzen laesst (Event error mit canContinue).
   *  Welle 18b: loop = Lauf wegen einer Schleife angehalten (Karte "Schleife erkannt": Weiter / Anders versuchen / Stopp). */
  continueOffer: Record<string, { runId: string; message: string; detail?: string; loop?: true }>
  // ---- Welle 14 ----
  /** runId -> Nachrichten waehrend des Laufs (Steuern), die noch auf die naechste Modellrunde warten. */
  steering: Record<string, SteerNote[]>
  /** Welle 84: Chat -> Nachrichten, mit denen gerade sein naechster Auftrag beginnt (der vorige, von, endete vor ihnen). Die Blase bleibt stehen, bis sie im Verlauf sind. */
  folgt: Record<string, (SteerNote & { von: string })[]>
  // ---- Welle 14 Teil 3 ----
  /** Karte "Hooks freigeben" (forge.json hat noch nicht freigegebene oder geaenderte Hooks); null = keine Karte. */
  hooksPrompt: (HooksState & { sessionId: string }) | null
  /** runId -> gelaufene Hooks (Event 'hook'): Hinweiszeilen am Laufende. */
  hookNotes: Record<string, HookNote[]>
  /** Sprung zu einer Nachricht (Volltextsuche): ChatView scrollt dorthin und hebt sie kurz hervor. */
  jumpTo: { sessionId: string; messageIndex: number; createdAt?: number; nonce: number; leise?: boolean } | null
  // ---- Welle 15: Auto-Update ----
  /** Zustand des Updaters (Main); null = unbekannt (Mock/alter Hauptprozess). */
  update: UpdateStatus | null
  /** Karte "Update Build N" (Klick auf den Update-Knopf links unten). */
  updateCardOpen: boolean
  // ---- Welle 18b ----
  /** Letzter Fehler beim Vorwaermen (z. B. HTTP-Fehler des Servers): leise Notiz im Kontext-Dialog statt rotem Toast; null = keiner. */
  prewarmNote: { text: string; at: number } | null
  /** Welle 39 Punkt 6: Profil für einen Entwurf (noch kein Chat) - wird beim ersten Senden am neuen Chat gespeichert. null = Einstellung. */
  draftProfile: QualityProfile | null
  /** Welle 40: Aufwand für einen Entwurf (noch kein Chat) - wird beim ersten Senden am neuen Chat gespeichert. null = Einstellung. */
  draftEffort: EffortChoice | null
  /** Welle 46c: Sandkasten-Lauf für die nächsten Aufträge in diesem Fenster an/aus. null = Einstellung agent.sandbox. */
  sandboxPick: boolean | null
  /** Welle 79: Aufträge, deren Plan-Karte mit „So lassen“ weggeklickt wurde (je Chat bleibt sie weg). */
  planWeg: readonly string[]
  // ---- Welle 18 (Paket B) ----
  /** Befehls-Palette (Strg+K). */
  paletteOpen: boolean
  /** Uebersicht der Tastenkuerzel (Strg+/). */
  shortcutsOpen: boolean
  // ---- Welle 18 C ----
  /** Forge-Doktor (Dialog mit Ampel) offen? */
  doctorOpen: boolean
}

export interface HookNote { event: HookEvent; command: string; ok: boolean; blocked?: boolean; target?: string; output: string; at: number }

/** Welle 84 (SteerAnzeige): zwischen = Forge antwortet gleich darauf, die Nachricht gehoert als Blase in den Chat; at, attachments, images dazu. */
export interface SteerNote extends SteerAnzeige { id: string; text: string; zitate?: NachrichtZitate; /** Welle 77: „Jetzt senden“ ist bestellt, es laeuft nur noch ein Schritt */ jetzt?: boolean; /** in diesem Fenster geschrieben (der Chat rollt dann ans Ende) */ hier?: boolean }

/** Welle 13b/30: Wartezustand der Zeile (Phase, Werte, Beginn der Phase) - siehe lib/waitphases.ts. */
export type WaitProgress = WaitState

export interface LiveStep { name: string; path?: string }
export interface SyntaxNote { path: string; ok: boolean; output: string; at: number }
export interface LoopNote { kind: LoopGuardKind; detail: string; at: number }

const initial: State = {
  settings: DEFAULT_SETTINGS,
  sessions: [], runs: [], projects: [], models: [],
  session: null, mode: 'auto', model: DEFAULT_SETTINGS.model.model,
  activeRunId: null, liveText: false, liveDenkt: false, liveRunde: 0,
  toolMeta: {}, permissions: [], asks: [], alwaysAllow: new Set(),
  preview: null, previewError: null,
  settingsOpen: false, keywordHelpOpen: false, settingsTab: 'allgemein', settingsNonce: 0, contextOpen: false, toasts: [], sidebarCollapsed: false,
  modelsInfo: null, modelsLoading: false, serverStatus: null, serverBusy: false, keepAwake: false,
  panel: null, panelLast: 'vorschau', extraTabs: [], tree: false, treeReveal: null, projekteZu: [], projekteGanz: [], drawerOpen: false, fokusFeld: 0, webResults: [], toolOutputs: [], navHistory: [], navIndex: -1, maximized: false,
  memory: [], memoryNotes: {}, appliedRules: {}, appliedTokens: {}, runStartAt: {}, memoryOpen: false, memoryFocus: null, liveTps: 0, pruefer: {}, bgTasks: [], strayFiles: {}, runTelemetry: {}, kuerzend: {}, queued: {}, composerInsert: null, initDraft: null,
  knowledge: [],
  drafts: {},
  liveStep: null, tasks: {}, todoRuns: {}, loopNotes: {}, runNotes: {}, syntaxNotes: {}, learnProgress: null, waitSince: null,
  draftCwd: null, entwuerfe: [], entwurf: null,
  prewarmed: null,
  llmBusy: false, waitProgress: null, waitMarks: [], continueOffer: {},
  steering: {}, folgt: {},
  hooksPrompt: null, hookNotes: {}, jumpTo: null,
  update: null, updateCardOpen: false,
  prewarmNote: null,
  draftProfile: null,
  draftEffort: null,
  sandboxPick: null,
  planWeg: [],
  paletteOpen: false, shortcutsOpen: false,
  doctorOpen: false
}

let state: State = initial
/** Welle 30: Wartezeile eines Laufs, dessen ID das Fenster noch nicht kennt (runs.start antwortet erst danach). */
let earlyWait: { runId: string; progress: WaitState | null; marks: WaitMark[] } | null = null
const listeners = new Set<() => void>()

/** Fuer state/layout.ts: Zustand aendern (gleiche Regeln wie hier). */
export { set as patchState }
function set(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...p }
  setCount++
  listeners.forEach((l) => l())
}

// ---------------------------------------------------------------------------
// Welle 74: Laufender Text. Er steht je Auftrag in lib/strom.ts und kommt gleichmaessig im Takt des Fensters auf den Bildschirm; der Store
// merkt sich nur, OB gerade etwas einlaeuft. Ein Token kostet damit kein set() und kein Neuzeichnen von React-Bauteilen.
// ---------------------------------------------------------------------------
let setCount = 0
/** Stand der laufenden Auftraege, deren Chat gerade nicht offen ist (beim Zurueckwechseln steht alles wieder da). */
const andere = new Map<string, LaufLive>()
const liveVon = (s: State): LaufLive => ({ liveText: s.liveText, liveDenkt: s.liveDenkt, liveRunde: s.liveRunde, liveStep: s.liveStep, waitSince: s.waitSince, waitProgress: s.waitProgress, waitMarks: s.waitMarks, toolMeta: s.toolMeta })
/** Chat wird verlassen bzw. gewechselt: laufenden Auftrag weglegen. */
function weglegen(): void { if (state.activeRunId) andere.set(state.activeRunId, liveVon(state)) }
/** Laufender Auftrag des Chats, der jetzt geoeffnet wird (oder leer). */
function holen(runId: string | undefined): LaufLive {
  const l = (runId && (state.activeRunId === runId ? liveVon(state) : andere.get(runId))) || LEER
  if (runId) andere.delete(runId)
  return l
}
/** Nach dem Neuladen des Fensters: was laufende Auftraege schon geschrieben haben, steht wieder da. Danach kommt alles wie gewohnt. */
async function holeLaufende(): Promise<void> {
  const st = await getApi().runs.live?.().catch(() => null)
  if (!st) return
  for (const [runId, b] of Object.entries(st.live)) {
    stromVorn(runId, 'reasoning', b.reasoning)
    stromVorn(runId, 'content', b.content)
    if (b.code) codeLeser.delete(runId)
    if (b.code) codeText({ type: 'tool_text', runId, ...b.code })
    const offen = state.activeRunId === runId
    const alt = offen ? liveVon(state) : andere.get(runId) ?? LEER
    const neu: LaufLive = {
      ...alt, liveText: alt.liveText || !!b.content, liveDenkt: alt.liveDenkt || !!b.reasoning, liveStep: alt.liveStep ?? b.step,
      toolMeta: { ...Object.fromEntries(Object.entries(b.calls ?? {}).map(([id, at]) => [id, { status: 'running' as const, at }])), ...alt.toolMeta }
    }
    if (offen) set(neu)
    else andere.set(runId, neu)
  }
  // Welle 84: was an laufende Auftraege noch wartet, ging beim Neuladen verloren
  for (const [runId, l] of Object.entries(st.steer ?? {})) for (const n of l) addSteerNote(runId, n)
  set((s) => ({
    tasks: { ...Object.fromEntries(Object.entries(st.stages).map(([id, x]) => [id, x.tasks])), ...s.tasks },
    todoRuns: { ...Object.fromEntries(Object.entries(st.stages).map(([id, x]) => [id, !!x.todo])), ...s.todoRuns },
    runNotes: { ...st.notes, ...s.runNotes }
  }))
}
/** Code, den das Modell gerade in einen Werkzeug-Aufruf schreibt (Kanal 'code'): je Aufruf ein neuer Anfang. */
const codeLeser = new Map<string, { index: number; name: string; leser: TeilJson }>()
function codeText(e: Extract<RunEvent, { type: 'tool_text' }>): void {
  let c = codeLeser.get(e.runId)
  if (!c || c.index !== e.index || c.name !== e.name) {
    codeLeser.set(e.runId, (c = { index: e.index, name: e.name, leser: new TeilJson() }))
    stromLeer(e.runId, 'code')
  }
  stromDazu(e.runId, 'code', c.leser.dazu(e.text))
}
/** Die Antwort steht jetzt als Nachricht da (oder der Auftrag ist zu Ende): naechster Text in einem neuen Puffer. */
function liveTextWeg(runId: string): void {
  codeLeser.delete(runId)
  stromAbloesen(runId, 'content', 'reasoning', 'code')
}

/** Nur fuer Tests: Zahl der set()-Aufrufe (Buendelung pruefen). */
export function storeSetCountForTests(): number { return setCount }

/** Bei jeder Aenderung (ohne React). Rueckgabe: abbestellen. */
export function abonniere(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } }

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    () => selector(state),
    () => selector(state)
  )
}

export const getState = (): State => state

/** Nur fuer Tests (Snapshot-/DOM-Tests ohne Electron): Zustand direkt setzen. */
export function setStateForTests(patch: Partial<State>): void { set(patch) }

let toastId = 0
/** Hinweis „Chat gelöscht“ mit „Rückgängig“: haelt nie an, denn ohne „30 Tage aufheben“ loescht der Hauptprozess nach seiner eigenen Frist. */
export const TRASH_KEY = 'trash'
/** Ablauf je Hinweis; rest = angehalten, so viel Zeit bleibt noch */
const toastUhren = new Map<number, { uhr?: ReturnType<typeof setTimeout>; bis: number; rest?: number }>()
function toastUhr(id: number, ms: number): void {
  toastUhren.set(id, { bis: Date.now() + ms, uhr: setTimeout(() => dismissToast(id), ms) })
}
/** Lange Fehler bleiben laenger stehen, damit man sie lesen kann. */
export const fehlerDauer = (text: string): number => Math.min(30_000, Math.max(7000, text.length * 60))
export function toast(text: string, kind: Toast['kind'] = 'info', o: { action?: ToastAction; ms?: number; key?: string } = {}): number {
  const id = ++toastId
  const t: Toast = { id, text, kind, ...(o.action ? { action: o.action } : {}), ...(o.ms ? { ms: o.ms } : {}), ...(o.key ? { key: o.key } : {}) }
  set((s) => ({ toasts: [...(o.key ? s.toasts.filter((x) => x.key !== o.key) : s.toasts), t] }))
  toastUhr(id, o.ms ?? (kind === 'error' ? fehlerDauer(text) : 3500))
  return id
}
/** Knoepfe, die nach ihrer Zeit nichts mehr bewirken („Chat gelöscht“, „Gesendet“): diese Hinweise laufen auch unter der Maus ab. */
const FESTE_FRIST: readonly (string | undefined)[] = [TRASH_KEY, 'undo-send']
/** Maus oder Tastatur steht auf dem Hinweis: Fehler und Hinweise mit Knopf warten so lange, danach bleiben mindestens drei Sekunden. */
export function haltToast(id: number): void {
  const t = state.toasts.find((x) => x.id === id)
  const u = toastUhren.get(id)
  if (!t || !u || u.rest !== undefined || FESTE_FRIST.includes(t.key) || (t.kind !== 'error' && !t.action)) return
  clearTimeout(u.uhr)
  toastUhren.set(id, { bis: u.bis, rest: Math.max(3000, u.bis - Date.now()) })
}
export function weiterToast(id: number): void {
  const rest = toastUhren.get(id)?.rest
  if (rest !== undefined) toastUhr(id, rest)
}
/** Welle 18: Hinweis sofort schliessen (z. B. nach Klick auf "Rückgängig"). */
export function dismissToast(id: number): void {
  clearTimeout(toastUhren.get(id)?.uhr)
  toastUhren.delete(id)
  if (state.toasts.some((t) => t.id === id)) set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}

// ---------------------------------------------------------------------------
// Laden
// ---------------------------------------------------------------------------
nachzueglerSpeicher((id, offen) => merkeEntwurf(id, { offen }))
export async function bootstrap(): Promise<void> {
  const api = getApi()
  const [settings, sessions, runs, projects, entwuerfe] = await Promise.all([
    api.settings.get(), api.sessions.list(), api.runs.list(), api.projects.list(), holeEntwuerfe()
  ])
  // Welle 74: angefangene Nachrichten (Text und Zitate) vom letzten Mal
  set((st) => ({ drafts: { ...Object.fromEntries(Object.entries(entwuerfe).flatMap(([id, e]) => (e.text ? [[id, e.text]] : []))), ...st.drafts } }))
  // neue Chats, in denen schon etwas stand, bekommen ihre Zeile in der Leiste wieder
  set((st) => ({ entwuerfe: [...st.entwuerfe, ...Object.entries(entwuerfe).flatMap(([id, e]) => (e.ort !== undefined && !st.entwuerfe.some((x) => x.id === id) ? [{ id, cwd: e.ort, at: e.at ?? 0, ...(e.ordner?.length ? { ordner: e.ordner } : {}) }] : []))] }))
  merkeNeueChats()
  setzeEntwuerfe(entwuerfe)
  setzeGemerkteAnhaenge(entwuerfe)
  setzeOffene(entwuerfe, new Set(runs.filter((r) => r.status === 'running' || r.status === 'queued').map((r) => r.runId))) // was beim letzten Mal nicht mehr hinausging
  set({ settings, sessions, runs, projects, mode: settings.agent.defaultMode, model: settings.model.model, sidebarCollapsed: settings.ui.sidebarCollapsed })
  restoreLayout()
  set({ projekteZu: ladeZu() })
  applyLook(settings.ui) // Welle 18: Grundschrift, Schrift fuer Chat/Code, kompakter Modus
  void refreshModels()
  api.runs.onEvent(handleEvent)
  void holeLaufende()
  api.runs.onListChanged(applyRunList)
  // Welle 2: Kanaele koennen im Main noch fehlen ("No handler registered") - jeder Aufruf einzeln abgesichert.
  safe(() => api.server.onStatusChanged((st) => set({ serverStatus: st })))
  // Welle 13b: Modell rechnet (auch Nebenaufrufe) -> Effekte pausieren
  safe(() => { api.server.onLlmBusy?.((busy) => { if (state.llmBusy !== busy) set({ llmBusy: busy }) }) })
  safe(() => { api.server.onSlotDisplaced?.(onSlotDisplaced) }) // Welle 27 Punkt 6
  // Stichwort vom Modell angelegt/geaendert (keyword_rules), Zoom per Tastatur/Mausrad (Welle 18) -> Einstellungen neu
  safe(() => api.settings.onChanged?.((st) => applySettingsFromMain(st)))
  // Windows: Forge hat llama-swap selbst gefunden. Bei mehreren Ordnern kann es der falsche sein, darum sagen, welcher es ist
  safe(() => api.settings.onLlamaSwapFound?.((ordner) => toast(`llama-swap gefunden: ${ordner}`, 'info', { ms: 15_000, key: 'llama-swap', action: { label: 'Ändern', run: () => openSettings(true, 'feld:server.exePath') } })))
  safe(() => api.window.onMaximizedChanged((m) => set({ maximized: m })))
  void refreshServerStatus()
  void refreshKeepAwake()
  void loadModelsInfo(false)
  safe(() => { api.window.isMaximized().then((m) => set({ maximized: m })).catch(() => undefined) })
  safe(() => api.memory.onChanged((points) => set({ memory: points })))
  void refreshMemory()
  safe(() => api.memory.onLearnProgress((p) => set({ learnProgress: p.phase === 'fertig' || p.phase === 'fehler' ? null : p })))
  safe(() => api.knowledge.onChanged((sources) => set({ knowledge: sources })))
  void refreshKnowledge()
  // Welle 21: Rueckfragen - beantwortet (auch am Handy) bzw. Lauf gestoppt -> Karte schliessen; offene nach Neuladen wieder zeigen
  const asksApi = (api as Partial<typeof api>).asks
  if (asksApi) {
    safe(() => asksApi.onResolved((p) => set((s) => ({ asks: s.asks.filter((x) => !(x.runId === p.runId && x.askId === p.askId)) }))))
    safe(() => { asksApi.pending().then((list) => set((s) => ({ asks: [...s.asks, ...list.filter((x) => !s.asks.some((y) => y.runId === x.runId && y.askId === x.askId))] }))).catch(() => undefined) })
  }
  safe(() => (api.sessions as Partial<typeof api.sessions>).onTitle?.(onTitle)) // Welle 74
  // Fernzugriff: Freigabe am Handy beantwortet -> Anfrage hier entfernen; Sitzungsliste von anderem Geraet geaendert -> neu laden.
  const remote = (api as Partial<typeof api>).remote
  if (remote) {
    safe(() => remote.onPermissionResolved((p) => set((s) => ({ permissions: s.permissions.filter((x) => !(x.runId === p.runId && x.call.id === p.callId)) }))))
    safe(() => remote.onSessionsChanged(() => { void refreshSessions(); void refreshProjects() })) // Welle 18c: auch Projekte (geloescht)
  }
  // Gemeinsamer Datenordner (Windows <-> Linux): fehlt er oder ist er noch von einem anderen System gesperrt -> deutlich melden
  const dataDirApi = (api as Partial<typeof api>).dataDir
  if (dataDirApi) {
    dataDirApi.info().then((i) => {
      if (i.error) toast(i.error, 'error')
      else if (i.lock.state === 'fremd' || i.lock.state === 'besetzt' || i.lock.state === 'fehler') toast(i.lock.message, 'error')
    }).catch(() => undefined)
  }
  // Welle 15: Auto-Update (Knopf links unten, Einstellungen → System)
  const updates = (api as Partial<typeof api>).updates
  if (updates) {
    safe(() => updates.onStatus(applyUpdateStatus))
    updates.status().then(applyUpdateStatus).catch(() => undefined)
  }
  // Welle 19: unabhaengiger Pruefer (Stand/Frage/Bericht, auch von der App aus gestartet)
  const pr = (api as Partial<typeof api>).pruefer
  if (pr) safe(() => pr.onChanged((p) => set((s) => ({ pruefer: { ...s.pruefer, [p.sessionId]: p } }))))
  startHintergrund() // Welle 53/74: Auftraege, Server und Befehle im Hintergrund
  const unterbrochen = await loadInterruptedRuns() // Welle 18 C: Auftrag lief beim letzten Beenden noch -> Hinweis "Weiter" in der Unterhaltung
  // Nur wenn es eben erst passiert ist: Ein alter, nie beantworteter Hinweis bestimmt nicht jeden weiteren Start
  const zuletzt = startChat(sessions, unterbrochen.filter((r) => r.reason === 'absturz' && Date.now() - r.detectedAt < 60_000).map((r) => r.sessionId))
  if (zuletzt) await openSession(zuletzt.id)
}

function safe(fn: () => void): void {
  try { fn() } catch (e) { console.warn('[forge]', (e as Error).message) }
}

/** Fehlertext aus einem abgelehnten IPC-Aufruf in Einsteiger-Deutsch. */
export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/No handler registered/i.test(m)) return 'Diese Funktion ist im Hauptprozess noch nicht verfügbar.'
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

// ---------------------------------------------------------------------------
// Welle 2: Modelle, Server, Wachhalten, Nutzung, Panels, Navigation, Fenster
// ---------------------------------------------------------------------------
export async function loadModelsInfo(refresh: boolean): Promise<void> {
  set({ modelsLoading: true })
  try {
    const info = await getApi().modelsInfo.get({ refresh })
    const ids = info.models.map((m) => m.id)
    const cur = state.settings.model.model
    set({ modelsInfo: info, models: ids.length === 0 ? [cur] : ids.includes(cur) ? ids : [cur, ...ids] })
  } catch (e) {
    set({
      modelsInfo: {
        status: 'error', models: state.modelsInfo?.models ?? [], current: state.settings.model.model, fromCache: true,
        fetchedAt: state.modelsInfo?.fetchedAt ?? null, error: { code: 'unknown', message: errText(e) }
      }
    })
  } finally {
    set({ modelsLoading: false })
  }
}

/** Welle 79: beim Oeffnen des Modell-Menues. Erst, was schon da ist, dann frisch vom Server: seine Modell-Liste kann sich geaendert haben (Welle 81),
 *  und kennt Forge ein geladenes Modell noch nicht, liest es dessen Denkstufen gleich. Antwortet der Server nicht, bleibt die Liste, wie sie ist. */
export async function modelleBeimOeffnen(): Promise<void> {
  await loadModelsInfo(false)
  try {
    const info = await getApi().modelsInfo.get({ refresh: true })
    if (info.status === 'ok') set({ modelsInfo: info })
  } catch { /* der letzte Stand bleibt */ }
}

/** Modell waehlen: in den Einstellungen speichern (gilt fuer neue Runs) und als aktuelles Modell setzen. */
export async function selectModel(id: string): Promise<void> {
  set({ model: id })
  try {
    await saveSettings({ ...state.settings, model: { ...state.settings.model, model: id } })
  } catch (e) {
    toast(`Modell konnte nicht gespeichert werden: ${errText(e)}`, 'error')
  }
}

/** genau: samt anderen Modell-Servern auf diesem PC (Server-Fenster); sonst nur „antwortet er noch?“. */
export async function refreshServerStatus(genau = false): Promise<void> {
  try { set({ serverStatus: await getApi().server.status(genau ? { genau } : undefined) }) } catch { /* Handler fehlt noch */ }
}

export async function startServer(): Promise<void> {
  if (state.serverBusy) return
  set({ serverBusy: true })
  try {
    const r = await getApi().server.start()
    set({ serverStatus: r.status })
    // Welle 18 C: uebrig gebliebener Modell-Server - „Ansehen“ oeffnet den Doktor, dort steht „Beenden“
    if (!r.ok && r.status.orphanModelProcesses?.length) toast(r.error.message, 'error', { action: { label: 'Ansehen', run: () => openDoctor(true) } })
    else if (!r.ok) toast(`${r.error.message}${r.error.hint ? ' ' + r.error.hint : ''}`, 'error', { action: { label: 'Ansehen', run: () => openDoctor(true) } })
    else { toast(r.status.state === 'running' ? 'Modell-Server läuft.' : 'Modell-Server wird gestartet …', 'success'); void loadModelsInfo(true) }
  } catch (e) {
    toast(`Server starten fehlgeschlagen: ${errText(e)}`, 'error')
  } finally {
    set({ serverBusy: false })
  }
}

export async function stopServer(): Promise<void> {
  try { set({ serverStatus: await getApi().server.stop() }) } catch (e) { toast(`Server stoppen fehlgeschlagen: ${errText(e)}`, 'error') }
}

export async function refreshKeepAwake(): Promise<void> {
  try { set({ keepAwake: await getApi().keepAwake.get() }) } catch { /* Handler fehlt noch */ }
}

export async function setKeepAwake(on: boolean): Promise<void> {
  try { set({ keepAwake: await getApi().keepAwake.set(on) }) } catch (e) { toast(`Wachhalten fehlgeschlagen: ${errText(e)}`, 'error') }
}

/** Nutzung steht im Reiter „Analyse“ des Seitenfensters. */
/** Seite „Gedächtnis“ zeigen; id = dieser Eintrag ist aufgeklappt. Aufruf ueber openMemory (state/layout.ts). */
export function showMemory(open: boolean, focus: string | null = null): void { set({ memoryOpen: open, memoryFocus: focus, ...(open ? { settingsOpen: false } : {}) }) }

// ---------------------------------------------------------------------------
// Phase 3: Gedaechtnis
// ---------------------------------------------------------------------------
export async function refreshMemory(): Promise<void> {
  try { set({ memory: await getApi().memory.list() }) } catch { /* Handler fehlt noch */ }
}
/** Welle 74: einen Eintrag im Speicher der Oberflaeche ersetzen bzw. (null) entfernen - geschrieben hat ihn schon der Hauptprozess. */
export function patchMemory(id: string, p: MemoryPoint | null): void {
  set((s) => ({ memory: p ? (s.memory.some((x) => x.id === id) ? s.memory.map((x) => (x.id === id ? p : x)) : [p, ...s.memory]) : s.memory.filter((x) => x.id !== id) }))
}
export async function addMemory({ ueberall, ...o }: { title: string; body: string; tags?: string[]; /** gilt in jedem Projekt statt nur im offenen */ ueberall?: boolean }): Promise<void> {
  try { const p = await getApi().memory.add({ ...o, project: ueberall ? null : state.session?.cwd ?? null }); set((s) => ({ memory: [p, ...s.memory.filter((x) => x.id !== p.id)], memoryFocus: p.id })) }
  catch (e) { toast(`Merken fehlgeschlagen: ${errText(e)}`, 'error') }
}

// ---------------------------------------------------------------------------
// Welle 6: Wissensquellen (Einstellungen -> Wissen). Fehler werden als Toast gemeldet, der Zustand kommt ueber onChanged
// bzw. aus der Antwort des Aufrufs.
// ---------------------------------------------------------------------------
export async function refreshKnowledge(): Promise<void> {
  try { set({ knowledge: await getApi().knowledge.list() }) } catch { /* Handler fehlt noch */ }
}
/** Ordner als Wissensquelle hinzufuegen (ohne Pfad oeffnet der Main-Prozess den Ordnerdialog). */
export async function addKnowledgeSource(path?: string): Promise<KnowledgeSourceStatus | null> {
  try {
    const st = await getApi().knowledge.add(path ? { path } : undefined)
    if (st) { set((s) => ({ knowledge: [...s.knowledge.filter((x) => x.id !== st.id), st] })); toast(`„${st.name}“ wird eingelesen`, 'success') }
    return st
  } catch (e) { toast(`Hinzufügen fehlgeschlagen: ${errText(e)}`, 'error'); return null }
}
export async function removeKnowledgeSource(id: string): Promise<void> {
  try { await getApi().knowledge.remove(id); set((s) => ({ knowledge: s.knowledge.filter((x) => x.id !== id) })) }
  catch (e) { toast(`Quelle entfernen fehlgeschlagen: ${errText(e)}`, 'error') }
}
export async function updateKnowledgeSource(o: { id: string; enabled?: boolean; name?: string; exts?: string[] }): Promise<void> {
  // Optimistisch anzeigen, dann mit der Antwort des Main-Prozesses abgleichen.
  set((s) => ({ knowledge: s.knowledge.map((x) => (x.id === o.id ? { ...x, ...(o.enabled !== undefined ? { enabled: o.enabled } : {}), ...(o.name !== undefined ? { name: o.name } : {}) } : x)) }))
  try { const st = await getApi().knowledge.update(o); set((s) => ({ knowledge: s.knowledge.map((x) => (x.id === st.id ? st : x)) })) }
  catch (e) { toast(`Quelle ändern fehlgeschlagen: ${errText(e)}`, 'error'); void refreshKnowledge() }
}
/** Neu indizieren (ohne id: alle Quellen). Der Spinner kommt ueber onChanged (indexing: true). */
export async function reindexKnowledge(id?: string): Promise<void> {
  set((s) => ({ knowledge: s.knowledge.map((x) => (!id || x.id === id ? { ...x, indexing: true } : x)) }))
  try { set({ knowledge: await getApi().knowledge.reindex(id) }) }
  catch (e) { toast(`Neu einlesen fehlgeschlagen: ${errText(e)}`, 'error'); void refreshKnowledge() }
}

// Live-Tempo: Zeichen der letzten ~2 s -> Tokens/s (Schaetzung 3,5 Zeichen je Token, wie core/context/tokens).
const tpsSamples: { t: number; chars: number }[] = []
let tpsAus: (() => void) | null = null
function computeLiveTps(now: number): number {
  while (tpsSamples.length && now - tpsSamples[0]!.t > 2000) tpsSamples.shift()
  if (!tpsSamples.length) return 0
  const span = Math.max(400, now - tpsSamples[0]!.t)
  const chars = tpsSamples.reduce((a, s) => a + s.chars, 0)
  return Math.round(((chars / 3.5) / (span / 1000)) * 10) / 10
}
function noteTokens(text: string): void {
  const now = performance.now()
  while (tpsSamples.length && now - tpsSamples[0]!.t > 2000) tpsSamples.shift()
  tpsSamples.push({ t: now, chars: text.length })
  // Anzeige zweimal je Sekunde im gemeinsamen langsamen Takt (ruht bei verdecktem Fenster); endet von selbst, wenn nichts mehr kommt
  tpsAus ??= langsamAn(updateTps, 500)
}
function updateTps(): void {
  const now = performance.now()
  const next = computeLiveTps(now)
  if (!tpsSamples.length) {
    tpsAus?.()
    tpsAus = null
    if (state.liveTps !== 0) set({ liveTps: 0 })
    return
  }
  if (next !== state.liveTps) set({ liveTps: next })
}

export function navBack(): void {
  if (state.settingsOpen || state.memoryOpen) { leaveViews(); return } // von einer Seite zurueck in den Chat
  if (state.navIndex <= 0) return
  const i = state.navIndex - 1
  set({ navIndex: i })
  void openSession(state.navHistory[i], false)
}
export function navForward(): void {
  if (state.navIndex >= state.navHistory.length - 1) return
  const i = state.navIndex + 1
  set({ navIndex: i })
  void openSession(state.navHistory[i], false)
}

export async function windowMinimize(): Promise<void> { try { await getApi().window.minimize() } catch (e) { toast(errText(e), 'error') } }
export async function windowMaximize(): Promise<void> { try { await getApi().window.maximize() } catch (e) { toast(errText(e), 'error') } }
export async function windowClose(): Promise<void> { try { await getApi().window.close() } catch (e) { toast(errText(e), 'error') } }

export async function refreshModels(): Promise<void> {
  try {
    const list = await getApi().models.list()
    const cfg = state.settings.model.model
    set({ models: list.includes(cfg) ? list : [cfg, ...list] })
  } catch {
    set({ models: [state.settings.model.model] })
  }
}

export async function refreshSessions(): Promise<void> {
  const neu = await getApi().sessions.list()
  // Wunsch QoL: Titel des offenen Chats mitziehen (z. B. erste Nachricht kam von der App - Titel wird beim Senden gesetzt)
  set((st) => {
    const sessions = gleicheBehalten(st.sessions, neu)
    const open = st.session
    const e = open ? sessions.find((x) => x.id === open.id) : undefined
    const sync = open && e && e.title && e.title !== open.title ? { session: { ...open, title: e.title, ...(e.titleManual ? { titleManual: true } : {}) } } : {}
    return { sessions, ...sync }
  })
}

/** Welle 77: Meldungen des Modell-Servers zu einem Auftrag („Neuer Versuch …“, „Kontext zu groß …“) gehoeren zu seinem Chat - im naechsten stoeren sie. */
const ohneLaufHinweise = (l: readonly Toast[]): Toast[] => l.filter((t) => !t.key?.startsWith('lauf:'))
export async function openSession(id: string, pushHistory = true): Promise<void> {
  const s = mitNichtZugestellten(await getApi().sessions.get(id)) // Welle 74: was hier nicht hinausging, steht noch da
  if (pushHistory && state.navHistory[state.navIndex] !== id) {
    const hist = [...state.navHistory.slice(0, state.navIndex + 1), id].slice(-50)
    set({ navHistory: hist, navIndex: hist.length - 1 })
  }
  merkeChat(id)
  const running = state.runs.find((r) => r.sessionId === id && r.status === 'running') ?? state.runs.find((r) => r.sessionId === id && r.status === 'queued')
  if (state.activeRunId !== running?.runId) weglegen()
  const live = holen(running?.runId)
  set((st) => ({
    session: s, entwurf: null, mode: s.mode, model: s.model || st.model,
    activeRunId: running?.runId ?? null,
    ...(st.session?.id !== s.id ? { toasts: ohneLaufHinweise(st.toasts) } : {}),
    ...live, // Welle 74: Text, Schritt und Wartezeile dieses Auftrags, auch wenn man zwischendurch woanders war
    // Welle 72: Messwerte frueherer Laeufe (auch nach einem Neustart) aus der gespeicherten Unterhaltung
    fokusFeld: st.fokusFeld + 1,
    // eine offene Datei gehoert zum Ordner des vorigen Chats
    ...(st.preview && st.session && st.session.id !== s.id ? { preview: null, previewError: null, ...(st.panel === 'datei' ? { panel: st.panelLast } : {}) } : {}),
    runTelemetry: { ...Object.fromEntries(Object.entries(s.runRecords ?? {}).flatMap(([id, r]) => (r.telemetry ? [[id, r.telemetry]] : []))), ...st.runTelemetry }
  }))
  void refreshHooksPrompt(s.id) // Welle 14 Teil 3: Hooks in forge.json noch nicht freigegeben? -> Karte
  void refreshPruefer(s.id) // Welle 19: letzter Vertrauensbericht dieses Chats
}

/** Welle 19: Stand des unabhaengigen Pruefers fuer einen Chat laden. */
export async function refreshPruefer(sessionId: string): Promise<void> {
  const pr = (getApi() as Partial<ReturnType<typeof getApi>>).pruefer
  if (!pr) return
  try {
    const p = await pr.state({ sessionId })
    if (p) set((s) => ({ pruefer: { ...s.pruefer, [sessionId]: p } }))
  } catch { /* aeltere Hauptprozesse ohne Kanal */ }
}

/** Welle 20: Knopf "Aufräumen" in der Fertig-Karte - loescht nur die vom Lauf gemeldeten Testprogramme (Hauptprozess prueft). */
export async function cleanStrayFiles(runId: string): Promise<void> {
  const api = getApi().changes
  if (!api.cleanStray) return
  try {
    const r = await api.cleanStray(runId)
    set((s) => ({ strayFiles: { ...s.strayFiles, [runId]: [] } }))
    toast(r.removed.length ? `Aufgeräumt: ${r.removed.join(', ')}${r.kept.length ? ` (nicht gelöscht: ${r.kept.join(', ')})` : ''}` : 'Nichts mehr aufzuräumen.', 'info')
  } catch (e) {
    toast(`Aufräumen fehlgeschlagen: ${(e as Error).message}`, 'error')
  }
}

/** Welle 19: Knopf "Unabhängig prüfen" unter der Fertig-Karte. */
export async function startPruefer(sessionId: string, runId?: string): Promise<void> {
  try {
    const r = await getApi().pruefer.start({ sessionId, ...(runId ? { runId } : {}) })
    if (!r.ok) toast(r.error ?? 'Prüfung konnte nicht starten.', 'error')
  } catch (e) {
    toast(`Prüfung konnte nicht starten: ${(e as Error).message}`, 'error')
  }
}

export async function answerPruefer(sessionId: string, questionId: string, choice: PrueferChoice, note?: string): Promise<void> {
  try {
    const ok = await getApi().pruefer.answer({ sessionId, questionId, choice, ...(note ? { note } : {}) })
    if (!ok) toast('Die Frage ist nicht mehr offen.', 'info')
  } catch (e) {
    toast(`Antwort nicht angekommen: ${(e as Error).message}`, 'error')
  }
}

export async function stopPruefer(sessionId: string): Promise<void> {
  try { await getApi().pruefer.stop({ sessionId }) } catch { /* egal */ }
}

export { startBgTask, stopBgTask, dismissBgTask, moveActiveRunToBackground, moveStepToBackground, bringTaskToFront } from './hintergrund'

/**
 * Welle 14 Teil 3: Unterhaltung oeffnen und zur Nachricht springen (Volltextsuche in der Seitenleiste). createdAt (aus dem Treffer):
 * findet die Nachricht auch, wenn die Anzeige lokale Hinweiszeilen enthaelt (Index weicht dann vom gespeicherten Verlauf ab).
 */
export async function openSessionAt(id: string, messageIndex: number, createdAt?: number): Promise<void> {
  try {
    if (state.session?.id !== id) await openSession(id)
    set({ jumpTo: { sessionId: id, messageIndex, ...(createdAt ? { createdAt } : {}), nonce: Date.now() }, memoryOpen: false, settingsOpen: false })
  } catch (e) {
    toast(`Der Chat lässt sich nicht öffnen: ${errText(e)}`, 'error')
  }
}
export function clearJump(): void { set({ jumpTo: null }) }
/** Welle 74: im offenen Chat zu einer Nachricht (Zitat) - ohne die ganze Zeile aufzuhellen. null = nur nicht mehr am Ende festhalten. */
export function springeImChat(messageIndex: number | null, createdAt?: number): void {
  if (state.session) set({ jumpTo: { sessionId: state.session.id, messageIndex: messageIndex ?? -1, ...(createdAt ? { createdAt } : {}), nonce: Date.now(), leise: true } })
}

/** Welle 14 Teil 3: Karte "Hooks freigeben" fuer das Projekt der Unterhaltung (nur bei offener/geaenderter/fehlerhafter Freigabe). */
export async function refreshHooksPrompt(sessionId: string): Promise<void> {
  const api = getApi().hooks
  if (!api) return
  try {
    const st = await api.state({ sessionId })
    if (state.session?.id !== sessionId) return
    set({ hooksPrompt: st.status === 'pending' || st.status === 'changed' || st.status === 'invalid' ? { ...st, sessionId } : null })
  } catch {
    if (state.hooksPrompt?.sessionId === sessionId) set({ hooksPrompt: null })
  }
}
/** Antwort der Karte: genau diese Hooks (Pruefsumme) freigeben bzw. ablehnen. */
export async function decideHooks(approve: boolean): Promise<void> {
  const p = state.hooksPrompt
  const api = getApi().hooks
  if (!p || !api) return
  try {
    await api.decide({ sessionId: p.sessionId, hash: p.hash, approve })
    toast(approve ? 'Freigegeben. Die eigenen Befehle laufen ab dem nächsten Auftrag.' : 'Abgelehnt. Die eigenen Befehle laufen nicht (änderbar unter Einstellungen → Verhalten → Freigaben).', approve ? 'success' : 'info')
    set({ hooksPrompt: null })
  } catch (e) {
    toast(`Freigabe nicht gespeichert: ${errText(e)}`, 'error')
    void refreshHooksPrompt(p.sessionId) // forge.json inzwischen geaendert -> neue Fassung zeigen
  }
}
export function closeHooksPrompt(): void { set({ hooksPrompt: null }) }

/** Welle 14 Teil 3: Text einer Hook-Hinweiszeile. */
export function hookNoteText(n: Pick<HookNote, 'event' | 'command' | 'ok' | 'blocked' | 'target'>): string {
  if (n.event === 'beforeCommand') return n.blocked ? `Hook hat den Befehl gesperrt: ${n.target ?? ''} (${n.command})` : `Hook vor dem Befehl ok: ${n.command}`
  if (n.event === 'afterEdit') return `${n.ok ? 'Hook nach Änderung' : 'Hook nach Änderung fehlgeschlagen'}${n.target ? ` (${n.target})` : ''}: ${n.command}`
  return `${n.ok ? 'Hook beim Abschluss' : 'Hook beim Abschluss fehlgeschlagen'}: ${n.command}`
}

/**
 * Neuer Chat (Knopf, Strg N, „/neu“): ohne cwd = ohne Projekt, mit cwd = in diesem Projekt - dort bleibt er. Die Zeile steht sofort oben in
 * ihrem Block; die Sitzung selbst entsteht erst beim ersten Senden (send). Ein leerer neuer Chat je Ort genuegt (state/neuer-chat.ts).
 */
export async function newSession(cwd?: string | null): Promise<void> { neuerChat(cwd) }

/** Startbild mit diesem Entwurf zeigen. */
export function entwurfAnzeigen(e: Entwurf): void {
  weglegen()
  set({
    session: null, draftCwd: e.cwd || null, entwurf: e.id, activeRunId: null, ...LEER, toasts: ohneLaufHinweise(state.toasts),
    memoryOpen: false, settingsOpen: false, panel: null, preview: null, previewError: null, drawerOpen: false, fokusFeld: state.fokusFeld + 1
  })
}

/** Ordner des Entwurfs waehlen (Chip ueber dem Eingabefeld); null = "Kein Ordner". Nur ohne offene Sitzung (cwd einer Sitzung ist fest). */
export function setDraftCwd(cwd: string | null): void {
  if (state.session) return
  entwurfUmziehen(cwd)
  set({ draftCwd: cwd })
}

/** Entwurf in eine echte Sitzung verwandeln (beim ersten Senden). cwd '' = "Kein Ordner". */
async function createDraftSession(gedaechtnisEintrag?: string): Promise<Session | null> {
  try {
    const s = await getApi().sessions.create({ ...entwurfOrdner(), mode: state.mode, ...(gedaechtnisEintrag ? { gedaechtnisEintrag } : {}) }) // Welle 74: Projekt, eigene Ordner oder nichts
    entwurfLeeren()
    const hist = [...state.navHistory.slice(0, state.navIndex + 1), s.id].slice(-50)
    set({ session: s, draftCwd: null, activeRunId: null, ...LEER, ...ausEntwurfWirdChat(s), navHistory: hist, navIndex: hist.length - 1 })
    await refreshSessions()
    try { set({ projects: await getApi().projects.list() }) } catch { /* optional */ }
    return s
  } catch (e) {
    toast(`Chat anlegen fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  }
}

/** Angeheftete Projekte speichern: stehen oben in der Leiste, in dieser Reihenfolge (Ziehen bzw. „Oben anheften“ / „Lösen“). */
export async function setPinnedProjects(pins: string[]): Promise<void> {
  const st = state.settings
  try { await saveSettings({ ...st, ui: { ...st.ui, pinnedProjects: pins.slice(0, 200) } }) }
  catch (e) { toast(`Anheften fehlgeschlagen: ${errText(e)}`, 'error') }
}

export async function deleteSession(id: string): Promise<void> {
  await getApi().sessions.delete(id)
  if (state.session?.id === id) set({ session: null })
  await refreshSessions()
}

export async function pickProject(): Promise<string | null> {
  const p = await getApi().projects.pick()
  if (p) set({ projects: await getApi().projects.list() })
  return p
}

/** Projekt waehlen: letzte Sitzung dieses Ordners oeffnen; gibt es keine, Entwurf in diesem Ordner. (cwd einer Sitzung ist fest.) */
export async function switchProject(cwd: string): Promise<void> {
  const last = state.sessions.find((s) => s.cwd.toLowerCase() === cwd.toLowerCase())
  if (last) { await openSession(last.id); return }
  await newSession(cwd)
}

/** Projektliste neu laden (z. B. nachdem ein anderes Geraet ein Projekt geloescht hat). */
export async function refreshProjects(): Promise<void> {
  try { set({ projects: await getApi().projects.list() }) } catch { /* optional */ }
}

/** Chats eines Projekts (gleicher Ordner wie in der Seitenleiste; "Ohne Projekt"-Chats zaehlen nie). */
export function projectChats(sessions: SessionSummary[], cwd: string, projects: readonly string[] = state.projects): SessionSummary[] {
  // Wunsch QoL: wie die Seitenleiste - auch Chats aus Unterordnern und per „In Projekt verschieben“ zugeordnete
  return sessions.filter((s) => { const at = chatPlace(s, projects); return at.kind === 'project' && pathStyleKey(at.cwd) === pathStyleKey(cwd) })
}

/**
 * Welle 18c: Projekt loeschen (Dialog in der Seitenleiste) - dauerhaft, auch nach einem Neustart und in der App. Die Chats des
 * Projekts werden mitgeloescht ('delete') oder nach "Ohne Projekt" verschoben ('move'); beides macht der Main-Prozess in einem
 * Schritt und meldet es allen Geraeten. Der Ordner auf der Festplatte und gelerntes Wissen bleiben immer erhalten.
 * Rueckgabe: true = geloescht.
 */
export async function deleteProject(cwd: string, chats: ProjectChatsAction = 'move'): Promise<boolean> {
  const api = getApi().projects
  let r: ProjectDeleteResult
  try {
    if (!api.delete) throw new Error('diese Version kann das noch nicht')
    r = await api.delete({ cwd, chats })
  } catch (e) {
    toast(`Projekt löschen fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
  const same = (p: string | null | undefined): boolean => !!p && pathStyleKey(p) === pathStyleKey(cwd)
  set({ projects: r.projects })
  if (same(state.draftCwd)) set({ draftCwd: null })
  const open = state.session
  if (open && projectChats([open], cwd, [...state.projects, cwd]).length) {
    if (chats === 'delete') set({ session: null })
    else {
      // verschoben: die offene Unterhaltung steht jetzt unter "Chats" (eigener Arbeitsordner)
      try { const fresh = await getApi().sessions.get(open.id); if (state.session?.id === fresh.id) set({ session: mitNichtZugestellten(fresh) }) } catch { set({ session: null }) }
    }
  }
  if (state.entwuerfe.some((e) => same(e.cwd))) set((st) => ({ entwuerfe: st.entwuerfe.filter((e) => !same(e.cwd) || e.id === st.entwurf).map((e) => (same(e.cwd) ? { ...e, cwd: '' } : e)) }))
  const pins = state.settings.ui.pinnedProjects ?? []
  if (pins.some(same)) await setPinnedProjects(pins.filter((p) => !same(p)))
  const names = state.settings.ui.projectNames ?? {}
  if (Object.keys(names).some(same)) { const st = state.settings; try { await saveSettings({ ...st, ui: { ...st.ui, projectNames: Object.fromEntries(Object.entries(names).filter(([p]) => !same(p))) } }) } catch { /* nur Anzeigename */ } }
  await refreshSessions()
  const what = chats === 'delete'
    ? (r.deleted ? `${r.deleted} ${r.deleted === 1 ? 'Chat' : 'Chats'} gelöscht${r.kept ? `, noch ${Math.round(TRASH_KEEP_MS / 86_400_000)} Tage zurückzuholen` : ''}` : 'keine Chats')
    : (r.moved ? `${r.moved} ${r.moved === 1 ? 'Chat' : 'Chats'} nach „Ohne Projekt“ verschoben` : 'keine Chats')
  toast(`Projekt „${basename(cwd)}“ gelöscht (${what}, Ordner bleibt). Gelerntes Wissen bleibt erhalten.`, 'success')
  return true
}

export interface AppInfo { version: string; commit: string; builtAt: string; build?: number; hotfix?: number; sha?: string }

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------
/**
 * Auftrag senden. attachments = absolute Pfade angehaengter Referenzdateien (Welle 6, max. 8); der Main-Prozess liest sie
 * und haengt sie an die Nutzer-Nachricht an. Lokal zeigen wir sofort die Dateinamen als Chips (message.attachments).
 */
export async function send(userInput: string, attachments: string[] = [], once?: { mode: Mode }, extra?: { fromPlan?: boolean; fortsetzen?: 'weiter' | 'anders'; zitate?: NachrichtZitate }): Promise<void> {
  const zitate = extra?.zitate // Welle 74: stehen vorn in userInput (core/zitat.ts)
  const api = getApi()
  let s = state.session
  const ortVorher = zitatOrt(state)
  const bau = state.activeRunId ? undefined : weiterbauVon(ortVorher) // Welle 85 „Weiterbauen“: der Eintrag hängt an genau dieser Nachricht
  if (!s) {
    // Entwurf (Neue Unterhaltung): erst jetzt die Sitzung im gewaehlten Ordner anlegen
    const ort = ortVorher
    s = await createDraftSession(bau?.id)
    if (!s) return zurueckInsFeld(ort, userInput, zitate, attachments) // Welle 74: nichts geht verloren (die Meldung kam schon)
    // Welle 39 Punkt 6: im Entwurf gewähltes Profil gehört jetzt zum Chat
    const dp = state.draftProfile
    if (dp) {
      try { await api.sessions.setMeta({ sessionId: s.id, meta: { profile: dp } }); s = { ...s, profile: dp } } catch { /* Einstellung gilt */ }
      set({ draftProfile: null })
    }
    // Welle 40: im Entwurf gewählter Aufwand gehört jetzt zum Chat (gilt ab diesem ersten Auftrag)
    const de = state.draftEffort
    if (de) {
      try { await api.sessions.setMeta({ sessionId: s.id, meta: { effort: de } }); s = { ...s, effortPick: de } } catch { /* Einstellung gilt */ }
      set({ draftEffort: null })
    }
  }
  // Welle 14: waehrend eines Laufs steuern (Nachricht vor der naechsten Modellrunde einspeisen); geht das nicht, einreihen
  if (state.activeRunId) {
    await steuereOderReihe(userInput, attachments, false, zitate)
    return
  }
  zuEnde.delete(s.id)
  cancelPrewarm() // laufendes Vorwaermen bricht der Main-Prozess beim Laufstart selbst ab
  clearContinueOffer(s.id)
  const files = attachments.slice(0, 8)
  const offen = { text: userInput, at: Date.now(), ...(zitate ? { zitate } : {}), ...(files.length ? { dateien: files } : {}), ...(once ? { einmal: once.mode } : {}) } // Welle 74: bis sie ankommt (core/nachzuegler.ts)
  // Welle 24: Lesebestaetigung - lokal sofort "gesendet" (✓); gelesen/nicht zugestellt meldet der Hauptprozess bzw. der Fehlstart
  const userMsg: ChatMessage = { role: 'user', content: userInput, createdAt: offen.at, delivery: 'sent', ...(files.length || bau ? { attachments: [...(bau ? [gedaechtnisAnhangName(bau.titel)] : []), ...files.map(basename)] } : {}), ...(zitate ? { zitate } : {}) }
  // Welle 26/26b: gleicher Titel wie im Hauptprozess - sofort an der Sitzung UND am Eintrag der Seitenleiste (optimistisch)
  const autoT = titleForSend(s, auftragOhneZitat(userInput, zitate))
  set((st) => ({
    session: { ...s!, messages: [...s!.messages, userMsg], title: autoT ?? s!.title },
    // Welle 74: nur Schreiben schiebt einen Chat nach oben - hier sofort, der Hauptprozess merkt es sich ebenso (merkeEigeneNachricht)
    sessions: st.sessions.map((x) => (x.id === s!.id ? { ...x, lastUserAt: userMsg.createdAt, messageCount: (x.messageCount ?? 0) + 1, ...(autoT ? { title: autoT } : {}) } : x)),
    liveText: false, liveDenkt: false
  }))
  try {
    // once (Welle 7, "/plan <Aufgabe>"): Modus gilt nur fuer diesen Lauf, der Main-Prozess laesst den Sitzungsmodus unveraendert.
    const { runId, title } = await api.runs.start({
      sessionId: s.id, userInput, mode: once?.mode ?? state.mode, model: state.model,
      ...(files.length ? { attachments: files } : {}), ...(zitate ? { zitate } : {}), ...(once ? { keepSessionMode: true } : {}), ...(extra?.fromPlan ? { fromPlan: true } : {}), ...(extra?.fortsetzen ? { fortsetzen: extra.fortsetzen } : {}), ...(bau ? { gedaechtnisEintrag: bau.id } : {}),
      ...(state.sandboxPick !== null ? { sandbox: state.sandboxPick } : {}) // Welle 46c: Schalter im Fenster gilt vor der Einstellung
    })
    const early = earlyWait?.runId === runId ? earlyWait : null
    earlyWait = null
    if (bau) setzeWeiterbau(null, ortVorher)
    // schon uebernommen (Laufliste kam vorher)? Dann den Wartezustand behalten
    set({ activeRunId: runId, ...(early ? { waitProgress: early.progress, waitMarks: early.marks } : state.activeRunId === runId ? {} : { waitProgress: null, waitMarks: [] }) })
    if (title) applySessionTitle(s.id, title) // Welle 26b: der Hauptprozess hat das letzte Wort
    merkeUnterwegs(runId, s.id, offen)
    merkeGesendet(runId, userInput, files)
    offerUndoSend(s.id, runId, userInput, files, zitate)
    set({ runs: await api.runs.list() })
    void refreshSessions()
  } catch (e) {
    nichtZugestellt(s.id, offen) // Welle 74: steht auch nach einem Chatwechsel oder Neustart noch da
    if (state.session?.id === s.id) set({ activeRunId: null })
    markFailed(userMsg.createdAt)
    toast(`Start fehlgeschlagen: ${(e as Error).message}`, 'error')
  }
}

/**
 * Welle 49 "Rückgängig senden" (wie beim E-Mail-Programm): einige Sekunden nach dem Start eines NEUEN Auftrags steht im Hinweis der
 * Knopf "Rückgängig". Er stoppt den Auftrag (bzw. nimmt ihn aus der Warteschlange), entfernt die Nachricht und alles danach aus dem
 * Verlauf (Dateien bleiben) und stellt den Text wieder ins Eingabefeld.
 */
function offerUndoSend(sessionId: string, runId: string, text: string, dateien: readonly string[], zitate?: NachrichtZitate): void {
  if (!getApi().runs.editMessage) return
  const at = Date.now()
  toast('Gesendet.', 'info', {
    ms: UNDO_SEND_MS, key: 'undo-send',
    action: {
      label: 'Rückgängig',
      run: () => {
        if (Date.now() - at > UNDO_SEND_MS + 1000) return toast('Zu spät – nutze „Bearbeiten“ an der Nachricht.', 'error')
        void undoSend(sessionId, runId, text, dateien, zitate)
      }
    }
  })
}
/** Welle 49: Senden rueckgaengig machen (s. offerUndoSend). */
export async function undoSend(sessionId: string, runId: string, text: string, dateien: readonly string[] = [], zitate?: NachrichtZitate): Promise<boolean> {
  return !!(await editDuringRun(sessionId, { messageIndex: 0, runId, restore: text, undo: true, ...(zitate ? { zitate } : {}), ...(dateien.length ? { dateien } : {}) }))
}
/** Welle 79: Dateien der hier gesendeten Nachrichten je Auftrag (bis zum Neustart) - „Stoppen und bearbeiten“ legt sie wieder ans Eingabefeld. */
const gesendet = new Map<string, { text: string; dateien: readonly string[] }[]>()
function merkeGesendet(runId: string, text: string, dateien: readonly string[]): void {
  if (!dateien.length) return
  if (gesendet.size >= 200) gesendet.delete([...gesendet.keys()][0]!)
  gesendet.set(runId, [...(gesendet.get(runId) ?? []), { text: text.trim(), dateien }])
}
/** text = eigene Worte der Nachricht (samt Zitaten), wie sie im Verlauf stehen. Leer = nicht (mehr) bekannt. */
export const gesendeteDateien = (runId: string | null | undefined, text: string): readonly string[] =>
  (runId ? gesendet.get(runId)?.find((x) => x.text === text.trim())?.dateien : undefined) ?? []

/** Welle 26b: Titel einer Sitzung in Seitenleiste und offenem Chat setzen (ohne Neuladen). */
export function applySessionTitle(id: string, title: string): void {
  set((st) => ({
    sessions: withSessionTitle(st.sessions, id, title),
    ...(st.session?.id === id && st.session.title !== title ? { session: { ...st.session, title } } : {})
  }))
}

/** Welle 74: Titel gewechselt (von Forge oder selbst umbenannt) - Leiste und Kopf im selben Schritt; den Effekt spielt components/ui/Titel. */
function onTitle(e: TitleChanged): void {
  const titleManual = e.by === 'user' || undefined // „Titel neu finden“ macht auch einen eigenen Namen wieder zu einem von Forge
  set((st) => ({
    sessions: st.sessions.map((s) => (s.id === e.sessionId ? { ...s, title: e.to, titleManual } : s)),
    ...(st.session?.id === e.sessionId ? { session: { ...st.session, title: e.to, titleManual } } : {})
  }))
}

/** Rechtsklick „Titel neu finden“. */
export async function retitleChat(id: string): Promise<void> {
  try {
    const r = await getApi().sessions.retitle(id)
    if (r.state === 'gleich') toast('Der Titel passt schon – Forge hat keinen besseren gefunden.', 'info')
    else if (r.state === 'spaeter') toast('Forge sucht den neuen Titel nach der nächsten Antwort in diesem Chat. So muss nichts neu eingelesen werden.', 'info')
    else if (r.state === 'leer') toast('Dieser Chat hat noch kein Thema.', 'info')
  } catch (e) { toast((e as Error).message, 'error') }
}

/** Welle 24: lokale, noch "gesendete" Nachricht als "nicht zugestellt" markieren (Lauf-Start fehlgeschlagen). */
function markFailed(createdAt?: number): void {
  const s = state.session
  if (!s) return
  // ohne createdAt: nur die juengste Nachricht mit Status (eine aeltere bleibt, wie sie ist)
  const i = createdAt !== undefined ? s.messages.findIndex((m) => m.role === 'user' && m.createdAt === createdAt) : lastDeliveryIndex(s.messages)
  if (i < 0 || s.messages[i].delivery !== 'sent') return
  const messages = s.messages.slice()
  messages[i] = { ...messages[i], delivery: 'failed' }
  set({ session: { ...s, messages } })
}

function lastDeliveryIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user' && messages[i].delivery !== undefined) return i
  return -1
}

/** Welle 24: "Neu senden" an einer nicht zugestellten Nachricht - die lokale Nachricht faellt weg, derselbe Text geht neu raus. */
export async function resendFailed(createdAt: number): Promise<void> {
  const s = state.session
  if (!s) return
  const msg = s.messages.find((m) => m.role === 'user' && m.createdAt === createdAt && m.delivery === 'failed')
  if (!msg) return
  if (weitermachenReicht(s.messages, msg)) return continueRun(s.id)
  set({ session: { ...s, messages: s.messages.filter((m) => m !== msg) } })
  const n = holeNichtZugestellte(s.id, createdAt)
  await send(msg.content, n?.dateien ?? [], n?.einmal ? { mode: n.einmal } : undefined, msg.zitate ? { zitate: msg.zitate } : undefined)
}
/** Welle 74: "Bearbeiten" an einer nicht zugestellten Nachricht - sie steht noch in keinem Verlauf, also zurueck ins Eingabefeld (samt Zitaten und Dateien). */
export function editFailed(createdAt: number): void {
  const s = state.session
  const msg = s?.messages.find((m) => m.role === 'user' && m.createdAt === createdAt && m.delivery === 'failed')
  if (!s || !msg) return
  set({ session: { ...s, messages: s.messages.filter((m) => m !== msg) } })
  zurueckInsFeld(s.id, msg.content, msg.zitate, holeNichtZugestellte(s.id, createdAt)?.dateien)
}

/**
 * Welle 14: Steuern waehrend des Laufs - die Nachricht geht an den laufenden Auftrag und wird vor der naechsten Modellrunde
 * eingespeist (bricht nicht ab). false = nicht moeglich (kein Lauf, alter Hauptprozess) -> Aufrufer reiht ein.
 */
export async function steerActiveRun(text: string, attachments: string[] = [], now = false, zitate?: NachrichtZitate): Promise<boolean> {
  const runId = state.activeRunId
  const sid = state.session?.id
  const api = getApi()
  if (!runId || !api.runs.steer || (!text.trim() && !attachments.length)) return false
  try {
    const r = await api.runs.steer({ runId, text, ...(attachments.length ? { attachments: attachments.slice(0, 8) } : {}), ...(zitate ? { zitate } : {}), ...(now ? { now: true } : {}) })
    if (!r.ok) return false
    if (r.id) {
      merkeGesendet(runId, text, attachments.slice(0, 8))
      if (sid) eigeneSteuern(r.id, runId, sid, { text: text.trim(), at: Date.now(), ...(zitate ? { zitate } : {}), ...(attachments.length ? { dateien: attachments.slice(0, 8) } : {}) })
      addSteerNote(runId, { id: r.id, text: text.trim(), hier: true, ...(zitate ? { zitate } : {}), ...(now ? { jetzt: true } : {}) })
    }
    // Welle 74: die wartende Nachricht steht schon als Zeile ueber dem Eingabefeld - kein zweiter Hinweis dazu
    else toast(now ? 'Nachricht wird sofort eingespeist – die laufende Antwort des Modells wird unterbrochen, der Auftrag läuft weiter.' : 'Nachricht wird vor der nächsten Runde eingespeist – der Auftrag läuft weiter.', 'info')
    return true
  } catch {
    return false
  }
}
/** Chat -> sein letzter Auftrag, wenn der von selbst zu Ende ging, schon weitergegeben hat (nachEnde) und seither nichts gesendet wurde. */
const zuEnde = new Map<string, string>()
/** Nachricht in den laufenden Auftrag geben; nimmt er sie nicht an, fuer danach einreihen. Ging er genau in dem Moment zu Ende, kommt kein „danach“
 *  mehr: Sie geht gleich hinaus und bliebe sonst als „Nicht gesendet“ liegen (Welle 83). */
export async function steuereOderReihe(text: string, attachments: string[] = [], now = false, zitate?: NachrichtZitate): Promise<void> {
  const runId = state.activeRunId, sid = state.session?.id
  if (await steerActiveRun(text, attachments, now, zitate) || !sid) return
  enqueue(sid, text, attachments, zitate)
  if (runId && zuEnde.get(sid) === runId) weiterMitWartenden(sid)
}
/** Welle 47 "Jetzt senden": wartende Steuer-Nachricht sofort einspeisen (unterbricht nur die laufende Modellantwort). */
export async function steerNowQueued(runId: string, id: string): Promise<void> {
  const api = getApi()
  if (!api.runs.steerNow) { toast('Dieser Forge-Hauptprozess kennt „Jetzt senden“ noch nicht.', 'error'); return }
  try {
    const r = await api.runs.steerNow({ runId, id })
    if (!r.ok) toast(r.error ?? 'Die Nachricht wartet nicht mehr.', 'error')
    // Welle 77: schreibt das Modell gerade, ist die Zeile gleich weg; laeuft ein Schritt oder wartet der Auftrag noch, sagt sie, wann es so weit ist
    else set((st) => ({ steering: { ...st.steering, ...(st.steering[runId] ? { [runId]: st.steering[runId].map((x) => (x.id === id ? { ...x, jetzt: true } : x)) } : {}) } }))
  } catch (e) {
    toast(`Jetzt senden fehlgeschlagen: ${(e as Error).message}`, 'error')
  }
}
/** Welle 49: Hinweis, wenn eine wartende Nachricht schon eingespeist ist (Zurückziehen/Bearbeiten geht dann nicht mehr). */
export const STEER_TOO_LATE = 'Schon beim Modell angekommen – zurückziehen oder ändern geht nicht mehr. Du kannst die Nachricht im Verlauf über „Bearbeiten“ korrigieren (stoppt den Auftrag).'
/** Welle 49: wartende Steuer-Nachricht zurueckziehen (✕). true = entfernt. */
export async function steerCancelQueued(runId: string, id: string): Promise<boolean> {
  const api = getApi()
  if (!api.runs.steerCancel) { toast('Dieser Forge-Hauptprozess kennt „Zurückziehen“ noch nicht.', 'error'); return false }
  // Vorher merken: das Ereignis 'cancelled' kommt vor der Antwort an und raeumt beides weg. Vom Handy gesendet: nur die Zeile ist hier bekannt
  const n: Pick<OffeneNachricht, 'text' | 'zitate' | 'dateien'> | undefined = eigene.get(id)?.n ?? state.steering[runId]?.find((x) => x.id === id)
  const sid = state.runs.find((x) => x.runId === runId)?.sessionId ?? state.session?.id
  try {
    const r = await api.runs.steerCancel({ runId, id })
    if (!r.ok) { toast(STEER_TOO_LATE, 'error'); return false }
    settleSteer(id)
    eigenesSteuernWeg(id)
    removeSteerNote(runId, id)
    zurueckgezogen(() => {
      if (!n || !sid) return
      const zurueck = (): void => zurueckInsFeld(sid, n.text, n.zitate, n.dateien)
      if (state.activeRunId !== runId) return zurueck() // Auftrag schon zu Ende oder ein anderer Chat offen
      void steerActiveRun(n.text, [...(n.dateien ?? [])], false, n.zitate).then((ok) => { if (!ok) zurueck() })
    })
    return true
  } catch (e) {
    toast(`Zurückziehen fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}
function zurueckgezogen(run: () => void): void { toast('Nachricht zurückgezogen', 'info', { ms: 10_000, action: { label: 'Rückgängig', run } }) }
/** Welle 79: eingereihte Nachricht zurueckziehen (✕); „Rückgängig“ setzt sie an dieselbe Stelle der Reihe. */
export function withdrawQueued(sessionId: string, id: number): void {
  const i = (state.queued[sessionId] ?? []).findIndex((q) => q.id === id)
  const item = dequeue(sessionId, id)
  if (!item) return
  zurueckgezogen(() => {
    set((st) => { const l = st.queued[sessionId] ?? []; return { queued: { ...st.queued, [sessionId]: [...l.slice(0, i), item, ...l.slice(i)] } } })
    merkeAlleWartenden(sessionId)
  })
}
/** Welle 49: Text einer wartenden Steuer-Nachricht aendern (✎). true = geaendert (Anhaenge bleiben). */
export async function steerEditQueued(runId: string, id: string, text: string): Promise<boolean> {
  const api = getApi()
  if (!api.runs.steerEdit) { toast('Dieser Forge-Hauptprozess kennt „Bearbeiten“ wartender Nachrichten noch nicht.', 'error'); return false }
  try {
    const r = await api.runs.steerEdit({ runId, id, text })
    if (!r.ok) { toast(r.error && !/angekommen/.test(r.error) ? r.error : STEER_TOO_LATE, 'error'); return false }
    addSteerNote(runId, { id, text: text.trim() })
    const e = eigene.get(id)
    if (e) eigeneSteuern(id, runId, e.sid, { ...e.n, text: text.trim() })
    return true
  } catch (e) {
    toast(`Ändern fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** Welle 49: Unterhaltungen, deren Auftrag gerade fuer "Bearbeiten"/"Rückgängig" gestoppt wird - die lokale Warteschlange wartet. */
const editStopping = new Set<string>()
/** Chats, deren Auftrag nur zum Loeschen gestoppt wird: keine eigene Meldung „abgebrochen“. */
const wirdGeloescht = new Set<string>()

/**
 * Welle 49 "Bearbeiten waehrend des Laufs" bzw. "Rückgängig senden": Auftrag stoppen (kein Folgeauftrag), Verlauf vor die Nachricht
 * kuerzen (Dateien nur mit files), Text ins Eingabefeld. Enter sendet dann die korrigierte Fassung. null = ging nicht (Meldung kam).
 */
export async function editDuringRun(sessionId: string, o: { messageIndex: number; createdAt?: number; text?: string; runId?: string; files?: boolean; keepCopy?: boolean; restore?: string; undo?: boolean; zitate?: NachrichtZitate; dateien?: readonly string[] }): Promise<EditRunMessageResult | null> {
  const api = getApi().runs
  if (!api.editMessage) { toast('Dieser Forge-Hauptprozess kann während eines Auftrags noch nicht bearbeiten – erst stoppen, dann „Zurückspulen“.', 'error'); return null }
  editStopping.add(sessionId)
  let r: EditRunMessageResult
  try {
    r = await api.editMessage({ sessionId, messageIndex: o.messageIndex, ...(o.createdAt !== undefined ? { createdAt: o.createdAt } : {}), ...(o.text !== undefined ? { text: o.text } : {}), ...(o.runId ? { runId: o.runId } : {}), files: !!o.files, keepCopy: !!o.keepCopy })
  } catch (e) {
    toast(`${o.undo ? 'Rückgängig' : 'Bearbeiten'} fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  } finally {
    editStopping.delete(sessionId)
  }
  for (const id of r.runIds) { stromWeg(id); andere.delete(id); vergissUnterwegs(id) }
  if (state.session?.id === sessionId) {
    set((st) => ({ session: mitNichtZugestellten(r.session), activeRunId: st.activeRunId && r.runIds.includes(st.activeRunId) ? null : st.activeRunId, liveText: false, liveDenkt: false, liveStep: null, waitProgress: null }))
  }
  clearContinueOffer(sessionId)
  if (r.runIds.length) set((st) => { const memoryNotes = { ...st.memoryNotes }; for (const id of r.runIds) delete memoryNotes[id]; return { memoryNotes } })
  void refreshSessions().catch(() => undefined)
  zurueckInsFeld(sessionId, o.restore ?? r.text, r.zitate ?? o.zitate, o.dateien)
  const parts = [o.undo ? 'Senden rückgängig gemacht – der Text steht wieder im Eingabefeld' : 'Auftrag gestoppt – korrigiere die Nachricht im Eingabefeld und sende sie mit Enter']
  if (o.files) parts.push(r.restored.length ? `${r.restored.length === 1 ? '1 Datei' : `${r.restored.length} Dateien`} zurückgesetzt` : 'keine Datei zurückzusetzen')
  if (r.copyId) parts.push('der bisherige Verlauf liegt als Kopie in der Liste')
  toast(parts.join(' · ') + '.', r.errors.length ? 'error' : 'success')
  if (r.errors.length) toast(`Nicht alles zurückgesetzt: ${r.errors.join(' | ')}`, 'error')
  return r
}

/** Welle 49 "Rückgängig senden": so lange nach dem Senden steht der Knopf im Hinweis. */
export const UNDO_SEND_MS = 5000

/** Pruefung Welle 14: schon eingespeiste/weitergereichte Nachrichten - kommt die Antwort auf run:steer erst danach an, nicht wieder
 *  als "wartend" anzeigen (sonst stand sie bis zum Laufende in der Liste). */
const settledSteer = new Set<string>()
function settleSteer(id: string): void {
  if (settledSteer.size > 500) settledSteer.clear()
  settledSteer.add(id)
}
const steerAnzeige = (e: SteerAnzeige): SteerAnzeige => (e.zwischen ? { zwischen: true, ...(e.at ? { at: e.at } : {}), ...(e.attachments ? { attachments: e.attachments } : {}), ...(e.images ? { images: e.images } : {}) } : {})
function addSteerNote(runId: string, n: SteerNote): void {
  if (settledSteer.has(n.id)) return
  set((st) => {
    const cur = st.steering[runId] ?? []
    const at = cur.find((x) => x.id === n.id)
    if (at) return at.text === n.text && (!n.jetzt || at.jetzt) && (!n.zwischen || at.zwischen) && (!n.hier || at.hier) ? {} : { steering: { ...st.steering, [runId]: cur.map((x) => (x.id === n.id ? { ...x, ...n } : x)) } } // Welle 49: bearbeitet
    return { steering: { ...st.steering, [runId]: [...cur, n] } }
  })
}
/** Welle 74: aus diesem Fenster gesendete Nachrichten, die im laufenden Auftrag noch warten. Nach „Stopp“ kommen sie zurueck (nicht die vom Handy). */
const eigene = new Map<string, { runId: string; sid: string; n: OffeneNachricht }>()
/** Vom Auftrag verworfen, bevor die Antwort auf run:steer da war. */
const verworfen = new Set<string>()
function eigeneSteuern(id: string, runId: string, sid: string, n: OffeneNachricht): void {
  if (verworfen.delete(id)) return zurueckNachStopp(sid, n)
  if (settledSteer.has(id)) return
  eigene.set(id, { runId, sid, n })
  merkeAlleWartenden(sid)
}
function eigenesSteuernWeg(id: string): { sid: string; n: OffeneNachricht } | undefined {
  const e = eigene.get(id)
  if (!e) return undefined
  eigene.delete(id)
  merkeAlleWartenden(e.sid)
  return e
}
/**
 * Welle 84: Ein Auftrag dieses Chats ist zu Ende. Was er nicht mehr lesen konnte, wird gleich zum naechsten (main/runs.ts deferSteer), die Blase
 * bleibt solange stehen. Stand sie vorher schon aus und ein anderer Auftrag endet, kam dieser naechste nicht zustande: nicht zugestellt.
 */
function folgeNachEnde(e: Extract<RunEvent, { type: 'done' | 'error' }>, chat: string | undefined): void {
  if (!chat) return
  const gestoppt = e.type === 'done' && e.status === 'aborted'
  const neu = gestoppt ? [] : (state.steering[e.runId] ?? []).filter((n) => n.zwischen).map((n) => ({ ...n, von: e.runId }))
  const vorher = state.folgt[chat] ?? []
  const verfehlt = vorher.filter((n) => n.von !== e.runId)
  if (!neu.length && !verfehlt.length) return
  setzeFolgt(chat, [...vorher.filter((n) => n.von === e.runId), ...neu], e.runId)
  for (const v of verfehlt) {
    const m = eigenesSteuernWeg(v.id)
    if (!m) continue // vom Handy: dort steht sie als nicht zugestellt
    if (gestoppt) { zurueckNachStopp(m.sid, m.n); continue }
    const n = nichtZugestellt(m.sid, m.n)
    if (state.session?.id === m.sid) set((st) => ({ session: { ...st.session!, messages: [...st.session!.messages, nichtZugestellteZeile(n)] } }))
  }
}
/** lauf: Auftrag, dessen wartende Nachrichten im selben Schritt aus steering verschwinden (die Blase wechselt nur den Platz im Store). */
function setzeFolgt(chat: string, liste: State['folgt'][string], lauf?: string): void {
  set((st) => {
    const { [chat]: _alt, ...rest } = st.folgt
    const { [lauf ?? '']: _weg, ...steering } = st.steering
    return { folgt: liste.length ? { ...rest, [chat]: liste } : rest, ...(lauf && st.steering[lauf] ? { steering } : {}) }
  })
}
/** Sie stehen im Verlauf (oder wurden verworfen). */
function folgeWeg(ids: readonly string[]): void {
  for (const [chat, l] of Object.entries(state.folgt)) if (l.some((n) => ids.includes(n.id))) setzeFolgt(chat, l.filter((n) => !ids.includes(n.id)))
}
/** Was in diesem Chat noch wartet (eingereiht oder im Auftrag), in den Entwurf schreiben - ein Neustart verliert es nicht. */
function merkeAlleWartenden(sid: string): void {
  merkeWartende(sid, [...[...eigene.values()].filter((e) => e.sid === sid).map((e) => ({ ...e.n, lauf: e.runId })),
    ...(state.queued[sid] ?? []).map((q) => ({ text: q.text, at: q.at, ...(q.zitate ? { zitate: q.zitate } : {}), ...(q.attachments.length ? { dateien: q.attachments } : {}) }))])
}
/** Der Auftrag wurde gestoppt, bevor die Nachricht an der Reihe war: Wer stoppt, will meist genau damit weitermachen. */
function zurueckNachStopp(sid: string, n: OffeneNachricht): void {
  if (state.session?.id === sid && !editStopping.has(sid)) {
    zurueckInsFeld(sid, n.text, n.zitate, n.dateien)
    toast('Deine wartende Nachricht steht wieder im Eingabefeld.', 'info')
    return
  }
  // anderer Chat offen, oder „Bearbeiten“ holt gerade selbst einen Text ins Feld: sie steht als nicht zugestellt im Chat
  nichtZugestellt(sid, n)
}
/** Welle 77: „Stopp“ an einem Auftrag, der noch in der Warteschlange stand: Seine Nachricht verschwindet aus dem Chat und steht wieder im Eingabefeld. */
function wartendGestoppt(sid: string, n: OffeneNachricht): void {
  holeNichtZugestellte(sid, n.at)
  set((st) => (st.session?.id === sid ? { session: { ...st.session, messages: st.session.messages.filter((m) => !(m.role === 'user' && m.createdAt === n.at && !m.runId)) } } : {}))
  zurueckInsFeld(sid, n.einmal === 'plan' && !n.zitate ? `/plan ${n.text}` : n.text, n.zitate, n.dateien)
  toast('Deine Nachricht steht wieder im Eingabefeld.', 'info')
}
function removeSteerNote(runId: string, id?: string): void {
  if (!state.steering[runId]) return
  set((st) => {
    const left = id ? (st.steering[runId] ?? []).filter((x) => x.id !== id) : []
    const next = { ...st.steering }
    if (left.length) next[runId] = left
    else delete next[runId]
    return { steering: next }
  })
}

/**
 * Welle 14: Plan -> "Umsetzen". Startet einen Auftrag, der die letzte Antwort (den Plan) als Todo-Liste abarbeitet. War die
 * Unterhaltung im Modus Plan, wechselt sie in den Standardmodus (bzw. Auto) - sonst bleibt der gewaehlte Modus.
 */
export async function implementPlan(sessionId: string): Promise<void> {
  if (state.session?.id !== sessionId) return
  if (state.activeRunId) { toast('Bitte warten, bis der laufende Auftrag fertig ist.', 'info'); return }
  if (state.mode === 'plan') {
    const def = state.settings.agent.defaultMode
    setMode(def !== 'plan' ? def : 'auto')
  }
  await send(PLAN_IMPLEMENT_TEXT, [], undefined, { fromPlan: true })
}
/** Welle 14: Plan -> "Ändern": Eingabefeld vorbereiten (im Modus Plan direkt, sonst mit /plan fuer eine Nachricht). */
export function revisePlan(): void {
  // Pruefung Welle 14: "/plan " VOR schon getippten Text - angehaengt waere es kein Befehl und die Nachricht liefe im normalen Modus
  insertIntoComposer(state.mode === 'plan' ? '' : '/plan ', { prepend: true })
}
/** Welle 79: Plan -> „So lassen“: nur gelesen, die Karte verschwindet. */
export function leavePlan(runId: string): void { set((st) => ({ planWeg: [...st.planWeg.slice(-99), runId] })) }

/** Welle 14: dauerhafte Freigaben (Einstellungen → Agent) sofort speichern - auch Karten "Immer erlauben" legen sie im Main an. */
export async function setCommandRules(rules: CommandRule[]): Promise<void> {
  try { await saveSettings({ ...state.settings, agent: { ...state.settings.agent, commandRules: rules } }) }
  catch (e) { toast(`Freigaben speichern fehlgeschlagen: ${errText(e)}`, 'error') }
}

/** Welle 13b: Angebot "Weiter" nach einem Abbruch der Modellantwort schliessen. */
export function clearContinueOffer(sessionId: string): void {
  // Welle 18 C: Hinweis nach Absturz/Beenden auch im Hauptprozess vergessen (sonst kaeme er beim naechsten Start wieder)
  if (interruptedOffers.delete(sessionId)) void getApi().runs.dismissInterrupted?.({ sessionId })?.catch(() => undefined)
  if (!state.continueOffer[sessionId]) return
  set((st) => {
    const next = { ...st.continueOffer }
    delete next[sessionId]
    return { continueOffer: next }
  })
}
/**
 * Welle 14 Teil 2: Zurueckspulen bis Nachricht messageIndex - Verlauf ab dort entfernen und (files) die Dateien der Auftraege ab dort
 * zuruecksetzen. Der Text der Nachricht kommt zurueck ins Eingabefeld. null = fehlgeschlagen (Toast).
 */
export async function rewindTo(sessionId: string, messageIndex: number, o: { files: boolean; keepCopy: boolean; createdAt?: number; text?: string }): Promise<RewindResult | null> {
  const api = getApi().sessions
  if (!api.rewind) { toast('Zurückspulen gibt es in dieser Version noch nicht.', 'error'); return null }
  let r: RewindResult
  try {
    r = await api.rewind({ sessionId, messageIndex, ...o })
  } catch (e) {
    toast(`Zurückspulen fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  }
  if (state.session?.id === sessionId) set({ session: mitNichtZugestellten(r.session) })
  clearContinueOffer(sessionId) // "Weiter" bezog sich auf einen entfernten Lauf
  // Karten der entfernten Auftraege ("Neu gemerkt" o. Ae.) gehoeren nicht mehr zur Unterhaltung - sonst erschienen sie am Chat-Ende
  if (r.runIds?.length) {
    set((st) => {
      const memoryNotes = { ...st.memoryNotes }
      for (const id of r.runIds) delete memoryNotes[id]
      return { memoryNotes }
    })
  }
  void refreshSessions().catch(() => undefined)
  zurueckInsFeld(sessionId, r.text, r.zitate)
  const parts = [`Zurückgespult: ${r.session.messages.length === 0 ? 'Verlauf geleert' : 'Verlauf ab der Nachricht entfernt'}`]
  if (o.files) parts.push(r.restored.length ? `${r.restored.length === 1 ? '1 Datei' : `${r.restored.length} Dateien`} zurückgesetzt` : 'keine Datei zurückzusetzen')
  if (r.conflicts.length) parts.push(`${r.conflicts.length} mit Konflikt unverändert (${r.conflicts.slice(0, 3).join(', ')}${r.conflicts.length > 3 ? ' …' : ''})`)
  if (r.copyId) parts.push('der bisherige Verlauf liegt als Kopie in der Liste')
  toast(parts.join(' · ') + '.', r.errors.length ? 'error' : 'success')
  if (r.errors.length) toast(`Nicht alles zurückgesetzt: ${r.errors.join(' | ')}`, 'error')
  return r
}

/** Welle 14 Teil 2: /init - Vorschlag fuer die FORGE.md des Projekts (Dialog zum Bearbeiten und Freigeben). null = Dialog zu. */
export function openInitDialog(draft: (InitDraft & { sessionId?: string }) | null): void { set({ initDraft: draft }) }

/** /init: Vorschlag holen und Dialog oeffnen. */
export async function startInit(): Promise<void> {
  const sid = state.session?.id
  if (!sid) { toast('/init braucht einen offenen Chat mit Projektordner – erst eine Nachricht senden oder einen Chat öffnen.', 'error'); return }
  const api = getApi().rules
  if (!api) { toast('/init gibt es in dieser Version noch nicht.', 'error'); return }
  try {
    // Pruefung Welle 14 Teil 2: Unterhaltung merken - Strg+N o. Ae. waehrend der Dialog offen ist, darf nicht ins falsche Projekt schreiben
    openInitDialog({ ...(await api.initDraft({ sessionId: sid })), sessionId: sid })
  } catch (e) {
    toast(`/init fehlgeschlagen: ${errText(e)}`, 'error')
  }
}

/** /init freigegeben: FORGE.md schreiben. true = gespeichert. */
export async function saveInitDraft(content: string): Promise<boolean> {
  const d = state.initDraft
  const sid = d?.sessionId ?? state.session?.id
  const api = getApi().rules
  if (!d || !sid || !api) return false
  try {
    const r = await api.initSave({ sessionId: sid, content, expectCurrent: d.current })
    openInitDialog(null)
    toast(`FORGE.md gespeichert (${r.path}). Gilt ab dem nächsten Auftrag.`, 'success')
    return true
  } catch (e) {
    toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** Welle 13b: "Weiter" - setzt die abgebrochene Aufgabe mit dem gespeicherten Verlauf fort. */
export async function continueRun(sessionId: string): Promise<void> {
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send('weiter', [], undefined, { fortsetzen: 'weiter' }) // der sichtbare Text bleibt; die Wirkung hängt am Feld, nicht am Wort
}
/** Welle 18b: Karte "Schleife erkannt" -> "Anders versuchen": setzt fort, der Agent haengt den Hinweis auf einen anderen Ansatz an. */
export async function retryDifferent(sessionId: string): Promise<void> {
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send(LOOP_RETRY_TEXT, [], undefined, { fortsetzen: 'anders' })
}
/** Welle 21: Karte "Schleife erkannt" -> "Sonstiges": eigene Anweisung, Forge setzt damit fort (gespeicherter Verlauf). */
export async function continueWith(sessionId: string, text: string): Promise<void> {
  const t = text.trim()
  if (!t) return
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send(t)
}
/** Welle 18b: Karte "Schleife erkannt" -> "Stopp": der Auftrag bleibt angehalten (er ist schon beendet), nur die Karte schliessen. */
export function stopAfterLoop(sessionId: string): void {
  clearContinueOffer(sessionId)
  toast('Auftrag bleibt angehalten. Du kannst unten eine neue Anweisung schreiben.', 'info')
}

// ---- Kontext vorwaermen ----
/** Schluessel des aktuellen Praefix-Stands (Sitzung bzw. Entwurfsordner, Verlaufslaenge, Modell). Welle 72:
 *  der Modus steht nicht mehr vorne im Prompt - Umschalten aendert nichts daran, dass der Chat vorgewaermt ist. Welle 74: auch ein neuer Chat
 *  ohne Ordner - er bekommt beim Senden den Arbeitsordner von heute, der steht schon vorher fest. */
export function prewarmKey(st: Pick<State, 'session' | 'draftCwd' | 'model'> = state): string {
  const neu = st.session || st.draftCwd ? null : entwurfOrdner()
  const who = st.session ? st.session.id : `entwurf:${st.draftCwd || (neu!.cwd ? JSON.stringify([neu!.cwd, neu!.folders ?? []]) : 'lose')}`
  return `${who}|${st.session?.messages.length ?? 0}|${st.model}`
}
/** Womit ein neuer Chat vorgewaermt wird: genau womit er beim Senden angelegt wird. */
function neuerChatOrdner(): { cwd: string; folders?: ProjectFolder[] } {
  const { cwd, loose, folders } = entwurfOrdner()
  return { cwd, ...(loose ? { folders: folders ?? [] } : {}) }
}
/** Liegt der aktuelle Stand (Sitzung/Entwurf, Verlauf, Modell) schon im KV-Cache? Nie waehrend eines Laufs (auch nicht in einer anderen Unterhaltung: ein Cache-Platz). */
export const isWarm = (s: State): boolean => !anyRunActive(s) && !!s.prewarmed && s.prewarmed.key === prewarmKey(s)
/** Welle 27 Punkt 6: ein fremder Aufruf (Pruefer, Lernen, anderer Chat) hat den einzigen Cache-Platz belegt - "vorgewärmt" gilt nicht mehr. */
export function onSlotDisplaced(p: { tag: string }): void {
  if (!state.prewarmed) return
  const own = state.session ? `main:${state.session.id}` : null
  if (p.tag !== own) set({ prewarmed: null })
}
/**
 * Belegt gerade ein Auftrag den einzigen Modell-Platz - in irgendeiner Unterhaltung (auch vom Handy gestartet)?
 * activeRunId gilt nur fuer die offene Unterhaltung; runs kennt alle Laeufe.
 */
export function anyRunActive(st: Pick<State, 'activeRunId' | 'runs'> = state): boolean {
  return !!st.activeRunId || st.runs.some((r) => (r.status === 'running' || r.status === 'queued') && !r.background) // Welle 74: was im Hintergrund laeuft, haelt vorne nichts auf
}
/**
 * Neue Laufliste vom Main-Prozess. Laeuft ein Auftrag, belegt er den einzigen KV-Cache-Platz (--parallel 1): ein vorher
 * vorgewaermter Stand ist danach nicht mehr im Cache - also vergessen, sonst zeigt der Ring weiter "vorgewaermt" und das
 * automatische Vorwaermen ("derselbe Stand nur einmal") laedt ihn nach dem Lauf nicht neu.
 */
export function applyRunList(runs: RunSummary[]): void {
  const busy = runs.some((r) => r.status === 'running' || r.status === 'queued')
  // Welle 14: Lauf der offenen Unterhaltung, der nicht von hier gestartet wurde (Folgeauftrag aus einer Steuer-Nachricht, vom Handy) -> als aktiv uebernehmen
  const sid = state.session?.id
  // Sync-Fix: der LAUFENDE Auftrag vor einem wartenden (Liste ist neueste zuerst)
  const adopt = !state.activeRunId && sid ? runs.find((r) => r.sessionId === sid && r.status === 'running') ?? runs.find((r) => r.sessionId === sid && r.status === 'queued') : undefined
  // Eben noch in der Warteschlange, jetzt dran: die Uhr der Wartezeile beginnt hier, nicht beim Absenden
  const stand = (l: RunSummary[]): RunSummary['status'] | undefined => l.find((r) => r.runId === state.activeRunId)?.status
  const dran = stand(state.runs) === 'queued' && stand(runs) === 'running'
  set({ runs, ...(busy && state.prewarmed ? { prewarmed: null } : {}), ...(dran ? { waitSince: Date.now() } : {}), ...(adopt ? { activeRunId: adopt.runId, ...LEER, waitSince: Date.now(), ...(earlyWait?.runId === adopt.runId ? { waitProgress: earlyWait.progress, waitMarks: earlyWait.marks } : {}) } : {}) })
}
export const PREWARM_DEBOUNCE_MS = 600
let prewarmTimer: ReturnType<typeof setTimeout> | null = null
let warmCheckTimer: ReturnType<typeof setTimeout> | null = null
let warmExpiry: ReturnType<typeof setTimeout> | null = null
let prewarmBusy = false
/** Welle 72: waehrend eines Aufrufs wurde getippt -> danach noch einmal. */
let prewarmAgain = false
/** Knopf "Verlauf vorab einlesen" laeuft: das automatische Vorwaermen wartet so lange (sonst bricht es den Knopf-Aufruf ab). */
let prewarmManual = false
/**
 * Kontext vorwaermen (debounced): sobald in dieser Unterhaltung/diesem Entwurf getippt wird, laedt der Main-Prozess
 * System + Tools + Verlauf in den KV-Cache (max_tokens 1). Nie waehrend eines Laufs; derselbe Stand nur einmal. Welle 72: der getippte
 * Text aendert das vorgewaermte Praefix nie.
 */
export function requestPrewarm(delayMs = PREWARM_DEBOUNCE_MS): void {
  if (prewarmTimer) clearTimeout(prewarmTimer)
  prewarmTimer = setTimeout(() => { prewarmTimer = null; void doPrewarm(false) }, delayMs)
}
/**
 * Welle 72: Unterhaltung geoeffnet bzw. Lauf beendet - es wird NICHTS gesendet. Der Main-Prozess meldet nur, ob der Stand schon auf dem
 * Cache-Platz liegt (gruener Punkt), und laedt hoechstens eine gesicherte Slot-Datei dieses Chats (--slot-save-path).
 */
export function checkWarm(delayMs = PREWARM_DEBOUNCE_MS): void {
  if (warmCheckTimer) clearTimeout(warmCheckTimer)
  warmCheckTimer = setTimeout(() => { warmCheckTimer = null; void doPrewarm(true) }, delayMs)
}
export function cancelPrewarm(): void {
  if (prewarmTimer) clearTimeout(prewarmTimer)
  if (warmCheckTimer) clearTimeout(warmCheckTimer)
  prewarmTimer = null
  warmCheckTimer = null
  prewarmAgain = false
}
async function doPrewarm(open: boolean): Promise<void> {
  if (prewarmBusy) { if (!open) prewarmAgain = true; return }
  if (state.activeRunId || prewarmManual || state.settings.agent.prewarm === false) return
  const key = prewarmKey()
  if (state.prewarmed?.key === key) return
  if (open && !state.session) return // Entwurf ohne Verlauf: nichts nachzusehen
  const api = getApi()
  if (!api.runs.prewarm) return
  prewarmBusy = true
  try {
    const r = await api.runs.prewarm({ ...(state.session ? { sessionId: state.session.id } : neuerChatOrdner()), mode: state.mode, model: state.model, ...(open ? { open: true } : {}) })
    if (r.ok && prewarmKey() === key && !anyRunActive()) markWarm(key, r)
    if (!open || r.ok) notePrewarm(r)
  } catch { /* Vorwaermen ist optional */ } finally {
    prewarmBusy = false
    if (prewarmAgain) { prewarmAgain = false; requestPrewarm(0) }
  }
}

/** "vorgewärmt" merken. Welle 72: entlaedt llama-swap das Modell nach ttl Sekunden ohne Anfrage, ist der Cache leer - dann erlischt
 *  auch die Anzeige (jede neue Anfrage dieses Chats setzt sie neu). */
function markWarm(key: string, r: PrewarmResult): void {
  const at = Date.now()
  set({ prewarmed: { key, at, promptTokens: r.promptTokens } })
  if (warmExpiry) clearTimeout(warmExpiry)
  warmExpiry = r.ttlSec ? setTimeout(() => { if (state.prewarmed?.at === at) set({ prewarmed: null }) }, r.ttlSec * 1000) : null
}

/** Welle 18b: Ergebnis des Vorwaermens fuer die leise Notiz im Kontext-Dialog merken (Fehler des Servers) bzw. nach Erfolg loeschen. */
function notePrewarm(r: PrewarmResult): void {
  if (r.ok) { if (state.prewarmNote) set({ prewarmNote: null }) }
  else if (r.error && !r.skipped) set({ prewarmNote: { text: r.error.slice(0, 300), at: Date.now() } })
}

/** Statusmeldung, wenn der Main-Prozess das Vorwaermen ausgelassen hat (gleiche Gruende wie in der Android-App). */
export function prewarmSkipText(r: PrewarmResult): string {
  switch (r.skipped) {
    case 'busy': return 'Nicht vorab eingelesen: Das Modell rechnet gerade (Auftrag, Prüfer oder Hintergrund-Aufgabe)'
    case 'server': return 'Nicht vorab eingelesen: Der Modell-Server ist aus'
    case 'off': return 'Nicht vorab eingelesen: „Beim Tippen vorbereiten“ ist in den Einstellungen aus oder der Projektordner ist hier nicht erreichbar'
    case 'aborted': return 'Vorab einlesen abgebrochen: Ein Auftrag hat Vorrang'
    case 'later': return 'Noch nicht vorab eingelesen. Das passiert, sobald du zu tippen beginnst'
    default: return r.error ? `Nicht vorab eingelesen: ${r.error}` : 'Nicht vorab eingelesen'
  }
}

/**
 * Knopf "Verlauf vorab einlesen" im Kontext-Dialog: sofort ueber run:prewarm, auch wenn derselbe Stand schon vorgewaermt ist
 * (z. B. nachdem ein anderes Programm den einzigen Cache-Platz belegt hat). Nie waehrend eines Laufs. Meldet das Ergebnis
 * als Hinweis wie die App. Rueckgabe: Ergebnis des Main-Prozesses oder null (nicht gestartet/Fehler).
 */
export async function prewarmNow(): Promise<PrewarmResult | null> {
  if (anyRunActive()) { toast('Nicht vorab eingelesen: Ein Auftrag läuft', 'info'); return null }
  const key = prewarmKey()
  const api = getApi()
  if (!api.runs.prewarm) { toast('Diese Forge-Version kann den Verlauf noch nicht vorab einlesen.', 'info'); return null }
  cancelPrewarm()
  prewarmManual = true
  try {
    const r = await api.runs.prewarm({ ...(state.session ? { sessionId: state.session.id } : neuerChatOrdner()), mode: state.mode, model: state.model })
    notePrewarm(r)
    if (r.ok) {
      if (prewarmKey() === key && !anyRunActive()) markWarm(key, r)
      toast(r.promptTokens ? `Verlauf vorab eingelesen (${tausend(r.promptTokens)} Token)` : 'Verlauf vorab eingelesen', 'success')
    } else if (!(r.error && !r.skipped)) {
      // Welle 18b: HTTP-Fehler des Servers beim Vorwaermen -> kein roter Toast, nur die leise Notiz im Kontext-Dialog (notePrewarm)
      toast(prewarmSkipText(r), 'info')
    }
    return r
  } catch (e) {
    toast(`Vorab einlesen fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  } finally {
    prewarmManual = false
    // Waehrend des Knopf-Aufrufs wartete das automatische Vorwaermen; hat sich der Stand inzwischen geaendert
    // (andere Unterhaltung, Modus, Modell), jetzt nachholen.
    // Welle 72: nur nachsehen - gewaermt wird der neue Stand beim Tippen
    if (prewarmKey() !== key && !anyRunActive()) checkWarm()
  }
}

/** Text ans Eingabefeld anhaengen. */
let insertNonce = 0
export function consumeComposerInsert(): void { set({ composerInsert: null }) }
/** prepend (Pruefung Welle 14): Text VOR die bisherige Eingabe setzen (z. B. "/plan " - ein Befehl wirkt nur am Anfang). */
/** Welle 41: inline = mit Leerzeichen statt Leerzeile anhaengen; mention = @-Erwaehnung (Datei geht beim Senden als Anhang mit). */
export function insertIntoComposer(text: string, o: { prepend?: boolean; inline?: boolean; mention?: { rel: string; abs: string }; dateien?: string[] } = {}): void {
  // Welle 74: das Eingabefeld hat das vorige Stueck noch nicht geholt (zwei Nachrichten kommen im selben Augenblick zurueck) - beide
  const alt = state.composerInsert
  if (alt && !alt.prepend && !alt.inline && !alt.mention && !o.prepend && !o.inline && !o.mention) {
    text = [alt.text, text].filter(Boolean).join('\n\n')
    o = { dateien: [...(alt.dateien ?? []), ...(o.dateien ?? [])] }
  }
  set({ composerInsert: { text, nonce: ++insertNonce, ...(o.dateien?.length ? { dateien: o.dateien } : {}), ...(o.prepend ? { prepend: true } : {}), ...(o.inline ? { inline: true } : {}), ...(o.mention ? { mention: o.mention } : {}) } })
}

// ---- Warteschlange ----
let queueId = 0
export function enqueue(sessionId: string, text: string, attachments: string[] = [], zitate?: NachrichtZitate): void {
  const item: QueuedMessage = { id: ++queueId, text, attachments: attachments.slice(0, 8), at: Date.now(), ...(zitate ? { zitate } : {}) }
  set((st) => ({ queued: { ...st.queued, [sessionId]: [...(st.queued[sessionId] ?? []), item] } }))
  merkeAlleWartenden(sessionId)
}
export function dequeue(sessionId: string, id: number): QueuedMessage | undefined {
  const list = state.queued[sessionId] ?? []
  const item = list.find((q) => q.id === id)
  set((st) => ({ queued: { ...st.queued, [sessionId]: (st.queued[sessionId] ?? []).filter((q) => q.id !== id) } }))
  merkeAlleWartenden(sessionId)
  return item
}
export function updateQueued(sessionId: string, id: number, text: string): void {
  set((st) => ({ queued: { ...st.queued, [sessionId]: (st.queued[sessionId] ?? []).map((q) => (q.id === id ? { ...q, text } : q)) } }))
  merkeAlleWartenden(sessionId)
}
/** Welle 79: Wer „Stoppen“ drueckt, will anhalten - Eingereihtes bleibt dann stehen und geht nicht von selbst hinaus. */
const darfWeiter = (e: Extract<RunEvent, { type: 'done' | 'error' }>): boolean => !(e.type === 'done' && e.status === 'aborted')
/** Welle 83: „Jetzt senden“ gibt diese eingereihten Nachrichten gerade in den laufenden Auftrag. Bis der Hauptprozess antwortet, sendet dieser Chat
 *  nichts anderes: Endet der Auftrag genau dann, kaeme die Nachricht sonst doppelt an. verpasst = Chats, die solange gewartet haben. */
const hinein = new Set<number>()
const verpasst = new Set<string>()
const gibtHinein = (sessionId: string): boolean => (state.queued[sessionId] ?? []).some((q) => hinein.has(q.id))
/** Auftrag zu Ende: die naechste eingereihte Nachricht seines Chats senden, auch wenn gerade ein anderer offen ist. */
function weiterMitWartenden(sessionId: string): void {
  if (gibtHinein(sessionId)) { verpasst.add(sessionId); return } // sendNow holt es nach
  if (state.session?.id === sessionId) flushQueue(sessionId)
  else void sendeWartende(sessionId)
}
/** Ein Auftrag ging von selbst zu Ende: weitergeben. Was erst danach eingereiht wird, sendet steuereOderReihe selbst. */
function nachEnde(sessionId: string, runId: string): void {
  zuEnde.set(sessionId, runId)
  weiterMitWartenden(sessionId)
}
/** Welle 79: wie flushQueue fuer einen Chat, der gerade nicht offen ist - mit Modus und Modell dieses Chats. */
async function sendeWartende(sessionId: string): Promise<void> {
  if (!state.queued[sessionId]?.length || editStopping.has(sessionId) || wirdGeloescht.has(sessionId)) return
  const api = getApi()
  const chat = await api.sessions.get(sessionId).catch((e: unknown) => e as Error)
  if (state.session?.id === sessionId) return flushQueue(sessionId) // inzwischen wieder offen
  const next = (state.queued[sessionId] ?? [])[0]
  if (!next) return
  dequeue(sessionId, next.id)
  zuEnde.delete(sessionId)
  clearContinueOffer(sessionId)
  const offen: OffeneNachricht = { text: next.text, at: Date.now(), ...(next.zitate ? { zitate: next.zitate } : {}), ...(next.attachments.length ? { dateien: next.attachments } : {}) }
  try {
    if (chat instanceof Error) throw chat
    const { runId } = await api.runs.start({
      sessionId, userInput: next.text, mode: chat.mode, model: chat.model || state.settings.model.model,
      ...(next.attachments.length ? { attachments: next.attachments } : {}), ...(next.zitate ? { zitate: next.zitate } : {}), ...(state.sandboxPick !== null ? { sandbox: state.sandboxPick } : {})
    })
    merkeUnterwegs(runId, sessionId, offen)
    merkeGesendet(runId, next.text, next.attachments)
    applyRunList(await api.runs.list())
    void refreshSessions()
  } catch (e) {
    nichtZugestellt(sessionId, offen)
    set((st) => (st.session?.id === sessionId ? { session: mitNichtZugestellten(st.session) } : {}))
    toast(`Start fehlgeschlagen: ${errText(e)}`, 'error')
  }
}
/** Naechste wartende Nachricht der Sitzung senden (nach done/fatal). */
function flushQueue(sessionId: string): void {
  if (state.activeRunId || state.session?.id !== sessionId || editStopping.has(sessionId)) return
  const next = (state.queued[sessionId] ?? [])[0]
  if (!next) return
  dequeue(sessionId, next.id)
  void send(next.text, next.attachments, undefined, next.zitate ? { zitate: next.zitate } : undefined)
}
/** Hinweis, wenn der laufende Auftrag die Nachricht gerade nicht annimmt (er wird gestoppt, Anhang nicht lesbar). */
export const BLEIBT_EINGEREIHT = 'Der Auftrag nimmt gerade nichts an. Die Nachricht bleibt eingereiht.'
/**
 * "Jetzt senden" an einer eingereihten Nachricht (Welle 83): Sie geht in den laufenden Auftrag, er wird nie abgebrochen. Nimmt er sie nicht mehr
 * an (gerade zu Ende), bleibt sie an ihrer Stelle und geht wie gewohnt danach hinaus. Laeuft nichts, wird sie einfach gesendet.
 */
export async function sendNow(sessionId: string, id: number): Promise<void> {
  const item = (state.queued[sessionId] ?? []).find((q) => q.id === id)
  if (!item || hinein.has(id)) return
  if (!state.activeRunId || state.session?.id !== sessionId) {
    dequeue(sessionId, id)
    set((st) => ({ queued: { ...st.queued, [sessionId]: [item, ...(st.queued[sessionId] ?? [])] } }))
    merkeAlleWartenden(sessionId)
    return flushQueue(sessionId)
  }
  hinein.add(id)
  const ok = await steerActiveRun(item.text, item.attachments, true, item.zitate) // wirft nie
  hinein.delete(id)
  if (ok) dequeue(sessionId, id)
  else if (!verpasst.has(sessionId) && state.activeRunId && chatLaeuft(sessionId)) toast(BLEIBT_EINGEREIHT)
  if (!gibtHinein(sessionId) && verpasst.delete(sessionId)) weiterMitWartenden(sessionId)
}

export async function abortRun(runId?: string): Promise<void> {
  const id = runId ?? state.activeRunId
  if (!id) return
  await getApi().runs.abort(id)
}

/** rule (Welle 14): Befehlsmuster dauerhaft fuer das Projekt erlauben ("Immer erlauben: npm test", Einstellungen → Agent).
 *  hunks (Welle 14 Teil 2): nur diese Aenderungsbloecke uebernehmen (IDs aus EditPreview.hunks); fehlt = ganze Aenderung. */
export async function replyPermission(p: PermissionPrompt, allow: boolean, always: boolean, rule?: string, hunks?: number[]): Promise<void> {
  if (always && allow) state.alwaysAllow.add(p.runId)
  set((s) => ({ permissions: s.permissions.filter((x) => !(x.runId === p.runId && x.call.id === p.call.id)) }))
  try {
    await getApi().permissions.reply({ runId: p.runId, callId: p.call.id, allow, always, ...(allow && rule ? { rule } : {}), ...(allow && hunks ? { hunks } : {}) })
  } catch (e) {
    // Pruefung Welle 14: Antwort kam nicht an - Karte wieder zeigen, sonst wartet der Lauf ohne sichtbare Frage
    toast(`Antwort nicht übermittelt: ${errText(e)}`, 'error')
    set((s) => (s.permissions.some((x) => x.runId === p.runId && x.call.id === p.call.id) ? {} : { permissions: [...s.permissions, p] }))
    return
  }
  if (allow && rule) toast(`Dauerhaft erlaubt in diesem Projekt: ${rule} (Einstellungen → Verhalten → Freigaben)`, 'success')
}

/** Welle 21: Antwort auf eine Rueckfrage (ask_user) senden. Kam sie nicht an, erscheint die Karte wieder. */
export async function replyAsk(p: AskPrompt, answers: AskAnswer[]): Promise<void> {
  set((s) => ({ asks: s.asks.filter((x) => !(x.runId === p.runId && x.askId === p.askId)) }))
  try {
    const ok = await getApi().asks.reply({ runId: p.runId, askId: p.askId, answers })
    if (ok === false) toast('Die Frage war schon beantwortet bzw. der Auftrag ist beendet.', 'info')
  } catch (e) {
    toast(`Antwort nicht übermittelt: ${errText(e)}`, 'error')
    set((s) => (s.asks.some((x) => x.runId === p.runId && x.askId === p.askId) ? {} : { asks: [...s.asks, p] }))
  }
}

/** Hat der Benutzer diesen Chat gerade vor sich (nicht die Einstellungen, nicht einen anderen Chat)? undefined = der offene. */
const chatZuSehen = (sessionId: string | undefined): boolean => !!state.session && (sessionId ?? state.session.id) === state.session.id && !state.settingsOpen && !state.memoryOpen
function appendMessage(msg: ChatMessage): void {
  const s = state.session
  if (!s) return
  if (msg.role === 'tool' && msg.toolCallId && s.messages.some((m) => m.role === 'tool' && m.toolCallId === msg.toolCallId)) return
  // Die eigene Nutzer-Nachricht wurde beim Senden schon lokal angehaengt; der Agent meldet sie nochmals als Event.
  // Mit Anhaengen (Welle 6) enthaelt die Event-Nachricht zusaetzlich den "[Anhang: ...]"-Block: dann ersetzt sie die lokale.
  const last = s.messages[s.messages.length - 1]
  if (msg.role === 'user' && last?.role === 'user') {
    if (last.content === msg.content) {
      // Welle 14 Teil 2: gespeicherte Fassung (runId, createdAt wie im Hauptprozess) uebernehmen - Zurueckspulen und Lauf-Zuordnung
      // finden die Nachricht so wieder; ohne runId (aeltere Hauptprozesse) bleibt die lokale Nachricht
      if (msg.runId && !last.runId) set({ session: { ...s, messages: [...s.messages.slice(0, -1), { ...msg, attachments: msg.attachments ?? last.attachments }], updatedAt: Date.now() } })
      return
    }
    // Event-Nachricht = lokale Nachricht + unsichtbarer Harness-Block und/oder Anhaenge -> ersetzt die lokale (keine Dublette)
    if (sameUserMessage(last.content, msg.content)) {
      set({ session: { ...s, messages: [...s.messages.slice(0, -1), { ...msg, attachments: msg.attachments ?? last.attachments }], updatedAt: Date.now() } })
      return
    }
  }
  set({ session: { ...s, messages: [...s.messages, msg], updatedAt: Date.now() } })
}

const callArgs = new Map<string, Record<string, unknown>>()

/** Welche Gedaechtnis-Eintraege ein Lauf mitbekommen hat (Zeile "Erinnert"). */
export type MemoryAppliedEvent = Extract<RunEvent, { type: 'memory_applied' }>
export const isWebTool = (name: string): boolean => name === 'web_search' || name === 'web_fetch'

function handleEvent(e: RunEvent): void {
  // Welle 74: Auftrag scheiterte oder wurde gestoppt, bevor die Nachricht im Verlauf stand - sie bleibt als „Nicht zugestellt“ da
  const weg = unterwegsNach(e)
  if (weg && editStopping.has(weg.chat)) holeNichtZugestellte(weg.chat, weg.n.at) // „Rückgängig“ bzw. „Bearbeiten“ legt den Text selbst zurueck
  // Welle 77: selbst gestoppt, waehrend der Auftrag noch wartete - nichts ist schiefgegangen, der Text steht wieder im Eingabefeld
  else if (weg && e.type === 'done' && state.session?.id === weg.chat) wartendGestoppt(weg.chat, weg.n)
  else if (weg && state.session?.id === weg.chat) markFailed(weg.n.at)
  // Welle 74: Ausgabe laufender Befehle nur im eigenen kleinen Zustand (zeichnet nur den aufgeklappten Schritt)
  if (e.type === 'tool_output') { liveAusgabeDazu(e.callId, e.text); return }
  if (e.type === 'tool_result') liveAusgabeEnde(e.callId)
  // Welle 74: Text aller Auftraege mitschreiben, auch wenn ihr Chat gerade nicht offen ist
  if (e.type === 'token') stromDazu(e.runId, e.channel, e.text)
  else if (e.type === 'tool_text') codeText(e)
  if (e.type === 'memory_applied') {
    // Welle 85: je gelesenem Eintrag ein Ereignis - mehrere in einem Auftrag sammeln sich (jeder Eintrag einmal)
    set((s) => {
      const bisher = s.appliedRules[e.runId] ?? []
      return { appliedRules: { ...s.appliedRules, [e.runId]: [...bisher, ...e.points.filter((p) => !bisher.some((b) => b.id === p.id))] }, appliedTokens: { ...s.appliedTokens, [e.runId]: (s.appliedTokens[e.runId] ?? 0) + (e.tokens ?? 0) } }
    })
    return
  }
  // Terminal-/Web-Panel sammeln Tool-Ergebnisse aller Runs (nicht nur der sichtbaren Sitzung).
  if (e.type === 'tool_call') callArgs.set(e.call.id, e.call.arguments ?? {})
  if (e.type === 'message') for (const c of e.message.toolCalls ?? []) callArgs.set(c.id, c.arguments ?? {})
  if (e.type === 'tool_result') {
    const entry: ToolOutput = { callId: e.callId, name: e.name, args: callArgs.get(e.callId) ?? {}, output: e.full ?? e.output, ok: e.ok, at: Date.now(), durationMs: e.durationMs }
    callArgs.delete(e.callId)
    if (e.extra?.pruefbefehl?.gemerkt) void import('./pruefbefehle').then((m) => m.ladeGemerkteBefehle())
    set((s) => ({
      toolOutputs: [...s.toolOutputs, entry].slice(-200),
      webResults: isWebTool(e.name) ? [...s.webResults, entry].slice(-50) : s.webResults
    }))
  }
  // Welle 14 Teil 3: Hooks erscheinen im Terminal-Panel wie Tool-Ausgaben
  if (e.type === 'hook') {
    const entry: ToolOutput = { callId: `hook-${e.runId}-${++hookSeq}`, name: `hook:${e.event}`, args: { command: e.command, ...(e.target ? { path: e.target } : {}) }, output: e.output, ok: e.ok, at: Date.now(), durationMs: e.durationMs }
    set((s) => ({ toolOutputs: [...s.toolOutputs, entry].slice(-200) }))
  }
  // Welle 30: Wartezeile schon vor der Lauf-ID (Main meldet "Wartet auf …" direkt beim Start, bevor runs.start antwortet)
  if (e.type === 'wait_progress' && e.runId !== state.activeRunId) {
    const r = state.runs.find((x) => x.runId === e.runId)
    if (state.activeRunId === null && (!r || (state.session && r.sessionId === state.session.id))) {
      const prev = earlyWait?.runId === e.runId ? earlyWait : { runId: e.runId, progress: null, marks: [] }
      earlyWait = { runId: e.runId, ...nextWait(prev, e, Date.now()) }
    }
    return
  }
  // Welle 74: versteckte Titel-Nachfrage - unsichtbar in den Verlauf, damit Stellen (Abzweig, Zurueckspulen) wie im Hauptprozess zaehlen
  if (e.type === 'title_exchange') {
    set((st) => (st.session && st.session.id === e.sessionId ? { session: { ...st.session, messages: mitNachfrage(st.session.messages, e.messages) } } : {}))
    return
  }
  const run = state.runs.find((r) => r.runId === e.runId)
  const belongsHere = e.runId === state.activeRunId || (run && state.session && run.sessionId === state.session.id)
  // Welle 14 Teil 3: HTML-/Datei-Vorschau live nachladen, wenn der Lauf dieser Unterhaltung die Datei (oder ihr CSS) aendert
  if (e.type === 'file_changed' && belongsHere) schedulePreviewRefresh(e.path)
  if (e.type === 'permission_request') {
    if (state.alwaysAllow.has(e.runId) && !e.why) { // why: ein Nur-lesen-Ordner ist betroffen - immer fragen
      setTimeout(() => { void getApi().permissions.reply({ runId: e.runId, callId: e.call.id, allow: true, always: true }) }, 0)
      return
    }
    set((s) => ({ permissions: [...s.permissions, { runId: e.runId, call: e.call, ...(e.why ? { why: e.why } : {}) }] }))
    return
  }
  // Welle 21: Rueckfrage des Modells (ask_user) - gilt global wie Freigaben (Karte im Chat des Laufs)
  if (e.type === 'ask_user') {
    set((s) => (s.asks.some((x) => x.runId === e.runId && x.askId === e.askId) ? {} : { asks: [...s.asks, { runId: e.runId, askId: e.askId, questions: e.questions }] }))
    return
  }
  if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
    if (state.asks.some((x) => x.runId === e.runId)) set((s) => ({ asks: s.asks.filter((x) => x.runId !== e.runId) }))
  }
  // Welle 74: der Vorschlag steht als Schritt-Zeile „Prüfbefehl vorgeschlagen“ im Verlauf und laesst sich dort uebernehmen
  // Welle 14: Steuer-Nachrichten je Lauf (wartend -> eingespeist bzw. als Folgeauftrag)
  if (e.type === 'steer') {
    if (e.state === 'pending') addSteerNote(e.runId, { id: e.id, text: e.text, ...(e.zitate ? { zitate: e.zitate } : {}), ...steerAnzeige(e) })
    else {
      settleSteer(e.id)
      // Welle 84: der naechste Auftrag beginnt gleich damit - bis die Nachricht in seinem Verlauf steht, gehoert sie noch uns
      const folge = e.state === 'deferred' && !!e.zwischen
      if (!folge) folgeWeg([e.id])
      removeSteerNote(e.runId, e.id)
      const m = folge ? undefined : eigenesSteuernWeg(e.id)
      if (e.state === 'dropped') { if (m) zurueckNachStopp(m.sid, m.n); else if (verworfen.size < 200) verworfen.add(e.id) }
    }
    if (e.state === 'deferred' && belongsHere && !e.zwischen) toast( // Welle 84: die Antwort kommt gleich danach, ohne Hinweis
      'Der Auftrag endete vor deiner Nachricht – sie geht als neuer Auftrag raus.', 'info')
    return
  }
  if (e.type === 'message' && e.message.role === 'user' && e.message.steerId) { const ids = steerKennungen(e.message); folgeWeg(ids); ids.forEach(eigenesSteuernWeg) }
  if (e.type === 'done' || (e.type === 'error' && e.fatal)) folgeNachEnde(e, run?.sessionId ?? (belongsHere ? state.session?.id : undefined))
  if (e.type === 'done' || (e.type === 'error' && e.fatal)) removeSteerNote(e.runId)
  // Welle 84: neuer Stand eines Wunsches („Erledigt: …“) an der Antwort, zu der er gehoert
  if (e.type === 'wunsch') {
    set((st) => { const m = st.session ? mitWunsch(st.session.messages, e) : null; return m && m !== st.session!.messages ? { session: { ...st.session!, messages: m } } : {} })
    return
  }
  // Welle 15 Punkt 8: Modell-ID fehlt auf dem Server - der Lauf nutzt das vorhandene Modell. Hinweis einmal je Paar (nicht bei
  // jedem Auftrag), das Eingabefeld zeigt danach das genutzte Modell (die Einstellung bleibt, bis man ein Modell waehlt).
  if (e.type === 'model_fallback') {
    const key = `${e.wanted}\u0000${e.used}`
    if (!fallbackShown.has(key)) { fallbackShown.add(key); toast(e.text, 'info') }
    if (belongsHere) set((st) => ({ model: e.used, ...(st.session ? { session: { ...st.session, model: e.used } } : {}) }))
    return
  }
  // Welle 74: Antwort unterbrochen (Chat vorne hat Vorrang) - sie beginnt spaeter noch einmal; Hinweis hinten an einen ruhenden Chat
  if (e.type === 'round_restart') {
    liveTextWeg(e.runId)
    stromWeg(e.runId)
    if (belongsHere) set(rundeWeg(state))
    else if (run) andere.set(e.runId, naechster(andere.get(e.runId) ?? LEER, e, Date.now()))
    return
  }
  if (e.type === 'note') {
    if (state.session?.id === e.sessionId) set((st) => ({ session: { ...st.session!, messages: [...st.session!.messages, e.message] } }))
    return
  }
  if (!belongsHere) {
    if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
      andere.delete(e.runId)
      liveTextWeg(e.runId)
      stromWeg(e.runId)
      void refreshSessions()
      if (run && darfWeiter(e)) nachEnde(run.sessionId, e.runId)
      return
    }
    if (e.type === 'message' && e.message.role !== 'tool') liveTextWeg(e.runId)
    if (run) { const l = andere.get(e.runId) ?? LEER; const n = naechster(l, e, Date.now()); if (n !== l) andere.set(e.runId, n) }
    return
  }
  switch (e.type) {
    case 'token':
      noteTokens(e.text)
      if (e.runId === state.activeRunId || !state.activeRunId) { const p = beiText(liveVon(state), e.channel, Date.now()); if (p) set(p) }
      break
    case 'tool_text':
      noteTokens(e.text) // zaehlt auch, waehrend das Modell Code in Dateien schreibt
      break
    case 'memory':
      set((s) => ({
        memoryNotes: { ...s.memoryNotes, [e.runId]: [...(s.memoryNotes[e.runId] ?? []), e.point] },
        memory: [e.point, ...s.memory.filter((p) => p.id !== e.point.id)]
      }))
      break
    case 'telemetry':
      set((s) => ({ runTelemetry: { ...s.runTelemetry, [e.runId]: e.telemetry } }))
      break
    case 'message':
      if (e.message.role === 'user' && state.runStartAt[e.runId] === undefined) set((s) => ({ runStartAt: { ...s.runStartAt, [e.runId]: e.message.createdAt } }))
      // Welle 75: eingespeiste Nachricht - ein halber Schritt der unterbrochenen Runde bliebe sonst darunter stehen
      if (e.message.role === 'user') { set({ ...rundeWeg(state), waitSince: Date.now() }); liveTextWeg(e.runId) }
      // Live-Text und fertige Nachricht tauschen in EINEM Schritt (React buendelt beide set()): nichts blitzt, nichts springt
      appendMessage(e.message)
      if (e.message.role === 'assistant') { set({ ...rundeWeg(state), waitProgress: null }); liveTextWeg(e.runId) }
      break
    case 'tool_call':
      set((s) => ({ waitSince: null, waitProgress: null, toolMeta: { ...s.toolMeta, [e.call.id]: { status: 'running', at: Date.now() } } }))
      break
    case 'tool_result': {
      set((s) => ({ toolMeta: { ...s.toolMeta, [e.callId]: toolStatus(e) } }))
      appendMessage({ role: 'tool', content: e.output, toolCallId: e.callId, toolName: e.name, ok: e.ok, ms: e.durationMs, createdAt: Date.now(), ...(e.extra ? { extra: e.extra } : {}) })
      set({ waitSince: Date.now(), waitMarks: [] }) // naechste Runde: Modell verarbeitet den Kontext, bis das erste Token kommt
      break
    }
    case 'verify_result':
      break // Welle 74: jedes Ergebnis steht in der Schritt-Zeile und in der Endzeile, nie als Hinweisfenster
    case 'context_stats':
      if (state.session) set({ session: { ...state.session, stats: e.stats } })
      break
    case 'compressed':
      break // Welle 74: die Zeile „Verlauf zusammengefasst“ kommt mit der naechsten Antwort (extra.compressed) an ihrer Stelle im Verlauf
    case 'delivery':
      // Welle 24: Lesebestaetigung (gelesen / nicht zugestellt) der Benutzer-Nachricht dieses Laufs
      if (state.session) {
        const messages = applyDelivery(state.session.messages, e)
        if (messages !== state.session.messages) set({ session: { ...state.session, messages } })
      }
      break
    case 'error':
      // Mit Karte „Der Auftrag ist nicht fertig geworden.“ steht derselbe Satz schon dort
      // und „Neuer Versuch 2/2 …“ gilt dann auch nicht mehr
      // Welle 77: „Neuer Versuch 1/2“ steht mit demselben Grund schon in der Wartezeile dieses Chats
      if (!e.fatal && e.detail && e.runId === state.activeRunId && state.waitProgress?.phase === 'retry' && state.waitProgress.detail === e.detail && chatZuSehen(run?.sessionId)) break
      // Welle 79: hinweis = nur ein Zwischenstand, kein Fehler; server = Modell-Server kam nicht hoch, der Doktor zeigt warum
      if (!(e.fatal && e.canContinue && chatZuSehen(run?.sessionId))) toast(e.message, e.hinweis ? 'info' : 'error', { ...(e.detail ? { key: `lauf:${e.runId}` } : {}), ...(e.server ? { action: { label: 'Ansehen', run: () => openDoctor(true) } } : {}) }) // detail = vom Modell-Server, der neueste zaehlt
      else set((s) => ({ toasts: s.toasts.filter((t) => t.key !== `lauf:${e.runId}`) }))
      if (e.fatal) {
        // Welle 24: Fehlstart vor dem Agenten (z. B. Server startet nicht) - die lokale Nachricht kam nie an
        markFailed()
        const rest = stromText(e.runId, 'content').trim()
        // Was schon zu lesen war, bleibt stehen (der Verlauf auf der Platte hat es nicht)
        if (rest && state.session && !state.session.messages.some((m) => m.role === 'assistant' && m.content.trim() === rest)) appendMessage({ role: 'assistant', content: stromText(e.runId, 'content'), reasoning: stromText(e.runId, 'reasoning') || undefined, createdAt: Date.now() })
        liveTextWeg(e.runId)
        stromWeg(e.runId)
        set((st) => ({ activeRunId: null, liveText: false, liveDenkt: false, liveStep: null, waitProgress: null, ...(e.telemetry ? { runTelemetry: { ...st.runTelemetry, [e.runId]: e.telemetry } } : {}) }))
        // Welle 13b: Antwort brach ab (Verbindung/Server) -> sichtbare Karte mit "Weiter" unter dem Verlauf
        const sid = run?.sessionId ?? state.session?.id
        if (e.canContinue && sid) set((st) => ({ continueOffer: { ...st.continueOffer, [sid]: { runId: e.runId, message: e.message, ...(e.detail ? { detail: e.detail } : {}) } } }))
        if (sid && darfWeiter(e)) setTimeout(() => nachEnde(sid, e.runId), 0)
      }
      break
    // ---- Welle 13b: Modell laedt / Einlese-Fortschritt / Neuversuch (Wartezeile) ----
    case 'wait_progress':
      if (e.runId !== state.activeRunId) break
      set((st) => { const n = nextWait({ progress: st.waitProgress, marks: st.waitMarks }, e, Date.now()); return { waitProgress: n.progress, waitMarks: n.marks } })
      break
    case 'done': {
      const s = state.session
      const text = stromText(e.runId, 'content')
      if (s && text.trim() && !s.messages.some((m) => m.role === 'assistant' && m.content === text)) {
        appendMessage({ role: 'assistant', content: text, reasoning: stromText(e.runId, 'reasoning') || undefined, createdAt: Date.now() })
      }
      liveTextWeg(e.runId)
      stromWeg(e.runId)
      set((st) => ({ activeRunId: null, liveText: false, liveDenkt: false, liveStep: null, waitSince: null, waitProgress: null, toolMeta: {}, permissions: st.permissions.filter((p) => p.runId !== e.runId),
        ...(e.telemetry ? { runTelemetry: { ...st.runTelemetry, [e.runId]: e.telemetry } } : {}),
        // Etappen eines abgebrochenen Laufs nicht ewig "laufend" zeigen (Welle 13c: Todo-Punkte bleiben offen statt fehlgeschlagen)
        tasks: st.tasks[e.runId]?.some((t) => t.status === 'running') ? { ...st.tasks, [e.runId]: st.tasks[e.runId].map((t) => (t.status === 'running' ? { ...t, status: st.todoRuns[e.runId] ? 'open' as const : 'failed' as const } : t)) } : st.tasks }))
      if (e.status === 'aborted') { if (!wirdGeloescht.has(run?.sessionId ?? s?.id ?? '')) toast('Auftrag gestoppt') }
      else if (e.status === 'incomplete' && !(e.canContinue && chatZuSehen(run?.sessionId))) toast(runEndToast(e.reason), 'error') // Welle 13c: Toast je Endgrund; mit Karte steht er dort
      // Welle 13c: Karte mit "Weiter" unter der Antwort (setzt die Aufgabe fort). Pruefung 13c: jedes andere Laufende derselben
      // Sitzung (z. B. vom Handy fortgesetzt und fertig) nimmt ein altes Angebot zurueck
      const offerSid = run?.sessionId ?? s?.id
      if (offerSid && e.status === 'incomplete' && e.canContinue) set((st) => ({ continueOffer: { ...st.continueOffer, [offerSid]: { runId: e.runId, message: runEndToast(e.reason), ...(e.reason === 'loop' ? { loop: true as const } : {}) } } }))
      else if (offerSid) clearContinueOffer(offerSid)
      // Welle 14 Teil 3: forge.json koennte im Lauf neue/geaenderte Hooks bekommen haben -> Karte "Hooks freigeben"
      if (s) void refreshHooksPrompt(s.id)
      // Verlauf vom Main-Prozess nachladen, damit Anzeige und Persistenz uebereinstimmen.
      const weiter = !!s && darfWeiter(e)
      if (s) void getApi().sessions.get(s.id).then((fresh) => { if (state.session?.id === fresh.id) set({ session: mitNichtZugestellten(fresh) }) }).catch(() => undefined).finally(() => { if (weiter) nachEnde(s.id, e.runId) })
      void refreshSessions()
      break
    }
    // ---- Welle 8 (UI-C) ----
    case 'tool_pending': {
      if (e.runId !== state.activeRunId) break
      const cur = state.liveStep
      if (!cur || cur.name !== e.name || cur.path !== e.path) set({ liveStep: { name: e.name, path: e.path } })
      break
    }
    case 'tasks':
      set((s) => ({ tasks: { ...s.tasks, [e.runId]: e.tasks }, todoRuns: { ...s.todoRuns, [e.runId]: !!e.todo } }))
      break
    case 'notes':
      set((s) => ({ runNotes: { ...s.runNotes, [e.runId]: e.text } }))
      break
    case 'loop_guard':
      set((s) => ({ loopNotes: { ...s.loopNotes, [e.runId]: [...(s.loopNotes[e.runId] ?? []), { kind: e.kind, detail: e.detail, at: Date.now() }].slice(-20) } }))
      break
    case 'stray_files':
      set((s) => ({ strayFiles: { ...s.strayFiles, [e.runId]: e.paths } }))
      break
    case 'syntax_check':
      set((s) => ({ syntaxNotes: { ...s.syntaxNotes, [e.runId]: [...(s.syntaxNotes[e.runId] ?? []), { path: e.path, ok: e.ok, output: e.output, at: Date.now() }].slice(-30) } }))
      break
    // ---- Welle 14 Teil 3: Hooks aus forge.json ----
    case 'hook': {
      const note: HookNote = { event: e.event, command: e.command, ok: e.ok, ...(e.blocked ? { blocked: true } : {}), ...(e.target ? { target: e.target } : {}), output: e.output, at: Date.now() }
      set((s) => ({ hookNotes: { ...s.hookNotes, [e.runId]: [...(s.hookNotes[e.runId] ?? []), note].slice(-30) } }))
      if (e.blocked) toast(hookNoteText(note), 'info')
      else if (!e.ok) {
        const lines = e.output.split('\n')
        toast(`${hookNoteText(note)} – ${(lines.slice(1).find((l) => l.trim()) ?? lines[0] ?? '').slice(0, 120)}`, 'error')
      }
      break
    }
  }
}

let hookSeq = 0
/** Welle 15 Punkt 8: schon gezeigte Modell-Hinweise (gewuenscht -> genutzt), einmal je Programmstart. */
const fallbackShown = new Set<string>()

// ---- Welle 14 Teil 3: Vorschau live nachladen ----
let previewTimer: ReturnType<typeof setTimeout> | null = null
/** Gehoert die geaenderte Datei zur offenen Vorschau? Gleiche Datei, bei HTML auch CSS-Dateien (werden in die Vorschau eingebettet). */
export function previewAffectedBy(previewPath: string, changedPath: string): boolean {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  const cur = norm(parsePathRef(previewPath).path)
  const ch = norm(changedPath)
  if (!cur || !ch) return false
  if (cur === ch || cur.endsWith('/' + ch) || ch.endsWith('/' + cur)) return true
  return /\.html?$/.test(cur) && /\.css$/.test(ch)
}
function schedulePreviewRefresh(changedPath: string): void {
  const p = state.preview
  if (!p || !previewAffectedBy(p.path, changedPath)) return
  if (previewTimer) clearTimeout(previewTimer)
  previewTimer = setTimeout(() => { previewTimer = null; if (state.preview?.path === p.path) void reloadPreview() }, 300)
}
/** Offene Vorschau neu lesen (Knopf ↻ bzw. nach einer Aenderung im Lauf). Die Ansicht bleibt (Code/Vorschau). */
export async function reloadPreview(): Promise<void> {
  const p = state.preview
  const s = state.session
  if (!p || !s) return
  try {
    const f = await getApi().files.read({ sessionId: s.id, path: parsePathRef(p.path).path })
    if (state.preview?.path === p.path) set({ preview: { ...f, path: p.path, rev: (state.preview.rev ?? 0) + 1 }, previewError: null })
  } catch (e) {
    if (state.preview?.path === p.path) set({ previewError: (e as Error).message })
  }
}

// ---------------------------------------------------------------------------
// Kontext / Einstellungen / Vorschau
// ---------------------------------------------------------------------------
/**
 * „Verlauf zusammenfassen“ bzw. „Alte Ausgaben entfernen“ (Befehl /komprimieren, Knopf, Befehlsliste). Welle 91: Im Chat steht dazu sofort
 * eine Zeile („Fasst den Verlauf zusammen“ mit Uhr), danach an derselben Stelle das Ergebnis („Verlauf zusammengefasst: 42.000 → 6.200
 * Token, 85 % kürzer“) oder ein klarer Satz, warum nichts gekürzt wurde. Die Zeile ist keine Nachricht: Sie geht nie ans Modell.
 * false = gar nicht begonnen (ein Auftrag läuft) - wer den Befehl getippt hat, behält seinen Text.
 */
export async function compress(method: CompressMethod, fokus = ''): Promise<boolean> {
  const s = state.session
  if (!s) return false
  // Welle 13b: gesperrt, solange ein Auftrag laeuft (Lauf-Nachrichten; das Modell hat nur einen Platz)
  if (anyRunActive()) { toast(kuerzenGesperrt(method), 'info'); return false }
  if (state.kuerzend[s.id]?.stand === 'laeuft') return false // laeuft schon: kein zweites Mal
  const zeile: Kuerzung = { id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, method, at: Date.now(), nach: s.messages.length, stand: 'laeuft' }
  const setze = (k: Kuerzung): void => set((st) => ({ kuerzend: { ...st.kuerzend, [s.id]: k } }))
  setze(zeile)
  try {
    const r = await getApi().context.compress({ sessionId: s.id, method, id: zeile.id, ...(fokus.trim() ? { fokus: fokus.trim() } : {}) })
    // Ein aelterer Hauptprozess nennt nur, wie viel wegfiel: dann rechnet die Zeile aus dem Stand davor
    const before = r.before ?? (s.stats?.usedTokens ?? 0)
    const after = r.after ?? Math.max(0, before - r.removedTokens)
    setze({ ...zeile, endAt: Date.now(), stand: r.removedTokens > 0 ? 'fertig' : 'nichts', before, after, ...(r.text ? { text: r.text } : {}) })
    // Pruefung 13b: Zusammenfassen kann auf den GPU-Slot warten (Lernen) - inzwischen gewechselte Unterhaltung bzw. neue
    // Nachrichten nicht mit dem alten Stand ueberschreiben, nur die Stats der richtigen Sitzung setzen
    set((st) => (st.session?.id === s.id ? { session: { ...st.session, stats: r.stats } } : {}))
    const fresh = await getApi().sessions.get(s.id)
    if (state.session?.id === fresh.id) set({ session: mitNichtZugestellten({ ...fresh, stats: r.stats }) })
    // Steht die Zeile jetzt im gespeicherten Chat, braucht es die eigene nicht mehr. Sonst käme sie nach dem Zurückspulen wieder zum
    // Vorschein, sobald der Chat erneut so lang ist - obwohl der Hauptprozess sie dabei verworfen hat.
    if (fresh.kuerzungen?.some((k) => k.id === zeile.id)) set((st) => { const { [s.id]: eigene, ...rest } = st.kuerzend; return eigene?.id === zeile.id ? { kuerzend: rest } : {} })
  } catch (e) {
    const grund = (e as Error).message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
    const selbst = abgebrochen.delete(zeile.id) || /abgebrochen/i.test(grund)
    setze({ ...zeile, endAt: Date.now(), stand: selbst ? 'abgebrochen' : 'fehler', ...(selbst ? {} : { grund }) })
  }
  return true
}
/** Kennungen der Zeilen, die der Benutzer selbst abgebrochen hat (dann ist es kein Fehler). */
const abgebrochen = new Set<string>()
/** Welle 91: das laufende Zusammenfassen des offenen Chats abbrechen („Abbrechen“ an der Zeile, Esc im Eingabefeld). false = es lief keines. */
export function compressAbort(): boolean {
  const s = state.session
  const k = s ? state.kuerzend[s.id] : undefined
  if (!s || k?.stand !== 'laeuft' || k.method !== 'summarize') return false
  const api = getApi()
  if (!api.context.compressAbort) return false // aelterer Hauptprozess: laeuft zu Ende
  abgebrochen.add(k.id)
  void api.context.compressAbort({ sessionId: s.id }).catch(() => undefined)
  return true
}

let speicherReihe: Promise<unknown> = Promise.resolve()
/** Welle 74: Einstellungen werden immer nacheinander geschrieben - zwei gleichzeitige Speichervorgaenge koennen sich nicht ueberholen. */
export function speichernInReihe<T>(fn: () => Promise<T>): Promise<T> {
  const p = speicherReihe.then(fn, fn)
  speicherReihe = p.catch(() => undefined)
  return p
}
export async function saveSettings(next: Settings): Promise<void> {
  const saved = await speichernInReihe(() => getApi().settings.set(next))
  set({ settings: saved, model: saved.model.model, sidebarCollapsed: saved.ui.sidebarCollapsed })
  applyLook(saved.ui) // Welle 18
  void refreshModels()
}

export function setMode(mode: Mode): void { set({ mode }) }
/** Einstellungen oeffnen/schliessen; optional direkt auf einem Abschnitt (z. B. 'wissen' aus dem Drei-Punkte-Menue). */
export function openKeywordHelp(open: boolean): void { set({ keywordHelpOpen: open }) }
export function openSettings(open: boolean, tab?: SettingsTab | `feld:${string}`): void {
  set((s) => ({ settingsOpen: open, ...(open ? { memoryOpen: false, drawerOpen: false } : {}), ...(tab ? { settingsTab: tab, settingsNonce: s.settingsNonce + 1 } : open && !s.settingsOpen ? { settingsNonce: 0 } : {}) })) // ohne Ziel: nicht noch einmal zum letzten springen
}
export function openContextDialog(open: boolean): void { set({ contextOpen: open }) }
export function setSidebarCollapsed(collapsed: boolean): void {
  if (state.sidebarCollapsed === collapsed) return
  set({ sidebarCollapsed: collapsed })
  void saveSettings({ ...state.settings, ui: { ...state.settings.ui, sidebarCollapsed: collapsed } })
}
export function toggleSidebar(): void {
  if (isDrawer()) { openDrawer(!state.drawerOpen); return } // schmales Fenster: Schublade statt Einklappen
  setSidebarCollapsed(!state.sidebarCollapsed)
}
export function setPanelSize(kind: 'sidebar' | 'preview' | 'sidePanel' | 'composerWidth', value: number | undefined): void {
  const prev = state.settings.ui.panelSizes ?? {}
  if (prev[kind] === value) return
  const next: NonNullable<Settings['ui']['panelSizes']> = { ...prev }
  if (value === undefined) delete next[kind]
  else next[kind] = Math.round(value)
  void saveSettings({ ...state.settings, ui: { ...state.settings.ui, panelSizes: next } })
}

export function statsOrDefault(stats: ContextStats | null): ContextStats {
  if (stats) return stats
  const lim = contextLimits(state.settings.model.contextWindow || 0, state.settings.agent.compressThresholdPct)
  return {
    contextWindow: state.settings.model.contextWindow || 0, ...(state.settings.model.contextWindow > 0 ? { contextWindowSource: 'settings' as const } : {}),
    usedTokens: 0, usedPct: 0, lastPromptTokens: 0, lastCompletionTokens: 0, tokensPerSecond: 0, lastResponseMs: 0,
    compressThresholdPct: lim.compressPct, compressAtTokens: lim.compressAt, warnAtTokens: lim.warnAt, newChatAtTokens: lim.newChatAt
  }
}

/**
 * Welle 13b: Schwellen in Tokens (Kompression, Warnung, "Neuer Chat"). Neue Laeufe liefern sie in den Stats; aeltere Sitzungen
 * rechnen aus dem Kontextfenster nach (die Einstellung gilt nur als ausdrueckliche Ueberschreibung).
 */
export function tokenLimits(st: ContextStats, settings: Pick<Settings, 'model' | 'agent'> = state.settings): { contextWindow: number; compressAt: number; warnAt: number; newChatAt: number } {
  const win = st.contextWindow || settings.model.contextWindow || 0
  if (st.compressAtTokens && st.warnAtTokens && st.newChatAtTokens) return { contextWindow: win, compressAt: st.compressAtTokens, warnAt: st.warnAtTokens, newChatAt: st.newChatAtTokens }
  const lim = contextLimits(win, settings.agent.compressThresholdPct)
  return { contextWindow: lim.contextWindow, compressAt: lim.compressAt, warnAt: lim.warnAt, newChatAt: lim.newChatAt }
}

export { tausend as fmtK }

// ---------------------------------------------------------------------------
// Welle 7 (UI-A): Entwurf je Sitzung, /-Befehle (Plan fuer eine Nachricht, Pruefbefehl jetzt, Export), lokale Harness-Zeile
// ---------------------------------------------------------------------------
/** Neuer Chat, den es nur als Zeile gibt: sein Ordner, damit er nach dem Neustart wieder dasteht. */
export function ortVon(id: string): { ort?: string; at?: number } {
  const e = state.entwuerfe.find((x) => x.id === id)
  return e ? { ort: e.cwd, at: e.at } : {}
}
/** Entwurf des Eingabefelds fuer eine Sitzung merken (leerer Text loescht den Eintrag). voll = mit dem Inhalt eingefuegter Texte statt ihres Platzhalters. */
export function setDraft(sessionId: string, text: string, voll = text): void {
  const cur = state.drafts[sessionId] ?? ''
  if (cur === text) return
  set((s) => {
    const drafts = { ...s.drafts }
    if (text) drafts[sessionId] = text
    else delete drafts[sessionId]
    return { drafts }
  })
  merkeEntwurf(sessionId, { text: voll, ...ortVon(sessionId) }) // Welle 74: ueberlebt den Neustart
}

/**
 * Hinweis-Zeile im Chat, nur lokal (nicht im gespeicherten Verlauf): wird wie eine Harness-Nachricht dargestellt, bleibt aber
 * sichtbar (Praefix "[Hinweis]"; echte "[Harness]"-Nachrichten sind fuer das Modell und standardmaessig ausgeblendet).
 * Verschwindet, wenn der Verlauf vom Hauptprozess neu geladen wird.
 */
export function addLocalHarnessMessage(text: string): void {
  const s = state.session
  if (!s) return
  const plain = text.replace(/^\[(?:Harness|Hinweis)\]\s*/, '')
  const content = `${LOCAL_NOTICE_TAG} ${plain}`
  set({ session: { ...s, messages: [...s.messages, { role: 'user', content, createdAt: Date.now() }] } })
}

/**
 * Nachricht einmalig in einem anderen Modus senden (z. B. "/plan <Aufgabe>"): Der Modus geht nur mit diesem Lauf mit
 * (keepSessionMode), Oberflaeche und gespeicherte Sitzung behalten ihren Modus. Waehrend ein Lauf aktiv ist, geht das nicht
 * (die Warteschlange kennt keinen Modus) -> false + Hinweis.
 */
export async function sendOnce(userInput: string, mode: Mode, attachments: string[] = [], zitate?: NachrichtZitate): Promise<boolean> {
  if (state.activeRunId) { toast('Bitte warten, bis der laufende Auftrag fertig ist – /plan kann nicht in die Warteschlange.', 'error'); return false }
  await send(userInput, attachments, { mode }, zitate ? { zitate } : undefined)
  return true
}

/** Pruefbefehl jetzt ausfuehren (ausserhalb eines Laufs); Ergebnis als Toast und als lokale Hinweis-Zeile im Chat. */
export async function runVerifyNow(): Promise<{ ok: boolean; output: string; command: string } | null> {
  const s = state.session
  if (!s) { toast('Kein Chat geöffnet.', 'error'); return null }
  try {
    const r = await getApi().verify.now({ sessionId: s.id })
    // Pruefung 13c: Zeitlimit ist kein Rot (eigener Status)
    if (!r.ok && isVerifyTimeoutOutput(r.output)) toast(`Prüfbefehl abgebrochen (Zeitlimit) – kein Rot, Ergebnis unbekannt: ${r.command}`, 'info')
    else if (!r.command) toast('Für dieses Projekt ist kein Prüfbefehl festgelegt.', 'info', { action: { label: 'Festlegen', run: () => openSettings(true, 'feld:block:pruefbefehl') } })
    else toast(r.ok ? `Prüfbefehl grün: ${r.command}` : `Prüfbefehl rot: ${r.command}`, r.ok ? 'success' : 'error')
    return r
  } catch (e) {
    toast(`Prüfbefehl fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  }
}

/** Unterhaltung als Markdown speichern (Speichern-Dialog im Hauptprozess); Toast mit Pfad, null = abgebrochen. */
export async function exportSession(): Promise<string | null> {
  const s = state.session
  if (!s) { toast('Kein Chat geöffnet.', 'error'); return null }
  try {
    const path = await getApi().sessions.export({ sessionId: s.id })
    if (path) toast(`Chat gespeichert: ${path}`, 'success')
    else toast('Export abgebrochen.')
    return path
  } catch (e) {
    toast(`Export fehlgeschlagen: ${errText(e)}`, 'error')
    return null
  }
}

// ===========================================================================
// Welle 9 (Agent UI-C): Verlauf wie Claude Desktop – Suche, Anheften, Tags, Umbenennen, Export je Eintrag.
// Suchtext liegt ausserhalb von State (kein Vertragsfeld noetig); stabile Referenz fuer useSyncExternalStore.
let sessionFilterValue = ''
export function setSessionFilter(text: string): void { sessionFilterValue = text; listeners.forEach((l) => l()) }
export function useSessionFilter(): string {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    () => sessionFilterValue,
    () => sessionFilterValue
  )
}
export function sessionFilter(): string { return sessionFilterValue }

/** Welle 39 Punkt 6 / Welle 72: Qualitätsprofil des offenen Chats. 'standard' = nichts gewählt, es gelten die Einstellungen. */
export type ProfileChoice = QualityProfile | 'standard'
export function chatProfile(st: Pick<State, 'session' | 'draftProfile' | 'settings'> = state): ProfileChoice {
  return st.session?.profile ?? (st.session ? null : st.draftProfile) ?? (st.settings.agent.profile === 'schnell' ? 'schnell' : 'standard')
}

/** Welle 39 Punkt 6: Profil für den offenen Chat umschalten (Standard bzw. „Schnell“ bei voreingestelltem Schnell = folgt der Einstellung). */
export async function setChatProfile(profile: ProfileChoice): Promise<void> {
  const s = state.session
  const value: QualityProfile | null = profile === 'standard' || (profile === 'schnell' && state.settings.agent.profile === 'schnell') ? null : profile
  if (!s) {
    set({ draftProfile: value })
    return
  }
  try {
    await getApi().sessions.setMeta({ sessionId: s.id, meta: { profile: value } })
    set((st) => {
      if (st.session?.id !== s.id) return {}
      const { profile: _p, ...rest } = st.session
      return { session: value ? { ...rest, profile: value } : rest }
    })
  } catch (e) { toast(`Profil nicht gespeichert: ${errText(e)}`, 'error') }
}

/** Welle 40: Aufwand des offenen Chats für das Modell-Menü (Chat-Wahl, sonst Entwurf, sonst festgehaltene Stufe, sonst Einstellung). */
export interface ChatEffortInfo {
  value: EffortChoice
  /** Welle 78: was das Modell laut seiner Vorlage kennt (undefined = Qwen wie bisher, null = noch nicht gelesen). */
  angebot?: AufwandAngebot | null
  family: ModelFamily
  /** Template rendert die Stufe vorne im Prompt (null = unbekannt). */
  early: boolean | null
  /** Ausdrücklich für diesen Chat gewählt (sonst Einstellung bzw. festgehaltene Stufe). */
  explicit: boolean
  /** Chat hat schon Nachrichten. */
  hasMessages: boolean
  /** Welle 81: die Stufe hinter „Aus“ - sie gilt, wenn das Modell sich nicht abschalten laesst. */
  stufe: ReasoningEffort
  /** Welle 81: steht in diesem Chat schon vorne im Prompt und gilt deshalb weiter. */
  vorn?: ModellVorn
}
export function chatEffortInfo(st: Pick<State, 'session' | 'draftEffort' | 'settings' | 'modelsInfo' | 'model'> = state): ChatEffortInfo {
  const { family, early, angebot } = effortCapsOf(st.modelsInfo, st.model, st.settings.model.family)
  const pick = st.session ? st.session.effortPick : st.draftEffort ?? undefined
  const hasMessages = !!st.session?.messages.length
  const r = resolveEffort({ pick, pinned: st.session?.effort, hasMessages, locked: early === true, setting: st.settings.model })
  const vorn = vornGilt(st.session, st.model, early)
  return { value: effortChoiceOf(r), stufe: r.effort, family, early, explicit: !!pick, hasMessages, ...(angebot !== undefined ? { angebot } : {}), ...(vorn ? { vorn } : {}) }
}

/** Welle 46c: Ist der Sandkasten-Lauf für den nächsten Auftrag an? (Schalter im Fenster, sonst Einstellung) */
export function sandboxOn(st: Pick<State, 'sandboxPick' | 'settings'> = state): boolean {
  return st.sandboxPick ?? st.settings.agent.sandbox === true
}

/** Welle 46c: Sandkasten-Lauf für die nächsten Aufträge umschalten (gilt bis Forge neu startet; die Einstellung bleibt). */
export function toggleSandbox(): void {
  const next = !sandboxOn()
  set({ sandboxPick: next === (state.settings.agent.sandbox === true) ? null : next })
  toast(next ? 'Forge arbeitet jetzt in einer Kopie. Am Ende übernimmst oder verwirfst du die Änderungen.' : 'Forge arbeitet wieder direkt in deinem Projekt.', 'info')
}

/** Welle 40: Aufwand für den offenen Chat wählen (gilt ab dem nächsten Auftrag; im Entwurf ab dem ersten Senden). */
export async function setChatEffort(choice: EffortChoice): Promise<void> {
  const s = state.session
  if (!s) {
    set({ draftEffort: choice })
    return
  }
  try {
    await getApi().sessions.setMeta({ sessionId: s.id, meta: { effort: choice } })
    set((st) => (st.session?.id === s.id ? { session: mitStufenWahl(st.session, choice) } : {}))
  } catch (e) { toast(`Nachdenken nicht gespeichert: ${errText(e)}`, 'error') }
}

/** Tags/Anheften/Titel/Projekt-Zuordnung speichern; Liste und offene Sitzung lokal nachziehen. */
export async function setSessionMeta(sessionId: string, meta: { tags?: string[]; pinned?: boolean; title?: string; project?: string | null }): Promise<boolean> {
  try {
    const sum = await getApi().sessions.setMeta({ sessionId, meta })
    // project: null = Zuordnung entfernt -> auch lokal weg (die Antwort hat dann kein Feld project)
    const drop = <T extends { project?: string }>(x: T): T => { if (!('project' in meta)) return x; const { project: _p, ...rest } = x; return rest as T }
    const { project, ...rest } = meta
    const local = { ...rest, ...(typeof project === 'string' ? { project } : {}), ...(rest.title ? { titleManual: true } : {}) }
    set((s) => ({
      sessions: s.sessions.map((x) => (x.id === sessionId ? { ...drop(x), ...sum } : x)),
      session: s.session?.id === sessionId ? { ...drop(s.session), ...local } : s.session
    }))
    if (project) { try { set({ projects: await getApi().projects.list() }) } catch { /* optional */ } }
    return true
  } catch (e) { toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error'); return false }
}

/** Wunsch QoL (Rechtsklick → „Umbenennen“ am Projekt): eigener Anzeigename; leer = wieder der Ordnername. Ordner bleibt. */
export async function renameProject(cwd: string, name: string): Promise<void> {
  const st = state.settings
  const names = Object.fromEntries(Object.entries(st.ui.projectNames ?? {}).filter(([p]) => pathStyleKey(p) !== pathStyleKey(cwd)))
  const n = name.trim().slice(0, 80)
  if (n && n !== basename(cwd)) names[cwd] = n
  try { await saveSettings({ ...st, ui: { ...st.ui, projectNames: names } }) }
  catch (e) { toast(`Umbenennen fehlgeschlagen: ${errText(e)}`, 'error') }
}

/** Wunsch QoL (Rechtsklick → „Ordner im Explorer zeigen“): Ordner im Dateimanager des Systems öffnen. */
export async function revealFolder(dir: string): Promise<void> {
  try { await getApi().files.openExternal(dir) }
  catch (e) { toast(`Ordner öffnen fehlgeschlagen: ${errText(e)}`, 'error') }
}

/** Beliebige Sitzung als Markdown exportieren (aus dem ⋯-Menü, ohne sie zu oeffnen). */
export async function exportSessionById(sessionId: string): Promise<void> {
  try {
    const path = await getApi().sessions.export({ sessionId })
    toast(path ? `Chat gespeichert: ${path}` : 'Export abgebrochen.', path ? 'success' : 'info')
  } catch (e) { toast(`Export fehlgeschlagen: ${errText(e)}`, 'error') }
}

// ---------------------------------------------------------------------------
// Welle 11: Lernen aus Dateien. Fortschritt kommt ueber memory.onLearnProgress (State learnProgress), das Ergebnis aus dem Aufruf.
// ---------------------------------------------------------------------------
/** Zeile fuer die Fortschrittsanzeige, z. B. "Lerne notizen.md (Abschnitt 3/7) …". */
export function learnProgressLine(p: LearnProgress): string {
  const name = basename(p.file)
  const files = p.fileCount > 1 ? ` · Datei ${p.fileIndex + 1}/${p.fileCount}` : ''
  if (p.phase === 'lesen') return `Lese ${name}${files} …`
  if (p.phase === 'urls') return `Lade Links aus ${name}${files} …`
  return `Lerne ${name} (Abschnitt ${p.chunk}/${p.chunks})${files} …`
}

function learnSummary(rs: LearnFileResult[]): void {
  const ok = rs.filter((r) => !r.error)
  const points = ok.reduce((n, r) => n + r.points.length, 0)
  const err = rs.find((r) => r.error)
  if (ok.length) toast(`${points} ${points === 1 ? 'Punkt' : 'Punkte'} aus ${ok.length} ${ok.length === 1 ? 'Datei' : 'Dateien'} gelernt.`, 'success')
  if (err) toast(`Lernen fehlgeschlagen (${basename(err.file)}): ${err.error}`, 'error')
  if (!rs.length) toast('Nichts zu lernen (keine Datei gewählt oder alles schon gelernt).')
}

/** Dateien lernen; ohne Pfade oeffnet der Main-Prozess den Datei-Dialog (mehrere Dateien moeglich). */
export async function learnFiles(paths?: string[], options?: LearnFileOptions): Promise<LearnFileResult[]> {
  try {
    const rs = await getApi().memory.learnFiles(paths || options ? { paths, options } : undefined)
    learnSummary(rs)
    return rs
  } catch (e) { toast(`Lernen fehlgeschlagen: ${errText(e)}`, 'error'); return [] }
  finally { set({ learnProgress: null }) }
}

/** Lernordner lernen (force = auch unveraenderte Dateien neu). */
export async function learnDir(force = false): Promise<LearnFileResult[]> {
  try {
    const rs = await getApi().memory.learnDir({ force })
    learnSummary(rs)
    return rs
  } catch (e) { toast(`Lernen fehlgeschlagen: ${errText(e)}`, 'error'); return [] }
  finally { set({ learnProgress: null }) }
}

// ---------------------------------------------------------------------------
// Welle 15: Auto-Update (Knopf oben rechts mit Karte, Einstellungen → Updates)
// ---------------------------------------------------------------------------
/** So viele Tage vor dem Ablauf des Tokens warnt Forge. */
export const TOKEN_WARN_DAYS = 7
let expiryWarned = false

/** Tage bis zum Ablauf des Tokens (aufgerundet); null = unbekannt. */
export function tokenDaysLeft(expiresAt: string | undefined, now = Date.now()): number | null {
  if (!expiresAt) return null
  const t = Date.parse(expiresAt)
  return Number.isFinite(t) ? Math.ceil((t - now) / 86_400_000) : null
}

/** Laeuft gerade ein Auftrag (oder wartet einer)? Dann fragt die Karte "Nach dem Auftrag aktualisieren?". */
export function runActive(s: Pick<State, 'runs' | 'activeRunId'>): boolean {
  return !!s.activeRunId || s.runs.some((r) => r.status === 'queued' || r.status === 'running')
}

/** Neuer Zustand vom Main: einmalige Hinweise bei Wechseln (Token abgelehnt, laeuft bald ab, Fehler beim Installieren). */
export function applyUpdateStatus(next: UpdateStatus): void {
  const prev = state.update
  const tokenToast = !!next.token.invalid && !prev?.token.invalid
  if (tokenToast) toast(next.message ?? 'Der Zugang für Updates ist abgelaufen oder ungültig – neuen eintragen (Einstellungen → System).', 'error')
  const days = tokenDaysLeft(next.token.expiresAt)
  // Geht es auch ohne Token (Projekt oeffentlich), ist sein Ablauf egal; waehrend der Suche steht das noch nicht fest
  if (!expiryWarned && days !== null && days <= TOKEN_WARN_DAYS && !next.token.invalid && !next.ohneZugang && next.phase !== 'checking') {
    expiryWarned = true
    toast(`${days <= 0 ? 'Der Zugang für Updates ist abgelaufen – neuen eintragen (Einstellungen → System).' : `Der Zugang für Updates läuft in ${days} ${days === 1 ? 'Tag' : 'Tagen'} ab – rechtzeitig einen neuen eintragen (Einstellungen → System).`} ${ZUGANG_NUR_WENN_PRIVAT}`, 'info')
  }
  // (401 beim Installieren: nur der Token-Hinweis, nicht dieselbe Meldung zweimal)
  if (next.phase === 'error' && prev?.phase !== 'error' && next.message && !tokenToast) toast(`Update: ${next.message}`, 'error')
  // Beim Installieren war das Release nicht mehr neuer (z. B. von Hand aktualisiert): Karte verschwindet - kurz sagen, warum
  if (prev?.available && !next.available && next.lastResult === 'aktuell' && next.message) toast(next.message, 'info')
  if (next.available && prev !== null && (!prev.available || vergleicheAusgabe(next.available, prev.available) !== 0)) toast(`Forge-Update verfügbar: ${ausgabeText(next.available)} ist da.`, 'info', { action: { label: 'Ansehen', run: () => openUpdateCard(true) } })
  set({ update: next })
}

export function openUpdateCard(open: boolean): void { set({ updateCardOpen: open }) }

async function updateCall(fn: (u: NonNullable<ReturnType<typeof getApi>['updates']>) => Promise<UpdateStatus>): Promise<UpdateStatus | null> {
  const u = (getApi() as Partial<ReturnType<typeof getApi>>).updates
  if (!u) { toast('Diese Forge-Version kennt die Update-Funktion noch nicht.', 'error'); return null }
  const st = await fn(u)
  applyUpdateStatus(st)
  return st
}

/** "Jetzt suchen" */
export async function checkUpdates(): Promise<UpdateStatus | null> {
  try { return await updateCall((u) => u.check()) } catch (e) { toast(errText(e), 'error'); return null }
}

/**
 * "Jetzt aktualisieren". Laeuft ein Auftrag und whenIdle fehlt, kommt 'busy' zurueck (die Karte stellt die Frage
 * "Nach dem Auftrag aktualisieren?"); Fehler als Toast.
 */
export async function installUpdate(whenIdle: boolean): Promise<'ok' | 'busy' | 'error'> {
  if (!whenIdle && runActive(state)) return 'busy'
  try {
    await updateCall((u) => u.install({ whenIdle }))
    return 'ok'
  } catch (e) {
    const m = errText(e)
    if (/Auftrag läuft/.test(m)) return 'busy'
    toast(m, 'error')
    return 'error'
  }
}

export async function cancelUpdate(): Promise<void> {
  try { await updateCall((u) => u.cancel()) } catch (e) { toast(errText(e), 'error') }
}

/** Welle 36: Liste der waehlbaren Builds laden (nur auf Klick, braucht den Token). null = Fehler (als Toast gemeldet). */
export async function loadUpdateVersions(): Promise<UpdateVersionList | null> {
  const u = (getApi() as Partial<ReturnType<typeof getApi>>).updates
  if (!u?.versions) { toast('Diese Forge-Version kennt die Versionswahl noch nicht.', 'error'); return null }
  try { return await u.versions() } catch (e) { toast(errText(e), 'error'); return null }
}

/** Welle 36: eine bestimmte Version installieren. 'busy' = ein Auftrag laeuft (die Oberflaeche fragt "Nach dem Auftrag?"). */
export async function installUpdateVersion(build: number, whenIdle: boolean): Promise<'ok' | 'busy' | 'error'> {
  if (!whenIdle && runActive(state)) return 'busy'
  try {
    await updateCall((u) => u.install({ whenIdle, build }))
    return 'ok'
  } catch (e) {
    const m = errText(e)
    if (/Auftrag läuft/.test(m)) return 'busy'
    toast(m, 'error')
    return 'error'
  }
}

/** Welle 74: einzelne Forge.exe fest installieren. 'busy' = ein Auftrag laeuft. */
export async function installFest(whenIdle: boolean): Promise<'ok' | 'busy' | 'error'> {
  if (!whenIdle && runActive(state)) return 'busy'
  try { await updateCall((u) => u.umzug!({ start: true, whenIdle })); return 'ok' } catch (e) {
    const m = errText(e)
    if (/Auftrag läuft/.test(m)) return 'busy'
    toast(m, 'error')
    return 'error'
  }
}
/** Welle 74: „Später“ - das Angebot steht danach nur noch in den Einstellungen. */
export async function installFestSpaeter(): Promise<void> {
  try { await updateCall((u) => u.umzug!({ start: false })) } catch { /* fragt eben noch einmal */ }
}

/** Welle 36: "Neueste wieder zulassen" (Festhalten aufheben, danach prueft der Main sofort). */
export async function unpinUpdate(): Promise<UpdateStatus | null> {
  const u = (getApi() as Partial<ReturnType<typeof getApi>>).updates
  if (!u?.unpin) { toast('Diese Forge-Version kennt das Festhalten noch nicht.', 'error'); return null }
  try { return await updateCall((x) => x.unpin!()) } catch (e) { toast(errText(e), 'error'); return null }
}

/** Welle 15 (App): gespeicherten Token an genau dieses verbundene Handy schicken (Einstellungen → Updates). */
export async function sendUpdateTokenToDevice(clientId: string): Promise<boolean> {
  const u = (getApi() as Partial<ReturnType<typeof getApi>>).updates
  if (!u?.sendToken) { toast('Diese Forge-Version kann den Token noch nicht an die App schicken.', 'error'); return false }
  try {
    const r = await u.sendToken({ clientId })
    toast(`Zugang für Updates an „${r.device}“ gesendet. Die App meldet, dass er angekommen ist, und sucht sofort.`, 'success')
    return true
  } catch (e) {
    toast(errText(e), 'error')
    return false
  }
}

/** Token speichern ('' = entfernen); danach prueft der Main sofort. */
export async function setUpdateToken(token: string): Promise<UpdateStatus | null> {
  try { return await updateCall((u) => u.setToken({ token })) } catch (e) { toast(errText(e), 'error'); return null }
}

// ===========================================================================
// Welle 18 (Paket B): Befehls-Palette, Tastenkuerzel-Uebersicht, Archiv, Loeschen mit "Rückgängig", Zoom, Darstellung
// ===========================================================================
export function openPalette(open: boolean): void { set({ paletteOpen: open }) }
export function openShortcutsHelp(open: boolean): void { set({ shortcutsOpen: open }) }

/** Einstellungen vom Hauptprozess (Stichwort vom Modell, Zoom per Tastatur/Mausrad): uebernehmen, Darstellung anwenden, Zoom melden. */
export function applySettingsFromMain(st: Settings): void {
  const before = clampZoom(state.settings.ui?.zoom ?? 1)
  set({ settings: st })
  applyLook(st.ui)
  const after = clampZoom(st.ui?.zoom ?? 1)
  if (after !== before) toast(`Zoom ${zoomPercent(after)}${after !== 1 ? ' – Strg 0 setzt auf 100 % zurück' : ''}`, 'info', { key: 'zoom' })
}

/** Zoom setzen (Einstellungen, Befehls-Palette). Der Hauptprozess wendet ihn an, merkt ihn sich (ui.zoom) und meldet ihn zurueck. */
export async function setZoom(factor: number): Promise<void> {
  const api = getApi().window
  if (!api.setZoom) { toast('Zoom gibt es in dieser Forge-Version noch nicht.', 'error'); return }
  try {
    const z = clampZoom(await api.setZoom(clampZoom(factor)))
    if (clampZoom(state.settings.ui.zoom ?? 1) !== z) applySettingsFromMain({ ...state.settings, ui: { ...state.settings.ui, zoom: z } })
  } catch (e) { toast(`Zoom fehlgeschlagen: ${errText(e)}`, 'error') }
}
/** Eine Zoom-Stufe groesser (1), kleiner (-1) oder zurueck auf 100 % (0). */
export function zoomBy(dir: 1 | -1 | 0): Promise<void> { return setZoom(stepZoom(state.settings.ui.zoom ?? 1, dir)) }

/** Kompakter Modus an/aus (sofort gespeichert). */
export async function toggleCompact(): Promise<void> {
  const on = !state.settings.ui.compact
  try {
    await saveSettings({ ...state.settings, ui: { ...state.settings.ui, compact: on } })
    toast(on ? 'Weniger Abstand: Es passt mehr auf den Bildschirm.' : 'Wieder normaler Abstand.', 'info', { key: 'compact' })
  } catch (e) { toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error') }
}

/** Archivieren bzw. aus dem Archiv holen (nur die Markierung; Inhalt und gelerntes Wissen bleiben unberuehrt). */
export async function setSessionArchived(sessionId: string, archived: boolean, o: { quiet?: boolean } = {}): Promise<boolean> {
  try {
    const sum = await getApi().sessions.setMeta({ sessionId, meta: { archived } })
    const got = sum.archived === true
    set((s) => ({
      sessions: s.sessions.map((x) => {
        if (x.id !== sessionId) return x
        const next: SessionSummary = { ...x, ...sum }
        if (!got) delete next.archived
        return next
      }),
      session: s.session?.id === sessionId ? { ...s.session, archived: got || undefined } : s.session
    }))
    if (got !== archived) { toast('Archivieren gibt es in dieser Forge-Version noch nicht.', 'error'); return false }
  } catch (e) {
    toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
  if (!o.quiet) {
    toast(archived ? 'Ins Archiv verschoben – zu finden ganz unten in der Seitenleiste unter „Archiv“.' : 'Aus dem Archiv geholt.', 'success',
      archived ? { action: { label: 'Rückgängig', run: () => void setSessionArchived(sessionId, false) }, ms: 6000, key: `archiv:${sessionId}` } : { key: `archiv:${sessionId}` })
  }
  return true
}

export const kurzTitel = (id: string): string => {
  const t = chatTitel(state.sessions.find((x) => x.id === id)?.title || (state.session?.id === id ? state.session.title : '')) // so, wie er links steht
  return t.length > 48 ? `${t.slice(0, 47)}…` : t
}
/**
 * Loeschen mit "Rückgängig": die Unterhaltung verschwindet sofort, der Hinweis bietet 10 s lang "Rückgängig" an. Danach liegt sie noch 30 Tage
 * unter „Gelöschte Chats zurückholen“ (components/GeloeschteChats.tsx), ohne diese Einstellung ist sie dann weg. Gelerntes Wissen bleibt immer erhalten. Alte Hauptprozesse ohne Papierkorb: sofort wie bisher.
 */
export async function trashSessionWithUndo(id: string, o: { quiet?: boolean; /** gerade gestoppt: warten, bis der Auftrag wirklich zu Ende ist */ gestoppt?: boolean } = {}): Promise<boolean> {
  const api = getApi().sessions
  if (!api.trash || !api.restore) {
    try { await deleteSession(id) } catch (e) { toast(`Löschen fehlgeschlagen: ${errText(e)}`, 'error'); return false }
    return true
  }
  const fragen = (): void => fragStoppen([id], () => void stoppeUndLoesche(id, { quiet: o.quiet }))
  if (!o.gestoppt && chatLaeuft(id)) { fragen(); return false }
  const short = kurzTitel(id)
  const wasOpen = state.session?.id === id
  for (let i = 0; ; i++) {
    try { await api.trash(id); break } catch (e) {
      const m = errText(e)
      if (m === CHAT_LAEUFT && o.gestoppt && i < 80) { await new Promise((r) => setTimeout(r, 125)); continue }
      if (m === CHAT_LAEUFT && !o.gestoppt) fragen()
      else toast(`Löschen fehlgeschlagen: ${m}`, 'error')
      return false
    }
  }
  set((s) => {
    const hist = s.navHistory.filter((h) => h !== id)
    const cur = !wasOpen && s.session ? hist.lastIndexOf(s.session.id) : -1
    return {
      sessions: s.sessions.filter((x) => x.id !== id), navHistory: hist, navIndex: cur >= 0 ? cur : hist.length - 1,
      ...(wasOpen ? { fokusFeld: s.fokusFeld + 1, session: null, activeRunId: null, ...LEER } : {})
    }
  })
  if (o.quiet) return true // mehrere auf einmal: EIN gemeinsamer Hinweis (state/chatliste.ts)
  meldeGeloescht([{ id, offen: wasOpen, titel: short }])
  return true
}
/** Chats, die der Hinweis „… gelöscht“ gerade zurueckholen kann. Kommt einer dazu, solange er steht, gilt „Rückgängig“ fuer alle zusammen
 *  (der Hauptprozess verlaengert die Frist der anderen mit, main/session-extras.ts). */
let geloescht: { hinweis: number; chats: { id: string; offen: boolean; titel: string }[] } = { hinweis: 0, chats: [] }
export function meldeGeloescht(neu: readonly { id: string; offen: boolean; titel?: string }[]): void {
  const noch = state.toasts.some((t) => t.id === geloescht.hinweis) ? geloescht.chats : []
  const chats = [...noch.filter((c) => !neu.some((n) => n.id === c.id)), ...neu.map((n) => ({ titel: '', ...n }))]
  const run = (): void => { void (async () => { for (const c of chats) await restoreTrashedSession(c.id, c.offen, { quiet: chats.length > 1 }) })() }
  const hinweis = toast(chats.length > 1 ? `${chats.length} Chats gelöscht` : `„${chats[0]!.titel}“ gelöscht.`, 'info', { action: { label: 'Rückgängig', run }, ms: TRASH_UNDO_MS, key: TRASH_KEY })
  geloescht = { hinweis, chats }
}

/** Laeuft (oder wartet) in diesem Chat ein Auftrag? */
export const chatLaeuft = (id: string): boolean => state.runs.some((r) => r.sessionId === id && (r.status === 'running' || r.status === 'queued'))
/** Loeschen, obwohl in diesen Chats noch ein Auftrag laeuft: Hinweis mit „Stoppen und löschen“ (dann erst passiert etwas). */
export function fragStoppen(ids: readonly string[], run: () => void): void {
  const text = ids.length > 1 ? `In ${ids.length} dieser Chats läuft noch ein Auftrag.` : state.session?.id === ids[0] ? CHAT_LAEUFT : `In „${kurzTitel(ids[0]!)}“ läuft noch ein Auftrag.`
  toast(text, 'info', { action: { label: 'Stoppen und löschen', run }, ms: TRASH_UNDO_MS, key: 'chat-laeuft' })
}
/** Auftrag stoppen, dann wie sonst loeschen (mit „Rückgängig“). Was noch wartete, steht danach als nicht zugestellt im Chat. */
export async function stoppeUndLoesche(id: string, o: { quiet?: boolean } = {}): Promise<boolean> {
  editStopping.add(id)
  wirdGeloescht.add(id)
  try {
    for (const q of state.queued[id] ?? []) {
      dequeue(id, q.id)
      nichtZugestellt(id, { text: q.text, at: q.at, ...(q.zitate ? { zitate: q.zitate } : {}), ...(q.attachments.length ? { dateien: q.attachments } : {}) })
    }
    for (const r of state.runs.filter((x) => x.sessionId === id && (x.status === 'running' || x.status === 'queued'))) await abortRun(r.runId)
    return await trashSessionWithUndo(id, { ...o, gestoppt: true })
  } catch (e) {
    toast(`Stoppen fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  } finally {
    editStopping.delete(id)
    wirdGeloescht.delete(id)
  }
}

/** "Rückgängig" nach dem Loeschen; reopen = war offen -> wieder oeffnen (wenn inzwischen keine andere offen ist). */
export async function restoreTrashedSession(id: string, reopen = false, o: { quiet?: boolean } = {}): Promise<boolean> {
  const api = getApi().sessions
  if (!api.restore) return false
  try { await api.restore(id) } catch (e) { toast(errText(e), 'error'); return false }
  await refreshSessions().catch(() => undefined)
  const e = await holeEntwurf(id) // Welle 83: nach einem Neustart kennt das Fenster den angefangenen Text dieses Chats noch nicht
  if (e) {
    if (e.text) set((st) => ({ drafts: { [id]: e.text!, ...st.drafts } }))
    setzeEntwuerfe({ [id]: e })
    setzeGemerkteAnhaenge({ [id]: e })
    setzeOffene({ [id]: e }, new Set())
  }
  if (reopen && !state.session) await openSession(id).catch(() => undefined)
  if (!o.quiet) toast('Chat wiederhergestellt.', 'success', { key: TRASH_KEY })
  return true
}

// ---------------------------------------------------------------------------
// Welle 18 C: Forge-Doktor, verwaister Modell-Server, Fortsetzen nach Absturz
// ---------------------------------------------------------------------------

/** Unterhaltungen, deren Hinweis "Weiter" von einem unterbrochenen Auftrag stammt (beim Schliessen auch im Main vergessen). */
const interruptedOffers = new Set<string>()

/** Text des Hinweises in der Unterhaltung. */
export function interruptedText(r: Pick<InterruptedRun, 'title' | 'reason'>): string {
  const what = r.title ? `der Auftrag „${r.title}“` : 'ein Auftrag'
  return r.reason === 'beendet'
    ? `Forge wurde geschlossen, während ${what} lief. Mit „Weitermachen“ setzt Forge ihn mit dem gespeicherten Verlauf fort.`
    : `Forge wurde unerwartet beendet (Absturz oder Stromausfall), während ${what} lief. Mit „Weitermachen“ setzt Forge ihn mit dem gespeicherten Verlauf fort.`
}

/** Beim Start: Auftraege, die beim letzten Beenden noch liefen -> Hinweis mit "Weiter" in ihrer Unterhaltung (Karte im Chat). */
export async function loadInterruptedRuns(): Promise<InterruptedRun[]> {
  const fn = getApi().runs.interrupted
  if (!fn) return []
  let list: InterruptedRun[] = []
  try { list = await fn() } catch { return [] } // alter Hauptprozess
  if (!list.length) return []
  set((st) => {
    const next = { ...st.continueOffer }
    for (const r of list) {
      if (next[r.sessionId]) continue
      next[r.sessionId] = { runId: r.runId, message: interruptedText(r) }
      interruptedOffers.add(r.sessionId)
    }
    return { continueOffer: next }
  })
  return list
}

/** Forge-Doktor oeffnen/schliessen (Menue ⋯, Befehls-Palette). */
export function openDoctor(open = true): void { set({ doctorOpen: open }) }

/** Verwaisten Modell-Server beenden (nach Rueckfrage in der Meldung bzw. im Doktor). true = beendet. */
export async function killOrphanServer(pid: number): Promise<boolean> {
  const fn = getApi().server.killOrphan
  if (!fn) { toast('Diese Forge-Version kann verwaiste Modell-Server noch nicht beenden.', 'error'); return false }
  try {
    const r = await fn({ pid })
    set({ serverStatus: r.status })
    toast(r.message, r.ok ? 'success' : 'error')
    return r.ok
  } catch (e) {
    toast(`Beenden fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

/** Welle 30 Punkt 2: "Prüfung pausieren und weiterarbeiten?" beantworten bzw. "Vorziehen" (Halter des GPU-Slots anhalten). */
export async function gpuYield(runId: string, pause: boolean, remember = false): Promise<boolean> {
  const f = getApi().runs.gpuYield
  if (!f) return false
  try {
    return await f({ runId, pause, ...(remember ? { remember: true } : {}) })
  } catch (e) {
    toast(`Nicht möglich: ${(e as Error).message}`, 'error')
    return false
  }
}
