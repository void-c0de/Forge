// Welle 18 (Paket B): Zoom-Stufen wie im Browser. Rein (ohne Electron/DOM): der Hauptprozess (Strg +/−/0, Strg+Mausrad,
// window:setZoom) und die Oberflaeche (Einstellungen, Befehls-Palette) rechnen mit denselben Funktionen.
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEPS } from './types'
export { ZOOM_MAX, ZOOM_MIN, ZOOM_STEPS }

/** Zoom auf die erlaubten Grenzen bringen (ZOOM_MIN..ZOOM_MAX), auf 2 Nachkommastellen runden; Unsinn -> 1 (100 %). */
export function clampZoom(f: unknown): number {
  const n = typeof f === 'number' ? f : typeof f === 'string' && f.trim() ? Number(f) : NaN
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) * 100) / 100
}

/**
 * Naechste Zoom-Stufe: dir 1 = groesser, -1 = kleiner, 0 = zurueck auf 100 %. Ein Wert zwischen zwei Stufen springt auf die
 * naechste Stufe in der gewuenschten Richtung; am Rand bleibt es beim Rand.
 */
export function stepZoom(current: number, dir: 1 | -1 | 0): number {
  if (dir === 0) return 1
  const c = clampZoom(current)
  if (dir > 0) return ZOOM_STEPS.find((s) => s > c + 0.001) ?? ZOOM_MAX
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < c - 0.001) return ZOOM_STEPS[i]
  return ZOOM_MIN
}

/** Anzeige "110 %". */
export function zoomPercent(f: number): string {
  return `${Math.round(clampZoom(f) * 100)} %`
}

/** Taste in der Form, die der Hauptprozess (Electron before-input-event) bzw. ein KeyboardEvent liefert. */
export interface ZoomKeyInput { key: string; code?: string; ctrl?: boolean; meta?: boolean; alt?: boolean }

/**
 * Ist die Taste ein Zoom-Kuerzel? +1 = groesser (Strg + "+", auch Ziffernblock, und Strg + "=" auf der US-Taste "="),
 * −1 = kleiner (Strg + "-"), 0 = 100 % (Strg + 0); sonst null. Ohne Alt - Strg+Alt ist unter Windows AltGr (Sonderzeichen).
 * Strg+Umschalt+0 auf deutscher Tastatur ergibt "=" auf der Taste 0 und zoomt deshalb nicht.
 */
export function zoomKeyDir(i: ZoomKeyInput): 1 | -1 | 0 | null {
  if (!(i.ctrl || i.meta) || i.alt) return null
  if (i.key === '+' || (i.key === '=' && i.code === 'Equal')) return 1
  if (i.key === '-') return -1
  if (i.key === '0') return 0
  return null
}
