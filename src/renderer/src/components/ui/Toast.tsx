// Welle 74: Hinweise stehen als EINE ruhige Zeile im Fluss - ueber dem Eingabefeld, ohne Eingabefeld oben im Bereich, bei offenem Dialog in
// diesem. Nie schwebend ueber Text oder Knoepfen (docs/design/DESIGN.md, Grundsatz 5).
import React, { useEffect } from 'react'
import { useStore, dismissToast, haltToast, weiterToast, type Toast } from '../../state/store'
import { useLayers, openDialogs } from '../../lib/layers'
import { Icon, type IconName } from './Icon'
import { IconButton } from './Button'

const ICON: Partial<Record<Toast['kind'], IconName>> = { error: 'warn', success: 'check' }

/** Welcher Hinweis steht gerade da? Der neueste; ein Fehler oder ein Knopf (z. B. „Rückgängig“) wird aber nicht von einer Nebensache verdraengt. */
export function pickToast(list: readonly Toast[]): Toast | null {
  const last = list[list.length - 1]
  if (!last) return null
  if (last.kind === 'error' || last.action) return last
  return [...list].reverse().find((t) => t.kind === 'error' || t.action) ?? last
}

/** Solange Maus oder Tastatur auf dem Hinweis steht, laeuft seine Zeit nicht weiter. */
export function useHalten(id: number | undefined): Pick<React.HTMLAttributes<HTMLElement>, 'onMouseEnter' | 'onMouseLeave' | 'onFocus' | 'onBlur'> {
  useEffect(() => () => { if (id !== undefined) weiterToast(id) }, [id]) // nicht mehr zu sehen: Zeit laeuft weiter
  if (id === undefined) return {}
  const halt = (): void => haltToast(id), weiter = (): void => weiterToast(id)
  return { onMouseEnter: halt, onFocus: halt, onMouseLeave: weiter, onBlur: weiter }
}

/** since: nur Hinweise, die danach kamen (ein Dialog zeigt nicht, was schon vor ihm im Fenster stand). */
export function ToastLine({ className, since = 0 }: { className?: string; since?: number }): React.JSX.Element | null {
  const t = useStore((s) => pickToast(since ? s.toasts.filter((x) => x.id > since) : s.toasts))
  const halten = useHalten(t?.id)
  if (!t) return null
  const icon = ICON[t.kind]
  return (
    <div key={t.id} className={`toast ${t.kind}${className ? ` ${className}` : ''}`} role={t.kind === 'error' ? 'alert' : 'status'} title={t.text} {...halten}>
      {icon && <Icon name={icon} />}
      <span className="toast-text">{t.text}</span>
      {t.action && <button type="button" className="toast-action" onClick={() => { dismissToast(t.id); t.action!.run() }}>{t.action.label}</button>}
      <IconButton icon="x" size={14} label="Hinweis schließen" className="toast-x" onClick={() => dismissToast(t.id)} />
    </div>
  )
}

/** Hinweis-Zeile im Fenster selbst: schweigt, solange ein Dialog offen ist (der zeigt sie dann). */
export function WindowToast({ className }: { className?: string }): React.JSX.Element | null {
  const covered = useLayers(() => openDialogs() > 0)
  return covered ? null : <ToastLine className={className} />
}
