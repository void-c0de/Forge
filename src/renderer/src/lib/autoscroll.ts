// Welle 18 Paket A: Mittelklick-Schnellscrollen - Ersatz, falls Chromiums eigenes Verfahren (Blink-Schalter MiddleClickAutoscroll,
// src/main/blink.ts) nicht greift. Erkennung ohne Raten: Chromium unterdrueckt das auxclick, sobald es selbst scrollt. Kommt nach
// dem ersten Mittelklick doch ein auxclick, scrollt Forge ab dann selbst: Anker-Symbol in Forge-Lila, Tempo nach Abstand zum
// Anker, Ende mit Klick, Esc, Mausrad oder einer Taste. Nie in Eingabefeldern (Linux: Mittelklick = Einfuegen), Links, Zeichenflaechen.
// Einstellung ui.middleClickScroll (Standard an); aus = auch Chromiums Verfahren wird unterdrueckt (wirkt sofort, ohne Neustart).
import { naechsterSchlag, schlagAbsagen } from './takt'

/** Totzone um den Anker in px: darin steht das Scrollen still (wie in Chrome). */
export const DEAD_ZONE = 12
/** Hoechsttempo in px/s. */
export const MAX_SPEED = 6000
/** Gedrueckt halten und ziehen: ab hier endet das Scrollen beim Loslassen (sonst Klick-Modus bis zum naechsten Klick). */
const HOLD_MS = 500

export type NativeState = 'unknown' | 'works' | 'broken'

/** Tempo (px/s, mit Vorzeichen) aus dem Abstand zum Anker: sanfter Anfang, schneller je weiter weg, begrenzt. */
export function autoscrollSpeed(delta: number): number {
  const d = Math.abs(delta) - DEAD_ZONE
  if (!Number.isFinite(d) || d <= 0) return 0
  return Math.sign(delta) * Math.min(MAX_SPEED, 1.2 * Math.pow(d, 1.45))
}

/** Mindestschnittstelle eines Elements (im Test einfache Objekte). */
export interface ElLike {
  tagName?: string
  parentElement?: ElLike | null
  closest?(selector: string): unknown
  isContentEditable?: boolean
  scrollTop: number
  scrollLeft: number
  scrollHeight: number
  scrollWidth: number
  clientHeight: number
  clientWidth: number
  isConnected?: boolean
}

/** Eingabefelder: Mittelklick fuegt unter Linux die Auswahl ein - dort nie scrollen (auch Chromiums Verfahren nicht). */
export const EDITABLE_SELECTOR = 'input, textarea, select, option, [contenteditable]:not([contenteditable="false"])'
/** Mittelklick hier nie abfangen: Eingabefelder, Links (neuer Tab), Medien, Zeichenflaechen (canvas), iframes, ausdruecklich ausgenommen. */
export const AUTOSCROLL_BLOCK_SELECTOR = `${EDITABLE_SELECTOR}, a[href], video, audio, canvas, iframe, [data-no-autoscroll]`

function matches(el: ElLike, selector: string): boolean {
  try {
    return typeof el.closest === 'function' ? !!el.closest(selector) : false
  } catch {
    return true
  }
}

export function isEditableTarget(el: ElLike | null | undefined): boolean {
  if (!el) return false
  return el.isContentEditable === true || matches(el, EDITABLE_SELECTOR)
}

export function isAutoscrollBlocked(el: ElLike | null | undefined): boolean {
  if (!el) return true
  if (el.isContentEditable) return true
  return matches(el, AUTOSCROLL_BLOCK_SELECTOR)
}

const SCROLLS = new Set(['auto', 'scroll', 'overlay'])

/** Naechster Vorfahr, der sich per Maus scrollen laesst (overflow auto/scroll und wirklich mehr Inhalt). */
export function findScrollable(
  el: ElLike | null | undefined,
  style: (e: ElLike) => { overflowY: string; overflowX: string }
): { el: ElLike; canX: boolean; canY: boolean } | null {
  for (let e = el ?? null, i = 0; e && i < 60; e = e.parentElement ?? null, i++) {
    let st: { overflowY: string; overflowX: string }
    try { st = style(e) } catch { continue }
    const canY = SCROLLS.has(st.overflowY) && e.scrollHeight > e.clientHeight + 1
    const canX = SCROLLS.has(st.overflowX) && e.scrollWidth > e.clientWidth + 1
    if (canX || canY) return { el: e, canX, canY }
  }
  return null
}

