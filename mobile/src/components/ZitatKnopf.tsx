// Zitieren am Handy (Vorlage: zitHandy in docs/design/quelle/zitat.js): Text markieren, einmal tippen, fertig. In der App steht „Zitieren“ in der
// Auswahl-Leiste von Android; sonst erscheint dieser runde Knopf unter der Markierung. Kein Notizfeld: die Notiz ist der Text im Eingabefeld.
//
// Der Bildschirm sagt, wo der Verlauf ist: Behaelter mit data-zitat-raum="chat", je Nachricht data-mi (Nummer in session.messages), Gedanken und
// Schritte mit data-zitat-art (und data-zitat-name). Fenster von unten (Schritte, Gedanken, Dateien, Änderungen): data-zitat-raum="fenster" mit
// denselben Angaben, dazu data-zitat-n = Zeitstempel der Nachricht, zu der der Schritt gehoert (Kasten: components/Zitierbar.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Zitat } from '../../../src/core/zitat'
import { markierung, raumVon, zitatAus } from '../../../src/renderer/src/lib/zitatstelle'
import { zitatNativ, hoereNativ } from '../lib/zitat-native'
import { ZitatZeichen } from './ZitatKarten'

const RUHE_MS = 120 // die Anfasser von Android loesen beim Ziehen laufend Aenderungen aus
const NACHLAUF_MS = 1000 // Android hebt die Markierung beim Antippen seiner Leiste manchmal auf, bevor der Eintrag gemeldet wird
const OHNE_LEISTE_MS = 500 // so lange darf Android brauchen, bis seine Leiste mit unserem Eintrag steht

export function ZitatKnopf({ nachrichtVon, unten, onZitat }: {
  nachrichtVon: (index: number) => { createdAt: number; role: string } | undefined
  /** Oberkante des Eingabefelds (Fenster-Koordinaten): darunter passt der Knopf nicht mehr hin. */
  unten: () => number
  onZitat: (z: Zitat) => void
}): React.JSX.Element | null {
  const [wahl, setWahl] = useState<Range | null>(null)
  const knopf = useRef<HTMLButtonElement>(null)
  const letzte = useRef<{ r: Range; weg?: number } | null>(null) // weg = seit wann nicht mehr markiert
  const eintrag = useRef(false) // Android zeigt „Zitieren“ selbst
  const p = useRef({ nachrichtVon, unten, onZitat })
  p.current = { nachrichtVon, unten, onZitat }

  const nimm = useRef((): void => {
    const l = letzte.current
    const r = markierungImVerlauf() ?? (l && !fremdMarkiert() && (l.weg === undefined || Date.now() - l.weg < NACHLAUF_MS) ? l.r : null)
    const f = r && zitatAus(r, (i) => p.current.nachrichtVon(i))
    letzte.current = null
    setWahl(null)
    window.getSelection()?.removeAllRanges()
    if (f && r) p.current.onZitat(ausFenster(f.zitat, r))
  }).current

  useEffect(() => {
    let uhr: ReturnType<typeof setTimeout> | undefined
    const schau = (): void => {
      const r = markierungImVerlauf()?.cloneRange() ?? null
      if (r) letzte.current = { r }
      setWahl(eintrag.current ? null : r)
    }
    const geaendert = (): void => {
      clearTimeout(uhr)
      const r = markierungImVerlauf()
      if (!r) {
        if (fremdMarkiert()) letzte.current = null
        else if (letzte.current) letzte.current.weg ??= Date.now()
        uhr = setTimeout(schau, RUHE_MS)
        return
      }
      letzte.current = { r: r.cloneRange() }
      uhr = setTimeout(schau, zitatNativ() && !eintrag.current ? OHNE_LEISTE_MS : RUHE_MS)
    }
    const ab = hoereNativ(nimm, () => { eintrag.current = true; setWahl(null) }, fremdMarkiert)
    document.addEventListener('selectionchange', geaendert)
    return () => { clearTimeout(uhr); ab(); document.removeEventListener('selectionchange', geaendert) }
  }, [nimm])

  // Unter die Markierung (unter die Anfasser), ohne Platz darueber; laeuft beim Scrollen mit
  useLayoutEffect(() => {
    const b = knopf.current
    if (!wahl || !b) return
    const setz = (): void => {
      const R = wahl.getClientRects?.() ?? []
      const a = R[R.length - 1]
      if (!a) return
      const [w, h] = [b.offsetWidth, b.offsetHeight]
      const u = a.bottom + 34
      b.style.left = `${Math.max(14, Math.min(a.left + a.width / 2 - w / 2, innerWidth - w - 14))}px`
      b.style.top = `${u + h + 4 > p.current.unten() ? Math.max(8, wahl.getBoundingClientRect().top - h - 14) : u}px`
    }
    setz()
    window.addEventListener('scroll', setz, { capture: true, passive: true })
    window.addEventListener('resize', setz)
    return () => { window.removeEventListener('scroll', setz, true); window.removeEventListener('resize', setz) }
  }, [wahl])

  if (!wahl) return null
  // Liegt ueber allem, auch ueber einem offenen Fenster
  return createPortal(
    <button type="button" ref={knopf} className="zh" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation() }} onClick={nimm}>
      <ZitatZeichen />Zitieren
    </button>, document.querySelector('.ph') ?? document.body
  )
}

/** Zitat aus einem Fenster: zu welcher Nachricht es gehoert, bei Dateien und Unterschieden auch die Zeilen. */
function ausFenster(z: Zitat, r: Range): Zitat {
  const raum = raumVon(r)
  if (raum?.dataset['zitatRaum'] !== 'fenster') return z
  const n = Number(raum.dataset['zitatN'])
  const lauf = raum.dataset['zitatLauf']
  const [von, bis] = z.art === 'datei' || z.art === 'aenderung' ? [zeile(r.startContainer, r.startOffset), zeile(r.endContainer, r.endOffset)] : []
  return { ...z, ...(von && bis ? { von, bis } : {}), ...(z.stelle ? { stelle: { ...z.stelle, ...(n ? { n, rolle: 'assistant' as const } : {}), ...(lauf ? { lauf } : {}) } } : {}) }
}
function zeile(k: Node, offset: number): number | undefined {
  const e = k instanceof Element ? k : k.parentElement
  const nr = Number(e?.closest('.co > div')?.querySelector('u')?.textContent)
  if (nr > 0) return nr
  const datei = e?.closest('pre.datei')
  if (!datei) return undefined
  const vor = document.createRange()
  vor.selectNodeContents(datei)
  vor.setEnd(k, offset)
  return vor.toString().split('\n').length
}

/** Markiert, aber nicht im Verlauf (Kopf der Seite, ein Blatt): dort gibt es nichts zu zitieren. */
function fremdMarkiert(): boolean {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.rangeCount) return false
  const e = s.getRangeAt(0).commonAncestorContainer
  return !(e instanceof Element ? e : e.parentElement)?.closest('[data-zitat-raum]')
}
function markierungImVerlauf(): Range | null {
  const r = markierung()
  return r && raumVon(r)?.hasAttribute('data-zitat-raum') ? r : null
}
