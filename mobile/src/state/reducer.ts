// Reiner Reducer fuer Lauf-Ereignisse (Vorlage: src/renderer/src/state/store.ts, handleEvent).
// Keine Seiteneffekte: Der Store fuehrt die zurueckgegebenen "effects" aus (Neu laden, Warteschlange, Benachrichtigung).
import type {
  AskPrompt, ChatMessage, LoopGuardKind, MemoryPoint, Mode, PermissionPrompt, RunEndReason, RunEvent, RunSummary, RunTask, Session, SessionSummary,
  ServerStatus, ModelsInfo, UsageOverview
, PrueferState } from '../lib/types'
import type { ConnState } from '../lib/client'
import type { Verbindung } from './verbindung'
import type { AppUpdateStatus } from '../lib/updater'
import { sameUserMessage } from '../lib/harness'
import { applyDelivery } from '../lib/delivery'
import { mitWunsch, steerKennungen } from '../../../src/core/zwischen'
import { endStages } from '../lib/stages'
import { satzIst } from '../lib/stuecke'
import { withSessionTitle } from '../lib/sessions'
import { cleanModelTitle } from '../../../src/core/title-tag'
import { mitNachfrage } from '../../../src/core/title'
import { ohneVermerk } from '../../../src/core/prompts/harness-display'
import type { BgTaskInfo, InterruptedRun, MemoryRef, SteerAnzeige, StepExtra, TitleChanged, ToolCall, TuneDefaults } from '../lib/types'
import { closeMarks, nextWait, type WaitMark, type WaitState } from '../../../src/renderer/src/lib/waitphases'

export interface ToolMeta { status: 'running' | 'ok' | 'error' | 'denied'; output?: string; durationMs?: number; full?: string; extra?: StepExtra; /** seit wann der Schritt laeuft */ at?: number }
export interface LiveStep { name: string; path?: string }
export interface LoopNote { kind: LoopGuardKind; detail: string; at: number }
export interface SyntaxNote { path: string; ok: boolean; output: string; at: number }
export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success'; action?: { label: string; run: () => void } }
/** pair = noch kein PC bzw. „Anderen PC verbinden“ (dieselbe Startseite), sessions = Chats, bg = Hintergrund, mem = Gedaechtnis, set = Einstellungen. */
export type Screen = 'pair' | 'sessions' | 'chat' | 'bg' | 'mem' | 'set'

export interface State {
  screen: Screen
  conn: ConnState
  /** Welle 25: seit wann die Verbindung steht (Karte „Forge Pass“), null = nicht verbunden. */
  connectedAt: number | null
  pcName: string
  connError: string | null
  /** Welle 74: Verbindung fuer die Bildschirme (Zustand, gefundene PCs, Koppeln) - state/verbindung.ts. */
  verbindung: Verbindung
  /** true = die Chat-Liste ist die gemerkte vom letzten Mal (noch nicht vom PC bestaetigt). */
  sessionsGemerkt: boolean
  mock: boolean
  sessions: SessionSummary[]
  runs: RunSummary[]
  projects: string[]
  session: Session | null
  sessionLoading: boolean
  /** Welle 74: Chat, den der Benutzer geoeffnet hat, bevor der PC da war - er laedt, sobald die Verbindung steht. */
  wunschChat: string | null
  mode: Mode
  model: string
  activeRunId: string | null
  liveContent: string
  liveReasoning: string
  liveStep: LiveStep | null
  waitSince: number | null
  /** Welle 30: Phase der Wartezeile (GPU-Platz, Vorbereitung, Modell laedt, Server belegt, Einlesen) und Dauer je Phase. */
  waitProgress: WaitState | null
  waitMarks: WaitMark[]
  /** Welle 30: Wartezeile eines Laufs, dessen ID die App noch nicht kennt (run:start antwortet erst danach). */
  waitEarly: { runId: string; progress: WaitState | null; marks: WaitMark[] } | null
  toolMeta: Record<string, ToolMeta>
  permissions: PermissionPrompt[]
  /** Welle 21: offene Rueckfragen (ask_user) - Sheet mit Antwort-Auswahl, der Lauf wartet. */
  asks: AskPrompt[]
  tasks: Record<string, RunTask[]>
  /** Welle 13c: runId -> leichte Todo-Liste des Modells (set_tasks todo=true) statt Etappen. */
  todoRuns: Record<string, boolean>
  /** Etappen-Fix: runId -> Laufende (Etappen-Leiste zeigt kurz die Abschlusszeile und verschwindet dann). */
  tasksEnded: Record<string, number>
  /** Welle 13c: sessionId -> Lauf endete unvollstaendig bzw. brach ab - Karte mit "Weiter" (setzt die Aufgabe fort).
   *  Welle 18b: loop = wegen einer Schleife angehalten (Karte "Schleife erkannt": Weiter / Anders versuchen / Stopp). */
  continueOffer: Record<string, { runId: string; message: string; detail?: string; loop?: true }>
  notes: Record<string, string>
  loopNotes: Record<string, LoopNote[]>
  syntaxNotes: Record<string, SyntaxNote[]>
  queued: Record<string, string[]>
  /** Welle 14: runId -> Nachrichten an den laufenden Auftrag, die auf die naechste Runde warten (Steuern). */
  steering: Record<string, SteerNote[]>
  /** Welle 84: Chat -> Nachrichten, mit denen gerade sein naechster Auftrag beginnt (der vorige, von, endete vor ihnen). Die Blase bleibt stehen, bis sie im Verlauf sind. */
  folgt: Record<string, (SteerNote & { von: string })[]>
  /** Welle 91: je Chat die Zeile zum Zusammenfassen aus dieser App - laufend oder gerade beendet (src/core/kuerzung.ts). */
  kuerzend: Record<string, import('../../../src/core/kuerzung').Kuerzung>
  /** Welle 14: Plan -> "Ändern": Eingabefeld fokussieren (Zaehler, jede Erhoehung = einmal fokussieren). */
  composerFocus: number
  /** Welle 49: Text ins Eingabefeld stellen (Bearbeiten waehrend des Laufs); nonce = jede neue Einfuegung einmal. */
  composerInsert: { text: string; nonce: number } | null
  memory: MemoryPoint[]
  serverStatus: ServerStatus | null
  serverBusy: boolean
  keepAwake: boolean
  modelsInfo: ModelsInfo | null
  usage: UsageOverview | null
  toasts: Toast[]
  /** Welle 15: Auto-Update der App (unabhaengig von der Kopplung). */
  update: AppUpdateStatus | null
  /** Karte "Update Build N" (Bottom-Sheet) offen? */
  updateSheet: boolean
  /** Zaehler: Status-Bildschirm soll zur Karte "Updates" scrollen (Warnknopf "Update-Token"). */
  focusUpdates: number
  /** Welle 19: Stand des unabhaengigen Pruefers je Chat (Fortschritt, Frage, Vertrauensbericht). */
  pruefer: Record<string, PrueferState>
  /** Welle 46b: PC-Einstellungen fuer Profil/Aufwand (Standard, wenn der Chat nichts gewaehlt hat); null = noch nicht geladen. */
  tuneDefaults: TuneDefaults | null
  /** Welle 74: Auftraege, Befehle und Server im Hintergrund, ueber alle Chats (wie am PC). */
  hintergrund: BgTaskInfo[]
  /** Welle 74: was der laufende Auftrag aus dem Gedaechtnis mitbekommen hat (Zeile „Erinnert“). */
  erinnert: Record<string, { refs: MemoryRef[]; tokens?: number }>
  /** Welle 74: Einstellungen des PCs (geschwaerzt), fuer die Schalter in der App. null = noch nicht da. */
  pcSettings: Record<string, unknown> | null
  /** Zu welcher Verbindung (connectedAt) diese Einstellungen gehoeren: nach einer Luecke koennen sie veraltet sein. */
  pcSettingsSeit: number | null
}

