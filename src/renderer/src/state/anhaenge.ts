// Angehaengte und mit „@“ gewaehlte Dateien am Eingabefeld. Sie gehoeren wie Text und Zitate zum Entwurf ihres Chats: Wechsel und
// Neustart verlieren sie nicht (gespeichert in main/entwuerfe.ts). Eigener kleiner Zustand wie state/zitate.ts.
import { useSyncExternalStore } from 'react'
import type { Entwuerfe } from '../../../core/types'
import { merkeEntwurf } from './entwuerfe'
import { getState, ortVon, useStore } from './store'
import { zitatOrt } from './zitate'

/** dateien = volle Pfade; erwaehnt = Name im Text → voller Pfad („@src/a.ts“). */
export interface Anhaenge { dateien: readonly string[]; erwaehnt: Readonly<Record<string, string>> }
/** Hoechstens so viele Dateien pro Nachricht (auch im Hauptprozess, ipc.ts). */
export const MAX_ATTACHMENTS = 8
const LEER: Anhaenge = { dateien: [], erwaehnt: {} }
let alle: Record<string, Anhaenge> = {}
const subs = new Set<() => void>()
const chat = (): string => zitatOrt(getState())

export const anhaengeVon = (id: string = chat()): Anhaenge => alle[id] ?? LEER
export function setzeAnhaenge(teil: Partial<Anhaenge>, id: string = chat()): void {
  const a = { ...anhaengeVon(id), ...teil }
  const leer = !a.dateien.length && !Object.keys(a.erwaehnt).length
  if (leer && !alle[id]) return
  const { [id]: _alt, ...rest } = alle
  alle = leer ? rest : { ...rest, [id]: a }
  merkeEntwurf(id, { dateien: [...a.dateien], erwaehnt: { ...a.erwaehnt }, ...ortVon(id) })
  subs.forEach((f) => f())
}
/** Anhaenge des offenen Chats. */
export function useAnhaenge(): Anhaenge {
  const id = useStore(zitatOrt)
  const lies = (): Anhaenge => alle[id] ?? LEER
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, lies, lies)
}
/** Dateien dazulegen, z. B. von einer Nachricht, die nicht ankam. */
export function haengeAn(dateien: readonly string[], id: string = chat()): void {
  setzeAnhaenge({ dateien: [...new Set([...anhaengeVon(id).dateien, ...dateien])].slice(0, MAX_ATTACHMENTS) }, id)
}
/** Das Startbild bekam eine eigene Zeile in der Leiste: die Dateien gehen mit. nach = null: Chat verworfen. */
export function anhaengeUmziehen(von: string, nach: string | null): void {
  const a = anhaengeVon(von)
  if (a === LEER) return
  setzeAnhaenge(LEER, von)
  if (nach) setzeAnhaenge({ dateien: [...new Set([...anhaengeVon(nach).dateien, ...a.dateien])], erwaehnt: { ...anhaengeVon(nach).erwaehnt, ...a.erwaehnt } }, nach)
}
/** Beim Start: gemerkte Dateien uebernehmen (ohne sie gleich wieder zu speichern). */
export function setzeGemerkteAnhaenge(e: Entwuerfe): void {
  alle = { ...Object.fromEntries(Object.entries(e).flatMap(([id, x]) => (x.dateien?.length || Object.keys(x.erwaehnt ?? {}).length ? [[id, { dateien: x.dateien ?? [], erwaehnt: x.erwaehnt ?? {} }] as const] : []))), ...alle }
  subs.forEach((f) => f())
}
/** Nur Tests. */
export function leereAnhaengeFuerTests(): void { alle = {}; subs.forEach((f) => f()) }
