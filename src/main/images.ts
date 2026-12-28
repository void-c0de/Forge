// Welle 31 Teil 2: Bilder als Anhang (nur bei Modellen mit Bildverstaendnis).
// - Gespeichert als Datei <data>/attachments/<sha256>.<ext> (png/jpg/gif/webp), nie als base64 in der Session-JSON.
// - Pruefung der Magic-Bytes, hoechstens IMAGE_MAX_BYTES (10 MB); grosse png/jpg verkleinert Electron nativeImage auf hoechstens
//   IMAGE_MAX_EDGE (1568 px) Kantenlaenge. gif/webp bleiben unveraendert (llama.cpp nimmt beim gif das erste Bild).
// - Welle 70: kleine png/jpg (z. B. Ausschnitte mit kleinem Text) werden doppelt so gross gespeichert und gesendet - die Modelle lesen
//   sie dann deutlich genauer (gemessen mit Strata: 5 von 5 statt 4 von 5 Angaben). Beim Speichern statt beim Senden, damit das Bild in
//   jeder Runde gleich bleibt (KV-Cache) und die Token-Schaetzung stimmt.
// - Aufraeumen: Dateien, auf die keine Sitzung (auch im Papierkorb) mehr verweist, beim Loeschen einer Sitzung entfernen.
// Ohne festen Electron-Import (testbar): der Verkleinerer wird erst bei Bedarf geladen bzw. im Test uebergeben.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { estimateImageTokens, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, type ChatImage } from '../core/types'

export type ImageExt = 'png' | 'jpg' | 'gif' | 'webp'
const MIME: Record<ImageExt, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** Gespeicherter Dateiname (sha256 + Endung) - nur solche Namen liest bzw. loescht Forge im Ordner attachments. */
export const IMAGE_FILE_RE = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/

/** Bild-Endung eines Pfads/Namens (png, jpg/jpeg, gif, webp)? */
export function isImagePath(p: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(extname(p))
}

/** Format aus den ersten Bytes (Magic-Bytes); null = kein unterstuetztes Bild. */
export function sniffImage(b: Uint8Array): { ext: ImageExt; mime: string } | null {
  const at = (i: number, ...v: number[]): boolean => v.every((x, k) => b[i + k] === x)
  let ext: ImageExt | null = null
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) ext = 'png'
  else if (at(0, 0xff, 0xd8, 0xff)) ext = 'jpg'
  else if (at(0, 0x47, 0x49, 0x46, 0x38)) ext = 'gif'
  else if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) ext = 'webp'
  return ext ? { ext, mime: MIME[ext] } : null
}

/** Breite/Hoehe aus dem Dateikopf (ohne Electron). null = nicht lesbar. */
export function imageSize(b: Buffer, ext: ImageExt): { w: number; h: number } | null {
  try {
    if (ext === 'png' && b.length >= 24) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
    if (ext === 'gif' && b.length >= 10) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) }
    if (ext === 'webp' && b.length >= 30) {
      const kind = b.toString('ascii', 12, 16)
      if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) }
      if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21)
        return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) }
      }
      if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
      return null
    }
    if (ext === 'jpg') {
      let i = 2
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue }
        const m = b[i + 1]!
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
        const len = b.readUInt16BE(i + 2)
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }
        i += 2 + len
      }
    }
  } catch {
    /* unlesbarer Kopf */
  }
  return null
}

/** Verkleinerer (im Main: Electron nativeImage; im Test gemockt). Liefert die neuen Bytes oder null (unveraendert lassen). */
export interface ImageResizer {
  resize(buf: Buffer, ext: 'png' | 'jpg', maxEdge: number): Buffer | null
  /** Welle 70: auf die doppelte Kantenlaenge vergroessern. Fehlt = kleine Bilder bleiben unveraendert. */
  double?(buf: Buffer, ext: 'png' | 'jpg'): Buffer | null
}

/** Welle 70: bis zu dieser Flaeche (Pixel) gilt ein Bild als klein. Verdoppelt sind es hoechstens 1024 x 1024 Pixel - mehr rechnen die
 *  Server ohnehin wieder herunter (Strata: 1024 Bild-Tokens zu 32 x 32 Pixeln). */
export const IMAGE_SMALL_MAX_AREA = 512 * 512

/** Welle 70: Lohnt sich die doppelte Groesse? Nicht bei Winzlingen (Symbole unter 32 px) und nicht ueber IMAGE_MAX_EDGE hinaus. */
export function shouldDoubleImage(size: { w: number; h: number } | null): boolean {
  if (!size) return false
  return Math.min(size.w, size.h) >= 32 && size.w * size.h <= IMAGE_SMALL_MAX_AREA && Math.max(size.w, size.h) * 2 <= IMAGE_MAX_EDGE
}

let electronResizer: ImageResizer | null = null
/** Electron nativeImage als Verkleinerer (erst bei Bedarf geladen). Ohne Electron (Tests, Skripte): null = nicht verkleinern. */
export async function defaultResizer(): Promise<ImageResizer | null> {
  if (electronResizer) return electronResizer
  try {
    const { nativeImage } = await import('electron')
    if (!nativeImage?.createFromBuffer) return null
    electronResizer = {
      resize(buf, ext, maxEdge) {
        const img = nativeImage.createFromBuffer(buf)
        if (img.isEmpty()) return null
        const { width, height } = img.getSize()
        if (Math.max(width, height) <= maxEdge) return null
        const r = width >= height ? img.resize({ width: maxEdge, quality: 'best' }) : img.resize({ height: maxEdge, quality: 'best' })
        return ext === 'png' ? r.toPNG() : r.toJPEG(85)
      },
      double(buf, ext) {
        const img = nativeImage.createFromBuffer(buf)
        if (img.isEmpty()) return null
        const { width, height } = img.getSize()
        const r = img.resize({ width: width * 2, height: height * 2, quality: 'best' })
        return ext === 'png' ? r.toPNG() : r.toJPEG(92)
      }
    }
    return electronResizer
  } catch {
    return null
  }
}

