// Fenster von unten (Vorlage: malFenster in docs/design/quelle/handy/logik.js): folgt dem Finger am Griff und am Inhalt, wenn der ganz
// oben steht. Bewegt wird nur transform. Das Fotofenster (frei) dunkelt nicht ab; das Eingabefeld rutscht mit ihm nach oben (--v).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fensterZiel } from '../lib/federn'
import { eineZurueck, fensterZu, useUi, type Seite } from '../state/ui'
import { hebe } from './ebenen'
import { Rund } from './Teile'

export function Fenster(): React.JSX.Element {
  const seiten = useUi((u) => u.seiten)
  const wie = useUi((u) => u.wie)
  const offen = seiten.length > 0
  const [letzte, setLetzte] = useState<Seite[]>([]) // beim Zugleiten bleibt der Inhalt stehen
  const [ganz, setGanz] = useState(false)
  const fe = useRef<HTMLElement>(null)
  const ve = useRef<HTMLDivElement>(null)
  const zeige = offen ? seiten : letzte
  const p = zeige[zeige.length - 1]
  const erste = zeige[0]

  useEffect(() => {
    if (offen) { setLetzte(seiten); return }
    setGanz(false)
    const t = setTimeout(() => setLetzte([]), 320)
    return () => clearTimeout(t)
  }, [seiten, offen])

  // Eingabefeld ueber das Fotofenster heben bzw. zuruecksetzen
  useLayoutEffect(() => {
    const el = fe.current
    if (!offen || !p?.frei || !el) { hebe(0); return }
    if (!ganz) hebe(el.offsetHeight)
  }, [offen, p?.frei, ganz])

  const zug = useRef<{ y: number; t: number; dy: number } | null>(null)
  const los = (y: number, t: number): void => { zug.current = { y, t, dy: 0 }; fe.current?.classList.add('zi') }
  const zieh = (y: number): void => {
    const z = zug.current
    const el = fe.current
    if (!z || !el) return
    z.dy = y - z.y
    el.style.transform = `translateY(${z.dy < 0 ? z.dy / 6 : z.dy}px)`
    if (p?.frei) hebe(Math.max(0, el.offsetHeight - Math.max(0, z.dy)))
    else if (ve.current) ve.current.style.opacity = String(1 - Math.max(0, z.dy) / el.offsetHeight)
  }
  const ab = (t: number): void => {
    const z = zug.current
    const el = fe.current
    zug.current = null
    if (!z || !el) return
    el.classList.remove('zi')
    el.style.transform = ''
    if (ve.current) ve.current.style.opacity = ''
    const ziel = fensterZiel(z.dy, z.dy / (t - z.t + 1))
    if (ziel === 'zu') { if (p?.frei && ganz) setGanz(false); else fensterZu() }
    else if (ziel === 'gross' && p?.frei) setGanz(true)
    else if (p?.frei && !ganz) hebe(el.offsetHeight)
  }

  // Inhalt ganz oben und weiter nach unten gezogen: das Fenster kommt mit
  const inhalt = useRef<HTMLDivElement>(null)
  const jetzt = useRef({ los, zieh, ab })
  jetzt.current = { los, zieh, ab }
  useEffect(() => {
    const B = inhalt.current
    if (!B) return
    let x = 0, y = 0, an = 0
    const start = (e: TouchEvent): void => { x = e.touches[0]!.clientX; y = e.touches[0]!.clientY; an = 0 }
    const move = (e: TouchEvent): void => {
      const t = e.touches[0]!
      const d = t.clientY - y
      if (!an && Math.abs(d) > 6) {
        an = d > 0 && B.scrollTop <= 0 && d > Math.abs(t.clientX - x) && !(e.target as Element).closest('.web,textarea') ? 1 : -1
        if (an === 1) jetzt.current.los(t.clientY, e.timeStamp)
      }
      if (an === 1) { e.preventDefault(); jetzt.current.zieh(t.clientY) }
    }
    const ende = (e: TouchEvent): void => { if (an === 1) jetzt.current.ab(e.timeStamp); an = 0 }
    B.addEventListener('touchstart', start, { passive: true })
    B.addEventListener('touchmove', move, { passive: false })
    B.addEventListener('touchend', ende)
    B.addEventListener('touchcancel', ende)
    return () => { B.removeEventListener('touchstart', start); B.removeEventListener('touchmove', move); B.removeEventListener('touchend', ende); B.removeEventListener('touchcancel', ende) }
  }, [p])

  // Tastatur-Fokus ins Fenster und zurueck (Vorleser, angeschlossene Tastatur)
  useEffect(() => {
    if (!offen || erste?.frei) return
    const vorher = document.activeElement as HTMLElement | null
    fe.current?.focus({ preventScroll: true })
    return () => {
      const jetzt = document.activeElement
      if (vorher?.isConnected && !vorher.matches('textarea,input') && (!jetzt || jetzt === document.body || !!fe.current?.contains(jetzt))) vorher.focus({ preventScroll: true })
    }
  }, [offen, erste])

  // Tab bleibt im Fenster (angeschlossene Tastatur), sonst landet man unsichtbar auf der Seite dahinter
  const tab = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Tab' || p?.frei) return
    const k = [...e.currentTarget.querySelectorAll<HTMLElement>('button,input,textarea,a[href],[tabindex="0"]')].filter((x) => !x.matches(':disabled') && (x.checkVisibility?.({ visibilityProperty: true }) ?? true))
    const jetzt = document.activeElement
    if (!k.length || !(e.shiftKey ? jetzt === k[0] || jetzt === e.currentTarget : jetzt === k.at(-1))) return
    e.preventDefault()
    k.at(e.shiftKey ? -1 : 0)!.focus()
  }

  return (
    <>
      <div ref={ve} className={`ve${offen && !p?.frei ? ' an' : ''}`} onClick={fensterZu} />
      <section ref={fe} role="dialog" aria-modal={!p?.frei} aria-label={p?.name} tabIndex={-1} aria-hidden={!offen} onKeyDown={tab}
        className={`fe ${erste?.klasse ?? ''}${p !== erste && p?.klasse ? ` ${p.klasse}` : ''}${offen ? ' an' : ''}${p?.voll || ganz ? ' ganz' : ''}`} style={p?.hoehe && !ganz ? { height: p.hoehe } : undefined}>
        {p && (
          <>
            <div className="gz"
              onPointerDown={(e) => { if ((e.target as Element).closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); los(e.clientY, e.timeStamp) }}
              onPointerMove={(e) => zieh(e.clientY)} onPointerUp={(e) => ab(e.timeStamp)} onPointerCancel={(e) => ab(e.timeStamp)}>
              <div>
                {zeige.length > 1 ? <Rund className="" name="back" label="Zurück" onClick={eineZurueck} /> : <Rund className="" name="x" label="Schließen" onClick={fensterZu} />}
                {p.kopf ?? <><h2>{p.titel ?? p.name}</h2><span /></>}
              </div>
            </div>
            <div ref={inhalt} key={`${zeige.length}`} className={`sb${wie ? ` ${wie}` : ''}`}>{p.inhalt}</div>
            {p.fuss && <div className="fu">{p.fuss}</div>}
          </>
        )}
      </section>
    </>
  )
}
