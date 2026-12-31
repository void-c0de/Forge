// Run-Manager: startet AgentRun aus core, serialisiert GPU-Arbeit, leitet Events per IPC
import { setProjectToolPath } from '../core/tools/run_command'
import { emitToSinks } from './bus'
import { LaufPuffer, type LaufendStand } from '../core/lauf-puffer'
import { StromBuendel } from '../core/strom-buendel'
import { randomUUID } from 'node:crypto'
import { ForgeAgent, imagesOf } from '../core/agent'
import { IPC } from '../core/ipc-channels'
import { ausgabeText } from '../core/ausgabe'
import type { EffortCaps, EffortChoice, QualityProfile, EngineReport, Mode, RunEvent, RetitleResult, RunSummary, ToolCall, ChatMessage, ContextStats, RunOptions, PrewarmResult, PromptStart, Settings, SteerAnzeige, SteerMessage, PermissionDecision, AskAnswer, AskQuestion, QueueLearn } from '../core/types'
import { laufStand } from '../core/werkzeug-zahlen'
import { merkeLaufStand } from './werkzeug-zahlen'
import { effortMenu, resolveEffort, vornGilt } from '../core/effort'
import { askNotifyText, sanitizeAskAnswers } from '../core/ask'
import { freigabeArt } from '../core/freigabe-art'
import { loadSettings, saveSettings, dataDir } from './settings'
import { verifyChoiceOf, VERIFY_CHOICE_FILE } from '../core/verify/verify-choice'
import { pruefbefehle } from './pruefbefehl'
import { readGlobalRules } from './rules'
import { createKeywordRulesApi } from './keyword-rules'
import { ordnerErlauben, ordnerNein, satzFuer } from './ordner'
import { offeneAufrufeNachtragen } from '../core/offene-aufrufe'
import { getSession, appendMessages, saveSession, setMessageDelivery, setWunsch, applyAutoTitle, applyModelTitle, flushSession, merkeEigeneNachricht, wantTitle, workspaceDir, patchSession } from './sessions'
import { abzweigHinweis } from './fork'
import { titelAnzeige, titelStand } from '../core/title'
import { nachfrageBeenden, type TitelAntwort } from '../core/title-tag'
import { meldeTitel, titelAusNachfrage, titelFrageNachLauf, titelVon } from './titel'
import { deliveryTracker } from '../core/delivery'
import { isForeignPath } from '../core/paths/map'
import { killAllChildren } from '../core/tools/run_command'
import { killAllBackground } from '../core/tools/background'
import { addCommandRule, commandAllowedByRules, commandMatches, commandOfCall } from '../core/permissions'
import { planFromMessages } from '../core/prompts/plan'
import { memoryStore, serverManager, usageStore } from './services'
import { knowledgeApi } from './knowledge'
import { skillsApi } from './skills'
import { readAttachments } from './attachments'
import { zitatAnhaenge, zitateMitBildern } from './zitate'
import { auftragOhneZitat, zusammen, type NachrichtZitate } from '../core/zitat'
import { loadedResizer } from './images'
import { vorschauHinweis } from './preview-hinweis'
import { backupApi, finishRunBackup } from './backups'
import { befehlsHaken } from './preview-befehle'
import { recordStrayFiles } from './stray-files'
import { gitCheckpoints } from './git-checkpoints'
import { VorherRot } from '../core/verify/vorher-rot'
import { beginSandboxRun, sandboxes } from './sandbox'
import { notifyRunEvent } from './notify'
import { fertigMeldung, istZwischenstand } from '../core/mitteilung'
import { freigabeFrage } from '../core/freigabe'
import type { ProjectFolder, UsageEvent } from '../core/types'
import type { OrdnerSatz } from '../core/ordner'
import { AUTO_YIELD_BELOW, createGpuSlot, type GpuHolderInfo } from './gpu-slot'
import { fetchModelRunInfo, phaseLabel, serverFree } from '../core/llm/wait-watch'
import { WAIT_PHASE_END, HARNESS_VERIFY_ID, type WaitPhase } from '../core/types'
import { modelLoadState, resolveModelId, modelFallbackText } from './models'
import { modelHealthy } from './server'
import { hooksStateFor } from './hooks'
import { engineMemory, rememberedRamFit, rememberRamFit, rememberedPreserveReasoning, rememberPreserveReasoning } from './engine-info'
import { keepReasoningFor, thinkingWireOf, visionCapable, engineSummary, mtpStand, cacheGenauigkeit, fetchEngineInfo, onRamFitLearned, ramFitFor, ramFitText, runTemplateTest, setEngineInfo, setRamFit, setTemplateTest, templateTestFor, templateTestText, testAusProfil, modellProfilOf, denkbildOf, stufenAusListe, nullIstAus, samplingText, engineInfoFor, type EngineInfo } from '../core/llm/engine'
import { aufwandAngebot, kenntStufe, PROFIL_FASSUNG, type AufwandAngebot } from '../core/llm/modell-profil'
import { lerneProfil, profilBereit, profilFuer, vornFestlegen } from './modell-profile'
import { familyOf, istQwen, requestEffort, slotKey } from '../core/llm/openai-client'
import { familyLabel } from '../core/llm/model-caps'
import { ALL_TOOLS, toOpenAiTools } from '../core/tools/registry'
import { isFileEditTool } from '../core/tools/edit-tools'
import { sharedLspManager } from '../core/lsp/manager'
import { sharedMcpManager } from '../core/mcp/manager'
import { runElectronBrowserCheck } from './browser-check'
import { listPrueferTests } from '../core/verify/pruefer-manage'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { gedaechtnisAnhang } from '../core/memory/uebersicht'
import { RunMarker, RUN_MARKER_FILE } from './run-marker'
import { fileViewStore, VIEWS_DIR } from './compressed-views'
import { createIdleGate } from './idle-gate'
import { profileFor, profileOptions } from './quality-profile'
import { ChatSlotCache } from './chat-slots'
import { cleanupSlotFile } from './pruefer'
import { forgetSlot, lastOnSlot, slotOwnerTag, serverFehlerFor } from '../core/llm/kvcache'
import { slotAction } from '../core/llm/engine'
import { HintergrundSpur, type SpurZustand, type Weiche } from './hintergrund-spur'
import { sitzungsProzesse } from './prozesse'
import { isHybridModel } from '../core/llm/model-caps'
import { updater } from './updater-wire'
import { forgeFenster } from './forge-fenster'

export const agent = new ForgeAgent()
// Welle 39 Punkt 3: komprimierte Verlaufs-Staende ueberleben einen Neustart (gleiches Praefix wie vorher, keine neue Zusammenfassung)
agent.setViewStore(fileViewStore(() => join(dataDir(), VIEWS_DIR)))

/** Welle 18 C: Markierung laufender Auftraege im Datenordner (Hinweis "Weiter" nach einem Absturz bzw. Beenden mitten im Lauf). */
export const runMarker = new RunMarker(() => join(dataDir(), RUN_MARKER_FILE))

/**
 * Welle 13b: ein GPU-Slot fuer alles, was das Modell rechnen laesst - Auftraege, Lernen aus Dateien (learn.ts), Zusammenfassen
 * (CONTEXT_COMPRESS) und Vorwaermen. pump() wartet darauf; Vorwaermen weicht aus (wird abgebrochen bzw. ausgelassen).
 */
export const gpuSlot = createGpuSlot()

/** Welle 39 Punkt 1 / Welle 72: so lange ohne Tippen, Maus und Scrollen gilt der Benutzer als weg (automatischer Pruefer, Lernen aus
 *  Dateien, die ein Auftrag vorgemerkt hat). */
export const PRUEFER_IDLE_MS = 180_000
/** Leerlauf-Tor. Aktivitaet = echtes Signal aus Fenster und App (noteUser), Vorwaermen beim Tippen, jeder eigene Auftrag. */
export const userIdle = createIdleGate({ idleMs: PRUEFER_IDLE_MS, busy: () => isRunBusy() })
/** Welle 72: so lange nach dem letzten Tippen/Senden hat der Hauptchat "Pause" - dann rechnen Hintergrund-Aufgaben (/bg). Kurz, weil
 *  der Benutzer sie selbst gestartet hat; Lesen und Mausbewegung halten sie nicht auf. */
export const BG_IDLE_MS = 20_000
/** Welle 74: so lange nach „Im Hintergrund starten“ darf der Benutzer noch weitertippen, bevor es losgeht (danach zaehlt das Tippen am Auftrag nicht). */
export const BG_START_MS = 3000
export const chatIdle = createIdleGate({ idleMs: BG_IDLE_MS, busy: () => isRunBusy() })
/** Welle 74: Auftraege im Hintergrund rechnen am Stueck, sobald der Chat Pause hat. Der Pruefer arbeitet am Stueck - danach sind sie dran. */
export const spur: HintergrundSpur = new HintergrundSpur({
  gpuSlot,
  waitMainIdle: async (signal) => {
    for (;;) {
      await chatIdle.wait(signal)
      if (!warmBlocked(spurBlockt)) return
      await new Promise((r) => setTimeout(r, 500))
    }
  },
  mainRuns: () => runCount,
  onSlot: async (runId) => {
    const l = laeufe.get(runId)
    if (l) await chatSlots.switchTo(l.q.sessionId, { ...loadSettings().model, model: l.q.model || sessionModelId(l.q.sessionId) })
  },
  onBlockEnd: () => { void rewarmLastChat() },
  onState: (runId, z) => zuhoerer?.zustand(runId, z),
  onRepeat: (runId) => broadcast(IPC.RUN_EVENT, { type: 'round_restart', runId } satisfies RunEvent)
})
/** Welle 72: der Benutzer arbeitet gerade (PC oder App). typing = er tippt bzw. sendet, sonst Maus/Scrollen. */
export function noteUser(typing = false): void {
  userIdle.note()
  if (typing) chatIdle.note()
}
/** Welle 72: Zaehler der Auftraege (auch Fix-Laeufe) - Hintergrund-Aufgaben merken daran, dass ihr Block unterbrochen wurde. */
let runCount = 0

/**
 * Welle 39 Punkt 4: KV-Cache je Chat beim Chatwechsel sichern/laden (Einstellung agent.chatSlots, nur mit --slot-save-path).
 * Vor dem Vorwaermen bzw. einem Auftrag eines anderen Chats wird der Platz des bisherigen Chats gesichert, eine vorhandene Sicherung
 * des Ziel-Chats geladen; das Vorwaermen danach zeigt ueber cache_n, ob es traf (sonst bis zum Neustart aus).
 */
export const chatSlots = new ChatSlotCache<Settings['model']>({
  enabled: (m) => loadSettings().agent.chatSlots !== false && !!engineInfoFor(slotKey(m))?.slotSavePath,
  onSlot: (m) => {
    // Welle 72: aus dem KV-Register - auch eine Hintergrund-Aufgabe ('bg:<id>') hat einen eigenen Stand, nie den des Chats
    const e = lastOnSlot(slotKey(m))
    const tag = e && !e.aborted ? slotOwnerTag(slotKey(m)) : undefined
    const id = tag?.startsWith('main:') ? tag.slice(5) : tag
    return id && !id.startsWith('entwurf:') ? id : undefined
  },
  save: (m, file) => slotAction(m, 'save', file),
  restore: (m, file) => slotAction(m, 'restore', file),
  cleanup: (file) => {
    try { cleanupSlotFile(engineInfoFor(slotKey(loadSettings().model))?.slotSavePath, file) } catch { /* Ordner fremd */ }
  },
  indexFile: () => join(dataDir(), 'chat-slots.json')
})

/** Welle 39 Punkt 4: beim Beenden den Platz des zuletzt aktiven Chats sichern (nur wenn frei und wirksam). null = nichts zu tun. */
export function saveChatSlotOnQuit(timeoutMs = 15_000): Promise<void> | null {
  try {
    if (isRunBusy() || !lastActiveSessionId) return null
    const settings = loadSettings()
    const id = lastActiveSessionId
    const model = { ...settings.model, model: sessionModelId(id) || settings.model.model }
    if (!chatSlots.enabled(model) || chatSlots.onSlotFor(model) !== id) return null
    const release = gpuSlot.tryAcquire('Nachwärmen')
    if (!release) return null
    const save = chatSlots.saveSession(id, model).then(() => undefined, () => undefined)
    return Promise.race([save, new Promise<void>((r) => setTimeout(r, timeoutMs))]).finally(release)
  } catch {
    return null
  }
}

interface Pending {
  // Welle 14 Teil 2: true/false oder Teilannahme (nur ausgewaehlte Aenderungsbloecke)
  resolve: (answer: boolean | PermissionDecision) => void
  call: ToolCall
}

interface QueuedRun {
  runId: string
  sessionId: string
  userInput: string
  mode: Mode
  model: string
  attachments?: string[] // Welle 6: absolute Pfade
  zitate?: NachrichtZitate // Welle 74: zitierte Stellen (stehen vorn in userInput), ihre Bilder als volle Pfade
  keepSessionMode?: boolean // Welle 7: Modus gilt nur fuer diesen Lauf (/plan), die Sitzung behaelt ihren Modus
  fromPlan?: boolean // Welle 14: "Umsetzen" - die letzte Antwort (der Plan) wird zur Todo-Liste
  fortsetzen?: 'weiter' | 'anders' // Welle 85: Knopf „Weitermachen“ bzw. „Anders versuchen“ (Befehl statt erkanntem Wort)
  gedaechtnisEintrag?: string // Welle 85: Knopf „Weiterbauen“ - dieser Eintrag liegt als Anhang „Gedächtnis: <Titel>“ bei
  fresh?: boolean // Welle 27 Punkt 1: Fix-Lauf des Pruefers mit frischem kleinem Kontext
  profile?: QualityProfile // Welle 39 Punkt 6: Qualitaetsprofil nur fuer diesen Lauf (fehlt = Chat bzw. Einstellung)
  effort?: EffortChoice // Welle 40: Aufwand nur fuer diesen Lauf (fehlt = Chat bzw. Einstellung)
  sandbox?: boolean // Welle 46c: Sandkasten-Lauf nur fuer diesen Auftrag an/aus (fehlt = Einstellung agent.sandbox)
  ended?: boolean // Welle 72: Laufende gemeldet, es laeuft nur noch das Lernen (weicht einem neuen Auftrag sofort)
  nachHinten?: boolean // Welle 74: „In den Hintergrund“, waehrend er noch auf den GPU-Slot wartete
  zwischen?: boolean // Welle 84: „Zwischendurch antworten“, wie es beim Start dieses Auftrags eingestellt war (fehlt = noch nicht gestartet)
  steerId?: string // Welle 84: Folgeauftrag aus wartenden Nachrichten - ihre Kennungen
}

/** Welle 74: ein gestarteter Auftrag, vorne (haelt den GPU-Slot) oder im Hintergrund (holt ihn je Modellaufruf, siehe hintergrund-spur.ts). */
interface Lauf {
  q: QueuedRun
  summary: RunSummary
  pre: AbortController
  weiche: Weiche
  /** GPU-Slot, solange der Auftrag vorne ist. */
  release: (() => void) | null
}
const laeufe = new Map<string, Lauf>()

/** Welle 74: Zuhoerer fuer Auftraege im Hintergrund (bg-tasks-wire.ts fuehrt die Liste). */
export interface HintergrundZuhoerer {
  hinten(summary: RunSummary, o: { neu: boolean; prompt: string }): void
  vorne(runId: string): void
  ereignis(runId: string, e: RunEvent): void
  zustand(runId: string, z: SpurZustand): void
  ende(summary: RunSummary): void
  /** Irgendein Auftrag dieses Chats ist zu Ende (auch vorne). */
  vorbei(sessionId: string): void
}
let zuhoerer: HintergrundZuhoerer | null = null
export function setHintergrundZuhoerer(z: HintergrundZuhoerer | null): void { zuhoerer = z }

/** Welle 14: Nachricht waehrend des Laufs (Steuern), wartet auf die naechste Modellrunde. paths = Anhaenge fuer einen Folgeauftrag. */
interface SteerItem extends SteerMessage { paths?: string[]; at: number; zwischen: boolean }

const summaries = new Map<string, RunSummary>()
const pending = new Map<string, Pending>() // key: runId:callId
const alwaysAllow = new Map<string, Set<string>>() // runId -> Arten (core/freigabe-art.ts)
/** Welle 21: offene Rueckfragen (Tool ask_user), key: runId:askId. Ohne Zeitlimit; Stopp beantwortet sie mit null. */
const pendingAsks = new Map<string, { resolve: (a: AskAnswer[] | null) => void; runId: string; askId: string; questions: AskQuestion[] }>()
const queue: QueuedRun[] = []
let active: QueuedRun | null = null
/** Welle 74: arbeitet dieser Chat noch im Hintergrund? Ein weiterer Auftrag fuer ihn wartet, bis das fertig ist (nie zwei Laeufe in einem Verlauf). */
const chatBelegt = (q: QueuedRun): boolean => [...laeufe.values()].some((l) => l.q.sessionId === q.sessionId && l.q.runId !== q.runId && l.weiche.hinten && !l.q.ended)
/** Welle 14: runId -> Nachrichten waehrend des Laufs, die der Agent noch nicht eingespeist hat. */
const steerQueues = new Map<string, SteerItem[]>()
/** Welle 74: was gerade noch wartet - die App gleicht damit nach einer Luecke ab, was aus ihren Nachrichten wurde. */
export const steerStand = (): Record<string, ({ id: string; text: string; zitate?: NachrichtZitate } & SteerAnzeige)[]> => Object.fromEntries([...steerQueues].filter(([, l]) => l.length).map(([r, l]) => [r, l.map((x) => ({ id: x.id, text: x.text, ...(x.zitate ? { zitate: x.zitate } : {}), ...anzeigeVon(x) }))]))
/** Welle 84: was die wartende Blase im Chat zeigt. Ohne „Zwischendurch antworten“ bleibt es bei der Zeile ueber dem Eingabefeld (nichts dazu). */
function anzeigeVon(x: SteerItem): SteerAnzeige {
  if (!x.zwischen) return {}
  const names = (x.attachments ?? []).filter((a) => !a.image).map((a) => a.name)
  const images = imagesOf(x.attachments)
  return { zwischen: true, at: x.at, ...(names.length ? { attachments: names } : {}), ...(images.length ? { images } : {}) }
}
const steerEreignis = (runId: string, x: SteerItem, state: 'pending' | 'deferred' | 'dropped' | 'cancelled'): RunEvent =>
  ({ type: 'steer', runId, id: x.id, text: x.text, state, ...(state === 'pending' && x.zitate ? { zitate: x.zitate } : {}), ...(state === 'pending' ? anzeigeVon(x) : x.zwischen ? { zwischen: true } : {}) })
