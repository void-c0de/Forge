// Text der Antworten: fertiger Text (Markdown, einmal gerechnet) und laufender Text (schreibt sich selbst im Takt, ohne React).
// Dateinamen im Text oeffnen die Datei, Code hat einen Knopf "Kopieren".
import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import { KlarSchreiber, MarkdownSchreiber } from '../../../src/renderer/src/lib/live-schreiber'
import { OhneFertig } from '../../../src/renderer/src/lib/live-fertig'
import { stromAn, stromGlatt } from '../../../src/renderer/src/lib/strom'
import { renderMarkdown } from '../../../src/renderer/src/lib/markdown'
import { merkeAuswahl, stelleAuswahlHer, type GemerkteAuswahl } from '../../../src/renderer/src/lib/auswahl'
import { copyText } from '../lib/chatcomfort'
import { copySource } from '../lib/exact'
import { reducedMotion, ticken } from '../lib/native'
import { melde } from '../state/ui'
import { dateiFenster } from '../blatt/Datei'

export function kopiere(text: string): void { void copyText(text).then((ok) => { ticken(); melde(ok ? 'Kopiert' : 'Kopieren ging nicht. Halte den Text gedrückt und markiere ihn.') }) }

function klick(e: React.MouseEvent): void {
  const t = e.target as HTMLElement
  const k = t.closest('[data-copy],.copy,.copy-btn,button')
  if (k) { e.preventDefault(); kopiere(copySource(k)); return }
  const d = t.closest<HTMLElement>('a.file-link')
  if (d) { e.preventDefault(); dateiFenster(d.dataset['path'] ?? d.textContent ?? '') }
}
export const Text = memo(function Text({ text, className = '' }: { text: string; className?: string }): React.JSX.Element {
  const html = useMemo(() => renderMarkdown(text), [text])
  return <div className={`p mk ${className}`} onClick={klick} dangerouslySetInnerHTML={{ __html: html }} />
})
/** Markiertes im laufenden Text, waehrend er zur fertigen Antwort wird: danach steht die Markierung wieder da (Zitieren, Kopieren). */
let gemerkt: GemerkteAuswahl | null = null
export function auswahlUebernehmen(verlauf: HTMLElement | null): void {
  const g = gemerkt
  gemerkt = null
  const alle = g ? verlauf?.querySelectorAll<HTMLElement>('[data-mi] > .mk') : undefined
  const ziel = alle?.[alle.length - 1]
  if (g && ziel) stelleAuswahlHer(ziel, g)
}
export function LiveText({ runId, kanal, art = 'md', className = '' }: { runId: string; kanal: string; art?: 'md' | 'klar'; className?: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.textContent = ''
    stromGlatt(!reducedMotion())
    const s = art === 'md' ? new MarkdownSchreiber(el, false) : new KlarSchreiber(el, false)
    let filter = art === 'md' ? new OhneFertig() : null
    let folge = 0
    const ab = stromAn(runId, kanal, (st) => {
      if (st.folge !== folge) { if (folge) { s.leer(); if (filter) filter = new OhneFertig() } folge = st.folge }
      if (!filter) return s.zeige(st.text, st.gezeigt)
      filter.lies(st.text)
      return s.zeige(filter.aus, filter.stelle(st.gezeigt))
    })
    return () => { if (kanal === 'content') gemerkt = merkeAuswahl(el); ab() }
  }, [runId, kanal, art])
  return <div ref={ref} className={art === 'md' ? `p mk ${className}` : className} onClick={art === 'md' ? klick : undefined} />
}
