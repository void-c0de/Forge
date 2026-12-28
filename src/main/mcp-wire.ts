// Welle 43: IPC-Verdrahtung für MCP-Server (Einstellungen anwenden + Einzeltest aus dem Einstellungsdialog).
// Nur lokale Fenster (NICHT über Fernzugriff freigegeben, da stdio-MCP Prozesse auf dem PC startet).
import { ipcMain } from 'electron'
import { IPC } from '../core/ipc-channels'
import { McpServerConfigSchema, type McpServerStatus } from '../core/types'
import { McpManager, sharedMcpManager } from '../core/mcp/manager'
import { loadSettings } from './settings'

export function applyMcpSettings(): void {
  try {
    const s = loadSettings()
    sharedMcpManager().configure(s.mcp ?? { enabled: true, servers: [] })
  } catch {
    /* ungültige Einstellung nie fatal */
  }
}

export function registerMcpIpc(): void {
  applyMcpSettings()
  ipcMain.handle(IPC.MCP_TEST, async (_e, raw: unknown): Promise<McpServerStatus> => {
    const cfg = McpServerConfigSchema.parse(raw ?? {})
    return McpManager.testServer(cfg, process.cwd())
  })
}
