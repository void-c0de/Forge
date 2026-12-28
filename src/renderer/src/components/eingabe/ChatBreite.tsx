// Griffe links und rechts am Eingabefeld: Verlauf und Eingabefeld werden zusammen breiter (beide benutzen --col). Erst beim Ueberfahren zu
// sehen, Doppelklick = 720 px, der Wert bleibt gemerkt (settings.ui.panelSizes.composerWidth, wie vor dem Umbau).
import React from 'react'
import { Griff } from '../ui/Griff'
import { PANEL_LIMITS, savePanelSize, setCssPx } from '../../lib/resize'
import { setPanelSize } from '../../state/store'

const MASS = PANEL_LIMITS.composerWidth

export default function ChatBreite({ box }: { box: React.RefObject<HTMLDivElement | null> }): React.JSX.Element {
  const ist = (): number => box.current?.offsetWidth || MASS.def
  /** Platz der Chatspalte ohne den Rand des Eingabefelds */
  const max = (): number => Math.min(MASS.max, (box.current?.closest('.composer')?.parentElement?.clientWidth ?? MASS.max) - 32)
  const merke = (px: number | undefined): void => { savePanelSize(MASS, px ?? MASS.def); setPanelSize('composerWidth', px) }
  const g = {
    name: 'Chat und Eingabefeld', faktor: 2, ist, min: MASS.min, max,
    setze: (px: number) => setCssPx('--col', px),
    norm: () => { setCssPx('--col', null); merke(undefined) },
    zieht: (an: boolean) => { document.documentElement.toggleAttribute('data-zieht', an); if (!an) { const px = ist(); if (px !== MASS.def) merke(px) } }
  }
  return <><Griff {...g} kante="links" className="breite" /><Griff {...g} kante="rechts" className="breite" /></>
}
