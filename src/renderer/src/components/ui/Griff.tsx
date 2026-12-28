// Ein Griff fuer alles, was sich ziehen laesst: linke Leiste, Seitenfenster, Eingabefeld (docs/design/DESIGN.md, "Größen ziehen").
// Ziehen, Doppelklick = Standardmass, Pfeiltasten; ganz an den Rand gezogen wird die Flaeche erst blass und klappt beim Loslassen ein.
import React, { useRef } from 'react'

export interface GriffProps {
  /** Name fuer Vorleser und Tooltip, z. B. "Chats" */
  name: string
  /** Kante, an der der Griff sitzt: 'rechts' = Flaeche waechst nach rechts, 'links' = nach links, 'oben' = nach oben */
  kante: 'rechts' | 'links' | 'oben'
  /** 2 = die Flaeche sitzt mittig und waechst nach beiden Seiten: die Kante bleibt trotzdem unter der Maus */
  faktor?: number
  ist: () => number
  min: number
  max: () => number
  /** Darunter klappt die Flaeche beim Loslassen ein. Fehlt = nie. */
  zuUnter?: number
  setze: (px: number) => void
  norm: () => void
  schliess?: () => void
  /** Flaeche, die vor dem Einklappen blass wird */
  flaeche?: () => HTMLElement | null
  /** true beim Greifen, false beim Loslassen (z. B. Uebergaenge abschalten, Groesse speichern) */
  zieht?: (an: boolean) => void
  className?: string
}

export function griffMass(roh: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(Math.max(min, max), roh)))
}

export function Griff({ name, kante, faktor = 1, ist, min, max, zuUnter, setze, norm, schliess, flaeche, zieht, className }: GriffProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const hoch = kante === 'oben'
  const rueck = kante !== 'rechts'
  const pos = (e: PointerEvent | React.PointerEvent): number => (hoch ? e.clientY : e.clientX)
  const start = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const g = e.currentTarget
    try { g.setPointerCapture(e.pointerId) } catch { /* Zeiger schon weg */ }
    const x0 = pos(e)
    const w0 = ist()
    let roh = w0
    zieht?.(true)
    g.classList.add('zieht')
    const move = (v: PointerEvent): void => {
      roh = w0 + (rueck ? x0 - pos(v) : pos(v) - x0) * faktor
      setze(griffMass(roh, min, max()))
      if (zuUnter !== undefined) flaeche?.()?.classList.toggle('gleich-zu', roh < zuUnter)
    }
    const ende = (): void => {
      g.removeEventListener('pointermove', move)
      g.removeEventListener('pointerup', ende)
      g.removeEventListener('pointercancel', ende)
      g.classList.remove('zieht')
      flaeche?.()?.classList.remove('gleich-zu')
      zieht?.(false)
      if (zuUnter !== undefined && roh < zuUnter) schliess?.()
    }
    g.addEventListener('pointermove', move)
    g.addEventListener('pointerup', ende)
    g.addEventListener('pointercancel', ende)
  }
  const taste = (e: React.KeyboardEvent): void => {
    const d = hoch ? { ArrowUp: 24, ArrowDown: -24 }[e.key] : { ArrowLeft: rueck ? 16 : -16, ArrowRight: rueck ? -16 : 16 }[e.key]
    if (!d) return
    e.preventDefault()
    setze(griffMass(ist() + d, min, max()))
    zieht?.(false)
  }
  return (
    <div ref={ref} className={`griff ${kante}${className ? ` ${className}` : ''}`} role="separator" tabIndex={0} aria-orientation={hoch ? 'horizontal' : 'vertical'}
      aria-label={`${hoch ? 'Höhe' : 'Breite'}: ${name}`} title={`${hoch ? 'Höhe' : 'Breite'} ziehen, Doppelklick setzt zurück`} onPointerDown={start} onDoubleClick={norm} onKeyDown={taste} />
  )
}
