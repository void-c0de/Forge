// Angefangener Text je Chat: bleibt beim Wechseln und nach einem Neustart der App stehen (nur auf diesem Handy).
const KEY = 'forge.entwuerfe'
const MAX = 40
let alle: Record<string, string> | null = null
const hoerer = new Map<string, (text: string) => void>()

function laden(): Record<string, string> {
  if (alle) return alle
  try { const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>; alle = Object.fromEntries(Object.entries(o).filter((x): x is [string, string] => typeof x[1] === 'string')) } catch { alle = {} }
  return alle
}
export const draftOf = (id: string): string => laden()[id] ?? ''
let uhr: ReturnType<typeof setTimeout> | undefined
export function setDraft(id: string, text: string): void {
  const a = laden()
  delete a[id]
  if (text) a[id] = text
  for (const k of Object.keys(a).slice(0, Math.max(0, Object.keys(a).length - MAX))) delete a[k]
  clearTimeout(uhr)
  uhr = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(a)) } catch { /* privater Modus */ } }, 400)
}
/** Text von anderer Stelle ins Eingabefeld dieses Chats (offenes Feld erfaehrt es sofort). */
export function appendDraft(id: string, text: string): void {
  const vor = draftOf(id)
  const neu = vor.trim() ? `${vor.replace(/\s*$/, '')}\n\n${text}` : text
  setDraft(id, neu)
  hoerer.get(id)?.(neu)
}
export function onDraft(id: string, f: (text: string) => void): () => void { hoerer.set(id, f); return () => { if (hoerer.get(id) === f) hoerer.delete(id) } }
