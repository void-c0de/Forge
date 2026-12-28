// Das Textfeld selbst: Hoehe, Verkleinern, Griff und die Hinterlegung der Stichwoerter. Gemessen wird an einer unsichtbaren Kopie des Textes -
// das Feld wird dabei nie kurz klein gemacht, der Verlauf darueber kann also nicht springen (lib/halt.ts haelt ihn am Feld fest).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../../state/store'
import { feldMass, MAX_ANTEIL, ZEILE, type FeldMass } from '../../lib/feldhoehe'
import { StichwortMarken } from '../../lib/stichwort-marken'
import { Griff } from '../ui/Griff'
import { Icon } from '../ui/Icon'

export interface TextfeldProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'rows'> {
  value: string
  feld: React.RefObject<HTMLTextAreaElement | null>
  /** Kasten um das Feld (wird beim Einklappen blass) */
  kasten: React.RefObject<HTMLElement | null>
  children?: React.ReactNode
}

const ERSTES: FeldMass = { hoehe: ZEILE, rollt: false, gekuerzt: false, pfeil: false, zeilen: 1 }

export default function Textfeld({ value, feld, kasten, onFocus, onClick, onScroll, ...rest }: TextfeldProps): React.JSX.Element {
  const [klein, setKlein] = useState(false)
  const [fest, setFest] = useState<number | null>(null)
  const [mass, setMass] = useState<FeldMass>(ERSTES)
  const kopie = useRef<HTMLDivElement>(null)
  const marken = useRef<StichwortMarken | null>(null)
  const zieht = useRef(false)
  const an = useStore((s) => s.settings.ui?.highlightKeywords !== false)
  const regeln = useStore((s) => s.settings.agent?.keywordRules)

  // Leeres Feld = wieder eine Zeile (nach dem Senden, nach dem Loeschen)
  const leer = value === ''
  useLayoutEffect(() => { if (leer) { setKlein(false); setFest(null) } }, [leer])

  const messen = useCallback((): void => {
    const el = feld.current
    const k = kopie.current
    if (!el || !k) return
    const zeile = parseFloat(getComputedStyle(el).lineHeight) || ZEILE
    const text = el.value
    const m = feldMass({ text: k.offsetHeight, zeile, fenster: window.innerHeight, fest, klein, absaetze: klein ? text.split('\n').length : 1 })
    el.style.transitionDuration = zieht.current ? '0s' : ''
    el.style.height = `${m.hoehe}px`
    setMass((alt) => (alt.hoehe === m.hoehe && alt.rollt === m.rollt && alt.gekuerzt === m.gekuerzt && alt.pfeil === m.pfeil && alt.zeilen === m.zeilen ? alt : m))
    if (m.gekuerzt) { el.scrollTop = 0; el.scrollLeft = 0 }
    // Text von aussen (Vorlage, Einfuegen): das Ende zeigen, wenn die Schreibmarke dort steht
    else if (m.rollt && el.selectionEnd === text.length) el.scrollTop = el.scrollHeight
  }, [feld, fest, klein])

  useLayoutEffect(() => {
    const k = kopie.current
    if (!k) return
    if (!marken.current) marken.current = new StichwortMarken(k.appendChild(document.createTextNode('')))
    marken.current.setze(value, an ? regeln : null)
    messen()
  }, [value, an, regeln, messen])
  useEffect(() => { marken.current?.vergiss() }, [an, regeln])
  useEffect(() => () => { marken.current?.ende(); marken.current = null }, [])

  // Breite geaendert (Fenster, Seitenfenster, Pfeil neben dem Text): neu messen
  useEffect(() => {
    const el = feld.current
    const k = kopie.current
    if (!el || !k || typeof ResizeObserver === 'undefined') return
    let breite = -1
    const passt = (): void => {
      const b = el.clientWidth
      if (b === breite) return
      breite = b
      k.style.width = `${b}px`
      messen()
    }
    const ro = new ResizeObserver(passt)
    ro.observe(el)
    window.addEventListener('resize', messen)
    return () => { ro.disconnect(); window.removeEventListener('resize', messen) }
  }, [feld, messen])

  const auf = (): void => { if (klein) setKlein(false) }
  const titel = klein ? 'Textfeld aufklappen' : 'Textfeld verkleinern'
  return (
    <div className={`feld${mass.gekuerzt ? ' klein' : ''}${mass.pfeil ? ' mit-pfeil' : ''}`}>
      <Griff
        name="Textfeld" kante="oben" min={ZEILE} max={() => window.innerHeight * MAX_ANTEIL} zuUnter={12} flaeche={() => kasten.current}
        ist={() => feld.current?.offsetHeight ?? ZEILE}
        setze={(h) => { setFest(h); setKlein(false) }}
        norm={() => { setFest(null); setKlein(false) }}
        schliess={() => { setFest(null); setKlein(true) }}
        zieht={(x) => { zieht.current = x }}
      />
      {mass.pfeil && (
        <button type="button" className={`feld-pfeil${klein ? ' zu' : ''}`} title={titel} aria-label={titel} aria-expanded={!klein}
          onClick={() => { setKlein(!klein); if (klein) feld.current?.focus() }}>
          {klein && <span>{mass.zeilen} Zeilen</span>}<Icon name="down" size={15} />
        </button>
      )}
      <div className="feld-innen">
        {/* Kopie des Textes: gleiche Schrift und Umbruchregeln, durchsichtig. Liefert die Hoehe und die Hinterlegung der Stichwoerter. */}
        <div className="feld-kopie" aria-hidden="true"><div ref={kopie} /></div>
        <textarea
          {...rest} ref={feld} rows={1} value={value} spellCheck={false} style={{ overflowY: mass.rollt ? 'auto' : 'hidden' }}
          onFocus={(e) => { auf(); onFocus?.(e) }}
          onClick={(e) => { auf(); onClick?.(e) }}
          onScroll={(e) => { const p = kopie.current?.parentElement; if (p) p.scrollTop = e.currentTarget.scrollTop; onScroll?.(e) }}
        />
      </div>
    </div>
  )
}
