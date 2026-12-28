// Welle 26 (PC, wie mobile/src/components/CodeLive.tsx): Befehl/Code eines Werkzeug-Aufrufs als Monospace-Block - Zeilenumbrueche und Einrueckung bleiben (pre-wrap,
// tab-size 4, bytegenau ueber ExactPre), Kopf „$ python3 - <<'EOF'“ bzw. Datei, dezente Hervorhebung (highlight.js ist schon da).
// Eingeklappt hoechstens CODE_PREVIEW_LINES Zeilen mit Ausblendverlauf und Hinweis, wie viele Zeilen verborgen sind (nie still
// gekuerzt); waehrend des Streamings scrollt der Block ans Ende. Klick klappt auf/zu. Rein Anzeige - kein Token, kein Request.
import React, { useEffect, useRef, useState } from 'react'
import { ExactPre } from './ExactText'
import { CODE_PREVIEW_LINES, type CodeView } from '../lib/codeview'
import { highlight } from '../lib/markdown'
import { visibleControls } from '../lib/exact'

/** Scrollt einen Block ans Ende (live: die neueste Zeile bleibt sichtbar). */
export function scrollToEnd(el: { scrollTop: number; scrollHeight: number } | null): void {
  if (el) el.scrollTop = el.scrollHeight
}

/** Hinweis unter einem eingeklappten Block - sagt immer, wie viele Zeilen gerade verborgen sind. */
export function codeHint(lines: number, max: number, open: boolean, live: boolean): string {
  if (open) return 'Zuklappen'
  const hidden = Math.max(0, lines - max)
  return `${hidden} von ${lines} Zeilen ${live ? 'oben ' : ''}ausgeblendet – klicken zeigt alles`
}

export function CodeLive({ view, label, live = false, defaultOpen = false, maxLines = CODE_PREVIEW_LINES }: {
  view: CodeView; label?: string; live?: boolean; defaultOpen?: boolean; maxLines?: number
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  const box = useRef<HTMLDivElement>(null)
  const clip = view.lines > maxLines
  useEffect(() => { if (live && !open) scrollToEnd(box.current) }, [view.body, live, open])
  const toggle = (e: React.MouseEvent): void => {
    if ((e.target as HTMLElement).closest('summary')) return // „… Zeichen gekürzt“ klappt nur den Rest auf
    e.stopPropagation()
    setOpen((o) => !o)
  }
  const toHtml = view.lang ? (v: string): string => highlight(v, view.lang) : undefined
  return (
    <div className={`code-live${open ? ' open' : ''}${clip ? ' clip' : ''}${live ? ' live' : ''}`} style={{ '--code-lines': maxLines } as React.CSSProperties} data-lines={view.lines}>
      <button type="button" className="code-live-h" aria-expanded={open} aria-label={`${label ? label + ': ' : ''}${view.head} – Klick klappt den Code auf oder zu`} onClick={toggle}>
        {label && <span className="code-live-label">{label}</span>}
        <span className="code-live-head">{visibleControls(view.head)}</span>
      </button>
      {view.body && (
        <div className="code-live-b" ref={box} onClick={toggle}>
          <ExactPre text={view.body} className="code-live-pre" toHtml={toHtml} />
        </div>
      )}
      {clip && <button type="button" className="code-live-more" aria-expanded={open} onClick={toggle}>{codeHint(view.lines, maxLines, open, live)}</button>}
    </div>
  )
}