/** Richtung fuer Cursor und Anker-Symbol ('' = in der Totzone). */
export function scrollDirection(dx: number, dy: number): '' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' {
  const v = Math.abs(dy) > DEAD_ZONE ? (dy < 0 ? 'n' : 's') : ''
  const h = Math.abs(dx) > DEAD_ZONE ? (dx < 0 ? 'w' : 'e') : ''
  return (v + h) as '' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
}

// ---------------------------------------------------------------------------
// Steuerung (DOM ueber deps - im Test Attrappen, in der App window/document)
// ---------------------------------------------------------------------------

interface EvLike {
  type: string
  button?: number
  clientX?: number
  clientY?: number
  key?: string
  target?: unknown
  defaultPrevented?: boolean
  preventDefault(): void
  stopPropagation(): void
}

export interface MarkerLike {
  className: string
  style: { left: string; top: string }
  innerHTML: string
  remove(): void
  setAttribute(name: string, value: string): void
}

export interface AutoscrollDeps {
  addEventListener(type: string, fn: (e: EvLike) => void, capture: boolean): void
  removeEventListener(type: string, fn: (e: EvLike) => void, capture: boolean): void
  requestAnimationFrame(fn: (t: number) => void): number
  cancelAnimationFrame(id: number): void
  setTimeout(fn: () => void, ms: number): unknown
  now(): number
  style(e: ElLike): { overflowY: string; overflowX: string }
  /** Anker-Symbol anlegen (im DOM sichtbar machen). */
  createMarker(): MarkerLike
  /** Zustand fuer CSS (Cursor) und E2E-Pruefung: data-middle-scroll am <html>. */
  setRootState(native: NativeState, dir: string | null): void
  /** Einstellung ui.middleClickScroll (Standard an). */
  enabled(): boolean
  /**
   * Mittelklick in ein Eingabefeld: Chromiums eigenes Scrollen (Blink-Schalter) startet sonst auch dort - unter Linux wuerde
   * dann nach dem Einfuegen die Mausbewegung den Bereich scrollen und die naechste Taste verschluckt. Abhilfe (im gebauten
   * Electron geprueft): die scrollbaren Vorfahren fuer diesen einen Klick auf overflow:hidden setzen (Platz fuer den Balken
   * bleibt), danach sofort zurueck. Einfuegen und Schreibmarke bleiben unberuehrt.
   */
  shieldEditable?(el: ElLike): void
}

interface Active {
  scroller: ElLike
  canX: boolean
  canY: boolean
  ax: number
  ay: number
  px: number
  py: number
  started: number
  hold: boolean // Taste noch gedrueckt (gedrueckt halten und ziehen)
  moved: boolean
  last: number
  accX: number
  accY: number
  raf: number
  marker: MarkerLike
  dir: string
}

const ANCHOR_SVG =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.5" class="as-ring"/>' +
  '<path class="as-n" d="M16 5.5l4.2 5h-8.4z"/><path class="as-s" d="M16 26.5l4.2-5h-8.4z"/>' +
  '<path class="as-w" d="M5.5 16l5-4.2v8.4z"/><path class="as-e" d="M26.5 16l-5-4.2v8.4z"/><circle cx="16" cy="16" r="2.2" class="as-dot"/></svg>'

export interface AutoscrollHandle {
  stop(): void
  state(): { native: NativeState; active: boolean }
  dispose(): void
}

