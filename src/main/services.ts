// Gemeinsame Welle-2-Dienste des Main-Prozesses: Server-Manager, Nutzungsspeicher, Wachhalten, Broadcast.
// Hier liegt der einzige Electron-Zugriff dieser Dienste; server.ts/usage.ts/models.ts bleiben Electron-frei (testbar).
import { app, powerSaveBlocker } from 'electron'
import { join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import type { ServerStatus } from '../core/types'
import { dataDir, loadSettings, readOnlyDataDir, saveSettings } from './settings'
import { localPath } from './datadir'
import { listProcesses, ServerManager } from './server'
import { createEnginePriority } from './engine-priority'
import { UsageStore } from './usage'
import { MemoryStore } from '../core/memory/store'
import { ensureSearxng, logSearxng } from './searxng'
import { emitToSinks } from './bus'
import { forgeFenster } from './forge-fenster'
import { onLlmActivity } from '../core/llm/openai-client'
import { onSlotChange } from '../core/llm/kvcache'

export function broadcast(channel: string, payload: unknown): void {
  for (const w of forgeFenster()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
  emitToSinks(channel, payload) // Fernzugriff (Android-App)
}

/** Windows: fehlende Programme (llama-swap, SearXNG) einmal je Start suchen und eintragen. Sonst nichts. llama = llama-swap ist geklärt, alles = fertig gesucht. */
let gesucht: { llama: Promise<void>; alles: Promise<unknown> } | null = null
function suchlauf(): { llama: Promise<void>; alles: Promise<unknown> } {
  if (gesucht) return gesucht
  if (process.platform !== 'win32') return (gesucht = { llama: Promise.resolve(), alles: Promise.resolve() })
  let llamaFertig = (): void => {}
  const llama = new Promise<void>((r) => { llamaFertig = r })
  const alles = import('./programme-suchen')
    .then((m) => m.programmeFinden({ laden: loadSettings, speichern: (s) => broadcast(IPC.SETTINGS_CHANGED, saveSettings(s)), merker: join(dataDir(), 'programme-gesucht.json'), llamaFertig,
      melden: (ordner) => broadcast(IPC.LLAMA_SWAP_FOUND, ordner) }))
    .finally(llamaFertig)
  return (gesucht = { llama, alles })
}
export const programmeSuchen = (): Promise<unknown> => suchlauf().alles

export const serverManager = new ServerManager({
  getSettings: () => loadSettings(),
  logDir: () => join(dataDir(), 'logs'),
  // Welle 13b: von Forge gestarteter llama-swap bleibt nach einem Neustart von Forge "eigen" (nicht fremd, stoppbar)
  pidFile: () => join(dataDir(), 'llama-swap.pid'),
  suchen: () => suchlauf().llama, // der Modell-Server wartet nicht auf die Suche nach SearXNG
  onStatus: (s: ServerStatus) => broadcast(IPC.SERVER_STATUS_CHANGED, s),
  // SearXNG (Websuche fuer web_search) startet immer mit dem Modell-Server mit, unsichtbar.
  // Läuft die Suche nach ihrem Ordner noch, holt das der Programmstart nach (index.ts afterStart).
  afterStart: async () => {
    const web = loadSettings().web
    logSearxng('', await ensureSearxng(web.searxngUrl, web))
  }
})

export const usageStore = new UsageStore(() => join(dataDir(), 'usage.json'))

// Phase 3: Gedaechtnis %APPDATA%\Forge\memory\<id>.md + index.json; Aenderungen an alle Fenster melden.
export const memoryDir = (): string => join(dataDir(), 'memory')
// Projektpfade je System abbilden (Dual-Boot). Ist der gemeinsame Ordner nur lesbar (Windows-Partition gesperrt), kommen
// dessen Wissenspunkte nur lesend dazu - sichtbar auf der Seite Gedaechtnis und im Modell-Kontext.
export const memoryStore = new MemoryStore(memoryDir, localPath, () => {
  const ro = readOnlyDataDir()
  return ro ? [join(ro, 'memory')] : []
})
memoryStore.onChange = (points) => broadcast(IPC.MEMORY_CHANGED, points)

// ---- Computer wach halten (nur diese Sitzung, PLAN-W2 3.4) ----
let blockerId: number | null = null

export function keepAwakeGet(): boolean {
  return blockerId !== null && powerSaveBlocker.isStarted(blockerId)
}

export function keepAwakeSet(on: boolean): boolean {
  if (on && !keepAwakeGet()) {
    blockerId = powerSaveBlocker.start('prevent-display-sleep')
  } else if (!on && blockerId !== null) {
    if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
  return keepAwakeGet()
}

export function keepAwakeShutdown(): void {
  keepAwakeSet(false)
}

// ---- Welle 13b: rechnet das Modell gerade (auch Nebenaufrufe)? -> Effekte im Fenster pausieren (nur lokale Fenster) ----
// Welle 71: Vorrang fuer die Engine, solange sie rechnet (nur Windows; FORGE_ENGINE_PRIORITY=0 schaltet es ab)
const enginePriority = createEnginePriority({
  listProcesses: () => listProcesses(),
  uiProcs: () => (typeof app?.getAppMetrics === 'function' ? app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type })) : [])
})

onLlmActivity((busy) => {
  void enginePriority.onBusy(busy)
  for (const w of forgeFenster()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.LLM_BUSY, busy)
  }
})

// ---- Welle 27 Punkt 6: fremder Aufruf auf dem einzigen Cache-Platz -> "vorgewärmt" im Fenster loeschen (nur lokale Fenster) ----
onSlotChange((c) => {
  if (!c.displaced) return
  for (const w of forgeFenster()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.KV_SLOT_DISPLACED, { tag: c.tag, ...(c.label ? { label: c.label } : {}), ...(c.prevTag ? { prevTag: c.prevTag } : {}) })
  }
})
