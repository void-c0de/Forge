// Pruefbefehle, die Forge sich je Projekt still gemerkt hat (am PC: core/verify/gemerkt.ts). Geladen beim ersten Zeigen und nach Aenderungen.
import { useEffect, useSyncExternalStore } from 'react'
import { samePath } from '../lib/format'
import { CH } from '../lib/types'
import { call, getClient } from './store'
import { klartext } from './taten'
import { melde } from './ui'

export interface Pruefbefehl { cwd: string; command: string; at: number }
let liste: readonly Pruefbefehl[] | null = null
let pc: unknown = null // von welcher Verbindung: nach einem Wechsel des PCs gilt die alte Liste nicht
const hoerer = new Set<() => void>()
const setze = (l: readonly Pruefbefehl[] | null): void => { liste = l; pc = getClient(); hoerer.forEach((f) => f()) }

export async function ladePruefbefehle(): Promise<void> { try { const l = await call<Pruefbefehl[]>(CH.VERIFY_REMEMBERED); setze(Array.isArray(l) ? l : []) } catch { /* aelterer PC */ } }
/** null = noch nicht geladen. an = jetzt holen (Seite zu sehen, PC da). */
export function usePruefbefehle(an = true): readonly Pruefbefehl[] | null {
  useEffect(() => { if (an) void ladePruefbefehle() }, [an])
  const jetzt = (): readonly Pruefbefehl[] | null => (pc === getClient() ? liste : null)
  return useSyncExternalStore((f) => { hoerer.add(f); return () => { hoerer.delete(f) } }, jetzt, jetzt)
}
export const pruefbefehlVon = (l: readonly Pruefbefehl[] | null, cwd: string): string | undefined => l?.find((x) => samePath(x.cwd, cwd))?.command

export async function pruefbefehlAendern(cwd: string, befehl: string): Promise<boolean> {
  try { await call(CH.VERIFY_SET, { cwd, merken: befehl }) } catch (e) { melde(klartext(e)); return false }
  await ladePruefbefehle()
  return true
}
export async function pruefbefehlVergessen(cwd: string, befehl: string): Promise<boolean> {
  try { await call(CH.VERIFY_SET, { cwd, forget: true }) } catch (e) { melde(klartext(e)); return false }
  await ladePruefbefehle()
  melde('Vergessen', 'Rückgängig', () => void pruefbefehlAendern(cwd, befehl))
  return true
}
