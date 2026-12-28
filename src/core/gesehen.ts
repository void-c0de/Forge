// Welle 74: Welche Chats seit dem letzten Hinsehen fertig wurden (voller Punkt in der Liste, am PC und in der App). Merkt sich nur
// Zeitpunkte, nur auf diesem Geraet (localStorage des Fensters).
const KEY = 'forge.gesehen'
let seit = 0
let m: Record<string, number> | null = null
function laden(): Record<string, number> {
  if (m) return m
  try { const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { seit?: number; m?: Record<string, number> }; m = o.m ?? {}; seit = o.seit ?? 0 } catch { m = {} }
  if (!seit) { seit = Date.now(); speichern() } // erster Start: alles Alte gilt als gesehen
  return m
}
function speichern(): void {
  const e = Object.entries(m ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 200)
  try { localStorage.setItem(KEY, JSON.stringify({ seit, m: Object.fromEntries(e) })) } catch { /* privater Modus */ }
}
export function gesehen(id: string, t = Date.now()): void { laden()[id] = t; speichern() }
export const istNeu = (id: string, ende: number | undefined): boolean => { const x = laden(); return !!ende && ende > (x[id] ?? seit) }
export function gesehenVergessen(): void { m = null; seit = 0 }