/** Pruefung Welle 14: Forge wird beendet - keine neuen Auftraege mehr starten (auch keinen Folgeauftrag aus Steuer-Nachrichten). */
let shuttingDown = false
/** Welle 13b: Abbruch eines Auftrags, der noch vor dem Agenten steht (wartet auf den GPU-Slot, Serverstart, Modell laedt).
 *  Pruefung 13b: gilt bis zum Laufende - sonst wirkte "Stopp" waehrend "Modell wird geladen" nicht (agent.abort kennt den Lauf noch nicht). */
let activeWait: AbortController | null = null

/** Welle 74: Text des Modells geht gebuendelt hinaus (Fenster und App), alles andere sofort und in der richtigen Reihenfolge. */
const strom = new StromBuendel((e) => broadcastNow(IPC.RUN_EVENT, e))
function broadcast(channel: string, payload: unknown): void {
  if (channel === IPC.RUN_EVENT) strom.nimm(payload as RunEvent)
  else broadcastNow(channel, payload)
}
/** Was laufende Auftraege gerade schreiben - fuer das Fenster nach dem Neuladen (IPC.RUN_LIVE). */
const puffer = new LaufPuffer()
export const laufendStand = (): LaufendStand => ({ ...puffer.stand(), steer: steerStand() })
function broadcastNow(channel: string, payload: unknown): void {
  if (channel === IPC.RUN_EVENT) puffer.nimm(payload as RunEvent)
  for (const w of forgeFenster()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
  emitToSinks(channel, payload) // Fernzugriff (Android-App)
}

/** keyword_rules: Aenderungen an den eigenen Stichwoertern speichern und nur an die lokalen Fenster melden (Einstellungen enthalten Geheimnisse). */
const keywordsApi = createKeywordRulesApi({
  load: loadSettings,
  save: saveSettings,
  notify: (s) => {
    for (const w of forgeFenster()) w.webContents.send(IPC.SETTINGS_CHANGED, s)
  }
})

/** Offene Freigabe-Anfragen (Fernzugriff: Zustand beim Verbinden der App). */
export function pendingPermissions(): { runId: string; call: unknown }[] {
  return [...pending.entries()].map(([k, p]) => ({ runId: k.slice(0, k.indexOf(':')), call: p.call }))
}

/** Welle 21: offene Rueckfragen (Neuladen des Fensters, Fernzugriff beim Verbinden). */
export function pendingAskList(): { runId: string; askId: string; questions: AskQuestion[] }[] {
  return [...pendingAsks.values()].map((p) => ({ runId: p.runId, askId: p.askId, questions: p.questions }))
}

/** Welle 21: Antwort auf eine Rueckfrage (PC oder App). false = unbekannt bzw. schon beantwortet (anderes Geraet war schneller). */
export function replyAsk(o: { runId: string; askId: string; answers: unknown }): boolean {
  const key = `${o.runId}:${o.askId}`
  const p = pendingAsks.get(key)
  if (!p) return false
  pendingAsks.delete(key)
  broadcast(IPC.ASK_RESOLVED, { runId: o.runId, askId: o.askId }) // andere Geraete schliessen ihre Karte
  p.resolve(sanitizeAskAnswers(p.questions, o.answers))
  return true
}

/** Weg einer Rueckfrage zum Benutzer (PC und App). */
export function askHost(runId: string): NonNullable<RunOptions['askUser']> {
  return (req) => new Promise<AskAnswer[] | null>((resolve) => {
    pendingAsks.set(`${runId}:${req.askId}`, { resolve, runId, askId: req.askId, questions: req.questions })
  })
}

/** Welle 74: Auftrag im Hintergrund meldet sich; wartet er auf den Benutzer, darf inzwischen der naechste rechnen. */
function hintenEreignis(l: Lauf, e: RunEvent): void {
  if (e.type === 'permission_request' || e.type === 'ask_user') l.weiche.platzMachen()
  zuhoerer?.ereignis(l.q.runId, e)
}

/** Welle 21: offene Rueckfragen eines Laufs beenden (Stopp, Laufende) - das Tool meldet "nicht beantwortet". */
export function dropAsks(runId: string): void {
  for (const [k, p] of pendingAsks) {
    if (p.runId !== runId) continue
    pendingAsks.delete(k)
    broadcast(IPC.ASK_RESOLVED, { runId, askId: p.askId })
    p.resolve(null)
  }
}

export function listRuns(): RunSummary[] {
  return [...summaries.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 100)
}

function listChanged(): void {
  broadcast(IPC.RUN_LIST_CHANGED, listRuns())
}

/**
 * Steuerbefehl "/update": prueft Forge-Updates und startet die Installation, wenn etwas da ist - ohne Modell und ohne GPU. Funktioniert vom
 * PC wie aus der Android-App (Fernzugriff). Welle 85: nur noch der Befehl selbst, kein freier Satz („Forge aktualisiert?“ startete neu).
 */
export function updateCommandOf(text: string): boolean {
  return text.trim().toLowerCase() === '/update'
}

/** Der Steuerbefehl laeuft als kurzer Auftrag: Benutzer- und Antwort-Nachricht im Chat, danach sofort fertig. */
async function runUpdateCommand(runId: string, sessionId: string, userInput: string): Promise<void> {
  const userMsg: ChatMessage = { role: 'user', content: userInput, createdAt: Date.now() }
  try { appendMessages(sessionId, [userMsg], null) } catch { /* Persistenz-Fehler nicht fatal */ }
  broadcast(IPC.RUN_EVENT, { type: 'message', runId, message: userMsg } satisfies RunEvent)
  let text: string
  try {
    const st = await updater.check()
    if (!st.dev && st.available) {
      // Welle 80: ohne build = das gefundene Angebot. Mit build suchte es in der Versionsliste, und die gibt es erst, wenn jemand am PC die
      // Einstellungen oeffnet - vom Handy aus brach jedes Update ab. Geantwortet wird, wenn geladen ist: so steht auch ein Fehler im Chat.
      const neu = ausgabeText(st.available)
      const r = await updater.installiereUndMelde()
      text = r.phase === 'installing' ? `Update: ${neu} ist geladen. Forge startet jetzt neu und ist gleich wieder da.`
        : r.phase === 'waiting' ? `Update: ${neu} ist geladen. Forge installiert ihn, sobald der laufende Auftrag fertig ist, und startet dann neu.`
          : `Update: ${neu} ließ sich nicht installieren. ${r.message ?? ''}`.trim()
    } else {
      text = `Update: ${st.message || (st.available ? `${ausgabeText(st.available)} ist verfügbar.` : 'Forge ist aktuell.')}`
    }
  } catch (e) {
    text = `Update-Prüfung fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`
  }
  const msg: ChatMessage = { role: 'assistant', content: text, createdAt: Date.now() }
  try { appendMessages(sessionId, [msg], null) } catch { /* nicht fatal */ }
  broadcast(IPC.RUN_EVENT, { type: 'message', runId, message: msg } satisfies RunEvent)
  const s = summaries.get(runId)
  if (s) { s.status = 'success'; s.endedAt = Date.now() }
  broadcast(IPC.RUN_EVENT, { type: 'done', runId, status: 'success', finalMessage: text, verifyGreen: false } satisfies RunEvent)
  listChanged()
  broadcast(IPC.SESSIONS_CHANGED, null)
}

/** Welle 74: eigene Nachricht - nur sie schiebt den Chat in der Liste nach oben (core/chat-ordnung.ts). */
function selbstGeschrieben(sessionId: string): void {
  try { merkeEigeneNachricht(sessionId) } catch { /* nur die Reihenfolge der Liste */ }
}

export function startRun(o: { sessionId: string; userInput: string; mode: Mode; model: string; attachments?: string[]; zitate?: NachrichtZitate; keepSessionMode?: boolean; fromPlan?: boolean; fortsetzen?: 'weiter' | 'anders'; gedaechtnisEintrag?: string; fresh?: boolean; profile?: QualityProfile; effort?: EffortChoice; sandbox?: boolean; background?: boolean; nachgereicht?: boolean; steerId?: string }): { runId: string; title: string } {
  const runId = randomUUID()
  // "/update" bzw. "Update bitte Forge": Steuerbefehl - kein Agentenlauf, nur Update-Pruefung (und Installation).
  if (!o.fresh && updateCommandOf(o.userInput)) {
    noteUser(true)
    selbstGeschrieben(o.sessionId)
    const session = getSession(o.sessionId)
    summaries.set(runId, {
      runId,
      sessionId: o.sessionId,
      title: 'Forge aktualisieren',
      status: 'running',
      startedAt: Date.now(),
      verifyGreen: false,
      mode: o.mode
    })
    listChanged()
    void runUpdateCommand(runId, o.sessionId, o.userInput)
    return { runId, title: session.title }
  }
  // Welle 39 Punkt 1: eigener Auftrag = Aktivitaet (pausiert einen aufgeschobenen automatischen Pruefer sofort); Fix-Laeufe zaehlen nicht
  if (!o.fresh && !o.background) noteUser(true)
  // Welle 26b: automatischer Titel SOFORT beim Senden speichern und melden (vorher erst, wenn der Agent die Nachricht ausgab -
  // nach GPU-Slot, Serverstart, Modell-Laden; und ohne SESSIONS_CHANGED: Seitenleiste und App zeigten „Neue Unterhaltung“)
  const hiess = titelVon(o.sessionId)
  const changed = applyAutoTitle(o.sessionId, auftragOhneZitat(o.userInput, o.zitate))
  if (!o.fresh && !o.nachgereicht) selbstGeschrieben(o.sessionId) // nachgereicht: geschrieben hat der Benutzer das schon vorher
  const session = getSession(o.sessionId)
  if (changed) titelNeuMelden(o.sessionId, hiess, changed)
  else if (!o.fresh) broadcast(IPC.SESSIONS_CHANGED, null) // Fenster und Android-App laden die Liste neu (Titel, Reihenfolge)
  summaries.set(runId, {
    runId,
    sessionId: o.sessionId,
    title: titelAnzeige(session.title).slice(0, 60), // Welle 26: wie der Sitzungstitel
    status: 'queued',
    startedAt: Date.now(),
    verifyGreen: false,
    mode: o.mode // Welle 14: Plan-Lauf -> Karte "Umsetzen / Ändern"
  })
  const { zitate, paths } = zitatAnhaenge(dataDir(), o.userInput, o.zitate, o.attachments ?? [])
  if (o.background) { // Welle 74: direkt im Hintergrund - der Chat vorne merkt nichts davon
    chatIdle.bald(BG_START_MS)
    hintenStarten({ runId, ...o, zitate, attachments: paths }, true)
    return { runId, title: session.title }
  }
  queue.push({ runId, ...o, zitate, attachments: paths })
  yieldLearning() // Welle 72: der vorige Auftrag ist fertig und lernt nur noch - sofort weichen
  listChanged()
  void pump()
  return { runId, title: session.title }
}

/** Sync-Fix PC/App: laufender bzw. wartender (eigener, kein Pruefer-Fix) Auftrag dieser Sitzung - der laufende zuerst. */
export function liveRunOf(sessionId: string): string | undefined {
  if (active && active.sessionId === sessionId && !active.fresh && !active.ended && !userAborted.has(active.runId)) return active.runId
  const hinten = [...laeufe.values()].find((l) => l.q.sessionId === sessionId && l.weiche.hinten && !l.q.ended && !userAborted.has(l.q.runId))
  return hinten?.q.runId ?? queue.find((q) => q.sessionId === sessionId && !q.fresh)?.runId
}

/**
 * Welle 74: „In den Hintergrund“. Der Auftrag laeuft in seinem Chat ohne Neustart weiter (gleicher Verlauf, gleiche Werkzeuge, Fragen
 * bleiben sichtbar), rechnet aber nur noch in den Pausen. Vorne ist sofort Platz fuer den naechsten Auftrag.
 */
export function runToBackground(runId: string): { ok: boolean; error?: string } {
  const at = queue.findIndex((q) => q.runId === runId)
  if (at >= 0) {
    const [q] = queue.splice(at, 1)
    if (!laeufe.has(runId)) hintenStarten(q!, false) // wartete noch
    return { ok: true } // sonst: „Zurückholen“ zurueckgenommen
  }
  const l = laeufe.get(runId)
  if (l?.weiche.hinten) {
    if (active?.runId === runId) activeWait?.abort() // „Zurückholen“ wartete noch auf den GPU-Slot
    return { ok: true }
  }
  const q = active
  if (!q || q.runId !== runId || q.ended) return { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
  if (q.fresh) return { ok: false, error: 'Der Fix-Lauf der Prüfung lässt sich nicht verschieben.' }
  if (!l) { // wartet noch auf den GPU-Slot: pump() startet ihn hinten
    q.nachHinten = true
    activeWait?.abort()
    return { ok: true }
  }
  l.release?.()
  l.release = null
  l.weiche.nachHinten()
  active = null
  activeWait = null
  l.summary.background = true
  zuhoerer?.hinten(l.summary, { neu: false, prompt: auftragOhneZitat(q.userInput, q.zitate) })
  listChanged()
  void pump()
  return { ok: true }
}

/** Welle 74: „Zurückholen“ - der Auftrag bekommt wieder Vorrang, sobald vorne nichts anderes laeuft. */
export function runToFront(runId: string): { ok: boolean; error?: string } {
  const l = laeufe.get(runId)
  if (!l || l.q.ended) return { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
  if (!l.weiche.hinten) return { ok: true }
  noteUser()
  l.weiche.kommtVor = true
  if (!queue.some((q) => q.runId === runId)) queue.push(l.q)
  void pump()
  return { ok: true }
}

/** Auftrag ohne Warteschlange im Hintergrund beginnen. */
function hintenStarten(q: QueuedRun, neu: boolean): void {
  const summary = summaries.get(q.runId)!
  summary.status = 'running'
  summary.startedAt = Date.now()
  summary.background = true
  zuhoerer?.hinten(summary, { neu, prompt: auftragOhneZitat(q.userInput, q.zitate) })
  laufStarten(q, summary, new AbortController(), [], true)
  listChanged()
}

/**
 * Sync-Fix PC/App: Auftrag aus der App. Laeuft in DIESER Unterhaltung schon ein Auftrag (z. B. am PC gestartet, die App hat es
 * verpasst, weil sie schlief), wird die Nachricht in ihn eingespeist (Steuern, wie am PC) - statt eines zweiten Auftrags in
 * derselben Unterhaltung, der erst danach mit eigenem Stand loslief (Handy und PC zeigten verschiedene Laeufe).
 */
export function startRunRemote(o: Parameters<typeof startRun>[0]): { runId: string; title: string; steered?: true } {
  const live = !o.fresh ? liveRunOf(o.sessionId) : undefined
  if (live) {
    const r = steerRun({ runId: live, text: o.userInput, ...(o.attachments?.length ? { attachments: o.attachments } : {}), ...(o.zitate ? { zitate: o.zitate } : {}) })
    if (r.ok) return { runId: live, title: summaries.get(live)?.title ?? '', steered: true }
  }
  return startRun(o)
}

// ---- Welle 19 Punkt 5: Laufende fuer den unabhaengigen Pruefer (Ausloeser automatisch/Stichwort, Fix-Lauf abwarten) ----
export interface RunEndInfo {
  runId: string
  sessionId: string
  userInput: string
  zitate?: NachrichtZitate // Welle 74: der Pruefer trennt damit die eigenen Worte vom Zitierten
  fortsetzt?: boolean // Welle 85: Auftrag vom Knopf „Weitermachen“/„Anders versuchen“ - keine eigene Aufgabe
  status: RunSummary['status']
  verifyGreen: boolean
  mode: Mode
  /** Groesste Etappen-/Todo-Liste des Laufs. */
  stages: number
  /** Geaenderte/angelegte Dateien (write_file/edit_file). */
  files: number
  /** Welle 27 Punkt 1: die geaenderten Dateien selbst (relativ) - fuer den Fix-Auftrag des Pruefers (Umriss). */
  changedFiles?: string[]
  /** Welle 39: Qualitaetsprofil des Laufs ('schnell' = kein automatischer Pruefer). */
  profile?: QualityProfile
  /** Welle 43: letztes verify war NEUTRAL (kein echter Pruefbefehl) bzw. es gibt aktive Prueftests im Projekt. */
  verifyNeutral?: boolean
  hasPrueferTests?: boolean
  // ---- Welle 85: Tatsachen für den Arbeitsstand (main/arbeitsstand.ts), alle aus den Ereignissen des Laufs ----
  /** Prüfer-Fix-Lauf (frischer Kontext): schreibt keinen Arbeitsstand. */
  fresh?: boolean
  endReason?: import('../core/types').RunEndReason
  /** Worte des Modells zum Ergebnis (done.standText). */
  standText?: string
  /** Letzter echter Prüflauf: Befehl und ob er grün war. */
  pruefung?: { befehl: string; gruen: boolean }
  /** Nicht abgehakte Punkte der letzten Aufgabenliste (fehlt = der Auftrag hatte keine). */
  offen?: string[]
  /** Befehl des zuletzt gestarteten Hintergrund-Prozesses. */
  start?: string
  /** Rot → nach Änderungen grün (Ereignis „behoben“). */
  behoben?: { key: string; meldung: string; dateien: string[] }[]
}
const runEndListeners = new Set<(i: RunEndInfo) => void>()
export function onRunEnd(fn: (i: RunEndInfo) => void): () => void {
  runEndListeners.add(fn)
  return () => runEndListeners.delete(fn)
}
function emitRunEnd(i: RunEndInfo): void {
  for (const fn of runEndListeners) {
    try {
      fn(i)
    } catch {
      /* Zuhoerer-Fehler nie fatal */
    }
  }
}

/** Warten, bis ein Lauf beendet ist (Status nicht mehr queued/running). undefined = unbekannt. */
export async function waitForRun(runId: string, signal?: AbortSignal, pollMs = 400): Promise<RunSummary | undefined> {
  for (;;) {
    const s = summaries.get(runId)
    if (!s) return undefined
    if (s.status !== 'queued' && s.status !== 'running') return s
    if (signal?.aborted) return s
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/**
 * Auftrag stoppen. Ergebnis (Sync-Fix PC/App): ok = der Auftrag lief bzw. wartete und wird gestoppt; ok false = er lief hier nicht
 * (mehr) - die App meldet das, statt still "gestoppt" anzunehmen, und holt den Stand neu.
 */
export function abortRun(runId: string): { ok: boolean; status?: RunSummary['status'] } {
  const idx = queue.findIndex((q) => q.runId === runId)
  if (idx >= 0 && laeufe.has(runId)) queue.splice(idx, 1) // Welle 74: „Zurückholen“ war bestellt - der laufende Auftrag selbst wird unten gestoppt
  else if (idx >= 0) {
    const [q] = queue.splice(idx, 1)
    dropSteer(q.runId) // abgebrochen, bevor er lief: Steuer-Nachrichten verfallen mit ihm
    const s = summaries.get(runId)
    if (s) {
      s.status = 'aborted'
      s.endedAt = Date.now()
    }
    // Sync-Fix: auch ein wartender Auftrag meldet sein Ende - sonst zeigten PC-Fenster und App ihn ewig als laufend
    broadcast(IPC.RUN_EVENT, { type: 'done', runId, status: 'aborted', finalMessage: '', verifyGreen: false } satisfies RunEvent)
    listChanged()
    return { ok: true, status: 'aborted' }
  }
  const lauf = laeufe.get(runId)
  if (active?.runId !== runId && !lauf) return { ok: false, ...(summaries.get(runId) ? { status: summaries.get(runId)!.status } : {}) }
  // Sync-Fix: "Stopp" heisst stoppen - Nachrichten, die waehrend des Laufs geschickt und noch nicht eingespeist wurden, starten
  // danach KEINEN Folgeauftrag (vorher lief am PC nach dem Stopp am Handy sofort ein neuer Auftrag los)
  userAborted.add(runId)
  lauf?.pre.abort()
  if (active?.runId === runId) activeWait?.abort() // steht noch vor dem Agenten (GPU-Slot, Serverstart, Modell laedt)
  agent.abort(runId)
  dropAsks(runId) // Welle 21: offene Rueckfragen beenden
  // offene Berechtigungsfragen beenden
  for (const [k, p] of pending) {
    if (k.startsWith(runId + ':')) {
      p.resolve(false)
      pending.delete(k)
    }
  }
  return { ok: true, status: summaries.get(runId)?.status }
}

/** Sync-Fix: vom Benutzer gestoppte Laeufe (Steuer-Nachrichten verfallen statt Folgeauftrag). */
const userAborted = new Set<string>()

/** Steuer-Nachrichten eines gestoppten Laufs verwerfen und allen Geraeten melden (Anzeige "wartet" verschwindet). */
function dropSteer(runId: string): void {
  const left = steerQueues.get(runId) ?? []
  steerQueues.delete(runId)
  for (const x of left) broadcast(IPC.RUN_EVENT, steerEreignis(runId, x, 'dropped'))
}

export function replyPermission(o: { runId: string; callId: string; allow: boolean; always: boolean; rule?: string; hunks?: number[] }): void {
  const p = pending.get(`${o.runId}:${o.callId}`)
  if (!p) return
  noteUser()
  pending.delete(`${o.runId}:${o.callId}`)
  broadcast(IPC.PERMISSION_RESOLVED, { runId: o.runId, callId: o.callId }) // andere Geraete schliessen ihre Anfrage
  if (o.allow && o.always) rememberAlways(o.runId, p.call.name, p.call.arguments)
  // Welle 14: "Immer erlauben in diesem Projekt" - Befehlsmuster dauerhaft merken (nur passend zum angefragten Befehl)
  if (o.allow && o.rule) {
    try {
      saveRuleForRun(o.runId, p.call, o.rule)
    } catch (e) {
      broadcast(IPC.RUN_EVENT, { type: 'error', runId: o.runId, message: `Freigabe nicht gespeichert: ${(e as Error).message}`, fatal: false } satisfies RunEvent)
    }
  }
  // Welle 14 Teil 2: nur ausgewaehlte Aenderungsbloecke (write_file/edit_file) - der Agent schreibt dann nur diese
  if (o.allow && Array.isArray(o.hunks) && isFileEditTool(p.call.name)) {
    p.resolve({ allow: true, hunks: [...new Set(o.hunks.filter((h) => Number.isInteger(h) && h >= 0))] })
    return
  }
  p.resolve(o.allow)
}

/** Welle 14: Freigabe-Regel fuer das Projekt des Laufs speichern und die Oberflaeche informieren. Wirft mit deutschem Text. */
function saveRuleForRun(runId: string, call: ToolCall, rule: string): void {
  const command = commandOfCall(call)
  if (!command) throw new Error('Dauerhafte Freigaben gibt es nur für Befehle.')
  if (!commandMatches(rule, command)) throw new Error(`Das Muster „${rule}“ passt nicht zum Befehl „${command}“.`)
  const sum = summaries.get(runId)
  if (!sum) throw new Error('Auftrag unbekannt.')
  const cwd = getSession(sum.sessionId).cwd
  const s = loadSettings()
  const saved = saveSettings({ ...s, agent: { ...s.agent, commandRules: addCommandRule(s.agent.commandRules, cwd, rule) } })
  for (const w of forgeFenster()) w.webContents.send(IPC.SETTINGS_CHANGED, saved)
}

/**
 * Welle 14: Steuern waehrend des Laufs - Nachricht fuer den laufenden (oder wartenden) Auftrag annehmen. Der Agent speist sie vor
 * der naechsten Modellrunde ein (bricht nicht ab). Endet der Lauf vorher, geht sie als neuer Auftrag in dieselbe Unterhaltung.
 * ok false = Auftrag laeuft nicht (mehr) - die Oberflaeche sendet dann normal.
 */
export function steerRun(o: { runId: string; text: string; attachments?: string[]; zitate?: NachrichtZitate; now?: boolean }): { ok: boolean; id?: string; error?: string } {
  const lauf = laeufe.get(o.runId)
  const live = (active?.runId === o.runId && !active.ended) || (!!lauf && !lauf.q.ended) || queue.some((q) => q.runId === o.runId)
  if (!live) return { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
  noteUser(true) // Welle 72: auch aus der App (aeltere Versionen melden ihr Tippen nicht)
  if (userAborted.has(o.runId)) return { ok: false, error: 'Der Auftrag wird gerade gestoppt.' } // Sync-Fix: nicht nach dem Stopp einspeisen
  const text = o.text.trim()
  const { zitate, paths } = zitatAnhaenge(dataDir(), text, o.zitate, o.attachments ?? [])
  if (!text && !paths.length) return { ok: false, error: 'Leere Nachricht.' }
  // Welle 31: Bilder auch in Steuer-Nachrichten (nur bei faehigem Modell)
  const sm = (() => { try { return loadSettings().model } catch { return null } })()
  const img = { visionOk: !!sm && visionCapable(sm.vision, engineInfoFor(slotKey(sm))), dataDir: dataDir(), resizer: loadedResizer() }
  const gelesen = paths.length ? readAttachments(paths, img) : undefined
  // Welle 84: der laufende Auftrag antwortet, wie es bei seinem Start eingestellt war; wartet er noch, gilt die Einstellung von jetzt
  const zwischen = (active?.runId === o.runId ? active : lauf?.q)?.zwischen ?? (() => { try { return loadSettings().agent.zwischenantwort !== false } catch { return false } })()
  const item: SteerItem = { id: randomUUID(), text, at: Date.now(), zwischen, ...(gelesen ? { attachments: gelesen, paths } : {}), ...(zitate ? { zitate: zitateMitBildern(zitate, gelesen) } : {}) }
  steerQueues.set(o.runId, [...(steerQueues.get(o.runId) ?? []), item])
  const chat = summaries.get(o.runId)?.sessionId
  if (chat) { selbstGeschrieben(chat); broadcast(IPC.SESSIONS_CHANGED, null) }
  broadcast(IPC.RUN_EVENT, steerEreignis(o.runId, item, 'pending'))
  if (lauf?.weiche.hinten) runToFront(o.runId) // Welle 74: wer in seinem Chat weiterschreibt, holt den Auftrag damit zurueck
  if (o.now) interruptForSteer(o.runId) // Welle 47: Umschalt+Strg+Enter am PC = einreihen und sofort senden
  // Welle 91: sonst wartet die Nachricht, bis die laufende Runde samt Werkzeug-Aufruf zu Ende ist - nichts wird dafuer abgebrochen
  return { ok: true, id: item.id }
}

/**
 * Welle 47 "Jetzt senden": eine wartende Steuer-Nachricht sofort einspeisen. Unterbricht NUR die laufende Modellantwort (nicht den
 * Auftrag, kein Stopp, kein done, Etappen laufen weiter); laeuft gerade ein Tool, geht sie direkt danach hinein. Wartet der Auftrag
 * noch auf den Start (GPU-Slot, Modell laedt), wird sie mit der ersten Modellrunde eingespeist.
 * ok false = Nachricht wartet nicht (mehr) - schon eingespeist, verworfen oder unbekannt.
 */
export function steerNow(o: { runId: string; id: string }): { ok: boolean; error?: string } {
  if (!(steerQueues.get(o.runId) ?? []).some((x) => x.id === o.id)) return { ok: false, error: 'Die Nachricht wartet nicht mehr (schon eingespeist oder verworfen).' }
  if (userAborted.has(o.runId)) return { ok: false, error: 'Der Auftrag wird gerade gestoppt.' }
  interruptForSteer(o.runId)
  return { ok: true }
}

/**
 * Welle 49: wartende Steuer-Nachricht zurueckziehen (✕ "Zurückziehen"). Alle Geraete bekommen state 'cancelled' und nehmen sie aus
 * der Liste. ok false = sie wartet nicht (mehr): schon beim Modell angekommen (eingespeist), verworfen oder unbekannt.
 */
export function steerCancel(o: { runId: string; id: string }): { ok: boolean; error?: string } {
  const list = steerQueues.get(o.runId) ?? []
  const item = list.find((x) => x.id === o.id)
  if (!item) return { ok: false, error: STEER_GONE }
  const left = list.filter((x) => x.id !== o.id)
  if (left.length) steerQueues.set(o.runId, left)
  else steerQueues.delete(o.runId)
  broadcast(IPC.RUN_EVENT, steerEreignis(o.runId, item, 'cancelled'))
  return { ok: true }
}

/**
 * Welle 49: Text einer wartenden Steuer-Nachricht aendern (✎ "Bearbeiten"); Anhaenge bleiben. Alle Geraete bekommen dieselbe id mit
 * neuem Text (state 'pending'). ok false = sie wartet nicht (mehr) - dann gilt der alte Text (schon beim Modell angekommen).
 */
export function steerEdit(o: { runId: string; id: string; text: string }): { ok: boolean; error?: string } {
  const list = steerQueues.get(o.runId) ?? []
  const item = list.find((x) => x.id === o.id)
  if (!item) return { ok: false, error: STEER_GONE }
  const text = o.text.trim()
  if (!text && !item.paths?.length) return { ok: false, error: 'Leere Nachricht – zum Entfernen „Zurückziehen“ nutzen.' }
  // in derselben Liste ersetzen (Reihenfolge bleibt) - der Agent nimmt per take() immer den aktuellen Stand
  steerQueues.set(o.runId, list.map((x) => (x.id === o.id ? { ...x, text } : x)))
  broadcast(IPC.RUN_EVENT, steerEreignis(o.runId, { ...item, text }, 'pending'))
  return { ok: true }
}
const STEER_GONE = 'Die Nachricht ist schon beim Modell angekommen (oder wurde verworfen) – ändern geht nicht mehr.'

/**
 * Welle 49 "Bearbeiten waehrend des Laufs" / "Rückgängig senden": alle Auftraege dieser Unterhaltung stoppen (wartende fallen weg,
 * der laufende wird wie mit "Stopp" beendet - kein Folgeauftrag aus Steuer-Nachrichten) und warten, bis keiner mehr laeuft und der
 * Verlauf gespeichert ist. false = nach timeoutMs laeuft noch etwas.
 */
export async function stopSessionRuns(sessionId: string, timeoutMs = 30_000, pollMs = 25): Promise<boolean> {
  for (const q of queue.filter((x) => x.sessionId === sessionId)) abortRun(q.runId)
  if (active?.sessionId === sessionId) abortRun(active.runId)
  for (const l of [...laeufe.values()]) if (l.q.sessionId === sessionId && l.weiche.hinten) abortRun(l.q.runId)
  const t0 = Date.now()
  while (isSessionRunBusy(sessionId)) {
    if (Date.now() - t0 > timeoutMs) return false
    await new Promise((r) => setTimeout(r, pollMs))
  }
  return true
}

function interruptForSteer(runId: string): void {
  if (active?.runId === runId || laeufe.has(runId)) agent.interrupt(runId)
}

/** Steuer-Quelle fuer den Agenten (RunOptions.steer). */
function steerSource(runId: string): NonNullable<RunOptions['steer']> {
  return {
    pending: () => (steerQueues.get(runId)?.length ?? 0) > 0,
    take: () => {
      const list = steerQueues.get(runId) ?? []
      steerQueues.delete(runId)
      return list.map((x) => ({ id: x.id, text: x.text, ...(x.attachments ? { attachments: x.attachments } : {}), ...(x.zitate ? { zitate: x.zitate } : {}) }))
    }
  }
}

/** Welle 14: nicht mehr eingespeiste Nachrichten eines beendeten Laufs als neuer Auftrag in derselben Unterhaltung. */
function deferSteer(q: QueuedRun): void {
  if (userAborted.delete(q.runId)) return dropSteer(q.runId) // Sync-Fix: nach "Stopp" kein Folgeauftrag
  const left = steerQueues.get(q.runId) ?? []
  steerQueues.delete(q.runId)
  if (!left.length || shuttingDown) return
  for (const x of left) broadcast(IPC.RUN_EVENT, steerEreignis(q.runId, x, 'deferred'))
  const alle = zusammen(left)
  const text = alle.text || 'Siehe Anhang.'
  // Bilder der Zitate kommen ueber die Zitate selbst wieder mit
  const amZitat = new Set(alle.zitate?.liste.flatMap((q) => q.bilder ?? []))
  const paths = [...new Set(left.flatMap((x) => (x.paths ?? []).filter((_, i) => !amZitat.has(x.attachments?.[i]?.image?.file ?? ''))))].slice(0, 8)
  try {
    startRun({ sessionId: q.sessionId, userInput: text, mode: q.mode, model: q.model, nachgereicht: true, ...(left.some((x) => x.zwischen) ? { steerId: left.map((x) => x.id).join(' ') } : {}), ...(paths.length ? { attachments: paths } : {}), ...(alle.zitate ? { zitate: alle.zitate } : {}), ...(q.keepSessionMode ? { keepSessionMode: true } : {}), ...(q.profile ? { profile: q.profile } : {}), ...(q.effort ? { effort: q.effort } : {}) })
  } catch { /* Unterhaltung geloescht -> nichts zu tun */ }
}

// ---- Welle 30 Punkt 2: Nutzer-Lauf hat Vorrang ----
/** Anzeigename eines GPU-Slot-Halters in der Wartezeile. */
export function holderName(label: string): string {
  switch (label) {
    case 'Prüfer': return 'den unabhängigen Prüfer'
    case 'Prüfer-Fix': return 'den Fix-Lauf des Prüfers'
    case 'Lernen': return 'Lernen aus Dateien'
    case 'Zusammenfassen': return 'das Zusammenfassen des Verlaufs'
    case 'Vorwärmen': return 'das Einlesen eines Chats'
    case 'Nachwärmen': return 'das Einlesen eines Chats'
    case 'Warmhalten': return 'das Geladenhalten des Modells'
    case 'Auftrag': return 'einen anderen Auftrag'
    case 'Hintergrund': return 'die Hintergrund-Aufgabe'
    case 'Titel': return 'den Chat-Titel'
    default: return label
  }
}

/** Zeitpunkt des letzten Abbruchs/Verdraengens eines Modellaufrufs (danach prueft der naechste Auftrag /slots, Punkt 2). */
let lastAbortAt = 0
/** Auftrag, der gerade auf den GPU-Slot wartet (Frage "Prüfung pausieren?" bzw. "Vorziehen"). */
let slotWaiter: { runId: string; asked: boolean } | null = null

/** Wartezeile "Wartet auf …" fuer den wartenden Auftrag melden (mit Frage beim Pruefer, wenn eingestellt). */
function announceSlotWait(runId: string, h: GpuHolderInfo, ask: boolean): void {
  broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, phase: 'gpu_wait', holder: h.label, detail: holderName(h.label), preemptible: h.preemptible, ...(ask ? { ask: true } : {}) } satisfies RunEvent)
}

/**
 * Welle 30 Punkt 2: Antwort auf "Prüfung pausieren und weiterarbeiten?" bzw. Knopf "Vorziehen" (PC oder App). pause = Halter
 * verdraengen; remember = Antwort als Einstellung merken (prueferYield). false = dieser Auftrag wartet nicht (mehr).
 */
export function replyGpuYield(o: { runId: string; pause: boolean; remember?: boolean }): boolean {
  if (!slotWaiter || slotWaiter.runId !== o.runId) return false
  const h = gpuSlot.holderInfo()
  if (o.remember && h?.label === 'Prüfer') {
    try {
      const s = loadSettings()
      const saved = saveSettings({ ...s, agent: { ...s.agent, prueferYield: o.pause ? 'pause' : 'wait' } })
      for (const w of forgeFenster()) w.webContents.send(IPC.SETTINGS_CHANGED, saved)
    } catch { /* nur Komfort */ }
  }
  slotWaiter.asked = false
  if (!h) return true
  if (o.pause && gpuSlot.preempt()) {
    lastAbortAt = Date.now()
    return true
  }
  announceSlotWait(o.runId, h, false) // "Warten": Frage schliessen, Zeile bleibt
  return true
}

/** Welle 72: Chat sofort auf die Platte (erste Nachricht, Laufende). Nie fatal - spaetestens nach 1 s schreibt sessions.ts ohnehin. */
function flushNow(sessionId: string): void {
  try { flushSession(sessionId) } catch { /* siehe oben */ }
}

async function pump(): Promise<void> {
  if (active || shuttingDown) return
  const at = queue.findIndex((x) => !chatBelegt(x))
  if (at < 0) return
  if (prewarmCtl) lastAbortAt = Date.now()
  abortPrewarm() // Vorwaermen sofort beenden, der echte Lauf braucht den einzigen Slot
  active = queue.splice(at, 1)[0]!
  const q = active
  runCount++
  const summary = summaries.get(q.runId)!
  summary.status = 'running'
  if (!laeufe.has(q.runId)) summary.startedAt = Date.now() // ab jetzt wird gearbeitet; die Zeit in der Warteschlange zaehlt nicht
  listChanged()
  let release: (() => void) | null = null
  const phases: WaitPhase[] = []
  try {
    // Welle 13b/30: GPU-Slot. Lernen und Waermen weichen sofort (Vorrang, gpu-slot.ts), der Pruefer je nach Einstellung (Frage /
    // pausieren / abwarten), Zusammenfassen rechnet zu Ende. Die Wartezeile sagt, worauf gewartet wird.
    const label = q.fresh ? 'Prüfer-Fix' : 'Auftrag'
    const pre = new AbortController()
    activeWait = pre
    const t0 = Date.now()
    slotWaiter = { runId: q.runId, asked: false }
    let waitedFor = ''
    const offChange = gpuSlot.onChange((h) => {
      if (!h || h.label === label || laeufe.has(q.runId)) return
      if (!waitedFor) waitedFor = h.label
      announceSlotWait(q.runId, h, slotWaiter?.asked === true)
    })
    try {
      const before = gpuSlot.holderInfo()
      if (before?.preemptible && before.priority < AUTO_YIELD_BELOW) lastAbortAt = Date.now() // Lernen/Waermen weicht gleich
      const acquiring = gpuSlot.acquire(label, pre.signal)
      const h = gpuSlot.holderInfo()
      if (h && h.label !== label && gpuSlot.holder() !== null && !laeufe.has(q.runId)) {
        waitedFor = h.label
        const mode = loadSettings().agent.prueferYield ?? 'ask'
        const pruefer = h.label === 'Prüfer' && h.preemptible
        if (pruefer && mode === 'pause' && gpuSlot.preempt()) lastAbortAt = Date.now()
        else {
          if (pruefer && mode === 'ask') slotWaiter.asked = true
          const cur = gpuSlot.holderInfo()
          if (cur) announceSlotWait(q.runId, cur, slotWaiter.asked)
        }
      }
      release = await acquiring
    } catch {
      active = null
      activeWait = null
      const l = laeufe.get(q.runId)
      if (q.nachHinten) {
        q.nachHinten = false
        hintenStarten(q, false)
      } else if (l) l.weiche.kommtVor = false // „Zurückholen“ abgebrochen: laeuft hinten weiter bzw. wird gerade gestoppt
      else {
        abortedBeforeStart(q.runId, summary)
        laufEnde(q)
      }
      void pump()
      return
    } finally {
      offChange()
      slotWaiter = null
    }
    const waited = Date.now() - t0
    if (waitedFor && waited > 500) phases.push({ phase: 'gpu_wait', label: phaseLabel('gpu_wait', holderName(waitedFor)), ms: waited })
    const zurueck = laeufe.get(q.runId)
    if (zurueck) { // Welle 74: „Zurückholen“
      zurueck.release = release
      zurueck.weiche.nachVorne()
      summary.background = false
      zuhoerer?.vorne(q.runId)
      listChanged()
      return
    }
    laufStarten(q, summary, pre, phases, false, release)
  } catch (e) { // nur Vorbereitung (Einstellungen lesen …) - der Auftrag selbst meldet seine Fehler in laufStarten
    summary.status = 'error'
    summary.endMessage = String((e as Error).message).slice(0, 2000)
    summary.endedAt = Date.now()
    broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: (e as Error).message, fatal: true } satisfies RunEvent)
    release?.()
    laufEnde(q)
  }
}

/** Welle 74: Auftrag beginnen; das Ende raeumt er selbst auf - egal ob er dann vorne oder im Hintergrund ist. */
function laufStarten(q: QueuedRun, summary: RunSummary, pre: AbortController, phases: WaitPhase[], hinten: boolean, release: (() => void) | null = null): void {
  const l: Lauf = { q, summary, pre, weiche: spur.weiche(q.runId, hinten), release }
  laeufe.set(q.runId, l)
  void execute(l, phases).catch((e) => {
    summary.status = 'error'
    summary.endMessage = String((e as Error).message).slice(0, 2000)
    summary.endedAt = Date.now()
    broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: (e as Error).message, fatal: true } satisfies RunEvent)
  }).then(() => laufEnde(q))
}

