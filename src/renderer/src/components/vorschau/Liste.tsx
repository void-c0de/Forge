// Sprechblase neben dem Pfeil: alle Notizen dieses Chats. Vorlage: noteList in docs/design/quelle/logik.js.
import React, { useState } from 'react'
import { alleErledigt, alleSenden, offeneNotizen, useVorschau, zeigeNotiz } from '../../state/vorschau'
import Popover from '../ui/Popover'
import { Icon } from '../ui/Icon'
import { standText } from './Faden'

export default function Liste({ anker, zu, ort }: { anker: React.RefObject<HTMLElement | null>; zu: () => void; ort: string }): React.JSX.Element {
  const alle = useVorschau((s) => s.notizen)
  const [mitErledigten, setMit] = useState(false)
  const offen = offeneNotizen(alle)
  const erledigt = alle.length - offen.length
  const neu = alle.filter((n) => n.st === 'offen').length
  const liste = mitErledigten ? alle : offen
  return (
    <Popover anchor={anker} placement="bottom-end" onClose={zu} className="info nlist" role="dialog" label="Notizen" watch={`${liste.length}|${neu}`}>
      <h4>Notizen<span className="dim">{offen.length} offen</span></h4>
      {!liste.length && <div className="dim">Keine offenen Notizen.</div>}
      {liste.map((n) => (
        <button key={n.id} type="button" className="nl1" onClick={() => { zu(); zeigeNotiz(n.id) }}>
          <span className={`pin ${n.st}`}>{n.st === 'fertig' || n.st === 'zu' ? <Icon name="check" size={14} /> : n.id}</span>
          <span><span className="nl1-text">{n.text}</span><span className="sub">{n.n} · {n.ort !== ort ? `${n.seite} · ` : ''}{standText(n).split('.')[0]!.split(',')[0]}</span></span>
        </button>
      ))}
      <div className="acts">
        {neu > 0 && <button type="button" className="sbtn" onClick={() => { zu(); alleSenden() }}>{neu > 1 ? `Alle ${neu} an Forge senden` : 'An Forge senden'}</button>}
        {offen.length > 0 && <button type="button" className="sbtn" onClick={() => { zu(); alleErledigt() }}>Alle erledigt</button>}
        {erledigt > 0 && <button type="button" className="sbtn" onClick={() => setMit(!mitErledigten)}>{mitErledigten ? 'Erledigte ausblenden' : `${erledigt} erledigte zeigen`}</button>}
      </div>
    </Popover>
  )
}