/** Ersatz-Scrollen und Erkennung einhaengen. Liefert Griff zum Beenden (dispose) - App ruft das einmal beim Start auf. */
export function installAutoscroll(deps: AutoscrollDeps): AutoscrollHandle {
  let native: NativeState = 'unknown'
  let pending: { scroller: { el: ElLike; canX: boolean; canY: boolean }; x: number; y: number } | null = null
  let active: Active | null = null
  let swallowUntil = 0 // Klick, der das Scrollen beendet hat, nicht an die Oberflaeche weitergeben

  const publish = (): void => deps.setRootState(native, active ? active.dir || 'idle' : null)

  const stop = (): void => {
    if (!active) return
    deps.cancelAnimationFrame(active.raf)
    try { active.marker.remove() } catch { /* schon weg */ }
    active = null
    publish()
  }

  const frame = (t: number): void => {
    const a = active
    if (!a) return
    if (a.scroller.isConnected === false) { stop(); return }
    const dt = Math.max(0, Math.min(0.05, (t - a.last) / 1000))
    a.last = t
    const dx = a.px - a.ax
    const dy = a.py - a.ay
    a.accX += (a.canX ? autoscrollSpeed(dx) : 0) * dt
    a.accY += (a.canY ? autoscrollSpeed(dy) : 0) * dt
    const sx = Math.trunc(a.accX)
    const sy = Math.trunc(a.accY)
    if (sx) { a.scroller.scrollLeft += sx; a.accX -= sx }
    if (sy) { a.scroller.scrollTop += sy; a.accY -= sy }
    const dir = scrollDirection(a.canX ? dx : 0, a.canY ? dy : 0)
    if (dir !== a.dir) {
      a.dir = dir
      a.marker.className = `w18-autoscroll-anchor${dir ? ` dir-${dir}` : ''}${a.canX ? ' can-x' : ''}${a.canY ? ' can-y' : ''}`
      publish()
    }
    a.raf = deps.requestAnimationFrame(frame)
  }

  const start = (s: { el: ElLike; canX: boolean; canY: boolean }, x: number, y: number, hold: boolean): void => {
    stop()
    const marker = deps.createMarker()
    marker.className = `w18-autoscroll-anchor${s.canX ? ' can-x' : ''}${s.canY ? ' can-y' : ''}`
    marker.setAttribute('aria-hidden', 'true')
    marker.innerHTML = ANCHOR_SVG
    marker.style.left = `${x}px`
    marker.style.top = `${y}px`
    const now = deps.now()
    active = { scroller: s.el, canX: s.canX, canY: s.canY, ax: x, ay: y, px: x, py: y, started: now, hold, moved: false, last: now, accX: 0, accY: 0, raf: 0, marker, dir: '' }
    active.raf = deps.requestAnimationFrame(frame)
    publish()
  }

  const near = (x: number, y: number, ax: number, ay: number): boolean => Math.abs(x - ax) <= DEAD_ZONE && Math.abs(y - ay) <= DEAD_ZONE

  const onDown = (e: EvLike): void => {
    if (active) {
      // Jeder Klick beendet das Scrollen (wie in Chrome) - der Klick selbst loest nichts aus
      e.preventDefault()
      e.stopPropagation()
      stop()
      swallowUntil = deps.now() + 800
      return
    }
    if (e.button !== 1) return
    const target = e.target as ElLike | null
    if (target && isEditableTarget(target)) {
      if (native !== 'broken') deps.shieldEditable?.(target)
      return
    }
    if (isAutoscrollBlocked(target)) return
    const s = findScrollable(target, deps.style)
    if (!s) return
    if (!deps.enabled()) { e.preventDefault(); return } // ausgeschaltet: auch Chromiums eigenes Scrollen unterdruecken
    if (native === 'works') return // Chromium scrollt selbst
    if (native === 'broken') { e.preventDefault(); start(s, e.clientX ?? 0, e.clientY ?? 0, true); return }
    pending = { scroller: s, x: e.clientX ?? 0, y: e.clientY ?? 0 }
  }
  /** Spaet (Bubble-Phase): hat ein anderer Handler den Mittelklick abgefangen, startet Chromium nichts - dann nicht werten. */
  const onDownLate = (e: EvLike): void => {
    if (e.button === 1 && pending && e.defaultPrevented) pending = null
  }

  const onUp = (e: EvLike): void => {
    if (active && active.hold && e.button === 1) {
      e.preventDefault()
      // Gedrueckt gehalten und gezogen: Loslassen beendet; kurzer Klick: weiter scrollen, bis zum naechsten Klick
      if (active.moved || deps.now() - active.started > HOLD_MS) stop()
      else active.hold = false
      return
    }
    if (e.button === 1 && pending) {
      const p = pending
      // Ohne Chromiums Scrollen folgt das auxclick noch in derselben Aufgabe; kam keins, scrollt Chromium selbst
      deps.setTimeout(() => {
        if (pending === p) { pending = null; native = 'works'; publish() }
      }, 0)
    }
  }

  const onAux = (e: EvLike): void => {
    if (deps.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); swallowUntil = 0; return }
    if (e.button !== 1 || !pending) return
    const p = pending
    pending = null
    native = 'broken'
    publish()
    // Erster Mittelklick ohne Chromiums Scrollen: Ersatz sofort im Klick-Modus starten (Maus steht noch am Anker)
    if (deps.enabled() && near(e.clientX ?? p.x, e.clientY ?? p.y, p.x, p.y)) start(p.scroller, p.x, p.y, false)
  }

  const onClick = (e: EvLike): void => {
    if (deps.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); swallowUntil = 0 }
  }

  const onMove = (e: EvLike): void => {
    if (!active) return
    active.px = e.clientX ?? active.px
    active.py = e.clientY ?? active.py
    if (!near(active.px, active.py, active.ax, active.ay)) active.moved = true
  }

  const onKey = (e: EvLike): void => {
    if (!active) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
    stop()
  }

  const onContext = (e: EvLike): void => {
    if (!active) return
    e.preventDefault()
    stop()
  }

  const onEnd = (): void => stop()

  const handlers: [string, (e: EvLike) => void, boolean][] = [
    ['mousedown', onDown, true], ['mousedown', onDownLate, false], ['mouseup', onUp, true], ['auxclick', onAux, true], ['click', onClick, true],
    ['mousemove', onMove, true], ['keydown', onKey, true], ['contextmenu', onContext, true], ['wheel', onEnd, true], ['blur', onEnd, false]
  ]
  for (const [t, fn, c] of handlers) deps.addEventListener(t, fn, c)
  publish()

  return {
    stop,
    state: () => ({ native, active: !!active }),
    dispose: () => {
      stop()
      for (const [t, fn, c] of handlers) deps.removeEventListener(t, fn, c)
    }
  }
}

