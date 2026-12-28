// Atomares Schreiben, das auch auf NTFS unter Linux (ntfs3/ntfs-3g) und unter Windows (Virenscanner haelt Datei offen)
// funktioniert: zuerst <datei>.<pid>.<n>.tmp schreiben, dann per rename ueber die vorhandene Datei legen. Klappt das
// rename nicht (EPERM/EACCES/EBUSY/EEXIST/EXDEV - z. B. ein Dateisystem, das "rename ueber vorhandene Datei" ablehnt),
// wird der Inhalt kopiert und die tmp-Datei entfernt. Immer UTF-8; Zeilenenden bestimmt der Aufrufer (JSON = LF).
// Kein Electron, keine Abhaengigkeiten - von Kern und Main benutzt.
import { copyFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { copyFile, rename, unlink, writeFile } from 'node:fs/promises'

/** Fehlercodes, bei denen statt rename kopiert wird (Ziel existiert/ist gesperrt oder Dateisystem kann es nicht). */
const FALLBACK = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY', 'EXDEV', 'ENOSYS', 'EINVAL'])

let seq = 0
/** Eindeutiger tmp-Name neben der Zieldatei (endet auf .tmp - wird beim Kopieren von Daten ausgelassen). */
export const tmpName = (path: string): string => `${path}.${process.pid}.${++seq}.tmp`

const code = (e: unknown): string => String((e as NodeJS.ErrnoException)?.code ?? '')

/** tmp ueber target legen (rename, sonst kopieren). Die tmp-Datei bleibt nie liegen. */
export function renameOverSync(tmp: string, target: string): void {
  try {
    renameSync(tmp, target)
    return
  } catch (e) {
    if (!FALLBACK.has(code(e))) {
      try { unlinkSync(tmp) } catch { /* schon weg */ }
      throw e
    }
  }
  try {
    copyFileSync(tmp, target)
  } finally {
    try { unlinkSync(tmp) } catch { /* schon weg */ }
  }
}

export async function renameOver(tmp: string, target: string): Promise<void> {
  try {
    await rename(tmp, target)
    return
  } catch (e) {
    if (!FALLBACK.has(code(e))) {
      await unlink(tmp).catch(() => undefined)
      throw e
    }
  }
  try {
    await copyFile(tmp, target)
  } finally {
    await unlink(tmp).catch(() => undefined)
  }
}

/** Text atomar schreiben (UTF-8). flush: vor dem Austausch wirklich auf die Platte (Stromausfall hinterlaesst sonst eine leere Datei). */
export function writeFileAtomicSync(path: string, text: string, o: { flush?: boolean } = {}): void {
  const tmp = tmpName(path)
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', flush: o.flush === true })
  } catch (e) {
    try { unlinkSync(tmp) } catch { /* nie angelegt */ }
    throw e
  }
  renameOverSync(tmp, path)
}

export async function writeFileAtomic(path: string, text: string): Promise<void> {
  const tmp = tmpName(path)
  try {
    await writeFile(tmp, text, 'utf8')
  } catch (e) {
    await unlink(tmp).catch(() => undefined)
    throw e
  }
  await renameOver(tmp, path)
}
