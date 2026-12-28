// EINE ruhige Karte fuer alles, worauf Forge vom Benutzer wartet: Rueckfrage, Freigabe, Schleife, Plan, Fortsetzen, Pruefung, Hooks.
// Aussehen und Wortlaut nach der Vorlage (.ask .aq .ao): Frage, Moeglichkeiten als Zeilen, darunter „Oder schreib unten …“.
// Tastatur in der Karte: 1-9 waehlt, Pfeile wandern, jeder Buchstabe springt ins Eingabefeld.
import React, { useEffect, useRef } from 'react'
import { Icon } from '../ui/Icon'
import { meldeAntwortZiel } from '../../state/anfragen'

const FELD = '.composer textarea'

/** Eigene Antwort ueber das Eingabefeld annehmen, solange die Karte steht. */
export function useAntwortImFeld(antworte: ((text: string) => void) | null | undefined, platzhalter = 'Eigene Antwort', knopf = 'Antworten'): void {
  const f = useRef(antworte)
  f.current = antworte
  const an = !!antworte
  useEffect(() => (an ? meldeAntwortZiel({ platzhalter, knopf, antworte: (t) => f.current?.(t) }) : undefined), [an, platzhalter, knopf])
}

export interface KarteProps {
  titel: React.ReactNode
  name?: string
  /** leise Zeile unter dem Titel */
  zusatz?: React.ReactNode
  /** leiser Satz ganz unten */
  fuss?: React.ReactNode
  /** Rand in Signalfarbe (Standard: Forge wartet auf dich) */
  wartet?: boolean
  /** Schreibmarke in die Karte setzen, wenn gerade niemand schreibt */
  holen?: boolean
  className?: string
  onTaste?: (e: React.KeyboardEvent) => void
  children?: React.ReactNode
}
export function Karte({ titel, name, zusatz, fuss, wartet = true, holen, className, onTaste, children }: KarteProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!holen) return
    const a = document.activeElement
    const schreibt = a instanceof HTMLElement && (a.matches('input, textarea, [contenteditable="true"]') || !!a.closest('.pop, .dialog'))
    if (!schreibt) ref.current?.focus({ preventScroll: true })
  }, [holen])
  const taste = (e: React.KeyboardEvent): void => {
    onTaste?.(e)
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).matches('input, textarea, select')) return
    const zeilen = Array.from(ref.current?.querySelectorAll<HTMLElement>('.ao:not(:disabled)') ?? [])
    if (/^[1-9]$/.test(e.key)) { const z = zeilen[Number(e.key) - 1]; if (z) { e.preventDefault(); z.click() } return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!zeilen.length) return
      e.preventDefault()
      const i = zeilen.indexOf(document.activeElement as HTMLElement)
      zeilen[e.key === 'ArrowDown' ? (i + 1) % zeilen.length : i <= 0 ? zeilen.length - 1 : i - 1]!.focus()
      return
    }
    // Wer lostippt, meint das Eingabefeld (die Taste selbst schreibt der Browser dann dort hinein)
    if (e.key.length === 1 && e.key !== ' ') document.querySelector<HTMLTextAreaElement>(FELD)?.focus()
  }
  // Beantwortet und weg: die Schreibmarke zurueck ins Eingabefeld
  const danach = (): void => { setTimeout(() => { if (!ref.current && (document.activeElement === document.body || !document.activeElement)) document.querySelector<HTMLTextAreaElement>(FELD)?.focus({ preventScroll: true }) }, 0) }
  return (
    <div ref={ref} onClick={danach} className={`karte${wartet ? ' wartet' : ''}${className ? ` ${className}` : ''}`} role="group" aria-label={name ?? (typeof titel === 'string' ? titel : 'Rückfrage')} tabIndex={-1} onKeyDown={taste}>
      <div className="aq">{titel}</div>
      {zusatz && <div className="ak-zusatz">{zusatz}</div>}
      {children}
      {fuss && <div className="ak-fuss">{fuss}</div>}
    </div>
  )
}

export interface WahlProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  /** leise rechts daneben */
  sub?: React.ReactNode
  tip?: string
  /** angehakt (Mehrfachauswahl): undefined = einfache Zeile, die sofort antwortet */
  an?: boolean
}
export function Wahl({ sub, tip, an, children, className, ...rest }: WahlProps): React.JSX.Element {
  return (
    <button type="button" className={`ao${className ? ` ${className}` : ''}`} title={tip} {...(an === undefined ? {} : { role: 'checkbox', 'aria-checked': an })} {...rest}>
      {an !== undefined && <span className={`hk${an ? ' an' : ''}`} aria-hidden><Icon name="check" size={12} /></span>}
      <span className="ao-text">{children}</span>
      {sub && <span className="dim">{sub}</span>}
    </button>
  )
}
