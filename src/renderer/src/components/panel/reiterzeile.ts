// Reiterzeile des Seitenfensters (Seitenfenster.tsx, shell.css .ts): Der gewaehlte Reiter steht immer ganz im Bild, und wo noch Reiter verdeckt sind,
// laeuft die Zeile weich aus. Beim Rollen rechnet hier nichts: Der Browser meldet sich nur, wenn der erste oder letzte Reiter verschwindet oder auftaucht.
import { useEffect } from 'react'

/** Breite des weichen Randes: 56 px, in einer schmalen Zeile ein Fuenftel, und nie so breit, dass er in den gewaehlten Reiter reicht. */
export const randBreite = (sicht: number, reiter: number): number => Math.max(0, Math.min(56, sicht / 5, (sicht - reiter) / 2))
/**
 * Wohin die Zeile rollt, damit der Reiter frei zwischen den Raendern steht; tut er das schon, bleibt sie, wo sie ist. Fehlt zum Anfang oder Ende (ende = weiter rollt es nicht)
 * nur noch ein Stueck Rand und ist dafuer Platz, rollt sie ganz dorthin: sonst waere der letzte Reiter dort fuer ein paar Pixel verblasst.
 */
export function rolleZu(links: number, reiter: number, rollt: number, sicht: number, rand: number, ende: number): number {
  const z = Math.max(Math.min(rollt, links - rand), links + reiter + rand - sicht)
  if (z === rollt) return rollt
  if (z < rand && links + reiter + rand <= sicht) return 0
  return z > ende - rand && links - rand >= ende ? ende : z
}
/** Ab so viel gilt ein Reiter als ganz zu sehen (halbe Pixel bei krummem Zoom sind kein verdeckter Reiter). */
const GANZ = 0.98

/** gewaehlt = offener Reiter (null: Seitenfenster zu); reiter = welche es gerade gibt. */
export function useReiterzeile(ref: React.RefObject<HTMLElement | null>, gewaehlt: string | null, reiter: string): void {
  const da = gewaehlt !== null
  useEffect(() => {
    const z = ref.current
    const an = z?.querySelector<HTMLElement>('[aria-selected="true"]')?.parentElement
    if (!z || !an) return
    const holen = (): void => {
      const rand = randBreite(z.clientWidth, an.offsetWidth)
      z.style.setProperty('--rand', `${rand}px`)
      z.scrollLeft = rolleZu(an.offsetLeft, an.offsetWidth, z.scrollLeft, z.clientWidth, rand, z.scrollWidth - z.clientWidth)
    }
    holen()
    if (typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(holen) // Fenster schmaler gezogen, groessere Schrift
    o.observe(z)
    o.observe(an)
    return () => o.disconnect()
  }, [ref, gewaehlt, reiter])
  useEffect(() => {
    const z = ref.current
    const erster = z?.firstElementChild, letzter = z?.lastElementChild
    if (!z || !erster || !letzter || typeof IntersectionObserver === 'undefined') return
    const o = new IntersectionObserver((m) => { for (const e of m) z.toggleAttribute(e.target === erster ? 'data-links' : 'data-rechts', e.intersectionRatio < GANZ) }, { root: z, threshold: GANZ })
    o.observe(erster)
    o.observe(letzter)
    return () => o.disconnect()
  }, [ref, da, reiter])
}
