// Welle 74, Zitieren: Zitate auf dem Weg vom Fenster bzw. Handy zum Agenten (pruefen, ihre Bilder als Anhaenge lesen).
import { join } from 'node:path'
import { z } from 'zod'
import type { Attachment } from '../core/types'
import { ZITAT_ANZEIGE_MAX, ZITATE_MAX, zitateGueltig, type NachrichtZitate, type Zitat } from '../core/zitat'

const StelleSchema = z.object({
  n: z.number().optional(), rolle: z.enum(['user', 'assistant']).optional(), lauf: z.string().max(100).optional(),
  ab: z.number().int().nonnegative(), lang: z.number().int().nonnegative(), kopf: z.string().max(200), fuss: z.string().max(200)
})
export const ZitatSchema = z.object({
  id: z.string().max(60), text: z.string().max(ZITAT_ANZEIGE_MAX), art: z.enum(['antwort', 'eigene', 'gedanke', 'schritt', 'datei', 'aenderung', 'ansicht']).catch('antwort'),
  name: z.string().max(500).optional(), von: z.number().int().optional(), bis: z.number().int().optional(), notiz: z.string().max(20_000).optional(),
  bilder: z.array(z.string().max(2000)).max(8).optional(), stelle: StelleSchema.optional().catch(undefined), ende: z.number().int().nonnegative().optional()
})
export const NachrichtZitateSchema = z.object({ laenge: z.number().int().nonnegative(), liste: z.array(ZitatSchema).min(1).max(ZITATE_MAX) })
/** Fuer IPC: Unbekanntes oder Kaputtes faellt weg - die Nachricht selbst traegt die Zitate ja schon als Text. */
export const zitateFeld = NachrichtZitateSchema.optional().catch(undefined)

const GESPEICHERT = /^[0-9a-f]{64}\.(?:png|jpg|gif|webp)$/
/** Bild eines Zitats als Pfad: schon gesendete stehen nur mit ihrem Dateinamen da (<Daten>/attachments). */
export const zitatBildPfad = (dataDir: string, b: string): string => (GESPEICHERT.test(b) ? join(dataDir, 'attachments', b) : b)

/** Zitate und Anhaenge eines Auftrags: die Bilder der Zitate gehen zuerst mit, zusammen hoechstens acht Dateien. */
export function zitatAnhaenge(dataDir: string, text: string, zitate: NachrichtZitate | undefined, dateien: readonly string[]): { zitate?: NachrichtZitate; paths: string[] } {
  if (!zitateGueltig(text, zitate)) return { paths: dateien.slice(0, 8) }
  const liste = zitate.liste.map((q) => (q.bilder?.length ? { ...q, bilder: q.bilder.map((b) => zitatBildPfad(dataDir, b)) } : q))
  return { zitate: { ...zitate, liste }, paths: [...new Set([...liste.flatMap((q) => q.bilder ?? []), ...dateien])].slice(0, 8) }
}

/** Nach dem Lesen: Pfade durch die gespeicherten Bilddateien ersetzen (so steht es im Verlauf). Was kein Bild wurde, faellt am Zitat weg. */
export function zitateMitBildern(zitate: NachrichtZitate | undefined, anhaenge: readonly Attachment[] | undefined): NachrichtZitate | undefined {
  if (!zitate) return undefined
  const datei = new Map((anhaenge ?? []).flatMap((a) => (a.image ? [[a.path, a.image.file] as const] : [])))
  return {
    ...zitate,
    liste: zitate.liste.map((q): Zitat => {
      const { bilder, ...rest } = q
      const da = (bilder ?? []).flatMap((b) => datei.get(b) ?? [])
      return da.length ? { ...rest, bilder: da } : rest
    })
  }
}
