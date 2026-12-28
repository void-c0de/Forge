// Welle 18 C: Electron-Verdrahtung fuer "Einsteiger und robust" - Forge-Doktor (doctor.ts), verwaister Modellserver (server.ts
// killOrphan), Fortsetzen nach Absturz (run-marker.ts) und Datensicherung (data-backup.ts, zip.ts). Die Logik steckt Electron-frei in
// diesen Modulen; hier nur Dialoge, Abfragen der Dienste und der Zeitplan der automatischen Sicherung.
// Alle Kanaele sind bewusst NICHT fuer den Fernzugriff (Android-App) freigegeben (nicht in remote.ts ALLOWED_CALLS).
import { sharedLspManager } from '../core/lsp/manager'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statfsSync } from 'node:fs'
import { hostname } from 'node:os'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { BACKUP_AUTO_INTERVAL_MS, BACKUP_DIR, type BackupExportResult, type BackupListing, type InterruptedRun, type Settings } from '../core/types'
import { samePath, windowsSystemTool } from '../core/platform'
import { dataDir, dataDirState, loadSettings } from './settings'
import { flushSessions } from './sessions'
import { isInside, isWritable } from './datadir'
import { serverManager } from './services'
import { resolveLlamaSwapPaths } from './server'
import { fallbackWindow, getModelsInfo, modelLoadState, probeWindow, readYamlModels } from './models'
import { engineMemory } from './engine-info'
import { DEFAULT_SEARXNG_DIR, httpAlive, portOpen, searxngLaunch } from './searxng'
import { updater } from './updater-wire'
import { listRenderNodes, pciOfNode, renderNodeForDriPrime, renderNodeFromCmdline, type RenderNodeInfo } from './gpu'
import { GPU_PREF_KEY, parseRegSz } from './gpu-win'
import { probeProgram, runDoctor, type DoctorDeps, type GpuCheck } from './doctor'
import { gpuSlot, isRunBusy, runMarker, WARM_LABELS } from './runs'
import { BACKUP_NAME_RE, autoBackupDue, backupFileName, exportBackup, exportBackupRuhig, exportFileName, importBackup, listBackups, previewBackup, rotateBackups } from './data-backup'
import { e2eConfigPath } from './e2e'

const engineInfo = engineMemory(dataDir)

const appInfo = (): { version: string; build: number; hotfix: number; commit: string } => ({
  version: typeof __FORGE_VERSION__ === 'string' ? __FORGE_VERSION__ : '0.0.0',
  build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : 0,
  hotfix: typeof __FORGE_HOTFIX__ === 'number' ? __FORGE_HOTFIX__ : 0,
  commit: typeof __FORGE_COMMIT__ === 'string' ? __FORGE_COMMIT__ : ''
})

// ---------------------------------------------------------------------------
// Forge-Doktor
// ---------------------------------------------------------------------------

/** SearXNG-Ordner aus den Einstellungen; ein Windows-Pfad unter Linux (gemeinsame Einstellungen) zaehlt als leer. */
function searxngDir(web: Settings['web']): string {
  const v = (web.searxngDir ?? '').trim()
  const foreign = process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(v)
  return v && !foreign ? v : DEFAULT_SEARXNG_DIR
}

/** Windows: steht Forge.exe in der Registry auf "Energiesparen"? Nur lesen (reg query), nie schreiben. null = nicht lesbar. */
function readWinGpu(execPath: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    try {
      execFile(windowsSystemTool('reg'), ['query', GPU_PREF_KEY, '/v', execPath], { windowsHide: true, timeout: 5000, encoding: 'utf8' }, (err, stdout) => {
        if (err) return resolve(false) // Exit-Code 1 = Wert fehlt
        resolve(/(^|;)\s*GpuPreference=1\s*(;|$)/i.test(parseRegSz(String(stdout ?? '')) ?? ''))
      })
    } catch {
      resolve(null)
    }
  })
}

