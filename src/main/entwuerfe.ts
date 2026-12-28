// Welle 74: angefangene Nachrichten je Chat (Text, Zitate und angehaengte Dateien), damit ein Neustart nichts verliert. Liegt als entwuerfe.json im
// Datenordner. Bilder angehaengter Zitate stehen darin mit ihrem Pfad unter <Daten>/attachments - das Aufraeumen der Bilder
// (sessions.ts cleanupSessionImages) liest die Datei deshalb mit.
// Beschaedigt (z. B. Stromausfall): die Datei kommt zur Seite, statt vom naechsten Tastendruck ueberschrieben zu werden, und der Benutzer
// erfaehrt es einmal. Gerade nicht lesbar (ein anderes Programm haelt sie offen): Neues bleibt im Speicher und wird spaeter geschrieben.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Entwuerfe, Entwurf } from '../core/types'
import { ZITATE_MAX } from '../core/zitat'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { legBeiseite } from './sichere-datei'
import { zitateFeld, ZitatSchema } from './zitate'

export const ENTWUERFE_DATEI = 'entwuerfe.json'
/** Getippt auf dem Startbild (wie im Fenster). */
const NEUER_CHAT = 'neu'
/** Abgeschickt, aber noch nicht beim Modell (core/nachzuegler.ts). */
const OffenSchema = z.object({ text: z.string().min(1).max(2_000_000), at: z.number(), zitate: zitateFeld, dateien: z.array(z.string().max(4096)).max(8).optional(), lauf: z.string().max(100).optional() })
const EntwurfSchema = z.object({ offen: z.array(OffenSchema).max(100).optional(), text: z.string().max(2_000_000).optional(), dateien: z.array(z.string().max(4096)).max(50).optional(), erwaehnt: z.record(z.string().max(4096), z.string().max(4096)).optional(), ort: z.string().max(4096).optional(), at: z.number().optional(), ordner: z.array(z.object({ path: z.string().min(1).max(4096), access: z.enum(['lesen', 'aendern']) })).max(20).optional(), zitate: z.array(ZitatSchema.extend({ dateien: z.record(z.string(), z.string()).optional() })).max(ZITATE_MAX).optional() })

let kaputt: string | null = null
/** Einmaliger Hinweis fuer das Fenster, wenn die Datei beschaedigt war; danach null. */
export function entwuerfeHinweis(dir: string): string | null {
  try { lies(dir) } catch { /* gerade nicht lesbar: kein Schaden */ }
  const p = kaputt
  kaputt = null
  return p && `Die Datei mit deinen angefangenen Nachrichten war beschädigt. Deine Chats sind davon nicht betroffen. Die alte Datei liegt hier: ${p}`
}

/** Wirft, wenn die Datei da, aber gerade nicht lesbar ist - dann darf niemand sie ueberschreiben. */
function lies(dir: string): Entwuerfe {
  const p = join(dir, ENTWUERFE_DATEI)
  let text: string
  try { text = readFileSync(p, 'utf8') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e }
  const out: Entwuerfe = {}
  try {
    const roh = JSON.parse(text) as Record<string, unknown>
    if (!roh || typeof roh !== 'object' || Array.isArray(roh)) throw new Error('kein Entwurfs-Stand')
    for (const [id, e] of Object.entries(roh)) { const r = EntwurfSchema.safeParse(e); if (r.success) out[id] = r.data }
    return out
  } catch {
    kaputt = legBeiseite(p)
    return {}
  }
}
const schreibe = (dir: string, alle: Entwuerfe): void => writeFileAtomicSync(join(dir, ENTWUERFE_DATEI), JSON.stringify(alle), { flush: true })

// ---- noch nicht auf der Platte ----
export const ENTWURF_NEUER_VERSUCH_MS = 5000
const wartend = new Map<string, Map<string, Entwurf | null>>()
let uhr: ReturnType<typeof setTimeout> | null = null
let amEnde = false
function uebernimm(alle: Entwuerfe, neu: ReadonlyMap<string, Entwurf | null>): Entwuerfe {
  for (const [id, e] of neu) { if (e) alle[id] = e; else delete alle[id] }
  return alle
}
function schreibeWartende(): void {
  if (uhr) clearTimeout(uhr)
  uhr = null
  for (const [dir, neu] of wartend) {
    try {
      const alle = lies(dir)
      if ([...neu].some(([id, e]) => e || id in alle)) schreibe(dir, uebernimm(alle, neu))
      wartend.delete(dir)
    } catch { /* gerade nicht lesbar oder nicht schreibbar: gleich noch einmal */ }
  }
  if (!wartend.size) return
  uhr = setTimeout(schreibeWartende, ENTWURF_NEUER_VERSUCH_MS)
  uhr.unref?.()
  if (!amEnde) { amEnde = true; process.on('exit', schreibeWartende) }
}

