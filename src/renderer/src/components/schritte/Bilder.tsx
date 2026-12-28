// Welle 74: Bilder klein in der Schritt-Zeile, aufgeklappt alle mit Namen, ein Klick zeigt eines gross (Pfeiltasten blaettern, Esc schliesst).
// Dasselbe Bauteil fuer Screenshots, Bilder aus Werkzeugen und Bilder, die der Benutzer anhaengt.
import React, { useEffect, useRef, useState } from 'react'
import type { StepImage } from '../../../../core/types'
import { getApi } from '../../state/api'
import { haltTab, useLayer } from '../../lib/layers'
import { zeigeSeite } from '../../state/vorschau'
import Portal from '../ui/Portal'
import { Zahl } from '../ui/Zahl'

/** pfad = Datei auf dem PC (noch nicht gesendete Anhaenge); seite = HTML-Datei, die der Screenshot zeigt ("In der Vorschau öffnen"). */
export interface Bild extends Partial<StepImage> { name: string; pfad?: string; seite?: string }

const adressen = new Map<string, Promise<string | null>>()
function ladeBild(b: Bild): Promise<string | null> {
  const f = getApi().files2?.imageUrl
  const key = b.file ?? b.pfad ?? ''
  if (!f || !key) return Promise.resolve(null)
  let p = adressen.get(key)
  if (!p) {
    p = f(b.file ? { file: b.file } : { path: b.pfad! }).catch(() => null)
    adressen.set(key, p)
    if (adressen.size > 60) adressen.delete(adressen.keys().next().value!)
  }
  return p
}
/** Adresse des Bilds: undefined = laedt, null = gibt es nicht mehr. */
export function useBild(b: Bild): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let da = true
    void ladeBild(b).then((u) => { if (da) setUrl(u) })
    return () => { da = false }
  }, [b.file, b.pfad])
  return url
}

export const aufloesung = (b: Bild): string => (b.w && b.h ? `${b.w} × ${b.h}` : '')

function Klein({ bild, onOpen }: { bild: Bild; onOpen: () => void }): React.JSX.Element {
  const url = useBild(bild)
  const gross = aufloesung(bild)
  return (
    <span className="mini" title={gross ? `${bild.name}, ${gross}` : bild.name} data-bild={bild.file ?? bild.pfad} onClick={(e) => { e.stopPropagation(); e.preventDefault(); onOpen() }}>
      {url && <img src={url} alt="" draggable={false} />}
    </span>
  )
}

/** Rechts in der Zeile: Aufloesung(en), "+2", bis zu drei Vorschaubildchen (22 px hoch). */
export function BildLeiste({ bilder, merken }: { bilder: Bild[]; merken?: string }): React.JSX.Element {
  const [gross, setGross] = useState<number | null>(null)
  const groessen = [...new Set(bilder.map(aufloesung).filter(Boolean))]
  return (
    <>
      <span className="sz">{groessen.length < 3 ? groessen.join(', ') : `${bilder.length} Bilder`}</span>
      <span className="minis">
        {bilder.length > 3 && <Zahl wert={bilder.length - 3} zeichen="+" merken={merken && `${merken}b`} />}
        {bilder.slice(0, 3).map((b, i) => <Klein key={`${b.file ?? b.pfad}-${i}`} bild={b} onOpen={() => setGross(i)} />)}
      </span>
      {gross !== null && <BildGross bilder={bilder} start={gross} onClose={() => setGross(null)} />}
    </>
  )
}

function Karte({ bild, onOpen }: { bild: Bild; onOpen: () => void }): React.JSX.Element {
  const url = useBild(bild)
  const hoch = !!bild.w && !!bild.h && bild.h > bild.w
  return (
    <button type="button" className={`shot${hoch ? ' hoch' : ''}`} aria-label={`${bild.name} groß ansehen`} onClick={onOpen}>
      {url ? <img src={url} alt={bild.name} /> : <span className="shot-leer">{url === null ? 'Bild nicht mehr da' : ''}</span>}
      <span>{bild.name}</span>
      <span className="dim">{aufloesung(bild)}</span>
    </button>
  )
}

/** Aufgeklappt: alle Bilder mit Name und Aufloesung. */
export function BildGitter({ bilder }: { bilder: Bild[] }): React.JSX.Element {
  const [gross, setGross] = useState<number | null>(null)
  return (
    <div className="bilder">
      {bilder.map((b, i) => <Karte key={`${b.file ?? b.pfad}-${i}`} bild={b} onOpen={() => setGross(i)} />)}
      {gross !== null && <BildGross bilder={bilder} start={gross} onClose={() => setGross(null)} />}
    </div>
  )
}

/** Bilder an einer eigenen Nachricht: klein in einer Zeile, ein Klick klappt sie mit Namen auf. */
export function BenutzerBilder({ bilder }: { bilder: Bild[] }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  return (
    <div className="bub-bilder">
      <button type="button" className="bub-zeile" aria-expanded={auf} aria-label={`${bilder.length === 1 ? '1 Bild' : `${bilder.length} Bilder`} zu dieser Nachricht`} onClick={() => setAuf((o) => !o)}><BildLeiste bilder={bilder} /></button>
      {auf && <BildGitter bilder={bilder} />}
    </div>
  )
}

/** Ein Bild gross ueber dem Fenster. */
export function BildGross({ bilder, start, onClose }: { bilder: Bild[]; start: number; onClose: () => void }): React.JSX.Element {
  const [i, setI] = useState(start)
  const ref = useRef<HTMLDivElement>(null)
  const zu = useRef<HTMLButtonElement>(null)
  const b = bilder[Math.min(i, bilder.length - 1)]
  const url = useBild(b)
  useLayer((t) => !!ref.current?.contains(t), onClose, { modal: true })
  useEffect(() => { const vorher = document.activeElement as HTMLElement | null; zu.current?.focus(); return () => vorher?.focus?.({ preventScroll: true }) }, [])
  const weiter = (n: number): void => setI((x) => (x + n + bilder.length) % bilder.length)
  useEffect(() => {
    const taste = (e: KeyboardEvent): void => {
      if (bilder.length < 2 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
      e.preventDefault(); e.stopPropagation()
      weiter(e.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', taste, true)
    return () => window.removeEventListener('keydown', taste, true)
  })
  const gross = aufloesung(b)
  return (
    <Portal>
      <div className="bildgross" role="dialog" aria-modal="true" aria-label="Bild" tabIndex={-1} ref={ref} onKeyDown={(e) => haltTab(ref.current, e)} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }}>
        {url ? <img src={url} alt={b.name} style={b.w && b.h ? { aspectRatio: `${b.w}/${b.h}` } : undefined} /> : <div className="leer">{url === null ? 'Dieses Bild gibt es nicht mehr.' : ''}</div>}
        <div className="lc">
          <span>{[b.name, gross, bilder.length > 1 ? `${i + 1} von ${bilder.length}` : ''].filter(Boolean).join(' · ')}</span>
          {bilder.length > 1 && <button type="button" className="sbtn" onClick={() => weiter(-1)}>Zurück</button>}
          {bilder.length > 1 && <button type="button" className="sbtn" onClick={() => weiter(1)}>Weiter</button>}
          {b.seite && <button type="button" className="sbtn" onClick={() => { onClose(); void zeigeSeite(b.seite!) }}>In der Vorschau öffnen</button>}
          <button type="button" className="sbtn" ref={zu} onClick={onClose}>Schließen</button>
        </div>
      </div>
    </Portal>
  )
}
