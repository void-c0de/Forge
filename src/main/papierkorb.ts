// Welle 83: Zettel an den geloeschten Chats im Papierkorb (<Datenordner>/sessions/papierkorb/<id>.zettel.json neben <id>.json): wann geloescht, wie
// lange aufheben, Titel, Ort und Bilder. So braucht weder das Aufraeumen noch die Liste „Gelöschte Chats“ die Chats selbst zu lesen. Ein Zettel ist
// jederzeit entbehrlich: Fehlt er oder ist er kaputt, wird nie geloescht, sondern die Frist beginnt neu (main/sessions.ts). Kein Electron.
import { readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { writeFileAtomicSync } from '../core/fs-atomic'

const ZettelSchema = z.object({
  /** geloescht am / endgueltig weg ab */
  at: z.number().positive(),
  bis: z.number().positive(),
  /** nur fuer „Rückgängig“ aufgehoben (Einstellung aus, leerer Chat): beim Beenden weg, steht in keiner Liste */
  kurz: z.boolean().optional(),
  title: z.string().catch(''),
  cwd: z.string().catch(''),
  noFolder: z.boolean().optional().catch(undefined),
  project: z.string().optional().catch(undefined),
  /** Projekt hat inzwischen einen anderen Hauptordner / wurde geloescht */
  umgezogen: z.string().optional().catch(undefined),
  projektWeg: z.string().optional().catch(undefined),
  /** Bilddateien des Chats; fehlt = unbekannt, dann den Chat selbst fragen */
  images: z.array(z.string()).optional().catch(undefined)
})
export type Zettel = z.infer<typeof ZettelSchema>

const ENDUNG = '.zettel.json'
const pfad = (korb: string, id: string): string => join(korb, id + ENDUNG)

export function liesZettel(korb: string, id: string): Zettel | null {
  try { return ZettelSchema.parse(JSON.parse(readFileSync(pfad(korb, id), 'utf8'))) } catch { return null }
}
export function schreibeZettel(korb: string, id: string, z: Zettel): void {
  writeFileAtomicSync(pfad(korb, id), JSON.stringify(z)) // ohne auf die Platte zu warten: Ein Projekt kann hunderte Chats haben, und ein leerer Zettel schadet nicht (oben)
}
/** Wirft nie. */
export function zettelWeg(korb: string, id: string): void {
  try { unlinkSync(pfad(korb, id)) } catch { /* keiner da */ }
}
/** Zettel ohne ihren Chat wegraeumen (eine aeltere Forge-Version hat ihn geloescht). Wirft nie. */
export function verwaisteZettelWeg(korb: string, ids: ReadonlySet<string>): void {
  try {
    for (const f of readdirSync(korb)) if (f.endsWith(ENDUNG) && !ids.has(f.slice(0, -ENDUNG.length))) zettelWeg(korb, f.slice(0, -ENDUNG.length))
  } catch { /* noch kein Papierkorb */ }
}
