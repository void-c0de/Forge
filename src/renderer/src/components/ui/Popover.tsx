// Welle 74: kleine schwebende Flaeche an einem Knopf oder an der Maus - Grundlage fuer Menues, Zahlen-Fenster und Karten.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Portal from './Portal'
import { useLayer, useReturnFocus } from '../../lib/layers'
import { place, type Placement, type Placed, type Box } from '../../lib/place'

export type Anchor = { x: number; y: number } | React.RefObject<HTMLElement | null>

const isPoint = (a: Anchor): a is { x: number; y: number } => 'x' in a
function boxOf(a: Anchor): Box | null {
  if (isPoint(a)) return { left: a.x, right: a.x, top: a.y, bottom: a.y }
  return a.current?.getBoundingClientRect() ?? null
}

export interface PopoverProps {
  anchor: Anchor
  placement?: Placement
  onClose: (viaKey: boolean) => void
  children: React.ReactNode
  className?: string
  role?: string
  label?: string
  gap?: number
  /** Reine Anzeige beim Ueberfahren: keine Ebene (Escape/Klick bleiben beim Rest), kein Mausfang. */
  passive?: boolean
  popRef?: React.RefObject<HTMLDivElement | null>
  onKeyDown?: (e: React.KeyboardEvent) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  /** Aendert sich der Wert, wird neu ausgerichtet (z. B. nach dem Nachladen des Inhalts). */
  watch?: unknown
}

export default function Popover({ anchor, placement, onClose, children, className, role, label, gap, passive, popRef, onKeyDown, onMouseEnter, onMouseLeave, watch }: PopoverProps): React.JSX.Element {
  const own = useRef<HTMLDivElement>(null)
  const ref = popRef ?? own
  const [at, setAt] = useState<Placed | null>(null)
  const where: Placement = placement ?? (isPoint(anchor) ? 'point' : 'bottom-start')
  const px = isPoint(anchor) ? anchor.x : 0
  const py = isPoint(anchor) ? anchor.y : 0
  useLayer((t) => !!ref.current?.contains(t) || (!isPoint(anchor) && !!anchor.current?.contains(t)), onClose, { active: !passive })
  useReturnFocus(!passive, () => (isPoint(anchor) ? null : anchor.current))
  // Mit der Tastatur geoeffnet: gleich darin weitermachen. Fenster mit eigenem Eingabefeld (Notiz, Vorlage, Ordnerwahl) haben den Fokus schon
  useEffect(() => {
    const el = ref.current
    if (role === 'dialog' && !passive && el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined') return
    const run = (): void => {
      const a = boxOf(anchor)
      if (!a) return
      const next = place(a, el.offsetWidth, el.scrollHeight + (el.offsetHeight - el.clientHeight), window.innerWidth, window.innerHeight, where, gap)
      setAt((cur) => (cur && cur.left === next.left && cur.top === next.top && cur.maxHeight === next.maxHeight ? cur : next))
    }
    run()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run)
    ro?.observe(el)
    window.addEventListener('resize', run)
    return () => { ro?.disconnect(); window.removeEventListener('resize', run) }
  }, [px, py, where, gap, watch]) // eslint-disable-line react-hooks/exhaustive-deps
  // An der Maus geoeffnet: sobald darunter gerollt oder das Fenster verlassen wird, passt der Ort nicht mehr
  const point = isPoint(anchor)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!point) return
    const away = (e: Event): void => { if (e.type !== 'scroll' || !(e.target instanceof Node) || !ref.current?.contains(e.target)) closeRef.current(false) }
    document.addEventListener('scroll', away, true)
    window.addEventListener('blur', away)
    window.addEventListener('resize', away)
    return () => { document.removeEventListener('scroll', away, true); window.removeEventListener('blur', away); window.removeEventListener('resize', away) }
  }, [point, ref])
  return (
    <Portal>
      <div ref={ref} className={`pop${className ? ` ${className}` : ''}`} role={role} aria-label={label} tabIndex={role === 'menu' || role === 'dialog' ? -1 : undefined}
        style={at ? { left: at.left, top: at.top, maxHeight: at.maxHeight } : undefined}
        onKeyDown={onKeyDown} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}
        // Klicks im Fenster gehoeren nicht der Zeile darunter (React reicht sie sonst durch das Portal weiter)
        onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={role === 'menu' ? (e) => { e.preventDefault(); e.stopPropagation() } : undefined}>
        {children}
      </div>
    </Portal>
  )
}
