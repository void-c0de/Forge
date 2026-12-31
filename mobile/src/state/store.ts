// Zentraler Zustand der App (useSyncExternalStore, wie im Desktop-Renderer).
import { alsEntwurf, eigenerText, type NachrichtZitate } from '../../../src/core/zitat'
import { beigabenZu, holeZitate, merkeBeigaben, merkeZitate, zitateZu, type Beigaben } from '../lib/zitat'
import { holeAnhaenge } from '../lib/anhang'
import { setzeWeiterbau, weiterbauVon } from './weiterbau'
import { visibleUserText } from '../lib/harness'
import { weitermachenReicht } from '../lib/delivery'
import type { ChatImage } from '../lib/types'
import { holeNichtZugestellte, merkeUnterwegs, merkeWartende, mitNichtZugestellten, nichtZugestellt, nichtZugestellteVon, nichtZugestellteZeile, unterwegsNach, vergissUnterwegs } from '../../../src/core/nachzuegler'
import { steerKennungen } from '../../../src/core/zwischen'
import type { OffeneNachricht } from '../../../src/core/types'
import { appendDraft } from '../lib/entwurf'
import { vergissChats } from '../lib/offen'
import { useSyncExternalStore } from 'react'
import type { RemoteClient } from '../lib/client'
import { chatsMerken, verbindungNeu } from './verbindung'
import { CH, type Mode, type ModelsInfo, type RemoteSnapshot, type RunEvent, type RunSummary, type Session, type SessionSummary, type ServerStatus, type ServerStartResult, type UsageOverview, type UsageRange, type MemoryPoint, type PermissionPrompt, type RunChanges, type PrewarmResult, type PrueferState, type PrueferChoice, type AskPrompt, type AskAnswer, type ChatMessage, type InterruptedRun } from '../lib/types'
import { titleChangedPatch, initialState, liveRunFor, markFailed, offersFromInterrupted, offersFromRuns, reduceAskResolved, reduceEvent, reducePermissionResolved, steerNote, verpasst, withSteer, type Effects, type Screen, type State, type Toast } from './reducer'
import { PLAN_IMPLEMENT_TEXT, STEER_TOO_LATE } from '../lib/steer'
import { mergeSnapshotStages } from '../lib/stages'
import { LOOP_RETRY_TEXT } from '../lib/loop'
import { buzz, notify, setKeepAlive } from '../lib/native'
import { newDeviceId } from '../lib/kennung'
import { AppUpdater, INSTALL_PROMPT_MESSAGE, PERMISSION_MESSAGE, normalizeToken, type AppUpdateStatus, type UpdateNative } from '../lib/updater'
import { TOKEN_WARN_DAYS, tokenDaysLeft } from '../lib/update-view'
import { capacitorUpdateNative, loadPendingApk, loadUpdatePrefs, saveUpdatePause, saveUpdateAuto, saveUpdateToken, savePendingApk } from '../lib/update-native'
import { ZUGANG_NUR_WENN_PRIVAT } from '../../../src/core/update-pause'
import { ausgabeText, vergleicheAusgabe } from '../../../src/core/ausgabe'
import type { ProjectChatsAction, ProjectDeleteResult } from '../lib/types' // Welle 18c
import type { EffortChoice, QualityProfile, RetitleResult, TitleChanged } from '../lib/types' // Welle 46b
import { tuneDefaultsOf, type ProfileChoice } from '../lib/tune'
import { mitStufenWahl } from '../../../src/core/effort'
import { basename, samePath } from '../lib/format'
import { allesZu, bleibendeWeg, chatVerdeckt, melde as hinweisen } from './ui'
import { darfMelden } from '../lib/mitteilungen'
import { ausgabeKam, tokenKam } from './laufend'
import type { BgTaskInfo } from '../lib/types'
import { syncOpenTitle, withSessionTitle } from '../lib/sessions'

let state: State = initialState
const listeners = new Set<() => void>()

export function set(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...p }
  listeners.forEach((l) => l())
}
export const getState = (): State => state
/** Bei jeder Aenderung (ohne React). Rueckgabe: abbestellen. */
export function abonniere(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } }
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => sel(state), () => sel(state))
}

let client: RemoteClient | null = null
let unsubs: (() => void)[] = []
export const getClient = (): RemoteClient | null => client

let toastId = 0
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, kind, ...(action ? { action } : {}) }] }))
  hinweisen(text, action?.label, action?.run)
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' || action ? 6000 : 3200)
}

export function call<T>(ch: string, ...args: unknown[]): Promise<T> {
  if (!client) return Promise.reject(new Error('Nicht verbunden.'))
  return client.call<T>(ch, ...args)
}
export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Welle 72: der Benutzer tippt/scrollt in der App -> dem PC melden (gedrosselt, src/core/user-activity.ts). Nur bei stehender
 *  Verbindung - fuer diesen Hinweis wird nie gewartet oder neu verbunden; ein aelterer PC lehnt ihn still ab. */
