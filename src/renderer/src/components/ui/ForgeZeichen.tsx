// Das Zeichen von Forge (Form aus core/logo.json, dieselbe Quelle wie Programmsymbol und Infobereich). „F“ in der Textfarbe, Balken in der Signalfarbe.
import React from 'react'
import logo from '../../../../core/logo.json'

const b = logo.balken
export function ForgeZeichen({ size = 18 }: { size?: number }): React.JSX.Element {
  return (
    <svg className="forge-zeichen" viewBox="217 216 821 821" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d={logo.f} />
      <rect className="glut" x={b.x} y={b.y} width={b.w} height={b.h} rx={b.r} />
    </svg>
  )
}
