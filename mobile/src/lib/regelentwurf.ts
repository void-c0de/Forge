// Geaenderte Regeln, die noch nicht beim PC sind (keine Verbindung, dort inzwischen geaendert, App mittendrin beendet): stehen je PC und Ort im
// privaten App-Speicher, bis sie gesichert oder verworfen sind. vor = der Stand am PC, auf dem sie aufbauen.
export interface RegelEntwurf { text: string; vor: string }
const KEY = 'forge.regelentwuerfe'
const lies = (): Record<string, RegelEntwurf> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, RegelEntwurf> } catch { return {} } }
const schreibe = (a: Record<string, RegelEntwurf>): void => { try { if (Object.keys(a).length) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY) } catch { /* privater Modus */ } }
const name = (pc: string, ort: string): string => `${pc}\n${ort}`

export function regelEntwurf(pc: string, ort: string): RegelEntwurf | null {
  const e = lies()[name(pc, ort)]
  return typeof e?.text === 'string' && typeof e.vor === 'string' ? e : null
}
export function merkeRegelEntwurf(pc: string, ort: string, e: RegelEntwurf | null): void {
  const a = lies(), k = name(pc, ort)
  if (!e && !(k in a)) return
  delete a[k]
  if (e) a[k] = e
  schreibe(a)
}
/** Vom PC getrennt: nichts davon bleibt auf dem Handy. */
export function vergissRegelEntwuerfe(pc: string): void {
  schreibe(Object.fromEntries(Object.entries(lies()).filter(([k]) => !k.startsWith(`${pc}\n`))))
}
