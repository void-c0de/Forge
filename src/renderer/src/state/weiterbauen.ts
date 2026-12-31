// Welle 85, Knopf „Weiterbauen“ (Seite Gedächtnis): ein neuer Chat, an dessen erster Nachricht der gewählte Eintrag als Anhang
// „Gedächtnis: <Titel>“ hängt. Hier steht nur, welcher Eintrag an welchem Entwurf hängt - den Text erzeugt der Hauptprozess beim Senden
// (core/memory/uebersicht.ts gedaechtnisAnhang). Eigener kleiner Zustand wie state/anhaenge.ts; nach einem Neustart ist er weg.
import { useSyncExternalStore } from 'react'
import type { MemoryPoint } from '../../../core/types'
import { neuerChat } from './neuer-chat'
import { getState, leaveViews, useStore } from './store'
import { zitatOrt } from './zitate'

export interface Weiterbau { id: string; titel: string }
let alle: Record<string, Weiterbau> = {}
const subs = new Set<() => void>()

export const weiterbauVon = (ort: string = zitatOrt(getState())): Weiterbau | undefined => alle[ort]
export function setzeWeiterbau(w: Weiterbau | null, ort: string = zitatOrt(getState())): void {
  if (!w && !alle[ort]) return
  const { [ort]: _alt, ...rest } = alle
  alle = w ? { ...rest, [ort]: w } : rest
  subs.forEach((f) => f())
}
/** Eintrag, der an der nächsten Nachricht des offenen Chats hängt. */
export function useWeiterbau(): Weiterbau | undefined {
  const ort = useStore(zitatOrt)
  const lies = (): Weiterbau | undefined => alle[ort]
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, lies, lies)
}

/** Neuer Chat am Ort der Arbeit: im Projektordner des Eintrags, sonst ohne Ordner (dann im selben Arbeitsordner, ohne ein Projekt anzulegen). */
export function weiterbauen(p: Pick<MemoryPoint, 'id' | 'title' | 'project'>): void {
  leaveViews()
  neuerChat(p.project)
  setzeWeiterbau({ id: p.id, titel: p.title })
}
/** Nur Tests. */
export function leereWeiterbauFuerTests(): void { alle = {}; subs.forEach((f) => f()) }
