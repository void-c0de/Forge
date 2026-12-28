// Welle 74: Platz fuer schwebende Flaechen (Menues, kleine Fenster, Tooltips) - rein gerechnet, ohne DOM testbar.
// Grundsatz (docs/design/DESIGN.md, Punkt 5): am Fensterrand wird gedreht, nie abgeschnitten.

export interface Box { left: number; top: number; right: number; bottom: number }
export type Placement = 'bottom-start' | 'bottom-end' | 'bottom' | 'top-start' | 'top-end' | 'top' | 'right-start' | 'point'
export interface Placed { left: number; top: number; maxHeight: number; flipped: boolean }

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, Math.max(lo, hi)))

/**
 * a = Anker (bei 'point' ein Punkt: left = right, top = bottom), w/h = Groesse der Flaeche, vw/vh = Fenster.
 * Passt sie auf der gewuenschten Seite nicht, kommt sie auf die andere, wenn dort mehr Platz ist; danach bleibt sie im Fenster.
 */
export function place(a: Box, w: number, h: number, vw: number, vh: number, where: Placement, gap = 6, margin = 8): Placed {
  if (where === 'right-start') {
    const right = a.right + gap
    const left = a.left - gap - w
    const flipped = right + w > vw - margin && left >= margin
    return { left: Math.round(clamp(flipped ? left : right, margin, vw - w - margin)), top: Math.round(clamp(a.top, margin, vh - h - margin)), maxHeight: vh - 2 * margin, flipped }
  }
  const g = where === 'point' ? 0 : gap
  const below = vh - margin - (a.bottom + g)
  const above = a.top - g - margin
  const wantTop = where.startsWith('top')
  const useTop = wantTop ? !(h > above && below > above) : h > below && above > below
  const maxHeight = Math.max(80, useTop ? above : below)
  const hh = Math.min(h, maxHeight)
  const top = useTop ? a.top - g - hh : a.bottom + g
  let left = where.endsWith('-end') ? a.right - w : where === 'top' || where === 'bottom' ? (a.left + a.right) / 2 - w / 2 : a.left
  if (where === 'point' && left + w > vw - margin && a.left - w >= margin) left = a.left - w // wie jedes Kontextmenue: nach links aufklappen
  return { left: Math.round(clamp(left, margin, vw - w - margin)), top: Math.round(clamp(top, margin, vh - hh - margin)), maxHeight: Math.floor(maxHeight), flipped: useTop !== wantTop }
}
