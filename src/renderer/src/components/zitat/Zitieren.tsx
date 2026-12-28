// Zitieren am PC (docs/design/DESIGN.md „Zitieren“; Vorlage: zitPC in quelle/zitat.js): Text markieren -> kleine Leiste „Zitieren | Kopieren“
// -> Blase an derselben Stelle -> Karte am Eingabefeld. Ein Bauteil fuer das ganze Fenster; Rechtsklick und Karten gehen denselben Weg.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Zitat } from '../../../../core/zitat'
import { haltStill } from '../../lib/halt'
import { starteMarkierzug } from '../../lib/markierzug'
import { markierung, raumVon, RAUM, zitatAus, type Fund } from '../../lib/zitatstelle'
import { getState, toast, useStore } from '../../state/store'
import { legeZitat, merkeBlase, zitatOrt } from '../../state/zitate'
import { copyText } from '../Markdown'
import { Icon } from '../ui/Icon'
import Portal from '../ui/Portal'
import Blase, { type BlaseGriff } from './Blase'
import { useLage } from './lage'
import { starteMarken } from './marken'
import { springe } from './sprung'

interface Offen { zitat: Zitat; bereich: Range[]; alt: boolean; chat: string; nr: number }
let host: { zitiere: (r: Range) => boolean; ansehen: (z: Zitat) => void; uebernehmen: () => void } | null = null
/** Bereich im Fenster zitieren (Rechtsklick). false = hier geht es nicht. */
export const zitiere = (r: Range): boolean => host?.zitiere(r) ?? false
/** Karte angeklickt: zur Stelle springen und die Blase zum Ändern oeffnen. */
export const zitatAnsehen = (z: Zitat): void => host?.ansehen(z)
/** Vor dem Senden: was in der offenen Blase steht, gehoert dazu. */
export const offeneBlaseUebernehmen = (): void => host?.uebernehmen()

/** Schreibmarke ans Ende des Eingabefelds. */
export function zumEingabefeld(): void {
  setTimeout(() => {
    const t = document.querySelector<HTMLTextAreaElement>('.composer .feld textarea')
    if (!t) return
    t.focus({ preventScroll: true })
    t.setSelectionRange(t.value.length, t.value.length)
  }, 0)
}

