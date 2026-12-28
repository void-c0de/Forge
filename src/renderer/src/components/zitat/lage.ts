// Lage der Leiste und der Blase: unter dem Ende der Markierung, ohne Platz darueber, immer im Fenster (Vorlage: setz in quelle/zitat.js).
import { useCallback, useLayoutEffect, useRef } from 'react'
import { raumVon } from '../../lib/zitatstelle'

export interface Kasten { left: number; right: number; top: number; bottom: number }
/** w/h = Groesse der Flaeche, q = sichtbarer Bereich (Verlauf, Datei), a = letzte Zeile der Markierung, oben = ihr Anfang. */
export function lage(w: number, h: number, q: Kasten, a: Kasten, oben: number, vw: number, vh: number): { x: number; y: number } {
  const x = Math.max(8, Math.min(Math.max(q.left + 12, Math.min(a.right - w / 2, q.right - w - 16)), vw - w - 8))
  let y = a.bottom + 8
  if (y + h > vh - 70) y = Math.max(q.top + 8, oben - h - 8)
  return { x, y: Math.max(8, Math.min(y, vh - h - 8)) }
}

/** Element an die Stelle setzen; liefert den Aufruf zum Nachruecken. stelle() = null: ueber dem Anker (Karte am Eingabefeld). */
export function useLage(ref: React.RefObject<HTMLElement | null>, stelle: () => Range | null, anker?: () => Element | null): () => void {
  const f = useRef({ stelle, anker })
  f.current = { stelle, anker }
  const setz = useCallback(() => {
    const e = ref.current
    if (!e) return
    const [w, h] = [e.offsetWidth, e.offsetHeight]
    const r = f.current.stelle()
    const raum = r && raumVon(r)
    if (r && raum) {
      const R = r.getClientRects?.() ?? []
      const [ganz, q] = [r.getBoundingClientRect?.() ?? raum.getBoundingClientRect(), raum.getBoundingClientRect()]
      const a = R[R.length - 1] ?? ganz
      const { x, y } = lage(w, h, q, a, ganz.top, innerWidth, innerHeight)
      e.style.left = `${x}px`
      e.style.top = `${y}px`
      // ganz weggescrollt: unsichtbar, bis die Stelle wieder da ist
      const weg = ganz.bottom < q.top || ganz.top > q.bottom
      e.style.opacity = weg ? '0' : ''
      e.style.pointerEvents = weg ? 'none' : ''
      return
    }
    const k = f.current.anker?.()?.getBoundingClientRect()
    if (!k) return
    e.style.opacity = e.style.pointerEvents = ''
    e.style.left = `${Math.max(8, Math.min(k.left, innerWidth - w - 8))}px`
    e.style.top = `${Math.max(8, k.top - h - 8)}px`
  }, [ref])
  useLayoutEffect(setz)
  useLayoutEffect(() => {
    window.addEventListener('scroll', setz, { capture: true, passive: true })
    window.addEventListener('resize', setz)
    return () => { window.removeEventListener('scroll', setz, true); window.removeEventListener('resize', setz) }
  }, [setz])
  return setz
}
