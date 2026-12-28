// Welle 74: von Forge still gemerkte Pruefbefehle je Projekt (Hauptprozess: main/pruefbefehl.ts). Geladen wird beim ersten Zeigen, nach einem
// Lauf, der sich einen gemerkt hat, und nach eigenen Aenderungen - kein Nachfragen im Takt.
import { useEffect, useSyncExternalStore } from 'react'
import type { GemerkterPruefbefehl } from '../../../core/verify/gemerkt'
import { getApi } from './api'
import { errText, toast } from './store'

let liste: readonly GemerkterPruefbefehl[] = []
let geladen = false
const hoerer = new Set<() => void>()

export async function ladeGemerkteBefehle(): Promise<void> {
  geladen = true
  try { liste = (await getApi().verify.remembered?.()) ?? [] } catch { return /* aelterer Hauptprozess */ }
  hoerer.forEach((f) => f())
}
export function useGemerkteBefehle(): readonly GemerkterPruefbefehl[] {
  useEffect(() => { if (!geladen) void ladeGemerkteBefehle() }, [])
  return useSyncExternalStore((f) => { hoerer.add(f); return () => hoerer.delete(f) }, () => liste, () => liste)
}
/** Vergessen, mit „Rückgängig“. */
export async function vergissPruefbefehl(cwd: string, befehl: string): Promise<void> {
  try { await getApi().verify.set({ cwd, forget: true }) } catch (e) { toast(`Vergessen fehlgeschlagen: ${errText(e)}`, 'error'); return }
  await ladeGemerkteBefehle()
  toast(`Vergessen: ${befehl} prüft dieses Projekt nicht mehr`, 'info', { ms: 10_000, action: { label: 'Rückgängig', run: () => { void getApi().verify.set({ cwd, remember: befehl }).then(ladeGemerkteBefehle).catch((e) => toast(`Zurückholen fehlgeschlagen: ${errText(e)}`, 'error')) } } })
}
