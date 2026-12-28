// Welle 18 (Paket D, eigene Idee 15): Startargument "--forge-open-folder <Ordner>" ("Mit Forge oeffnen" im Datei-Explorer bzw.
// Dateimanager). Laeuft Forge schon, reicht die zweite Instanz den Ordner ueber den Single-Instance-Lock weiter (additionalData,
// argv nur als Rueckfall - Chromium ordnet argv um und haengt eigene Schalter an). Bewusst ohne Electron-Import (testbar).
import { statSync } from 'node:fs'
import { posix, win32 } from 'node:path'

export const OPEN_FOLDER_FLAG = '--forge-open-folder'
/** Schluessel in additionalData von app.requestSingleInstanceLock. */
export const OPEN_FOLDER_KEY = 'forgeOpenFolder'
const MAX_PATH_CHARS = 4096

/** Schluss-Trenner weg (ausser an der Wurzel) - so bleibt die Projektliste ohne Doppelte ("/a/b/" = "/a/b"). */
function stripTrailing(p: string, mod: typeof posix): string {
  const root = mod.parse(p).root
  const trailing = mod === win32 ? /[\\/]$/ : /\/$/ // unter Linux ist \ ein normales Zeichen im Namen
  let q = p
  while (q.length > root.length && trailing.test(q)) q = q.slice(0, -1)
  return q
}

/**
 * Bereinigt den Ordner aus der Befehlszeile. Windows: Explorer setzt "%V" fuer ein Laufwerk als "C:\" ein - die Windows-
 * Befehlszeilen-Regeln machen aus \" ein Anfuehrungszeichen, das Argument kommt dann als C:" an. Anfuehrungszeichen sind in
 * Windows-Pfaden verboten und werden entfernt; "C:" wird wieder zu "C:\". Relative Pfade gelten ab cwd der Instanz.
 */
export function cleanFolderArg(raw: string, cwd: string | undefined, platform: string = process.platform): string | null {
  let p = raw.replace(/[\r\n\0]/g, '').trim()
  const win = platform === 'win32'
  if (win) p = p.replace(/"/g, '').trim()
  if (!p || p.length > MAX_PATH_CHARS || p.startsWith('--')) return null
  if (win) {
    if (/^[A-Za-z]:$/.test(p)) p += '\\'
    const abs = win32.isAbsolute(p) && !/^[\\/](?![\\/])/.test(p) // \ordner allein ist laufwerksrelativ
    if (!abs) {
      if (!cwd || !win32.isAbsolute(cwd)) return null
      p = win32.resolve(cwd, p)
    }
    return stripTrailing(win32.normalize(p), win32)
  }
  if (!posix.isAbsolute(p)) {
    if (!cwd || !posix.isAbsolute(cwd)) return null
    p = posix.resolve(cwd, p)
  }
  return stripTrailing(posix.normalize(p), posix)
}

/** Ordner aus argv (eigener Start oder argv der zweiten Instanz). null = kein "Mit Forge oeffnen". */
export function folderFromArgv(argv: readonly string[], cwd?: string, platform: string = process.platform): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === OPEN_FOLDER_FLAG) {
      const next = argv[i + 1]
      return typeof next === 'string' ? cleanFolderArg(next, cwd, platform) : null
    }
    // Chromium schreibt Schalter unter Windows evtl. klein und mit "=" - beides annehmen
    if (a.toLowerCase().startsWith(OPEN_FOLDER_FLAG + '=')) return cleanFolderArg(a.slice(OPEN_FOLDER_FLAG.length + 1), cwd, platform)
  }
  return null
}

/** additionalData fuer requestSingleInstanceLock (nur JSON-Werte). */
export function openFolderData(dir: string | null): Record<string, string> {
  return dir ? { [OPEN_FOLDER_KEY]: dir } : {}
}

/** Ordner aus additionalData der zweiten Instanz (bereits absolut und bereinigt; wird trotzdem erneut geprueft). */
export function folderFromData(data: unknown, platform: string = process.platform): string | null {
  if (!data || typeof data !== 'object') return null
  const v = (data as Record<string, unknown>)[OPEN_FOLDER_KEY]
  return typeof v === 'string' ? cleanFolderArg(v, undefined, platform) : null
}

export type OpenFolderCheck = { ok: true; dir: string } | { ok: false; error: string }

/** Gibt es den Ordner? Eine Datei (z. B. im Dateimanager markiert) oeffnet ihren Ordner. */
export function checkFolder(p: string, platform: string = process.platform, stat: (p: string) => { isDirectory(): boolean } = statSync): OpenFolderCheck {
  try {
    if (stat(p).isDirectory()) return { ok: true, dir: p }
    const parent = (platform === 'win32' ? win32 : posix).dirname(p)
    if (parent && parent !== p && stat(parent).isDirectory()) return { ok: true, dir: parent }
  } catch { /* fehlt oder nicht lesbar */ }
  return { ok: false, error: `Ordner nicht gefunden: ${p}` }
}
