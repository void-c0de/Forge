// Zitate am Eingabefeld (Vorlage: zitKarten in quelle/zitat.js): je Zitat eine Karte ueber dem Text. Anklicken springt zur Stelle und oeffnet
// die Blase zum Ändern, das Kreuz entfernt (mit „Rückgängig“).
import React from 'react'
import { zitatZeile } from '../../../../core/zitat'
import { nimmZitatWeg, useZitate } from '../../state/zitate'
import { Icon } from '../ui/Icon'
import { ZitatBild } from './Blase'
import { zitatAnsehen } from './Zitieren'

export default function Zitatkarten(): React.JSX.Element | null {
  const liste = useZitate()
  if (!liste.length) return null
  return (
    <div className="zks" role="list" aria-label="Zitate dieser Nachricht">
      {liste.map((z) => (
        <div key={z.id} className="zk" role="listitem" data-zitat={z.id}>
          <button type="button" className="zk-a" aria-label={`Zitat ansehen: ${zitatZeile(z, 60)}`} title="Zur Stelle springen und ändern" onClick={() => zitatAnsehen(z)}>
            <Icon name="zit" size={15} />
            <span className="zk-t">{zitatZeile(z)}</span>
            {(z.notiz || z.bilder?.length) && <span className="zk-n">{z.notiz}{z.bilder?.map((b) => <ZitatBild key={b} bild={b} />)}</span>}
          </button>
          <button type="button" className="zk-x" aria-label="Zitat entfernen" title="Zitat entfernen" onClick={() => nimmZitatWeg(z.id)}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  )
}