export const initialState: State = {
  screen: 'pair', conn: 'idle', connectedAt: null, pcName: '', connError: null, mock: false,
  verbindung: { art: 'nie_gekoppelt', pc: '', pcId: '', zuletzt: null, weg: null, weitere: [], netz: null, versucht: [], gefunden: [], koppeln: null, fehler: null, hinweis: null }, sessionsGemerkt: false,
  sessions: [], runs: [], projects: [], session: null, sessionLoading: false, wunschChat: null,
  mode: 'auto', model: '', activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, waitSince: null,
  waitProgress: null, waitMarks: [], waitEarly: null,
  toolMeta: {}, permissions: [], asks: [], tasks: {}, todoRuns: {}, tasksEnded: {}, continueOffer: {}, notes: {}, loopNotes: {}, syntaxNotes: {}, queued: {}, steering: {}, folgt: {}, kuerzend: {}, composerFocus: 0, composerInsert: null,
  memory: [], serverStatus: null, serverBusy: false, keepAwake: false, modelsInfo: null, usage: null, toasts: [],
  update: null, updateSheet: false, focusUpdates: 0, pruefer: {}, tuneDefaults: null, hintergrund: [], erinnert: {}, pcSettings: null, pcSettingsSeit: null
}

export interface Effects {
  refreshSessions?: boolean
  reloadSession?: string
  flushQueue?: string
  notify?: { title: string; body: string; kind: 'done' | 'permission' | 'message'; sessionId?: string }
  toast?: { text: string; kind: Toast['kind'] }
}

export interface ReduceResult { patch: Partial<State>; effects: Effects }

/**
 * Sync-Fix PC/App: laufender Auftrag einer Sitzung - der LAUFENDE vor einem wartenden. Die Laufliste des PCs ist neueste zuerst;
 * vorher nahm die App einen wartenden (neueren) Auftrag als aktiv, zeigte dessen (leeren) Stand und stoppte mit „Stopp“ nur ihn,
 * waehrend am PC der eigentliche Auftrag weiterlief.
 */
export function liveRunFor(runs: readonly RunSummary[], sessionId: string): RunSummary | undefined {
  return runs.find((r) => r.sessionId === sessionId && r.status === 'running')
    ?? runs.filter((r) => r.sessionId === sessionId && r.status === 'queued').sort((a, b) => a.startedAt - b.startedAt)[0]
}

/** Nachricht anhaengen, Doppelte vermeiden (Tool-Ergebnis je callId einmal, eigene Nutzer-Nachricht kommt nochmals als Event). */
export function appendMessage(s: Session, msg: ChatMessage): Session {
  if (msg.role === 'tool' && msg.toolCallId && s.messages.some((m) => m.role === 'tool' && m.toolCallId === msg.toolCallId)) return s
  let i = s.messages.length - 1
  while (i >= 0 && s.messages[i]!.hidden) i-- // die versteckte Titel-Nachfrage kann sich hinter die eben gesendete Nachricht schieben
  const last = s.messages[i]
  const davor = (): ChatMessage[] => s.messages.filter((_, k) => k !== i)
  // Eigene Nachricht kommt vom Agenten nochmals - ggf. mit unsichtbarem Harness-Block/Anhaengen: dann ersetzt sie die lokale
  if (msg.role === 'user' && !msg.hidden && last?.role === 'user' && sameUserMessage(last.content, msg.content)) {
    // Welle 24: gespeicherte Fassung (runId, createdAt, delivery wie am PC) uebernehmen - die Lesebestaetigung findet sie so
    if (last.content === msg.content) return msg.runId && !last.runId ? { ...s, messages: [...davor(), msg], updatedAt: Date.now() } : s
    return { ...s, messages: [...davor(), msg], updatedAt: Date.now() }
  }
  return { ...s, messages: [...s.messages, msg], updatedAt: Date.now() }
}

