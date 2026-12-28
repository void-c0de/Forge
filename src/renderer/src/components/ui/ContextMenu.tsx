// Welle 74: Rechtsklick-Menue - an der Maus, per Tastatur (Umschalt+F10 oder Kontextmenue-Taste) am Element, sonst wie jedes andere Menue.
import React, { useState } from 'react'
import Menu, { type MenuEntry } from './Menu'
import type { Anchor } from './Popover'

/** Kontextmenue per Tastatur: Umschalt+F10 oder die Kontextmenue-Taste. */
export function isContextMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)
}

interface MenuEvent { preventDefault(): void; stopPropagation(): void; target?: unknown; currentTarget?: unknown; clientX?: number; clientY?: number }
export interface OpenAt { x: number; y: number; viaKey: boolean }

/**
 * Rechtsklick und Tastatur oeffnen dasselbe Menue. open bekommt den Ort und ob per Tastatur geoeffnet wurde (dann bekommt der erste
 * Eintrag den Fokus). Nur Tasten auf dem Eintrag selbst zaehlen, nicht aus einem Feld darin.
 */
export function contextMenuHandlers(open: (viaKey: boolean, at: { x: number; y: number }) => void): { onContextMenu: (e: MenuEvent) => void; onKeyDown: (e: MenuEvent & { key: string; shiftKey: boolean }) => boolean } {
  return {
    onContextMenu: (e) => { e.preventDefault(); e.stopPropagation(); open(false, { x: e.clientX ?? 0, y: e.clientY ?? 0 }) },
    onKeyDown: (e) => {
      if (!isContextMenuKey(e) || e.target !== e.currentTarget) return false
      e.preventDefault()
      const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect?.()
      open(true, r ? { x: r.left + 12, y: r.bottom - 4 } : { x: 0, y: 0 })
      return true
    }
  }
}

export default function ContextMenu({ at, entries, onClose, label, className, children }: { at: OpenAt | Anchor; entries: MenuEntry[]; onClose: (viaKey: boolean) => void; label?: string; className?: string; children?: React.ReactNode }): React.JSX.Element {
  return <Menu anchor={at} entries={entries} onClose={onClose} label={label} className={className} focus={'viaKey' in at && !at.viaKey ? 'panel' : 'item'} before={children} />
}

/** Zustand fuer ein Kontextmenue: menu = Ort oder null. */
export function useContextMenu(): { at: OpenAt | null; open: (viaKey: boolean, at: { x: number; y: number }) => void; close: () => void } {
  const [at, setAt] = useState<OpenAt | null>(null)
  return { at, open: (viaKey, p) => setAt({ ...p, viaKey }), close: () => setAt(null) }
}
