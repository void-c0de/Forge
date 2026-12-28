// Ergebniszahlen, die wie ein Zaehlwerk ins Bild rollen (docs/design/DESIGN.md, "Ergebniszahlen und Balken"; Vorbild: num/pm/erg im Entwurf).
// Plus und Gruen rollen nach oben, Minus und Rot nach unten; jede Ziffer rastet einzeln ein, die letzte zuletzt. Los geht es erst, wenn die
// Zahl zu sehen ist - vorher steht dort nichts. "merken" = Name der Stelle: gleicher Wert steht still, neuer Wert rollt vom alten weiter.
// Der echte Text steht immer im DOM (vorlesbar, kopierbar, testbar), die Rolle liegt nur waehrend der Bewegung daneben und verschwindet dann.
import React, { useLayoutEffect, useRef } from 'react'
import { animOn } from '../../lib/bewegung'

const ZEILE = 1.4 // em, Hoehe einer Ziffer
const GRUND_MS = 740
const JE_STELLE_MS = 190
const VERSATZ_MS = 60

const gemerkt = new Map<string, number>()
/** Nur fuer Tests. */
export function zahlenVergessen(): void { gemerkt.clear() }

const starts = new WeakMap<Element, () => void>()
let waechter: IntersectionObserver | null = null
function wennSichtbar(el: Element, start: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { start(); return () => undefined }
  waechter ??= new IntersectionObserver((eintraege) => {
    let k = 0
    for (const e of eintraege) {
      if (!e.isIntersecting) continue
      waechter?.unobserve(e.target)
      const f = starts.get(e.target)
      if (f) setTimeout(f, k++ * VERSATZ_MS)
    }
  })
  starts.set(el, start)
  waechter.observe(el)
  return () => { waechter?.unobserve(el); starts.delete(el) }
}

export interface Spalte { ziffern: string[]; von: number; bis: number; ms: number }

/** Rechnet die Ziffern-Spalten aus: Startfeld, Weg und Ziel (reine Funktion). alt = undefined: die Zahl kommt neu ins Bild. */
export function spalten(ziel: number, alt: number | undefined, runter: boolean): Spalte[] {
  const n = String(ziel)
  const vor = alt === undefined ? '' : String(alt).slice(-n.length)
  return [...n].map((c, i) => {
    const b = Number(c)
    const letzte = i === n.length - 1
    const a = vor[i - (n.length - vor.length)]
    const q: string[] = []
    if (a === undefined) {
      q.push('')
      const weg = i === 0 ? b - (n.length > 1 ? 1 : 0) : 9
      for (let k = weg; k > 0; k--) q.push(String((b - k + 10) % 10))
      q.push(String(b))
    } else {
      let k = runter ? (Number(a) - b + 10) % 10 : (b - Number(a) + 10) % 10
      if (letzte && Math.abs(ziel - (alt ?? 0)) >= 10) k += 10
      for (let m = 0; m <= k; m++) q.push(String((((runter ? Number(a) - m : Number(a) + m) % 10) + 20) % 10))
    }
    const len = q.length - 1
    if (len) q.push(String((b + (runter ? 9 : 1)) % 10)) // ein Feld mehr fuers leichte Ueberschwingen
    if (runter) q.reverse()
    return { ziffern: q, von: runter ? q.length - 1 : 0, bis: runter && len ? 1 : len, ms: GRUND_MS + i * JE_STELLE_MS }
  })
}

export interface ZahlProps {
  wert: number
  /** Zeichen davor, z. B. "+" oder "−" */
  zeichen?: string
  art?: 'plus' | 'minus' | 'ok' | 'bad'
  merken?: string
  runter?: boolean
  className?: string
}

