// Welle 18 Paket A: IPC fuer Chat-Komfort - Datei im eigenen Editor oeffnen (editor.ts) und Vorlagen (templates.ts).
// Beide Kanaele sind NICHT ueber den Fernzugriff erreichbar (remote.ts ALLOWED_CALLS): der Editor startet ein Programm am PC.
import { ipcMain, shell } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import { DEFAULT_EDITOR_COMMAND, type OpenInEditorResult } from '../core/types'
import { resolveInCwd } from '../core/tools/paths'
import { getSession } from './sessions'
import { satzFuer } from './ordner'
import { loadSettings, dataDir } from './settings'
import { isRunnableFile, launchEditor, planEditorLaunch, realEditorEnv, type SpawnLike } from './editor'
import { loadTemplates, saveTemplates } from './templates'

const spawnDetached: SpawnLike = (program, args, opts) => spawn(program, args, opts) as unknown as ReturnType<SpawnLike>

/** Datei (im Projekt der Sitzung) im eingestellten Editor oeffnen; Rueckfall Standardprogramm (nie fuer Programme/Skripte). */
export async function openInEditor(o: { sessionId: string; path: string; line?: number }): Promise<OpenInEditorResult> {
  const session = getSession(o.sessionId)
  const abs = resolveInCwd(satzFuer(session.id, session.cwd), o.path) // wirft bei Pfaden ausserhalb des Projekts
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`Datei nicht gefunden: ${o.path}`)
  const command = loadSettings().ui.editorCommand ?? DEFAULT_EDITOR_COMMAND
  const plan = planEditorLaunch({ command, file: abs, line: o.line, cwd: session.cwd }, realEditorEnv())
  let reason = plan.kind === 'system' ? plan.reason : ''
  if (plan.kind === 'spawn') {
    const r = await launchEditor(plan, spawnDetached)
    if (r.ok) return { ok: true, via: 'editor' }
    reason = `${r.message ?? 'Editor startet nicht.'} Mit dem Standardprogramm geöffnet. Ändern: Einstellungen → Allgemein → Dateien öffnen mit.`
  }
  if (isRunnableFile(abs)) {
    // Das Standardprogramm wuerde ein Skript/Programm ausfuehren statt es zu zeigen - nur im Ordner markieren
    shell.showItemInFolder(abs)
    return { ok: false, via: 'none', message: `${reason.replace(/ Mit dem Standardprogramm geöffnet\./, '')} Programme und Skripte öffnet Forge nicht mit dem Standardprogramm (sie würden ausgeführt) – die Datei ist im Ordner markiert.`.trim() }
  }
  const err = await shell.openPath(abs)
  if (err) return { ok: false, via: 'none', message: `${reason ? reason + ' ' : ''}Standardprogramm: ${err}`.trim() }
  return { ok: true, via: 'system', ...(reason ? { message: reason } : {}) }
}

export function registerChatComfortIpc(): void {
  ipcMain.handle(IPC.FILE_OPEN_IN_EDITOR, (_e, o: unknown) =>
    openInEditor(z.object({ sessionId: z.string().min(1), path: z.string().min(1).max(4096), line: z.number().int().min(1).max(100_000_000).optional() }).parse(o))
  )
  ipcMain.handle(IPC.TEMPLATES_LIST, () => loadTemplates(dataDir()))
  ipcMain.handle(IPC.TEMPLATES_SAVE, (_e, o: unknown) => saveTemplates(dataDir(), z.object({ templates: z.array(z.unknown()) }).parse(o).templates))
}
