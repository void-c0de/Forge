import React from 'react'
import { contextMenuHandlers, type OpenAt } from '../ui/ContextMenu'
import { Icon, type IconName } from '../ui/Icon'
import { OrdnerSymbol } from '../ui/Ordner'

/** Zeile wie eine Schritt-Zeile: Symbol, Satz, leiser Zusatz, Zahl rechts, Pfeil. */
export function GZeile({ k, symbol, text, klein, rechts, offen, aktiv = true, einzug, titel, onKlick, menue }: {
  k?: string; symbol: IconName; text: string; klein?: string; rechts: string; offen: boolean; aktiv?: boolean; einzug?: boolean; titel?: string; onKlick: () => void; menue?: (at: OpenAt) => void
}): React.JSX.Element {
  const m = menue ? contextMenuHandlers((viaKey, at) => menue({ ...at, viaKey })) : null
  return (
    <button type="button" className={`gz${einzug ? ' drin' : ''}`} data-key={k} tabIndex={aktiv ? 0 : -1} aria-expanded={offen} title={titel} onClick={onKlick} onContextMenu={m?.onContextMenu} onKeyDown={m ? (e) => { m.onKeyDown(e) } : undefined}>
      <Icon name={symbol} /><span className="tt">{text}</span><span className="m">{klein}</span><span className="r">{rechts}</span><Icon name="down" size={14} className={`chev${offen ? ' open' : ''}`} />
    </button>
  )
}
export function GKopf({ symbol, ordner, name, zusatz, children }: { symbol?: IconName; ordner?: boolean; name: string; zusatz?: React.ReactNode; children?: React.ReactNode }): React.JSX.Element {
  return <div className="gg">{ordner ? <OrdnerSymbol offen size={15} /> : <Icon name={symbol!} size={15} />}<span>{name}</span><span className="dim">{zusatz}</span>{children}</div>
}
