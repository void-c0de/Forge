// Welle 18d: bytegenaue Anzeige von Ausgaben (Werkzeuge, Terminal, Syntaxpruefung, Diff, Vorschau).
// - Text bleibt Zeichen fuer Zeichen gleich (pre-wrap, Monospace, tab-size 4); nur Steuerzeichen werden sichtbar (␀, ␛ …).
// - Lange Texte werden nie still gekuerzt: sichtbarer Hinweis „… (N Zeichen gekürzt, vollständig anzeigen)“ zum Aufklappen.
// - „Kopieren“ liefert das Original aus data-raw (nicht den angezeigten Text mit Steuerzeichen-Bildern).
// Ohne Hooks (aufklappen ueber <details>), damit die Anzeige auch statisch gerendert und getestet werden kann.
import React from 'react'
import { visibleControls, clipText, clipLabel, encodeRaw, copySource, DISPLAY_LIMIT } from '../lib/exact'
import { copyText } from './Markdown'
import { toast } from '../state/store'

/** Kopieren-Knopf: liest das Original aus dem naechsten [data-raw] (Code-Block, Ausgabe) und meldet Erfolg am Knopf. */
export function copyRawFrom(btn: HTMLElement): Promise<boolean> {
  return copyText(copySource(btn)).then((ok) => {
    if (!ok) { toast('Kopieren nicht möglich – bitte den Text markieren und mit Strg C kopieren.', 'error'); return false }
    btn.textContent = 'Kopiert'
    btn.classList.add('done')
    setTimeout(() => { btn.textContent = 'Kopieren'; btn.classList.remove('done') }, 1400)
    return true
  })
}

export function CopyRawButton({ title = 'Genau diesen Text kopieren (Original, ohne Zeilennummern)' }: { title?: string }): React.JSX.Element {
  return <button type="button" className="exact-copy" title={title} aria-label="Kopieren" onClick={(e) => { e.stopPropagation(); void copyRawFrom(e.currentTarget) }}>Kopieren</button>
}

/**
 * Ausgabe als <pre>: exakt, mit sichtbarer Kuerzung ab `limit` Zeichen. `toHtml` (optional) wandelt den sichtbaren Text in HTML
 * (z. B. klickbare Pfade) und MUSS selbst escapen. `copy` zeigt einen Kopieren-Knopf (Original).
 */
export function ExactPre({ text, className = '', limit = DISPLAY_LIMIT, toHtml, copy = false, empty }: {
  text: string; className?: string; limit?: number; toHtml?: (visible: string) => string; copy?: boolean; empty?: string
}): React.JSX.Element {
  const { head, rest } = clipText(text, limit)
  const part = (s: string, cls: string): React.JSX.Element => {
    const v = visibleControls(s)
    return toHtml ? <pre className={`mono exact ${cls}`} dangerouslySetInnerHTML={{ __html: toHtml(v) }} /> : <pre className={`mono exact ${cls}`}>{v}</pre>
  }
  return (
    <div className={`exact-wrap ${className}`} data-raw={encodeRaw(text)}>
      {copy && text && <CopyRawButton />}
      {text === '' && empty !== undefined ? <pre className="mono exact exact-head muted">{empty}</pre> : part(head, 'exact-head')}
      {rest && (
        <details className="exact-more">
          <summary title="Nur die Anzeige ist gekürzt – aufklappen zeigt den Rest">{clipLabel(rest.length)}</summary>
          {part(rest, 'exact-rest')}
        </details>
      )}
    </div>
  )
}

/** Einzeilige Kurzfassung (z. B. erste Fehlerzeile): Kuerzung immer mit „…“ markiert, Steuerzeichen sichtbar. */
export function clipLine(s: string, max: number): string {
  const v = visibleControls(s)
  return v.length > max ? `${v.slice(0, max)}…` : v
}

export { DISPLAY_LIMIT }