/** Welle 29: Render-Knoten, den der Electron-GPU-Prozess wirklich nutzt (/proc/<pid>/cmdline). {} = nicht lesbar. */
function actualGpuNode(nodes: RenderNodeInfo[]): { actual?: { node: string | null; driver?: string; vramBytes?: number; pci?: string; bootVga?: boolean } | null } {
  try {
    const gpu = app.getAppMetrics().find((m) => m.type === 'GPU')
    if (!gpu) return {}
    const node = renderNodeFromCmdline(readFileSync(`/proc/${gpu.pid}/cmdline`, 'utf8'))
    if (!node) return { actual: { node: null } }
    const info = nodes.find((x) => x.node === node)
    const pci = pciOfNode(node)
    return { actual: { node, ...(info?.driver ? { driver: info.driver } : {}), ...(info?.vramBytes ? { vramBytes: info.vramBytes } : {}), ...(pci ? { pci } : {}), ...(info ? { bootVga: info.bootVga } : {}) } }
  } catch {
    return {}
  }
}

async function gpuCheck(s: Settings): Promise<GpuCheck> {
  if (process.platform === 'linux') {
    const nodes = listRenderNodes()
    const chosen = app.commandLine.getSwitchValue('render-node-override')
    const n = nodes.find((x) => x.node === chosen)
    const dri = process.env['DRI_PRIME']
    return {
      kind: 'linux',
      enabled: s.ui.renderOnIgpu !== false,
      ...(dri ? { driPrime: dri, ...(renderNodeForDriPrime(dri) ? {} : { driPrimeUnresolved: true }) } : {}),
      ...(chosen ? { chosen: { node: chosen, ...(n?.driver ? { driver: n.driver } : {}) } } : {}),
      nodes: nodes.length,
      ...actualGpuNode(nodes)
    }
  }
  if (process.platform === 'win32') {
    const enabled = s.ui.winIgpu !== false
    if (!enabled || !app.isPackaged) return { kind: 'win', enabled, packaged: app.isPackaged, set: null }
    return { kind: 'win', enabled, packaged: true, set: await readWinGpu(process.execPath) }
  }
  return { kind: 'other' }
}

function freeBytes(dir: string): number | null {
  try {
    const st = statfsSync(dir)
    return Number(st.bavail) * Number(st.bsize)
  } catch {
    return null
  }
}

export function doctorDeps(): DoctorDeps {
  const s = loadSettings()
  const paths = resolveLlamaSwapPaths(s.server)
  const models = { model: s.model, configPath: s.server.configPath }
  return {
    platform: process.platform,
    probe: (names) => probeProgram(names),
    settings: s,
    llama: { exe: paths.exe, config: paths.config, exeExists: existsSync(paths.exe), configExists: existsSync(paths.config), modelCount: readYamlModels(s.server.configPath).ids.size },
    serverStatus: () => serverManager.status(),
    modelsInfo: () => getModelsInfo(models, true),
    modelLoadState: () => modelLoadState(s.model),
    engine: async () => (await import('./runs')).engineReport(), // Welle 27 Punkte 17/18 (nur lesend)
    lsp: () => ({ enabled: s.agent.lsp !== false, servers: sharedLspManager().installed() }), // Welle 33 B3: nur im PATH suchen
    probeWindow: () => probeWindow(s.model, 4000, engineInfo),
    fallbackWindow: () => fallbackWindow(s.model, engineInfo),
    searxng: async () => {
      const url = s.web.searxngUrl
      const dir = searxngDir(s.web)
      const alive = (await httpAlive(url)) || (await portOpen(url))
      return { alive, installed: !!searxngLaunch(dir), url, autoStart: s.web.searxngAutoStart !== false, dir }
    },
    updateStatus: () => updater.status(),
    gpu: () => gpuCheck(s),
    disk: () => {
      const dir = dataDir()
      return { dir, freeBytes: freeBytes(dir) }
    },
    dataDir: () => {
      const st = dataDirState()
      return {
        dir: st.resolved.dir,
        writable: isWritable(st.resolved.dir),
        readOnlyDir: st.resolved.readOnlyDir ?? null,
        ...(st.resolved.error ? { error: st.resolved.error } : {}),
        lock: { state: st.lock.state, message: st.lock.message }
      }
    },
    now: () => Date.now()
  }
}

