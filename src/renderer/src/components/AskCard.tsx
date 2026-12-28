// Rueckfrage mit Antworten als Zeilen (Karte: eingabe/Karte.tsx). Drei Faelle:
//   - Werkzeug ask_user (der Lauf wartet auf die Antwort),
//   - Frage des Schiedsrichters bei „mehrdeutig“ (PrueferCard),
//   - „Schleife erkannt“ (LoopBrake).
// Eine Frage mit einer Antwort: ein Klick genuegt. Mehrfachauswahl: anhaken, dann „Antworten“. Mehrere Fragen: nacheinander, „Zurück“ geht.
// Eigene Antwort: unten im Eingabefeld (imFeld) oder in der Karte. Auswahl und Vollstaendigkeit rechnet core/ask.ts.
import React, { useState } from 'react'
import type { AskAnswer, AskQuestion } from '../../../core/types'
import { askAnswered, emptyAskAnswers, setAskOther, toggleAskOption } from '../../../core/ask'
import OrdnerFrage from './ordner/OrdnerFrage'
import { Karte, useAntwortImFeld, Wahl } from './eingabe/Karte'

export interface AskCardProps {
  questions: AskQuestion[]
  onSubmit: (answers: AskAnswer[]) => void
  /** steht statt der Frage oben, die Frage darunter (z. B. „Schleife erkannt“) */
  title?: string
  intro?: React.ReactNode
  /** Zusatz unter den Antworten (z. B. Test und Fehlermeldung) */
  extra?: React.ReactNode
  otherPlaceholder?: string
  /** leiser zweiter Weg, z. B. „Auftrag stoppen“ */
  secondary?: { label: string; title: string; onClick: () => void }
  autoFocus?: boolean
  className?: string
  ariaLabel?: string
  /** Woher die eigene Antwort kommt: true = Eingabefeld darunter, 'senden' = dort als gewoehnliche Nachricht, fehlt = kleines Feld in der Karte */
  imFeld?: boolean | 'senden'
}

/** Jede Rueckfrage: „Darf Forge in den Ordner … schauen?“ hat eine eigene, kuerzere Karte (ein Klick antwortet). */
export default function AskCard(p: AskCardProps): React.JSX.Element {
  const q = p.questions[0]
  return q?.folder && p.questions.length === 1 ? <OrdnerFrage question={q} onSubmit={p.onSubmit} autoFocus={p.autoFocus} /> : <FrageKarte {...p} />
}

function FrageKarte({ questions, onSubmit, title, intro, extra, otherPlaceholder, secondary, autoFocus, className, ariaLabel, imFeld }: AskCardProps): React.JSX.Element {
  const [answers, setAnswers] = useState<AskAnswer[]>(() => emptyAskAnswers(questions))
  const [nr, setNr] = useState(0)
  const [sent, setSent] = useState(false)
  const [eigen, setEigen] = useState('')
  const i = Math.min(nr, questions.length - 1)
  const q = questions[i]!
  const a = answers[i] ?? { selected: [] }
  const viele = questions.length > 1

  /** Antwort auf die gezeigte Frage steht fest: zur naechsten offenen, sonst senden. */
  const fertig = (next: AskAnswer): void => {
    if (sent) return
    const alle = answers.map((x, k) => (k === i ? next : x))
    setAnswers(alle)
    setEigen('')
    const offen = questions.findIndex((_, k) => !askAnswered(alle[k]))
    if (offen >= 0) { setNr(offen); return }
    setSent(true)
    onSubmit(alle)
  }
  const klick = (k: number): void => {
    const next = toggleAskOption(q, a, k)
    if (q.multiSelect) setAnswers((cur) => cur.map((x, j) => (j === i ? next : x)))
    else fertig(next)
  }
  const frei = (text: string): void => { if (text.trim()) fertig(setAskOther(q, a, text.trim())) }
  useAntwortImFeld(imFeld === true && !sent ? frei : null, otherPlaceholder ?? 'Eigene Antwort')

  return (
    <Karte
      className={`frage${className ? ` ${className}` : ''}${sent ? ' gesendet' : ''}`} holen={autoFocus} name={ariaLabel ?? title ?? 'Rückfrage'}
      titel={<>{title ?? q.question}{viele && <span className="aq-nr">Frage {i + 1} von {questions.length}</span>}</>}
      zusatz={<>{title && <div className="ak-frage">{q.question}</div>}{intro}</>}
      fuss={sent ? 'Antwort gesendet' : <>
        {imFeld ? <span>{q.multiSelect ? 'Mehrere sind möglich. Oder schreib unten eine eigene Antwort.' : 'Oder schreib unten eine eigene Antwort.'}</span>
          : <input type="text" className="ak-feld" value={eigen} placeholder={otherPlaceholder ?? 'Eigene Antwort'} aria-label="Eigene Antwort" title="Enter sendet" onChange={(e) => setEigen(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); frei(eigen) } }} />}
        {viele && i > 0 && <button type="button" className="link-btn" onClick={() => setNr(i - 1)}>Zurück</button>}
        {secondary && <button type="button" className="link-btn" title={secondary.title} onClick={secondary.onClick}>{secondary.label}</button>}
      </>}
    >
      {q.options.map((o, k) => (
        <Wahl key={o.label} an={q.multiSelect ? a.selected.includes(k) : undefined} disabled={sent} tip={o.description} sub={q.recommended === k ? 'Empfohlen' : undefined} onClick={() => klick(k)}
          className={!q.multiSelect && a.selected.includes(k) ? 'gewaehlt' : undefined}>
          {o.label}{o.description && <small>{o.description}</small>}
        </Wahl>
      ))}
      {q.multiSelect && <button type="button" className="sbtn ak-ok" disabled={sent || !askAnswered(a)} onClick={() => fertig(a)}>Antworten</button>}
      {extra}
    </Karte>
  )
}