function laufEnde(q: QueuedRun): void {
  const l = laeufe.get(q.runId)
  const hinten = l?.weiche.hinten === true
  if (active === q) { active = null; activeWait = null }
  l?.release?.()
  laeufe.delete(q.runId)
  l?.weiche.platzMachen()
  flushNow(q.sessionId) // Welle 72: Laufende - alles sofort auf die Platte
  // Welle 72: ab jetzt zaehlt die Zeit "Benutzer weg" (wer dem Lauf zusah, ist nicht weg). Fix-Laeufe des Pruefers zaehlen nicht.
  if (!q.fresh && !hinten) { userIdle.runEnded(); chatIdle.runEnded() }
  if (!hinten) lastActiveSessionId = q.sessionId // Welle 30 Punkt 4: Warmhalten nimmt diese Sitzung
  alwaysAllow.delete(q.runId)
  dropAsks(q.runId) // Welle 21: nie eine Karte ohne Lauf stehen lassen
  if (!shuttingDown) runMarker.ended(q.runId) // Welle 18 C: normal beendet - kein Hinweis beim naechsten Start
  if (hinten) zuhoerer?.ende(l!.summary)
  zuhoerer?.vorbei(q.sessionId)
  deferSteer(q) // Welle 14: Nachrichten, die der Lauf nicht mehr einspeisen konnte -> Folgeauftrag
  listChanged()
  void pump()
  // Welle 27 Punkte 4/16: am Laufende den Hauptverlauf DIESER Sitzung nachwaermen, wenn der Platz ihn nicht haelt (nach Etappen,
  // Fix-Lauf) - nicht, solange der Pruefer dieser Sitzung noch arbeitet (er waermt am Ende selbst einmal nach)
  // (Welle 72: gesperrt ist jedes Waermen, solange der Pruefer oder eine Hintergrund-Aufgabe rechnet - siehe blockWarming)
  if (!shuttingDown && !hinten && !isRunBusy()) void rewarmSession(q.sessionId)
}

