// Kleine Bausteine der App: runde Knoepfe, Kartengruppen mit 2 px Fuge, Zeilen mit Wert, Schalter, Auswahl mit Haken, Text mit `Code`.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { langsamAn } from '../../../src/renderer/src/lib/takt'
import { Icon, type IconName } from '../components/Icon'
import { reducedMotion, ticken } from '../lib/native'
import { fensterZu } from '../state/ui'

export function Rund({ name, label, onClick, className = 'rb', aus }: { name: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; className?: string; aus?: boolean }): React.JSX.Element {
  return <button type="button" className={className} aria-label={label} disabled={aus} onClick={onClick}><Icon name={name} /></button>
}
export function Gruppe({ children, className = '' }: { children: ReactNode; className?: string }): React.JSX.Element { return <div className={`kg ${className}`}>{children}</div> }

/** Zeile mit Wert rechts und Pfeil. ort: Name der Stelle, zu der ein Verweis führen kann. */
export function Zeig({ text, klein, wert, symbol, vorn, onClick, rot, aus, ort }: { ort?: string; text: ReactNode; klein?: ReactNode; wert?: ReactNode; symbol?: IconName; vorn?: ReactNode; onClick: () => void; rot?: boolean; aus?: boolean }): React.JSX.Element {
  return (
    <button type="button" data-ort={ort} onClick={() => { ticken(); onClick() }} disabled={aus} className={rot ? 'rot' : undefined}>
      {symbol && <Icon name={symbol} />}{vorn}
      <span className="t">{text}{klein && <small>{klein}</small>}</span>
      {wert != null && <span className="v cut">{wert}</span>}
      <Icon name="right" className="cv" />
    </button>
  )
}
export function Wert({ text, wert, klein, punkt }: { text: ReactNode; wert: ReactNode; klein?: ReactNode; punkt?: string }): React.JSX.Element {
  return <div><span className="t">{text}{klein && <small>{klein}</small>}</span>{punkt && <span className={`dt ${punkt}`} />}<span className="v">{wert}</span></div>
}
export function Schalter({ text, klein, an, onChange, aus }: { text: string; klein: string; an: boolean; onChange: (an: boolean) => void; aus?: boolean }): React.JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={an} disabled={aus} onClick={() => { ticken(); onChange(!an) }}>
      <span className="t">{text}<small>{klein}</small></span><span className="sw" />
    </button>
  )
}
export interface WahlPunkt<T extends string> { wert: T; text: string; klein?: string; farbe?: string; aus?: boolean }
/** Genau eines waehlen: das Gewaehlte steht in der Signalfarbe mit Haken. */
export function Wahl<T extends string>({ punkte, wert, onWahl, name }: { punkte: WahlPunkt<T>[]; wert: T | null; onWahl: (w: T) => void; name: string }): React.JSX.Element {
  return (
    <div className="kg" role="radiogroup" aria-label={name}>
      {punkte.map((p) => (
        <button key={p.wert} type="button" role="radio" aria-checked={p.wert === wert} disabled={p.aus} onClick={() => { ticken(); onWahl(p.wert) }}>
          {p.farbe && <i className="fb" style={{ background: p.farbe }} />}
          <span className={`t${p.wert === wert ? ' on' : ''}`}>{p.text}{p.klein && <small>{p.klein}</small>}</span>
          {p.wert === wert && <span className="on"><Icon name="check" /></span>}
        </button>
      ))}
    </div>
  )
}
export function Teiler<T extends string>({ punkte, wert, onWahl, name }: { punkte: readonly (readonly [T, string])[]; wert: T; onWahl: (w: T) => void; name: string }): React.JSX.Element {
  return <div className="sg" role="group" aria-label={name}>{punkte.map(([w, t]) => <button key={w} type="button" aria-pressed={w === wert} onClick={() => onWahl(w)}>{t}</button>)}</div>
}
/** `so` wird Code - alles andere bleibt Text. */
export function Satz({ text }: { text: string }): React.JSX.Element {
  return <>{text.split('`').map((x, i) => (x ? (i % 2 ? <code key={i}>{x}</code> : x) : null))}</>
}
/** Lebenszeichen: zwei sichtbare Wechsel je Sekunde, ein gemeinsamer Zeitgeber, keiner im Hintergrund (lib/takt.ts des PCs). */
export function usePuls(ref: React.RefObject<HTMLElement | null>, an = true): void {
  useEffect(() => {
    if (!an || reducedMotion()) return
    let k = 0
    const ab = langsamAn(() => { if (ref.current) ref.current.dataset['k'] = String((k = (k + 1) % 6)) })
    return () => { ab(); if (ref.current) delete ref.current.dataset['k'] }
  }, [an, ref])
}
export function Punkte(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  usePuls(ref)
  return <span ref={ref} className="pts" aria-hidden><b /><b /><b /></span>
}
/** Absenden aus einem Fenster: Es geht erst zu, wenn der PC es hat (f gibt true). Klappt es nicht, steht der geschriebene Text noch da. Wer das
 *  Fenster vorher selbst schliesst, behaelt auch das, was er danach geoeffnet hat. */
export function useAbsenden(): [geht: boolean, absenden: (f: () => Promise<boolean>) => void] {
  const [geht, setGeht] = useState(false)
  const da = useRef(false)
  useEffect(() => { da.current = true; return () => { da.current = false } }, [])
  return [geht, (f) => {
    if (geht) return
    setGeht(true)
    void f().then((ok) => { if (!da.current) return; if (ok) fensterZu(); else setGeht(false) })
  }]
}
export function Warten({ text }: { text: string }): React.JSX.Element { return <div className="ln still" role="status"><Punkte /><span className="t">{text}</span></div> }
export function Knopf({ text, onClick, haupt, aus, rot }: { text: string; onClick: () => void; haupt?: boolean; aus?: boolean; rot?: boolean }): React.JSX.Element {
  return <button type="button" className={`pi${haupt ? ' h' : ''}${rot ? ' rot' : ''}`} disabled={aus} onClick={() => { ticken(); onClick() }}>{text}</button>
}
