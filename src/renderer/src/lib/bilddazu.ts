// Bilder fuer Zitate annehmen: derselbe Weg und dieselben Grenzen wie beim Eingabefeld (planDrop, attachments:saveImage) - mit Pfad vom
// Explorer, ohne Pfad (Zwischenablage, Browser) als Datei gespeichert.
import { getApi } from '../state/api'
import { NO_VISION_REASON, planDrop } from './dropfiles'

/** Datei als base64 (ohne data:-Kopf) fuer attachments:saveImage. */
export async function fileBase64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
export const ipcFehler = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export async function bilderAlsPfade(files: File[]): Promise<{ pfade: string[]; abgelehnt: string[] }> {
  const api = getApi().files2
  const pfade: string[] = []
  const abgelehnt: string[] = []
  const bilder = files.filter((f) => f.type.startsWith('image/'))
  if (bilder.length < files.length) abgelehnt.push('Hier gehen nur Bilder. Andere Dateien erwähnst du mit @')
  if (!bilder.length) return { pfade, abgelehnt }
  let sieht = false
  try { sieht = (await api.vision?.()) === true } catch { /* wie nein */ }
  if (!sieht) return { pfade, abgelehnt: [...abgelehnt, `Bild nicht angehängt: ${NO_VISION_REASON}`] }
  const plan = planDrop(bilder.map((f) => ({ name: f.name, path: api.pathFor?.(f) ?? '', size: f.size, type: f.type })), undefined, true)
  pfade.push(...plan.attach)
  for (const i of plan.images) {
    try {
      if (!api.saveImage) throw new Error('nicht verfügbar')
      pfade.push((await api.saveImage({ name: bilder[i]!.name, base64: await fileBase64(bilder[i]!) })).path)
    } catch (e) { abgelehnt.push(`${bilder[i]!.name || 'Bild'}: ${ipcFehler(e)}`) }
  }
  abgelehnt.push(...plan.rejected.map((x) => `${x.name || 'Bild'}: ${x.reason}`))
  return { pfade, abgelehnt }
}
