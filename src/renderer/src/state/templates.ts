// Welle 18 Paket A: kleiner eigener Zustand fuer Vorlagen (getrennt vom grossen Store, damit Pakete sich nicht ins Gehege kommen).
// Quelle der Wahrheit ist <Datenordner>/templates.json im Hauptprozess (templates:list / templates:save).
import { useSyncExternalStore } from 'react'
import type { PromptTemplate } from '../../../core/types'
import { getApi } from './api'
import { toast, errText } from './store'

let list: PromptTemplate[] = []
let loaded = false
let loading: Promise<PromptTemplate[]> | null = null
const subs = new Set<() => void>()
const emit = (): void => subs.forEach((f) => f())

export function useTemplates(): PromptTemplate[] {
  return useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l) } }, () => list, () => list)
}
export const getTemplates = (): PromptTemplate[] => list
/** Nur fuer Tests. */
export function setTemplatesForTests(next: PromptTemplate[]): void { list = next; loaded = true; emit() }

/** Vorlagen laden (einmal; force = neu von der Platte). Ohne Hauptprozess-Funktion: leere Liste. */
export async function loadTemplates(force = false): Promise<PromptTemplate[]> {
  if (loaded && !force) return list
  if (loading) return loading
  const api = getApi().templates
  if (!api) { loaded = true; return list }
  loading = api.list().then((l) => { list = l; loaded = true; emit(); return l }).catch((e) => { toast(`Vorlagen laden fehlgeschlagen: ${errText(e)}`, 'error'); return list }).finally(() => { loading = null })
  return loading
}

/** Ganze Liste speichern; true = gespeichert. Fehler (z. B. Name fehlt) als Meldung. */
export async function saveTemplates(next: Partial<PromptTemplate>[]): Promise<boolean> {
  const api = getApi().templates
  if (!api) { toast('Vorlagen sind im Hauptprozess noch nicht verfügbar.', 'error'); return false }
  try {
    list = await api.save({ templates: next })
    loaded = true
    emit()
    return true
  } catch (e) {
    toast(`Vorlagen speichern fehlgeschlagen: ${errText(e)}`, 'error')
    return false
  }
}

export async function addTemplate(name: string, text: string): Promise<boolean> {
  await loadTemplates()
  return saveTemplates([...list, { name: name.trim(), text }])
}

export async function removeTemplate(id: string): Promise<boolean> {
  await loadTemplates()
  return saveTemplates(list.filter((t) => t.id !== id))
}
