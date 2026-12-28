// Bilder aus Schritten und Nachrichten: liegen am PC (<Daten>/attachments/<Datei>) und kommen erst, wenn man sie sieht. Fuer die Reihe im
// Chat wird daraus ein kleines Bild gerechnet, das grosse bleibt nur, solange es offen ist (hoechstens 6 grosse, 60 kleine).
import { useEffect, useState } from 'react'
import { CH } from './types'
import { getClient } from '../state/store'

type Art = 'klein' | 'gross'
export interface BildQuelle { name: string; datei?: string; url?: string }
const GRENZE: Record<Art, number> = { klein: 60, gross: 6 }
const fertig: Record<Art, Map<string, string>> = { klein: new Map(), gross: new Map() }
const laeuft = new Map<string, Promise<string | null>>()

async function klein(blob: Blob, hoehe: number): Promise<Blob> {
  try {
    const b = await createImageBitmap(blob)
    if (b.height <= hoehe * 1.3) return blob
    const c = document.createElement('canvas')
    c.height = hoehe
    c.width = Math.max(1, Math.round((b.width / b.height) * hoehe))
    c.getContext('2d')?.drawImage(b, 0, 0, c.width, c.height)
    b.close()
    return await new Promise<Blob>((ok) => c.toBlob((x) => ok(x ?? blob), 'image/webp', 0.82))
  } catch { return blob }
}

async function hole(datei: string, art: Art): Promise<string | null> {
  const c = getClient()
  if (!c) throw new Error('Nicht verbunden')
  const daten = await c.call<string | null>(CH.ATTACH_IMAGE_URL, { file: datei })
  if (!daten) return null
  const blob = await (await fetch(daten)).blob()
  const url = URL.createObjectURL(art === 'klein' ? await klein(blob, Math.round(104 * Math.min(3, window.devicePixelRatio || 1))) : blob)
  const m = fertig[art]
  m.set(datei, url)
  if (m.size > GRENZE[art]) { const [k, alt] = m.entries().next().value!; m.delete(k); setTimeout(() => URL.revokeObjectURL(alt), 2000) }
  return url
}

/** Adresse zum Anzeigen. undefined = laedt noch, null = gibt es nicht (mehr). */
export function useBild(q: BildQuelle | null, art: Art): string | null | undefined {
  const datei = q?.url ? undefined : q?.datei
  const da = datei ? fertig[art].get(datei) : undefined
  const [url, setUrl] = useState<{ d: string; u: string | null } | null>(null)
  useEffect(() => {
    if (!datei || fertig[art].has(datei)) return
    let an = true
    const k = `${art}:${datei}`
    const p = laeuft.get(k) ?? hole(datei, art).finally(() => laeuft.delete(k))
    laeuft.set(k, p)
    p.then((u) => { if (an) setUrl({ d: datei, u }) }, () => { if (an) setUrl({ d: datei, u: null }) })
    return () => { an = false }
  }, [datei, art])
  if (!q) return undefined
  return q.url ?? da ?? (url && url.d === datei ? url.u : datei ? undefined : null)
}