/**
 * Welle 27 Punkt 16 / Welle 72: Waermen gesperrt, solange der Pruefer oder eine Hintergrund-Aufgabe am Stueck rechnet - jedes Waermen
 * dazwischen verdraengte deren Stand und wuerde gleich darauf selbst wieder verdraengt. Main meldet die Pruefungen an
 * (pruefer-wire, bg-tasks-wire). Rueckgabe: abmelden.
 */
const warmBlockers = new Set<() => boolean>()
export function blockWarming(fn: () => boolean): () => void {
  warmBlockers.add(fn)
  return () => warmBlockers.delete(fn)
}
/** Rechnet gerade eine laengere Nebenarbeit am Stueck (Pruefer, Hintergrund-Aufgabe)? */
export const sideWorkActive = (): boolean => warmBlocked()
const warmBlocked = (ohne?: () => boolean): boolean => [...warmBlockers].some((fn) => { try { return fn !== ohne && fn() } catch { return false } })
const spurBlockt = (): boolean => spur.blockActive()
blockWarming(spurBlockt) // waehrend des Blocks im Hintergrund keinen anderen Chat vor- oder nachwaermen

/** Auftrag vor dem Agenten-Start abgebrochen (Slot-Warten, Serverstart, Modell laedt). */
function abortedBeforeStart(runId: string, summary: RunSummary): void {
  summary.status = 'aborted'
  summary.endedAt = Date.now()
  broadcast(IPC.RUN_EVENT, { type: 'done', runId, status: 'aborted', finalMessage: '', verifyGreen: false } satisfies RunEvent)
}

const SERVER_START = 'Server-Start'
/** Welle 30 Punkt 3: Vorarbeit im Main mit Zeitmessung - ueber 2 s steht der Schritt mit Grund in der Wartezeile (der Serverstart meldet sich
 *  selbst, sobald er wirklich beginnt). */
async function timedPrep<T>(runId: string, phases: WaitPhase[], label: string, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now()
  const timer = label === SERVER_START ? undefined : setTimeout(() => broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, phase: 'prep', detail: label } satisfies RunEvent), PREP_SLOW_MS)
  try {
    return await fn()
  } finally {
    clearTimeout(timer)
    const ms = Date.now() - t0
    if (ms > PREP_SLOW_MS) phases.push({ phase: 'prep', label: phaseLabel('prep', label), ms })
  }
}
const PREP_SLOW_MS = 2000
/** Welle 30 Punkt 2: nach einem Abbruch hoechstens so lange pruefen, ob der Server wirklich frei ist. */
export const SLOT_CHECK_MAX_MS = 5000
const SLOT_CHECK_WINDOW_MS = 30_000
const SLOT_CHECK_PAUSE_MS = 50

/** Welle 30 Punkt 2: nach einem Abbruch (Vorwaermen/Lernen/Pruefer verdraengt) ueber /slots pruefen, ob der Server frei ist - erst dann
 *  geht der Request raus; hoechstens SLOT_CHECK_MAX_MS, mit Anzeige. Ohne lesbare Slots sofort weiter. */
async function slotCheck(runId: string, model: Settings['model'], phases: WaitPhase[], signal?: AbortSignal): Promise<void> {
  if (!lastAbortAt || Date.now() - lastAbortAt > SLOT_CHECK_WINDOW_MS) return
  lastAbortAt = 0
  const t0 = Date.now()
  let shown = false
  let pause = SLOT_CHECK_PAUSE_MS // meist ist er nach dem Abbruch in wenigen Hundertstel frei: erst kurz warten, dann laenger
  while (!signal?.aborted && Date.now() - t0 < SLOT_CHECK_MAX_MS) {
    const free = await serverFree(model, 1000)
    if (free !== false) break
    if (!shown) {
      shown = true
      broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, phase: 'slot_check' } satisfies RunEvent)
    }
    await new Promise((r) => setTimeout(r, pause))
    pause = Math.min(pause * 2, 400)
  }
  if (shown) phases.push({ phase: 'slot_check', label: phaseLabel('slot_check'), ms: Date.now() - t0 })
}

