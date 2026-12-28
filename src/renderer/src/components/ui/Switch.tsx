import React from 'react'

/** Schalter an/aus. Darunter liegt ein echtes Kontrollkaestchen (Tastatur, Formular, Bildschirmleser), das Aussehen macht das CSS. */
export function Switch({ checked, onChange, ...rest }: { checked: boolean; onChange: (v: boolean) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type' | 'checked'>): React.JSX.Element {
  return <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
}
