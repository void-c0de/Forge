// Chips ueber dem Textfeld: angehaengte Dateien und Bilder, grosse eingefuegte Texte. Ohne onRemove = nur Anzeige (Nachricht im Verlauf).
import React, { useEffect, useState } from 'react'
import { getApi } from '../../state/api'
import { basename } from '../../lib/paths'
import { isSendableImage } from '../../lib/dropfiles'
import { pasteSize, type PastedText } from '../../lib/pastechips'
import { Chevron, Icon } from '../ui/Icon'

/** Welle 31: Mini-Vorschau eines Bildes (data:-URL per IPC; gespeichertes Bild = file, sonst Pfad). */
export function ImageThumb({ file, path, name, className = 'attach-thumb' }: { file?: string; path?: string; name: string; className?: string }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    const f = getApi().files2.imageUrl
    if (!f || (!file && !path)) return
    void f(file ? { file } : { path: path! }).then((u) => { if (alive) setUrl(u) }).catch(() => {})
    return () => { alive = false }
  }, [file, path])
  return url ? <img className={className} src={url} alt={name} title={name} /> : <Icon name="image" />
}

/** Chips mit Dateinamen der Anhaenge; Tooltip = voller Pfad. onRemove fehlt = nur Anzeige (Chat-Verlauf). Bilder mit Vorschau. */
/** Welle 85 „Weiterbauen“: der Eintrag aus dem Gedächtnis, der an der nächsten Nachricht hängt. */
export function GedaechtnisChip({ titel, onRemove }: { titel: string; onRemove: () => void }): React.JSX.Element {
  return (
    <div className="attach-chips">
      <span className="attach-chip" title="Dieser Eintrag aus dem Gedächtnis liegt deiner Nachricht bei. Schreib dazu, was zu tun ist.">
        <Icon name="mark" size={14} />
        <span className="attach-name">Gedächtnis: {titel}</span>
        <button type="button" className="attach-x" title="Anhang entfernen" aria-label="Gedächtnis-Eintrag entfernen" onClick={onRemove}><Icon name="x" size={14} /></button>
      </span>
    </div>
  )
}

export function AttachmentChips({ paths, onRemove }: { paths: readonly string[]; onRemove?: (path: string) => void }): React.JSX.Element | null {
  if (paths.length === 0) return null
  return (
    <div className="attach-chips">
      {paths.map((p) => (
        <span key={p} className="attach-chip" title={p} data-file-path={p}>
          {isSendableImage(p) ? <ImageThumb path={p} name={basename(p)} /> : <Icon name="clip" size={14} />}
          <span className="attach-name">{isSendableImage(p) ? `Bild: ${basename(p)}` : basename(p)}</span>
          {onRemove && <button type="button" className="attach-x" title="Anhang entfernen" aria-label={`${basename(p)} entfernen`} onClick={() => onRemove(p)}><Icon name="x" size={14} /></button>}
        </span>
      ))}
    </div>
  )
}

/**
 * QoL: Chips fuer grosse Einfuegetexte ("Eingefügt: 240 Zeilen"). Aufklappen zeigt den Anfang, "Als Text" setzt den vollen
 * Text ins Feld, × entfernt ihn. Ohne Aktionen (onRemove fehlt) = nur Anzeige.
 */
export function PasteChips({ pastes, onRemove, onInline, initiallyOpen }: { pastes: PastedText[]; onRemove?: (p: PastedText) => void; onInline?: (p: PastedText) => void; initiallyOpen?: number }): React.JSX.Element | null {
  const [open, setOpen] = useState<number | null>(initiallyOpen ?? null)
  if (pastes.length === 0) return null
  const shown = pastes.find((p) => p.id === open)
  const preview = shown ? shown.text.split(/\r?\n/).slice(0, 40).join('\n') : ''
  return (
    <div className="paste-chips-wrap">
      <div className="attach-chips paste-chips">
        {pastes.map((p) => (
          <span key={p.id} className={`attach-chip paste-chip ${open === p.id ? 'open' : ''}`} title={`Eingefügter Text #${p.id} (${pasteSize(p.text)}). Im Feld steht nur ein Platzhalter – beim Senden geht der volle Text genau so mit, als hättest du ihn direkt eingefügt.`}>
            <button type="button" className="paste-toggle" aria-expanded={open === p.id} onClick={() => setOpen((o) => (o === p.id ? null : p.id))}
              title={open === p.id ? 'Vorschau wieder zuklappen' : 'Vorschau des eingefügten Textes aufklappen (die ersten 40 Zeilen)'}>
              <Chevron open={open === p.id} />
              <span className="attach-name">Eingefügt #{p.id}: {pasteSize(p.text)}</span>
            </button>
            {onInline && <button type="button" className="paste-inline" onClick={() => onInline(p)} title="Platzhalter durch den vollen Text ersetzen, um ihn im Eingabefeld zu bearbeiten">Als Text</button>}
            {onRemove && <button type="button" className="attach-x" title="Eingefügten Text entfernen (wird nicht gesendet)" aria-label={`Eingefügten Text #${p.id} entfernen`} onClick={() => onRemove(p)}><Icon name="x" size={14} /></button>}
          </span>
        ))}
      </div>
      {shown && (
        <pre className="paste-preview mono" aria-label={`Vorschau des eingefügten Textes #${shown.id}`}>{preview}{shown.text.split(/\r?\n/).length > 40 ? '\n…' : ''}</pre>
      )}
    </div>
  )
}