/** Alle Entwuerfe. Die geloeschter Chats verschwinden dabei auch aus der Datei; was noch im Papierkorb liegt, bleibt dort stehen. Wirft wie lies(). */
export function ladeEntwuerfe(dir: string, gibtEs: (id: string) => boolean, imPapierkorb: (id: string) => boolean = () => false): Entwuerfe {
  const alle = uebernimm(lies(dir), wartend.get(dir) ?? new Map())
  const da = ([id, e]: [string, Entwurf]): boolean => id === NEUER_CHAT || e.ort !== undefined || gibtEs(id)
  try { vergissEntwuerfe(dir, Object.entries(alle).filter((x) => !da(x) && !imPapierkorb(x[0])).map(([id]) => id)) } catch { /* beim naechsten Laden */ }
  return Object.fromEntries(Object.entries(alle).filter(da))
}
/** Dasselbe beim Start: ist die Datei gerade gesperrt, kurz warten statt mit leeren Eingabefeldern zu beginnen. */
export async function ladeEntwuerfeGeduldig(...a: Parameters<typeof ladeEntwuerfe>): Promise<Entwuerfe> {
  for (let i = 0; ; i++) {
    try { return ladeEntwuerfe(...a) } catch (e) { if (i >= 10) throw e }
    await new Promise((r) => setTimeout(r, 200))
  }
}
/** Chat endgueltig geloescht: auch sein angefangener Text und seine Zitate. Vor dem Aufraeumen der Bilder aufrufen. */
export function vergissEntwuerfe(dir: string, ids: readonly string[]): void {
  if (!ids.length) return
  for (const id of ids) wartend.get(dir)?.delete(id)
  const alle = lies(dir)
  const rest = Object.fromEntries(Object.entries(alle).filter(([id]) => !ids.includes(id)))
  if (Object.keys(rest).length < Object.keys(alle).length) schreibe(dir, rest)
}
/** Welle 77: Steht in diesem Chat schon etwas, das noch nicht im Verlauf ist (angefangener Text, Zitat, Datei oder eine nicht zugestellte Nachricht)?
 *  Dann ist er nicht leer, und „Neuer Chat“ nimmt ihn nicht noch einmal. */
export function hatAngefangenes(dir: string, id: string): boolean {
  try {
    const e = uebernimm(lies(dir), wartend.get(dir) ?? new Map())[id]
    return !!(e && (e.text?.trim() || e.offen?.length || e.zitate?.length || e.dateien?.length))
  } catch { return true } // gerade nicht lesbar: lieber ein neuer Chat als eine fremde Nachricht darin
}
/** Eingabe von drafts:save. */
export const EntwurfSpeichernSchema = EntwurfSchema.extend({ id: z.string().regex(/^[\w:.-]{1,100}$/) })
/** Entwurf eines Chats merken; ohne Text, Zitate und selbst gewaehlte Ordner wird er vergessen. */
export function speichereEntwurf(dir: string, id: string, e: unknown): void {
  const { text, zitate, ordner, offen, dateien, erwaehnt, ...neuerChat } = EntwurfSchema.parse(e)
  const da = !!(text || zitate?.length || ordner?.length || offen?.length || dateien?.length)
  const neu = wartend.get(dir) ?? new Map<string, Entwurf | null>()
  wartend.set(dir, neu)
  neu.set(id, !da ? null : { ...(text ? { text } : {}), ...(zitate?.length ? { zitate } : {}), ...(ordner?.length ? { ordner } : {}), ...(offen?.length ? { offen } : {}), ...(dateien?.length ? { dateien } : {}), ...(text && Object.keys(erwaehnt ?? {}).length ? { erwaehnt } : {}), ...neuerChat })
  schreibeWartende()
}
/** Rohtext der Datei samt zur Seite gelegter (Aufraeumen der Bilder); '' = keine. Unlesbar wirft - dann wird lieber nichts geloescht. */
export function entwuerfeText(dir: string): string {
  const text = readdirSync(dir).filter((f) => /^entwuerfe(\.kaputt-\d+)?\.json$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8'))
  return text.join('\n') + [...(wartend.get(dir)?.values() ?? [])].map((e) => JSON.stringify(e)).join('\n')
}
