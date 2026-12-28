// Leisten gleiten lassen, ohne den Chat in jedem Bild neu umzubrechen: Der neue Platz gilt sofort (EIN Umbruch), danach schieben sich
// Kopf und Chat per transform von der alten an die neue Stelle. Leiste und Seitenfenster selbst gleiten per CSS (translate).
import React from 'react'
import { animOn } from './anim'
import { setCssPx } from './resize'

export const GLEITEN = { duration: 220, easing: 'cubic-bezier(.3, .7, .3, 1)' } as const

interface Mass { links: number; rechts: number; mitte: number }
interface Props {
  /** aendert sich der Wert, wird geglitten (Leiste zu/auf, Seitenfenster zu/auf) */
  stand: string
  /** Platz, den das Seitenfenster neben dem Chat bekommt (0 = keiner) */
  panW: number
}

function messen(): Mass | null {
  const l = document.querySelector('.hd > .door')?.getBoundingClientRect()
  const r = document.querySelector('.hd > .door.r')?.getBoundingClientRect()
  const m = document.querySelector('.main')?.getBoundingClientRect()
  return l && r && m ? { links: l.left, rechts: r.right, mitte: m.left + m.width / 2 } : null
}
function schieben(sel: string, dx: number): void {
  if (Math.abs(dx) < 1) return
  for (const el of document.querySelectorAll<HTMLElement>(sel)) el.animate?.([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], GLEITEN)
}

/** Misst VOR der Aenderung am Dokument (geht nur mit einem Klassen-Bauteil) und gleitet danach. */
export class Gleiten extends React.Component<Props> {
  componentDidMount(): void { setCssPx('--pan-w', this.props.panW) }
  getSnapshotBeforeUpdate(prev: Props): Mass | null {
    return prev.stand !== this.props.stand && animOn() && !document.documentElement.hasAttribute('data-zieht') ? messen() : null
  }
  componentDidUpdate(prev: Props, _s: unknown, vorher: Mass | null): void {
    if (prev.panW !== this.props.panW) setCssPx('--pan-w', this.props.panW)
    if (!vorher) return
    const n = messen()
    if (!n) return
    schieben('.hd > .door:not(.r), .top-l', vorher.links - n.links)
    schieben('.hd > .door.r, .top-r', vorher.rechts - n.rechts)
    schieben('.main-chat', vorher.mitte - n.mitte)
  }
  render(): null { return null }
}
