// contextBridge: window.forge (Typ ForgeApi in src/preload/api.ts, Agent B). Implementiert gegen IPC-Kanaele aus SPEC 3.7.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC } from '../core/ipc-channels'

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>
const subscribe = (channel: string) => (cb: (payload: unknown) => void): (() => void) => {
  const handler = (_e: IpcRendererEvent, payload: unknown): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  version: '0.1.0',
  settings: {
    get: () => invoke(IPC.SETTINGS_GET),
    set: (s: unknown) => invoke(IPC.SETTINGS_SET, s),
    onChanged: subscribe(IPC.SETTINGS_CHANGED),
    onLlamaSwapFound: subscribe(IPC.LLAMA_SWAP_FOUND)
  },
  models: {
    list: () => invoke(IPC.MODELS_LIST),
    probe: () => invoke(IPC.MODEL_PROBE)
  },
  sessions: {
    list: () => invoke(IPC.SESSION_LIST),
    get: (id: string) => invoke(IPC.SESSION_GET, id),
    create: (o: unknown) => invoke(IPC.SESSION_CREATE, o),
    delete: (id: string) => invoke(IPC.SESSION_DELETE, id),
    rename: (id: string, title: string) => invoke(IPC.SESSION_RENAME, id, title),
    retitle: (id: string) => invoke(IPC.SESSION_RETITLE, id), // Welle 74: „Titel neu finden“
    onTitle: subscribe(IPC.TITLE_CHANGED),
    fork: (o: unknown) => invoke(IPC.SESSION_FORK, o),
    setMeta: (o: unknown) => invoke(IPC.SESSION_SET_META, o),
    export: (o: unknown) => invoke(IPC.SESSION_EXPORT, o),
    // Welle 14 Teil 2
    rewindPreview: (o: unknown) => invoke(IPC.SESSION_REWIND_PREVIEW, o),
    rewind: (o: unknown) => invoke(IPC.SESSION_REWIND, o),
    // Welle 14 Teil 3: Volltextsuche (nur Oberflaeche)
    search: (o: unknown) => invoke(IPC.SESSION_SEARCH, o),
    // Welle 18: Loeschen mit "Rueckgaengig"
    trash: (id: string) => invoke(IPC.SESSION_TRASH, id),
    restore: (id: string) => invoke(IPC.SESSION_RESTORE, id),
    // Welle 83: gelöschte Chats 30 Tage aufheben
    trashList: () => invoke(IPC.SESSION_TRASH_LIST),
    purge: (ids: string[]) => invoke(IPC.SESSION_PURGE, ids)
  },
  projects: {
    list: () => invoke(IPC.PROJECTS_LIST),
    pick: () => invoke(IPC.PROJECT_PICK),
    remove: (cwd: string) => invoke(IPC.PROJECT_REMOVE, cwd),
    delete: (o: unknown) => invoke(IPC.PROJECT_DELETE, o) // Welle 18c
  },
  app: { info: () => invoke(IPC.APP_INFO) },
  // Welle 15: Auto-Update (nur lokale Fenster)
  updates: {
    status: () => invoke(IPC.UPDATE_STATUS),
    check: () => invoke(IPC.UPDATE_CHECK),
    install: (o: unknown) => invoke(IPC.UPDATE_INSTALL, o),
    cancel: () => invoke(IPC.UPDATE_CANCEL),
    setToken: (o: unknown) => invoke(IPC.UPDATE_SET_TOKEN, o),
    versions: () => invoke(IPC.UPDATE_VERSIONS), // Welle 36
    unpin: () => invoke(IPC.UPDATE_UNPIN), // Welle 36
    umzug: (o: { start: boolean; whenIdle?: boolean }) => invoke(IPC.UPDATE_UMZUG, o), // Welle 74
    sendToken: (o: unknown) => invoke(IPC.UPDATE_SEND_TOKEN, o),
    onStatus: subscribe(IPC.UPDATE_STATUS_CHANGED)
  },
  runs: {
    start: (o: unknown) => invoke(IPC.RUN_START, o),
    abort: (runId: string) => invoke(IPC.RUN_ABORT, runId),
    abortStep: (o: unknown) => invoke(IPC.STEP_ABORT, o), // Welle 74
    steer: (o: unknown) => invoke(IPC.RUN_STEER, o),
    steerNow: (o: unknown) => invoke(IPC.RUN_STEER_NOW, o),
    steerCancel: (o: unknown) => invoke(IPC.RUN_STEER_CANCEL, o), // Welle 49
    steerEdit: (o: unknown) => invoke(IPC.RUN_STEER_EDIT, o), // Welle 49
    editMessage: (o: unknown) => invoke(IPC.RUN_EDIT_MESSAGE, o), // Welle 49
    gpuYield: (o: unknown) => invoke(IPC.RUN_GPU_YIELD, o), // Welle 30 Punkt 2
    prewarm: (o: unknown) => invoke(IPC.RUN_PREWARM, o),
    activity: (o: unknown) => invoke(IPC.USER_ACTIVITY, o), // Welle 72: Benutzer tippt/bewegt die Maus
    list: () => invoke(IPC.RUN_LIST),
    live: () => invoke(IPC.RUN_LIVE),
    onEvent: subscribe(IPC.RUN_EVENT),
    onListChanged: subscribe(IPC.RUN_LIST_CHANGED),
    // Welle 18 C: Auftraege, die beim letzten Beenden noch liefen (Hinweis "Weiter")
    interrupted: () => invoke(IPC.RUN_INTERRUPTED),
    dismissInterrupted: (o: unknown) => invoke(IPC.RUN_INTERRUPTED_DISMISS, o)
  },
  permissions: {
    reply: (o: unknown) => invoke(IPC.PERMISSION_REPLY, o)
  },
  // Welle 21: Rueckfragen mit Antwort-Auswahl (Tool ask_user)
  asks: {
    reply: (o: unknown) => invoke(IPC.ASK_REPLY, o),
    pending: () => invoke(IPC.ASK_PENDING),
    onResolved: subscribe(IPC.ASK_RESOLVED)
  },
  context: {
    compress: (o: unknown) => invoke(IPC.CONTEXT_COMPRESS, o),
    compressAbort: (o: unknown) => invoke(IPC.CONTEXT_COMPRESS_ABORT, o)
  },
  files: {
    read: (o: unknown) => invoke(IPC.FILE_READ, o),
    openExternal: (absPath: string) => invoke(IPC.FILE_OPEN_EXTERNAL, absPath),
    // Welle 18: im eigenen Editor oeffnen (ui.editorCommand, ohne Shell; Rueckfall Standardprogramm)
    openInEditor: (o: unknown) => invoke(IPC.FILE_OPEN_IN_EDITOR, o),
    // Welle 41: Rechtsklick-Menue fuer Dateien (nur Arbeitsordner bzw. Forge-Anhaenge)
    menuStat: (o: unknown) => invoke(IPC.FILE_MENU_STAT, o),
    menuAction: (o: unknown) => invoke(IPC.FILE_MENU_ACTION, o)
  },
  // ---- Welle 2 (PLAN-W2.md): Main-Handler implementiert Agent CORE ----
  window: {
    minimize: () => invoke(IPC.WINDOW_MINIMIZE),
    maximize: () => invoke(IPC.WINDOW_MAXIMIZE),
    close: () => invoke(IPC.WINDOW_CLOSE),
    gemerkt: () => invoke(IPC.WINDOW_GEMERKT), // Welle 77
    isMaximized: () => invoke(IPC.WINDOW_IS_MAXIMIZED),
    onMaximizedChanged: subscribe(IPC.WINDOW_MAXIMIZED_CHANGED),
    setZoom: (factor: number) => invoke(IPC.WINDOW_SET_ZOOM, factor) // Welle 18
  },
  modelsInfo: {
    get: (o?: unknown) => invoke(IPC.MODELS_INFO, o ?? {})
  },
  server: {
    status: (o?: { genau: boolean }) => invoke(IPC.SERVER_STATUS, o),
    start: () => invoke(IPC.SERVER_START),
    stop: () => invoke(IPC.SERVER_STOP),
    onStatusChanged: subscribe(IPC.SERVER_STATUS_CHANGED),
    onLlmBusy: subscribe(IPC.LLM_BUSY), // Welle 13b: Modell rechnet (auch Nebenaufrufe) -> Effekte pausieren
    onSlotDisplaced: subscribe(IPC.KV_SLOT_DISPLACED), // Welle 27 Punkt 6: fremder Aufruf auf dem Cache-Platz
    engineInfo: () => invoke(IPC.ENGINE_INFO), // Welle 27 Punkte 17/18
    killOrphan: (o: unknown) => invoke(IPC.SERVER_KILL_ORPHAN, o) // Welle 18 C: verwaisten llama-server beenden (eine PID)
  },
  keepAwake: {
    set: (on: boolean) => invoke(IPC.KEEP_AWAKE_SET, on),
    get: () => invoke(IPC.KEEP_AWAKE_GET)
  },
  usage: {
    stats: (o: unknown) => invoke(IPC.USAGE_STATS, o)
  },
  memory: {
    list: () => invoke(IPC.MEMORY_LIST),
    delete: (id: string | string[]) => invoke(IPC.MEMORY_DELETE, id),
    add: (o: unknown) => invoke(IPC.MEMORY_ADD, o),
    update: (o: unknown) => invoke(IPC.MEMORY_UPDATE, o), // Welle 74
    restore: (o: unknown) => invoke(IPC.MEMORY_RESTORE, o), // Welle 74
    restoreAll: (o: unknown) => invoke(IPC.MEMORY_RESTORE, o),
    openFolder: () => invoke(IPC.MEMORY_OPEN_FOLDER),
    onChanged: subscribe(IPC.MEMORY_CHANGED),
    // Welle 11
    learnFiles: (o?: unknown) => invoke(IPC.MEMORY_LEARN_FILES, o ?? {}),
    learnDir: (o?: unknown) => invoke(IPC.MEMORY_LEARN_DIR, o ?? {}),
    learnedFiles: () => invoke(IPC.MEMORY_LEARNED_FILES),
    onLearnProgress: subscribe(IPC.MEMORY_LEARN_PROGRESS)
  },
  // ---- Welle 6 ----
  knowledge: {
    list: () => invoke(IPC.KNOWLEDGE_LIST),
    add: (o?: unknown) => invoke(IPC.KNOWLEDGE_ADD, o ?? {}),
    remove: (id: string) => invoke(IPC.KNOWLEDGE_REMOVE, id),
    update: (o: unknown) => invoke(IPC.KNOWLEDGE_UPDATE, o),
    reindex: (id?: string) => invoke(IPC.KNOWLEDGE_REINDEX, id),
    search: (o: unknown) => invoke(IPC.KNOWLEDGE_SEARCH, o),
    onChanged: subscribe(IPC.KNOWLEDGE_CHANGED)
  },
  skills: {
    list: (o?: unknown) => invoke(IPC.SKILLS_LIST, o ?? {}),
    openFolder: (o: unknown) => invoke(IPC.SKILLS_OPEN_FOLDER, o),
    read: (o: unknown) => invoke(IPC.SKILLS_READ, o),
    zurueck: (o: unknown) => invoke(IPC.SKILLS_ZURUECK, o)
  },
  files2: {
    pick: () => invoke(IPC.FILES_PICK),
    suggest: (o: unknown) => invoke(IPC.FILES_SUGGEST, o),
    vision: (o?: unknown) => invoke(IPC.ATTACH_VISION, o ?? {}),
    saveImage: (o: unknown) => invoke(IPC.ATTACH_SAVE_IMAGE, o),
    imageUrl: (o: unknown) => invoke(IPC.ATTACH_IMAGE_URL, o),
    // Welle 14 Teil 3: Pfad einer gezogenen/eingefuegten Datei (Electron: File.path gibt es nicht mehr). '' = kein Pfad.
    pathFor: (file: unknown): string => {
      try {
        return webUtils.getPathForFile(file as File) || ''
      } catch {
        return ''
      }
    }
  },
  // Welle 14 Teil 3: Hooks aus forge.json (Freigabe nur am PC)
  hooks: {
    state: (o: unknown) => invoke(IPC.HOOKS_STATE, o),
    decide: (o: unknown) => invoke(IPC.HOOKS_DECIDE, o),
    list: () => invoke(IPC.HOOKS_LIST),
    revoke: (o: unknown) => invoke(IPC.HOOKS_REVOKE, o)
  },
  remote: {
    status: () => invoke(IPC.REMOTE_STATUS),
    setEnabled: (on: boolean) => invoke(IPC.REMOTE_SET_ENABLED, on),
    newToken: () => invoke(IPC.REMOTE_NEW_TOKEN),
    kick: (id: string) => invoke(IPC.REMOTE_KICK, id),
    pairState: () => invoke(IPC.REMOTE_PAIR_STATE),
    pairReply: (o: unknown) => invoke(IPC.REMOTE_PAIR_REPLY, o),
    onPairAsk: subscribe(IPC.REMOTE_PAIR_ASK),
    onStatusChanged: subscribe(IPC.REMOTE_STATUS_CHANGED),
    onPermissionResolved: subscribe(IPC.PERMISSION_RESOLVED),
    onSessionsChanged: subscribe(IPC.SESSIONS_CHANGED)
  },
  changes: {
    get: (runId: string) => invoke(IPC.RUN_CHANGES, runId),
    undo: (runId: string) => invoke(IPC.RUN_UNDO, runId),
    gitCommit: (o: unknown) => invoke(IPC.RUN_GIT_COMMIT, o),
    gitUndo: (runId: string) => invoke(IPC.RUN_GIT_UNDO, runId),
    sandboxApply: (runId: string) => invoke(IPC.RUN_SANDBOX_APPLY, runId),
    sandboxDiscard: (runId: string) => invoke(IPC.RUN_SANDBOX_DISCARD, runId),
    sandboxFile: (o: unknown) => invoke(IPC.RUN_SANDBOX_FILE, o),
    // Welle 14 Teil 2
    fileDiff: (o: unknown) => invoke(IPC.RUN_FILE_DIFF, o),
    revertHunks: (o: unknown) => invoke(IPC.RUN_REVERT_HUNKS, o),
    // QoL: eine Datei des Laufs ansehen (vorher/jetzt) bzw. nur diese zuruecksetzen
    fileCompare: (o: unknown) => invoke(IPC.RUN_FILE_COMPARE, o),
    restoreFile: (o: unknown) => invoke(IPC.RUN_RESTORE_FILE, o),
    cleanStray: (runId: string) => invoke(IPC.RUN_CLEAN_STRAY, runId) // Welle 20
  },
  // Welle 14 Teil 2: globale FORGE.md, /init
  rules: {
    getGlobal: () => invoke(IPC.RULES_GLOBAL_GET),
    setGlobal: (o: unknown) => invoke(IPC.RULES_GLOBAL_SET, o),
    getProject: (o: unknown) => invoke(IPC.RULES_PROJECT_GET, o),
    setProject: (o: unknown) => invoke(IPC.RULES_PROJECT_SET, o),
    initDraft: (o: unknown) => invoke(IPC.PROJECT_INIT_DRAFT, o),
    initSave: (o: unknown) => invoke(IPC.PROJECT_INIT_SAVE, o)
  },
  verify: { now: (o: unknown) => invoke(IPC.VERIFY_NOW, o), remembered: () => invoke(IPC.VERIFY_REMEMBERED), set: (o: unknown) => invoke(IPC.VERIFY_SET, o), info: (o: unknown) => invoke(IPC.VERIFY_INFO, o) },
  pruefer: {
    start: (o: unknown) => invoke(IPC.PRUEFER_START, o),
    state: (o: unknown) => invoke(IPC.PRUEFER_STATE, o),
    answer: (o: unknown) => invoke(IPC.PRUEFER_ANSWER, o),
    stop: (o: unknown) => invoke(IPC.PRUEFER_STOP, o),
    tests: (o: unknown) => invoke(IPC.PRUEFER_TESTS, o),
    testsAction: (o: unknown) => invoke(IPC.PRUEFER_TESTS_ACTION, o),
    onChanged: subscribe(IPC.PRUEFER_CHANGED)
  },
  notify: { test: () => invoke(IPC.NOTIFY_TEST) },
  // Welle 96: Sprechen statt tippen (nur lokale Fenster). Ton geht als Nachricht ohne Antwort hinueber, alle 100 ms ein Stueck.
  sprache: {
    stand: () => invoke(IPC.SPRACHE_STAND),
    laden: () => invoke(IPC.SPRACHE_LADEN),
    abbrechen: () => invoke(IPC.SPRACHE_ABBRECHEN),
    loeschen: () => invoke(IPC.SPRACHE_LOESCHEN),
    start: () => invoke(IPC.SPRACHE_START),
    ton: (id: number, samples: Float32Array) => ipcRenderer.send(IPC.SPRACHE_TON, id, samples),
    ende: (o: unknown) => invoke(IPC.SPRACHE_ENDE, o),
    mikro: () => invoke(IPC.SPRACHE_MIKRO),
    mikroOeffnen: () => invoke(IPC.SPRACHE_MIKRO_OEFFNEN),
    onEreignis: subscribe(IPC.SPRACHE_EREIGNIS)
  },
  dataDir: {
    info: () => invoke(IPC.DATADIR_INFO),
    pick: () => invoke(IPC.DATADIR_PICK),
    check: (o: unknown) => invoke(IPC.DATADIR_CHECK, o),
    set: (o: unknown) => invoke(IPC.DATADIR_SET, o),
    takeLock: () => invoke(IPC.DATADIR_TAKE_LOCK),
    relaunch: () => invoke(IPC.APP_RELAUNCH),
    winScan: (o: unknown) => invoke(IPC.WINDATA_SCAN, o),
    winOffer: () => invoke(IPC.WINDATA_OFFER),
    winAdopt: (o: unknown) => invoke(IPC.WINDATA_ADOPT, o),
    winDismiss: () => invoke(IPC.WINDATA_DISMISS),
    fstabPreview: (o: unknown) => invoke(IPC.WINDATA_FSTAB_PREVIEW, o ?? {}),
    fstabApply: (o: unknown) => invoke(IPC.WINDATA_FSTAB_APPLY, o ?? {})
  },
  // Welle 18 Paket A: Vorlagen (gespeicherte Auftraege, <Datenordner>/templates.json)
  templates: {
    list: () => invoke(IPC.TEMPLATES_LIST),
    save: (o: unknown) => invoke(IPC.TEMPLATES_SAVE, o)
  },
  // ---- Welle 18 C: Forge-Doktor, Datensicherung (nur lokale Fenster) ----
  doctor: { run: () => invoke(IPC.DOCTOR_RUN) },
  backup: {
    export: () => invoke(IPC.BACKUP_EXPORT),
    pick: () => invoke(IPC.BACKUP_PICK),
    preview: (o: unknown) => invoke(IPC.BACKUP_PREVIEW, o),
    import: (o: unknown) => invoke(IPC.BACKUP_IMPORT, o),
    list: () => invoke(IPC.BACKUP_LIST),
    now: () => invoke(IPC.BACKUP_NOW),
    openFolder: () => invoke(IPC.BACKUP_OPEN_FOLDER)
  },
  // Welle 18 (Paket D): "Mit Forge öffnen" (Ordner abholen), Befehle aus dem Infobereich, Status des Dateimanager-Eintrags
  background: {
    takeOpenFolder: () => invoke(IPC.APP_TAKE_OPEN_FOLDER),
    openWithStatus: () => invoke(IPC.OPEN_WITH_STATUS),
    onCommand: subscribe(IPC.APP_COMMAND)
  },
  // Welle 43: MCP-Server testen (nur lokale Fenster)
  mcp: {
    test: (cfg: unknown) => invoke(IPC.MCP_TEST, cfg)
  },
  // Welle 53: Hintergrund-Aufgaben
  folders: { // Welle 74
    projects: () => invoke(IPC.PROJECTS_INFO),
    get: (o: unknown) => invoke(IPC.FOLDERS_GET, o),
    saveProject: (o: unknown) => invoke(IPC.PROJECT_SAVE, o),
    change: (o: unknown) => invoke(IPC.FOLDERS_SET, o),
    check: (paths: string[]) => invoke(IPC.FOLDERS_CHECK, paths),
    recent: () => invoke(IPC.FOLDERS_RECENT),
    notice: () => invoke(IPC.FOLDERS_NOTICE),
    pick: (o?: unknown) => invoke(IPC.FOLDERS_PICK, o),
    reveal: (o: unknown) => invoke(IPC.FOLDER_REVEAL, o),
    onChanged: subscribe(IPC.FOLDERS_CHANGED)
  },
  drafts: { // Welle 74: angefangene Nachrichten je Chat
    load: () => invoke(IPC.DRAFTS_LOAD),
    save: (o: unknown) => invoke(IPC.DRAFTS_SAVE, o)
  },
  tree: {
    list: (o: unknown) => invoke(IPC.TREE_LIST, o),
    search: (o: unknown) => invoke(IPC.TREE_SEARCH, o),
    view: (o: unknown) => invoke(IPC.FILE_VIEW, o),
    watch: (o: unknown) => invoke(IPC.TREE_WATCH, o),
    onChanged: subscribe(IPC.TREE_CHANGED)
  },
  vorschau: { // Welle 74
    art: 'webview' as const,
    stand: (id: string) => invoke(IPC.VORSCHAU_STAND, id),
    oeffne: (o: unknown) => invoke(IPC.VORSCHAU_OEFFNE, o),
    zu: (o: unknown) => invoke(IPC.VORSCHAU_ZU, o),
    punkt: (o: unknown) => invoke(IPC.VORSCHAU_PUNKT, o),
    foto: (o: unknown) => invoke(IPC.VORSCHAU_FOTO, o),
    aufnahme: (o: unknown) => invoke(IPC.VORSCHAU_AUFNAHME, o),
    zurueck: (o: unknown) => invoke(IPC.VORSCHAU_ZURUECK, o),
    zurueckWeg: (o: unknown) => invoke(IPC.VORSCHAU_ZURUECK_WEG, o),
    notiz: (o: unknown) => invoke(IPC.VORSCHAU_NOTIZ, o),
    extern: (o: unknown) => invoke(IPC.VORSCHAU_EXTERN, o),
    antwort: (o: unknown) => invoke(IPC.VORSCHAU_ANTWORT, o),
    ruhe: (o: unknown) => invoke(IPC.VORSCHAU_RUHE, o),
    onEreignis: subscribe(IPC.VORSCHAU_EREIGNIS)
  },
  bgTasks: {
    start: (o: unknown) => invoke(IPC.BG_TASK_START, o),
    list: (o?: unknown) => invoke(IPC.BG_TASK_LIST, o),
    stop: (o: unknown) => invoke(IPC.BG_TASK_STOP, o),
    dismiss: (o: unknown) => invoke(IPC.BG_TASK_DISMISS, o),
    move: (o: unknown) => invoke(IPC.BG_TASK_MOVE, o), // Welle 74
    front: (o: unknown) => invoke(IPC.BG_TASK_FRONT, o),
    step: (o: unknown) => invoke(IPC.BG_TASK_STEP, o),
    output: (o: unknown) => invoke(IPC.BG_TASK_OUTPUT, o),
    onOutput: subscribe(IPC.BG_TASK_OUTPUT_ADDED),
    onChanged: subscribe(IPC.BG_TASKS_CHANGED)
  }
}

contextBridge.exposeInMainWorld('forge', api)
