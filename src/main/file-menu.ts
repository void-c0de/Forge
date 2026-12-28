// Welle 41: Rechtsklick-Menue fuer Dateien im Chat - Hauptprozess-Seite.
// Nur Dateien im Arbeitsordner der Sitzung oder in Forges Anhang-Ordner (<Daten>/attachments); Pfadpruefung in core/file-guard.ts.
// Beide Kanaele sind NICHT ueber den Fernzugriff erreichbar (remote.ts ALLOWED_CALLS): sie oeffnen Programme am PC.
import { ipcMain, shell } from 'electron'
import { realpathSync, statSync } from 'node:fs'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { guardFilePath } from '../core/file-guard'
import type { FileMenuAction, FileMenuActionResult, FileMenuInfo } from '../core/types'
import { isRunnableFile } from './editor'
import { attachmentsDir } from './images'
import { getSession } from './sessions'
import { satzFuer } from './ordner'
import type { OrdnerSatz } from '../core/ordner'
import { dataDir } from './settings'

const realpathOrNull = (p: string): string | null => {
  try { return realpathSync.native(p) } catch { return null }
}

/** Pfad pruefen und Datei-Infos holen (wird erst beim Rechtsklick aufgerufen, nie beim Anzeigen). */
export function fileMenuStat(o: { cwd: string; folders?: OrdnerSatz; dataDir: string; path: string; platform?: NodeJS.Platform }): FileMenuInfo {
  const g = guardFilePath({ path: o.path, cwd: o.cwd, folders: o.folders, extraRoots: [attachmentsDir(o.dataDir)], platform: o.platform ?? process.platform, realpath: realpathOrNull })
  if (!g.ok) return { allowed: false, reason: g.reason, exists: false, isDir: false }
  let isDir = false
  let exists = g.exists
  if (exists) {
    try { isDir = statSync(g.abs).isDirectory() } catch { exists = false }
  }
  return { allowed: true, abs: g.abs, rel: g.rel, exists, isDir }
}

export interface ShellLike {
  openPath(p: string): Promise<string>
  showItemInFolder(p: string): void
}

/** Oeffnen (Standardprogramm) bzw. im Dateimanager markieren. Programme/Skripte werden nie gestartet, nur markiert. */
export async function fileMenuAction(info: FileMenuInfo, action: FileMenuAction, sh: ShellLike): Promise<FileMenuActionResult> {
  if (!info.allowed || !info.abs) return { ok: false, message: info.reason ?? 'Diese Datei kann Forge nicht öffnen.' }
  if (!info.exists) return { ok: false, message: 'Die Datei gibt es nicht (mehr) – nur der Pfad lässt sich kopieren.' }
  if (action === 'reveal') {
    sh.showItemInFolder(info.abs)
    return { ok: true }
  }
  if (!info.isDir && isRunnableFile(info.abs)) {
    sh.showItemInFolder(info.abs)
    return { ok: false, message: 'Programme und Skripte öffnet Forge nicht mit dem Standardprogramm (sie würden ausgeführt) – die Datei ist im Ordner markiert.' }
  }
  const err = await sh.openPath(info.abs)
  return err ? { ok: false, message: `Öffnen fehlgeschlagen: ${err}` } : { ok: true }
}

const Req = z.object({ sessionId: z.string().min(1), path: z.string().min(1).max(4096) })

export function registerFileMenuIpc(): void {
  const statFor = (o: unknown): FileMenuInfo => {
    const r = Req.parse(o)
    return fileMenuStat({ cwd: getSession(r.sessionId).cwd, folders: satzFuer(r.sessionId, getSession(r.sessionId).cwd), dataDir: dataDir(), path: r.path })
  }
  ipcMain.handle(IPC.FILE_MENU_STAT, (_e, o: unknown) => statFor(o))
  ipcMain.handle(IPC.FILE_MENU_ACTION, (_e, o: unknown) => {
    const { action } = z.object({ action: z.enum(['open', 'reveal']) }).passthrough().parse(o)
    return fileMenuAction(statFor(o), action, shell)
  })
}
