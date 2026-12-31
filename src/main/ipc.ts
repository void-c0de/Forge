// Alle IPC-Handler (Kanalnamen aus core/ipc-channels.ts, Vertrag SPEC 3.7)
import { ipcMain, dialog, shell, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { CHAT_LAEUFT, ModeSchema, contextLimits, type Mode, type CompressMethod, type ContextWindowSource, type QualityProfile, type EffortChoice } from '../core/types'
import { loadSettings, saveSettings, dataDir, onEinstellungenWiederDa } from './settings'
import { sichereGemerktesBald } from './gemerkt'
import { applyWindowLook } from './look'
import { zitateFeld } from './zitate'
import type { NachrichtZitate } from '../core/zitat'
import { neuerChat } from './neuer-chat'
import { listSessions, getSession, getSessionForUi, renameSession, setSessionMeta, listProjects, adoptFolder, forgetProject, replaceMessages, workspaceRoot, deleteProject, sessionExists, trashedSessionIds } from './sessions'
import { visionState, engineReport, prewarmSession, type WarmZiel, startRun, startRunRemote, abortRun, listRuns, laufendStand, replyPermission, replyAsk, replyGpuYield, pendingAskList, steerRun, agent, gpuSlot, isRunBusy, isSessionRunBusy, rewarmSession, abortPrewarm, steerNow, steerCancel, steerEdit, noteUser, effortCapsFor, profileNachsehen, summarizeSession, yieldLearning, retitleSession } from './runs'
import { meldeTitel, titelVon } from './titel'
import { readProjectFile } from './fs-bridge'
import { pathStartsWith } from '../core/platform'
import { estimateMessagesTokens } from '../core/context/tokens'
import { mergeCompressed } from '../core/context/compressor'
import { z } from 'zod'
import { getModelsInfo, resetModelsCache, modelFallbackText, probeWindow, fallbackWindow } from './models'
import { engineMemory } from './engine-info'
import { registerKnowledgeIpc } from './knowledge'
import { registerSkillsIpc } from './skills'
import { registerAttachmentsIpc } from './attachments'
import { registerBackupIpc } from './backups'
import { registerStrayIpc } from './stray-files'
import { registerGitCheckpointIpc } from './git-checkpoints'
import { registerSandboxIpc } from './sandbox'
import { registerForkIpc } from './fork'
import { registerRulesIpc } from './rules'
import { registerRewindIpc } from './rewind'
import { registerHooksIpc } from './hooks'
import { registerChatSearchIpc } from './chat-search'
import { registerNotifyIpc } from './notify'
import { registerLearnIpc } from './learn'
import { registerDataDirIpc } from './datadir-ipc'
import { registerWinDataIpc } from './windata-ipc'
import { addSink, captureHandlers } from './bus'
import { SendeMerker } from './sende-merker'
import { registerRemoteIpc, keepRemoteSecrets, applyRemote } from './remote-wire'
import { registerUpdaterIpc, updater } from './updater-wire'
import { registerChatComfortIpc } from './chat-comfort'
import { registerFileMenuIpc } from './file-menu'
import { registerOrdnerIpc } from './ordner-ipc'
import { registerHandyDienste } from './handy-dienste'
import { EntwurfSpeichernSchema, hatAngefangenes, ladeEntwuerfeGeduldig, speichereEntwurf } from './entwuerfe'
import { hauptordnerNein, nurBekannteVomHandy, ordnerNein, ordnerPruefen, projektListe, projektVergessen } from './ordner'
import { applyWinGpuChoice } from './gpu-win-wire'
import { aufhebenAn, loescheChat, registerSessionExtrasIpc } from './session-extras'
import { registerSchritteIpc } from './schritte'
import { registerVorschauIpc } from './preview-wire'
import { registerRobustIpc } from './robust-wire'
import { registerPrueferIpc } from './pruefer-wire'
import { registerArbeitsstand } from './arbeitsstand'
import { applyMcpSettings, registerMcpIpc } from './mcp-wire'
import { bgTaskManager, registerBgTasksIpc } from './bg-tasks-wire'
import { backgroundSettingsChanged, registerBackgroundIpc } from './background-wire'
import { broadcast, keepAwakeGet, keepAwakeSet, memoryDir, memoryStore, serverManager, usageStore } from './services'
import { UsageRangeSchema, type ContextStats } from '../core/types'
import { MemoryPunktSchema, vomBenutzerGemerkt } from '../core/memory/einordnung'
import { STUFEN_WORT } from '../core/llm/model-caps'

const str = (v: unknown): string => z.string().parse(v)

const engineInfo = engineMemory(dataDir) // Welle 16: zuletzt gemessenes n_ctx je Plattform+Modell

export function registerIpc(): void {
  // Fernzugriff: jeden Handler zusaetzlich fuer die Android-App erreichbar machen (Freigabeliste in remote.ts)
  captureHandlers(ipcMain as never)
  registerRemoteIpc()
  // Welle 6 (PLAN-W6.md): eigene Module je Agent
  registerKnowledgeIpc()
  registerSkillsIpc()
  registerAttachmentsIpc({ dataDir, vision: visionState }) // Welle 31: Bilder (Faehigkeit, Zwischenablage, Vorschau)
  // Welle 7 (PLAN-W7.md)
  registerBackupIpc()
  registerStrayIpc() // Welle 20: "Aufräumen" der Testprogramme aus der Fertig-Karte
  registerGitCheckpointIpc()
  registerSandboxIpc() // Welle 46c: Sandkasten-Lauf (raeumt beim Start verwaiste Worktrees auf)
  registerForkIpc()
  registerNotifyIpc()
  // Welle 14 Teil 2: /init, globale Regeln, Zurueckspulen, Hunks im Aenderungspanel
  registerRulesIpc()
  registerRewindIpc()
  // Welle 14 Teil 3: Hooks-Freigabe (forge.json), Volltextsuche ueber Chats (nur Oberflaeche, der Agent hat keinen Zugriff)
  registerHooksIpc()
  registerChatSearchIpc()
  // Welle 11 (PLAN-W11.md)
  registerLearnIpc()
  // Gemeinsame Daten Windows <-> Linux (Datenordner, Sperre, Neustart)
  registerDataDirIpc()
  registerWinDataIpc() // Linux: Windows-Daten finden und gemeinsam nutzen
  // Welle 15: Auto-Update ueber GitHub-Releases (nur lokale Fenster, nicht ueber den Fernzugriff)
  registerUpdaterIpc()
  // Welle 18 Paket A: im eigenen Editor oeffnen, Vorlagen (nur lokale Fenster)
  registerChatComfortIpc()
  registerOrdnerIpc() // Welle 74: Projektordner, Dateibaum, Datei-Ansicht
  registerHandyDienste({ dataDir, ordner: (id) => getSession(id).cwd, server: (id) => bgTaskManager.list(id).filter((t) => t.kind === 'server' && t.url && t.finishedAt === undefined).map((t) => t.url!),
    geaendert: (f) => { addSink((ch, p) => { const e = p as { type?: string; runId?: string } | null; if (ch !== IPC.RUN_EVENT || e?.type !== 'file_changed') return; const s = listRuns().find((r) => r.runId === e.runId)?.sessionId; if (s) f(s) }) } }) // Welle 74: nur Handy-App
  // Welle 74: angefangene Nachrichten (Text und Zitate) ueberleben den Neustart
  ipcMain.handle(IPC.DRAFTS_LOAD, () => { const korb = new Set(trashedSessionIds()); return ladeEntwuerfeGeduldig(dataDir(), sessionExists, (id) => korb.has(id)) })
  ipcMain.handle(IPC.DRAFTS_SAVE, (_e, o: unknown) => { const { id, ...e } = EntwurfSpeichernSchema.parse(o); speichereEntwurf(dataDir(), id, e) })
  registerFileMenuIpc() // Welle 41: Rechtsklick auf Dateien im Chat
  // Welle 18 (Paket B): Loeschen mit "Rueckgaengig", Status/Diff-Zaehler je Chat, Zoom (nur lokale Fenster)
  registerSessionExtrasIpc()
  registerSchritteIpc(dataDir) // Welle 74: Schritt-Zeilen (Abbrechen, Bilder, benutzte/gelernte Eintraege)
  registerVorschauIpc(dataDir) // Welle 74: Vorschau, Zeitleiste, „Zeigen und ändern“ (nur lokale Fenster)
  // Welle 18 C: Forge-Doktor, verwaister Modellserver, Fortsetzen nach Absturz, Datensicherung (nur lokale Fenster)
  registerRobustIpc()
  // Welle 19: unabhaengiger Pruefer (Knopf, Stichwort, automatisch; Bericht und Frage auch in der App)
  registerPrueferIpc()
  registerArbeitsstand() // Welle 85: nach jedem Auftrag mit Änderungen festhalten, was entstand
  registerMcpIpc() // Welle 43: MCP-Server (nur lokale Fenster)
  registerBgTasksIpc() // Welle 53/74: Hintergrund (auch fuer die App)
  registerBackgroundIpc() // Welle 18 (Paket D): "Mit Forge öffnen" (Ordner abholen, Status) - nur lokale Fenster

  ipcMain.handle(IPC.SETTINGS_GET, () => loadSettings())
  ipcMain.handle(IPC.SETTINGS_SET, (_e, s: unknown) => {
    const saved = saveSettings(keepRemoteSecrets(s))
    angewendet()
    return saved
  })
  const angewendet = (): void => {
    resetModelsCache() // Basis-URL/Key koennten sich geaendert haben
    void applyRemote() // Port/lanOnly geaendert -> Fernzugriff neu starten
    updater.settingsChanged() // Welle 15: "Automatisch nach Updates suchen" an/aus -> Zeitplan
    void applyWinGpuChoice() // Welle 16: iGPU-Wahl (Windows) an/aus sofort in die Registry
    backgroundSettingsChanged() // Welle 18: Infobereich, Taskleiste, "Mit Forge öffnen" sofort anpassen
    applyWindowLook() // Welle 74: Hell/Dunkel auch fuer das Fenster selbst
    applyMcpSettings() // Welle 43: geaenderte MCP-Server sofort uebernehmen
  }
  onEinstellungenWiederDa(() => { angewendet(); broadcast(IPC.SETTINGS_CHANGED, loadSettings()) })

  // Modelle: eine Quelle (getModelsInfo) fuer Alt- und Neukanal; Fehler immer als deutscher Text/ForgeError.
  const modelsDeps = () => {
    const s = loadSettings()
    return { model: s.model, configPath: s.server.configPath, autoStart: s.server.autoStart }
  }
  ipcMain.handle(IPC.MODELS_INFO, (_e, o: unknown) => {
    const { refresh } = z.object({ refresh: z.boolean().optional() }).parse(o ?? {})
    // Welle 40: Angaben fuer das Aufwand-Menue (nur aus dem Zwischenspeicher)
    return getModelsInfo(modelsDeps(), refresh === true).then(async (info) => {
      if (refresh && info.status === 'ok') await profileNachsehen(info.models.filter((m) => m.loaded).map((m) => m.id))
      try { return { ...info, effortCaps: effortCapsFor(info.fallback?.used ?? info.current), effortCapsJe: Object.fromEntries(info.models.map((m) => [m.id, effortCapsFor(m.id)])) } } catch { return info }
    })
  })
  ipcMain.handle(IPC.MODELS_LIST, async () => {
    const s = loadSettings()
    const info = await getModelsInfo(modelsDeps())
    const ids = info.models.map((m) => m.id)
    return ids.includes(s.model.model) ? ids : [s.model.model, ...ids]
  })
  ipcMain.handle(IPC.MODEL_PROBE, async () => {
    const s = loadSettings()
    const info = await getModelsInfo(modelsDeps(), true)
    if (info.status === 'error' && info.error) {
      const err = info.error
      return { ok: false, ...fallbackWindow(s.model, engineInfo), error: err.hint ? `${err.message} ${err.hint}` : err.message }
    }
    // Welle 15 Punkt 8: Modell-ID, die der Server kennt (sonst Hinweis + vorhandenes Modell), n_ctx mit Quelle ("geschätzt")
    const model = info.fallback ? { ...s.model, model: info.fallback.used } : s.model
    return { ok: true, ...(await probeWindow(model, 4000, engineInfo)), ...(info.fallback ? { modelFallback: { ...info.fallback, text: modelFallbackText(info.fallback.wanted, info.fallback.used, info.models.find((m) => m.id === info.fallback!.used)?.name) } } : {}) }
  })

  ipcMain.handle(IPC.SESSION_LIST, () => listSessions())
  ipcMain.handle(IPC.SESSION_GET, (_e, id: unknown) => getSessionForUi(str(id)))
  ipcMain.handle(IPC.SESSION_CREATE, (e, o: unknown) => {
    // cwd '' = "Kein Ordner": neutraler Arbeitsordner (workspace/<Datum>), nicht in der Projektliste
    // Welle 74: loose = ausdruecklich ohne Projekt, folders = weitere Ordner dieses losen Chats
    const { cwd, mode, loose, folders, gedaechtnisEintrag } = z.object({ cwd: z.string().max(4096), mode: ModeSchema, loose: z.boolean().optional(), gedaechtnisEintrag: z.string().max(40).optional().catch(undefined), folders: z.array(z.object({ path: z.string().min(1).max(4096), access: z.enum(['lesen', 'aendern']) })).max(20).optional() }).parse(o)
    if (folders?.length && (e as unknown as { remote?: boolean }).remote) throw new Error('Weitere Ordner wählst du am PC.')
    nurBekannteVomHandy(e, cwd)
    for (const s of ordnerPruefen((folders ?? []).map((f) => f.path))) if (!s.ok) throw new Error(`„${s.name}“: ${s.reason}`)
    const no = hauptordnerNein(cwd)
    if (no) throw new Error(no)
    const st = loadSettings()
    // Wunsch QoL: Projekt-Zuordnung (bekanntes Projekt bzw. neues Projekt, oder lose) uebernimmt createSession
    // Welle 85 „Weiterbauen“ aus einem Eintrag ohne Ordner: derselbe Arbeitsordner wie damals. Die App nennt nur die Kennung, nie einen Pfad.
    const ort = !cwd.trim() && gedaechtnisEintrag ? memoryStore.list().find((p) => p.id === gedaechtnisEintrag && p.stand?.ohneOrdner)?.stand?.ort : undefined
    return neuerChat({ cwd, mode, model: st.model.model, autoProject: st.ui.autoProject !== false, ...(loose ? { loose } : {}), ...(folders?.length ? { folders } : {}), ...(ort ? { arbeitsort: ort } : {}) }, (id) => isSessionRunBusy(id) || hatAngefangenes(dataDir(), id))
  })
  ipcMain.handle(IPC.SESSION_DELETE, (_e, id: unknown) => {
    if (isSessionRunBusy(str(id))) throw new Error(`${CHAT_LAEUFT} Erst stoppen, dann löschen.`)
    loescheChat(str(id))
  })
  ipcMain.handle(IPC.SESSION_RENAME, (_e, id: unknown, title: unknown) => {
    const hiess = titelVon(str(id))
    renameSession(str(id), str(title))
    meldeTitel(broadcast, str(id), hiess, titelVon(str(id)), 'user')
  })
  ipcMain.handle(IPC.SESSION_RETITLE, (_e, id: unknown) => retitleSession(str(id))) // Welle 74: „Titel neu finden“
  // Welle 9: Tags/Anheften/Titel
  ipcMain.handle(IPC.SESSION_SET_META, (_e, o: unknown) => {
    const { sessionId, meta } = z.object({ sessionId: z.string(), meta: z.object({ tags: z.array(z.string()).optional(), pinned: z.boolean().optional(), title: z.string().optional(), archived: z.boolean().optional(), project: z.string().max(2000).nullable().optional(), profile: z.enum(['schnell', 'gruendlich']).nullable().optional(), effort: z.string().regex(STUFEN_WORT).nullable().optional() }) }).parse(o) // Welle 18: archived; Wunsch QoL: project; Welle 39: profile; Welle 40: effort
    const hiess = meta.title ? titelVon(sessionId) : ''
    const r = setSessionMeta(sessionId, meta)
    if (meta.title) meldeTitel(broadcast, sessionId, hiess, r.title, 'user')
    return r
  })

  ipcMain.handle(IPC.PROJECTS_LIST, () => listProjects())
  ipcMain.handle(IPC.PROJECT_REMOVE, (_e, cwd: unknown) => { const l = forgetProject(str(cwd)); projektVergessen(str(cwd)); return l })
  // Welle 18c: Projekt dauerhaft loeschen (PC und App) - Chats mitloeschen oder nach "Ohne Projekt"; gelerntes Wissen bleibt immer.
  // Danach laden alle Fenster und die App Chats und Projekte neu (sonst bliebe das Projekt dort stehen).
  ipcMain.handle(IPC.PROJECT_DELETE, (_e, o: unknown) => {
    const { cwd, chats } = z.object({ cwd: z.string().min(1), chats: z.enum(['delete', 'move']) }).parse(o)
    const r = deleteProject(cwd, chats, { isBusy: isSessionRunBusy, aufheben: aufhebenAn() })
    projektVergessen(cwd)
    broadcast(IPC.SESSIONS_CHANGED, null)
    return r
  })
  // Welle 15: build und hotfix = Nummern aus build/ausgabe.json (Build 0 = lokal gebaut), sha = voller Commit
  ipcMain.handle(IPC.APP_INFO, () => ({ version: __FORGE_VERSION__, commit: __FORGE_COMMIT__, builtAt: __FORGE_BUILT_AT__, build: __FORGE_BUILD__, hotfix: __FORGE_HOTFIX__, sha: __FORGE_SHA__ }))
  ipcMain.handle(IPC.PROJECT_PICK, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'], title: 'Projektordner wählen' })
    if (r.canceled || !r.filePaths[0]) return null
    if (!ordnerNein(r.filePaths[0])) adoptFolder(r.filePaths[0]) // Wunsch QoL: Unterordner eines Projekts wird kein eigenes Projekt
    return r.filePaths[0]
  })

  const gesendet = new SendeMerker<{ runId: string }>() // Welle 74: dieselbe Nachricht vom Handy nie zweimal starten
  ipcMain.handle(IPC.RUN_START, (e, o: unknown) => {
    const p = z
      .object({ sessionId: z.string(), userInput: z.string().min(1), mode: ModeSchema, model: z.string().default(''), attachments: z.array(z.string()).max(8).default([]), zitate: zitateFeld, keepSessionMode: z.boolean().default(false), fromPlan: z.boolean().default(false), fortsetzen: z.enum(['weiter', 'anders']).optional(), gedaechtnisEintrag: z.string().max(40).optional().catch(undefined), profile: z.enum(['schnell', 'gruendlich']).optional().catch(undefined), effort: z.string().regex(STUFEN_WORT).optional().catch(undefined), sandbox: z.boolean().optional().catch(undefined), sendeId: z.string().max(80).optional().catch(undefined) })
      .parse(o)
    // Welle 39 Punkt 6: profile = Qualitaetsprofil nur fuer diesen Lauf (fehlt = Chat bzw. Einstellung)
    // Sync-Fix PC/App: aus der App bei laufendem Auftrag derselben Unterhaltung einspeisen statt eines zweiten Auftrags
    return gesendet.einmal(p.sendeId, () => ((e as unknown as { remote?: boolean }).remote ? startRunRemote : startRun)(p as { sessionId: string; userInput: string; mode: Mode; model: string; attachments: string[]; zitate?: NachrichtZitate; keepSessionMode: boolean; fromPlan: boolean; fortsetzen?: 'weiter' | 'anders'; gedaechtnisEintrag?: string; profile?: QualityProfile; effort?: EffortChoice; sandbox?: boolean }))
  })
  ipcMain.handle(IPC.RUN_PREWARM, (e, o: unknown) => {
    const p = z.object({ sessionId: z.string().optional(), cwd: z.string().optional(), folders: z.array(z.object({ path: z.string().min(1).max(4096), access: z.enum(['lesen', 'aendern']) })).max(20).optional(), mode: ModeSchema, model: z.string().default(''), open: z.boolean().optional() }).parse(o) as WarmZiel & { open?: boolean }
    nurBekannteVomHandy(e, p.cwd)
    for (const f of p.folders ?? []) nurBekannteVomHandy(e, f.path)
    if ((p.cwd && hauptordnerNein(p.cwd)) || ordnerPruefen((p.folders ?? []).map((f) => f.path)).some((x) => !x.ok)) return null
    if (!p.open) noteUser(true) // Welle 72: ohne open tippt der Benutzer gerade (bzw. hat den Knopf gedrueckt)
    return prewarmSession(p)
  })
  // Welle 72: der Benutzer tippt, bewegt die Maus oder scrollt (Fenster und App melden es gedrosselt) - fuer "wirklich weg"
  ipcMain.handle(IPC.USER_ACTIVITY, (_e, o: unknown) => noteUser((o as { typing?: unknown } | null)?.typing === true))
  ipcMain.handle(IPC.ENGINE_INFO, () => engineReport()) // Welle 27 Punkte 17/18 (nur lesend)
  ipcMain.handle(IPC.RUN_ABORT, (_e, runId: unknown) => abortRun(str(runId)))
  // Welle 14: Steuern waehrend des Laufs (Nachricht vor der naechsten Modellrunde einspeisen)
  ipcMain.handle(IPC.RUN_STEER, (_e, o: unknown) =>
    steerRun(z.object({ runId: z.string(), text: z.string().max(100_000).default(''), attachments: z.array(z.string()).max(8).default([]), zitate: zitateFeld, now: z.boolean().optional() }).parse(o))
  )
  ipcMain.handle(IPC.RUN_STEER_NOW, (_e, o: unknown) => steerNow(z.object({ runId: z.string(), id: z.string() }).parse(o)))
  // Welle 49: wartende Steuer-Nachricht zurueckziehen bzw. bearbeiten (ok false = schon beim Modell angekommen)
  ipcMain.handle(IPC.RUN_STEER_CANCEL, (_e, o: unknown) => steerCancel(z.object({ runId: z.string(), id: z.string() }).parse(o)))
  ipcMain.handle(IPC.RUN_STEER_EDIT, (_e, o: unknown) => steerEdit(z.object({ runId: z.string(), id: z.string(), text: z.string().max(100_000) }).parse(o)))
  ipcMain.handle(IPC.RUN_LIST, () => listRuns())
  ipcMain.handle(IPC.RUN_LIVE, () => laufendStand())
  ipcMain.handle(IPC.PERMISSION_REPLY, (_e, o: unknown) =>
    // Welle 14 Teil 2: hunks = angenommene Aenderungsbloecke (ungueltige Eintraege werden verworfen statt die Antwort scheitern zu lassen)
    replyPermission(z.object({ runId: z.string(), callId: z.string(), allow: z.boolean(), always: z.boolean().default(false), rule: z.string().max(100_000).optional(), hunks: z.array(z.number()).max(10_000).optional().catch(undefined) }).parse(o)) // Pruefung Welle 14: zu langes Muster lehnt runs.ts mit Meldung ab - die Antwort selbst darf nie scheitern (sonst wartet der Lauf ewig)
  )

  // Welle 21: Antwort auf eine Rueckfrage (ask_user); Antworten prueft runs.ts gegen die Fragen (ungueltige Indizes fallen weg)
  ipcMain.handle(IPC.ASK_REPLY, (_e, o: unknown) =>
    replyAsk(z.object({ runId: z.string(), askId: z.string(), answers: z.array(z.object({ selected: z.array(z.number()).max(16).catch([]), other: z.string().max(10_000).optional().catch(undefined) })).max(8) }).parse(o))
  )
  ipcMain.handle(IPC.ASK_PENDING, () => pendingAskList())
  // Welle 30 Punkt 2: "Prüfung pausieren und weiterarbeiten?" / "Vorziehen" (PC oder App)
  ipcMain.handle(IPC.RUN_GPU_YIELD, (_e, o: unknown) =>
    replyGpuYield(z.object({ runId: z.string(), pause: z.boolean(), remember: z.boolean().optional() }).parse(o))
  )

  ipcMain.handle(IPC.CONTEXT_COMPRESS, async (_e, o: unknown) => {
    const { sessionId, method } = z.object({ sessionId: z.string(), method: z.enum(['drop_tool_outputs', 'summarize']) }).parse(o)
    // Welle 13b: nie waehrend eines Laufs (Lauf-Nachrichten wuerden ueberschrieben); Zusammenfassen braucht das Modell - nur ein Platz
    if (isSessionRunBusy(sessionId) || (method === 'summarize' && isRunBusy())) {
      throw new Error('Während ein Auftrag läuft, geht das Zusammenfassen nicht – bitte warten, bis er fertig ist.')
    }
    const s = loadSettings()
    if (method === 'summarize') { abortPrewarm(); yieldLearning() } // Vorwaermen und Lernen haben keinen Vorrang - danach wird ohnehin nachgewaermt
    const release = method === 'summarize' ? await gpuSlot.acquire('Zusammenfassen') : null
    let result: { removedTokens: number; stats: ContextStats }
    try {
      const session = getSession(sessionId)
      const before = estimateMessagesTokens(session.messages)
      // Welle 72: Zusammenfassen als Fortsetzung des Chats (gleiches Praefix wie die automatische Kompression, Modell dieses Chats)
      const compressed = method === 'summarize' ? await summarizeSession(sessionId, session.messages) : await agent.compress(session.messages, s.model, method as CompressMethod)
      // N6: inzwischen angehaengte Nachrichten bleiben erhalten; hat sich der Verlauf vorne geaendert, nichts ueberschreiben
      const merged = mergeCompressed(session.messages, compressed, getSession(sessionId).messages)
      if (!merged) throw new Error('Der Chat hat sich beim Zusammenfassen geändert – bitte noch einmal versuchen.')
      const after = estimateMessagesTokens(merged)
      // Welle 15 Punkt 8 / Welle 16: Herkunft behalten bzw. bestimmen (Einstellung -> zuletzt gemessen -> "geschätzt")
      const fb = session.stats?.contextWindow ? null : fallbackWindow(s.model, engineInfo)
      const contextWindow = session.stats?.contextWindow || fb!.contextWindow
      const contextWindowSource: ContextWindowSource | undefined = fb ? fb.source : session.stats?.contextWindowSource
      const lim = contextLimits(contextWindow, s.agent.compressThresholdPct)
      const stats: ContextStats = {
        ...(session.stats ?? { lastPromptTokens: 0, lastCompletionTokens: 0, tokensPerSecond: 0, lastResponseMs: 0 }),
        contextWindow,
        ...(contextWindowSource ? { contextWindowSource } : {}),
        usedTokens: after,
        usedPct: Math.min(100, Math.round((after / contextWindow) * 1000) / 10),
        compressThresholdPct: lim.compressPct,
        compressAtTokens: lim.compressAt,
        warnAtTokens: lim.warnAt,
        newChatAtTokens: lim.newChatAt
      }
      replaceMessages(sessionId, merged, stats)
      result = { removedTokens: Math.max(0, before - after), stats }
    } finally {
      release?.()
    }
    // Der gekuerzte Verlauf ist vorne neu -> diese Unterhaltung einmal nachwaermen
    if (method === 'summarize') void rewarmSession(sessionId)
    return result
  })

  ipcMain.handle(IPC.FILE_READ, (_e, o: unknown) => readProjectFile(z.object({ sessionId: z.string(), path: z.string() }).parse(o)))
  ipcMain.handle(IPC.FILE_OPEN_EXTERNAL, async (_e, absPath: unknown) => {
    const p = str(absPath)
    // Nur Pfade innerhalb bekannter Projekte oeffnen
    // Wunsch QoL: auch der Arbeitsordner eines losen Chats (Rechtsklick → „Ordner im Explorer zeigen“)
    // dazu das Protokoll des Modell-Servers (kleines Fenster „Modell-Server“ → „Protokoll öffnen“)
    const known = [...listProjects(), workspaceRoot(), join(dataDir(), 'logs')].some((root) => pathStartsWith(p, root)) || listSessions().some((x) => pathStartsWith(p, x.cwd)) || projektListe().some((x) => x.folders.some((f) => pathStartsWith(p, f.path))) // Linux: Gross/Klein zaehlt
    if (!known) throw new Error('Pfad gehört zu keinem bekannten Projekt')
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
  })

  // ---- Welle 2 (PLAN-W2.md Abschnitt 3) ----
  const winOf = (e: Electron.IpcMainInvokeEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender)
  ipcMain.handle(IPC.WINDOW_MINIMIZE, (e) => winOf(e)?.minimize())
  ipcMain.handle(IPC.WINDOW_MAXIMIZE, (e) => {
    const w = winOf(e)
    if (!w) return
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
  })
  ipcMain.handle(IPC.WINDOW_CLOSE, (e) => winOf(e)?.close())
  ipcMain.handle(IPC.WINDOW_GEMERKT, () => sichereGemerktesBald())
  ipcMain.handle(IPC.WINDOW_IS_MAXIMIZED, (e) => winOf(e)?.isMaximized() ?? false)

  ipcMain.handle(IPC.SERVER_STATUS, (_e, o: unknown) => ((o as { genau?: boolean } | undefined)?.genau === true ? serverManager.status() : serverManager.peek())) // Welle 74: peek startet keine Hilfsprogramme
  ipcMain.handle(IPC.SERVER_START, async () => {
    const r = await serverManager.start()
    if (r.ok) resetModelsCache()
    return r
  })
  ipcMain.handle(IPC.SERVER_STOP, () => serverManager.stop())

  ipcMain.handle(IPC.KEEP_AWAKE_SET, (_e, on: unknown) => keepAwakeSet(z.boolean().parse(on)))
  ipcMain.handle(IPC.KEEP_AWAKE_GET, () => keepAwakeGet())

  // ---- Phase 3: Gedaechtnis ----
  ipcMain.handle(IPC.MEMORY_LIST, () => {
    memoryStore.importLoose()
    return memoryStore.list()
  })
  ipcMain.handle(IPC.MEMORY_DELETE, (_e, id: unknown) => (Array.isArray(id) ? memoryStore.deleteMany(z.array(z.string()).max(20_000).parse(id)) : memoryStore.delete(str(id))))
  ipcMain.handle(IPC.MEMORY_UPDATE, (_e, o: unknown) => {
    const { id, ...patch } = z.object({ id: z.string(), title: z.string().optional(), body: z.string().optional(), project: z.string().nullable().optional(), tags: z.array(z.string().max(200)).max(40).optional(), art: z.literal('benutzer').nullable().optional() }).parse(o)
    return memoryStore.update(id, patch)
  })
  const Punkt = MemoryPunktSchema
  ipcMain.handle(IPC.MEMORY_RESTORE, (_e, o: unknown) => (Array.isArray(o) ? memoryStore.restoreMany(z.array(Punkt).max(20_000).parse(o)) : memoryStore.restore(Punkt.parse(o))))
  // Welle 85: „Etwas merken“ (PC und App) ist ein Eintrag des Benutzers. Ausnahme: der Aufruf bringt Zeichen mit, die nur Forge vergibt - das
  // ist der Rückfall von „Rückgängig“ einer älteren App und darf aus Gelerntem keine Benutzer-Regel machen.
  ipcMain.handle(IPC.MEMORY_ADD, (_e, o: unknown) => {
    return memoryStore.remember(vomBenutzerGemerkt(z.object({ title: z.string().min(1), body: z.string().default(''), tags: z.array(z.string()).optional(), project: z.string().nullable().optional() }).parse(o)))
  })
  ipcMain.handle(IPC.MEMORY_OPEN_FOLDER, async () => {
    memoryStore.load()
    const { mkdirSync } = await import('node:fs')
    mkdirSync(memoryDir(), { recursive: true })
    const err = await shell.openPath(memoryDir())
    if (err) throw new Error(err)
  })

  ipcMain.handle(IPC.USAGE_STATS, (_e, o: unknown) => {
    const { range } = z.object({ range: UsageRangeSchema.default('all') }).parse(o ?? {})
    return usageStore.stats(range)
  })
}

/** Fenster-Ereignisse (maximieren/wiederherstellen) an den Renderer melden. */
export function wireWindowEvents(win: BrowserWindow): void {
  const send = (): void => {
    if (!win.isDestroyed()) win.webContents.send(IPC.WINDOW_MAXIMIZED_CHANGED, win.isMaximized())
  }
  win.on('maximize', send)
  win.on('unmaximize', send)
}

export { broadcast }
