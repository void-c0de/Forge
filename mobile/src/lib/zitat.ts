// Welle 74, Zitieren am Handy (docs/design/DESIGN.md „Zitieren“): Zitate am Eingabefeld je Chat, im privaten App-Speicher (Wechsel und Neustart
// verlieren sie nicht). Aufbau der Nachricht: src/core/zitat.ts, Suche der Stelle im Text: src/renderer/src/lib/zitatstelle.ts - beides wie am PC.
import { useSyncExternalStore } from 'react'
import { mitZitaten, ZITATE_MAX, type NachrichtZitate, type Zitat } from '../../../src/core/zitat'
import type { ChatImage } from './types'

const SPEICHER = 'forge.zitate'
const LEER: readonly Zitat[] = []
const lies = (): Record<string, readonly Zitat[]> => { try { return JSON.parse(localStorage.getItem(SPEICHER) ?? '{}') as Record<string, readonly Zitat[]> } catch { return {} } }
let alle = lies()
const subs = new Set<() => void>()
function setze(sid: string, liste: readonly Zitat[]): void {
  const next = { ...alle }
  delete next[sid]
  if (liste.length) next[sid] = liste // zuletzt benutzte Chats stehen hinten
  alle = Object.fromEntries(Object.entries(next).slice(-30))
  try { localStorage.setItem(SPEICHER, JSON.stringify(alle)) } catch { /* Speicher voll: bleibt bis zum Schließen */ }
  subs.forEach((f) => f())
}
export const zitateVon = (sid: string | undefined): readonly Zitat[] => (sid ? alle[sid] : undefined) ?? LEER
export function useZitate(sid: string | undefined): readonly Zitat[] {
  const f = (): readonly Zitat[] => zitateVon(sid)
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, f, f)
}
/** false = Liste voll. */
export function legeZitat(sid: string, z: Zitat): boolean {
  const l = zitateVon(sid)
  if (l.length >= ZITATE_MAX) return false
  setze(sid, [...l, z])
  return true
}
/** Entfernen; liefert den Rueckweg an dieselbe Stelle. */
export function nimmZitatWeg(sid: string, id: string): () => void {
  const l = zitateVon(sid)
  const i = l.findIndex((z) => z.id === id)
  if (i < 0) return () => undefined
  setze(sid, l.filter((z) => z.id !== id))
  return () => { const jetzt = zitateVon(sid); if (!jetzt.some((z) => z.id === id)) setze(sid, [...jetzt.slice(0, i), l[i]!, ...jetzt.slice(i)]) }
}
/** Zitate zurueckholen (Nachricht bearbeiten). */
export function holeZitate(sid: string, liste: readonly Zitat[]): void { if (liste.length) setze(sid, [...liste, ...zitateVon(sid).filter((z) => !liste.some((x) => x.id === z.id))].slice(0, ZITATE_MAX)) }
/** Nachricht zum Senden: Zitate vor den Text, Karten weg. */
export function nimmZitate(sid: string | undefined, eigen: string): { text: string; zitate?: NachrichtZitate } {
  const l = zitateVon(sid)
  if (!sid || !l.length) return { text: eigen }
  setze(sid, [])
  return mitZitaten(l, eigen)
}

/** Zitate dieser Chats loeschen (Chat geloescht, vom PC getrennt). */
export function vergissZitate(ids: readonly string[]): void {
  if (!ids.some((id) => alle[id])) return
  alle = Object.fromEntries(Object.entries(alle).filter(([id]) => !ids.includes(id)))
  try { localStorage.setItem(SPEICHER, JSON.stringify(alle)) } catch { /* bleibt bis zum Schließen */ }
  subs.forEach((f) => f())
}

/** Wartende Nachrichten merkt sich die App nur als Text (der die Zitate schon enthaelt) - die Daten dazu stehen hier. */
const zuText = new Map<string, NachrichtZitate>()
export function merkeZitate(text: string, z: NachrichtZitate): void {
  zuText.set(text, z)
  if (zuText.size > 100) zuText.delete(zuText.keys().next().value!)
}
export const zitateZu = (text: string): NachrichtZitate | undefined => zuText.get(text)
/** Ebenso Bilder und Dateien einer fuer danach eingereihten Nachricht (liegen schon am PC). */
export interface Beigaben { dateien?: string[]; bilder?: ChatImage[] }
const zuBeigaben = new Map<string, Beigaben>()
export function merkeBeigaben(text: string, b: Beigaben): void {
  zuBeigaben.set(text, b)
  if (zuBeigaben.size > 100) zuBeigaben.delete(zuBeigaben.keys().next().value!)
}
export const beigabenZu = (text: string): Beigaben | undefined => zuBeigaben.get(text)

/** Ist gerade Text markiert? Dann wischt keine Seite. */
export const textMarkiert = (): boolean => window.getSelection()?.isCollapsed === false
/** Nur fuer Tests. */
export function ladeZitateNeu(): void { alle = lies(); subs.forEach((f) => f()) }