export function reportActivity(typing: boolean): void {
  if (client?.state === 'connected') void client.call(CH.USER_ACTIVITY, { typing }).catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Verbindung
// ---------------------------------------------------------------------------
export function attachClient(c: RemoteClient, opts: { mock?: boolean; pcName?: string } = {}): void {
  detachClient()
  client = c
  standBekannt = false
  set({ mock: !!opts.mock, pcName: opts.pcName ?? '', conn: c.state, connError: null, connectedAt: c.state === 'connected' ? Date.now() : null })
  unsubs.push(c.onState((st) => { set({ conn: st, connError: c.lastError, connectedAt: st === 'connected' ? (state.connectedAt ?? Date.now()) : null }); verbindungNeu() }))
  unsubs.push(c.onReady((h, re) => {
    set({ pcName: h.pc || state.pcName, connError: null })
    void afterConnect(re)
  }))
  unsubs.push(c.on(CH.RUN_EVENT, (p) => handleEvent(p as RunEvent)))
  unsubs.push(c.on(CH.RUN_LIST_CHANGED, (p) => onRuns(p as RunSummary[])))
  unsubs.push(c.on(CH.BG_TASKS_CHANGED, (p) => { if (Array.isArray(p)) set({ hintergrund: p as BgTaskInfo[] }) }))
  unsubs.push(c.on(CH.BG_TASK_OUTPUT_ADDED, (p) => { const o = p as { id?: string; text?: string } | null; if (o?.id && o.text) ausgabeKam(o.id, o.text) }))
  unsubs.push(c.on(CH.SERVER_STATUS_CHANGED, (p) => set({ serverStatus: p as ServerStatus })))
  unsubs.push(c.on(CH.MEMORY_CHANGED, (p) => set({ memory: p as MemoryPoint[] })))
  unsubs.push(c.on(CH.PERMISSION_RESOLVED, (p) => set((s) => reducePermissionResolved(s, p as { runId: string; callId: string }))))
  unsubs.push(c.on(CH.ASK_RESOLVED, (p) => set((s) => reduceAskResolved(s, p as { runId: string; askId: string })))) // Welle 21
  unsubs.push(c.on(CH.TITLE_CHANGED, (p) => set((s) => titleChangedPatch(s, p as TitleChanged)))) // Welle 74
  unsubs.push(c.on(CH.SESSIONS_CHANGED, () => { void refreshSessions(); void refreshProjects() })) // Welle 18c: auch geloeschte Projekte
  // Welle 46b: Standard fuer Profil/Aufwand (geschwaerzte Einstellungen vom PC)
  unsubs.push(c.on(CH.SETTINGS_CHANGED, (p) => { const d = tuneDefaultsOf(p); set({ ...(d ? { tuneDefaults: d } : {}), ...(p && typeof p === 'object' ? { pcSettings: p as Record<string, unknown>, pcSettingsSeit: state.connectedAt } : {}) }) }))
  // Welle 19: unabhaengiger Pruefer (Fortschritt, Frage bei "mehrdeutig", Vertrauensbericht)
  unsubs.push(c.on(CH.PRUEFER_CHANGED, (p) => {
    const st = p as PrueferState
    const prev = state.pruefer[st.sessionId]
    set((s) => ({ pruefer: { ...s.pruefer, [st.sessionId]: st } }))
    // Welle 65: Push-Benachrichtigung, wenn der unabhaengige Pruefer eine Rueckfrage ("mehrdeutig") stellt
    if (st.phase === 'frage' && st.question && prev?.question?.id !== st.question.id) {
      const otherChat = state.screen !== 'chat' || state.session?.id !== st.sessionId
      void buzz('warning')
      void notify('Prüfer hat eine Frage', st.question.question, { sessionId: st.sessionId, force: otherChat })
    }
  }))
  // Welle 15: Update-Token vom PC (nur ueber diese angemeldete Verbindung, am PC ausdruecklich ausgeloest)
  unsubs.push(c.on(CH.UPDATE_TOKEN_PUSH, (p) => { void receiveTokenFromPc(p) }))
  c.connect()
  verbindungNeu()
}

export function detachClient(): void {
  unsubs.forEach((u) => u())
  unsubs = []
  client?.close()
  client = null
  void setKeepAlive(false) // ohne Verbindung gibt es nichts wachzuhalten
}

// Suchen, Koppeln, Trennen: state/verbindung.ts (Zustand fuer die Bildschirme: state.verbindung)
export { andereSuchen, appHinten, appVorn, jetztSuchen, koppelnAbbrechen, koppelnMit, koppelnStimmt, pairWith, scannen, trennen, trennen as unpair, vergiss, verbindungStarten, wechsleZu, verbindungsText } from './verbindung'
export type { Verbindung, VerbindungsArt } from './verbindung'

/**
 * Pruefung Welle 15: Zustand vom PC sofort uebernehmen, wenn REMOTE_SNAPSHOT ankommt - im selben Takt wie die Antwort. Jedes Token,
 * das danach kommt, haengt der Reducer an diesen Stand an. Vorher wurde der Live-Text erst nach SESSION_GET gesetzt und
 * ueberschrieb alles, was dazwischen gestreamt wurde (Text fehlte nach dem Neuverbinden) bzw. setzte einen inzwischen beendeten
 * Lauf wieder auf "laeuft".
 */
export function applySnapshot(snap: RemoteSnapshot): void {
  const runs = snap.runs ?? []
  // Welle 74: was waehrend einer Luecke geschah (Auftrag fertig, Freigabe, Frage), hat kein Ereignis mehr gebracht -> jetzt melden
  const nachzuholen = standBekannt ? verpasst(state, snap) : []
  standBekannt = true
  const s = state.session
  for (const l of Object.values(snap.steer ?? {})) for (const x of l) if (x.zitate) merkeZitate(x.text, x.zitate)
  const running = s ? liveRunFor(runs, s.id) : undefined
  const live = running ? snap.live?.[running.runId] : undefined
  set({
    runs, permissions: snap.permissions ?? [], asks: snap.asks ?? [], // Welle 21: offene Rueckfragen
    ...(snap.steer ? { steering: Object.fromEntries(Object.entries(snap.steer).map(([r, l]) => [r, l.map(steerNote)])) } : {}), // was am PC noch wartet
    folgt: Object.fromEntries(Object.entries(state.folgt).filter(([sid]) => liveRunFor(runs, sid))),
    ...mergeSnapshotStages(state, snap), // Etappen-Fix: verpasste Etappen-Ereignisse nachholen, verpasstes Laufende abschliessen
    ...(s ? {
      activeRunId: running?.runId ?? null,
      liveContent: live ? live.content : running && state.activeRunId === running.runId ? state.liveContent : '',
      liveReasoning: live ? live.reasoning : running && state.activeRunId === running.runId ? state.liveReasoning : '',
      liveStep: live ? live.step : running && state.activeRunId === running.runId ? state.liveStep : null,
      ...(running ? {} : { waitSince: null })
    } : {})
  })
  syncOffers(runs)
  wachhalten(runs)
  for (const v of nachzuholen) melde(v.id, v)
  void pruefeWartende(snap)
}
/** Gab es seit dem Koppeln/Start schon einen Stand vom PC? (Beim ersten ist nichts "verpasst".) */
let standBekannt = false
/** Schon gemeldete Enden, Freigaben und Fragen: Ereignis und Schnappschuss duerfen nicht beide melden. */
const gemeldet = new Set<string>()
function melde(id: string | null, m: { title: string; body: string; sessionId?: string; kind: 'done' | 'permission' | 'message' }): void {
  if (id) {
    if (gemeldet.has(id)) return
    if (gemeldet.size > 500) gemeldet.clear()
    gemeldet.add(id)
  }
  if (!darfMelden(m.kind)) return
  const otherChat = !!m.sessionId && (state.screen !== 'chat' || state.session?.id !== m.sessionId)
  // Woanders wartet Forge auf dich: ein ruhiger Hinweis mit "Öffnen", damit kein Auftrag unbemerkt steht
  if (m.kind === 'permission' && otherChat) { const id = m.sessionId!; hinweisen(m.title, 'Öffnen', () => { allesZu(); set({ screen: 'chat' }); void openSession(id) }) }
  // Derselbe Chat, aber Vorschau, Schritte oder ein Bild liegen darueber: die Karte waere sonst nicht zu sehen
  else if (m.kind === 'permission' && state.screen === 'chat' && chatVerdeckt()) hinweisBisErledigt(m.title)
  void buzz(m.kind === 'permission' ? 'warning' : 'success')
  void notify(m.title, m.body, { sessionId: m.sessionId, force: otherChat })
}

/** Wartet in diesem Chat gerade eine Erlaubnis oder eine Frage? */
const wartetHier = (sid: string): boolean => [...state.permissions, ...state.asks].some((p) => p.runId === state.activeRunId || state.runs.some((r) => r.runId === p.runId && r.sessionId === sid))
let hinweisAb: (() => void) | null = null
/** Bleibt stehen, bis man zum Chat zurueckkehrt oder hier nichts mehr wartet (auch am PC beantwortet) - sonst staende der Auftrag unbemerkt still. */
function hinweisBisErledigt(text: string): void {
  const sid = state.session?.id
  hinweisAb?.()
  hinweisAb = null
  if (!sid || !wartetHier(sid)) { hinweisen(text, 'Öffnen', allesZu); return }
  hinweisen(text, 'Öffnen', allesZu, { bleibt: true })
  const ab = abonniere(() => { if (state.session?.id === sid && wartetHier(sid)) return; ab(); if (hinweisAb === ab) hinweisAb = null; bleibendeWeg() })
  hinweisAb = ab
}

let resyncing = false
/**
 * Etappen-Fix: App wieder im Vordergrund und die Verbindung steht noch - trotzdem den Stand vom PC holen (Etappen, Live-Text,
 * Laeufe). Android pausiert die App im Hintergrund; was dabei verloren ging, zieht der Snapshot nach. Ist die Verbindung neu
 * (afterConnect), holt der ohnehin den Snapshot. Doppeltes Resume (visibilitychange + appStateChange) -> nur einmal.
 */
export async function resyncOnResume(): Promise<void> {
  if (!client || state.conn !== 'connected' || resyncing) return
  resyncing = true
  try {
    applySnapshot(await call<RemoteSnapshot>(CH.REMOTE_SNAPSHOT))
  } catch { /* Verbindung tot - das Lebenszeichen verbindet neu, afterConnect holt den Stand */ } finally {
    resyncing = false
  }
}

/** Nach (Re-)Connect: Zustand vom PC holen, offene Sitzung neu laden. */
async function afterConnect(reconnect: boolean): Promise<void> {
  try {
    const [snap, sessions, projects] = await Promise.all([
      // Pruefung Welle 15: Live-Stand sofort (nicht erst nach SESSION_GET) - spaetere Tokens haengen sich daran an
      call<RemoteSnapshot>(CH.REMOTE_SNAPSHOT).then((x) => { applySnapshot(x); return x }),
      call<SessionSummary[]>(CH.SESSION_LIST), call<string[]>(CH.PROJECTS_LIST).catch(() => [] as string[])
    ])
    // Welle 74: Chats, die es beim letzten Mal noch gab und jetzt nicht mehr, sind geloescht - ihre Entwuerfe hier auch
    if (state.sessionsGemerkt) { const da = new Set(sessions.map((x) => x.id)); vergissChats(state.sessions.filter((x) => !da.has(x.id)).map((x) => x.id)) }
    set({ sessions, projects, sessionsGemerkt: false })
    chatsMerken()
    void loadInterrupted() // Welle 24
    if (state.screen === 'pair') go('sessions')
    const id = state.session?.id ?? state.wunschChat // auch ein Chat, der schon vor der Verbindung angetippt wurde
    if (id) await openSession(id, snap)
    if (reconnect) toast('Wieder verbunden.', 'success')
  } catch (e) {
    toast(`Laden fehlgeschlagen: ${errText(e)}`, 'error')
  }
  void refreshServer()
  void refreshMemory()
  void call<ModelsInfo>(CH.MODELS_INFO, { refresh: false }).then((m) => set({ modelsInfo: m, model: state.model || m.current })).catch(() => undefined)
  void call<boolean>(CH.KEEP_AWAKE_GET).then((k) => set({ keepAwake: k })).catch(() => undefined)
  void call<unknown>(CH.SETTINGS_GET).then((st) => { const d = tuneDefaultsOf(st); set({ ...(d ? { tuneDefaults: d } : {}), ...(st && typeof st === 'object' ? { pcSettings: st as Record<string, unknown>, pcSettingsSeit: state.connectedAt } : {}) }) }).catch(() => undefined) // Welle 46b
  void call<BgTaskInfo[]>(CH.BG_TASK_LIST, {}).then((l) => { if (Array.isArray(l)) set({ hintergrund: l }) }).catch(() => undefined) // aelterer PC: Seite sagt es
}

function onRuns(runs: RunSummary[]): void {
  set({ runs })
  chatsMerken()
  syncOffers(runs)
  wachhalten(runs)
  // Laufender Lauf der offenen Sitzung (z. B. am PC gestartet) -> als aktiv uebernehmen.
  const s = state.session
  if (s && !state.activeRunId) {
    const r = liveRunFor(runs, s.id)
    if (r) set({ activeRunId: r.runId })
  }
}

/** Bei jedem neuen Stand (Ereignis oder Neuverbinden): endete der Auftrag waehrend einer Luecke, muss der Dienst auch dann aufhoeren. */
function wachhalten(runs: RunSummary[]): void {
  // Welle 65: Foreground-Service nur aktiv halten, solange mindestens ein Auftrag laeuft/wartet (akkuschonend)
  const live = runs.find((r) => r.status === 'running' || r.status === 'queued')
  if (live) {
    const title = state.sessions.find((x) => x.id === live.sessionId)?.title
    void setKeepAlive(true, 'Forge arbeitet …', title ? `Aktiv: ${title}` : 'Verbindung zum PC aktiv für Benachrichtigungen')
  } else {
    void setKeepAlive(false)
  }
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
export function go(screen: Screen): void { set({ screen }) }

// ---------------------------------------------------------------------------
// Sitzungen
// ---------------------------------------------------------------------------
export async function refreshSessions(): Promise<void> {
  try {
    const sessions = await call<SessionSummary[]>(CH.SESSION_LIST)
    // Welle 26b: neuer Titel (z. B. automatisch beim Senden) auch im Kopf des offenen Chats
    set((st) => ({ sessions, sessionsGemerkt: false, session: syncOpenTitle(st.session, sessions) }))
    chatsMerken()
  } catch { /* egal */ }
}

export async function openSession(id: string, snap?: RemoteSnapshot): Promise<void> {
  const keep = state.session?.id === id
  if (!snap && client && !state.mock && state.conn !== 'connected') {
    // PC gerade nicht da: Wunsch merken, afterConnect() laedt den Chat, sobald die Verbindung steht
    if (keep) set({ wunschChat: null })
    else set({ wunschChat: id, session: null, sessionLoading: false, activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, waitSince: null })
    return
  }
  set({ sessionLoading: !keep, ...(keep ? {} : { session: null }) })
  try {
    const s = mitNichtZugestellten(await call<Session>(CH.SESSION_GET, id)) // Welle 74: was den PC nicht erreicht hat, steht noch da
    if (state.wunschChat) set({ wunschChat: null })
    // Pruefung Welle 15: Nach dem Neuverbinden (keep + Snapshot) hat applySnapshot den Live-Stand schon gesetzt und der Reducer
    // seitdem jedes Token angehaengt - der aktuelle Zustand ist neuer als der Snapshot (nicht ueberschreiben, auch nicht
    // activeRunId: ein inzwischen beendeter Lauf bliebe sonst "laufend").
    if (keep && snap) {
      if (state.session?.id === id) set({ session: s, mode: s.mode, model: s.model || state.model, sessionLoading: false })
      return
    }
    const runs = snap?.runs ?? state.runs
    const running = liveRunFor(runs, id)
    const live = running ? snap?.live?.[running.runId] : undefined
    set({
      session: s, mode: s.mode, model: s.model || state.model, activeRunId: running?.runId ?? null,
      liveContent: live ? live.content : running && keep ? state.liveContent : '',
      liveReasoning: live ? live.reasoning : running && keep ? state.liveReasoning : '',
      liveStep: live ? live.step : running && keep ? state.liveStep : null,
      waitSince: null, toolMeta: keep ? state.toolMeta : {}, sessionLoading: false
    })
    void refreshPruefer(id)
  } catch (e) {
    set({ sessionLoading: false })
    if (client && !state.mock && state.conn !== 'connected') { if (!keep) set({ wunschChat: id }); return } // Leitung riss dabei: spaeter
    set({ wunschChat: null })
    toast(`Chat laden ging nicht: ${errText(e)}`, 'error')
  }
}

// ---------------------------------------------------------------------------
// Welle 19: unabhaengiger Pruefer (Knopf "Unabhängig prüfen", Antwort auf die Frage, Stopp)
// ---------------------------------------------------------------------------
export async function refreshPruefer(sessionId: string): Promise<void> {
  try {
    const p = await call<PrueferState | null>(CH.PRUEFER_STATE, { sessionId })
    if (p) set((s) => ({ pruefer: { ...s.pruefer, [sessionId]: p } }))
  } catch { /* aelterer PC ohne Kanal */ }
}

export async function startPruefer(sessionId: string, runId?: string): Promise<void> {
  try {
    const r = await call<{ ok: boolean; error?: string }>(CH.PRUEFER_START, { sessionId, ...(runId ? { runId } : {}) })
    if (!r.ok) toast(r.error ?? 'Prüfung konnte nicht starten.', 'error')
  } catch (e) { toast(`Prüfung konnte nicht starten: ${errText(e)}`, 'error') }
}

export async function answerPruefer(sessionId: string, questionId: string, choice: PrueferChoice, note?: string): Promise<void> {
  try {
    const ok = await call<boolean>(CH.PRUEFER_ANSWER, { sessionId, questionId, choice, ...(note ? { note } : {}) })
    if (!ok) toast('Die Frage ist nicht mehr offen.', 'info')
  } catch (e) { toast(`Antwort nicht angekommen: ${errText(e)}`, 'error') }
}

export async function stopPruefer(sessionId: string): Promise<void> {
  try { await call<boolean>(CH.PRUEFER_STOP, { sessionId }) } catch { /* egal */ }
}

export async function createSession(cwd: string, mode: Mode, /** „Weiterbauen“ ohne Ordner: der PC nimmt den Arbeitsordner dieses Eintrags */ gedaechtnisEintrag?: string): Promise<void> {
  try {
    const s = await call<Session>(CH.SESSION_CREATE, { cwd, mode, ...(gedaechtnisEintrag ? { gedaechtnisEintrag } : {}) })
    // Welle 74: Die Zeile steht sofort da. Lag an diesem Ort schon ein leerer neuer Chat, liefert der PC denselben (main/neuer-chat.ts)
    const zeile: SessionSummary = { id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, createdAt: s.createdAt, lastUserAt: s.createdAt, messageCount: 0, ...(s.noFolder ? { noFolder: true } : {}), ...(s.project !== undefined ? { project: s.project } : {}) }
    set((st) => ({ sessions: [zeile, ...st.sessions.filter((x) => x.id !== s.id)], session: s, mode: s.mode, activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, toolMeta: {}, screen: 'chat', wunschChat: null }))
    void refreshSessions()
  } catch (e) { toast(`Neuer Chat fehlgeschlagen: ${errText(e)}`, 'error') }
}

export async function togglePin(s: SessionSummary): Promise<void> {
  set((st) => ({ sessions: st.sessions.map((x) => (x.id === s.id ? { ...x, pinned: !s.pinned } : x)) }))
  try { await call(CH.SESSION_SET_META, { sessionId: s.id, meta: { pinned: !s.pinned } }) } catch (e) { toast(errText(e), 'error'); void refreshSessions() }
}

/** Welle 18: archivieren bzw. aus dem Archiv holen (nur die Markierung am PC - Inhalt und gelerntes Wissen bleiben). */
/** Welle 74: „Titel neu finden“ (langes Druecken bzw. „⋮“ im Chat). Der neue Titel kommt als session:title. */
export async function retitleChat(id: string): Promise<void> {
  try {
    const r = await call<RetitleResult>(CH.SESSION_RETITLE, id)
    if (r.state === 'gleich') toast('Der Titel passt schon – Forge hat keinen besseren gefunden.', 'info')
    else if (r.state === 'spaeter') toast('Forge sucht den neuen Titel nach der nächsten Antwort in diesem Chat.', 'info')
    else if (r.state === 'leer') toast('Dieser Chat hat noch kein Thema.', 'info')
  } catch (e) { toast(errText(e), 'error') }
}

export async function toggleArchive(s: SessionSummary): Promise<void> {
  const next = !s.archived
  set((st) => ({ sessions: st.sessions.map((x) => (x.id === s.id ? { ...x, archived: next } : x)) }))
  try {
    const r = await call<SessionSummary | null>(CH.SESSION_SET_META, { sessionId: s.id, meta: { archived: next } })
    // Aeltere Forge-Versionen am PC kennen das Archiv nicht (die Antwort hat dann kein archived)
    if (r && typeof r === 'object' && !!r.archived !== next) {
      toast('Der PC kennt das Archiv noch nicht – bitte Forge am PC aktualisieren.', 'error')
      void refreshSessions()
      return
    }
    hinweisen(next ? 'Archiviert' : 'Aus dem Archiv geholt', 'Rückgängig', () => { void toggleArchive({ ...s, archived: next }) })
  } catch (e) {
    toast(errText(e), 'error')
    void refreshSessions()
  }
}

/** Welle 46b (Welle 39 am PC): Qualitaetsprofil des offenen Chats - gilt ab dem naechsten Auftrag. Welle 72: 'standard' = keine eigene
 *  Wahl (null), es gelten die Einstellungen am PC. */
export async function setChatProfile(choice: ProfileChoice): Promise<void> {
  const s = state.session
  if (!s) return
  const prev = s.profile
  const profile: QualityProfile | undefined = choice === 'standard' ? undefined : choice
  set((st) => (st.session?.id === s.id ? { session: { ...st.session, profile } } : {}))
  try { await call(CH.SESSION_SET_META, { sessionId: s.id, meta: { profile: profile ?? null } }) } catch (e) {
    set((st) => (st.session?.id === s.id ? { session: { ...st.session, profile: prev } } : {}))
    toast(`Prüfen nicht gespeichert: ${errText(e)}`, 'error')
  }
}

/** Welle 46b (Welle 40 am PC): Aufwand (Denkstufe) des offenen Chats - gilt ab dem naechsten Auftrag. */
export async function setChatEffort(effort: EffortChoice): Promise<void> {
  const s = state.session
  if (!s) return
  const { effortPick, modellVorn } = s
  set((st) => (st.session?.id === s.id ? { session: mitStufenWahl(st.session, effort) } : {}))
  try { await call(CH.SESSION_SET_META, { sessionId: s.id, meta: { effort } }) } catch (e) {
    set((st) => (st.session?.id === s.id ? { session: { ...st.session, effortPick, modellVorn } } : {}))
    toast(`Aufwand nicht gespeichert: ${errText(e)}`, 'error')
  }
}

// ---------------------------------------------------------------------------
// Laeufe
// ---------------------------------------------------------------------------
/** Welle 54: Bild vom Handy zum PC hochladen (speichert dort in <dataDir>/attachments). */
export async function uploadImage(name: string, base64: string): Promise<{ path: string; image: { name: string; file: string; mime: string; w?: number; h?: number; tokens: number } } | null> {
  try {
    return await call<{ path: string; image: { name: string; file: string; mime: string; w?: number; h?: number; tokens: number } }>(CH.ATTACH_SAVE_IMAGE, { name, base64 })
  } catch (e) {
    toast(`Bild-Upload fehlgeschlagen (Forge am PC aktualisieren?): ${errText(e)}`, 'error')
    return null
  }
}

interface SendeExtra { /** nur dieser Auftrag laeuft so („/plan“), der Chat behaelt seine Berechtigung */ einmal?: Mode; zitate?: NachrichtZitate; fromPlan?: boolean; /** Knopf „Weitermachen“ bzw. „Anders versuchen“ (ältere PCs übergehen das Feld) */ fortsetzen?: 'weiter' | 'anders'; attachments?: string[]; imageChips?: { name: string; file: string; mime: string; w?: number; h?: number; tokens: number }[]; sendeId?: string }
/** Ist ein Chat geladen, in den man schreiben kann? Sonst bleibt der Text im Eingabefeld stehen. */
export const kannSenden = (): boolean => !!state.session

/** Text einer Nachricht, die nur aus Bildern besteht. */
export const NUR_BILD = 'Sieh dir das Bild an.'
/** Nachricht senden. false = nicht angenommen (kein Chat geladen oder nichts zu senden): der Text gehoert dann weiter ins Eingabefeld.
 *  true = steht im Chat; kam sie nicht an, traegt sie dort "Nicht zugestellt". */
export async function send(text: string, extra?: SendeExtra): Promise<boolean> {
  const s = state.session
  const atts = extra?.attachments ?? []
  const body = text.trim() || (atts.length ? NUR_BILD : '')
  const zitate = extra?.zitate // Welle 74: stehen vorn in text (src/core/zitat.ts)
  if (zitate) merkeZitate(body, zitate)
  if (!s || !body) return false
  if (state.activeRunId) {
    // Welle 14: waehrend eines Laufs steuern (Nachricht vor der naechsten Runde einspeisen); geht das nicht, fuer danach einreihen
    if (await steer(state.activeRunId, body, atts, zitate, extra?.imageChips)) return true
    queueLater(s.id, body, zitate, atts.length ? { dateien: atts, ...(extra?.imageChips ? { bilder: extra.imageChips } : {}) } : undefined)
    return true
  }
  clearContinueOffer(s.id)
  const bau = weiterbauVon(s.id) // Welle 85 „Weiterbauen“: der Eintrag hängt an genau dieser Nachricht
  const userMsg: ChatMessage = { role: 'user', content: body, createdAt: Date.now(), delivery: 'sent', ...(bau ? { attachments: [`Gedächtnis: ${bau.titel}`] } : {}), ...(extra?.imageChips?.length ? { images: extra.imageChips } : {}), ...(zitate ? { zitate } : {}) }
  const sendeId = extra?.sendeId ?? newDeviceId()
  // Welle 74: bis der PC sie hat, gehoert sie uns (src/core/nachzuegler.ts) - mit Kennung und Beigaben fuer „Noch einmal senden“
  const offen: OffeneNachricht = { text: body, at: userMsg.createdAt, sendeId, ...(zitate ? { zitate } : {}), ...(atts.length ? { dateien: atts } : {}), ...(extra?.imageChips?.length ? { bilder: extra.imageChips } : {}), ...(extra?.fromPlan ? { fromPlan: true } : {}), ...(extra?.fortsetzen ? { fortsetzen: extra.fortsetzen } : {}), ...(extra?.einmal ? { einmal: extra.einmal } : {}) }
  set({
    // Welle 24: Lesebestaetigung - lokal sofort "gesendet" (✓); gelesen/nicht zugestellt meldet der PC
    session: { ...s, messages: [...s.messages, userMsg] }, // Welle 26b: Titel setzt der PC (Antwort unten), nicht mehr slice(0, 60)
    liveContent: '', liveReasoning: '', waitSince: Date.now()
  })
  try {
    const { runId, title, steered, wiederholt } = await call<{ runId: string; title?: string; steered?: boolean; wiederholt?: boolean }>(CH.RUN_START, {
      sessionId: s.id,
      sendeId,
      userInput: body,
      mode: state.mode,
      model: state.model || s.model,
      ...(atts.length ? { attachments: atts } : {}),
      ...(zitate ? { zitate } : {}), // aeltere PCs uebergehen das Feld - der Text traegt die Zitate ja schon
      ...(extra?.fromPlan ? { fromPlan: true } : {}), ...(extra?.fortsetzen ? { fortsetzen: extra.fortsetzen } : {}), ...(bau ? { gedaechtnisEintrag: bau.id } : {}), ...(extra?.einmal ? { mode: extra.einmal, keepSessionMode: true } : {})
    })
    if (bau) setzeWeiterbau(s.id, null)
    if (wiederholt) {
      // Die Nachricht war doch schon angekommen: kein zweiter Auftrag. Die Fassung vom PC zeigen und seinen Lauf uebernehmen.
      set((st) => (st.session?.id === s.id ? { waitSince: null, session: { ...st.session, messages: st.session.messages.filter((m) => m !== userMsg) } } : {}))
      toast('Die Nachricht war schon am PC angekommen.', 'info')
      const runs = await call<RunSummary[]>(CH.RUN_LIST).catch(() => state.runs)
      onRuns(runs)
      if (state.session?.id === s.id) { set({ activeRunId: liveRunFor(runs, s.id)?.runId ?? null }); await openSession(s.id) }
      return true
    }
    if (steered) {
      // Sync-Fix PC/App: am PC lief in diesem Chat schon ein Auftrag (die App hatte ihn verpasst) - die Nachricht wurde in IHN
      // eingespeist (wie Steuern), kein zweiter Auftrag. Lokale Nachricht weg (sie steht als „wartet“ unter dem Lauf), Lauf uebernehmen.
      set((st) => ({
        activeRunId: runId, waitEarly: null,
        ...(st.session?.id === s.id ? { session: { ...st.session, messages: st.session.messages.filter((m) => m !== userMsg) } } : {})
      }))
      toast('Am PC läuft hier schon ein Auftrag, deine Nachricht geht an ihn.', 'info')
      void call<RunSummary[]>(CH.RUN_LIST).then((r) => onRuns(r)).catch(() => undefined)
      return true
    }
    // Welle 30: Wartezeile, die schon vor der Antwort kam ("Wartet auf …"), uebernehmen
    const early = state.waitEarly?.runId === runId ? state.waitEarly : null
    set({ activeRunId: runId, waitEarly: null, ...(early ? { waitProgress: early.progress, waitMarks: early.marks } : state.activeRunId === runId ? {} : { waitProgress: null, waitMarks: [] }) })
    merkeUnterwegs(runId, s.id, offen)
    if (title) applyTitle(s.id, title)
    void call<RunSummary[]>(CH.RUN_LIST).then((r) => set({ runs: r })).catch(() => undefined)
  } catch (e) {
    nichtZugestellt(s.id, offen) // steht auch nach einem Chatwechsel oder Neustart der App noch da
    if (state.session?.id === s.id) {
      const failed = markFailed(state.session, userMsg.createdAt)
      set({ activeRunId: null, waitSince: null, ...(failed ? { session: failed } : {}) })
    }
    toast(`Start fehlgeschlagen: ${errText(e)}`, 'error')
  }
  return true
}

/** Welle 26b: Titel einer Sitzung in Liste und Chat-Kopf setzen (Antwort von run:start - aeltere PCs liefern keinen). */
export function applyTitle(id: string, title: string): void {
  set((st) => ({
    sessions: withSessionTitle(st.sessions, id, title),
    ...(st.session?.id === id && st.session.title !== title ? { session: { ...st.session, title } } : {})
  }))
}

/** Welle 24: "Neu senden" an einer nicht zugestellten Nachricht - die lokale Nachricht faellt weg, derselbe Text geht neu raus. */
export async function resendFailed(createdAt: number): Promise<void> {
  const s = state.session
  const msg = s?.messages.find((m) => m.role === 'user' && m.createdAt === createdAt && m.delivery === 'failed')
  if (!s || !msg) return
  if (weitermachenReicht(s.messages, msg)) return continueRun(s.id)
  set({ session: { ...s, messages: s.messages.filter((m) => m !== msg) } })
  const n = holeNichtZugestellte(s.id, createdAt)
  await send(msg.content, { fromPlan: n?.fromPlan, fortsetzen: n?.fortsetzen, einmal: n?.einmal, attachments: n?.dateien, imageChips: n?.bilder, sendeId: n?.sendeId, ...(msg.zitate ? { zitate: msg.zitate } : {}) }) // dieselbe Kennung: kam sie doch an, startet der PC nicht doppelt
}

/** Pruefung Welle 14: Steuer-Nachrichten, die schon eingespeist bzw. als Folgeauftrag weitergereicht sind. */
const settledSteer = new Set<string>()

/** Welle 74: von diesem Handy gesendete Nachrichten, die im laufenden Auftrag noch warten. Nach „Anhalten“ kommen sie zurueck (nicht die vom PC). */
const eigene = new Map<string, { sid: string; n: OffeneNachricht }>()
const verworfen = new Set<string>() // schon verworfen, bevor die Antwort auf run:steer da war
/** Chats, deren Auftrag gerade zum Ändern angehalten wird. */
const editierte = new Set<string>()
/** Nachricht zurueck ans Eingabefeld: Text, Zitate als Karten, Bilder und Dateien (liegen schon am PC). */
export function insFeld(sid: string, n: Pick<OffeneNachricht, 'text' | 'zitate' | 'dateien' | 'bilder'>): void {
  const zitate = n.zitate ?? zitateZu(n.text)
  holeZitate(sid, alsEntwurf(zitate))
  holeAnhaenge(sid, n.dateien, n.bilder)
  const t = eigenerText(n.text, zitate)
  if (t && !(t === NUR_BILD && n.dateien?.length)) appendDraft(sid, t)
}
/** Was eine von hier gesendete, noch wartende Nachricht mitbringt. */
export const beigabenVon = (id: string): Pick<OffeneNachricht, 'zitate' | 'dateien' | 'bilder'> | undefined => eigene.get(id)?.n
function zurueckNachStopp(sid: string, n: OffeneNachricht): void {
  if (editierte.has(sid)) { nichtZugestellt(sid, n); return } // „Ändern“ holt gerade selbst einen Text: sie steht als nicht zugestellt im Chat
  insFeld(sid, n)
  toast('Deine wartende Nachricht steht wieder im Eingabefeld.', 'info')
}
/** Wartende Nachrichten auch auf der Platte: beendet Android die App, waehrend der PC anhaelt, sind sie beim naechsten Start noch da. */
const merkeEigene = (sid: string): void => merkeEingereihte(sid)
function vergissEigene(id: string): void { const x = eigene.get(id); if (x) { eigene.delete(id); merkeEigene(x.sid) } }
/**
 * Nach einer Luecke (Verbindung weg, App beendet): Was ist aus den wartenden Nachrichten geworden? Wartet sie noch, bleibt sie; steht sie im
 * Verlauf, kam sie an; sonst wurde sie mit dem Anhalten verworfen und kommt zurueck ans Eingabefeld, samt Bildern.
 */
async function pruefeWartende(snap: RemoteSnapshot): Promise<void> {
  // App neu gestartet, der Auftrag laeuft noch: Was hier als nicht zugestellt stand, wartet am PC noch - wieder als wartend fuehren
  for (const [runId, l] of Object.entries(snap.steer ?? {})) {
    const sid = snap.runs?.find((r) => r.runId === runId)?.sessionId
    for (const x of sid ? l : []) {
      const n = eigene.has(x.id) ? undefined : nichtZugestellteVon(sid!).find((y) => y.text.trim() === x.text.trim())
      if (!n) continue
      holeNichtZugestellte(sid!, n.at)
      eigene.set(x.id, { sid: sid!, n })
      merkeEigene(sid!)
      set((st) => (st.session && st.session.id === sid ? { session: { ...st.session, messages: st.session.messages.filter((m) => !(m.delivery === 'failed' && m.createdAt === n.at)) } } : {}))
    }
  }
  const wartet = new Set(Object.values(snap.steer ?? {}).flat().map((x) => x.id))
  const offen = [...eigene].filter(([id, x]) => !wartet.has(id) && (snap.steer !== undefined || !liveRunFor(snap.runs ?? [], x.sid)))
  for (const sid of new Set(offen.map(([, x]) => x.sid))) {
    let s: Session
    try { s = await call<Session>(CH.SESSION_GET, sid) } catch { continue } // naechstes Mal
    for (const [id, x] of offen) {
      if (x.sid !== sid || !eigene.has(id)) continue
      const da = s.messages.some((m) => m.role === 'user' && !m.hidden && m.createdAt >= x.n.at - 120_000 && visibleUserText(m.content).trim() === x.n.text.trim())
      if (!da && liveRunFor(state.runs, sid)) continue // geht gerade als Folgeauftrag los
      eigene.delete(id)
      settledSteer.add(id)
      merkeEigene(sid)
      if (!da) zurueckNachStopp(sid, x.n)
    }
  }
}

/** Welle 14: Nachricht an den laufenden Auftrag (Steuern). false = nicht moeglich (PC zu alt, Lauf vorbei). */
export async function steer(runId: string, text: string, attachments?: string[], zitate?: NachrichtZitate, bilder?: ChatImage[]): Promise<boolean> {
  const sid = state.session?.id
  try {
    const r = await call<{ ok: boolean; id?: string }>(CH.RUN_STEER, { runId, text: text.trim(), ...(attachments?.length ? { attachments } : {}), ...(zitate ? { zitate } : {}) })
    if (!r?.ok) return false
    if (r.id && sid) {
      const n = { text: text.trim(), at: Date.now(), ...(zitate ? { zitate } : {}), ...(attachments?.length ? { dateien: attachments } : {}), ...(bilder?.length ? { bilder } : {}) }
      if (verworfen.delete(r.id)) zurueckNachStopp(sid, n)
      else if (!settledSteer.has(r.id)) { eigene.set(r.id, { sid, n }); merkeEigene(sid) }
    }
    // Pruefung Welle 14: schon eingespeist (Ereignis kam vor der Antwort) -> nicht wieder als wartend zeigen
    if (r.id && !settledSteer.has(r.id)) set((st) => ({ steering: withSteer(st.steering, runId, { id: r.id!, text: text.trim() }) }))
    // Welle 84: steht sie als Blase im Chat, sagt die Angabe darunter schon, wann Forge sie liest
    if (!r.id || !alsBlase(runId, r.id)) toast('Forge liest es beim nächsten Schritt. Für danach: Pfeil gedrückt halten.', 'info')
    return true
  } catch {
    return false
  }
}
/** Welle 84: zeigt der Chat diese Nachricht als Blase (sie wartet noch oder steht schon im Verlauf)? */
const alsBlase = (runId: string, id: string): boolean => !!state.steering[runId]?.some((n) => n.id === id && n.zwischen) || !!state.session?.messages.some((m) => steerKennungen(m).includes(id))
/** Welle 47 "Jetzt senden": wartende Steuer-Nachricht sofort einspeisen - unterbricht nur die laufende Antwort des Modells, nicht den
 *  Auftrag. Aeltere PCs kennen den Kanal nicht (Fehler) -> Hinweis. */
export async function steerNow(runId: string, id: string): Promise<void> {
  try {
    const r = await call<{ ok: boolean; error?: string }>(CH.RUN_STEER_NOW, { runId, id })
    if (r?.ok) toast('Forge liest es jetzt.', 'info')
    else toast(r?.error ?? 'Die Nachricht wartet nicht mehr.', 'error')
  } catch (e) {
    toast(`Jetzt senden ging nicht (Forge am PC aktualisieren?): ${(e as Error).message}`, 'error')
  }
}
/** Welle 49: wartende Steuer-Nachricht zurueckziehen. Aeltere PCs kennen den Kanal nicht (Fehler) -> Hinweis. */
export async function steerCancel(runId: string, id: string): Promise<boolean> {
  try {
    const r = await call<{ ok: boolean; error?: string }>(CH.RUN_STEER_CANCEL, { runId, id })
    if (!r?.ok) { toast(STEER_TOO_LATE, 'error'); return false }
    settledSteer.add(id)
    vergissEigene(id)
    set((st) => ({ steering: withSteer(st.steering, runId, undefined, id) }))
    toast('Zurückgezogen', 'info')
    return true
  } catch (e) {
    toast(`Zurückziehen ging nicht (Forge am PC aktualisieren?): ${errText(e)}`, 'error')
    return false
  }
}
/** Welle 49: Text einer wartenden Steuer-Nachricht aendern. */
export async function steerEdit(runId: string, id: string, text: string): Promise<boolean> {
  try {
    const r = await call<{ ok: boolean; error?: string }>(CH.RUN_STEER_EDIT, { runId, id, text: text.trim() })
    if (!r?.ok) { toast(r?.error && !/angekommen/.test(r.error) ? r.error : STEER_TOO_LATE, 'error'); return false }
    set((st) => ({ steering: withSteer(st.steering, runId, { id, text: text.trim() }) }))
    const e = eigene.get(id)
    if (e) { e.n.text = text.trim(); merkeEigene(e.sid) }
    return true
  } catch (e) {
    toast(`Ändern ging nicht (Forge am PC aktualisieren?): ${errText(e)}`, 'error')
    return false
  }
}
/**
 * Welle 49: "Bearbeiten" waehrend des Laufs - der PC stoppt den Auftrag (kein Folgeauftrag), kuerzt den Verlauf vor die Nachricht
 * (Dateien bleiben) und gibt den Text zurueck; er steht dann im Eingabefeld. true = erledigt.
 */
export async function editDuringRun(o: { messageIndex: number; createdAt?: number; text?: string }): Promise<boolean> {
  const s = state.session
  if (!s) return false
  const runId = state.activeRunId
  editierte.add(s.id)
  try {
    const r = await call<{ session: Session; text: string; zitate?: NachrichtZitate; runIds: string[] }>(CH.RUN_EDIT_MESSAGE, { sessionId: s.id, messageIndex: o.messageIndex, ...(o.createdAt !== undefined ? { createdAt: o.createdAt } : {}), ...(o.text !== undefined ? { text: o.text } : {}), ...(runId ? { runId } : {}), files: false, keepCopy: false })
    for (const id of r.runIds) vergissUnterwegs(id)
    set((st) => ({
      ...(st.session?.id === s.id ? { session: mitNichtZugestellten(r.session) } : {}),
      ...(st.activeRunId && r.runIds.includes(st.activeRunId) ? { activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, waitSince: null, waitProgress: null, waitMarks: [] } : {}),
      ...(eigenerText(r.text, r.zitate) ? { composerInsert: { text: eigenerText(r.text, r.zitate), nonce: (st.composerInsert?.nonce ?? 0) + 1 } } : {})
    }))
    holeZitate(s.id, alsEntwurf(r.zitate)) // Welle 74: Zitate kommen als Karten zurueck
    toast('Angehalten. Ändere die Nachricht und sende sie neu.', 'success')
    return true
  } catch (e) {
    toast(`Bearbeiten ging nicht (Forge am PC aktualisieren?): ${errText(e)}`, 'error')
    return false
  } finally {
    editierte.delete(s.id)
  }
}
/** Nachricht fuer NACH dem laufenden Auftrag einreihen. */
export function queueLater(sessionId: string, text: string, zitate?: NachrichtZitate, beigaben?: Beigaben): void {
  if (zitate) merkeZitate(text, zitate)
  if (beigaben) merkeBeigaben(text, beigaben)
  set((st) => ({ queued: { ...st.queued, [sessionId]: [...(st.queued[sessionId] ?? []), text] } }))
  merkeEingereihte(sessionId)
}
/** Welle 74: Android beendet die App oft von selbst - Eingereihtes steht danach als „Nicht zugestellt“ im Chat, statt weg zu sein. */
function merkeEingereihte(sessionId: string): void {
  const at = Date.now()
  const im = [...eigene.values()].filter((x) => x.sid === sessionId).map((x) => x.n) // wartet im laufenden Auftrag
  merkeWartende(sessionId, [...im, ...(state.queued[sessionId] ?? []).map((text, i) => { const z = zitateZu(text); return { text, at: at + i, ...(z ? { zitate: z } : {}), ...beigabenZu(text) } })])
}

/** Welle 14: Plan -> "Umsetzen" (letzte Antwort = Plan -> Todo-Liste). Im Modus Plan wechselt die App auf Auto. */
export async function implementPlan(sessionId: string): Promise<void> {
  if (state.session?.id !== sessionId || state.activeRunId) return
  if (state.mode === 'plan') set({ mode: 'auto' })
  await send(PLAN_IMPLEMENT_TEXT, { fromPlan: true })
}
/** Welle 14: Plan -> "Ändern": Modus Plan fuer die naechste Nachricht, Eingabefeld fokussieren. */
export function revisePlan(): void {
  set((st) => ({ mode: 'plan', composerFocus: st.composerFocus + 1 }))
  toast('Schreib, was am Plan anders sein soll – Forge plant neu (Modus Plan).', 'info')
}

/** Welle 24: Laeufe, deren Karte "Weiter" schon geschlossen/fortgesetzt ist, und Chats mit Absturz-Hinweis vom PC. */
const dismissedOffers = new Set<string>()
const interruptedOffers = new Set<string>()
/** Welle 24: Karte "Weiter" aus der Laufliste ergaenzen (Laufende verpasst, z. B. App im Hintergrund). */
function syncOffers(runs: RunSummary[]): void {
  const next = offersFromRuns(runs, state.continueOffer, dismissedOffers)
  if (next !== state.continueOffer) set({ continueOffer: next })
}
/** Welle 24: Auftraege, die beim letzten Beenden von Forge noch liefen -> Karte "Weiter" (aeltere PCs kennen den Kanal nicht). */
async function loadInterrupted(): Promise<void> {
  let list: InterruptedRun[] = []
  try { list = await call<InterruptedRun[]>(CH.RUN_INTERRUPTED) } catch { return }
  if (!Array.isArray(list) || !list.length) return
  for (const r of list) if (!state.continueOffer[r.sessionId] && !dismissedOffers.has(r.runId)) interruptedOffers.add(r.sessionId)
  const next = offersFromInterrupted(list, state.continueOffer, dismissedOffers)
  if (next !== state.continueOffer) set({ continueOffer: next })
}

/** Welle 13c: Karte "Weiter" schliessen. */
export function clearContinueOffer(sessionId: string): void {
  const cur = state.continueOffer[sessionId]
  if (!cur) return
  // Welle 24: geschlossen bzw. fortgesetzt - nicht aus der Laufliste wieder anbieten; Absturz-Hinweis auch am PC schliessen
  dismissedOffers.add(cur.runId)
  if (interruptedOffers.delete(sessionId)) void call(CH.RUN_INTERRUPTED_DISMISS, { sessionId }).catch(() => undefined)
  set((st) => {
    const next = { ...st.continueOffer }
    delete next[sessionId]
    return { continueOffer: next }
  })
}
/** Welle 13c: "Weiter" - setzt die unvollstaendige/abgebrochene Aufgabe mit dem gespeicherten Verlauf fort (wie am PC). */
export async function continueRun(sessionId: string): Promise<void> {
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send('weiter', { fortsetzen: 'weiter' })
}
/** Welle 18b: Karte "Schleife erkannt" -> "Anders versuchen" (der Agent am PC haengt den Hinweis auf einen anderen Ansatz an). */
export async function retryDifferent(sessionId: string): Promise<void> {
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send(LOOP_RETRY_TEXT, { fortsetzen: 'anders' })
}
/** Welle 18b: Karte "Schleife erkannt" -> "Stopp": der Auftrag bleibt angehalten, nur die Karte schliessen. */
export function stopAfterLoop(sessionId: string): void {
  clearContinueOffer(sessionId)
  toast('Auftrag bleibt angehalten. Du kannst unten eine neue Anweisung schreiben.', 'info')
}

export function removeQueued(sessionId: string, i: number): void {
  set((st) => ({ queued: { ...st.queued, [sessionId]: (st.queued[sessionId] ?? []).filter((_, k) => k !== i) } }))
  merkeEingereihte(sessionId)
}

function flushQueue(sessionId: string): void { sendQueued(sessionId, 0) }
/** Eingereihte Nachricht jetzt senden (nach dem Auftrag von selbst, nach „Anhalten“ mit „Jetzt“). */
export function sendQueued(sessionId: string, i: number): void {
  if (state.activeRunId || state.session?.id !== sessionId) return
  const next = (state.queued[sessionId] ?? [])[i]
  if (next === undefined) return
  removeQueued(sessionId, i)
  const zitate = zitateZu(next), b = beigabenZu(next)
  void send(next, { ...(zitate ? { zitate } : {}), ...(b?.dateien ? { attachments: b.dateien } : {}), ...(b?.bilder ? { imageChips: b.bilder } : {}) })
}

/**
 * Sync-Fix PC/App: „Stopp“ stoppt am PC den Auftrag DIESER Unterhaltung. Die App kennt ihn evtl. unter einer veralteten ID
 * (Ende verpasst, wartender statt laufender Auftrag) - dann meldet der PC „lief nicht“ (ok: false); die App holt die aktuelle
 * Laufliste und stoppt den Auftrag, der dort wirklich laeuft. Als gestoppt gilt er erst mit dem Laufende vom PC (done/aborted).
 */
export async function abortRun(): Promise<void> {
  const id = state.activeRunId
  const sid = state.session?.id
  if (!id) return
  // Ohne Leitung wartete der Aufruf stumm: gleich sagen, dass das Anhalten jetzt nicht geht
  if (state.conn !== 'connected') { toast('Keine Verbindung. Der Auftrag läuft am PC weiter.', 'info'); return }
  try {
    const r = await call<{ ok?: boolean } | null>(CH.RUN_ABORT, id)
    if (!r || r.ok !== false || !sid) return // aeltere PCs antworten ohne Ergebnis
    const runs = await call<RunSummary[]>(CH.RUN_LIST)
    onRuns(runs)
    const live = liveRunFor(runs, sid)
    if (live && live.runId !== id) {
      set({ activeRunId: live.runId })
      const r2 = await call<{ ok?: boolean } | null>(CH.RUN_ABORT, live.runId)
      if (!r2 || r2.ok !== false) return
    }
    if (!live) {
      // Am PC laeuft in diesem Chat nichts mehr: die App hatte das Ende verpasst - Anzeige auf den Stand des PCs bringen
      if (state.activeRunId === id) set({ activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, waitSince: null, waitProgress: null, waitMarks: [] })
      toast('Am PC läuft in diesem Chat kein Auftrag mehr.', 'info')
      if (state.session?.id === sid) void openSession(sid)
      return
    }
    toast('Anhalten kam am PC nicht an. Bitte noch einmal.', 'error')
  } catch (e) { toast(`Anhalten kam am PC nicht an: ${errText(e)}`, 'error') }
}

/** rule (Welle 14): Befehl dauerhaft fuer das Projekt erlauben ("Immer erlauben: npm test", verwaltbar am PC). */
export async function replyPermission(p: PermissionPrompt, allow: boolean, always: boolean, rule?: string): Promise<void> {
  set((s) => ({ permissions: s.permissions.filter((x) => !(x.runId === p.runId && x.call.id === p.call.id)) }))
  try {
    await call(CH.PERMISSION_REPLY, { runId: p.runId, callId: p.call.id, allow, always, ...(allow && rule ? { rule } : {}) })
    if (allow && rule) toast(`In diesem Projekt dauerhaft erlaubt: ${rule}`, 'success')
  } catch (e) { toast(errText(e), 'error') }
}

/** Welle 21: Antwort auf eine Rueckfrage (ask_user) ueber den Fernzugriff. Kam sie nicht an, erscheint das Sheet wieder. */
export async function replyAsk(p: AskPrompt, answers: AskAnswer[]): Promise<void> {
  set((s) => ({ asks: s.asks.filter((x) => !(x.runId === p.runId && x.askId === p.askId)) }))
  try {
    const ok = await call<boolean>(CH.ASK_REPLY, { runId: p.runId, askId: p.askId, answers })
    if (ok === false) toast('Die Frage war schon beantwortet bzw. der Auftrag ist beendet.', 'info')
  } catch (e) {
    toast(`Antwort nicht übermittelt: ${errText(e)}`, 'error')
    set((s) => (s.asks.some((x) => x.runId === p.runId && x.askId === p.askId) ? {} : { asks: [...s.asks, p] }))
  }
}

/** Welle 21: Karte "Schleife erkannt" -> "Sonstiges": eigene Anweisung, Forge setzt damit fort. */
export async function continueWith(sessionId: string, text: string): Promise<void> {
  const t = text.trim()
  if (!t) return
  clearContinueOffer(sessionId)
  if (state.session?.id !== sessionId) return
  await send(t)
}

export function setMode(mode: Mode): void { set({ mode }) }

/** Welle 84: Ein Auftrag endet, und die Nachricht, mit der er beginnen sollte, steht immer noch aus: angehalten = zurueck ans Eingabefeld, sonst nicht
 *  zugestellt. (Aus der Anzeige nimmt sie der Reducer.) */
function folgeVerfehlt(e: Extract<RunEvent, { type: 'done' | 'error' }>): void {
  const sid = state.runs.find((r) => r.runId === e.runId)?.sessionId ?? (e.runId === state.activeRunId ? state.session?.id : undefined)
  for (const v of (sid && state.folgt[sid]) || []) {
    const m = v.von === e.runId ? undefined : eigene.get(v.id)
    if (!m) continue
    vergissEigene(v.id)
    if (e.type === 'done' && e.status === 'aborted') { zurueckNachStopp(m.sid, m.n); continue }
    const n = nichtZugestellt(m.sid, m.n)
    if (state.session?.id === m.sid) set({ session: { ...state.session, messages: [...state.session.messages, nichtZugestellteZeile(n)] } })
  }
}

export function handleEvent(e: RunEvent): void {
  if (e.type === 'steer' && e.zitate) merkeZitate(e.text, e.zitate)
  if (e.type === 'tool_output') { ausgabeKam(e.callId, e.text); return }
  if (e.type === 'token' && e.runId === state.activeRunId) tokenKam(e.text)
  if (!e || typeof e !== 'object') return
  if (e.type === 'steer' && e.state !== 'pending') {
    if (settledSteer.size > 500) settledSteer.clear()
    settledSteer.add(e.id)
    const m = eigene.get(e.id)
    // Welle 84: der naechste Auftrag beginnt gleich damit - bis die Nachricht in seinem Verlauf steht, gehoert sie noch uns
    if (e.state !== 'deferred' || !e.zwischen) vergissEigene(e.id)
    if (e.state === 'dropped') { if (m) zurueckNachStopp(m.sid, m.n); else if (verworfen.size < 200) verworfen.add(e.id) }
  }
  if (e.type === 'message' && e.message.role === 'user') steerKennungen(e.message).forEach(vergissEigene)
  if (e.type === 'done' || (e.type === 'error' && e.fatal)) folgeVerfehlt(e)
  const weg = unterwegsNach(e) // gescheitert oder angehalten, bevor sie im Verlauf stand
  if (weg && editierte.has(weg.chat)) holeNichtZugestellte(weg.chat, weg.n.at)
  // Welle 77: selbst angehalten, waehrend der Auftrag noch wartete - der Text steht wieder im Eingabefeld (ein Plan bleibt „Nicht zugestellt“: nur
  // „Noch einmal senden“ schickt ihn wieder als Plan)
  else if (weg && e.type === 'done' && !weg.n.einmal && !weg.n.fromPlan && !weg.n.fortsetzen && state.session?.id === weg.chat) {
    holeNichtZugestellte(weg.chat, weg.n.at)
    set({ session: { ...state.session, messages: state.session.messages.filter((m) => !(m.role === 'user' && m.createdAt === weg.n.at && !m.runId)) } })
    insFeld(weg.chat, weg.n)
    toast('Deine Nachricht steht wieder im Eingabefeld.', 'info')
  }
  const { patch, effects } = reduceEvent(state, e)
  if (Object.keys(patch).length) set(patch)
  // Dieselbe Kennung wie in verpasst(): kommt der Schnappschuss danach, meldet er es nicht noch einmal
  runEffects(effects, e.type === 'done' ? `lauf:${e.runId}` : e.type === 'permission_request' ? `frei:${e.runId}:${e.call.id}` : e.type === 'ask_user' ? `frage:${e.askId}` : null)
}

function runEffects(fx: Effects, meldeId: string | null = null): void {
  if (fx.toast) toast(fx.toast.text, fx.toast.kind)
  if (fx.notify) melde(meldeId, fx.notify)
  if (fx.refreshSessions) void refreshSessions()
  if (fx.reloadSession) {
    const id = fx.reloadSession
    void call<Session>(CH.SESSION_GET, id).then((fresh) => { if (state.session?.id === fresh.id) set({ session: mitNichtZugestellten(fresh) }) })
      .catch(() => undefined).finally(() => { if (fx.flushQueue) flushQueue(fx.flushQueue) })
  } else if (fx.flushQueue) {
    const id = fx.flushQueue
    setTimeout(() => flushQueue(id), 0)
  }
}

// ---------------------------------------------------------------------------
// Status, Gedaechtnis
// ---------------------------------------------------------------------------
export async function refreshServer(): Promise<void> {
  try { set({ serverStatus: await call<ServerStatus>(CH.SERVER_STATUS) }) } catch { /* egal */ }
}
export async function startServer(): Promise<void> {
  set({ serverBusy: true })
  try {
    const r = await call<ServerStartResult>(CH.SERVER_START)
    set({ serverStatus: r.status })
    if (!r.ok) toast(r.error.message, 'error')
  } catch (e) { toast(errText(e), 'error') } finally { set({ serverBusy: false }) }
}
export async function stopServer(): Promise<void> {
  set({ serverBusy: true })
  try { set({ serverStatus: await call<ServerStatus>(CH.SERVER_STOP) }) } catch (e) { toast(errText(e), 'error') } finally { set({ serverBusy: false }) }
}
export async function setKeepAwake(on: boolean): Promise<void> {
  set({ keepAwake: on })
  try { set({ keepAwake: await call<boolean>(CH.KEEP_AWAKE_SET, on) }) } catch (e) { set({ keepAwake: !on }); toast(errText(e), 'error') }
}
export async function loadUsage(range: UsageRange): Promise<void> {
  try { set({ usage: await call<UsageOverview>(CH.USAGE_STATS, { range }) }) } catch (e) { toast(errText(e), 'error') }
}
export async function refreshModels(): Promise<void> {
  try { set({ modelsInfo: await call<ModelsInfo>(CH.MODELS_INFO, { refresh: true }) }) } catch (e) { toast(errText(e), 'error') }
}
/** Welle 78: beim Oeffnen der Auswahl still nachfragen: erst, was der PC schon weiss, dann frisch vom Modell-Server - seine Modell-Liste kann sich
 *  geaendert haben (Welle 81), und Denkstufen eines geladenen, noch unbekannten Modells liest er dabei gleich (Welle 79). */
export async function modelleNachfragen(): Promise<void> {
  try {
    set({ modelsInfo: await call<ModelsInfo>(CH.MODELS_INFO, { refresh: false }) })
    const neu = await call<ModelsInfo>(CH.MODELS_INFO, { refresh: true })
    if (neu.status === 'ok') set({ modelsInfo: neu })
  } catch { /* der letzte Stand bleibt */ }
}
export async function refreshMemory(): Promise<void> {
  try { set({ memory: await call<MemoryPoint[]>(CH.MEMORY_LIST) }) } catch { /* egal */ }
}

// ---------------------------------------------------------------------------
// Aenderungen/git-Checkpoints, Vorwaermen, Projekte
// ---------------------------------------------------------------------------
export async function loadChanges(runId: string): Promise<RunChanges | null> {
  try { return await call<RunChanges>(CH.RUN_CHANGES, runId) } catch (e) { toast(errText(e), 'error'); return null }
}
async function changeAction(ch: string, arg: unknown, ok: string): Promise<RunChanges | null> {
  try {
    const r = await call<RunChanges>(ch, arg)
    toast(ok, 'success')
    if (state.session) void call<Session>(CH.SESSION_GET, state.session.id).then((fresh) => { if (state.session?.id === fresh.id) set({ session: mitNichtZugestellten(fresh) }) }).catch(() => undefined)
    return r
  } catch (e) { toast(errText(e), 'error'); return null }
}
export const undoRun = (runId: string): Promise<RunChanges | null> => changeAction(CH.RUN_UNDO, runId, 'Zurückgenommen')
export const gitCommit = (runId: string, message: string): Promise<RunChanges | null> => changeAction(CH.RUN_GIT_COMMIT, { runId, message }, 'Eingecheckt, nur auf deinem PC')
export const gitUndo = (runId: string): Promise<RunChanges | null> => changeAction(CH.RUN_GIT_UNDO, runId, 'Zurückgesetzt')
export const sandboxAktion = (runId: string, was: 'uebernehmen' | 'verwerfen'): Promise<RunChanges | null> => changeAction(was === 'uebernehmen' ? CH.RUN_SANDBOX_APPLY : CH.RUN_SANDBOX_DISCARD, runId, was === 'uebernehmen' ? 'Übernommen' : 'Verworfen')
export async function prewarm(): Promise<void> {
  const s = state.session
  if (!s || state.activeRunId) return
  try {
    const r = await call<PrewarmResult>(CH.RUN_PREWARM, { sessionId: s.id, mode: state.mode, model: state.model || s.model })
    if (r.ok) toast('Vorab eingelesen, die nächste Antwort beginnt schneller', 'success')
    else toast(r.skipped === 'busy' ? 'Nicht vorab eingelesen: Ein Auftrag läuft' : r.skipped === 'server' ? 'Nicht vorab eingelesen: Der Modell-Server ist aus' : r.skipped === 'off' ? 'Vorab einlesen ist am PC ausgeschaltet' : 'Nicht vorab eingelesen', 'info')
  } catch (e) { toast(errText(e), 'error') }
}
export async function refreshProjects(): Promise<void> {
  try { set({ projects: await call<string[]>(CH.PROJECTS_LIST) }); chatsMerken() } catch { /* egal */ }
}
/**
 * Welle 18c: Projekt dauerhaft loeschen (wie am PC): die Chats des Projekts mitloeschen ('delete') oder nach "Ohne Projekt"
 * verschieben ('move'). Der Ordner am PC und gelerntes Wissen bleiben immer erhalten. Rueckgabe: true = geloescht.
 */
export async function deleteProject(cwd: string, chats: ProjectChatsAction): Promise<boolean> {
  let r: ProjectDeleteResult
  try {
    r = await call<ProjectDeleteResult>(CH.PROJECT_DELETE, { cwd, chats })
  } catch (e) {
    const msg = errText(e)
    // aelterer PC: Kanal unbekannt bzw. nicht freigegeben
    toast(/Nicht erlaubt|Unbekannter Kanal/.test(msg) ? 'Der PC kennt „Projekt löschen“ noch nicht – bitte Forge am PC aktualisieren.' : `${chats === 'move' ? 'Aus der Liste nehmen' : 'Löschen'} ging nicht: ${msg}`, 'error')
    return false
  }
  set({ projects: r.projects })
  const open = state.session
  if (open && !open.noFolder && samePath(open.cwd, cwd)) {
    if (chats === 'delete') set({ session: null, activeRunId: null, liveContent: '', liveReasoning: '', liveStep: null, ...(state.screen === 'chat' ? { screen: 'sessions' as Screen } : {}) })
    else void openSession(open.id) // verschoben: neu laden (jetzt "Ohne Projekt")
  }
  await refreshSessions()
  const n = chats === 'delete' ? r.deleted : r.moved
  const wie = `${n} ${n === 1 ? 'Chat' : 'Chats'}`
  toast(chats === 'move' ? `${basename(cwd)} ist aus der Liste.${n ? ` ${wie} ${n === 1 ? 'steht' : 'stehen'} jetzt unter „Ohne Ordner“.` : ''}`
    : `${basename(cwd)}${n ? ` und ${wie}` : ''} gelöscht. Der Ordner am PC bleibt.`, 'success')
  return true
}

// ---------------------------------------------------------------------------
// Welle 15: Auto-Update der App (Release forge-remote; lib/updater.ts, natives Plugin ForgeUpdate)
// ---------------------------------------------------------------------------
let updater: AppUpdater | null = null
let updaterInit: Promise<void> | null = null
let updToken = ''
let updAuto = true
let expiryWarned = false

/** Updater anlegen (App-Start). Token und Schalter liegen in Preferences (privater App-Speicher). */
export function initUpdates(native?: UpdateNative): Promise<void> {
  if (updaterInit) return updaterInit
  updaterInit = (async () => {
    const prefs = await loadUpdatePrefs()
    updToken = prefs.token
    updAuto = prefs.autoCheck
    const pause = prefs.pause ?? null
    updater = new AppUpdater({
      current: { build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : 0, hotfix: typeof __FORGE_HOTFIX__ === 'number' ? __FORGE_HOTFIX__ : 0, sha: typeof __FORGE_SHA__ === 'string' ? __FORGE_SHA__ : '' },
      native: native ?? capacitorUpdateNative(),
      token: () => updToken,
      autoCheck: () => updAuto,
      onStatus: applyUpdateStatus,
      savePending: savePendingApk,
      loadPending: loadPendingApk,
      pause: () => pause,
      setPause: (p) => saveUpdatePause(p),
      log: (m) => console.log(m)
    })
    await updater.start()
  })()
  return updaterInit
}

/** Neuer Zustand vom Updater: einmalige Hinweise bei Wechseln (Token abgelehnt, laeuft bald ab, Fehler, neues Update). */
export function applyUpdateStatus(next: AppUpdateStatus): void {
  const prev = state.update
  const tokenToast = !!next.token.invalid && !prev?.token.invalid
  if (tokenToast) toast(next.message ?? 'Update-Token abgelaufen oder ungültig – neuen eintragen (in den Einstellungen unter „App-Update“).', 'error')
  const days = tokenDaysLeft(next.token.expiresAt)
  // Geht es auch ohne Token (Projekt oeffentlich), ist sein Ablauf egal; waehrend der Suche steht das noch nicht fest
  if (!expiryWarned && days !== null && days <= TOKEN_WARN_DAYS && !next.token.invalid && !next.ohneZugang && next.phase !== 'checking') {
    expiryWarned = true
    toast(`${days <= 0 ? 'Der Update-Token ist abgelaufen – neuen eintragen (in den Einstellungen unter „App-Update“).' : `Der Update-Token läuft in ${days} ${days === 1 ? 'Tag' : 'Tagen'} ab – rechtzeitig einen neuen eintragen (in den Einstellungen unter „App-Update“).`} ${ZUGANG_NUR_WENN_PRIVAT}`, 'info')
  }
  if (next.phase === 'error' && prev?.phase !== 'error' && next.message && !tokenToast) toast(`Update: ${next.message}`, 'error')
  if (prev?.available && !next.available && next.lastResult === 'aktuell' && next.message && prev.phase !== 'checking') toast(next.message, 'info')
  if (next.available && prev !== null && next.phase !== 'ready' && (!prev.available || vergleicheAusgabe(next.available, prev.available) !== 0)) toast(`Update ist da: ${ausgabeText(next.available)}`, 'info', { label: 'Ansehen', run: () => { void import('../blatt/Update').then((m) => m.updateFenster()) } })
  // Kein Angebot mehr: Karte zu (sonst ginge sie beim naechsten Angebot von selbst wieder auf)
  set(next.available ? { update: next } : { update: next, updateSheet: false })
}

export function openUpdateSheet(open: boolean): void { set({ updateSheet: open }) }

/** Warnknopf "Update-Token": Status-Bildschirm, Karte "Updates". */
export function showUpdatesCard(): void {
  set((s) => ({ updateSheet: false, screen: s.screen === 'pair' ? s.screen : 'set' as const, focusUpdates: s.focusUpdates + 1 }))
}

/** "Jetzt suchen" */
export async function checkUpdates(): Promise<void> {
  await initUpdates()
  try { await updater?.check() } catch (e) { toast(errText(e), 'error') }
}

/** "Jetzt aktualisieren" bzw. "Installieren" */
export async function installUpdate(): Promise<void> {
  await initUpdates()
  try { await updater?.install() } catch (e) { toast(errText(e), 'error') }
}

export async function cancelUpdate(): Promise<void> {
  try { await updater?.cancel() } catch (e) { toast(errText(e), 'error') }
}

/** Android-Einstellung "Unbekannte Apps installieren" fuer Forge oeffnen (danach geht es beim Zurueckkehren weiter). */
export async function openInstallSettings(): Promise<void> {
  try { await updater?.openInstallSettings() } catch (e) { toast(errText(e), 'error') }
}

/** App wieder im Vordergrund. */
export function updatesResume(): void {
  void updater?.resume().catch(() => undefined)
}

/** Token speichern ('' = entfernen); danach prueft die App sofort. false = ungueltig/nicht gespeichert. */
export async function setUpdateToken(raw: string): Promise<boolean> {
  let t: string
  try { t = normalizeToken(raw) } catch (e) { toast(errText(e), 'error'); return false }
  await initUpdates()
  try { await saveUpdateToken(t) } catch (e) { toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error'); return false }
  updToken = t
  expiryWarned = false
  toast(t ? 'Update-Token gespeichert – prüfe auf Updates …' : `Update-Token entfernt. ${ZUGANG_NUR_WENN_PRIVAT}`, t ? 'success' : 'info')
  await updater?.tokenChanged()
  return true
}

export async function setUpdateAuto(on: boolean): Promise<void> {
  await initUpdates()
  updAuto = on
  try { await saveUpdateAuto(on) } catch (e) { toast(`Speichern fehlgeschlagen: ${errText(e)}`, 'error') }
  updater?.settingsChanged()
}

/**
 * Welle 15: Update-Token vom PC (Einstellungen → Updates → „An Handy senden“). Kommt nur ueber die angemeldete
 * Fernzugriffs-Verbindung und nur, wenn der Benutzer es am PC ausloest; die App speichert ihn wie einen eingetippten.
 */
export async function receiveTokenFromPc(p: unknown): Promise<boolean> {
  const o = (p ?? {}) as { token?: unknown; pc?: unknown }
  if (typeof o.token !== 'string') return false
  let t: string
  try { t = normalizeToken(o.token) } catch (e) { toast(`Update-Token vom PC ungültig: ${errText(e)}`, 'error'); return false }
  if (!t) return false
  const pc = typeof o.pc === 'string' && o.pc.trim() ? o.pc.trim().slice(0, 60) : state.pcName || 'PC'
  await initUpdates()
  try { await saveUpdateToken(t) } catch (e) { toast(`Update-Token speichern fehlgeschlagen: ${errText(e)}`, 'error'); return false }
  updToken = t
  expiryWarned = false
  toast(`Update-Token vom PC „${pc}“ übernommen – prüfe auf Updates …`, 'success')
  void updater?.tokenChanged()
  return true
}

/** Nur Mock-Modus (?mock=1&update=1, erfundene Daten): Update-Knopf und Karte zeigen, ohne GitHub. */
export function mockUpdateState(which = 'idle'): void {
  const perm = which === 'perm'
  const phases: AppUpdateStatus['phase'][] = ['idle', 'checking', 'downloading', 'verifying', 'ready', 'installing', 'error']
  const phase: AppUpdateStatus['phase'] = perm ? 'ready' : phases.includes(which as AppUpdateStatus['phase']) ? which as AppUpdateStatus['phase'] : 'idle'
  const msg = perm ? PERMISSION_MESSAGE : phase === 'error' ? 'Prüfsumme stimmt nicht – Download verworfen, nichts wurde installiert.' : phase === 'installing' ? INSTALL_PROMPT_MESSAGE : 'Build 42 ist verfügbar.'
  set({
    update: {
      current: { build: 41, sha: 'aaaaaaa0000000000000000000000000000000aa' }, native: which !== 'idle', autoCheck: true,
      token: { set: true, expiresAt: '2027-06-30T12:00:00.000Z' }, phase, lastCheckAt: Date.now() - 60_000, lastResult: phase === 'error' ? 'fehler' : 'neu',
      message: msg, ...(phase === 'downloading' ? { progress: { received: 4_200_000, total: 9_800_000 } } : {}), ...(perm ? { needsPermission: true } : {}),
      available: {
        build: 42, sha: 'bbbbbbb1111111111111111111111111111111bb', date: '2026-10-15T08:30:00Z', file: 'Forge-Remote.apk', size: 9_800_000,
        changes: ['Demo: Oben in der Chat-Liste steht, wenn es eine neue App-Version gibt', 'Demo: Download mit Fortschritt und Prüfsumme', 'Demo: sehr lange Änderungszeile, damit man sieht, dass sie in der Karte sauber umbricht und nichts abgeschnitten wird'],
        olderOmitted: false, releaseUrl: 'https://github.com/void-c0de/Forge/releases/tag/forge-remote'
      }
    }
  })
}

/** Nur fuer Tests. */
export function resetForTests(): void { state = { ...initialState }; detachClient(); gemeldet.clear(); eigene.clear(); verworfen.clear(); settledSteer.clear() }

/** Nur fuer Tests: Updater vergessen. */
export function resetUpdatesForTests(): void { updater?.stop(); updater = null; updaterInit = null; updToken = ''; updAuto = true; expiryWarned = false }

/** Welle 30 Punkt 2: "Prüfung pausieren und weiterarbeiten?" beantworten bzw. "Vorziehen" (PC haelt den Halter des GPU-Platzes an). */
export async function gpuYield(runId: string, pause: boolean, remember = false): Promise<boolean> {
  try {
    return await call<boolean>(CH.RUN_GPU_YIELD, { runId, pause, ...(remember ? { remember: true } : {}) })
  } catch (e) {
    toast(errText(e), 'error')
    return false
  }
}