/** In der App: window/document als Abhaengigkeiten; enabled liest die Einstellung bei jedem Klick (wirkt sofort). */
export function startAutoscroll(enabled: () => boolean): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined
  const root = document.documentElement
  const h = installAutoscroll({
    addEventListener: (t, fn, c) => window.addEventListener(t, fn as unknown as EventListener, { capture: c, passive: t === 'wheel' }),
    removeEventListener: (t, fn, c) => window.removeEventListener(t, fn as unknown as EventListener, { capture: c }),
    requestAnimationFrame: naechsterSchlag, // gemeinsamer Takt: hoechstens 60 Bilder je Sekunde
    cancelAnimationFrame: schlagAbsagen,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    now: () => performance.now(),
    style: (e) => window.getComputedStyle(e as unknown as Element),
    createMarker: () => {
      const m = document.createElement('div')
      document.body.appendChild(m)
      return m as unknown as MarkerLike
    },
    setRootState: (native, dir) => {
      root.dataset.middleScroll = native
      if (dir) root.dataset.middleScrollActive = dir
      else delete root.dataset.middleScrollActive
    },
    enabled,
    shieldEditable: (target) => shieldScrollers(target as unknown as HTMLElement)
  })
  return h.dispose
}

/**
 * Scrollbare Vorfahren (inkl. Feld selbst) fuer einen Klick auf overflow:hidden. Gesichert und zurueckgesetzt werden nur die
 * Einzelwerte overflow-x/overflow-y/scrollbar-gutter (andere Inline-Stile wie die Hoehe des Eingabefelds bleiben unberuehrt),
 * danach die Scrollposition.
 */
export function shieldScrollers(target: HTMLElement): number {
  const saved: { el: HTMLElement; ox: string; oy: string; gutter: string }[] = []
  for (let el: HTMLElement | null = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    let cs: CSSStyleDeclaration
    try { cs = window.getComputedStyle(el) } catch { continue }
    const y = SCROLLS.has(cs.overflowY) && el.scrollHeight > el.clientHeight + 1
    const x = SCROLLS.has(cs.overflowX) && el.scrollWidth > el.clientWidth + 1
    if (!x && !y) continue
    saved.push({ el, ox: el.style.overflowX, oy: el.style.overflowY, gutter: el.style.scrollbarGutter })
    if (y) el.style.scrollbarGutter = 'stable' // Platz des Balkens bleibt - nichts verrutscht
    el.style.overflowX = 'hidden'
    el.style.overflowY = 'hidden'
  }
  if (saved.length) {
    // Nach der Standardbehandlung des Klicks (Schreibmarke, Einfuegen) sofort zurueck
    window.setTimeout(() => {
      for (const s of saved) {
        const top = s.el.scrollTop
        const left = s.el.scrollLeft
        s.el.style.overflowX = s.ox
        s.el.style.overflowY = s.oy
        s.el.style.scrollbarGutter = s.gutter
        if (s.el.scrollTop !== top) s.el.scrollTop = top
        if (s.el.scrollLeft !== left) s.el.scrollLeft = left
      }
    }, 0)
  }
  return saved.length
}
