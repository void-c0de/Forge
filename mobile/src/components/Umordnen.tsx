// Liste in der App: Zeilen gleiten an ihren neuen Platz, wenn sich die Reihenfolge aendert - dieselbe Bewegung wie am PC
// (src/renderer/src/lib/gleite-liste.ts). In die Liste legen, Zeilen mit data-k und Gruppen mit data-k + data-block kennzeichnen.
import React from 'react'
import { reducedMotion } from '../lib/native'
import { gleiteVon, plaetze, type Plaetze } from '../../../src/renderer/src/lib/gleite-liste'

interface Props { kasten: React.RefObject<HTMLElement | null>; /** Reihenfolge als Text */ folge: string; /** Suche: einfach springen */ still?: boolean }

export class Umordnen extends React.Component<Props> {
  getSnapshotBeforeUpdate(prev: Props): Plaetze | null {
    const k = this.props.kasten.current
    // folge leer = die Liste war noch nicht geladen: kein Gleiten beim ersten Zeichnen
    return k && prev.folge && prev.folge !== this.props.folge && !prev.still && !this.props.still && !document.hidden && !reducedMotion() ? plaetze(k) : null
  }
  componentDidUpdate(_p: Props, _s: unknown, vor: Plaetze | null): void { if (vor && this.props.kasten.current) gleiteVon(this.props.kasten.current, vor) }
  render(): null { return null }
}
