// Welle 74: Anzeige eines laufenden Texts (lib/strom.ts). React legt nur das leere Element an; das Schreiben macht lib/live-schreiber.ts
// im Takt des Fensters - keine Zeile des Verlaufs und kein Bauteil zeichnet dabei neu.
//   art="md"    Antwort (Markdown)     art="klar"  Gedanken, Ausgaben, Code beim Schreiben
import React, { useLayoutEffect, useRef } from 'react'
import { stromAn, stromGlatt } from '../lib/strom'
import { OhneFertig } from '../lib/live-fertig'
import { KlarSchreiber, MarkdownSchreiber } from '../lib/live-schreiber'
import { getState } from '../state/store'
import { handleContentAuxClick, handleContentClick } from './Markdown'

/** Einstellung „Text fließt gleichmäßig“ und reduzierte Bewegung (Windows/Linux) beachten. */
export function fliesst(): boolean {
  const ui = getState().settings.ui
  if (ui.smoothStreaming === false || ui.animations === false) return false
  try { return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches } catch { return true }
}

export default function LiveText({ runId, kanal, art = 'klar', className = '', strich = art === 'md' }: {
  runId: string; kanal: string; art?: 'md' | 'klar'; className?: string
  /** Schreibstrich am Ende zeigen */
  strich?: boolean
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.textContent = ''
    stromGlatt(fliesst())
    const s = art === 'md' ? new MarkdownSchreiber(el, strich) : new KlarSchreiber(el, strich)
    let folge = 0
    let filter = art === 'md' ? new OhneFertig() : null
    const aus = stromAn(runId, kanal, (st) => {
      if (st.folge !== folge) { if (folge) { s.leer(); if (filter) filter = new OhneFertig() } folge = st.folge }
      if (!filter) return s.zeige(st.text, st.gezeigt)
      filter.lies(st.text)
      return s.zeige(filter.aus, filter.stelle(st.gezeigt))
    })
    return aus // der Text bleibt stehen, bis React das Element entfernt (Markierung merken, siehe ChatView)
  }, [runId, kanal, art, strich])
  return <div ref={ref} className={`${art === 'md' ? 'md md-live ' : ''}${className}`} onClick={art === 'md' ? handleContentClick : undefined} onAuxClick={art === 'md' ? handleContentAuxClick : undefined} />
}