// ---------------------------------------------------------------------------
// Fortsetzen nach Absturz
// ---------------------------------------------------------------------------

const SESSION_ID = /^[a-zA-Z0-9-]{1,64}$/

/** Unterbrochene Auftraege, deren Unterhaltung es noch gibt. */
export function interruptedRuns(): InterruptedRun[] {
  return runMarker.list().filter((r) => SESSION_ID.test(r.sessionId) && existsSync(join(dataDir(), 'sessions', `${r.sessionId}.json`)))
}

// ---------------------------------------------------------------------------
// Datensicherung
// ---------------------------------------------------------------------------

const backupDir = (): string => join(dataDir(), BACKUP_DIR)
/** Zuletzt im Dialog gewaehlte Datei - nur sie (oder eine Sicherung aus datensicherung/) darf importiert werden. */
let picked: string | null = null

function allowedFile(file: string): boolean {
  if (picked && samePath(file, picked)) return true
  return isInside(file, backupDir()) && BACKUP_NAME_RE.test(basename(file))
}

function makeBackup(kind: 'vor-import'): BackupExportResult {
  const dir = backupDir()
  mkdirSync(dir, { recursive: true })
  flushSessions() // Welle 72: die Sicherung liest die Dateien
  const r = exportBackup({ dataDir: dataDir(), out: join(dir, backupFileName(kind)), app: appInfo(), platform: process.platform, host: hostname(), auto: true })
  rotateBackups(dir)
  return r
}
/** Im laufenden Betrieb: ohne die Oberflaeche anzuhalten. */
let sichert: Promise<BackupExportResult> | null = null
function makeBackupRuhig(): Promise<BackupExportResult> { return (sichert ??= sichere().finally(() => { sichert = null })) }
async function sichere(): Promise<BackupExportResult> {
  const dir = backupDir()
  mkdirSync(dir, { recursive: true })
  flushSessions()
  const r = await exportBackupRuhig({ dataDir: dataDir(), out: join(dir, backupFileName('auto')), app: appInfo(), platform: process.platform, host: hostname(), auto: true })
  rotateBackups(dir)
  return r
}

/** Laeuft gerade etwas, das Daten schreibt (Auftrag, Lernen, Zusammenfassen)? Dann nicht importieren bzw. nicht automatisch sichern. */
function busyReason(): string | null {
  if (isRunBusy()) return 'Gerade läuft ein Auftrag'
  const holder = gpuSlot.holder()
  return holder && !WARM_LABELS.has(holder) ? `Gerade läuft „${holder}“` : null
}

export function backupListing(): BackupListing {
  const dir = backupDir()
  const files = listBackups(dir)
  const auto = loadSettings().backup?.auto === true
  const lastAutoAt = files.find((f) => f.kind === 'auto')?.createdAt ?? 0
  return { dir, auto, files, lastAutoAt, nextAutoAt: auto ? (lastAutoAt ? lastAutoAt + BACKUP_AUTO_INTERVAL_MS : Date.now()) : null }
}

/** Automatische Sicherung, wenn eingeschaltet, faellig und gerade nichts laeuft. null = nichts getan. */
export async function maybeAutoBackup(): Promise<BackupExportResult | null> {
  if (loadSettings().backup?.auto !== true || busyReason()) return null
  if (!autoBackupDue(backupDir())) return null
  const r = await makeBackupRuhig()
  console.log(`[sicherung] automatisch gesichert: ${r.file} (${Math.round(r.size / 1024)} KB)`)
  return r
}

