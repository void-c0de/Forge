// Was ueber der Seite schwebt: das kleine Fenster am Knopf, die Meldung oben und das grosse Bild (seitlich blaettern, nach unten wegwischen).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { useBild } from '../lib/bilder'
import { ticken } from '../lib/native'
import { grossZu, meldungWeg, menueZu, useUi, type GrossesBild } from '../state/ui'
import { Punkte, Rund } from './Teile'

export function Menue(): React.JSX.Element | null {
  const m = useUi((u) => u.menue)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const ph = el?.parentElement
    if (!m || !el || !ph) return
    const r = ph.getBoundingClientRect()
    const y = m.unten ? m.an.bottom - r.top + 8 : m.an.top - r.top - el.offsetHeight - 10
    el.style.left = `${Math.max(14, Math.min(m.an.left - r.left, r.width - el.offsetWidth - 14))}px`
    el.style.top = `${Math.max(14, Math.min(y, r.height - el.offsetHeight - 14))}px`
    el.style.transformOrigin = m.unten ? '90% 0' : '10% 100%'
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [m])
  if (!m) return null
  return (
    <>
      <div className="pv" onClick={menueZu} />
      <div className="pop" ref={ref} role="menu" aria-label="Menü">
        {m.punkte.map((p, i) => (p
          ? <button key={i} type="button" role="menuitem" className={p.rot ? 'r' : ''} disabled={p.aus} onClick={() => { ticken(); menueZu(); p.tun() }}><Icon name={p.symbol} /><span>{p.text}{p.klein && <small>{p.klein}</small>}</span></button>
          : <hr key={i} />))}
      </div>
    </>
  )
}

export function Meldung(): React.JSX.Element | null {
  const m = useUi((u) => u.meldung)
  if (!m) return null
  return <div className="ms" role="status" key={m.nr}><span>{m.text}</span>{m.knopf && <button type="button" onClick={() => { ticken(); meldungWeg(); m.tun?.() }}>{m.knopf}</button>}</div>
}

function Ein({ b, nah }: { b: GrossesBild['bilder'][number]; nah: boolean }): React.JSX.Element {
  const url = useBild(nah ? b : null, 'gross')
  return <figure>{url ? <img src={url} alt={b.name} draggable={false} /> : url === null ? <span>Das Bild ist nicht mehr da.</span> : <Punkte />}</figure>
}
export function Gross(): React.JSX.Element | null {
  const g = useUi((u) => u.gross)
  return g ? <GrossOffen g={g} /> : null
}
function GrossOffen({ g }: { g: GrossesBild }): React.JSX.Element {
  const [i, setI] = useState(g.i)
  const box = useRef<HTMLDivElement>(null)
  const reihe = useRef<HTMLDivElement>(null)
  const zug = useRef<{ y: number; d: number } | null>(null)
  useLayoutEffect(() => { const s = reihe.current; if (s) s.scrollLeft = g.i * s.clientWidth }, [g])
  useEffect(() => {
    const f = (e: KeyboardEvent): void => { const s = reihe.current; if (s && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) s.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * s.clientWidth, behavior: 'smooth' }) }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  const ende = (): void => {
    const z = zug.current
    zug.current = null
    if (!z) return
    if (z.d > 90) { grossZu(); return }
    if (reihe.current) reihe.current.style.transform = ''
    if (box.current) box.current.style.background = ''
  }
  return (
    <div className="gross" ref={box} role="dialog" aria-modal aria-label="Bild">
      <header><Rund name="x" label="Schließen" onClick={grossZu} /></header>
      <div className="g" ref={reihe} onScroll={(e) => { const s = e.currentTarget; const k = Math.round(s.scrollLeft / s.clientWidth); if (k !== i) setI(k) }}
        onPointerDown={(e) => { zug.current = { y: e.clientY, d: 0 } }}
        onPointerMove={(e) => {
          const z = zug.current
          if (!z) return
          z.d = e.clientY - z.y
          if (z.d <= 8) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const w = Math.min(z.d, 300)
          e.currentTarget.style.transform = `translateY(${z.d}px) scale(${1 - w / 1400})`
          if (box.current) box.current.style.background = `rgb(13 13 12 / ${1 - w / 420})`
        }} onPointerUp={ende} onPointerCancel={ende}>
        {g.bilder.map((b, k) => <Ein key={k} b={b} nah={Math.abs(k - i) < 2} />)}
      </div>
      <p>{g.bilder[i]?.name}{g.bilder.length > 1 ? ` (${i + 1} von ${g.bilder.length})` : ''}</p>
    </div>
  )
}
