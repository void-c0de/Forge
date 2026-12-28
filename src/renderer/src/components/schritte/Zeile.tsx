// Welle 74: eine Schritt-Zeile (docs/design/DESIGN.md, "Schritt-Zeilen: Verben"; Vorlage: step/liveStep in quelle/logik.js).
// Symbol, Verb, Ziel, Ergebnis rechts, Pfeil. Jede Zeile laesst sich aufklappen - das steckt hier, nicht in der einzelnen Schritt-Art.
import React, { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '../ui/Icon'
import { Ergebnis } from '../ui/Zahl'
import { BildLeiste, type Bild } from './Bilder'
import { useSekunden } from '../../lib/takt'
import { dauer } from './sicht'

export interface ZeileProps {
  symbol: IconName
  verb: string
  ziel?: React.ReactNode
  /** Pfad, Befehl, Muster: 13 px */
  klein?: boolean
  ergebnis?: string
  ton?: 'gut' | 'schlecht'
  bilder?: Bild[]
  /** Schritt laeuft: Symbol in Signalfarbe, Gegenwart, Laufzeit ab 3 Sekunden. seit = Startzeit. */
  laeuft?: boolean
  seit?: number
  /** Name der Stelle fuer die Ergebniszahlen (gleicher Wert steht still, siehe ui/Zahl.tsx). */
  merken?: string
  /** Der Schritt wurde gerade eben fertig: der Haken zeichnet sich. */
  frisch?: boolean
  datei?: string
  laufId?: string
  titel?: string
  /** Inhalt erst beim Aufklappen bauen. */
  children: () => React.ReactNode
  offen?: boolean
  kennung?: string
  /** Auf/zu von aussen gefuehrt (Pruefbericht: der Zustand ist gemerkt). */
  auf?: boolean
  onAuf?: (auf: boolean) => void
}

/** Laufzeit ab 3 Sekunden, jede Sekunde neu (gemeinsamer Takt, steht still, solange das Fenster nicht zu sehen ist). */
function Laufzeit({ seit }: { seit?: number }): React.JSX.Element | null {
  const [start] = useState(() => seit ?? Date.now())
  useSekunden()
  const s = Math.floor((Date.now() - (seit ?? start)) / 1000)
  return s >= 3 ? <>{dauer(s * 1000).replace(',0 ', ' ')}</> : null
}

export function Zeile({ symbol, verb, ziel, klein, ergebnis, ton, bilder, laeuft, seit, merken, frisch, datei, laufId, titel, children, offen, kennung, auf: vonAussen, onAuf }: ZeileProps): React.JSX.Element {
  const [eigen, setEigen] = useState(!!offen)
  const auf = vonAussen ?? eigen
  const inhalt = useRef<HTMLDivElement>(null)
  const geklickt = useRef(false)
  useEffect(() => { if (auf && geklickt.current) inhalt.current?.scrollIntoView?.({ block: 'nearest' }) }, [auf])
  const mitBildern = !!bilder?.length && !laeuft
  return (
    <>
      <button type="button" className={`schritt${laeuft ? ' now' : ''}`} aria-expanded={auf} data-schritt={kennung} title={titel}
        onClick={() => { geklickt.current = true; if (onAuf) onAuf(!auf); else setEigen(!auf) }}>
        <Icon name={symbol} className={frisch && ton === 'gut' && symbol === 'check' ? 'zeichnet' : undefined} />
        <span className="v">{verb}</span>
        <span className={`o${klein ? ' m' : ''}`} data-file-path={datei} data-run-id={laufId}>{ziel}</span>
        <span className={`r${mitBildern ? ' im' : ''}${ton === 'gut' ? ' good' : ton === 'schlecht' ? ' err' : ''}`}>
          {laeuft ? <Laufzeit seit={seit} /> : ergebnis ? <Ergebnis text={ergebnis} merken={merken} /> : null}
          {mitBildern && <BildLeiste bilder={bilder!} merken={merken} />}
        </span>
        <span className="cv"><Icon name="down" size={14} /></span>
      </button>
      {auf && <div className="det" ref={inhalt}>{children()}</div>}
    </>
  )
}
