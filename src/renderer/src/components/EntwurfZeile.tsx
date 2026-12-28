// Neuer Chat, in dem noch nichts abgeschickt wurde: steht wie jeder andere Chat in der Leiste. Klick oeffnet ihn (samt getipptem Text),
// Entf bzw. Rechtsklick nimmt ihn wieder weg. Umbenennen, Exportieren usw. gibt es erst, wenn etwas drinsteht.
import React, { useRef, useState } from 'react'
import { leaveViews } from '../state/store'
import { entwurfWeg, oeffneEntwurf } from '../state/neuer-chat'
import { loescheMitTaste } from '../lib/fokus'
import { Icon } from './ui/Icon'
import Menu from './ui/Menu'
import { contextMenuHandlers } from './ui/ContextMenu'
import type { Anchor } from './ui/Popover'

function EntwurfZeile({ id, active, wo }: { id: string; active: boolean; /** Name des Projekts, '' = ohne */ wo: string }): React.JSX.Element {
  const [menu, setMenu] = useState<{ anchor: Anchor; viaKey: boolean } | null>(null)
  const mehr = useRef<HTMLButtonElement>(null)
  const ctx = contextMenuHandlers((viaKey, anchor) => setMenu({ anchor, viaKey }))
  const oeffnen = (): void => { leaveViews(); oeffneEntwurf(id) }
  return (
    <div className={`sb-item entwurf${active ? ' active' : ''}${menu ? ' busy' : ''}`} role="button" tabIndex={0} aria-current={active ? 'true' : undefined} data-k={id} data-id={id}
      title={`Neuer Chat${wo ? ` in ${wo}` : ' ohne Projekt'}\nNoch nichts abgeschickt`} onClick={oeffnen} onContextMenu={ctx.onContextMenu}
      onKeyDown={(e) => {
        if (ctx.onKeyDown(e) || e.target !== e.currentTarget) return
        if (e.key === 'Enter') oeffnen()
        if (e.key === 'Delete' && !e.repeat) { e.preventDefault(); void loescheMitTaste(e.currentTarget, [id], () => entwurfWeg(id)) }
      }}>
      <span className="title-text sb-item-title">Neuer Chat</span>
      <button type="button" ref={mehr} className="sb-more" aria-label="Mehr zu Neuer Chat" aria-haspopup="menu" aria-expanded={!!menu} title="Mehr" onClick={(e) => { e.stopPropagation(); setMenu(menu ? null : { anchor: mehr, viaKey: true }) }}><Icon name="dots" /></button>
      {menu && <Menu anchor={menu.anchor} label="Neuer Chat" focus={menu.viaKey ? 'item' : 'panel'} onClose={() => setMenu(null)} entries={[
        { icon: 'trash', label: 'Löschen', keys: 'Entf', hint: 'Nimmt die Zeile und getippten Text wieder weg', run: () => entwurfWeg(id) }
      ]} />}
    </div>
  )
}
export default React.memo(EntwurfZeile)
