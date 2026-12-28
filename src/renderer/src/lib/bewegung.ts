// Darf sich gerade etwas bewegen? Ohne Store und ohne React, damit auch die Handy-App die Bausteine (rollende Zahlen) benutzen kann.
const QUERY = '(prefers-reduced-motion: reduce)'
export const mq = (): MediaQueryList | null => { try { return window.matchMedia(QUERY) } catch { return null } }

/** Darf sich gerade etwas bewegen (z. B. weiches Scrollen ans Ende)? App.tsx setzt html[data-anim]. */
export function animOn(): boolean {
  if (typeof document === 'undefined' || document.documentElement.dataset.anim === 'off') return false
  return !mq()?.matches
}