function withoutKey<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const next = { ...rec }
  delete next[key]
  return next
}

function runTitle(s: State, runId: string): string {
  const r = s.runs.find((x) => x.runId === runId)
  return r?.title || s.session?.title || 'Auftrag'
}

/** Mitteilung zu einer Erlaubnis: dieselben Worte wie auf der Karte im Chat. */
const darfForge = (call: Pick<ToolCall, 'name' | 'arguments'>): { title: string; body: string } => ({ title: 'Darf Forge das?', body: satzIst(call).replace(/`/g, '') })
export interface Verpasst { id: string; title: string; body: string; sessionId?: string; kind: 'done' | 'permission' }
/**
 * Welle 74: Was geschah, waehrend die Verbindung weg war (Stand vorher gegen Stand vom PC): beendete Auftraege, neue Freigaben und
 * Rueckfragen. Die Ereignisse dazu kamen nie an - ohne das gaebe es keine Meldung.
 */
export function verpasst(vorher: State, snap: { runs?: RunSummary[]; permissions?: PermissionPrompt[]; asks?: AskPrompt[] }): Verpasst[] {
  const lebt = (r: RunSummary): boolean => r.status === 'running' || r.status === 'queued'
  const jetzt = snap.runs ?? []
  const chat = (runId: string): string | undefined => (jetzt.find((r) => r.runId === runId) ?? vorher.runs.find((r) => r.runId === runId))?.sessionId
  const fertig = vorher.runs.filter(lebt).flatMap((alt): Verpasst[] => {
    const neu = jetzt.find((r) => r.runId === alt.runId)
    if (neu && lebt(neu)) return []
    const title = !neu ? 'Auftrag läuft nicht mehr' : neu.status === 'success' ? 'Auftrag fertig' : neu.status === 'aborted' ? 'Auftrag angehalten'
      : neu.status === 'error' ? 'Auftrag mit Fehler beendet' : `Auftrag beendet – ${runEndToast(neu.endReason)}`
    return [{ id: `lauf:${alt.runId}`, title, body: neu?.title || alt.title || 'Auftrag', sessionId: alt.sessionId, kind: 'done' }]
  })
  const frei = (snap.permissions ?? []).filter((p) => !vorher.permissions.some((q) => q.runId === p.runId && q.call.id === p.call.id))
    .map((p): Verpasst => ({ id: `frei:${p.runId}:${p.call.id}`, ...darfForge(p.call), sessionId: chat(p.runId), kind: 'permission' }))
  const fragen = (snap.asks ?? []).filter((p) => !vorher.asks.some((q) => q.askId === p.askId))
    .map((p): Verpasst => ({ id: `frage:${p.askId}`, title: 'Forge hat eine Frage', body: p.questions[0] ? `${p.questions[0].header}: ${p.questions[0].question}` : 'Der Auftrag wartet auf dich.', sessionId: chat(p.runId), kind: 'permission' }))
  return [...fertig, ...frei, ...fragen]
}

/** Welle 84 (SteerAnzeige): zwischen = Forge antwortet gleich darauf, die Nachricht gehoert als Blase in den Chat; at, attachments, images dazu. */
export interface SteerNote extends SteerAnzeige { id: string; text: string }
export const steerNote = (e: SteerNote): SteerNote => ({ id: e.id, text: e.text, ...(e.zwischen ? { zwischen: true, ...(e.at ? { at: e.at } : {}), ...(e.attachments ? { attachments: e.attachments } : {}), ...(e.images ? { images: e.images } : {}) } : {}) })
/** Welle 14: Steuer-Nachricht eines Laufs hinzufuegen (pending) bzw. entfernen (eingespeist/Folgeauftrag/Laufende). */
export function withSteer(st: State['steering'], runId: string, add?: SteerNote, removeId?: string): State['steering'] {
  const cur = st[runId] ?? []
  // Welle 49: dieselbe id noch einmal = Text bearbeitet (ersetzen, Reihenfolge bleibt)
  const at = add ? cur.find((x) => x.id === add.id) : undefined
  const next = add ? (at ? (at.text === add.text && (!add.zwischen || at.zwischen) ? cur : cur.map((x) => (x.id === add.id ? { ...x, ...add } : x))) : [...cur, add]) : removeId ? cur.filter((x) => x.id !== removeId) : []
  if (next === cur) return st
  const out = { ...st }
  if (next.length) out[runId] = next
  else delete out[runId]
  return out
}

/** Welle 84: sie stehen im Verlauf (oder wurden verworfen). */
const ohneFolge = (s: Pick<State, 'folgt'>, ids: readonly string[]): Partial<State> => {
  const l = Object.entries(s.folgt)
  return l.some(([, x]) => x.some((n) => ids.includes(n.id))) ? { folgt: Object.fromEntries(l.map(([k, x]) => [k, x.filter((n) => !ids.includes(n.id))] as const).filter(([, x]) => x.length)) } : {}
}
/** Welle 84: Ein Auftrag dieses Chats ist zu Ende. Was er nicht mehr lesen konnte, beginnt gleich den naechsten; stand noch etwas von vorher aus,
 *  kam der nicht zustande (die eigenen meldet der Store als nicht zugestellt). */
function folgeNachEnde(s: State, e: Extract<RunEvent, { type: 'done' | 'error' }>, chat: string | undefined): Partial<State> {
  if (!chat) return {}
  const neu = e.type === 'done' && e.status === 'aborted' ? [] : (s.steering[e.runId] ?? []).filter((n) => n.zwischen).map((n) => ({ ...n, von: e.runId }))
  const vorher = s.folgt[chat] ?? []
  const l = [...vorher.filter((n) => n.von === e.runId), ...neu]
  return neu.length || l.length < vorher.length ? { folgt: l.length ? { ...s.folgt, [chat]: l } : withoutKey(s.folgt, chat) } : {}
}

/** Welle 46b: Modell-Titel (bereinigt wie am PC) in Sitzungsliste und offenen Chat uebernehmen - nie bei umbenannten Chats. */
export function modelTitlePatch(s: Pick<State, 'sessions' | 'session'>, e: { title: string }, sessionId: string | undefined): Partial<State> {
  const title = cleanModelTitle(e.title ?? '')
  if (!sessionId || !title) return {}
  const entry = s.sessions.find((x) => x.id === sessionId)
  const manual = entry?.titleManual || (s.session?.id === sessionId && s.session.titleManual)
  if (manual) return {}
  const patch: Partial<State> = {}
  const list = withSessionTitle(s.sessions, sessionId, title)
  if (list !== s.sessions) patch.sessions = list
  if (s.session?.id === sessionId && s.session.title !== title) patch.session = { ...s.session, title }
  return patch
}

/** Welle 74: Titel gewechselt (von Forge oder umbenannt, am PC oder hier) - Liste und offener Chat im selben Schritt. */
export function titleChangedPatch(s: Pick<State, 'sessions' | 'session'>, e: TitleChanged): Partial<State> {
  const hand = { titleManual: e.by === 'user' || undefined } // „Titel neu finden“ macht auch einen eigenen Namen wieder zu einem von Forge
  return {
    sessions: s.sessions.map((x) => (x.id === e.sessionId ? { ...x, title: e.to, ...hand } : x)),
    ...(s.session?.id === e.sessionId ? { session: { ...s.session, title: e.to, ...hand } } : {})
  }
}

/** Welle 65: Kurze Vorschau fuer echte Modell-Antworten/Zwischenmeldungen (ohne reine ## Fertig-Meldung, die done schon meldet). */
export function assistantNotifyPreview(content: string): string {
  const clean = ohneVermerk(content)
    .replace(/<titel>[\s\S]*?<\/titel>/gi, '')
    .replace(/```[\s\S]*?```/g, '[Code]')
    .replace(/[#*_`>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  if (/^\[Harness\]/i.test(clean)) return ''
  if (/^Fertig\b/i.test(clean) && /Geändert:|Prüfbefehl:/i.test(clean)) return ''
  return clean.length > 140 ? clean.slice(0, 139) + '…' : clean
}

export function reduceEvent(s: State, e: RunEvent, now = Date.now()): ReduceResult {
  const effects: Effects = {}
  const run = s.runs.find((r) => r.runId === e.runId)
  const belongsHere = e.runId === s.activeRunId || !!(run && s.session && run.sessionId === s.session.id)

  // Welle 30: Wartezeile in Phasen (auch vor der Lauf-ID: der PC meldet "Wartet auf …" direkt beim Start)
  if (e.type === 'wait_progress') {
    if (e.runId === s.activeRunId) {
      const n = nextWait({ progress: s.waitProgress, marks: s.waitMarks }, e, now)
      return { patch: { waitProgress: n.progress, waitMarks: n.marks }, effects }
    }
    if (s.activeRunId === null && (!run || belongsHere)) {
      const prev = s.waitEarly?.runId === e.runId ? s.waitEarly : { runId: e.runId, progress: null, marks: [] }
      return { patch: { waitEarly: { runId: e.runId, ...nextWait(prev, e, now) } }, effects }
    }
    return { patch: {}, effects }
  }
  // Welle 74: Antwort unterbrochen (der Chat vorne am PC hat Vorrang) - sie beginnt spaeter noch einmal
  if (e.type === 'round_restart') return { patch: e.runId === s.activeRunId ? { liveContent: '', liveReasoning: '', liveStep: null } : {}, effects }
  // Welle 74: verschobener Befehl ist fertig - Ergebnis hinten am Chat (unsichtbar, haelt die Nachrichten-Nummern gleich)
  if (e.type === 'note') return { patch: s.session?.id === e.sessionId ? { session: { ...s.session, messages: [...s.session.messages, e.message] } } : {}, effects }
  // Welle 14: Steuern waehrend des Laufs - wartende Nachrichten je Lauf
  if (e.type === 'steer') {
    if (e.state === 'deferred' && belongsHere && !e.zwischen) effects.toast = { text: 'Der Auftrag endete vor deiner Nachricht – sie geht als neuer Auftrag raus.', kind: 'info' }
    return { patch: { steering: e.state === 'pending' ? withSteer(s.steering, e.runId, steerNote(e)) : withSteer(s.steering, e.runId, undefined, e.id), ...(e.state === 'pending' || (e.state === 'deferred' && e.zwischen) ? {} : ohneFolge(s, [e.id])) }, effects }
  }
  // Welle 84: neuer Stand eines Wunsches („Erledigt: …“) an der Antwort, zu der er gehoert
  if (e.type === 'wunsch') {
    const m = s.session ? mitWunsch(s.session.messages, e) : null
    return { patch: m && m !== s.session!.messages ? { session: { ...s.session!, messages: m } } : {}, effects }
  }
  const steerDone = e.type === 'done' || (e.type === 'error' && e.fatal) ? { ...(s.steering[e.runId] ? { steering: withSteer(s.steering, e.runId) } : {}), ...folgeNachEnde(s, e, run?.sessionId ?? (belongsHere ? s.session?.id : undefined)) } : {}
  const da = e.type === 'message' && e.message.role === 'user' && e.message.steerId ? ohneFolge(s, steerKennungen(e.message)) : {}
  // Welle 15 Punkt 8: die Modell-ID fehlt auf dem PC-Server - der Lauf nutzt das vorhandene Modell (Hinweis wie am PC)
  if (e.type === 'model_fallback') {
    effects.toast = { text: e.text, kind: 'info' }
    return { patch: belongsHere ? { model: e.used, ...(s.session ? { session: { ...s.session, model: e.used } } : {}) } : {}, effects }
  }

  // Welle 74: versteckte Titel-Nachfrage - unsichtbar anhaengen, damit Stellen im Verlauf wie am PC zaehlen
  if (e.type === 'title_exchange') return { patch: s.session && s.session.id === e.sessionId ? { session: { ...s.session, messages: mitNachfrage(s.session.messages, e.messages) } } : {}, effects }
  // Nur noch fuer aeltere PC-Versionen (seit Welle 74 meldet der PC jeden Wechsel als session:title).
  // Welle 46b: Titel vom Modell (erste Antwort) sofort in Liste und Chat-Kopf - dort laeuft der Titel-Effekt (components/Titel.tsx) (automatischer Titel ->
  // anderer automatischer Titel). Umbenannte Chats bleiben (wie applyModelTitle am PC); sessions:changed bestaetigt danach.
  if (e.type === 'model_title') return { patch: modelTitlePatch(s, e, run?.sessionId ?? (belongsHere ? s.session?.id : undefined)), effects }

  const eventSid = run?.sessionId ?? (belongsHere ? s.session?.id : undefined)

  // Freigaben gelten global (auch fuer Laeufe anderer Sitzungen) - Benachrichtigung, falls die App im Hintergrund ist.
  if (e.type === 'permission_request') {
    if (s.permissions.some((p) => p.runId === e.runId && p.call.id === e.call.id)) return { patch: {}, effects }
    effects.notify = { ...darfForge(e.call), kind: 'permission', sessionId: eventSid }
    return { patch: { permissions: [...s.permissions, { runId: e.runId, call: e.call, ...(e.why ? { why: e.why } : {}) }] }, effects }
  }
  // Welle 21: Rueckfrage (ask_user) - gilt global wie Freigaben, Push-Benachrichtigung, falls die App im Hintergrund ist
  if (e.type === 'ask_user') {
    if (s.asks.some((p) => p.runId === e.runId && p.askId === e.askId)) return { patch: {}, effects }
    const q = e.questions[0]
    effects.notify = { title: 'Forge hat eine Frage', body: q ? `${q.header}: ${q.question}` : runTitle(s, e.runId), kind: 'permission', sessionId: eventSid }
    return { patch: { asks: [...s.asks, { runId: e.runId, askId: e.askId, questions: e.questions }] }, effects }
  }
  const asksDone = (e.type === 'done' || (e.type === 'error' && e.fatal)) && s.asks.some((p) => p.runId === e.runId) ? { asks: s.asks.filter((p) => p.runId !== e.runId) } : {}
  // Etappen-Fix: Laufende schliesst die Etappen ab (auch fuer Laeufe anderer Sitzungen) - die Leiste bleibt nicht ewig stehen
  const stagesDone = e.type === 'done' || (e.type === 'error' && e.fatal) ? endStages(s, e.runId, now) : {}
  if (e.type === 'done') {
    effects.notify = {
      title: e.status === 'success' ? 'Auftrag fertig' : e.status === 'aborted' ? 'Auftrag angehalten' : `Auftrag beendet – ${runEndToast(e.reason)}`,
      body: runTitle(s, e.runId), kind: 'done', sessionId: eventSid
    }
  }
  // Welle 65: Modell schreibt dem Benutzer echten Text (z. B. Antwort auf Zwischenfrage / Handlungsaufforderung) -> Push!
  if (e.type === 'message' && e.message.role === 'assistant') {
    const preview = assistantNotifyPreview(e.message.content ?? '')
    if (preview) {
      effects.notify = { title: `Forge (${runTitle(s, e.runId)})`, body: preview, kind: 'message', sessionId: eventSid }
    }
  }
  // Welle 13c: "Weiter" anbieten (Lauf unvollstaendig mit Grund bzw. Antwort brach nach dem Einlesen ab) - je Sitzung des Laufs
  const offerSid = run?.sessionId ?? (belongsHere ? s.session?.id : undefined)
  const offer = offerSid && ((e.type === 'done' && e.status === 'incomplete' && e.canContinue) || (e.type === 'error' && e.fatal && e.canContinue))
    ? { continueOffer: { ...s.continueOffer, [offerSid]: { runId: e.runId, message: e.type === 'done' ? runEndToast(e.reason) : e.message, ...(e.type === 'error' && e.detail ? { detail: e.detail } : {}), ...(e.type === 'done' && e.reason === 'loop' ? { loop: true as const } : {}) } } }
    // Pruefung 13c: jedes andere Laufende derselben Sitzung (z. B. am PC fortgesetzt und fertig) nimmt ein altes Angebot zurueck
    : offerSid && e.type === 'done' && s.continueOffer[offerSid] ? { continueOffer: withoutKey(s.continueOffer, offerSid) } : {}
  if (!belongsHere) {
    if (e.type === 'done' || (e.type === 'error' && e.fatal)) effects.refreshSessions = true
    if (e.type === 'done') return { patch: { permissions: s.permissions.filter((p) => p.runId !== e.runId), ...offer, ...steerDone, ...asksDone, ...stagesDone }, effects }
    if (e.type === 'error' && e.fatal) return { patch: { ...offer, ...steerDone, ...asksDone, ...stagesDone }, effects }
    if (e.type === 'tasks') return { patch: { tasks: { ...s.tasks, [e.runId]: e.tasks }, todoRuns: { ...s.todoRuns, [e.runId]: !!e.todo } }, effects }
    if (e.type === 'notes') return { patch: { notes: { ...s.notes, [e.runId]: e.text } }, effects }
    return { patch: da, effects }
  }

  switch (e.type) {
    case 'token': {
      const patch: Partial<State> = { waitSince: null, waitProgress: null, ...(s.waitMarks.some((m) => m.end === undefined) ? { waitMarks: closeMarks(s.waitMarks, now) } : {}) }
      if (e.channel === 'content') patch.liveContent = s.liveContent + e.text
      else patch.liveReasoning = s.liveReasoning + e.text
      if (!s.activeRunId) patch.activeRunId = e.runId
      return { patch, effects }
    }
    case 'message': {
      const patch: Partial<State> = { ...da }
      // Welle 75: auch eine eingespeiste Nachricht raeumt weg, was die unterbrochene Runde gerade schrieb
      if (e.message.role !== 'tool') { patch.liveContent = ''; patch.liveReasoning = ''; patch.liveStep = null }
      if (e.message.role === 'user') patch.waitSince = now
      if (s.session) patch.session = appendMessage(s.session, e.message)
      return { patch, effects }
    }
    case 'tool_call':
      return { patch: { waitSince: null, waitProgress: null, toolMeta: { ...s.toolMeta, [e.call.id]: { status: 'running', at: now } } }, effects }
    case 'tool_result': {
      const denied = /vom Benutzer abgelehnt/i.test(e.output)
      const patch: Partial<State> = {
        toolMeta: { ...s.toolMeta, [e.callId]: { status: denied ? 'denied' : e.ok ? 'ok' : 'error', output: e.output, durationMs: e.durationMs, ...(e.full ? { full: e.full } : {}), ...(e.extra ? { extra: e.extra } : {}) } },
        waitSince: now, waitMarks: []
      }
      if (s.session) patch.session = appendMessage(s.session, { role: 'tool', content: e.output, toolCallId: e.callId, toolName: e.name, ok: e.ok, createdAt: now, ...(e.durationMs ? { ms: e.durationMs } : {}), ...(e.extra ? { extra: e.extra } : {}) })
      return { patch, effects }
    }
    case 'context_stats':
      return { patch: s.session ? { session: { ...s.session, stats: e.stats } } : {}, effects }
    case 'verify_result':
      // Welle 74: Geprueft wird still. Zu sehen ist es als Schritt und in der Endzeile, nie als Hinweisfenster. Den Pruefbefehl findet Forge
      // am PC selbst; die App fragt nie danach (DESIGN.md "Prüfbefehl findet Forge selbst, ohne zu fragen").
      return { patch: {}, effects }
    case 'delivery': {
      // Welle 24: Lesebestaetigung (gelesen / nicht zugestellt) der Benutzer-Nachricht dieses Laufs
      if (!s.session) return { patch: {}, effects }
      const messages = applyDelivery(s.session.messages, e)
      return { patch: messages === s.session.messages ? {} : { session: { ...s.session, messages } }, effects }
    }
    case 'error':
      // sonst steht der Satz schon in der Karte „Noch nicht fertig“ bzw. (neuer Versuch) mit demselben Grund in der Zeile, die gerade wartet
      if (!(e.fatal && e.canContinue) && !(!e.fatal && e.detail && e.runId === s.activeRunId && s.waitProgress?.phase === 'retry' && s.waitProgress.detail === e.detail)) effects.toast = { text: e.message, kind: e.hinweis ? 'info' : 'error' } // hinweis: nur ein Zwischenstand
      if (e.fatal) {
        if (s.session) effects.flushQueue = s.session.id
        // Welle 24: Fehlstart vor dem Agenten - die lokale, noch "gesendete" Nachricht kam nie an
        const failed = s.session ? markFailed(s.session) : null
        return { patch: { activeRunId: null, liveStep: null, waitSince: null, waitProgress: null, waitMarks: [], ...(failed ? { session: failed } : {}), ...offer, ...steerDone, ...asksDone, ...stagesDone }, effects }
      }
      return { patch: {}, effects }
    case 'done': {
      let session = s.session
      if (session && s.liveContent.trim() && !session.messages.some((m) => m.role === 'assistant' && m.content === s.liveContent)) {
        session = appendMessage(session, { role: 'assistant', content: s.liveContent, reasoning: s.liveReasoning || undefined, createdAt: now })
      }
      if (e.status === 'aborted') effects.toast = { text: 'Angehalten', kind: 'info' }
      else if (e.status === 'incomplete' && !e.canContinue) effects.toast = { text: runEndToast(e.reason), kind: 'error' } // Welle 13c: je Endgrund
      if (session) { effects.reloadSession = session.id; if (e.status !== 'aborted') effects.flushQueue = session.id } // Welle 79: Wer anhält, will anhalten - Eingereihtes bleibt stehen
      effects.refreshSessions = true
      return {
        patch: {
          session, activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, waitSince: null, waitProgress: null, waitMarks: [], toolMeta: {},
          permissions: s.permissions.filter((p) => p.runId !== e.runId),
          ...stagesDone,
          ...offer,
          ...steerDone,
          ...asksDone
        },
        effects
      }
    }
    case 'tool_pending': {
      if (e.runId !== s.activeRunId) return { patch: {}, effects }
      const cur = s.liveStep
      if (cur && cur.name === e.name && cur.path === e.path) return { patch: {}, effects }
      return { patch: { liveStep: { name: e.name, path: e.path } }, effects }
    }
    case 'tasks':
      return { patch: { tasks: { ...s.tasks, [e.runId]: e.tasks }, todoRuns: { ...s.todoRuns, [e.runId]: !!e.todo } }, effects }
    case 'notes':
      return { patch: { notes: { ...s.notes, [e.runId]: e.text } }, effects }
    case 'loop_guard':
      return { patch: { loopNotes: { ...s.loopNotes, [e.runId]: [...(s.loopNotes[e.runId] ?? []), { kind: e.kind, detail: e.detail, at: now }].slice(-20) } }, effects }
    case 'syntax_check':
      return { patch: { syntaxNotes: { ...s.syntaxNotes, [e.runId]: [...(s.syntaxNotes[e.runId] ?? []), { path: e.path, ok: e.ok, output: e.output, at: now }].slice(-30) } }, effects }
    case 'memory_applied':
    {
      // Welle 85: je gelesenem Eintrag ein Ereignis - mehrere in einem Auftrag sammeln sich (jeder Eintrag einmal)
      if (!e.points.length) return { patch: {}, effects }
      const bisher = s.erinnert[e.runId]
      const refs = [...(bisher?.refs ?? []), ...e.points.filter((p) => !bisher?.refs.some((b) => b.id === p.id)).map((p) => ({ id: p.id, title: p.title }))]
      const tokens = (bisher?.tokens ?? 0) + (e.tokens ?? 0)
      return { patch: { erinnert: { ...s.erinnert, [e.runId]: { refs, ...(tokens ? { tokens } : {}) } } }, effects }
    }
    case 'memory':
      return { patch: { memory: [e.point, ...s.memory.filter((p) => p.id !== e.point.id)] }, effects }
    default:
      return { patch: {}, effects }
  }
}

/** Welle 21: Rueckfrage beantwortet (anderes Geraet) bzw. Lauf gestoppt. */
export function reduceAskResolved(s: State, p: { runId: string; askId: string }): Partial<State> {
  return { asks: s.asks.filter((x) => !(x.runId === p.runId && x.askId === p.askId)) }
}

/** Freigabe wurde auf einem anderen Geraet beantwortet. */
export function reducePermissionResolved(s: State, p: { runId: string; callId: string }): Partial<State> {
  return { permissions: s.permissions.filter((x) => !(x.runId === p.runId && x.call.id === p.callId)) }
}

export function summarizeArgs(a: Record<string, unknown> | undefined): string {
  if (!a) return ''
  const v = a.path ?? a.command ?? a.query ?? a.url ?? a.pattern
  if (typeof v === 'string') {
    // Welle 26: mehrzeilige Befehle (Heredoc) als erste Zeile + „(+N Zeilen)“ - der Code selbst steht im Block darunter (CodeLive)
    const nl = v.indexOf('\n')
    const first = nl < 0 ? v : v.slice(0, nl).trimEnd()
    const head = first.length > 80 ? first.slice(0, 77) + '…' : first
    if (nl < 0) return head
    const more = v.replace(/\n$/, '').split('\n').length - 1
    return more > 0 ? `${head} (+${more} ${more === 1 ? 'Zeile' : 'Zeilen'})` : head
  }
  const j = JSON.stringify(a)
  return j.length > 80 ? j.slice(0, 77) + '…' : j
}

/** Text der Hinweiszeile je Waechter-Art (Vorlage: src/renderer/src/components/TaskList.tsx, loopNoteText). */
export function loopNoteText(kind: LoopGuardKind, detail: string): string {
  if (kind === 'critic') return `Kritiker-Runde${detail ? `: ${detail}` : ''}`
  if (kind === 'test_guard') return `Test-Wächter: Abschluss abgelehnt${detail ? ` – ${detail}` : ''}`
  if (kind === 'repro') return `Erst reproduzieren: ${detail || 'rot→grün-Nachweis fehlt'}`
  if (kind === 'effort') return `Denkweise: ${detail || 'Denkaufwand angepasst'}`
  if (kind === 'reflection') return `Reflexion: ${detail || 'erst Hypothese/Beleg/Änderung'}`
  if (kind === 'tiered') return `Gestufte Prüfung: ${detail || 'Schnellstufen ausgeführt'}`
  if (kind === 'known_fix') return `Diese Meldung gab es hier schon${detail ? `: ${detail}` : ''}`
  if (kind === 'hypothesis') return `Schleifen-Wächter: gleiche Hypothese wie vorher – Ansatz wechseln${detail ? ` („${detail}“)` : ''}`
  // Welle 13c
  if (kind === 'nudge') return `Kein Tool-Call: Hinweis an das Modell${detail ? ` – ${detail}` : ''}`
  if (kind === 'todo') return `Offene Punkte: Abschluss abgelehnt${detail ? ` – ${detail}` : ''}`
  // Welle 14 Teil 2: am PC nur ein Teil der Aenderungsbloecke angenommen
  // Welle 17: Kompilier-Riegel beim Abschluss (Syntaxpruefung/abhaengige Dateien/Abschluss-Build)
  if (kind === 'compile') return `Kompilier-Riegel: ${detail || 'Abschluss abgelehnt'}`
  if (kind === 'partial') return `Teilweise übernommen${detail ? `: ${detail}` : ''}`
  // Welle 18b: Schleifen-Bremse (fast derselbe fehlgeschlagene Schritt bzw. derselbe Gedankensatz ohne Fortschritt)
  if (kind === 'loop') return `Schleifen-Bremse: ${detail || 'fast derselbe fehlgeschlagene Schritt'}`
  const what = kind === 'reread' ? 'erneutes Lesen abgefangen' : 'Lese-Budget erreicht, Modell soll jetzt schreiben'
  return `Schleifen-Wächter: ${what}${detail ? ` – ${detail}` : ''}`
}

/** Welle 24: juengste Nachricht mit Status ist noch "gesendet" -> "nicht zugestellt" (Lauf-Start fehlgeschlagen). null = nichts zu tun.
 *  createdAt = genau diese Nachricht (Start-Aufruf scheiterte). */
export function markFailed(session: Session, createdAt?: number): Session | null {
  let i = -1
  for (let k = session.messages.length - 1; k >= 0; k--) {
    const m = session.messages[k]
    if (m.role === 'user' && (createdAt !== undefined ? m.createdAt === createdAt : m.delivery !== undefined)) { i = k; break }
  }
  if (i < 0 || session.messages[i].delivery !== 'sent') return null
  const messages = session.messages.slice()
  messages[i] = { ...messages[i], delivery: 'failed' }
  return { ...session, messages }
}

type Offer = State['continueOffer'][string]
/**
 * Welle 24: Karte "Weiter" aus der Laufliste - die App hat das Laufende oft verpasst (im Hintergrund, Verbindung weg), am PC
 * steht es in RunSummary (endReason/canContinue). Je Chat zaehlt nur der juengste Lauf; dismissed = schon geschlossene/fortgesetzte
 * Laeufe. Bestehende Angebote bleiben. Gibt das unveraenderte Objekt zurueck, wenn nichts dazukommt.
 */
export function offersFromRuns(runs: readonly RunSummary[], current: State['continueOffer'], dismissed: ReadonlySet<string>): State['continueOffer'] {
  const latest = new Map<string, RunSummary>()
  for (const r of runs) {
    const cur = latest.get(r.sessionId)
    if (!cur || r.startedAt > cur.startedAt) latest.set(r.sessionId, r)
  }
  let next = current
  for (const [sid, r] of latest) {
    if (current[sid] || dismissed.has(r.runId) || !r.canContinue || (r.status !== 'incomplete' && r.status !== 'error')) continue
    const offer: Offer = {
      runId: r.runId,
      message: r.status === 'incomplete' ? runEndToast(r.endReason) : r.endMessage || 'Die Antwort brach ab – mit „Weitermachen“ setzt Forge die Aufgabe fort.',
      ...(r.status === 'error' && r.endDetail ? { detail: r.endDetail } : {}),
      ...(r.endReason === 'loop' ? { loop: true as const } : {})
    }
    next = { ...next, [sid]: offer }
  }
  return next
}

/** Welle 24: Auftraege, die beim letzten Beenden von Forge noch liefen -> Karte "Weiter" (wie am PC, Text wie dort). */
export function interruptedText(r: Pick<InterruptedRun, 'title' | 'reason'>): string {
  const what = r.title ? `der Auftrag „${r.title}“` : 'ein Auftrag'
  return r.reason === 'beendet'
    ? `Forge wurde geschlossen, während ${what} lief. Mit „Weitermachen“ setzt Forge ihn mit dem gespeicherten Verlauf fort.`
    : `Forge wurde unerwartet beendet (Absturz oder Stromausfall), während ${what} lief. Mit „Weitermachen“ setzt Forge ihn mit dem gespeicherten Verlauf fort.`
}
export function offersFromInterrupted(list: readonly InterruptedRun[], current: State['continueOffer'], dismissed: ReadonlySet<string>): State['continueOffer'] {
  let next = current
  for (const r of list) {
    if (next[r.sessionId] || dismissed.has(r.runId)) continue
    next = { ...next, [r.sessionId]: { runId: r.runId, message: interruptedText(r) } }
  }
  return next
}

/** Welle 13c: Toast-Text je Endgrund eines unvollstaendigen Laufs (Vorlage: src/core/run-end.ts). */
export const RUN_END_TOASTS: Record<RunEndReason, string> = {
  round_limit: 'Forge hat sehr viele Schritte gebraucht und angehalten.',
  token_limit: 'Die Antwort war mehrmals zu lang und wurde abgeschnitten. Mehr erlauben: Einstellungen → Modell → Längste Antwort.',
  verify_red: 'Die Prüfung ist noch nicht grün.',
  guard: 'Es wurden Tests gelöscht, übersprungen oder abgeschwächt. Darum gilt der Auftrag nicht als fertig.',
  open_todos: 'Es sind noch Punkte offen.',
  no_answer: 'Das Modell hat keine brauchbare Antwort geliefert.',
  tools_refused: 'Das Modell wollte Werkzeuge benutzen, obwohl eines deiner Stichwörter sie für diesen Auftrag sperrt.',
  stage_failed: 'Eine Etappe wurde nicht fertig.',
  compile_red: 'Der Code lässt sich noch nicht bauen.',
  loop: 'Mehrmals kam fast dasselbe, ohne Fortschritt.' // Welle 18b: Schritt, Welle 78: auch Text
}
export function runEndToast(reason: RunEndReason | undefined): string {
  return reason ? RUN_END_TOASTS[reason] : 'Auftrag beendet, aber die Prüfung war nicht grün.'
}

/** Farbe/Symbol der Hinweiszeile: Qualitaets-Tor und Denkweise sind Info, echte Schleifen-Eingriffe Warnung. */
export function loopNoteTone(kind: LoopGuardKind): 'info' | 'warn' {
  return kind === 'critic' || kind === 'effort' || kind === 'tiered' || kind === 'known_fix' || kind === 'reflection' ? 'info' : 'warn'
}

/** KV-Cache-Zeile der letzten Runde, z. B. "92 % aus dem Cache (11.2k wiederverwendet, 0.9k neu)". null = keine Messwerte. */
export function cacheLine(st: { cacheTokens?: number; promptEvalTokens?: number; cacheHitPct?: number } | null | undefined): string | null {
  if (!st || st.cacheTokens === undefined || st.promptEvalTokens === undefined) return null
  const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
  const total = st.cacheTokens + st.promptEvalTokens
  const pct = st.cacheHitPct ?? (total > 0 ? Math.round((st.cacheTokens / total) * 100) : 0)
  return `${pct} % aus dem Cache (${k(st.cacheTokens)} wiederverwendet, ${k(st.promptEvalTokens)} neu)`
}