async function execute(l: Lauf, phases: WaitPhase[] = []): Promise<void> {
  const { q, summary } = l
  const preSignal = l.pre.signal
  const settings = loadSettings()
  const session = getSession(q.sessionId)
  // Dual-Boot: Projektordner im Stil des anderen Systems (z. B. C:\... unter Linux) ohne passende Pfad-Zuordnung.
  // Nicht starten - sonst wuerde der Pfad relativ zum Programmordner aufgeloest und dort Ordner/Dateien angelegt.
  if (isForeignPath(session.cwd, process.platform)) {
    throw new Error(`Der Projektordner „${session.cwd}“ gehört zum anderen Betriebssystem und ist hier nicht erreichbar. Lege unter Einstellungen → System → Datenordner eine Pfad-Zuordnung an (z. B. C:\\ ↔ /mnt/windows) oder öffne das Projekt hier neu.`)
  }
  q.zwischen = settings.agent.zwischenantwort !== false
  if (!q.keepSessionMode) session.mode = q.mode
  session.model = q.model || session.model || settings.model.model // Welle 32 Punkt 3: ohne Angabe das Modell des Chats
  // Welle 86: Endet der gespeicherte Verlauf mitten in einer Runde (Absturz, Programm beendet), bekommt jeder Aufruf ohne Ergebnis hinten
  // eine Werkzeug-Nachricht - nur am Ende, nie davor. Nicht, solange ein anderer Auftrag dieses Chats noch arbeitet (seine Ergebnisse kommen noch).
  if (![...laeufe.values()].some((x) => x.q.sessionId === q.sessionId && x.q.runId !== q.runId && !x.q.ended)) session.messages.push(...offeneAufrufeNachtragen(session.messages))
  saveSession(session)
  const model = { ...settings.model, model: session.model }
  let lastStats: ContextStats | null = null
  let pendingUsage: ChatMessage | null = null
  const newMessages: ChatMessage[] = []

  // Auto-Start (PLAN-W2 3.3): Server bei Bedarf starten, der Auftrag wartet derweil.
  if (settings.server.autoStart) {
    const fehler = await timedPrep(q.runId, phases, SERVER_START, () => ensureServer(q.runId, model, preSignal))
    if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
    if (fehler !== null) {
      summary.status = 'error'
      summary.endedAt = Date.now()
      summary.endMessage = fehler.slice(0, 2000)
      return
    }
  }

  // Welle 15 Punkt 8 (Plattform-Neutralitaet): kennt der Server die Modell-ID nicht (/v1/models), das vorhandene Modell nehmen
  // und es sagen - sonst scheitert jeder Request (z. B. anderer Modellname auf dem Linux-Rechner). Die Sitzung merkt sich das
  // genutzte Modell; die Einstellung bleibt (kommt das Modell wieder, gilt es beim naechsten Auftrag).
  const choice = await timedPrep(q.runId, phases, 'Modellliste', () => pickModelFor(settings, model.model))
  if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
  if (choice.fallbackFrom !== undefined && choice.id !== model.model) {
    model.model = choice.id
    session.model = choice.id
    // Gegenpruefung Welle 15: frisch lesen statt das alte Objekt zu speichern - zwischen getSession oben und hier liegen Serverstart
    // und Modellabfrage (bis zu Minuten); ein inzwischen umbenannter/angehefteter Chat behielte sonst seinen alten Stand
    try {
      const fresh = getSession(q.sessionId)
      fresh.model = choice.id
      saveSession(fresh)
    } catch { /* Anzeige reicht */ }
    broadcast(IPC.RUN_EVENT, { type: 'model_fallback', runId: q.runId, wanted: choice.fallbackFrom, used: choice.id, text: modelFallbackText(choice.fallbackFrom, choice.id, choice.name) } satisfies RunEvent)
  }

  // Welle 13b: Modell noch nicht geladen (llama-swap /running)? Dann gleich "Modell wird geladen (bis ~60 s)" statt stiller Wartezeit
  try {
    // Welle 32 Punkt 3: mit Grund (Wechsel von X bzw. entladen nach ttl)
    if ((await modelLoadState(model)) === 'loading') {
      const run = await fetchModelRunInfo(model, 1500, undefined, engineInfoFor(slotKey(model))?.ttlSec)
      broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId: q.runId, phase: 'model_loading', ...(run.reason ? { detail: run.reason } : {}) } satisfies RunEvent)
    }
  } catch { /* nur Anzeige */ }
  if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
  // Welle 30 Punkt 2: nach einem Abbruch erst pruefen, ob der Server wirklich frei ist (hoechstens 5 s)
  if (!l.weiche.hinten) await slotCheck(q.runId, model, phases, preSignal)
  if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
  // Welle 27 Punkte 17/18: Engine-Werte lesen (nur lesend) und die Denkstufe je Chat fest halten, wenn das Template sie vorne rendert
  await timedPrep(q.runId, phases, 'Engine-Werte', () => refreshEngine(model).then(() => templateReady(model)))
  resolveWire(model) // Welle 31: Modellfamilie (Qwen 4: andere Denkstufen) - im ganzen Lauf gleich
  applyChatReasoning(q.sessionId, model, (text) => broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: text, fatal: false } satisfies RunEvent)) // Welle 32: Denktext im Verlauf (je Chat fest)
  freezeChatPrompt(q.sessionId, settings) // Welle 46b: Titel-Regel je Chat festhalten
  const effortNote = applyChatEffort(q.sessionId, model, q.effort)
  if (effortNote) broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: effortNote, fatal: false } satisfies RunEvent)
  applyChatStart(q.sessionId, model, true) // Welle 78: was bei anderen Modellen als Qwen vorne steht, bleibt im Chat gleich
  if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
  // Welle 39 Punkt 4: liegt ein anderer Chat auf dem Cache-Platz (z. B. Auftrag aus der App ohne Vorwaermen), ihn sichern und die
  // Sicherung dieses Chats laden (nur mit --slot-save-path; der GPU-Slot ist hier gehalten)
  if (!q.fresh && !l.weiche.hinten) await timedPrep(q.runId, phases, 'Chat-Cache laden', () => chatSlots.switchTo(q.sessionId, model)).catch(() => undefined)
  if (preSignal?.aborted) return abortedBeforeStart(q.runId, summary)
  const profile = profileFor(q.profile, session.profile, settings)

  // Welle 46c: Sandkasten-Lauf (eigener git-Worktree; Plan-Modus aendert nichts). Kein Repo -> kurzer Hinweis, Lauf arbeitet normal.
  // Welle 89: Hat dieser Chat schon eine offene Kopie, arbeitet der Auftrag dort weiter (auch im Plan-Modus: er soll denselben Stand lesen).
  const sandbox = await timedPrep(q.runId, phases, 'Kopie anlegen', () => beginSandboxRun(q.runId, session.cwd, q.mode !== 'plan' && (q.sandbox ?? settings.agent.sandbox === true), q.sessionId))
  if (sandbox && 'notice' in sandbox) broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: sandbox.notice, fatal: false } satisfies RunEvent)
  // Der Benutzer sieht im Chat, wo gearbeitet wird
  if (sandbox && 'hinweis' in sandbox) broadcast(IPC.RUN_EVENT, { type: 'error', runId: q.runId, message: sandbox.hinweis, fatal: false } satisfies RunEvent)
  const box = sandbox && 'cwd' in sandbox ? sandbox : null
  // Welle 12d: git-Checkpoint vor dem Lauf (Plan-Modus aendert nichts). Nie fatal, nie push.
  // Welle 91: Der Stand entsteht NEBEN der Modellanfrage - bei großen oder langsamen Ordnern wartete sonst jeder Auftragsstart
  // sekundenlang. Der Agent wartet erst vor dem ersten Schritt darauf, der etwas ändern kann (RunOptions.vorAenderung).
  const gitOn = !box && settings.agent.gitCheckpoints !== false && q.mode !== 'plan' && !!gitCheckpoints
  // Begonnen wird er, sobald die erste Anfrage zusammengestellt ist (Ereignis context_stats mit der Cache-Prognose, unten) - das
  // Durchgehen eines großen Ordners soll auch den Weg bis zur Anfrage nicht bremsen. Spätestens beginnt ihn der erste ändernde Schritt.
  let standVorher: Promise<unknown> | null = null
  const standBeginnen = (): Promise<unknown> => (standVorher ??= gitCheckpoints!.begin(q.runId, session.cwd).catch(() => false))
  const finishGit = (green: boolean): void => {
    if (gitOn) gitCheckpoints?.finish(q.runId, { green, task: auftragOhneZitat(q.userInput, q.zitate) })
  }

  const askPermission = (call: ToolCall, o?: { immer?: boolean }): Promise<boolean | PermissionDecision> => {
    const always = alwaysAllow.get(q.runId)
    if (always?.has(freigabeArt(call.name, call.arguments)) && !o?.immer) return Promise.resolve(true)
    return new Promise<boolean | PermissionDecision>((resolve) => {
      pending.set(`${q.runId}:${call.id}`, { resolve, call })
    })
  }

  // Welle 21: Rueckfrage (ask_user) - wartet ohne Zeitlimit auf die Antwort vom PC oder aus der App
  const askUser = askHost(q.runId)

  let marked = false
  let stageCount = 0
  let verifyNeutral = false
  const changedFiles = new Set<string>()
  // Welle 85: Tatsachen für den Arbeitsstand
  const stand: Pick<RunEndInfo, 'endReason' | 'standText' | 'pruefung' | 'offen' | 'start' | 'behoben'> = {}
  const delivery = deliveryTracker(q.runId) // Welle 24: Lesebestaetigung der Benutzer-Nachricht
  /** Welle 91: Name des Chats fuer Mitteilungen - der von jetzt, falls das Modell ihn im Lauf geaendert hat. */
  const chatTitel = (): string => { const t = titelVon(q.sessionId); return t ? titelAnzeige(t).slice(0, 60) : summary.title }
  const onEvent = (raw: RunEvent): void => {
    const step = delivery(raw)
    const e = step.event
    if (e.type === 'memory') { const p = memoryStore.noteOrigin(e.point.id, q.sessionId); if (p) e.point = p } // Welle 74: „Aus dem Chat …“ im Gedaechtnis
    if (step.update) {
      try {
        setMessageDelivery(q.sessionId, { runId: q.runId, ...step.update })
      } catch {
        /* Persistenz-Fehler nicht fatal - die Anzeige kommt trotzdem */
      }
      broadcast(IPC.RUN_EVENT, { type: 'delivery', runId: q.runId, ...step.update } satisfies RunEvent)
    }
    // Welle 84: neuer Stand eines Wunsches - er steht an der Antwort, zu der er gehoert
    if (e.type === 'wunsch') {
      try { setWunsch(q.sessionId, e) } catch { /* Persistenz-Fehler nicht fatal - die Anzeige kommt trotzdem */ }
    }
    if (e.type === 'tasks') { stageCount = Math.max(stageCount, e.tasks.length); stand.offen = e.tasks.filter((t) => t.status !== 'done').map((t) => t.title) }
    else if (e.type === 'file_changed') changedFiles.add(e.path)
    else if (e.type === 'verify_result') { verifyNeutral = !!e.neutral; if (!e.neutral && !e.timeout && e.command) stand.pruefung = { befehl: e.command, gruen: e.ok } }
    else if (e.type === 'behoben') (stand.behoben ??= []).push({ key: e.key, meldung: e.meldung, dateien: e.dateien })
    else if (e.type === 'tool_call' && e.call.name === 'run_background' && typeof e.call.arguments?.command === 'string') stand.start = e.call.arguments.command.trim().slice(0, 300)
    else if (e.type === 'done') { stand.endReason = e.reason; stand.standText = e.standText }
    else if (e.type === 'stray_files') recordStrayFiles(q.runId, session.cwd, e.paths)
    if (e.type === 'message') {
      newMessages.push(e.message)
      if (e.message.role === 'assistant') { pendingUsage = e.message; profilNachholen(model) }
      // Welle 91: der Satz zwischen den Schritten als leise Mitteilung (nur Auftraege des Chats, nicht der Fix-Lauf des Pruefers)
      if (!q.fresh && istZwischenstand(e.message, HARNESS_VERIFY_ID)) notifyRunEvent('zwischen', chatTitel(), e.message.content, q.sessionId)
      try {
        appendMessages(q.sessionId, [e.message], lastStats)
      } catch {
        /* Persistenz-Fehler nicht fatal */
      }
      // Welle 18 C: ab der ersten gespeicherten Nachricht gilt der Auftrag als laufend (Absturz -> Hinweis "Weiter"). Welle 72: erst die
      // Nachricht auf die Platte, dann die Markierung - ein Hinweis "Weiter" ohne den Auftrag im Verlauf waere wertlos
      if (!marked) {
        marked = true
        flushNow(q.sessionId)
        runMarker.started({ runId: q.runId, sessionId: q.sessionId, title: summary.title, startedAt: summary.startedAt })
      }
    } else if (e.type === 'model_title') {
      // Welle 42/74: Titel vom Modell - ersetzt nur einen vorlaeufigen, nie einen umbenannten. Die Oberflaeche hoert davon ueber title_changed
      const hiess = titelVon(q.sessionId)
      try {
        const t = applyModelTitle(q.sessionId, e.title)
        if (t) titelNeuMelden(q.sessionId, hiess, t)
      } catch { /* nur Anzeige */ }
      return
    } else if (e.type === 'title_exchange') {
      nachfrageFertig(q.sessionId, q.runId, e)
      return
    } else if (e.type === 'context_stats') {
      if (gitOn && e.stats.pendingCache) void standBeginnen() // Welle 91: die Anfrage geht jetzt hinaus
      lastStats = e.stats
      // Nutzung je Modellantwort: context_stats folgt direkt auf die Assistant-Nachricht (PLAN-W2 3.5).
      // Ausnahme: Prognose vor dem Request (pendingCache) gehoert zu keiner Antwort.
      if (pendingUsage && !e.stats.pendingCache) {
        const ev: UsageEvent = {
          at: Date.now(),
          sessionId: q.sessionId,
          model: session.model,
          promptTokens: e.stats.lastPromptTokens,
          completionTokens: e.stats.lastCompletionTokens,
          durationMs: e.stats.lastResponseMs,
          ...(typeof e.stats.cacheTokens === 'number' && typeof e.stats.promptEvalTokens === 'number' ? { cacheTokens: e.stats.cacheTokens, promptEvalTokens: e.stats.promptEvalTokens } : {}),
          kind: pendingUsage.toolCalls && pendingUsage.toolCalls.length > 0 ? 'tool_round' : 'message'
        }
        pendingUsage = null
        usageStore.record(ev)
      }
    } else if (e.type === 'done') {
      // Welle 24: Endgrund und "Weiter" in der Laufliste - ein Geraet, das das Ende verpasst hat (App im Hintergrund), zeigt die Karte
      summary.endReason = e.reason
      summary.canContinue = e.status === 'incomplete' && !!e.canContinue
      const fertig = fertigMeldung(e.status, chatTitel(), q.fresh ? '' : e.finalMessage) // Welle 91: erster Satz der Antwort statt nur des Titels
      notifyRunEvent('done', fertig.title, fertig.body, q.sessionId)
      summary.status = e.status
      summary.verifyGreen = e.verifyGreen
      summary.endedAt = Date.now()
      try {
        appendMessages(q.sessionId, [], lastStats)
      } catch {
        /* ignore */
      }
      // Welle 72: der Auftrag ist fertig - was jetzt noch laeuft (Lernen), haelt niemanden mehr auf
      q.ended = true
      flushNow(q.sessionId)
      if (!shuttingDown) runMarker.ended(q.runId)
      finishRunBackup(q.runId) // Nachher-Stand festhalten, bevor der Renderer die Aenderungsliste holt
      finishGit(e.status === 'success' && e.verifyGreen) // Commit-Vorschlag nur nach gruenem Abschluss
      if (box) void sandboxes?.finish(q.runId) // Welle 46c: Gesamt-Diff des Sandkastens (get() wartet darauf)
    } else if (e.type === 'error' && e.fatal) {
      summary.status = 'error'
      summary.endedAt = Date.now()
      summary.canContinue = !!e.canContinue
      summary.endMessage = e.message.slice(0, 2000)
      if (e.detail) summary.endDetail = e.detail.slice(0, 2000)
      notifyRunEvent('ruhe', '', '', q.sessionId) // Welle 91: ein Zwischenstand bliebe sonst stehen
      finishRunBackup(q.runId)
      finishGit(false)
    }
    if (e.type === 'permission_request') notifyRunEvent('permission', 'Forge wartet auf dich', `${freigabeFrage(e.call).frage} · ${summary.title}`, q.sessionId)
    if (e.type === 'ask_user') notifyRunEvent('permission', 'Forge hat eine Frage', askNotifyText(e.questions), q.sessionId) // Welle 21
    if (l.weiche.hinten) hintenEreignis(l, e)
    broadcast(IPC.RUN_EVENT, e)
  }

  // Pruefung 13b: Stopp waehrend git-Checkpoint o. Ae. - ab agent.startRun (registriert den Lauf sofort) wirkt agent.abort
  if (preSignal?.aborted) {
    finishGit(false)
    return abortedBeforeStart(q.runId, summary)
  }
  // Welle 14: "Umsetzen" - Plan = letzte Antwort der Unterhaltung; Steuern waehrend des Laufs
  const planText = q.fromPlan ? planFromMessages(session.messages) || undefined : undefined
  // Welle 14 Teil 3: nur exakt freigegebene Hooks (Pruefsumme); offene/geaenderte/fehlerhafte Hooks laufen nicht - kurz Bescheid geben
  const hooks = runHooksFor(q.runId, session.cwd, settings, q.mode)
  // Welle 46c: im Sandkasten arbeiten die Werkzeuge im Worktree; Freigaben/Pruefbefehl-Wahl bleiben am Projekt, der Systemprompt nennt
  // weiter den Projektordner (byte-gleich fuer den KV-Cache), den Worktree nennt nur der Laufkontext
  const boxOpts = box ? { cwd: box.cwd, folders: satzFuer(q.sessionId, box.cwd, { nurLesen: true, offen: [box.cwd] }), promptCwd: session.cwd } : {}
  // Welle 74: was aus frueheren Auftraegen dieses Chats noch laeuft (Entwicklungsserver, verschobene Befehle), steht hinten im Laufkontext;
  // ebenso, dass der Benutzer Dateien ueber die Zeitleiste zurueckgesetzt hat
  // Welle 87: erster Auftrag in einem Abzweig vor dem Verlaufsende - einmal nennen, welche Dateien die Quelle danach noch geaendert hat
  const abzweig = q.fresh ? '' : abzweigHinweis(session.abzweigDateien)
  if (abzweig) patchSession(q.sessionId, (s) => { delete s.abzweigDateien })
  const runNote = [box?.note, sitzungsProzesse.hinweis(q.sessionId), q.fresh ? '' : vorschauHinweis(q.sessionId), abzweig].filter(Boolean).join('\n')
  // Welle 88: womit dieser Lauf startet (Server-Stand, Denkstufe, Forge-Build, Commit) - steht am Laufende im Lauf-Eintrag
  merkeLaufStand(q.runId, laufStand({ serverBau: engineInfoFor(slotKey(model))?.bau, denkstufe: model.thinking === 'off' ? 'off' : model.reasoningEffort ?? 'medium',
    build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : undefined, hotfix: typeof __FORGE_HOTFIX__ === 'number' ? __FORGE_HOTFIX__ : undefined, commit: typeof __FORGE_COMMIT__ === 'string' ? __FORGE_COMMIT__ : undefined }))
  await agent.startRun({ ...runOptionsFor({ ...q, cwd: session.cwd, messages: session.messages, cacheHistory: session.stats?.cacheHistory, serverFehlerGemeldet: session.stats?.serverFehlerGemeldet, promptStart: session.promptStart }, settings, model, askPermission), onPromptStart: (p) => savePromptStart(q.sessionId, p), ...boxOpts, ...(!box && q.mode !== 'plan' ? { vorherRot: vorherRot.fuer(q.runId, session.cwd) } : {}), ...(runNote ? { runNote } : {}), llmGate: l.weiche.gate, ...(!session.messages.length && session.promptStart ? { cacheTag: `main:${q.sessionId}` } : {}), // neuer Chat mit dem Prompt-Anfang seines Ausgangs-Chats
    // Welle 85: für den Überblick über das Gedächtnis (einmal je Chat)
    ohneOrdner: session.noFolder === true, ...(session.parentId ? { ursprungChat: session.parentId } : {}),
    ...(gitOn ? { vorAenderung: standBeginnen } : {}), background: sitzungsProzesse.fuer(q.sessionId), ...profileOptions(profile, (q.profile ?? session.profile) === 'gruendlich'), steer: steerSource(q.runId), zwischenantwort: q.zwischen, ...(q.steerId ? { steerId: q.steerId } : {}), askUser, ...(planText ? { planText } : {}), ...(q.fortsetzen ? { fortsetzen: q.fortsetzen } : {}), ...(!q.fresh && ['modell', 'eigen'].includes(titelStand(session)) ? { titelSteht: true } : {}), ...(hooks ? { hooks } : {}), ...(q.fresh ? { freshContext: true } : { titleAsk: (t: { smallTalk: boolean; tools: boolean }) => titelFrageNachLauf(q.sessionId, chatPromptFlags(q.sessionId, settings).modelTitle, t) }), waitWatch: true, ...(phases.length ? { waitPhases: phases } : {}) }, onEvent)
  if (summary.status === 'running') {
    summary.status = 'error'
    summary.endedAt = Date.now()
    notifyRunEvent('ruhe', '', '', q.sessionId) // Welle 91: Ende ohne done-Ereignis - kein Zwischenstand bleibt stehen, kein wartender Satz kommt nach
  }
  finishRunBackup(q.runId) // idempotent (Abbruch/Fehler ohne done-Event)
  finishGit(false) // idempotent
  if (box) await sandboxes?.finish(q.runId) // idempotent
  let hasPrueferTests = false
  try {
    hasPrueferTests = listPrueferTests(session.cwd).some((t) => t.state === 'ok')
  } catch { /* ohne Prueftests */ }
  // Welle 46c: Sandkasten-Aenderungen liegen noch nicht im Projekt - kein automatischer Pruefer auf dem alten Stand
  emitRunEnd({ runId: q.runId, sessionId: q.sessionId, userInput: q.userInput, ...(q.fortsetzen ? { fortsetzt: true } : {}), ...(q.zitate ? { zitate: q.zitate } : {}), status: summary.status, verifyGreen: summary.verifyGreen, mode: q.mode, stages: stageCount, files: box ? 0 : changedFiles.size, changedFiles: box ? [] : [...changedFiles], profile, verifyNeutral, hasPrueferTests, ...(q.fresh ? { fresh: true } : {}), ...stand })
}


const engineInfo = engineMemory(dataDir) // Welle 16
/**
 * Welle 92: schon vorher rote Tests zaehlen nicht gegen den Auftrag - braucht den Stand vor dem Auftrag (git-Checkpoint bzw. Ablage).
 * Gegenprobe: Jeder Auftrag, der Dateien aendern darf, meldet sein Ende (auch wenn es fuer ihn keinen Stand gab) - sonst gaelte, was er
 * selbst rot gemacht hat, im naechsten Auftrag als „schon vorher rot“. Ohne Stand gibt es keinen Vergleich und keinen Prueflauf.
 */
const vorherRot = new VorherRot(async (runId) => gitCheckpoints?.get(runId))

/** RunOptions aus Einstellungen + Sitzung - EINE Quelle fuer echte Laeufe und das Vorwaermen (gleicher Prompt-Praefix). */
function runOptionsFor(
  q: { runId: string; sessionId: string; cwd: string; mode: Mode; userInput: string; messages: ChatMessage[]; cacheHistory?: RunOptions['cacheHistory']; serverFehlerGemeldet?: boolean; attachments?: string[]; gedaechtnisEintrag?: string; zitate?: NachrichtZitate; promptStart?: PromptStart; /** nur Vorwaermen eines losen neuen Chats */ folders?: OrdnerSatz },
  settings: Settings,
  model: Settings['model'],
  askPermission: RunOptions['askPermission']
): RunOptions {
  const dateien = q.attachments?.length ? readAttachments(q.attachments, { visionOk: model.visionOk === true, dataDir: dataDir(), resizer: loadedResizer() }) : []
  const eintrag = q.gedaechtnisEintrag ? gedaechtnisAnhang(memoryStore.list(), q.gedaechtnisEintrag, existsSync) : null
  const attachments = eintrag || dateien.length ? [...(eintrag ? [eintrag] : []), ...dateien] : undefined
  return {
      runId: q.runId,
      sessionId: q.sessionId,
      cwd: q.cwd,
      // Welle 74: alle Ordner des Projekts (live); ein Ja auf „Darf Forge in den Ordner … schauen?“ nimmt ihn auf
      folders: q.folders ?? satzFuer(q.sessionId, q.cwd),
      addFolder: (f) => ordnerErlauben(q.sessionId, f),
      folderRefusal: ordnerNein,
      mode: q.mode,
      model,
      messages: q.messages,
      cacheHistory: q.cacheHistory,
      ...(q.serverFehlerGemeldet ? { serverFehlerGemeldet: true } : {}), // Welle 91
      userInput: q.userInput,
      maxToolRounds: settings.agent.maxToolRounds,
      commandTimeoutSec: settings.agent.commandTimeoutSec,
      verifyTimeoutSec: settings.agent.verifyTimeoutSec, // Welle 13c: eigenes Zeitlimit fuer den Pruefbefehl (Standard 600 s)
      prueferRegression: (setProjectToolPath(settings.agent.projectToolPath !== false), settings.agent.prueferRegression !== false), // Gegenpruefung F4: Schalter "Prüftests bei verify mitlaufen lassen"
      maxOutputLines: settings.agent.maxOutputLines,
      compressThresholdPct: settings.agent.compressThresholdPct, // fehlt = automatisch aus n_ctx (Welle 13b)
      // Welle 16: zuletzt gemessenes n_ctx je Plattform+Modell (engine-info.json) als Rueckfall, Server-Wert wird gemerkt
      rememberedContextWindow: engineInfo.get(model.model),
      onContextWindowMeasured: (n) => { engineInfo.set(model.model, n); profilNachholen(model) },
      verifyCommand: settings.agent.verifyCommand,
      // Welle 43: Entscheidung zum Pruefbefehl dieses Projekts (Karte; live gelesen - „Ohne Prüfbefehl“ wirkt sofort)
      verifyChoice: () => verifyChoiceOf(join(dataDir(), VERIFY_CHOICE_FILE), q.cwd),
      pruefbefehl: pruefbefehle.fuer(q.cwd), // Welle 74: still gemerkt, ohne Karte
      web: settings.web,
      memory: memoryStore,
      knowledge: knowledgeApi,
      skills: skillsApi,
      attachments,
      ...(q.zitate ? { zitate: zitateMitBildern(q.zitate, attachments) } : {}),
      autoVerify: settings.agent.autoVerify,
      loopGuard: settings.agent.loopGuard,
      repeatGuard: settings.agent.repeatGuard !== false,
      readBudget: settings.agent.readBudget,
      stages: settings.agent.stages,
      directives: settings.agent.directives,
      keywordRules: settings.agent.keywordRules ?? [],
      keywords: keywordsApi,
      syntaxCheck: settings.agent.syntaxCheck,
      spillLogs: settings.agent.outputToFile !== false,
      ...(settings.agent.lsp !== false ? { lsp: sharedLspManager() } : {}),
      ...(() => {
        const mcp = sharedMcpManager()
        mcp.configure(settings.mcp ?? { enabled: true, servers: [] })
        return mcp.hasEnabledServers() ? { mcp } : {}
      })(),
      ...(settings.agent.browserCheck !== false ? { browserCheck: runElectronBrowserCheck } : {}),
      finalBuild: settings.agent.finalBuild ?? true,
      errorContext: settings.agent.errorContext,
      autoLearn: settings.agent.autoLearn,
      autoLearnStrict: true, // Welle 72: Standard - nur nach rot -> gruen bzw. Korrektur (Profil: profileOptions)
      ...(queueLearnFiles ? { queueLearn: queueLearnFiles } : {}), // Welle 72: learn_from_file im Lauf merkt nur vor
      projectMemory: settings.agent.projectMemory,
      criticReview: settings.agent.criticReview,
      criticSkipGreen: settings.agent.criticSkipGreen === true,
      compactVerify: settings.agent.compactVerify !== false,
      // Welle 46b: je Chat festgehaltene Titel-Regel (sie entscheidet auch, ob <titel> ausgewertet wird) - auch beim Vorwaermen gleich
      ...chatPromptFlags(q.sessionId, settings),
      ramCacheDefault: settings.agent.ramCacheDefault !== false, // Welle 46b: llama-server-Standard 8192 MiB ohne --cache-ram
      testGuard: settings.agent.testGuard,
      reproFirst: settings.agent.reproFirst,
      effortHints: settings.agent.effortHints,
      reflection: settings.agent.reflection,
      reflectionLearn: settings.agent.reflectionLearn,
      notes: settings.agent.notes,
      tieredVerify: settings.agent.tieredVerify,
      repoMap: settings.agent.repoMap,
      knownFixes: settings.agent.knownFixes,
      learnOptions: { followUrls: settings.memory.followUrls, maxUrls: settings.memory.maxUrlsPerFile },
      backup: settings.agent.backups ? backupApi : undefined,
      befehle: befehlsHaken,
      askPermission,
      // Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt (live gelesen - neue Regeln gelten sofort)
      commandAllowed: (command) => commandAllowedByRules(loadSettings().agent.commandRules, q.cwd, command),
      // Welle 14 Teil 2: Regel-Hierarchie (globale FORGE.md aus dem Datenordner; CLAUDE.md/AGENTS.md liest der Kern)
      ruleFiles: settings.agent.ruleFiles !== false,
      globalRules: settings.agent.ruleFiles !== false ? globalRulesText() : '',
      // Welle 72: Prompt-Anfang (Systemprompt + Tool-Liste) dieses Chats - eingefroren beim ersten Auftrag
      ...(settings.agent.chatPromptFreeze === false ? { freezePrompt: false } : q.promptStart ? { promptStart: q.promptStart } : {}),
      // Welle 61: adaptive Thinking-Bremse
      adaptiveThinking: settings.agent.adaptiveThinking !== false
  }
}

