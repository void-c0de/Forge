// Gemeinsame Daten Windows <-> Linux: IPC fuer Einstellungen -> Daten (Datenordner anzeigen/wechseln, Daten kopieren,
// Sperre uebernehmen, Neustart). Die Logik steckt Electron-frei in datadir.ts; hier nur Dialog, Zustand und Neustart.
// Diese Kanaele sind bewusst NICHT fuer den Fernzugriff (Android-App) freigegeben.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { hostname } from 'node:os'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { DataDirInfo, DataDirSetResult } from '../core/types'
import { checkDir, copyData, readPending, readPointer, readRoots, sameDir, writePointer } from './datadir'
import { dataDir, dataDirState, defaultDataDir, forceLock } from './settings'
import { flushSessions } from './sessions'

let pendingRestart = false

export function dataDirInfo(): DataDirInfo {
  const { resolved, lock, autoRules, anchor, note } = dataDirState()
  const base = defaultDataDir()
  const pointerNow = readPointer(base)
  const info: DataDirInfo = {
    current: resolved.dir,
    defaultDir: base,
    pointer: pointerNow,
    pointerOk: resolved.pointerOk,
    pendingRestart: pendingRestart || !samePointer(pointerNow, resolved.pointer),
    platform: process.platform,
    host: hostname(),
    lock: { state: lock.state, holder: lock.holder, message: lock.message },
    roots: readRoots(resolved.dir)
  }
  if (resolved.error) info.error = resolved.error
  if (resolved.readOnlyDir) info.readOnlyDir = resolved.readOnlyDir
  if (autoRules.length) info.autoRules = autoRules
  if (anchor) info.anchor = { mount: anchor.mount, letter: anchor.letter, uuid: anchor.uuid, label: anchor.label ?? '' }
  const pending = readPending(base)
  if (pending) info.pendingSince = pending.since
  if (note) info.note = note
  return info
}

const samePointer = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : sameDir(a, b))

/** Datenordner wechseln (wirkt nach Neustart). Optional vorher die aktuellen Daten hineinkopieren (nie loeschen). */
export function setDataDir(input: { dir: string | null; copy: boolean; overwrite: boolean }): DataDirSetResult {
  const base = defaultDataDir()
  const current = dataDir()
  flushSessions() // Welle 72: kopiert werden die Dateien
  const none: DataDirSetResult = { ok: false, dir: input.dir, copied: 0, skipped: 0, backedUp: 0, backupDir: null, message: '', restartNeeded: false }
  // Zurueck zum Standardordner
  if (input.dir === null || sameDir(input.dir, base)) {
    let copied = { copied: 0, skipped: 0, backedUp: 0, backupDir: null as string | null }
    if (input.copy && !sameDir(current, base)) copied = copyData(current, base, { overwrite: input.overwrite })
    writePointer(base, null)
    pendingRestart = !sameDir(current, base)
    return {
      ok: true,
      dir: null,
      ...copied,
      restartNeeded: pendingRestart,
      message: pendingRestart ? 'Standardordner eingestellt – wirkt nach einem Neustart von Forge.' : 'Standardordner ist bereits aktiv.'
    }
  }
  const dir = input.dir.trim()
  if (!isAbsolute(dir)) return { ...none, message: 'Bitte einen absoluten Ordnerpfad angeben.' }
  const target = resolve(dir)
  // Neuer Ordner: anlegen, wenn der uebergeordnete Ordner existiert (nie mehr als eine Ebene, damit Tippfehler auffallen)
  try {
    statSync(target)
  } catch {
    try {
      if (statSync(dirname(target)).isDirectory()) mkdirSync(target)
    } catch {
      /* checkDir meldet es */
    }
  }
  const check = checkDir(target)
  if (!check.ok) return { ...none, message: check.message }
  let res = { copied: 0, skipped: 0, backedUp: 0, backupDir: null as string | null }
  if (input.copy && !sameDir(current, target)) {
    try {
      res = copyData(current, target, { overwrite: input.overwrite })
    } catch (e) {
      return { ...none, message: `Kopieren fehlgeschlagen: ${(e as Error).message} Der Datenordner wurde nicht gewechselt.` }
    }
  }
  writePointer(base, target)
  pendingRestart = !sameDir(current, target)
  const parts = [
    input.copy ? `${res.copied} Datei(en) kopiert, ${res.skipped} übersprungen${res.backedUp ? `, ${res.backedUp} vorher gesichert in ${res.backupDir}` : ''}.` : '',
    pendingRestart ? 'Neuer Datenordner wirkt nach einem Neustart von Forge.' : 'Dieser Ordner ist bereits aktiv.',
    check.lock ? `Hinweis: Ordner ist gerade von „${check.lock.host}“ gesperrt.` : ''
  ]
  return { ok: true, dir: target, ...res, restartNeeded: pendingRestart, message: parts.filter(Boolean).join(' ') }
}

export function registerDataDirIpc(): void {
  ipcMain.handle(IPC.DATADIR_INFO, () => dataDirInfo())
  ipcMain.handle(IPC.DATADIR_PICK, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = { title: 'Gemeinsamen Datenordner wählen', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.DATADIR_CHECK, (_e, o: unknown) => checkDir(z.object({ dir: z.string() }).parse(o).dir))
  ipcMain.handle(IPC.DATADIR_SET, (_e, o: unknown) =>
    setDataDir(z.object({ dir: z.string().min(1).nullable(), copy: z.boolean().default(false), overwrite: z.boolean().default(false) }).parse(o))
  )
  ipcMain.handle(IPC.DATADIR_TAKE_LOCK, () => {
    forceLock()
    return dataDirInfo()
  })
  ipcMain.handle(IPC.APP_RELAUNCH, () => {
    app.relaunch()
    app.quit()
  })
}
