// Der Chat ist offen, aber die Verbindung zum PC ist weg: eine ruhige Zeile ueber dem Eingabefeld, mit demselben Satz wie unter dem PC-Namen
// auf der Startseite. Erst nach drei Sekunden, damit ein kurzer Aussetzer niemanden stoert. Antippen zeigt das PC-Fenster.
import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { ticken } from '../lib/native'
import { useStore } from '../state/store'
import { pcFenster, pcZeile } from './Pc'

export const GEDULD_MS = 3000

export function Getrennt(): React.JSX.Element | null {
  const da = useStore((s) => s.conn === 'connected')
  const v = useStore((s) => s.verbindung)
  const [zeigen, setZeigen] = useState(false)
  useEffect(() => {
    if (da) { setZeigen(false); return }
    const t = setTimeout(() => setZeigen(true), GEDULD_MS)
    return () => clearTimeout(t)
  }, [da])
  if (da || !zeigen) return null
  const satz = pcZeile(v) || 'Sucht im Heimnetz und über VPN'
  return (
    <button type="button" className="wt getrennt" aria-label={satz} onClick={() => { ticken(); pcFenster(v.pc) }}>
      <span className="dt l" /><span className="t" role="status">{satz}</span><Icon name="right" />
    </button>
  )
}