export function Zahl({ wert, zeichen = '', art, merken, runter, className }: ZahlProps): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const zuletzt = useRef<number | undefined>(undefined)
  const abwaerts = runter ?? (art === 'minus' || art === 'bad')
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const alt = merken ? gemerkt.get(merken) : zuletzt.current
    const fertig = (): void => { if (merken) gemerkt.set(merken, wert); zuletzt.current = wert }
    if (alt === wert || !animOn()) { fertig(); return }
    const text = `${zeichen}${wert}`
    const cols = spalten(wert, alt, alt === undefined ? abwaerts : wert < alt)
    const echt = document.createElement('span')
    echt.className = 'zahl-text'
    echt.textContent = text
    const rolle = document.createElement('span')
    rolle.className = 'zahl-rolle'
    rolle.setAttribute('aria-hidden', 'true')
    if (zeichen) { const z = document.createElement('i'); z.dataset.z = zeichen; rolle.append(z) }
    const laeufe: [HTMLElement, Spalte][] = cols.map((c) => {
      const fenster = document.createElement('span')
      const lauf = document.createElement('span')
      for (const z of c.ziffern) { const i = document.createElement('i'); i.dataset.z = z || '\u00a0'; lauf.append(i) }
      lauf.style.transform = `translateY(${-ZEILE * c.von}em)`
      fenster.append(lauf)
      rolle.append(fenster)
      return [lauf, c]
    })
    el.replaceChildren(echt, rolle)
    el.classList.add('rollt')
    el.classList.toggle('leer', alt === undefined)
    let ende: ReturnType<typeof setTimeout> | undefined
    const aufraeumen = (): void => { el.textContent = text; el.classList.remove('rollt', 'leer') }
    const weg = wennSichtbar(el, () => {
      fertig()
      el.classList.remove('leer')
      for (const [lauf, c] of laeufe) { lauf.style.transitionDuration = `${c.ms}ms`; lauf.style.transform = `translateY(${-ZEILE * c.bis}em)` }
      ende = setTimeout(aufraeumen, (cols.at(-1)?.ms ?? 0) + 60)
    })
    return () => { weg(); clearTimeout(ende); aufraeumen() }
  }, [wert, zeichen, merken, abwaerts])
  return <span ref={ref} className={`zahl${art ? ` ${art}` : ''}${className ? ` ${className}` : ''}`}>{`${zeichen}${wert}`}</span>
}

/** +39 −13. Nullen erscheinen nicht. */
export function PlusMinus({ plus, minus, merken }: { plus: number; minus: number; merken?: string }): React.JSX.Element {
  return (
    <span className="plusminus">
      {plus > 0 && <Zahl wert={plus} zeichen="+" art="plus" merken={merken && `${merken}+`} />}
      {plus > 0 && minus > 0 && ' '}
      {minus > 0 && <Zahl wert={minus} zeichen="−" art="minus" merken={merken && `${merken}-`} />}
    </span>
  )
}

const MIT_WORT = /^(\d+)( (?:Tests? )?(?:grün|rot)\b.*| (?:Datei|Dateien) geändert)$/
const PLUS_MINUS = /^(?:\+(\d+))?(?: ?[−-](\d+))?$/

/** Ergebnis rechts in der Schritt-Zeile: "+14 −8", "49 grün", "1 rot, wie erwartet", "3 Dateien geändert" rollen, alles andere ist normaler Text. */
export function Ergebnis({ text, merken }: { text: string; merken?: string }): React.JSX.Element {
  const pm = text ? PLUS_MINUS.exec(text) : null
  if (pm && (pm[1] || pm[2])) return <PlusMinus plus={Number(pm[1] ?? 0)} minus={Number(pm[2] ?? 0)} merken={merken} />
  const m = MIT_WORT.exec(text)
  if (!m) return <>{text}</>
  const art = /rot/.test(m[2]) ? 'bad' as const : /grün/.test(m[2]) ? 'ok' as const : undefined
  return <span className={`ergebnis${art ? ` ${art}` : ''}`}><Zahl wert={Number(m[1])} art={art} merken={merken} />{m[2]}</span>
}

/** Balken gruen/rot, waechst von links (0,55 s), je Zeile 70 ms versetzt. */
export function Balken({ plus, minus, von, zeile = 0, className }: { plus: number; minus: number; von: number; zeile?: number; className?: string }): React.JSX.Element {
  const teil = (v: number, art: 'plus' | 'minus'): React.JSX.Element | null => v > 0
    ? <i key={art} className={art} style={{ width: `${(v / Math.max(1, von)) * 100}%`, animationDelay: `${zeile * 70 + (art === 'minus' ? 160 : 0)}ms` }} />
    : null
  return <span className={`balken${className ? ` ${className}` : ''}`} aria-hidden>{teil(plus, 'plus')}{teil(minus, 'minus')}</span>
}
