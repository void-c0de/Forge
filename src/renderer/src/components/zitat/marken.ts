// Welche Stellen sind gerade markiert, und wo stehen sie im Fenster? Hoert nur mit, solange es Zitate am Eingabefeld gibt (oder die Blase
// offen ist); nach neuem Zeichnen (Antwort waechst, Schritt auf/zu, anderer Chat) werden verlorene Stellen neu gesucht.
import type { Zitat } from '../../../../core/zitat'
import { finde, male, steht } from '../../lib/zitatstelle'
import { getState } from '../../state/store'
import { onZitate, zitateVon } from '../../state/zitate'

/** Nummer der Zeile im Verlauf (data-mi), in der die Nachricht steht - Schrittgruppen fassen mehrere zusammen. null = nicht geladen. */
export function zeileZu(n: number, rolle?: string): number | null {
  const i = getState().session?.messages.findIndex((m) => m.createdAt === n && (!rolle || m.role === rolle)) ?? -1
  if (i < 0) return null
  let best: number | null = null
  for (const z of document.querySelectorAll<HTMLElement>('.chat [data-mi]')) { const mi = Number(z.dataset.mi); if (mi <= i) best = mi; else break }
  return best
}
export const sucheStelle = (z: Zitat): Range[] | null => finde(z, zeileZu)

const orte = new Map<string, Range[]>()
let offen: { zitat: Zitat; bereich: Range[]; neu: () => void } | null = null
let waechter: MutationObserver | null = null
let uhr: ReturnType<typeof setTimeout> | null = null
let gemalt: Range[] = []

function pruefe(): void {
  uhr = null
  const liste = zitateVon()
  for (const id of orte.keys()) if (!liste.some((z) => z.id === id)) orte.delete(id)
  for (const z of liste) {
    if (steht(orte.get(z.id), z.stelle)) continue
    const r = sucheStelle(z)
    if (r) orte.set(z.id, r)
    else orte.delete(z.id)
  }
  if (offen && !steht(offen.bereich, offen.zitat.stelle)) { const r = sucheStelle(offen.zitat); if (r) offen.bereich = r }
  const neu = [...liste.filter((z) => z.id !== offen?.zitat.id).flatMap((z) => orte.get(z.id) ?? []), ...(offen?.bereich.filter((r) => r.startContainer.isConnected) ?? [])]
  if (neu.length !== gemalt.length || neu.some((r, i) => r !== gemalt[i])) { gemalt = neu; male('zitat', neu) }
  offen?.neu()
  // Nur mithoeren, solange es etwas zu halten gibt
  const noetig = liste.length > 0 || !!offen
  if (noetig && !waechter && typeof MutationObserver === 'function') {
    waechter = new MutationObserver(() => { uhr ??= setTimeout(pruefe, 150) })
    waechter.observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true })
  } else if (!noetig && waechter) { waechter.disconnect(); waechter = null }
}
/** Sofort neu malen (Zitat dazu/weg, Blase auf/zu, Chat gewechselt). */
export function maleZitate(): void { if (uhr) clearTimeout(uhr); pruefe() }
/** Stelle der offenen Blase mitmarkieren; neu() = ihre Lage kann sich geaendert haben. */
export function setzeOffen(o: { zitat: Zitat; bereich: Range[]; neu: () => void } | null): void { offen = o; maleZitate() }
export const offeneStelle = (): Range[] => offen?.bereich ?? []
export function starteMarken(): () => void {
  const ab = onZitate(maleZitate)
  maleZitate()
  return () => { ab(); if (uhr) clearTimeout(uhr); uhr = null; waechter?.disconnect(); waechter = null; orte.clear(); gemalt = []; male('zitat', []) }
}
/** Nur fuer Tests: hoert gerade jemand mit? */
export const hoertMit = (): boolean => waechter !== null

let blick: ReturnType<typeof setTimeout> | null = null
/** Stelle kurz zeigen (Sprung aus einer gesendeten Nachricht). */
export function zeigeKurz(r: Range[]): void {
  male('zitat-blick', r)
  if (blick) clearTimeout(blick)
  blick = setTimeout(() => male('zitat-blick', []), 2200)
}
