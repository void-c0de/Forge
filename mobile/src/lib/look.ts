// Aussehen der App: hell, dunkel oder wie das Handy, Signalfarbe, Schriftgroesse. Gilt nur fuer dieses Geraet (der PC hat seine eigene Wahl).
import { useSyncExternalStore } from 'react'
import { leistenFarbe } from './native'

export type Thema = 'system' | 'dunkel' | 'hell'
export type Akzent = 'glut' | 'patina' | 'stahl'
export type Groesse = 'klein' | 'normal' | 'gross' | 'sehrgross'
export interface Look { thema: Thema; akzent: Akzent; groesse: Groesse }

export const THEMEN: [Thema, string, string][] = [['dunkel', 'Dunkel', 'Ruhig für die Augen, spart bei vielen Handys Akku'], ['hell', 'Hell', 'Gut lesbar draußen'], ['system', 'Wie das Handy', 'Wechselt mit der Einstellung von Android']]
export const AKZENTE: [Akzent, string, string][] = [['glut', 'Glut', 'Warmes Orange, wie am PC'], ['patina', 'Patina', 'Ruhiges Grün'], ['stahl', 'Stahl', 'Kühles Blau']]
export const GROESSEN: [Groesse, string, string, number][] = [['klein', 'Klein', 'Mehr Text auf einmal', 0.9], ['normal', 'Normal', 'So, wie Forge gedacht ist', 1], ['gross', 'Groß', 'Etwas leichter zu lesen', 1.15], ['sehrgross', 'Sehr groß', 'Für entspanntes Lesen', 1.3]]

const KEY = 'forge.look'
const STANDARD: Look = { thema: 'dunkel', akzent: 'glut', groesse: 'normal' }
const einer = <T extends string>(v: unknown, erlaubt: readonly (readonly [T, ...unknown[]])[], sonst: T): T => (erlaubt.some((x) => x[0] === v) ? (v as T) : sonst)
/** Gespeicherten Wert lesen (kaputt oder alt = Standard). */
export function lookAus(raw: string | null): Look {
  let o: Partial<Look> = {}
  try { o = (JSON.parse(raw ?? '{}') ?? {}) as Partial<Look> } catch { /* Standard */ }
  return { thema: einer(o.thema, THEMEN, STANDARD.thema), akzent: einer(o.akzent, AKZENTE, STANDARD.akzent), groesse: einer(o.groesse, GROESSEN, STANDARD.groesse) }
}
export const istHell = (t: Thema, systemDunkel: boolean): boolean => t === 'hell' || (t === 'system' && !systemDunkel)

let look: Look = STANDARD
const hoerer = new Set<() => void>()
const frage = (): MediaQueryList | null => { try { return window.matchMedia('(prefers-color-scheme: dark)') } catch { return null } }

function anwenden(): void {
  const el = document.documentElement
  const hell = istHell(look.thema, frage()?.matches ?? true)
  el.dataset['theme'] = hell ? 'light' : 'dark'
  el.dataset['akzent'] = look.akzent
  el.style.setProperty('--fs', String(GROESSEN.find((g) => g[0] === look.groesse)?.[3] ?? 1))
  // Farben der Leisten von Android folgen dem Boden (oben) und der grossen Flaeche (unten)
  const cs = getComputedStyle(el)
  void leistenFarbe(cs.getPropertyValue('--grund').trim(), cs.getPropertyValue('--bg').trim(), hell)
}
export function lookStart(): void {
  try { look = lookAus(localStorage.getItem(KEY)) } catch { look = STANDARD }
  anwenden()
  frage()?.addEventListener?.('change', () => { if (look.thema === 'system') anwenden() })
}
export function lookSetzen(p: Partial<Look>): void {
  look = { ...look, ...p }
  try { localStorage.setItem(KEY, JSON.stringify(look)) } catch { /* privater Modus */ }
  anwenden()
  hoerer.forEach((f) => f())
}
export function useLook(): Look { return useSyncExternalStore((l) => { hoerer.add(l); return () => { hoerer.delete(l) } }, () => look, () => look) }
