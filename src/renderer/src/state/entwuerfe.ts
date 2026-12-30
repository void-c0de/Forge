// Angefangene Nachrichten je Chat ueber den Neustart retten (main/entwuerfe.ts). Geschrieben wird erst nach einer Pause und beim Schliessen -
// Tippen kostet dadurch nichts. Ohne Abhaengigkeit zum Store, damit beide Seiten (Text im Store, Zitate in state/zitate.ts) ihn nutzen.
import type { Entwuerfe, Entwurf } from '../../../core/types'
import { getApi } from './api'

const PAUSE_MS = 1000
const stand: Entwuerfe = {}
const offen = new Set<string>()
let uhr: ReturnType<typeof setTimeout> | null = null

function schreibe(): void {
  if (uhr) clearTimeout(uhr)
  uhr = null
  const api = (() => { try { return getApi().drafts } catch { return undefined } })()
  for (const id of offen) void api?.save({ id, ...stand[id] }).catch(() => undefined)
  offen.clear()
}
// Beim Schliessen sofort. Das Eingabefeld meldet sein Letztes auch erst dann (nach diesem Aufruf): Ab da wird nicht mehr gewartet.
let schliesst = false
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { schliesst = true; schreibe() })
  window.addEventListener('pageshow', () => { schliesst = false })
}

/** Teil eines Entwurfs merken (Text, Zitate, Ort und Ordner); der Rest bleibt. */
export function merkeEntwurf(id: string, teil: Entwurf): void {
  stand[id] = { ...stand[id], ...teil }
  offen.add(id)
  if (schliesst) schreibe()
  else uhr ??= setTimeout(schreibe, PAUSE_MS)
}
/** Chat aus dem Papierkorb zurueck: sein angefangener Text usw. - null, wenn es keinen gibt oder dieses Fenster ihn noch kennt. */
export async function holeEntwurf(id: string): Promise<Entwurf | null> {
  if (stand[id]) return null
  try {
    const e = (await getApi().drafts?.load())?.[id]
    return e ? (stand[id] ??= e) : null
  } catch { return null }
}
/** Beim Start: gespeicherte Entwuerfe holen. */
export async function holeEntwuerfe(): Promise<Entwuerfe> {
  try {
    const da = (await getApi().drafts?.load()) ?? {}
    for (const [id, e] of Object.entries(da)) stand[id] = { ...e, ...stand[id] }
    return da
  } catch { return {} }
}
