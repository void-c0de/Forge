// Welle 74: ein Dialog fuer alle - Hintergrund, Kopf, Escape, Klick daneben, Fokus bleibt drin und kehrt danach zurueck.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Portal from './Portal'
import { IconButton } from './Button'
import { ToastLine } from './Toast'
import { getState } from '../../state/store'
import { haltTab, useLayer, useLayers, topDialog, useReturnFocus } from '../../lib/layers'

export interface DialogProps {
  title?: React.ReactNode
  /** Text neben/unter dem Titel */
  note?: React.ReactNode
  /** Bild vor dem Titel (Logo) */
  zeichen?: React.ReactNode
  /** weitere Elemente im Kopf (vor dem Schliessen-Knopf) */
  extra?: React.ReactNode
  /** Name fuer Bildschirmleser (Standard: title, wenn es Text ist) */
  label?: string
  onClose: () => void
  children: React.ReactNode
  /** Knoepfe unten */
  actions?: React.ReactNode
  className?: string
  overlayClassName?: string
  size?: 'small' | 'normal'
  closeTitle?: string
  /** Escape, Klick daneben und Schliessen-Knopf gesperrt (Aktion laeuft) */
  busy?: boolean
  /** Klick neben den Dialog schliesst nicht (ungespeicherte Eingabe) */
  keepOnBackdrop?: boolean
  /** ohne Kopfzeile (Befehls-Palette) */
  bare?: boolean
  /** Schon geschlossen, verblasst nur noch: keine Ebene mehr, kein Fokus, keine Klicks (das Verblassen macht das CSS) */
  geht?: boolean
}

export default function Dialog({ title, note, zeichen, extra, label, onClose, children, actions, className, overlayClassName, size = 'normal', closeTitle = 'Schließen (Esc)', busy, keepOnBackdrop, bare, geht = false }: DialogProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const close = (): void => { if (!busy) onClose() }
  const layer = useLayer((t) => !!ref.current?.contains(t), close, { modal: true, active: !geht })
  const isTop = useLayers(() => topDialog() === layer.current && layer.current !== null)
  const [since] = useState(() => getState().toasts.at(-1)?.id ?? 0)
  // vor useReturnFocus: sonst laege der Fokus noch im verblassenden Fenster und kehrte nicht zurueck
  useLayoutEffect(() => { const a = document.activeElement as HTMLElement | null; if (geht && a && ref.current?.contains(a)) a.blur() }, [geht])
  useReturnFocus(!geht)
  useEffect(() => {
    const el = ref.current
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
  }, [])
  return (
    <Portal>
      {/* Mausdruck (nicht Klick): wer im Dialog Text markiert und die Maus daneben loslaesst, verliert seine Eingabe nicht. preventDefault: sonst naehme
          der Browser dem Feld den Fokus gleich wieder weg, der gerade dorthin zurueckkehrt. detail: der zweite Druck eines Doppelklicks auf den Knopf,
          der den Dialog oeffnet, trifft schon den Hintergrund und schloesse ihn sofort. */}
      <div className={`overlay${overlayClassName ? ` ${overlayClassName}` : ''}${geht ? ' geht' : ''}`} aria-hidden={geht || undefined} onMouseDown={(e) => { if (e.target !== e.currentTarget || keepOnBackdrop) return; e.preventDefault(); if (e.detail < 2) close() }}>
        <div ref={ref} className={`dialog${size === 'small' ? ' small' : ''}${className ? ` ${className}` : ''}`} role={geht ? undefined : 'dialog'} aria-modal={geht ? undefined : true} tabIndex={-1}
          aria-label={label ?? (typeof title === 'string' ? title : undefined)} onKeyDown={(e) => haltTab(ref.current, e)}>
          {!bare && (
            <div className="dialog-head">
              {zeichen}
              <div className="dialog-heading">
                <h2 className="dialog-title">{title}</h2>
                {note && <div className="dialog-note">{note}</div>}
              </div>
              {extra}
              <IconButton icon="x" label={closeTitle} disabled={busy} onClick={close} />
            </div>
          )}
          {children}
          {isTop && <ToastLine className="in-dialog" since={since} />}
          {actions && <div className="dialog-actions">{actions}</div>}
        </div>
      </div>
    </Portal>
  )
}
