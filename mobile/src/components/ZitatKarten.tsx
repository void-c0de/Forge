// Karten am Eingabefeld und Zitat-Block in der Nachricht (Vorlage: zitKarten/zitBlock in docs/design/quelle/zitat.js), Aussehen: styles/zitat.css.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { herkunftFuerDich, zitatZeile, type NachrichtZitate, type Zitat } from '../../../src/core/zitat'
import { finde, male, steht } from '../../../src/renderer/src/lib/zitatstelle'
import { useBild } from '../lib/bilder'
import { basename } from '../lib/format'
import { reducedMotion } from '../lib/native'
import { gross } from '../state/ui'

export const ZitatZeichen = ({ size = 18 }: { size?: number }): React.JSX.Element =>
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 10.5V7.8A3.6 3.6 0 0 1 6.2 4.2M3 7.8h3.4v3.4H3zM9.4 10.5V7.8a3.6 3.6 0 0 1 3.2-3.6M9.4 7.8h3.4v3.4H9.4z" /></svg>
const Kreuz = (): React.JSX.Element => <svg viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>

type Nachrichten = readonly { createdAt: number; role: string }[]
/** Nummer der Zeile (data-mi) zu einer Nachricht. */
const zeileZu = (messages: Nachrichten) => (n: number, rolle?: string): number | null => { const i = messages.findIndex((m) => m.createdAt === n && (!rolle || m.role === rolle)); return i < 0 ? null : i }

/** Steht nicht im Verlauf, sondern in einem Fenster von unten (blatt/Stelle.tsx oeffnet es). */
export const imFenster = (z: Zitat): boolean => z.art === 'schritt' || z.art === 'gedanke' || z.art === 'datei' || z.art === 'aenderung'
// Verlauf und Fenster malen gemeinsam: jeder kennt nur seine Stellen
const gemalt: Record<'chat' | 'fenster', readonly Range[]> = { chat: [], fenster: [] }
function mal(wo: keyof typeof gemalt, r: readonly Range[]): void { if (!r.length && !gemalt[wo].length) return; gemalt[wo] = r; male('zitat', [...gemalt.chat, ...gemalt.fenster]) }

/** Gefundene Stelle in die Mitte holen und kurz zeigen. */
export function zeigeBlick(r: Range[]): void {
  r[0]?.startContainer.parentElement?.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  male('zitat-blick', r)
  setTimeout(() => male('zitat-blick', []), 2200)
}
/** Zitate, die aus diesem Fenster stammen, bleiben auch hier markiert. */
export function useFensterMarken(liste: readonly Zitat[], kasten: React.RefObject<HTMLElement | null>, gehoert: (z: Zitat) => boolean): void {
  useLayoutEffect(() => { const k = kasten.current; if (k) mal('fenster', liste.filter(gehoert).flatMap((z) => finde(z, () => null, k) ?? [])) })
  useEffect(() => () => mal('fenster', []), [])
}

/** Zur Stelle scrollen und sie kurz zeigen. Ist sie nicht (mehr) da, zur Nachricht. */
export function springeZurStelle(z: Zitat, messages: Nachrichten): void {
  const r = finde(z, zeileZu(messages))
  const mi = z.stelle?.n === undefined ? null : zeileZu(messages)(z.stelle.n, z.stelle.rolle)
  const ziel = mi === null ? null : document.querySelector(`[data-zitat-raum] [data-mi="${mi}"]`)
  if (r) zeigeBlick(r); else ziel?.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
}

/** Die zitierten Stellen bleiben im Verlauf markiert, bis gesendet oder entfernt ist. stand = etwas, das sich mit dem Verlauf aendert. */
export function useZitatMarken(liste: readonly Zitat[], messages: Nachrichten, stand: unknown): void {
  const orte = useRef(new Map<string, Range[]>())
  useEffect(() => {
    const o = orte.current
    if (!liste.length && !o.size) return
    for (const id of o.keys()) if (!liste.some((z) => z.id === id)) o.delete(id)
    for (const z of liste) { if (imFenster(z)) continue; if (steht(o.get(z.id), z.stelle)) continue; const r = finde(z, zeileZu(messages)); if (r) o.set(z.id, r); else o.delete(z.id) }
    mal('chat', [...o.values()].flat())
  }, [liste, messages, stand])
  useEffect(() => () => mal('chat', []), [])
}

/** Bilder an einer Notiz (kommen vom PC): klein, in der Nachricht zum Antippen. */
function Bild1({ b, onClick }: { b: string; onClick?: () => void }): React.JSX.Element | null {
  const url = useBild({ name: 'Bild', datei: basename(b) }, 'klein')
  const im = url ? <img src={url} alt="Bild an der Notiz" draggable={false} /> : null
  return onClick ? <button type="button" aria-label="Bild groß zeigen" onClick={onClick}>{im}</button> : im
}

export function ZitatKarten({ liste, onHin, onWeg }: { liste: readonly Zitat[]; onHin: (z: Zitat) => void; onWeg: (z: Zitat) => void }): React.JSX.Element | null {
  if (!liste.length) return null
  return (
    <div className="zks" role="list" aria-label="Zitate dieser Nachricht">
      {liste.map((z) => (
        <div key={z.id} className="zk" role="listitem">
          <button type="button" className="zk-a" aria-label={`Zitat ansehen: ${zitatZeile(z, 60)}`} onClick={() => onHin(z)}>
            <ZitatZeichen size={15} />
            <span className="zk-t">{zitatZeile(z)}</span>
            {(z.notiz || !!z.bilder?.length) && <span className="zk-n">{z.notiz}{z.bilder?.map((b) => <Bild1 key={b} b={b} />)}</span>}
          </button>
          <button type="button" className="zk-x" aria-label="Zitat entfernen" onClick={() => onWeg(z)}><Kreuz /></button>
        </div>
      ))}
    </div>
  )
}

/** Zitate in der gesendeten Nachricht: grau mit Linie, vier Zeilen; antippen zeigt alles und springt zur Quelle. */
export function ZitatBlock({ zitate, onHin }: { zitate: NachrichtZitate; onHin?: (z: Zitat) => void }): React.JSX.Element {
  return <div className="zqs">{zitate.liste.map((z) => <Eins key={z.id} z={z} onHin={onHin} />)}</div>
}
function Eins({ z, onHin }: { z: Zitat; onHin?: (z: Zitat) => void }): React.JSX.Element {
  const [alles, setAlles] = useState(false)
  const hin = (e: React.SyntheticEvent): void => {
    e.stopPropagation()
    if (window.getSelection()?.isCollapsed === false) return
    if (!alles) onHin?.(z)
    setAlles(!alles)
  }
  return (
    <div className="zq">
      <div className={`zq-t${alles ? ' alles' : ''}`} role="button" tabIndex={0} aria-expanded={alles} aria-label={`${herkunftFuerDich(z)}: ${zitatZeile(z, 120)}`} onClick={hin}>{z.text}</div>
      {z.notiz && <div className="zq-n">{z.notiz}</div>}
      {!!z.bilder?.length && <div className="zq-i">{z.bilder.map((b, i) => <Bild1 key={b} b={b} onClick={() => gross(z.bilder!.map((x) => ({ name: 'Bild an der Notiz', datei: basename(x) })), i)} />)}</div>}
    </div>
  )
}