let autoTimer: ReturnType<typeof setInterval> | null = null
/** Zeitplan: 2 Minuten nach dem Start, danach stuendlich pruefen (gesichert wird hoechstens einmal pro Woche). */
export function startAutoBackup(): void {
  if (autoTimer) return
  const tick = (): void => {
    void maybeAutoBackup().catch((e: unknown) => console.log(`[sicherung] automatische Sicherung fehlgeschlagen: ${(e as Error).message}`))
  }
  const first = setTimeout(tick, 2 * 60_000)
  first.unref?.()
  autoTimer = setInterval(tick, 3600_000)
  autoTimer.unref?.()
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export function registerRobustIpc(): void {
  ipcMain.handle(IPC.DOCTOR_RUN, () => runDoctor(doctorDeps()))
  ipcMain.handle(IPC.SERVER_KILL_ORPHAN, (_e, o: unknown) => serverManager.killOrphan(z.object({ pid: z.number().int().positive() }).parse(o).pid))
  ipcMain.handle(IPC.RUN_INTERRUPTED, () => interruptedRuns())
  ipcMain.handle(IPC.RUN_INTERRUPTED_DISMISS, (_e, o: unknown) => {
    runMarker.dismiss(z.object({ sessionId: z.string().min(1).max(100) }).parse(o).sessionId)
    return interruptedRuns()
  })

  ipcMain.handle(IPC.BACKUP_EXPORT, async (e) => {
    const opts = { title: 'Datensicherung speichern', defaultPath: join(app.getPath('documents'), exportFileName()), filters: [{ name: 'Forge-Datensicherung', extensions: ['zip'] }] }
    const win = BrowserWindow.fromWebContents(e.sender)
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    const out = /\.zip$/i.test(r.filePath) ? r.filePath : `${r.filePath}.zip`
    flushSessions()
    return exportBackupRuhig({ dataDir: dataDir(), out, app: appInfo(), platform: process.platform, host: hostname() })
  })
  ipcMain.handle(IPC.BACKUP_PICK, async (e) => {
    const opts = { title: 'Datensicherung öffnen', defaultPath: app.getPath('documents'), properties: ['openFile'] as Array<'openFile'>, filters: [{ name: 'Forge-Datensicherung', extensions: ['zip'] }] }
    const win = BrowserWindow.fromWebContents(e.sender)
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    picked = r.filePaths[0]
    return previewBackup(picked, dataDir())
  })
  ipcMain.handle(IPC.BACKUP_PREVIEW, (_e, o: unknown) => {
    const { file } = z.object({ file: z.string().min(1).max(4096) }).parse(o)
    if (!allowedFile(file)) throw new Error('Bitte die Datei über „Sicherung importieren …“ auswählen.')
    return previewBackup(file, dataDir())
  })
  ipcMain.handle(IPC.BACKUP_IMPORT, (_e, o: unknown) => {
    const { file, mode } = z.object({ file: z.string().min(1).max(4096), mode: z.enum(['merge', 'replace']) }).parse(o)
    if (!allowedFile(file)) throw new Error('Bitte die Datei über „Sicherung importieren …“ auswählen.')
    const busy = busyReason()
    if (busy) throw new Error(`${busy} – bitte warten, bis das erledigt ist, und dann importieren.`)
    // Synchron: waehrend des Imports laeuft kein anderer Handler, der Daten schreibt. Danach startet die Oberflaeche Forge neu.
    flushSessions({ forget: true }) // Welle 72: danach gelten nur die eingespielten Dateien
    return importBackup({ file, dataDir: dataDir(), mode, safetyBackup: () => makeBackup('vor-import').file })
  })
  ipcMain.handle(IPC.BACKUP_LIST, () => backupListing())
  ipcMain.handle(IPC.BACKUP_NOW, () => {
    const busy = busyReason()
    if (busy) throw new Error(`${busy} – bitte warten, bis das erledigt ist.`)
    return makeBackupRuhig()
  })
  ipcMain.handle(IPC.BACKUP_OPEN_FOLDER, async () => {
    mkdirSync(backupDir(), { recursive: true })
    const err = await shell.openPath(backupDir())
    if (err) throw new Error(err)
  })

  if (!e2eConfigPath()) startAutoBackup()
}
