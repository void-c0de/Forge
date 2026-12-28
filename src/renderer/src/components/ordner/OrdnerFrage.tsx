// Rückfrage „Darf Forge in den Ordner … schauen?“ (statt „Pfad außerhalb des Projekts“). Ein Klick antwortet sofort, der Schritt läuft weiter.
// Dieselbe Rückfrage geht an die App; wer zuerst antwortet, gilt. Tasten 1–3, Pfeile, Enter.
import React, { useEffect, useRef, useState } from 'react'
import type { AskAnswer, AskQuestion } from '../../../../core/types'
import { dabeiMelden } from '../../state/ordner'

export default function OrdnerFrage({ question: q, onSubmit, autoFocus }: { question: AskQuestion; onSubmit: (a: AskAnswer[]) => void; autoFocus?: boolean }): React.JSX.Element {
  const [weg, setWeg] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (autoFocus) ref.current?.focus({ preventScroll: true }) }, [autoFocus])
  const antworte = (i: number): void => { if (weg || i >= q.options.length) return; setWeg(true); if (i < 2 && q.folder) dabeiMelden(q.folder); onSubmit([{ selected: [i] }]) }
  const taste = (e: React.KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (/^[1-9]$/.test(e.key)) { e.preventDefault(); antworte(Number(e.key) - 1); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const l = [...(ref.current?.querySelectorAll<HTMLElement>('.ao') ?? [])]
    const i = l.indexOf(document.activeElement as HTMLElement)
    l[(i + (e.key === 'ArrowDown' ? 1 : l.length + (i < 0 ? 0 : -1))) % l.length]?.focus()
  }
  return (
    <div ref={ref} className="ask ordner-frage" role="group" aria-label={q.question} tabIndex={-1} onKeyDown={taste}>
      <div className="aq">{q.question}</div>
      <div className="dim mono pfad">{q.folder?.path}</div>
      {q.options.map((o, i) => (
        <button key={o.label} type="button" className="ao zwei" disabled={weg} title={i === 0 ? 'Forge darf Dateien darin lesen und durchsuchen, aber nichts ändern.' : i === 1 ? 'Forge darf darin lesen, ändern und neue Dateien anlegen.' : 'Forge bekommt einen kurzen Hinweis und arbeitet ohne den Ordner weiter.'} onClick={() => antworte(i)}>
          <span>{o.label}</span><span className="dim">{o.description}</span>
        </button>
      ))}
    </div>
  )
}