/** Bereits geladener Verkleinerer (synchron; null = noch nicht geladen bzw. ohne Electron). */
export function loadedResizer(): ImageResizer | null {
  return electronResizer
}

export function attachmentsDir(dataDir: string): string {
  return join(dataDir, 'attachments')
}

/**
 * Bild pruefen, ggf. verkleinern und unter <data>/attachments/<sha256>.<ext> ablegen (gleiche Bytes = gleiche Datei).
 * Wirft mit deutscher Meldung (kein Bild, zu gross).
 */
export function storeImageBytes(dataDir: string, input: Buffer, name: string, resizer: ImageResizer | null): ChatImage {
  if (input.length > IMAGE_MAX_BYTES) throw new Error(`Bild zu groß (${(input.length / 1048576).toFixed(1).replace('.', ',')} MB, höchstens ${IMAGE_MAX_BYTES / 1048576} MB): ${name}`)
  const kind = sniffImage(input)
  if (!kind) throw new Error(`Kein unterstütztes Bild (png, jpg, gif, webp): ${name}`)
  let buf = input
  let size = imageSize(buf, kind.ext)
  if ((kind.ext === 'png' || kind.ext === 'jpg') && resizer && (!size || Math.max(size.w, size.h) > IMAGE_MAX_EDGE)) {
    try {
      const out = resizer.resize(buf, kind.ext, IMAGE_MAX_EDGE)
      if (out && out.length && sniffImage(out)?.ext === kind.ext) {
        buf = out
        size = imageSize(buf, kind.ext)
      }
    } catch {
      /* unveraendert lassen */
    }
  }
  if ((kind.ext === 'png' || kind.ext === 'jpg') && resizer?.double && shouldDoubleImage(size)) {
    try {
      const out = resizer.double(buf, kind.ext)
      if (out && out.length && out.length <= IMAGE_MAX_BYTES && sniffImage(out)?.ext === kind.ext) {
        buf = out
        size = imageSize(buf, kind.ext)
      }
    } catch {
      /* unveraendert lassen */
    }
  }
  const sha = createHash('sha256').update(buf).digest('hex')
  const file = `${sha}.${kind.ext}`
  const dir = attachmentsDir(dataDir)
  mkdirSync(dir, { recursive: true })
  const target = join(dir, file)
  if (!existsSync(target)) {
    const tmp = `${target}.${process.pid}.tmp`
    writeFileSync(tmp, buf)
    renameSync(tmp, target)
  }
  const clean = basename(name || 'bild').replace(/[\u0000-\u001f]/g, '').slice(0, 120) || 'bild'
  return { name: clean, file, mime: kind.mime, ...(size ? { w: size.w, h: size.h } : {}), tokens: estimateImageTokens(size?.w, size?.h) }
}

/** Bilddatei vom Datentraeger uebernehmen (Groesse vor dem Lesen pruefen). */
export function storeImageFile(dataDir: string, path: string, resizer: ImageResizer | null): ChatImage {
  const st = statSync(path)
  if (!st.isFile()) throw new Error(`Keine Datei: ${path}`)
  if (st.size > IMAGE_MAX_BYTES) throw new Error(`Bild zu groß (${(st.size / 1048576).toFixed(1).replace('.', ',')} MB, höchstens ${IMAGE_MAX_BYTES / 1048576} MB): ${basename(path)}`)
  return storeImageBytes(dataDir, readFileSync(path), basename(path), resizer)
}

/** Gespeicherte Bilddatei lesen (nur gueltige Namen im Ordner attachments). null = fehlt. */
export function readStoredImage(dataDir: string, file: string): Buffer | null {
  if (!IMAGE_FILE_RE.test(file)) return null
  try {
    return readFileSync(join(attachmentsDir(dataDir), file))
  } catch {
    return null
  }
}

/** Alle Bild-Dateinamen, auf die diese Sitzungs-JSON-Texte verweisen. */
export function referencedImageFiles(jsonTexts: Iterable<string>): Set<string> {
  const out = new Set<string>()
  // Welle 74: erst die Endung suchen, dann den Namen davor pruefen - bei 20 MB Text rund 20-mal schneller als ein Muster ueber alles
  for (const t of jsonTexts) for (const end of ['.png', '.jpg', '.gif', '.webp']) {
    for (let i = t.indexOf(end); i >= 0; i = t.indexOf(end, i + 1)) if (i >= 64 && /^[0-9a-f]{64}$/.test(t.slice(i - 64, i))) out.add(t.slice(i - 64, i + end.length))
  }
  return out
}

/** Nicht mehr verwendete Bilddateien loeschen. Liefert die geloeschten Namen. Wirft nie. */
export function cleanupImages(dataDir: string, referenced: Set<string>): string[] {
  const dir = attachmentsDir(dataDir)
  const out: string[] = []
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    if (!IMAGE_FILE_RE.test(n) || referenced.has(n)) continue
    try {
      unlinkSync(join(dir, n))
      out.push(n)
    } catch {
      /* naechstes Mal */
    }
  }
  return out
}
