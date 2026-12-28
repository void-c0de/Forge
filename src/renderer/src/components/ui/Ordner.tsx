// Ein Ordner-Symbol und eine Bewegung fuer alle Stellen: die Klappe kippt auf, wenn der Ordner offen ist (docs/design/DESIGN.md, "Ordner").
import React from 'react'

export function OrdnerSymbol({ offen, size = 16, className }: { offen: boolean; size?: number; className?: string }): React.JSX.Element {
  return (
    <svg className={`i ordner${offen ? ' auf' : ''}${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 12V4.5a1 1 0 0 1 1-1h3.5L8 5h5a1 1 0 0 1 1 1v1.5" />
      <path className="klappe" d="M3 5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
    </svg>
  )
}

/** Inhalt, der weich auf- und zuklappt (0,22 s). Zugeklappt ist er weder sichtbar noch mit der Tastatur erreichbar. */
export function Klapp({ offen, children, className }: { offen: boolean; children: React.ReactNode; className?: string }): React.JSX.Element {
  return <div className={`klapp${offen ? ' auf' : ''}${className ? ` ${className}` : ''}`}><div>{children}</div></div>
}