/** Welle 72: Vormerken von Dateien zum Lernen (learn.ts setzt es - dort liegt die Warteschlange; runs.ts kennt learn.ts nicht). */
let queueLearnFiles: QueueLearn | null = null
export function setQueueLearn(fn: QueueLearn): void {
  queueLearnFiles = fn
}

/**
 * Welle 72: Modell eines Chats genau so vorbereitet wie fuer einen Auftrag (vorhandene ID, Denkstufe und Nachdenken des Chats, Familie,
 * Denktext im Verlauf) - EINE Quelle fuer Vorwaermen, Zusammenfassen und Hintergrund-Aufgaben. In die Sitzung kommt hoechstens, wie Denktext
 * gesendet wird (applyChatReasoning).
 */
async function chatModelFor(settings: Settings, sessionId: string | undefined, wanted: string): Promise<Settings['model']> {
  const model = { ...settings.model, model: wanted || settings.model.model }
  // Welle 15 Punkt 8: dasselbe Modell wie der naechste Auftrag (sonst laege der Vorlauf im falschen Modell bzw. scheiterte)
  model.model = (await pickModelFor(settings, model.model)).id
  // Welle 27 Punkt 18 / Welle 40: dieselbe Denkstufe (und dasselbe Nachdenken) wie der naechste Auftrag dieses Chats
  if (sessionId) {
    try {
      const s = getSession(sessionId)
      const r = resolveEffort({ pick: s.effortPick, pinned: s.effort, hasMessages: s.messages.length > 0, locked: effortLock(model, s).locked, setting: model })
      model.reasoningEffort = r.effort
      model.thinking = r.thinking
    } catch { /* Einstellung gilt */ }
  }
  await templateReady(model)
  resolveWire(model) // Welle 31: derselbe gesendete Wert wie im naechsten Auftrag (KV-Cache)
  applyChatReasoning(sessionId, model) // Welle 32: derselbe Body wie der naechste Auftrag (Denktext ja/nein)
  applyChatStart(sessionId, model, false)
  return model
}

/**
 * Welle 72: Knopf "Zusammenfassen" - haengt sich wie die automatische Kompression an den Chat an (gleiches Praefix), wenn er auf dem
 * Cache-Platz liegt; sonst eigener Prompt wie bisher (agent.compressChat entscheidet). Der Aufrufer haelt den GPU-Slot.
 */
export async function summarizeSession(sessionId: string, messages: ChatMessage[], signal?: AbortSignal, fokus?: string): Promise<ChatMessage[]> {
  const settings = loadSettings()
  const s = getSession(sessionId)
  const model = await chatModelFor(settings, sessionId, s.model)
  return agent.compressChat(runOptionsFor({ runId: `kompression-${randomUUID()}`, sessionId, cwd: s.cwd, mode: s.mode, userInput: '', messages, promptStart: s.promptStart }, settings, model, undefined), signal, fokus)
}

/** Welle 14 Teil 3: freigegebene Hooks des Projekts fuer diesen Lauf (sonst undefined, mit Hinweis bei offener/geaenderter Freigabe). */
function runHooksFor(runId: string, cwd: string, settings: Settings, mode: Mode): RunOptions['hooks'] {
  if (settings.agent.hooks === false || mode === 'plan') return undefined
  let st
  try {
    st = hooksStateFor(cwd, dataDir(), true)
  } catch {
    return undefined
  }
  if (st.status === 'approved') return st.hooks ?? undefined
  const message = st.status === 'pending'
    ? 'Dieses Projekt hat Hooks in forge.json, die du noch nicht freigegeben hast – sie laufen nicht. Freigeben: Karte im Chat.'
    : st.status === 'changed'
      ? 'Die Hooks in forge.json wurden seit deiner Freigabe geändert – sie laufen erst nach einer neuen Freigabe (Karte im Chat).'
      : st.status === 'invalid' ? `Hooks laufen nicht: ${st.error ?? 'forge.json fehlerhaft'}` : ''
  if (message) broadcast(IPC.RUN_EVENT, { type: 'error', runId, message, fatal: false } satisfies RunEvent)
  return undefined
}

/** Welle 14 Teil 2: Inhalt der globalen FORGE.md ('' = keine; Fehler = keine). */
function globalRulesText(): string {
  try {
    return readGlobalRules(dataDir())
  } catch {
    return ''
  }
}

let prewarmCtl: AbortController | null = null
/** Zuletzt vorgewaermte Unterhaltung (aktive Sitzung im Fenster) - fuer das Nachwaermen nach Forge-Zwischenaufrufen. */
let lastPrewarmArgs: WarmZiel | null = null

// ---- Welle 27 Punkte 17/18: Engine-Werte (nur lesend) und Template-Selbsttest ----
/** Schluessel des Template-Selbsttests: je Server + Modell; neu, sobald das Modell (wieder) geladen wurde (Modellstart). */
// Welle 31: Familie im Schluessel - Qwen 4 prueft andere Stufen (low/high/xhigh/none) als der Standard
const templateKey = (model: Settings['model']): string => `${slotKey(model)}|${model.model}${familyOf(model) === 'qwen4' ? '|qwen4' : ''}`
const templateRuns = new Set<string>()
const templatePending = new Map<string, Promise<void>>()
/** Welle 72: laeuft der Vorlagen-Test gerade zum ersten Mal, kurz auf ihn warten (rechnet nichts auf der GPU, sonst sofort weiter). */
async function templateReady(model: Settings['model'], maxMs = 2500): Promise<void> {
  const key = templateKey(model)
  const pending = [templateTestFor(key) ? undefined : templatePending.get(key), profilBereit(model)].filter((x) => x !== undefined)
  if (pending.length) await Promise.race([Promise.all(pending), new Promise<void>((r) => setTimeout(r, maxMs))])
}
/** Welle 78: Auftraege (Laufzeit-Modell), die ihr Profil schon nachgeholt haben. */
const nachgeholt = new WeakSet<object>()
/** Welle 78: erster Auftrag mit einem neuen Modell, das beim Start noch nicht geladen war: jetzt laeuft es, also sein Profil lesen. Der Anfang
 *  des Prompts bleibt in diesem Chat, wie er ist (model.vorn), aber die Grenzen fuers Nachdenken gelten ab der naechsten Runde. */
function profilNachholen(model: Settings['model']): void {
  if (nachgeholt.has(model) || istQwen(model) || modellProfilOf(model)) return
  nachgeholt.add(model)
  void refreshEngine(model).then((i) => { if (i?.loaded === false) nachgeholt.delete(model) }, () => undefined) // laedt noch: naechste Runde
}
let ramFitHooked = false

/** Welle 79: Das Modell-Menue ist offen und kennt geladene Modelle noch nicht: Profil gleich lesen, nicht erst beim naechsten Auftrag. Fragt nur
 *  geladene Modelle ab (laedt nie eins) und wirft nie. */
export async function profileNachsehen(geladen: string[]): Promise<void> {
  const settings = loadSettings()
  await Promise.all(geladen.map(async (id) => {
    const model = { ...settings.model, model: id }
    try {
      if (istQwen(model) || profilFuer(dataDir(), model)?.v === PROFIL_FASSUNG) return
      lerneProfil(dataDir(), model, await fetchEngineInfo(model, { timeoutMs: 2500 }))
      await profilBereit(model)
    } catch { /* bleibt unbekannt */ }
  }))
}

/** Engine-Werte vom Server lesen (GET /running + props), gelernte RAM-Passung laden, Template-Selbsttest einmal je Modellstart
 *  anstossen (laeuft im Hintergrund, ohne GPU). Nie fatal. */
export async function refreshEngine(model: Settings['model']): Promise<EngineInfo | null> {
  if (!ramFitHooked) {
    ramFitHooked = true
    onRamFitLearned((key, fit) => {
      const m = key.slice(key.lastIndexOf('|') + 1)
      if (m) rememberRamFit(dataDir(), m, fit)
    })
  }
  let info: EngineInfo | null = null
  try {
    info = await fetchEngineInfo(model, { timeoutMs: 2500 })
  } catch { info = null }
  const server = slotKey(model)
  const prev = engineInfoFor(server)
  if (info) setEngineInfo(server, info)
  lerneProfil(dataDir(), model, info) // Welle 78: was dieses Modell beim Nachdenken kann, steht in seiner Vorlage
  // Welle 32: supports_preserve_reasoning je Modell merken (auch fuer den ersten Auftrag nach dem Entladen)
  if (info?.preserveReasoning !== undefined) {
    try { rememberPreserveReasoning(dataDir(), model.model, info.preserveReasoning) } catch { /* nur Komfort */ }
  }
  try {
    const fit = rememberedRamFit(dataDir(), model.model)
    if (fit) setRamFit(`${server}|${model.model}`, fit)
  } catch { /* ohne gelernte Werte */ }
  // Modellstart erkannt (vorher entladen bzw. noch nie getestet): Selbsttest neu
  const key = templateKey(model)
  // Welle 78: nur noch fuer Qwen bzw. wenn der Server keine Vorlage nennt - der Test schickt feste Stufen, die andere Modelle ablehnen koennen
  if (info?.loaded !== false && (istQwen(model) || !info?.vorlage) && (!templateRuns.has(key) || prev?.loaded === false)) {
    templateRuns.add(key)
    // Welle 72: Ergebnis abwartbar (templateReady) - die erste Nachricht eines Chats legt fest, wie Denktext und Denkstufe gesendet werden
    const run = runTemplateTest({ ...model, wireFamily: familyOf(model) }, toOpenAiTools(ALL_TOOLS)).then((r) => setTemplateTest(key, r), () => { /* still ueberspringen */ })
    templatePending.set(key, run)
    void run.finally(() => { if (templatePending.get(key) === run) templatePending.delete(key) })
  }
  return info
}

/** Welle 27 Punkte 17/18: Engine-Werte, Template-Selbsttest und gelernte RAM-Passung (Kontext-Dialog, Doktor). Wirft nie. */
export async function engineReport(): Promise<EngineReport> {
  try {
    const settings = loadSettings()
    // Welle 32 Punkt 3: Modell des aktuellen Chats (nicht die Einstellung) - sonst liest/laedt Forge ein anderes Modell
    const model = { ...settings.model, model: (await pickModelFor(settings, currentModelId(settings.model.model))).id }
    const info = (await refreshEngine(model)) ?? engineInfoFor(slotKey(model))
    resolveWire(model)
    applyChatReasoning(lastActiveSessionId ?? undefined, model)
    // Welle 72: haelt die Vorlage den Denktext mit preserve_thinking, ist alles gut - auch wenn /props "nein" meldet
    const preserve = model.preserveThinking ? true : info?.preserveReasoning ?? rememberedPreserveReasoning(dataDir(), model.model)
    const genau = cacheGenauigkeit(info) // Welle 91
    const fehler = serverFehlerFor(`${slotKey(model)}|${model.model}`)
    return {
      summary: engineSummary(info), template: templateTestText(testAnzeige(model)), ram: ramFitText(ramFitFor(`${slotKey(model)}|${model.model}`)), model: [wireText(model), samplingText(info?.sampling)].filter(Boolean).join(' · '),
      // Welle 39 Punkt 5: Doktor-Warnung "Template wirft den Denktext weg" (nur lesend)
      ...(preserve !== undefined ? { preserveReasoning: preserve } : {}),
      hybrid: isHybridModel(familyOf(model), info?.arch),
      // Welle 91: nur aus dem Startbefehl gelesen (Doktor-Zeile); fehlt = nicht feststellbar
      ...(mtpStand(info) ? { mtp: mtpStand(info)!, ...(info?.specType ? { specType: info.specType } : {}) } : {}),
      ...(genau ? { cacheTyp: genau.text, cacheTypGrob: genau.grob } : {}),
      // Welle 91: Befund aus Messwerten - nur solange der Server-Stand derselbe ist wie beim Auftreten
      ...(fehler && (!fehler.bau || !info?.bau || fehler.bau === info.bau) ? { cacheFehler: { runden: fehler.runden, ...(info?.bau ?? fehler.bau ? { serverStand: info?.bau ?? fehler.bau } : {}), ...(info?.ctxCheckpoints !== undefined ? { ctxCheckpoints: info.ctxCheckpoints } : {}), ...(info?.checkpointMinStep !== undefined ? { checkpointMinStep: info.checkpointMinStep } : {}) } } : {})
    }
  } catch (e) {
    return { summary: `Engine-Werte nicht lesbar: ${(e as Error).message}`, template: templateTestText(undefined), ram: '' }
  }
}

/**
 * Welle 31: Modellfamilie und Stufenwechsel je Runde fuer diesen Lauf festlegen (nach refreshEngine: Architektur bekannt).
 * effortSwitchOk nur, wenn der Template-Selbsttest effortEarly === false gemeldet hat (Qwen 4: "none" je Runde erlaubt).
 */
export function resolveWire(model: Settings['model']): Settings['model'] {
  delete model.wireFamily
  profilFuer(dataDir(), model) // Welle 78: gemerktes Profil bereitstellen (auch wenn das Modell noch nicht geladen ist)
  model.wireFamily = familyOf(model)
  model.effortSwitchOk = templateTestOf(model)?.effortEarly === false
  model.visionOk = visionCapable(model.vision, engineInfoFor(slotKey(model))) // Welle 31: Bilder nur bei faehigem Modell
  return model
}

/**
 * Welle 31: Versteht das aktuelle Modell Bilder? Einstellung on/off direkt; auto = Server (/props modalities.vision bzw. --mmproj),
 * bei unbekanntem Stand einmal nachlesen (nur lesend, laedt kein Modell). Wirft nie.
 */
export async function visionState(modelId?: string): Promise<boolean> {
  try {
    const settings = loadSettings()
    const model = { ...settings.model, model: modelId || settings.model.model }
    if (model.vision === 'on' || model.vision === 'off') return model.vision === 'on'
    let info = engineInfoFor(slotKey(model))
    if (info?.vision === undefined) {
      const fresh = await fetchEngineInfo(model, { timeoutMs: 2500 }).catch(() => null)
      if (fresh) { setEngineInfo(slotKey(model), fresh); lerneProfil(dataDir(), model, fresh); info = fresh }
    }
    return visionCapable(model.vision, info)
  } catch {
    return false
  }
}

/** Welle 31: erkannte Familie und gesendete Stufe (Doktor, Kontext-Dialog). */
export function wireText(model: Settings['model']): string {
  const fam = model.wireFamily ?? familyOf(model)
  const effort = model.reasoningEffort ?? 'medium'
  const sent = requestEffort({ ...model, wireFamily: fam }).top
  if (!istQwen(model)) {
    // Welle 78: nach dem Modell-Profil
    const p = denkbildOf(model)
    const ohne = p?.vorgabeAus ? p.aus : p?.vorgabe
    return [
      !p ? 'Forge kennt dieses Modell noch nicht und schickt nichts Eigenes zum Nachdenken'
        : `Denkstufen laut ${stufenAusListe(model) ? 'Modell-Liste' : 'Chat-Vorlage'}: ${p.stufen.length ? p.stufen.join(', ') : p.offen ? 'nicht genannt' : 'keine'}${ohne ? ` (ohne Angabe gilt ${ohne})` : ''}${p.aus ? `, abschalten: ${p.aus}` : ''}`,
      `gesendete Denkstufe: ${sent ?? 'keine, es gilt die Vorgabe des Modells'} (Einstellung „${effort}“)`,
      model.visionOk ? 'Bilder: ja (werden als Bild gesendet)' : `Bilder: nein${model.vision === 'off' ? ' (Einstellung)' : ''}`,
      `Denktext im Verlauf: ${model.reasoningKept ? 'ja (wird mitgeschickt)' : 'nein'}${model.keepReasoning === 'on' || model.keepReasoning === 'off' ? ' (Einstellung)' : ''}`
    ].join(' · ')
  }
  const parts = [`Modellfamilie: ${familyLabel(fam)}${model.family && model.family !== 'auto' ? ' (Einstellung)' : ''}`, `gesendete Denkstufe: ${sent} (Einstellung „${effort}“)`]
  if (fam === 'qwen4' && model.thinking === 'adaptive') {
    parts.push(model.effortSwitchOk
      ? 'adaptives Nachdenken: Runden ohne Nachdenken senden „none“ (die Stufe steht nicht vorne im Prompt)'
      : 'adaptives Nachdenken: bei Qwen 4 bleibt die Stufe im ganzen Chat gleich (KV-Cache) – Nachdenken lässt sich nur für den ganzen Chat abschalten (Einstellung „Nachdenken: aus“)')
  }
  parts.push(model.visionOk ? 'Bilder: ja (werden als Bild gesendet)' : `Bilder: nein${model.vision === 'off' ? ' (Einstellung)' : ''}`)
  // Welle 32: Denktext frueherer Antworten im Verlauf (Qwen 4 mit preserve reasoning)
  parts.push(`Denktext im Verlauf: ${model.reasoningKept ? 'ja (wird mitgeschickt)' : 'nein'}${model.keepReasoning === 'on' || model.keepReasoning === 'off' ? ' (Einstellung)' : ''}`)
  return parts.join(' · ')
}

/** Ergebnis des Template-Selbsttests fuer dieses Modell (Doktor, Kontext-Dialog). */
export function templateTestOf(model: Settings['model']): ReturnType<typeof templateTestFor> {
  return templateTestFor(templateKey(model))
}

/** Welle 78: Selbsttest, nach dem Forge sich richtet. Qwen: nur der des Servers (wie bisher, bestehende Chats bleiben gleich); alle anderen:
 *  ihr Modell-Profil. */
