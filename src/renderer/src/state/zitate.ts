// Zitate am Eingabefeld (docs/design/DESIGN.md „Zitieren“): Sie gehoeren wie der getippte Text zum Entwurf ihres Chats - Wechsel und
// Neustart verlieren sie nicht. Eigener kleiner Zustand, damit sich der grosse Store nicht aendert.
import { useSyncExternalStore } from 'react'
import { alsEntwurf, mitZitaten, zitateGueltig, eigenerText, ZITATE_MAX, type NachrichtZitate, type Zitat } from '../../../core/zitat'
import type { Entwuerfe } from '../../../core/types'
import { emojifyOutsideCode } from '../../../core/emoji'
import { extractMentions } from '../lib/commands'
import { merkeEntwurf } from './entwuerfe'
import { haengeAn } from './anhaenge'
import { getState, insertIntoComposer, ortVon, setDraft, toast, useStore } from './store'

/** Startbild, bevor es einen neuen Chat in der Leiste gibt (wie im Eingabefeld). */
export const NEUER_CHAT = 'neu'
const LEER: readonly Zitat[] = []
let alle: Record<string, readonly Zitat[]> = {}
const subs = new Set<() => void>()
type Ort = Pick<ReturnType<typeof getState>, 'session' | 'entwurf'>
/** Offener Chat bzw. neuer Chat, den es noch nicht gibt (derselbe Schluessel wie beim getippten Text). */
export const zitatOrt = (s: Ort): string => s.session?.id ?? s.entwurf ?? NEUER_CHAT
const chat = (): string => zitatOrt(getState())

function setze(id: string, liste: readonly Zitat[]): void {
  const next = { ...alle }
  if (liste.length) next[id] = liste
  else delete next[id]
  alle = next
  if (blase?.id === id && liste.some((x) => x.id === blase!.z.id && x !== blase!.vorher)) blase = null // uebernommen
  sichere(id)
  subs.forEach((f) => f())
}
/** Offene Blase mit angefangener Notiz: Sie zeigt noch keine Karte, steht aber schon im Entwurf - ein Neustart oder Absturz verliert sie nicht. */
let blase: { id: string; z: Zitat; vorher?: Zitat } | null = null
function sichere(id: string): void {
  const l = alle[id] ?? LEER
  const b = blase?.id === id ? blase.z : null
  merkeEntwurf(id, { zitate: !b ? [...l] : l.some((x) => x.id === b.id) ? l.map((x) => (x.id === b.id ? b : x)) : [...l, b].slice(0, ZITATE_MAX), ...ortVon(id) })
}
/** Stand der offenen Blase merken; null = geschlossen oder nichts Neues darin. */
export function merkeBlase(id: string, z: Zitat | null): void {
  if (!z && blase?.id !== id) return
  blase = z ? { id, z, vorher: alle[id]?.find((x) => x.id === z.id) } : null
  sichere(id)
}
export const zitateVon = (id: string = chat()): readonly Zitat[] => alle[id] ?? LEER
/** Zitate des offenen Chats. */
export function useZitate(): readonly Zitat[] {
  const id = useStore(zitatOrt)
  const lies = (): readonly Zitat[] => alle[id] ?? LEER
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, lies, lies)
}
/** Bei jeder Aenderung (Markierung im Verlauf neu malen). */
export function onZitate(f: () => void): () => void { subs.add(f); return () => { subs.delete(f) } }

