// Zur zitierten Stelle springen: Verlauf (auch weit oben, auch in einem zugeklappten Schritt), Datei-Ansicht oder Änderungen.
import type { Zitat } from '../../../../core/zitat'
import { raumVon } from '../../lib/zitatstelle'
import { zeigeDatei } from '../../lib/seitenfenster'
import { getState, springeImChat } from '../../state/store'
import { openChanges } from '../ChangesPanel'
import { sucheStelle, zeileZu } from './marken'

/** Auf etwas im Fenster warten (naechstes Zeichnen, Laden einer Datei), hoechstens ms. */
function warte<T>(f: () => T | null, ms: number): Promise<T | null> {
  return new Promise((fertig) => {
    const jetzt = f()
    if (jetzt) return fertig(jetzt)
    const ende = (x: T | null): void => { clearTimeout(uhr); w.disconnect(); fertig(x) }
    const w = new MutationObserver(() => { const x = f(); if (x) ende(x) })
    const uhr = setTimeout(() => ende(f()), ms)
    w.observe(document.body, { childList: true, subtree: true })
  })
}
/** Liegt die Stelle ganz im sichtbaren Teil ihres Bereichs? */
function zuSehen(r: Range[]): boolean {
  const raum = raumVon(r[0]!)?.getBoundingClientRect()
  const [a, z] = [r[0]!.getBoundingClientRect(), r[r.length - 1]!.getBoundingClientRect()]
  return !!raum && a.top >= raum.top + 8 && z.bottom <= raum.bottom - 8
}
function inDieMitte(r: Range[]): void {
  const raum = raumVon(r[0]!)
  if (!raum || zuSehen(r)) return
  const [q, a] = [raum.getBoundingClientRect(), r[0]!.getBoundingClientRect()]
  raum.scrollTop += a.top - q.top - q.height / 3
}
/** Zugeklappte Schritte der Nachricht, in denen die Stelle stehen kann, einmal aufklappen. */
async function klappeAuf(z: Zitat, mi: number): Promise<Range[] | null> {
  if (!['gedanke', 'schritt', 'datei', 'aenderung'].includes(z.art)) return null
  const zu = [...document.querySelectorAll<HTMLElement>(`.chat [data-mi="${mi}"] .schritt[aria-expanded="false"]`)].filter((s) => {
    const v = s.querySelector('.v')?.textContent?.trim() ?? ''
    if (z.art === 'gedanke') return /^(Nachgedacht|Denkt)/.test(v)
    if (z.art === 'schritt') return `${v} ${s.querySelector('.o')?.textContent?.trim() ?? ''}`.trim() === z.name
    return s.querySelector('[data-file-path]')?.getAttribute('data-file-path') === z.name
  }).slice(0, 5)
  for (const s of zu) {
    s.click()
    const r = await warte(() => sucheStelle(z), 250)
    if (r) return r
    s.click()
  }
  return null
}

/** Hinspringen; liefert die Stelle, wenn sie noch da ist (sonst steht man bei der Nachricht bzw. Datei). */
export async function springe(z: Zitat): Promise<Range[] | null> {
  const da = sucheStelle(z)
  if (da && zuSehen(da)) return da
  const st = z.stelle
  if (st?.n !== undefined) {
    const s = getState().session
    const i = s?.messages.findIndex((m) => m.createdAt === st.n && m.role === (st.rolle ?? m.role)) ?? -1
    if (i < 0) return null
    if (!da) { springeImChat(i, st.n); await warte(() => (getState().jumpTo ? null : zeileZu(st.n!, st.rolle)), 1500) } else springeImChat(null)
  } else if (z.art === 'datei' && z.name) zeigeDatei(z.von ? `${z.name}:${z.von}` : z.name)
  else if (z.art === 'aenderung' && z.name) openChanges(st?.lauf, z.name)
  const r = da ?? await warte(() => sucheStelle(z), st?.n !== undefined ? 60 : 1500) ?? (st?.n !== undefined ? await klappeAuf(z, zeileZu(st.n, st.rolle) ?? -1) : null)
  if (r) inDieMitte(r)
  return r
}