function testFuer(model: Settings['model']): ReturnType<typeof templateTestFor> {
  const p = profilFuer(dataDir(), model) // auch aus dem Datenordner (direkt nach dem Start)
  return p && !istQwen(model) ? testAusProfil(p, model.model) : templateTestOf(model)
}
/** ... und der fuer Anzeigen: konnte der Server ihn nicht machen (Strata), auch bei Qwen das Ergebnis aus der Vorlage. */
function testAnzeige(model: Settings['model']): ReturnType<typeof templateTestFor> {
  const t = testFuer(model), p = modellProfilOf(model)
  return p && (!t || t.skipped) ? testAusProfil(p, model.model) : t
}

/** Welle 72: Steht die Denkstufe vorne im Prompt? Unbekannt (Test noch nicht gelaufen, Server ohne apply-template): ein Chat mit
 *  festgehaltener Stufe behaelt sie, und eine Auftrags-Wahl aendert sie vorsichtshalber nie. */
function effortLock(model: Settings['model'], s: { effort?: unknown } | null): { locked: boolean; runLocked: boolean } {
  const early = testFuer(model)?.effortEarly
  return { locked: early === true || (early !== false && !!s?.effort), runLocked: early !== false }
}

/**
 * Welle 27 Punkt 18: rendert das Template die Denkstufe weit vorne, bleibt sie innerhalb eines Chats fest (sonst muesste nach einem
 * Wechsel der ganze Verlauf neu eingelesen werden). Rueckgabe: Hinweis fuer den Chat, wenn die Einstellung abweicht.
 * Welle 40: Lauf- bzw. Chat-Wahl im Modell-Menue (run, Session.effortPick) ueberstimmt die Festlegung ausdruecklich (core/effort.ts);
 * "Aus" = Nachdenken aus fuer diesen Chat (model.thinking 'off'). Setzt model.reasoningEffort und model.thinking. Welle 72: die
 * Lauf-Wahl aendert die gesendete Stufe nicht (model.effortOnce, wirkt ueber das Denk-Budget) und wird nicht festgehalten.
 */
export function applyChatEffort(sessionId: string, model: Settings['model'], run?: EffortChoice): string {
  let s
  try { s = getSession(sessionId) } catch { s = null }
  const { locked, runLocked } = effortLock(model, s)
  const r = resolveEffort({ run, pick: s?.effortPick, pinned: s?.effort, hasMessages: !!s?.messages.length, locked, runLocked, setting: model })
  model.reasoningEffort = r.effort
  model.thinking = r.thinking
  if (r.once) model.effortOnce = r.once
  if (!s) return ''
  if (r.pinNote) {
    const { family, early, angebot } = effortCapsFor(model.model)
    const stufe = effortMenu(family, angebot, r.effort, undefined, vornGilt(s, model.model, early)).label || r.effort
    return `Denkstufe bleibt in diesem Chat bei „${stufe}“ – das Chat-Template schreibt sie an den Prompt-Anfang, ein Wechsel hieße: den ganzen Verlauf neu einlesen. Neue Stufe gilt im nächsten neuen Chat (oder oben im Modell-Menü unter „Nachdenken“ für diesen Chat wählen).`
  }
  // Stufe des Chats nur merken, wenn sie vorne im Prompt steht (sonst ist ein Wechsel harmlos - keine unnoetigen Schreibzugriffe)
  if (locked && s.effort !== r.effort) {
    try { saveSession({ ...s, effort: r.effort }) } catch { /* nur Komfort */ }
  }
  return ''
}

/** Welle 78: Prompt-Anfang dieses Chats festlegen (model.vorn, siehe vornFestlegen). merken = Auftrag (Vorwaermen schreibt nichts). */
function applyChatStart(sessionId: string | undefined, model: Settings['model'], merken: boolean): void {
  let s: ReturnType<typeof getSession> | null = null
  try { s = sessionId ? getSession(sessionId) : null } catch { s = null }
  const neu = vornFestlegen(s, model)
  if (merken && s && neu) {
    try { saveSession({ ...s, modellVorn: neu }) } catch { /* nur Komfort */ }
  }
}

/** Welle 40: Angaben fuer das Aufwand-Menue (Modellfamilie, Stufe vorne im Prompt?) - nur aus dem Zwischenspeicher, ohne Anfrage. */
export function effortCapsFor(modelId: string): EffortCaps {
  const settings = loadSettings()
  const model = { ...settings.model, model: modelId || settings.model.model }
  let early: boolean | null = null
  let angebot: AufwandAngebot | null | undefined
  try {
    const p = profilFuer(dataDir(), model)
    const d = denkbildOf(model), qwen = istQwen(model) // Welle 81: Modell-Liste vor Vorlage
    // Welle 78: auch „Aus“ kann vorne im Prompt stehen (Schalter), dann liest ein Wechsel den Chat ebenfalls neu
    early = testAnzeige(model)?.effortEarly ?? null
    if (p && !early && p.schalter.length && !p.schalterHinten.includes('')) early = true
    if (p && early === false && !qwen && d?.stufen.some((s) => !kenntStufe(p, s))) early = null // Stufen nur aus der Liste: Forge weiss nicht, wo sie stehen
    // null = Modell noch nicht gelesen. Qwen laesst sich in Forge immer abschalten und schickt seine Stufen auf eigene Weise
    angebot = d ? aufwandAngebot(d, qwen || nullIstAus(model, true), qwen ? (w) => requestEffort({ ...model, reasoningEffort: w, thinking: 'adaptive' }).top ?? '' : undefined) : qwen ? undefined : null
  } catch { early = null }
  return { family: familyOf(model), early, ...(angebot !== undefined ? { angebot } : {}) }
}

/**
 * Welle 32 Punkt 1 / Welle 35: Denktext frueherer Antworten mitschicken? Einstellung on/off gilt direkt; auto = bei jeder
 * Modellfamilie an, wenn das Template ihn rendert (/props supports_preserve_reasoning, sonst der gemerkte Wert). Bei auto bleibt der
 * Wert im ganzen Chat gleich (Session.keepReasoning) - ein Wechsel hiesse: ab der ersten Antwort alles neu einlesen. Setzt
 * model.reasoningKept. Wirft nie.
 */
export function applyChatReasoning(sessionId: string | undefined, model: Settings['model'], notice?: (text: string) => void): Settings['model'] {
  const fam = model.wireFamily ?? familyOf(model)
  let engine = engineInfoFor(slotKey(model))
  if (engine?.preserveReasoning === undefined) {
    let remembered: boolean | undefined
    try { remembered = rememberedPreserveReasoning(dataDir(), model.model) } catch { remembered = undefined }
    if (remembered !== undefined) engine = { ...(engine ?? { cmdKnown: false, at: 0 }), preserveReasoning: remembered }
  }
  let s: ReturnType<typeof getSession> | null = null
  if (sessionId) {
    try { s = getSession(sessionId) } catch { s = null }
  }
  // Welle 72: der Selbsttest weiss es genauer als /props. preserve = Vorlage behaelt Denktext nur auf Bitte (preserve_thinking);
  // drops = sie wirft ihn bei jeder neuen Benutzer-Nachricht weg. Ohne Testergebnis gilt, was dieser Chat zuletzt nutzte.
  const test = testFuer(model)
  const tested = typeof test?.appendReasoning === 'boolean'
  const wire = tested ? thinkingWireOf(test) : s?.thinkingWire
  const auto = wire === 'preserve' ? true : keepReasoningFor('auto', fam, engine) ?? (tested && !wire && test.reasoningShown ? true : undefined)
  const want = model.keepReasoning === 'on' ? true : model.keepReasoning === 'off' ? false : auto
  model.reasoningKept = want === true
  // Chat hat schon Antworten und einen festgelegten Wert: dabei bleiben (gleiches Praefix wie bisher) - ausser der Test hat gerade erst
  // gezeigt, dass preserve_thinking hilft (einmal neu einlesen, danach nie mehr)
  const forced = model.keepReasoning === 'on' || model.keepReasoning === 'off'
  const pinned = !forced && s && typeof s.keepReasoning === 'boolean' && s.messages.some((m) => m.role === 'assistant') && !(wire === 'preserve' && s.thinkingWire !== 'preserve')
  if (pinned) model.reasoningKept = s!.keepReasoning === true
  if (wire === 'preserve' && model.reasoningKept) model.preserveThinking = true
  if (wire === 'drops' || (tested && !model.reasoningKept && test.appendPrefix === false)) model.thinkingDrops = true
  if (!s) return model
  // Festlegen nur bei bekanntem Wert (unbekannt = aus, aber noch offen fuer den naechsten Auftrag)
  const next = { ...(!forced && !pinned && want !== undefined ? { keepReasoning: want } : {}), thinkingWire: wire }
  const changed = (next.keepReasoning !== undefined && next.keepReasoning !== s.keepReasoning) || next.thinkingWire !== s.thinkingWire
  if (notice && wire === 'drops' && s.thinkingWire !== 'drops') notice(THINKING_DROPS_TEXT)
  // Vorwaermen (ohne notice) merkt sich "drops" nicht - sonst kaeme der Hinweis im Chat nie
  if (changed && (notice || next.thinkingWire !== 'drops')) {
    try { saveSession({ ...s, ...next }) } catch { /* nur Komfort */ }
  }
  return model
}
/** Welle 72: Hinweis im Chat (einmal je Unterhaltung), wenn die Chat-Vorlage alten Denktext wegwirft und preserve_thinking nicht hilft. */
export const THINKING_DROPS_TEXT =
  'Die Chat-Vorlage deines Modell-Servers wirft das Nachdenken früherer Schritte weg, sobald eine neue Nachricht kommt. Deshalb liest das Modell den letzten Auftrag bei jeder neuen Nachricht einmal neu ein. ' +
  'Hinweise und Prüfungen mitten im Auftrag schickt Forge so, dass nichts neu gelesen wird. Abhilfe steht im Doktor unter „Engine (KV-Cache)“.'

/** Welle 74: neuer Titel ueberall zugleich - Ereignis (Effekt), Liste, Hintergrund-Liste und spaetere Mitteilungen dieses Chats. */
function titelNeuMelden(sessionId: string, from: string, to: string): void {
  for (const r of summaries.values()) if (r.sessionId === sessionId && r.title === titelAnzeige(from).slice(0, 60)) r.title = to.slice(0, 60)
  meldeTitel(broadcast, sessionId, from, to, 'forge')
  broadcast(IPC.SESSIONS_CHANGED, null)
  listChanged()
}

/** Versteckte Titel-Nachfrage ist beantwortet: Verlauf und Titel sichern, dann melden (die Oberflaeche haengt beide Nachrichten unsichtbar an). */
function nachfrageFertig(sessionId: string, runId: string, e: TitelAntwort): string | null {
  const hiess = titelVon(sessionId)
  try {
    const t = titelAusNachfrage(sessionId, e)
    if (e.messages.length) broadcast(IPC.RUN_EVENT, { type: 'title_exchange', runId, sessionId, messages: e.messages, title: '' } satisfies RunEvent)
    if (t) titelNeuMelden(sessionId, hiess, t)
    return t
  } catch {
    return null // Titel ist nur Komfort
  }
}

/** So lange wartet „Titel neu finden“ darauf, dass Lernen oder Waermen den Server freigibt. */
const TITEL_WARTEN_MS = 3000
/** Laufende Nachfrage von „Titel neu finden“: kommt ein Auftrag, gibt sie den Server bald frei (yieldLearning). */
let neuFinden: AbortController | null = null

/**
 * Welle 74: „Titel neu finden“ (Rechtsklick). Gefragt wird sofort, wenn der Server frei ist UND genau diesen Chat noch im Speicher hat (oder
 * seine Sicherung laden kann) - sonst merkt Forge es sich fuer das Ende des naechsten Auftrags: fuer einen Titel wird nie neu eingelesen.
 */
export async function retitleSession(sessionId: string): Promise<RetitleResult> {
  const hiess = titelVon(sessionId)
  wantTitle(sessionId, true)
  if (!titelFrageNachLauf(sessionId, true, {})) {
    wantTitle(sessionId, false)
    return { state: 'leer', title: hiess }
  }
  const spaeter: RetitleResult = { state: 'spaeter', title: hiess }
  if (isRunBusy() || isSessionRunBusy(sessionId) || warmBlocked()) return spaeter
  try {
    const st = await serverManager.status()
    if (st.state !== 'running' && st.state !== 'foreign') return spaeter
  } catch { return spaeter }
  yieldLearning()
  abortPrewarm()
  let release = gpuSlot.tryAcquire('Titel')
  for (const bis = Date.now() + TITEL_WARTEN_MS; !release && !isRunBusy() && Date.now() < bis;) {
    await new Promise((r) => setTimeout(r, 50))
    release = gpuSlot.tryAcquire('Titel')
  }
  if (!release) return spaeter
  try {
    if (isRunBusy()) return spaeter
    const settings = loadSettings()
    const s = getSession(sessionId)
    const model = await chatModelFor(settings, sessionId, s.model)
    dropStaleSlot(model)
    if (chatSlots.enabled(model) && chatSlots.has(sessionId, model.model)) await chatSlots.switchTo(sessionId, model).catch(() => ({ restored: null }))
    const opts = runOptionsFor({ runId: `titel-${randomUUID()}`, sessionId, cwd: s.cwd, mode: s.mode, userInput: '', messages: s.messages, promptStart: s.promptStart }, settings, model, async () => false)
    neuFinden = new AbortController()
    const r = await agent.titleExchangeFor(opts, titelFrageNachLauf(sessionId, true, {}) ?? '', neuFinden.signal)
    if (!r) return spaeter
    const neu = nachfrageFertig(sessionId, '', r)
    if (r.failed) return spaeter
    return { state: neu ? 'neu' : 'gleich', title: titelVon(sessionId) }
  } catch {
    return spaeter
  } finally {
    neuFinden = null
    release()
  }
}

/**
 * Welle 46b: Titel-Regel dieses Chats - festgehaltener Wert (Session.promptFlags), sonst die Einstellung: sie steht im eingefrorenen
 * Systemprompt und entscheidet, ob <titel> ausgewertet wird. directStyle ist seit Welle 72 der aktuelle Wert: der Systemprompt bleibt
 * trotzdem gleich, ein Umschalten steht als Hinweis in der naechsten Nachricht. Nur lesend, wirft nie.
 */
export function chatPromptFlags(sessionId: string | undefined, settings: Pick<Settings, 'agent' | 'ui'>): { modelTitle: boolean; directStyle: boolean } {
  const now = { modelTitle: settings.ui.modelTitle !== false, directStyle: settings.agent.directStyle !== false }
  if (settings.agent.chatPromptFreeze === false || !sessionId) return now
  try {
    const f = getSession(sessionId).promptFlags
    if (typeof f?.modelTitle === 'boolean') return { ...now, modelTitle: f.modelTitle }
  } catch { /* Sitzung fehlt: Einstellungen */ }
  return now
}

/** Welle 46b: beim ersten Auftrag eines Chats die Titel-Regel festhalten (Session.promptFlags). Wirft nie. */
export function freezeChatPrompt(sessionId: string, settings: Pick<Settings, 'agent' | 'ui'>): void {
  if (settings.agent.chatPromptFreeze === false) return
  try {
    const s = getSession(sessionId)
    if (s.promptFlags) return
    saveSession({ ...s, promptFlags: { modelTitle: settings.ui.modelTitle !== false } })
  } catch { /* nur Komfort */ }
}

/** Welle 72: den eingefrorenen Prompt-Anfang eines Chats speichern (ueberlebt Neustart und Update). Wirft nie. */
function savePromptStart(sessionId: string, p: PromptStart): void {
  try {
    saveSession({ ...getSession(sessionId), promptStart: p })
  } catch { /* nur Komfort: nach einem Neustart einmal neu gebaut */ }
}

/**
 * Welle 32 Punkt 3: Modell-ID, die Forge-Nebenaufrufe ohne eigene Sitzung nutzen (Lernen, Pruefer, Zusammenfassen, Engine-Werte):
 * das Modell des laufenden Auftrags, sonst des zuletzt aktiven Chats, sonst die Einstellung. So tauscht llama-swap nie wegen Forge.
 */
export function currentModelId(settingsModel?: string): string {
  if (active) {
    const m = active.model || sessionModelId(active.sessionId)
    if (m) return m
  }
  if (lastPrewarmArgs?.model) return lastPrewarmArgs.model
  if (lastActiveSessionId) {
    try {
      const m = getSession(lastActiveSessionId).model
      if (m) return m
    } catch { /* Sitzung weg */ }
  }
  if (settingsModel) return settingsModel
  try { return loadSettings().model.model } catch { return '' }
}

/** Welle 32 Punkt 3: Modell einer Sitzung ('' = unbekannt) - Nebenaufrufe zu einem Chat nutzen genau dieses Modell. */
export function sessionModelId(sessionId: string | undefined): string {
  if (!sessionId) return ''
  try { return getSession(sessionId).model || '' } catch { return '' }
}

/**
 * Nachwaermen: ein Forge-Zwischenaufruf mit eigenem Prompt (Lernen aus Datei) hat den einzigen Cache-Platz (--parallel 1) belegt.
 * Danach das Praefix der aktiven Unterhaltung wieder laden, damit die naechste Nachricht nicht alles neu einlesen muss.
 * Gleiche Bedingungen wie prewarmSession (Einstellung an, kein Lauf, Server laeuft schon). Nie fatal.
 */
