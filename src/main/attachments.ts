// Welle 6 (Agent CORE-C): Referenzdateien lesen (Text, gekuerzt auf ATTACHMENT_MAX_CHARS, Binaer ablehnen) und IPC FILES_PICK.
//
// readAttachments ist eine reine Funktion ohne Electron-Import, damit sie im vitest-Lauf ohne Electron getestet werden kann.
// Nur registerAttachmentsIpc laedt 'electron' (dynamisch, erst beim Aufruf im Main-Prozess).
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { IPC } from '../core/ipc-channels'
import { ATTACHMENT_MAX_CHARS, ATTACHMENT_MAX_FILES, IMAGE_MAX_BYTES, IMAGE_NO_VISION_TEXT, type Attachment, type ChatImage } from '../core/types'
import { defaultResizer, isImagePath, readStoredImage, sniffImage, storeImageBytes, storeImageFile, type ImageResizer } from './images'
import { setImageLoader } from '../core/llm/images'

/** Dateiendungen, die nie als Text angehaengt werden (Programme, Bilder, Archive, Objektdateien). */
const BINARY_EXTS = new Set(['.exe', '.dll', '.png', '.jpg', '.jpeg', '.gif', '.pdf', '.zip', '.7z', '.bin', '.so', '.o', '.obj'])

/** Hinweistext, der statt des Inhalts einer Binaerdatei in den Anhang kommt. */
export const BINARY_NOTICE = 'Binärdatei – nicht angehängt'

// Groessere Dateien werden nicht komplett in den Speicher geladen: wir lesen nur so viele Bytes, wie fuer
// ATTACHMENT_MAX_CHARS noetig sind (UTF-8: hoechstens 4 Bytes je Zeichen) und schaetzen die Zeichenzahl ueber die Dateigroesse.
const READ_LIMIT_BYTES = ATTACHMENT_MAX_CHARS * 4

/** Ist die Datei nach Endung oder Inhalt (NUL-Byte in den gelesenen Bytes) binaer? */
export function isBinaryAttachment(name: string, bytes: Buffer): boolean {
  if (BINARY_EXTS.has(extname(name).toLowerCase())) return true
  return bytes.includes(0)
}

function failed(path: string, content: string): Attachment {
  return { path, name: basename(path), content, truncated: false, chars: 0 }
}

