// Zitate in der gesendeten Nachricht (Vorlage: zitBlock in quelle/zitat.js): grau mit duenner Linie links, hoechstens vier Zeilen. Ein Klick
// zeigt alles und springt zur Quelle; darunter Notiz und Bilder.
import React, { useState } from 'react'
import { herkunftFuerDich, type NachrichtZitate, type Zitat } from '../../../../core/zitat'
import { BildGross } from '../schritte/Bilder'
import { bildVon, ZitatBild } from './Blase'
import { zeigeKurz } from './marken'
import { springe } from './sprung'

function Eins({ z }: { z: Zitat }): React.JSX.Element {
  const [alles, setAlles] = useState(false)
  const [gross, setGross] = useState<number | null>(null)
  const hin = (): void => {
    if (window.getSelection()?.isCollapsed === false) return // Text im Zitat markiert
    setAlles((a) => !a)
    if (!alles) void springe(z).then((r) => { if (r) zeigeKurz(r) })
  }
  return (
    <div className="zq">
      <div className={`zq-t${alles ? ' alles' : ''}`} role="button" tabIndex={0} aria-expanded={alles} title={`${herkunftFuerDich(z)}. Klick zeigt alles und springt zur Stelle.`}
        onClick={hin} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hin() } }}>{z.text}</div>
      {z.notiz && <div className="zq-n">{z.notiz}</div>}
      {!!z.bilder?.length && <div className="zq-i">{z.bilder.map((b, i) => <ZitatBild key={b} bild={b} onClick={() => setGross(i)} />)}</div>}
      {gross !== null && <BildGross bilder={(z.bilder ?? []).map(bildVon)} start={gross} onClose={() => setGross(null)} />}
    </div>
  )
}
/** allein = darunter steht kein eigener Text. */
export default function ZitatBlock({ zitate, allein = false }: { zitate: NachrichtZitate; allein?: boolean }): React.JSX.Element {
  return <div className={`zqs${allein ? ' allein' : ''}`}>{zitate.liste.map((z) => <Eins key={z.id} z={z} />)}</div>
}
