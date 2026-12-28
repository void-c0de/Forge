// Zu einer zitierten Stelle, die nicht im Verlauf steht: das Fenster mit dem Schritt, Gedanken, der Datei oder dem Unterschied oeffnen und sie zeigen.
import type { Zitat } from '../../../src/core/zitat'
import { finde } from '../../../src/renderer/src/lib/zitatstelle'
import { zeigeBlick } from '../components/ZitatKarten'
import type { Schritt } from '../lib/stuecke'
import { getState } from '../state/store'
import { verlaufVon } from '../state/verlauf'
import { dateiFenster, unterschiedFenster } from './Datei'
import { schrittFenster, schrittName, schritteFenster } from './Schritte'

/** Der Schritt, aus dem zitiert wurde: gleiche Nachricht, dann gleicher Name (am PC heisst er etwas anders, dann zaehlt sein Ziel). */
function schrittZu(z: Zitat): { gruppe: string; s: Schritt } | null {
  const st = getState()
  const m = st.session?.messages ?? []
  const i = m.findIndex((x) => x.role === 'assistant' && x.createdAt === z.stelle?.n)
  const da: { gruppe: string; s: Schritt }[] = []
  for (const g of verlaufVon(st)) if (g.art === 'gruppe') for (const s of g.schritte) if (z.art === 'gedanke' ? s.key === `r${i}` : !!s.call && (i < 0 || !!m[i]!.toolCalls?.some((c) => c.id === s.call!.id))) da.push({ gruppe: g.key, s })
  const ziel = (s: Schritt): string => String(s.call?.arguments?.['path'] ?? s.call?.arguments?.['command'] ?? '')
  return da.find((x) => schrittName(x.s) === z.name) ?? da.find((x) => ziel(x.s) && z.name?.includes(ziel(x.s))) ?? (da.length === 1 || z.art === 'gedanke' ? da[0] ?? null : null)
}
/** false = gibt es nicht mehr (dann springt der Verlauf zur Nachricht). */
export function zeigeStelle(z: Zitat): boolean {
  if (z.art === 'datei' && z.name) dateiFenster(z.name)
  else if (z.art === 'aenderung' && z.name && z.stelle?.lauf) unterschiedFenster(z.stelle.lauf, z.name)
  else {
    const x = schrittZu(z)
    if (!x) return false
    schritteFenster(x.gruppe, false)
    schrittFenster(x.s)
  }
  // Der Inhalt kommt teils erst vom PC
  let n = 0
  const suche = (): void => {
    const kasten = document.querySelector('.fe [data-zitat-raum="fenster"]')
    const r = kasten && finde(z, () => null, kasten)
    if (r) zeigeBlick(r); else if (++n < 6) setTimeout(suche, 350)
  }
  setTimeout(suche, 340)
  return true
}
