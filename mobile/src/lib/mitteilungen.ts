// Mitteilungen: was das Handy melden darf, auch wenn die App zu ist (nur auf diesem Geraet gemerkt).
export interface Mitteilungen { fertig: boolean; frage: boolean }
const KEY = 'forge.mitteilungen'
let m: Mitteilungen | null = null
export function mitteilungen(): Mitteilungen {
  if (m) return m
  try { const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Mitteilungen>; m = { fertig: o.fertig !== false, frage: o.frage !== false } } catch { m = { fertig: true, frage: true } }
  return m
}
export function mitteilungenSetzen(p: Partial<Mitteilungen>): Mitteilungen { m = { ...mitteilungen(), ...p }; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* privater Modus */ } return m }
/** permission = Frage oder Erlaubnis, done/message = fertig bzw. Antwort. */
export const darfMelden = (kind: 'done' | 'permission' | 'message'): boolean => (kind === 'permission' ? mitteilungen().frage : mitteilungen().fertig)
