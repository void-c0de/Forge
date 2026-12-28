// Welle 31 Teil 2: Bilder fuer den Modell-Request laden (data:-URL, base64) - kleiner Speicher-Cache, ohne Electron.
// Main setzt den Lader (liest <data>/attachments/<file>); Tests setzen ihren eigenen.
import type { ChatImage } from '../types'

type Loader = (file: string) => Buffer | Uint8Array | null
let loader: Loader | null = null
const cache = new Map<string, string>()
let cacheBytes = 0
/** Hoechstens so viele Bytes data:-URLs im Speicher (aelteste fliegen zuerst raus). */
export const IMAGE_CACHE_MAX_BYTES = 96 * 1024 * 1024

export function setImageLoader(fn: Loader | null): void {
  loader = fn
  cache.clear()
  cacheBytes = 0
}

/** data:<mime>;base64,… fuer ein gespeichertes Bild; null = Datei fehlt bzw. kein Lader. */
export function imageDataUrl(img: Pick<ChatImage, 'file' | 'mime'>): string | null {
  const hit = cache.get(img.file)
  if (hit) {
    cache.delete(img.file) // zuletzt benutzt -> hinten
    cache.set(img.file, hit)
    return hit
  }
  let buf: Buffer | Uint8Array | null = null
  try {
    buf = loader ? loader(img.file) : null
  } catch {
    buf = null
  }
  if (!buf || !buf.length) return null
  const url = `data:${img.mime};base64,${Buffer.from(buf).toString('base64')}`
  cache.set(img.file, url)
  cacheBytes += url.length
  for (const [k, v] of cache) {
    if (cacheBytes <= IMAGE_CACHE_MAX_BYTES || cache.size <= 1) break
    cache.delete(k)
    cacheBytes -= v.length
  }
  return url
}