/** Liest eine einzelne Datei. Fehler (nicht gefunden, Ordner, keine Rechte) landen als deutscher Text im content. */
export function readAttachment(path: string): Attachment {
  const name = basename(path)
  let fd: number | null = null
  try {
    const st = statSync(path)
    if (st.isDirectory()) return failed(path, `Ordner können nicht angehängt werden: ${path}`)
    fd = openSync(path, 'r')
    const toRead = Math.min(st.size, READ_LIMIT_BYTES)
    const buf = Buffer.alloc(toRead)
    let got = 0
    while (got < toRead) {
      const n = readSync(fd, buf, got, toRead - got, got)
      if (n <= 0) break
      got += n
    }
    const bytes = got < toRead ? buf.subarray(0, got) : buf
    if (isBinaryAttachment(name, bytes)) return { path, name, content: BINARY_NOTICE, truncated: false, chars: 0 }
    const text = bytes.toString('utf8')
    const complete = got >= st.size // ganze Datei gelesen -> Zeichenzahl exakt, sonst Schaetzung ueber die Dateigroesse
    const chars = complete ? text.length : Math.max(text.length, st.size)
    if (chars <= ATTACHMENT_MAX_CHARS && complete) return { path, name, content: text, truncated: false, chars }
    return { path, name, content: text.slice(0, ATTACHMENT_MAX_CHARS), truncated: true, chars }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return failed(path, `Datei nicht gefunden: ${path}`)
    if (code === 'EACCES' || code === 'EPERM') return failed(path, `Keine Leserechte: ${path}`)
    return failed(path, `Datei konnte nicht gelesen werden: ${path} (${(err as Error).message})`)
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/**
 * Liest die Dateien (hoechstens ATTACHMENT_MAX_FILES, weitere werden ignoriert). Nicht lesbare oder binaere Dateien
 * kommen mit Fehlertext als content zurueck (truncated=false, chars=0), damit der Nutzer im Chat sieht, was fehlt.
 */
export function readAttachments(paths: string[], img?: ImageAttachOptions): Attachment[] {
  return paths.slice(0, ATTACHMENT_MAX_FILES).map((p) => (img && isImagePath(p) ? readImageAttachment(p, img) : readAttachment(p)))
}

/** Welle 31: Bild-Anhaenge - nur bei Modellen mit Bildverstaendnis (visionOk), gespeichert unter <dataDir>/attachments. */
export interface ImageAttachOptions {
  visionOk: boolean
  dataDir: string
  resizer?: ImageResizer | null
}

/** Hinweistext statt eines Bildes, wenn das aktuelle Modell keine Bilder versteht. */
export const NO_VISION_NOTICE = `Bild nicht angehängt – ${IMAGE_NO_VISION_TEXT}`

/** Bilddatei als Anhang: fähiges Modell -> gespeichert (image), sonst Hinweis wie bisher bei Binaerdateien. */
export function readImageAttachment(path: string, o: ImageAttachOptions): Attachment {
  const name = basename(path)
  if (!o.visionOk) return { path, name, content: NO_VISION_NOTICE, truncated: false, chars: 0 }
  try {
    const image = storeImageFile(o.dataDir, path, o.resizer ?? null)
    return { path, name, content: '', truncated: false, chars: 0, image }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return failed(path, `Datei nicht gefunden: ${path}`)
    return failed(path, (err as Error).message)
  }
}

/** Welle 31: Abhaengigkeiten der Bild-Kanaele (Main: Datenordner, Faehigkeit des aktuellen Modells). */
export interface ImageIpcDeps {
  dataDir: () => string
  vision: (model?: string) => Promise<boolean>
}

/** Bild aus der Zwischenablage (base64) speichern. Wirft mit deutscher Meldung. */
export async function saveClipboardImage(dataDir: string, o: { name?: unknown; base64?: unknown }, resizer?: ImageResizer | null): Promise<{ image: ChatImage; path: string }> {
  const b64 = typeof o.base64 === 'string' ? o.base64.replace(/^data:[^,]*,/, '') : ''
  if (!b64) throw new Error('Kein Bild in der Zwischenablage.')
  if (b64.length > Math.ceil((IMAGE_MAX_BYTES * 4) / 3) + 8) throw new Error(`Bild zu groß (höchstens ${IMAGE_MAX_BYTES / 1048576} MB).`)
  const buf = Buffer.from(b64, 'base64')
  const kind = sniffImage(buf)
  const raw = typeof o.name === 'string' && o.name.trim() ? basename(o.name.trim()) : ''
  const name = raw && /\.(png|jpe?g|gif|webp)$/i.test(raw) ? raw : `${raw.replace(/\.[^.]*$/, '') || 'eingefügtes-bild'}.${kind?.ext ?? 'png'}`
  const image = storeImageBytes(dataDir, buf, name, resizer === undefined ? await defaultResizer() : resizer)
  return { image, path: join(dataDir, 'attachments', image.file) }
}

/** Vorschau (data:-URL) eines gespeicherten Bildes (file) bzw. einer Bilddatei (path, mit Magic-Byte-Pruefung). null = keine. */
export function imagePreviewUrl(dataDir: string, o: { file?: unknown; path?: unknown }): string | null {
  let buf: Buffer | null = null
  if (typeof o.file === 'string') buf = readStoredImage(dataDir, o.file)
  else if (typeof o.path === 'string' && isImagePath(o.path)) {
    try {
      const st = statSync(o.path)
      if (st.isFile() && st.size <= IMAGE_MAX_BYTES) buf = readFileSync(o.path)
    } catch { buf = null }
  }
  const kind = buf ? sniffImage(buf) : null
  return buf && kind ? `data:${kind.mime};base64,${buf.toString('base64')}` : null
}

/** Von main/ipc.ts aufgerufen. Registriert FILES_PICK: Datei-Dialog mit Mehrfachauswahl, liefert absolute Pfade. */
export function registerAttachmentsIpc(deps?: ImageIpcDeps): void {
  // Welle 31: Bilder fuer den Modell-Request aus <data>/attachments laden; Verkleinerer (nativeImage) vorab laden
  if (deps) {
    setImageLoader((file) => readStoredImage(deps.dataDir(), file))
    void defaultResizer()
  }
  // 'electron' erst hier laden (dynamisch), damit readAttachments ohne Electron importierbar bleibt.
  void import('electron').then(({ ipcMain, dialog, BrowserWindow }) => {
    if (deps) {
      ipcMain.handle(IPC.ATTACH_VISION, (_e, o: { model?: unknown } | undefined) => deps.vision(typeof o?.model === 'string' ? o.model : undefined))
      ipcMain.handle(IPC.ATTACH_SAVE_IMAGE, (_e, o: { name?: unknown; base64?: unknown }) => saveClipboardImage(deps.dataDir(), o ?? {}))
      ipcMain.handle(IPC.ATTACH_IMAGE_URL, (_e, o: { file?: unknown; path?: unknown }) => imagePreviewUrl(deps.dataDir(), o ?? {}))
    }
    ipcMain.handle(IPC.FILES_PICK, async (e): Promise<string[]> => {
      const opts = { properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[], title: 'Referenzdateien anhängen (Text, z. B. Header, Doku, Beispiele)' }
      const win = BrowserWindow.fromWebContents(e.sender)
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled) return []
      return r.filePaths.slice(0, ATTACHMENT_MAX_FILES)
    })
  })
}
