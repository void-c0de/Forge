// Welle 8: Hervorhebung der Stichwoerter, Dateinamen und #Wissensquellen (gleiche Regeln wie der Harness, inkl. eigener
// Stichwoerter aus Einstellungen → Stichwörter). Abschaltbar: Einstellungen → Stichwörter → „Stichwörter hervorheben“.
import React, { useMemo } from 'react'
import { directiveSpans } from '../../../core/prompts/directive-patterns'
import { useStore } from '../state/store'

export function HighlightedText({ text }: { text: string }): React.JSX.Element {
  const on = useStore((s) => s.settings.ui?.highlightKeywords !== false)
  const custom = useStore((s) => s.settings.agent?.keywordRules)
  const spans = useMemo(() => (on ? directiveSpans(text, custom) : []), [on, text, custom]) // eine Zeile zeichnet oefter neu, als sich ihr Text aendert
  if (!spans.length) return <>{text}</>
  const out: React.ReactNode[] = []
  let pos = 0
  spans.forEach((s, i) => {
    if (s.start > pos) out.push(text.slice(pos, s.start))
    out.push(<span key={i} className={`kw kw-${s.kind}`}>{text.slice(s.start, s.end)}</span>)
    pos = s.end
  })
  if (pos < text.length) out.push(text.slice(pos))
  return <>{out}</>
}