export default function ZitierenHost(): React.JSX.Element | null {
  const [wahl, setWahl] = useState<Range | null>(null)
  const [offen, setOffen] = useState<Offen | null>(null)
  const chat = useStore(zitatOrt)
  const griff = useRef<BlaseGriff>(null)
  const jetzt = useRef({ offen })
  jetzt.current = { offen }
  const nr = useRef(0)
  const drueckt = useRef(false)
  const haelt = !!wahl || !!offen
  useEffect(() => { if (!haelt) return; haltStill(true); return () => haltStill(false) }, [haelt])
  useEffect(starteMarken, [chat])
  useEffect(starteMarkierzug, []) // die Markierung bleibt im Text, auch wenn die Maus darueber hinaus zieht

  const fund = useCallback((r: Range): Fund | null => zitatAus(r, (i) => getState().session?.messages[i]), [])
  const zeigeBlase = useCallback((f: { zitat: Zitat; bereich: Range[] }, alt: boolean): void => {
    setWahl(null)
    window.getSelection()?.removeAllRanges()
    setOffen({ ...f, alt, chat: zitatOrt(getState()), nr: ++nr.current })
  }, [])

  // Markieren: beim Loslassen der Maus bzw. nach Umschalt+Pfeil erscheint die Leiste, ohne Markierung verschwindet sie
  useEffect(() => {
    const zeig = (): void => { if (!jetzt.current.offen) setWahl(markierung()?.cloneRange() ?? null) }
    // Beim Markieren bleibt der Verlauf stehen, auch wenn gerade eine Antwort entsteht
    const ab = (e: PointerEvent): void => { if (e.button === 0 && e.target instanceof Element && e.target.closest('.chat') && !e.target.closest('button')) { drueckt.current = true; haltStill(true) } }
    const los = (e: PointerEvent): void => { if (drueckt.current) { drueckt.current = false; setTimeout(() => { if (!jetzt.current.offen && !markierung()) haltStill(false) }, 0) } if (e.button === 0 && !(e.target instanceof Element && e.target.closest('.zb'))) setTimeout(zeig, 0) }
    const taste = (e: KeyboardEvent): void => { if ((e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) || e.key === 'Shift' || (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey))) zeig() }
    const weg = (): void => {
      if (window.getSelection()?.isCollapsed !== false) return setWahl((w) => (w ? null : w))
      // Aus dem laufenden Text wurde die fertige Nachricht (LiveAntwort stellt die Markierung wieder her): Leiste geht mit
      setWahl((w) => (w && (w.collapsed || !w.startContainer.isConnected) ? markierung()?.cloneRange() ?? null : w))
    }
    const menue = (): void => setWahl(null)
    window.addEventListener('pointerdown', ab)
    window.addEventListener('pointerup', los)
    window.addEventListener('pointercancel', los)
    window.addEventListener('keyup', taste)
    window.addEventListener('contextmenu', menue)
    document.addEventListener('selectionchange', weg)
    return () => { window.removeEventListener('pointerdown', ab); window.removeEventListener('pointercancel', los); window.removeEventListener('pointerup', los); window.removeEventListener('keyup', taste); window.removeEventListener('contextmenu', menue); document.removeEventListener('selectionchange', weg) }
  }, [])

  const uebernehmen = useCallback((): void => {
    const o = jetzt.current.offen
    const z = griff.current?.inhalt()
    if (o && z) legeZitat(z, o.chat)
    setOffen(null)
  }, [])
  // Anderer Chat: Angefangenes nicht verlieren, es haengt dann als Karte am alten
  useLayoutEffect(() => () => { setWahl(null); uebernehmen() }, [chat, uebernehmen])

  useEffect(() => {
    host = {
      uebernehmen,
      zitiere: (r) => {
        const f = fund(r)
        if (!f) return false
        uebernehmen()
        // In einem Dialog waere die Blase im Weg: gleich anhaengen
        if (raumVon(r)?.matches('.dialog')) { if (legeZitat(f.zitat)) toast('Als Zitat ans Eingabefeld gehängt', 'info') } else zeigeBlase({ zitat: f.zitat, bereich: [f.bereich] }, false)
        return true
      },
      ansehen: (z) => { uebernehmen(); const id = zitatOrt(getState()); void springe(z).then((r) => { if (zitatOrt(getState()) === id) zeigeBlase({ zitat: z, bereich: r ?? [] }, true) }) }
    }
    return () => { host = null }
  }, [fund, uebernehmen, zeigeBlase])

  if (offen) {
    return (
      <Blase key={offen.nr} ref={griff} zitat={offen.zitat} bereich={offen.bereich} alt={offen.alt}
        onStand={(z) => merkeBlase(offen.chat, z)}
        onFertig={(z) => { legeZitat(z, offen.chat); setOffen(null); zumEingabefeld() }}
        onClose={() => setOffen(null)} />
    )
  }
  return wahl ? <Leiste bereich={wahl} onClose={() => setWahl(null)} onZitieren={() => { const f = fund(markierung() ?? wahl); if (f) zeigeBlase({ zitat: f.zitat, bereich: [f.bereich] }, false); else setWahl(null) }} /> : null
}

/** „Zitieren | Kopieren“ an der Markierung. Tab geht hinein, Pfeile wechseln, Esc schliesst. */
function Leiste({ bereich, onZitieren, onClose }: { bereich: Range; onZitieren: () => void; onClose: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLage(ref, () => bereich)
  useEffect(() => {
    const f = (e: KeyboardEvent): void => {
      const drin = ref.current?.contains(document.activeElement)
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
      else if (e.key === 'Tab' && !drin) { e.preventDefault(); ref.current?.querySelector('button')?.focus() }
      else if (drin && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); const b = document.activeElement!; ((b.nextElementSibling ?? b.previousElementSibling) as HTMLElement | null)?.focus() }
    }
    document.addEventListener('keydown', f, true)
    return () => document.removeEventListener('keydown', f, true)
  }, [onClose])
  // genau wie Strg C; ohne Zugriff darauf der reine Text
  const kopieren = (): void => {
    const text = window.getSelection()?.toString() ?? ''
    if (!document.execCommand?.('copy')) void copyText(text.trim())
    onClose()
    window.getSelection()?.removeAllRanges()
  }
  return (
    <Portal>
      <div className="zb zl" ref={ref} role="toolbar" aria-label="Markierter Text" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        <button type="button" onClick={onZitieren}><Icon name="zit" />Zitieren</button>
        <button type="button" onClick={kopieren}><Icon name="copy" />Kopieren</button>
      </div>
    </Portal>
  )
}

/** Ganzen Textblock unter der Maus zitieren (Rechtsklick ohne Markierung). */
export function bereichVon(e: Element): Range | null {
  if (!e.closest(RAUM)) return null
  const r = document.createRange()
  r.selectNodeContents(e)
  return raumVon(r) ? r : null
}
