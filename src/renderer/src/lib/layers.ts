// Welle 74: Stapel aller offenen Ebenen (Menues, kleine Fenster, Dialoge). Vorher hatte jede Stelle eigene Zuhoerer fuer "Klick ausserhalb"
// und Escape (9-mal gebaut, 9-mal etwas anders). Jetzt gilt ueberall dasselbe:
//   - Escape schliesst genau die oberste Ebene und wandert nicht weiter (sonst ging darunter gleich noch ein Fenster zu).
//   - Ein Mausdruck ausserhalb schliesst alle Ebenen ueber dem Ziel; Dialoge schliessen nur ueber ihren eigenen Hintergrund.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type React from 'react'

export interface Layer {
  /** Gehoert das Ziel zu dieser Ebene (Flaeche selbst oder ihr Ausloeser)? */
  contains: (target: Node) => boolean
  close: (viaKey: boolean) => void
  /** Dialog: haelt alles darunter offen und reagiert nicht auf Klicks ausserhalb. */
  modal: boolean
  /** Reihenfolge des Oeffnens (groesser = weiter oben) */
  order?: number
}

const stack: Layer[] = []
const subs = new Set<() => void>()
let version = 0
let opened = 0
const changed = (): void => { version++; subs.forEach((f) => f()) }

function onDown(e: MouseEvent): void {
  const target = e.target as Node | null
  if (!target) return
  for (const l of [...stack].reverse()) {
    if (l.modal || l.contains(target)) return
    l.close(false)
  }
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  const top = stack[stack.length - 1]
  if (!top) return
  e.preventDefault()
  e.stopPropagation()
  top.close(true)
}

/** Ebene anmelden; Rueckgabe = abmelden. */
export function pushLayer(l: Layer): () => void {
  if (stack.length === 0) {
    document.addEventListener('mousedown', onDown, true) // Fangphase: auch wenn ein Element den Mausdruck anhaelt
    document.addEventListener('keydown', onKey)
  }
  const order = (l.order ??= ++opened)
  const above = stack.findIndex((x) => (x.order ?? 0) > order)
  stack.splice(above < 0 ? stack.length : above, 0, l)
  changed()
  return () => {
    const i = stack.indexOf(l)
    if (i < 0) return
    stack.splice(i, 1)
    if (stack.length === 0) {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
    changed()
  }
}

/** Ebene fuer die Lebensdauer des Bauteils. active=false = gerade nicht (z. B. geschlossen). */
export function useLayer(contains: (target: Node) => boolean, close: (viaKey: boolean) => void, o: { modal?: boolean; active?: boolean } = {}): React.RefObject<Layer | null> {
  const latest = useRef({ contains, close })
  latest.current = { contains, close }
  const self = useRef<Layer | null>(null)
  const active = o.active !== false
  const modal = o.modal === true
  // Rang beim Zeichnen vergeben: Dialog und Menue darin koennen gleichzeitig erscheinen, und Effekte laufen von innen nach aussen
  const order = useRef(0)
  if (!active) order.current = 0
  else if (!order.current) order.current = ++opened
  useLayoutEffect(() => {
    if (!active) return
    const l: Layer = { contains: (t) => latest.current.contains(t), close: (k) => latest.current.close(k), modal, order: order.current }
    self.current = l
    const off = pushLayer(l)
    return () => { self.current = null; off() }
  }, [active, modal])
  return self
}

/** Zahl der offenen Dialoge (der Hinweis-Streifen steht dann im obersten Dialog, sonst laege er dahinter). */
export function openDialogs(): number { return stack.filter((l) => l.modal).length }
export function topDialog(): Layer | null { return [...stack].reverse().find((l) => l.modal) ?? null }
export function useLayers<T>(pick: () => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, pick, pick)
}
/** Nur fuer Tests: Stand des Stapels. */
export function layerCount(): number { return stack.length }

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
/** Tab bleibt in dieser Flaeche (onKeyDown eines Dialogs): nach dem letzten Element kommt wieder das erste. */
export function haltTab(el: HTMLElement | null, e: React.KeyboardEvent): void {
  if (e.key !== 'Tab' || !el || !el.contains(e.target as Node)) return
  const f = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.offsetParent !== null || x === document.activeElement)
  if (!f.length) { e.preventDefault(); return }
  const first = f[0]
  const last = f[f.length - 1]
  const jetzt = document.activeElement as HTMLElement
  // Steht der Fokus auf einer Flaeche statt auf einem Element (Dialog selbst, Rollbereich), geht Umschalt+Tab zum letzten Knopf
  if (e.shiftKey && (jetzt === first || !f.includes(jetzt))) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && jetzt === last) { e.preventDefault(); first.focus() }
}

/** Beim Schliessen bekommt das Element den Tastatur-Fokus zurueck, das ihn vor dem Oeffnen hatte. ersatz: falls es das nicht mehr gibt (ein
 *  Menuepunkt), zum Beispiel der Knopf, an dem das Fenster haengt. */
export function useReturnFocus(active: boolean, ersatz?: () => HTMLElement | null): void {
  // schon beim ersten Zeichnen merken: danach nimmt sich ein autoFocus-Feld bzw. der erste Eintrag den Fokus
  const [before] = useState<HTMLElement | null>(() => (typeof document === 'undefined' ? null : ((document.activeElement as HTMLElement | null) ?? null)))
  useEffect(() => {
    if (!active || !before) return
    return () => {
      const now = document.activeElement
      // nur, wenn der Fokus sonst verloren ginge (auf dem entfernten Element bzw. body) - nie jemandem wegnehmen, der ihn schon hat
      if (now && now !== document.body && now.isConnected) return
      const ziel = before.isConnected && before !== document.body ? before : ersatz?.()
      ziel?.focus?.()
    }
  }, [active, before]) // eslint-disable-line react-hooks/exhaustive-deps
}
