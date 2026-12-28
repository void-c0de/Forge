// Bilder aus Schritten: wischbare Reihe im Chat (104 px hoch) und untereinander im Fenster des Schritts.
import type { StepImage } from '../lib/types'
import { useBild } from '../lib/bilder'
import { gross } from '../state/ui'

const name = (b: StepImage): string => b.name || 'Bild'
const alle = (l: StepImage[]): { name: string; datei: string }[] => l.map((b) => ({ name: name(b), datei: b.file }))

function Klein({ b, onClick }: { b: StepImage; onClick: () => void }): React.JSX.Element {
  const url = useBild({ name: b.name, datei: b.file }, 'klein')
  const breit = b.w && b.h ? Math.round((b.w / b.h) * 104) : 160
  return <button type="button" aria-label={`${name(b)} groß zeigen`} style={{ width: Math.max(48, Math.min(280, breit)) }} onClick={onClick}>{url ? <img src={url} alt="" draggable={false} /> : url === null ? <span className="weg-bild">Bild ist weg</span> : null}</button>
}
export function BilderReihe({ bilder }: { bilder: StepImage[] }): React.JSX.Element {
  return <div className="sh">{bilder.map((b, i) => <Klein key={b.file + i} b={b} onClick={() => gross(alle(bilder), i)} />)}</div>
}
function Gross1({ b, onClick }: { b: StepImage; onClick: () => void }): React.JSX.Element {
  const url = useBild({ name: b.name, datei: b.file }, 'gross')
  return <button type="button" className="bg1" onClick={onClick}>{url ? <img src={url} alt="" /> : <span className="weg-bild" style={b.w && b.h ? { aspectRatio: `${b.w}/${b.h}` } : undefined}>{url === null ? 'Das Bild ist nicht mehr da' : ''}</span>}<span className="note">{name(b)}{b.w && b.h ? `, ${b.w} × ${b.h}` : ''}</span></button>
}
export function BilderGross({ bilder }: { bilder: StepImage[] }): React.JSX.Element { return <div className="bgs">{bilder.map((b, i) => <Gross1 key={b.file + i} b={b} onClick={() => gross(alle(bilder), i)} />)}</div> }