export async function rewarmActiveSession(): Promise<PrewarmResult> {
  if (!lastPrewarmArgs) return { ok: false, skipped: 'off' }
  try {
    return await prewarmSession(lastPrewarmArgs)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/**
 * Welle 27 Punkte 4/16: Hauptverlauf einer bestimmten Sitzung nachwaermen (Laufende, nach dem Pruefer) - mit Sitzung, Modus und
 * Modell des Chats, nicht des gerade offenen Fensters. Wartet auf den GPU-Slot, bricht ab, sobald ein Auftrag startet (pump ruft
 * abortPrewarm), und sendet nichts, wenn der Platz den Stand schon haelt. Nie fatal.
 */
export async function rewarmSession(sessionId: string, o: { force?: boolean } = {}): Promise<PrewarmResult> {
  let s
  try { s = getSession(sessionId) } catch { return { ok: false, skipped: 'off' } }
  try {
    // Welle 72: force = der Pruefer selbst holt am Ende den Chat zurueck (fuer alle anderen ist das Waermen dann noch gesperrt)
    return await warmSession({ sessionId, mode: s.mode, model: s.model }, { wait: true, onlyIfCold: true, ...(o.force ? { force: true } : {}) })
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

// ---- Welle 30 Punkt 4: Modell warm halten (llama-swap ttl) ----
/** Abstand der Warmhalte-Aufrufe (llama-swap entlaedt nach ttl 1800 s Leerlauf). */
export const KEEP_WARM_INTERVAL_MS = 25 * 60_000
/** Zuletzt aktive Sitzung (letzter Auftrag bzw. zuletzt geoeffnet) - ihr Hauptpraefix wird warm gehalten. */
let lastActiveSessionId: string | null = null

/**
 * Ein Warmhalte-Schritt: nur mit Einstellung "Modell warm halten", ohne laufenden/wartenden Auftrag und bei freiem GPU-Slot. Sendet
 * das Hauptpraefix der zuletzt aktiven Sitzung (System + Tools + Verlauf, max_tokens 1) - haengt nur an, mit niedrigstem Vorrang
 * (weicht jedem anderen Aufruf). Leere Sitzung = nichts. Nie fatal.
 */
export async function keepWarmTick(): Promise<PrewarmResult> {
  const settings = loadSettings()
  if (settings.agent.keepWarm !== true) return { ok: false, skipped: 'off' }
  if (isRunBusy() || gpuSlot.holder() !== null || gpuSlot.waiting() > 0) return { ok: false, skipped: 'busy' }
  if (!lastActiveSessionId) return { ok: false, skipped: 'off' }
  let s
  try { s = getSession(lastActiveSessionId) } catch { return { ok: false, skipped: 'off' } }
  if (!s.messages.some((m) => m.role === 'user')) return { ok: false, skipped: 'off' }
  try {
    return await warmSession({ sessionId: s.id, mode: s.mode, model: s.model }, { wait: false, onlyIfCold: false, label: 'Warmhalten', ignoreSetting: true })
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

let keepWarmTimer: ReturnType<typeof setInterval> | null = null
/** Warmhalten starten (Main beim Programmstart). Die Einstellung wird bei jedem Schritt gelesen (an/aus wirkt sofort). */
export function startKeepWarm(intervalMs = KEEP_WARM_INTERVAL_MS): () => void {
  if (keepWarmTimer) clearInterval(keepWarmTimer)
  keepWarmTimer = setInterval(() => { if (!shuttingDown) void keepWarmTick() }, intervalMs)
  keepWarmTimer.unref?.()
  return () => {
    if (keepWarmTimer) clearInterval(keepWarmTimer)
    keepWarmTimer = null
  }
}

/** Welle 72: Hauptchat nach einem Block von Hintergrund-Aufgaben einmal nachwaermen (nur wenn er vom Platz verdraengt wurde). */
export async function rewarmLastChat(): Promise<PrewarmResult> {
  return lastActiveSessionId && !shuttingDown ? rewarmSession(lastActiveSessionId) : { ok: false, skipped: 'off' }
}

/** Laufendes Vorwaermen abbrechen (ein echter Lauf hat Vorrang - llama.cpp hat nur einen Slot). */
export function abortPrewarm(): void {
  warming = null // nichts mehr, woran sich ein neues Waermen anhaengen koennte
  stopPrewarm()
}
function stopPrewarm(): void {
  prewarmCtl?.abort()
  prewarmCtl = null
}

/**
 * Kontext vorwaermen: gleicher Praefix wie der naechste echte Request (System + Tools + Verlauf), max_tokens 1.
 * Nur wenn eingeschaltet, kein Lauf aktiv/wartend und der Server schon laeuft (startet nie einen Server).
 * Welle 72: gewaermt wird beim TIPPEN (open fehlt). open = Chat nur geoeffnet bzw. Lauf zu Ende: es geht keine Anfrage hinaus - gemeldet
 * wird nur, ob der Stand schon auf dem Platz liegt. Einzige Ausnahme: eine gesicherte Slot-Datei dieses Chats kann geladen werden.
 * Modus und Entwurfstext aendern den Prompt-Anfang nicht (promptStart) - sie spielen beim Vorwaermen keine Rolle.
 */
export async function prewarmSession(o: WarmZiel & { open?: boolean }): Promise<PrewarmResult> {
  const remember = (): void => {
    lastPrewarmArgs = { ...(o.sessionId ? { sessionId: o.sessionId } : {}), ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.folders ? { folders: o.folders } : {}), mode: o.mode, model: o.model }
    if (o.sessionId) lastActiveSessionId = o.sessionId
  }
  // Nur anklicken macht einen Chat noch nicht zum aktiven (Nachwaermen, Warmhalten und Sichern gelten weiter dem bisherigen)
  if (!o.open) remember()
  // Welle 35: onlyIfCold = true -> liegt das exakte Praefix schon auf dem Slot, keinen max_tokens:1-Request senden (verhindert
  // bei Hybrid-Modellen die Zustandsverschiebung um 1 Token und den anschliessenden Checkpoint-Ruecksprung von ~512 Tokens).
  const r = await warmSession(o, { wait: false, onlyIfCold: true, ...(o.open ? { openOnly: true } : {}) })
  if (o.open && r.ok) remember()
  return r
}

/** Was vorgewaermt wird: ein Chat oder ein neuer (cwd leer = ohne Ordner; folders = selbst gewaehlte Ordner neben cwd, dann gehoert er zu keinem Projekt). */
export interface WarmZiel { sessionId?: string; cwd?: string; folders?: ProjectFolder[]; mode: Mode; model: string }

/** Welle 30: Bezeichnungen der Waerm-Aufrufe im GPU-Slot (weichen jedem anderen Aufruf, zaehlen nicht als "laeuft"). */
export const WARM_LABELS: ReadonlySet<string> = new Set(['Vorwärmen', 'Nachwärmen', 'Warmhalten'])

/** Welle 72: laufendes Waermen je Stand - wer denselben Stand noch einmal waermen will (Nachwaermen am Laufende, dann tippt der Benutzer),
 *  haengt sich an, statt den halb eingelesenen Verlauf abzubrechen und von vorn zu beginnen. */
let warming: { key: string; run: Promise<PrewarmResult> } | null = null
async function warmSession(o: WarmZiel, w: Parameters<typeof warmSessionNow>[1]): Promise<PrewarmResult> {
  if (w.openOnly) return warmSessionNow(o, w)
  let key = `entwurf|${o.cwd ?? ''}|${JSON.stringify(o.folders ?? null)}|${o.model}`
  if (o.sessionId) {
    const s = getSession(o.sessionId)
    key = `${s.id}|${s.messages.length}|${o.model || s.model}`
  }
  if (warming?.key === key) {
    const r = await warming.run
    if (r.ok || isRunBusy()) return r // sonst (abgebrochen, Server-Fehler) selbst versuchen
  }
  const me = { key, run: warmSessionNow(o, w).finally(() => { if (warming === me) warming = null }) }
  warming = me
  return me.run
}

async function warmSessionNow(o: WarmZiel, w: { wait: boolean; onlyIfCold: boolean; label?: string; ignoreSetting?: boolean; openOnly?: boolean; force?: boolean }): Promise<PrewarmResult> {
  const settings = loadSettings()
  if (settings.agent.prewarm === false && !w.ignoreSetting) return { ok: false, skipped: 'off' }
  const label = w.label ?? (w.wait ? 'Nachwärmen' : 'Vorwärmen')
  if (isRunBusy() || (warmBlocked() && !w.force)) return { ok: false, skipped: 'busy' }
  if (w.openOnly && gpuSlot.holder() !== null) return { ok: false, skipped: 'busy' } // Welle 72: Anklicken bricht nichts ab
  try {
    const st = await serverManager.status()
    if (st.state !== 'running' && st.state !== 'foreign') return { ok: false, skipped: 'server' }
  } catch {
    return { ok: false, skipped: 'server' }
  }
  if (isRunBusy()) return { ok: false, skipped: 'busy' }
  // Entwurf (Neue Unterhaltung, noch keine Sitzung): leerer Verlauf im gewaehlten Ordner. Ohne Ordner (Welle 74): der Arbeitsordner von heute,
  // den der Chat beim Senden bekommt - und wie dort keine Ordner eines Projekts, nur die selbst gewaehlten.
  const cwd = o.sessionId ? '' : o.cwd || workspaceDir()
  const lose = !o.sessionId && (!o.cwd || o.folders) ? satzFuer(null, cwd, { chat: { cwd, project: '', folders: o.folders ?? [] } }) : undefined
  const session = o.sessionId ? getSession(o.sessionId) : { id: `entwurf:${cwd}`, cwd, model: '', messages: [] as ChatMessage[], stats: null }
  if (!session.cwd || isForeignPath(session.cwd, process.platform)) return { ok: false, skipped: 'off' }
  if (w.openOnly && gpuSlot.holder() !== null) return { ok: false, skipped: 'busy' }
  stopPrewarm() // ein Waermen fuer einen anderen Stand
  const ctl = new AbortController()
  prewarmCtl = ctl
  // Welle 13b: GPU-Slot - laeuft Lernen/Zusammenfassen (oder wartet ein Auftrag), nicht vorwaermen. Ein frueheres Vorwaermen
  // gibt den Slot nach dem Abbruch gleich frei - kurz darauf warten. Welle 27: Nachwaermen (wait) wartet in der Reihe.
  let release: (() => void) | null = null
  // Welle 30 Punkt 2: verdraengbar - ein Auftrag (bzw. jeder andere Aufruf) bricht das Waermen sofort ab
  const slotOpts = { onPreempt: () => ctl.abort() }
  if (w.wait) {
    try {
      release = await gpuSlot.acquire(label, ctl.signal, slotOpts)
    } catch {
      if (prewarmCtl === ctl) prewarmCtl = null
      return { ok: false, skipped: 'aborted' }
    }
  } else {
    release = gpuSlot.tryAcquire(label, slotOpts)
    for (let i = 0; !release && WARM_LABELS.has(gpuSlot.holder() ?? '') && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 25))
      release = gpuSlot.tryAcquire(label, slotOpts)
    }
  }
  if (!release) {
    if (prewarmCtl === ctl) prewarmCtl = null
    return { ok: false, skipped: 'busy' }
  }
  if (isRunBusy() || ctl.signal.aborted) {
    if (prewarmCtl === ctl) prewarmCtl = null
    release()
    return { ok: false, skipped: ctl.signal.aborted ? 'aborted' : 'busy' }
  }
  const model = await chatModelFor(settings, o.sessionId, o.model || session.model)
  dropStaleSlot(model)
  if (ctl.signal.aborted || isRunBusy()) {
    if (prewarmCtl === ctl) prewarmCtl = null
    release()
    return { ok: false, skipped: ctl.signal.aborted ? 'aborted' : 'busy' }
  }
  const opts = runOptionsFor(
    { runId: `prewarm-${randomUUID()}`, sessionId: session.id, cwd: session.cwd, mode: o.mode, userInput: '', messages: session.messages, cacheHistory: session.stats?.cacheHistory, serverFehlerGemeldet: session.stats?.serverFehlerGemeldet, promptStart: 'promptStart' in session ? session.promptStart : undefined, ...(lose ? { folders: lose } : {}) },
    settings, model, async () => false
  )
  try {
    // Welle 39 Punkt 4: Chatwechsel - bisherigen Chat sichern, Sicherung dieses Chats laden (nur mit --slot-save-path)
    // Welle 72: nur geoeffnet und keine Sicherung da -> weder sichern noch senden, nur nachsehen
    const checkOnly = w.openOnly === true && !(o.sessionId && chatSlots.enabled(model) && chatSlots.has(o.sessionId, model.model))
    const sw = checkOnly ? { restored: null } : await chatSlots.switchTo(o.sessionId ?? '', model).catch(() => ({ restored: null }))
    if (ctl.signal.aborted) return { ok: false, skipped: 'aborted' }
    const r = await agent.prewarm(opts, ctl.signal, { ...(w.onlyIfCold ? { onlyIfCold: true } : {}), ...(checkOnly || (w.openOnly && sw.restored !== true) ? { checkOnly: true } : {}) })
    chatSlots.afterWarm(sw, r)
    const ttlSec = engineInfoFor(slotKey(model))?.ttlSec
    return r.ok && ttlSec ? { ...r, ttlSec } : r
  } finally {
    if (prewarmCtl === ctl) prewarmCtl = null
    release()
  }
}

/** Welle 72: laenger als ttl keine Anfrage -> llama-swap hat das Modell entladen, der gemerkte Stand auf dem Platz gilt nicht mehr
 *  (sonst meldete das Vorwaermen "schon warm" und die naechste Nachricht las doch alles neu ein). */
function dropStaleSlot(model: Settings['model']): void {
  const key = slotKey(model)
  const ttl = engineInfoFor(key)?.ttlSec
  const at = lastOnSlot(key)?.at
  if (ttl && at && Date.now() - at > ttl * 1000) forgetSlot(key)
}

/**
 * Welle 15 Punkt 8: Modell-ID, die der Server kennt (Rueckfall auf das vorhandene Modell). Wirft nie; Fehler/kein Server ->
 * gewuenschte ID unveraendert.
 */
export async function pickModelFor(settings: Pick<Settings, 'model' | 'server'>, wanted: string): Promise<{ id: string; fallbackFrom?: string; name?: string }> {
  try {
    return await resolveModelId({ model: settings.model, configPath: settings.server.configPath }, wanted)
  } catch {
    return { id: wanted }
  }
}

/** Laeuft gerade ein Auftrag (oder wartet einer)? Welle 11: der Lernordner-Autostart wartet dann. */
export function isRunBusy(): boolean {
  // Welle 72: ein Auftrag, dessen Ende gemeldet ist und der nur noch lernt, zaehlt nicht mehr (den GPU-Slot haelt er bis zum Schluss)
  return (active !== null && !active.ended) || queue.some((q) => !chatBelegt(q)) // Welle 74: Auftraege im Hintergrund halten niemanden auf
}

/** Welle 74: laeuft irgendetwas, das ein Neustart oder Beenden abbrechen wuerde (auch im Hintergrund)? */
export function anyRunLive(): boolean { // function: updater-wire.ts braucht sie schon beim Laden (Kreis runs <-> updater)
  return isRunBusy() || [...laeufe.values()].some((l) => !l.q.ended)
}

/** Welle 72: lernt der vorige Auftrag gerade noch, sofort abbrechen (der Benutzer will das Modell jetzt selbst). */
export function yieldLearning(): void {
  if (active?.ended) agent.stopLearning(active.runId)
  if (neuFinden) nachfrageBeenden(neuFinden)
}

/** Welle 13b: laeuft (oder wartet) ein Auftrag in dieser Unterhaltung? Dann kein manuelles Komprimieren (Lauf-Nachrichten). */
export function isSessionRunBusy(sessionId: string): boolean {
  return (active?.sessionId === sessionId && !active.ended) || queue.some((q) => q.sessionId === sessionId) || [...laeufe.values()].some((l) => l.q.sessionId === sessionId && !l.q.ended)
}

/** Welle 79: loest sich auf, sobald der Auftrag gestoppt wird; weg = nicht mehr darauf warten. */
function gestoppt(signal?: AbortSignal): { wenn: Promise<null>; weg: () => void } {
  let ruf = (): void => undefined
  const wenn = new Promise<null>((r) => { ruf = () => r(null) })
  if (signal?.aborted) ruf()
  else signal?.addEventListener('abort', ruf, { once: true })
  return { wenn, weg: () => signal?.removeEventListener('abort', ruf) }
}

/**
 * Modellserver sicherstellen (gemeinsam fuer Laeufe und Welle-11-Lernen): stopped -> starten und bis running warten,
 * foreign/running -> ok. Startet nie einen zweiten Server (serverManager kennt fremde Server). onInfo meldet den Start.
 * Bricht signal ab, wartet niemand mehr darauf (error ''); der Server startet im Hintergrund weiter, der naechste Auftrag haengt sich daran.
 */
export async function ensureModelServer(onInfo?: (msg: string, phase: 'server' | 'modell') => void, model?: Settings['model'], signal?: AbortSignal): Promise<{ ok: true } | { ok: false; error: string }> {
  let st
  try {
    st = await serverManager.status()
  } catch {
    return { ok: true } // Statusermittlung fehlgeschlagen: normal weiter, der Request meldet den echten Fehler
  }
  if (st.state === 'running' || st.state === 'foreign') return { ok: true }
  if (st.state !== 'stopped' && st.state !== 'error' && st.state !== 'starting') return { ok: true }
  onInfo?.('Der Modell-Server startet. Dein Auftrag beginnt danach von selbst.', 'server')
  const stopp = gestoppt(signal)
  const r = await Promise.race([serverManager.start(), stopp.wenn]).finally(stopp.weg)
  if (!r) return { ok: false, error: '' }
  if (r.ok && r.status.state === 'running') {
    // Welle 13b: frisch gestartet - Modell mit Geduld laden lassen (/upstream/<modell>/health), statt im ersten Request zu warten
    onInfo?.('Das Modell wird geladen, das dauert bis zu einer Minute.', 'modell')
    try {
      await modelHealthy(model ?? (() => { const sm = loadSettings().model; return { ...sm, model: currentModelId(sm.model) } })(), { attempts: 2, timeoutMs: 120_000, signal }) // Welle 32: Modell des Chats
    } catch { /* der Request meldet den echten Fehler */ }
    return { ok: true }
  }
  const err = r.ok ? r.status.error : r.error
  return { ok: false, error: err ? `${err.message}${err.hint ? ' ' + err.hint : ''}` : 'Der Modell-Server konnte nicht gestartet werden.' }
}

/** Fehler werden als verstaendliche Meldung an den Run gemeldet (fatal), der Run endet. null = Server laeuft, sonst der Fehlertext ('' = gestoppt). */
async function ensureServer(runId: string, model?: Settings['model'], signal?: AbortSignal): Promise<string | null> {
  let laedt = false
  const r = await ensureModelServer((message, phase) => {
    laedt = phase === 'modell'
    broadcast(IPC.RUN_EVENT, { type: 'error', runId, message, fatal: false, hinweis: true } satisfies RunEvent)
    broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, ...(laedt ? { phase: 'model_loading' } : { phase: 'prep', detail: SERVER_START }) } satisfies RunEvent)
  }, model, signal)
  if (signal?.aborted) return ''
  if (laedt) broadcast(IPC.RUN_EVENT, { type: 'wait_progress', runId, phase: 'model_loading', detail: WAIT_PHASE_END } satisfies RunEvent)
  if (r.ok) return null
  broadcast(IPC.RUN_EVENT, { type: 'error', runId, message: r.error, fatal: true, server: true } satisfies RunEvent)
  return r.error
}

/** "Immer fuer diesen Run" merken (aus PERMISSION_REPLY mit always=true): gilt fuer alles derselben Art, z. B. jede Dateiaenderung. MCP: nur dieses Werkzeug. */
export function rememberAlways(runId: string, toolName: string, args?: Record<string, unknown>): void {
  if (!alwaysAllow.has(runId)) alwaysAllow.set(runId, new Set())
  alwaysAllow.get(runId)!.add(freigabeArt(toolName, args))
}

export function shutdownRuns(): void {
  shuttingDown = true // Pruefung Welle 14: waehrend des Beendens (llama-swap stoppen) startet pump() keinen weiteren Auftrag
  runMarker.quitting() // Welle 18 C: laufender Auftrag bleibt markiert ("Forge wurde geschlossen") - Hinweis "Weiter" beim naechsten Start
  for (const l of laeufe.values()) agent.abort(l.q.runId)
  killAllChildren()
  killAllBackground() // Welle 14: Hintergrund-Prozesse (Dev-Server, Watcher) aller Laeufe
}
