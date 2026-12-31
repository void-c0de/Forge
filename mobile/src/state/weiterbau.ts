// Welle 85, Knopf „Weiterbauen“ (Gedächtnis): an der ersten Nachricht des neuen Chats hängt der gewählte Eintrag. Hier steht nur, welcher
// Eintrag an welchem Chat hängt - den Text legt der PC beim Senden bei (Feld gedaechtnisEintrag). Ein älterer PC überliest das Feld.
import { useSyncExternalStore } from 'react'

export interface Weiterbau { id: string; titel: string }
let alle: Record<string, Weiterbau> = {}
const subs = new Set<() => void>()

export const weiterbauVon = (chat: string): Weiterbau | undefined => alle[chat]
export function setzeWeiterbau(chat: string, w: Weiterbau | null): void {
  if (!w && !alle[chat]) return
  const { [chat]: _alt, ...rest } = alle
  alle = w ? { ...rest, [chat]: w } : rest
  subs.forEach((f) => f())
}
export function useWeiterbau(chat: string): Weiterbau | undefined {
  const lies = (): Weiterbau | undefined => alle[chat]
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, lies, lies)
}