/** Zitat anhaengen bzw. das geaenderte an seiner Stelle ersetzen. false = Liste voll. */
export function legeZitat(z: Zitat, id: string = chat()): boolean {
  const l = zitateVon(id)
  if (l.some((x) => x.id === z.id)) { setze(id, l.map((x) => (x.id === z.id ? z : x))); return true }
  if (l.length >= ZITATE_MAX) { toast(`Höchstens ${ZITATE_MAX} Zitate pro Nachricht.`, 'error'); return false }
  setze(id, [...l, z])
  return true
}
/** Entfernen, mit „Rückgängig“ an derselben Stelle der Reihe. */
export function nimmZitatWeg(zid: string): void {
  const id = chat()
  const l = zitateVon(id)
  const i = l.findIndex((x) => x.id === zid)
  if (i < 0) return
  const z = l[i]!
  setze(id, l.filter((x) => x.id !== zid))
  toast('Zitat entfernt', 'info', { ms: 6000, key: 'zitat-weg', action: { label: 'Rückgängig', run: () => { const jetzt = zitateVon(id); if (!jetzt.some((x) => x.id === zid)) setze(id, [...jetzt.slice(0, i), z, ...jetzt.slice(i)]) } } })
}
/** Zitate vor die schon vorhandenen zurueckholen (Senden rueckgaengig, Nachricht ändern, Start fehlgeschlagen). */
export function holeZitateZurueck(id: string, liste: readonly Zitat[]): void {
  if (!liste.length) return
  const l = zitateVon(id)
  setze(id, [...liste, ...l.filter((x) => !liste.some((y) => y.id === x.id))].slice(0, ZITATE_MAX))
}
/** Text einer Nachricht samt Zitaten zurueck ans Eingabefeld IHRES Chats: Zitate als Karten, der eigene Text ins Feld, Dateien als Anhaenge. Ist
 *  inzwischen ein anderer Chat offen, wartet der Text dort als Entwurf. */
export function zurueckInsFeld(id: string, text: string, zitate: NachrichtZitate | undefined, dateien: readonly string[] = []): void {
  if (zitateGueltig(text, zitate)) holeZitateZurueck(id, alsEntwurf(zitate))
  const eigen = eigenerText(text, zitate)
  if (id === chat()) { if (eigen || dateien.length) insertIntoComposer(eigen, { dateien: [...dateien] }) }
  else {
    if (eigen) setDraft(id, [getState().drafts[id], eigen].filter(Boolean).join('\n\n'))
    if (dateien.length) haengeAn(dateien, id)
  }
}

/** Das Startbild bekam eine eigene Zeile in der Leiste: Zitate gehen mit. nach = null: Chat verworfen. */
export function zitateUmziehen(von: string, nach: string | null): void {
  const l = zitateVon(von)
  if (!l.length) return
  setze(von, [])
  if (nach) setze(nach, [...zitateVon(nach), ...l])
}

export interface Fertig { text: string; zitate?: NachrichtZitate; dateien: string[]; liste: readonly Zitat[] }
/** Nachricht zum Senden: Zitate dieses Chats vor den Text setzen und vom Eingabefeld nehmen. dateien = in den Notizen mit @ genannte. */
export function nimmZitate(eigen: string): Fertig {
  const id = chat()
  const liste = zitateVon(id)
  if (!liste.length) return { text: eigen, dateien: [], liste }
  setze(id, [])
  const dateien = liste.flatMap((z) => { const da = extractMentions(z.notiz ?? ''); return Object.entries(z.dateien ?? {}).filter(([p]) => da.includes(p) || z.notiz?.includes(`„${p}“`)).map(([, abs]) => abs) })
  return { ...mitZitaten(liste.map((z) => (z.notiz ? { ...z, notiz: emojifyOutsideCode(z.notiz) } : z)), eigen), dateien: [...new Set(dateien)], liste }
}
export const zitatBilder = (liste: readonly Zitat[]): string[] => [...new Set(liste.flatMap((z) => z.bilder ?? []))]

/** Beim Start: gemerkte Zitate uebernehmen (ohne sie gleich wieder zu speichern). */
export function setzeEntwuerfe(e: Entwuerfe): void {
  alle = { ...Object.fromEntries(Object.entries(e).flatMap(([id, x]) => (x.zitate?.length ? [[id, x.zitate] as const] : []))), ...alle }
  subs.forEach((f) => f())
}
/** Nur fuer Tests. */
export function leereZitateFuerTests(): void { alle = {}; blase = null; subs.forEach((f) => f()) }
