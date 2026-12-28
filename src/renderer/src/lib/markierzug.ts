// Text markieren mit der Maus: Die Markierung bleibt in dem Bereich, in dem sie begonnen hat (Verlauf, Datei, Änderungen, Fenster). Ohne das
// springt sie beim Ziehen ueber den Rand auf Leiste, Kopfzeile oder den Chat daneben - es waere fast alles markiert, und Strg C kopierte es.
// Draussen zaehlt der naechste Punkt am Rand des Bereichs. Kostet nichts, solange niemand zieht.
import { WEIT } from './zitatstelle'

interface Stelle { k: Node; o: number }
function stelleBei(x: number, y: number): Stelle | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null }
  const p = d.caretPositionFromPoint?.(x, y)
  if (p) return { k: p.offsetNode, o: p.offset }
  const r = d.caretRangeFromPoint?.(x, y)
  return r ? { k: r.startContainer, o: r.startOffset } : null
}
/** Sichtbarer Teil des Bereichs (er kann laenger sein als der Kasten, der ihn scrollt). */
function sichtbar(raum: Element): { l: number; o: number; r: number; u: number } {
  const b = raum.getBoundingClientRect()
  const f = { l: b.left, o: b.top, r: b.left + raum.clientWidth, u: b.top + raum.clientHeight } // ohne Rollbalken
  for (let e = raum.parentElement; e && e !== document.body; e = e.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(e).overflow)) continue
    const x = e.getBoundingClientRect()
    f.l = Math.max(f.l, x.left); f.o = Math.max(f.o, x.top); f.r = Math.min(f.r, x.right); f.u = Math.min(f.u, x.bottom)
  }
  return f
}

/** Einschalten (einmal fuers ganze Fenster); liefert das Ausschalten. */
export function starteMarkierzug(): () => void {
  let raum: Element | null = null // hier wird gerade markiert
  let draussen = false
  let x = 0, y = 0
  const halte = (): void => {
    const s = window.getSelection()
    if (!draussen || !raum?.isConnected || !s?.anchorNode || !raum.contains(s.anchorNode)) return
    const f = sichtbar(raum)
    for (const d of [2, 10, 20]) { // am Rand liegen die Griffe zum Ziehen der Breite
      const p = stelleBei(Math.min(f.r - d, Math.max(f.l + d, x)), Math.min(f.u - d, Math.max(f.o + d, y)))
      if (!p || !raum.contains(p.k)) continue
      if (s.focusNode !== p.k || s.focusOffset !== p.o) s.setBaseAndExtent(s.anchorNode, s.anchorOffset, p.k, p.o)
      return
    }
  }
  const zieht = (e: MouseEvent): void => {
    if (!raum) return
    if (!(e.buttons & 1)) return ende()
    x = e.clientX; y = e.clientY
    draussen = !(e.target instanceof Node && raum.contains(e.target)) // drinnen macht es der Browser
  }
  // Der Browser setzt die Markierung nach jeder Bewegung und beim Mitrollen selbst - berichtigt wird sie gleich danach, noch vor dem Zeichnen
  const los = (): void => { halte(); ende() }
  const ende = (): void => {
    if (!raum) return
    raum = null
    window.removeEventListener('mousemove', zieht, true)
    window.removeEventListener('mouseup', los, true)
    document.removeEventListener('selectionchange', halte)
  }
  const an = (e: MouseEvent): void => {
    ende()
    if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('textarea, input, [draggable="true"]')) return
    raum = e.target.closest(WEIT)
    draussen = false
    if (!raum) return
    window.addEventListener('mousemove', zieht, true)
    window.addEventListener('mouseup', los, true)
    document.addEventListener('selectionchange', halte)
  }
  window.addEventListener('mousedown', an, true)
  return () => { ende(); window.removeEventListener('mousedown', an, true) }
}
