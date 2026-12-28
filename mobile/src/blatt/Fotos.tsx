// Fotofenster direkt unter dem Eingabefeld: drei Spalten, neueste zuerst; Gewaehltes bekommt Linie und Zahl, oben wird daraus der helle
// Knopf "2 Fotos hinzufügen". Hochziehen macht es ganz gross, herunterziehen schliesst (Vorlage: fotos() in quelle/handy/logik.js).
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { fotoListe, fotoMehr, fotoRecht, fotoVorschau, type Foto, type Recht } from '../lib/fotos'
import { MAX_MOBILE_IMAGES } from '../lib/image-upload'
import { ticken } from '../lib/native'
import { fenster, fensterZu, melde } from '../state/ui'
import { Knopf, Warten } from '../ui/Teile'

let wahl: Foto[] = []
const hoerer = new Set<() => void>()
const setze = (w: Foto[]): void => { wahl = w; hoerer.forEach((f) => f()) }
const useWahl = (): Foto[] => useSyncExternalStore((f) => { hoerer.add(f); return () => { hoerer.delete(f) } }, () => wahl, () => wahl)

/** nimm = gewaehlte Fotos anhaengen, alle = Fotoauswahl von Android. platz = wie viele noch gehen. */
export function fotosFenster(o: { nimm: (f: Foto[]) => void; alle: () => void; platz: number }): void {
  setze([])
  fenster({ name: 'Fotos', klasse: 'fo', frei: true, hoehe: '46%', kopf: <Kopf {...o} />, inhalt: <Gitter platz={o.platz} alle={o.alle} /> })
}
function Kopf({ nimm, alle }: { nimm: (f: Foto[]) => void; alle: () => void }): React.JSX.Element {
  const w = useWahl()
  return w.length
    ? <button type="button" className="al ja" onClick={() => { ticken(true); const x = wahl; fensterZu(); nimm(x) }}>{w.length} {w.length === 1 ? 'Foto' : 'Fotos'} hinzufügen</button>
    : <button type="button" className="al" onClick={() => { fensterZu(); alle() }}>Alle Fotos</button>
}
function Gitter({ platz, alle }: { platz: number; alle: () => void }): React.JSX.Element {
  const [recht, setRecht] = useState<Recht | null>(null)
  const [l, setL] = useState<Foto[]>([])
  const [mehr, setMehr] = useState(true)
  const w = useWahl()
  const [neu, setNeu] = useState('')
  const unten = useRef<HTMLDivElement>(null)
  const laedt = useRef(false)
  useEffect(() => { void fotoRecht(true).then(setRecht) }, [])
  const hole = useRef<() => void>(() => undefined)
  hole.current = () => {
    if (laedt.current || !mehr) return
    laedt.current = true
    fotoListe(l.length).then((r) => { setL((x) => [...x, ...r.fotos.filter((f) => !x.some((y) => y.id === f.id))]); setMehr(r.mehr) }, () => setMehr(false)).finally(() => { laedt.current = false })
  }
  useEffect(() => { if (recht && recht !== 'nein') hole.current() }, [recht])
  useEffect(() => {
    const el = unten.current
    if (!el || !l.length) return
    const io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) hole.current() }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [l.length])
  if (!recht) return <Warten text="Holt deine Fotos" />
  if (recht === 'nein') return <div className="innen"><p className="leer">Forge darf deine Fotos noch nicht sehen. Du kannst trotzdem einzelne auswählen.</p><div className="acts"><Knopf haupt text="Alle Fotos" onClick={() => { fensterZu(); alle() }} /><Knopf text="Erlauben" onClick={() => void fotoMehr().then(setRecht)} /></div><p className="note">Bilder verlassen das Handy nur zu deinem PC, und erst wenn du sendest.</p></div>
  const tipp = (f: Foto): void => {
    const i = w.findIndex((x) => x.id === f.id)
    if (i < 0 && w.length >= platz) { melde(`Höchstens ${MAX_MOBILE_IMAGES} Bilder auf einmal`); return }
    ticken()
    setNeu(i < 0 ? f.id : '')
    setze(i < 0 ? [...w, f] : w.filter((x) => x.id !== f.id))
  }
  return (
    <>
      <div className="fg">{l.map((f, i) => <Kachel key={f.id} f={f} nr={w.findIndex((x) => x.id === f.id) + 1} neu={neu === f.id} name={`Foto ${i + 1}`} onClick={() => tipp(f)} />)}</div>
      <div ref={unten} className="innen">
        {recht === 'einzelne' && <p className="note">Forge sieht nur die Fotos, die du erlaubt hast. <button type="button" className="mehr" onClick={() => void fotoMehr().then((r) => { setRecht(r); setL([]); setMehr(true); setTimeout(() => hole.current(), 0) })}>Mehr erlauben</button></p>}
        {!l.length && !mehr && <p className="leer">Hier sind noch keine Fotos.</p>}
      </div>
    </>
  )
}
function Kachel({ f, nr, neu, name, onClick }: { f: Foto; nr: number; neu: boolean; name: string; onClick: () => void }): React.JSX.Element {
  const el = useRef<HTMLButtonElement>(null)
  const [url, setUrl] = useState(f.url ?? '')
  useEffect(() => {
    if (url || !el.current) return
    let an = true
    const io = new IntersectionObserver((e) => { if (!e[0]?.isIntersecting) return; io.disconnect(); fotoVorschau(f).then((u) => { if (an) setUrl(u) }, () => undefined) }, { rootMargin: '300px' })
    io.observe(el.current)
    return () => { an = false; io.disconnect() }
  }, [f, url])
  return <button ref={el} type="button" aria-label={name} aria-pressed={nr > 0} onClick={onClick}>{url && <img src={url} alt="" draggable={false} />}{nr > 0 && <b className={neu ? 'neu' : ''}>{nr}</b>}</button>
}
