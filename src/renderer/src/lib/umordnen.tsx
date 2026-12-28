// Leiste links: gleitet, wenn sich die Reihenfolge aendert (lib/gleite-liste.ts), und holt den offenen Chat ins Bild. Gemessen wird nur bei
// einer echten Aenderung, nie beim ersten Zeichnen, nie beim Suchen. React zeichnet dafuer keine Zeile neu, es setzt sie nur um.
import React from 'react'
import { animOn } from './anim'
import { gleiteVon, plaetze, type Plaetze } from './gleite-liste'
import { zeilenSchluessel } from './leiste'

interface Props {
  kasten: React.RefObject<HTMLElement | null>
  /** Reihenfolge als Text: aendert sie sich, wird geglitten */
  folge: string
  /** Suche: Ergebnisse springen einfach */
  still: boolean
  /** Dieser Chat soll zu sehen sein (offener Chat); aendert sich wann, wird er wieder ins Bild geholt */
  offen: string | null
  wann: number
}

/** Misst VOR der Aenderung am Dokument (geht nur mit einem Klassen-Bauteil) und gleitet danach. */
export class Umordnen extends React.Component<Props> {
  private uhr: ReturnType<typeof setTimeout> | undefined

  getSnapshotBeforeUpdate(prev: Props): Plaetze | null {
    const k = this.props.kasten.current
    return k && prev.folge !== this.props.folge && !prev.still && !this.props.still && !document.hidden && animOn() ? plaetze(k) : null
  }
  componentDidMount(): void { this.holen() }
  componentDidUpdate(prev: Props, _s: unknown, vor: Plaetze | null): void {
    if (prev.offen !== this.props.offen || prev.wann !== this.props.wann) this.holen()
    if (vor && this.props.kasten.current) gleiteVon(this.props.kasten.current, vor)
  }
  componentWillUnmount(): void { clearTimeout(this.uhr) }

  /** Den offenen Chat (und als obersten auch sein Projekt) ins Bild holen. Klappt das Projekt gerade erst auf, danach noch einmal. */
  private holen(): void {
    const { kasten, offen } = this.props
    const zeigen = (): void => {
      const z = offen && [...(kasten.current?.querySelectorAll<HTMLElement>('.sb-item[data-k]') ?? [])].find((e) => e.dataset.k === zeilenSchluessel(offen))
      if (!z) return
      const proj = z.closest('.sb-proj')
      if (proj?.querySelector('.sb-item') === z) proj.firstElementChild?.scrollIntoView?.({ block: 'nearest' })
      z.scrollIntoView?.({ block: 'nearest' })
    }
    zeigen()
    clearTimeout(this.uhr)
    if (offen) this.uhr = setTimeout(zeigen, 260)
  }
  render(): null { return null }
}
