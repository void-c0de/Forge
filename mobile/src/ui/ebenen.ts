// Zwei echte Ebenen: unten die vier Seiten, darueber der offene Chat. Beim Wischen folgt die Ebene dem Finger 1:1 (nur transform, kein
// Neuaufbau), danach rastet sie ein. React haengt sich hier nur mit seinen Elementen und mit "was passiert am Ende" ein.
import { flushSync } from 'react-dom'
import { reducedMotion, ticken } from '../lib/native'
import { rastet, richtung, zeilenStufe, zeilenWeg } from '../lib/federn'

export type Tab = 'sessions' | 'bg' | 'mem' | 'set'
export const TABS: Tab[] = ['sessions', 'bg', 'mem', 'set']
const DAUER = 285
const WEG = 'transform .28s cubic-bezier(.2,.8,.2,1)'

/** Was die Ebenen von der App brauchen (App.tsx fuellt es). */
export const app = {
  tab: (): Tab => 'sessions',
  chatOffen: (): boolean => false,
  /** Nachbarseite sichtbar machen (null = keine). */
  nachbar: (_t: Tab | null): void => undefined,
  zuTab: (_t: Tab): void => undefined,
  chatZu: (_v?: 'geste'): void => undefined,
  anheften: (_id: string): void => undefined,
  archivieren: (_id: string): void => undefined
}
/** Die Leiste unten laeuft beim Wischen mit (ui/Leiste.tsx setzt sich hier ein). */
export const leiste = { ort: (_i: number, _fest: boolean): void => undefined }

const ph = (): HTMLElement | null => document.querySelector('.ph')
const ebene = (n: string): HTMLElement | null => document.querySelector(`[data-ebene="${n}"]`)

/** Eingabefeld um n px heben (Fotofenster); ohne das steht es ueber der Leiste. */
let hub = 0
export function hebe(n: number): void { hub = n; hoch() }
export function hoch(): void {
  const c = ebene('chat')
  if (c) c.style.setProperty('--v', `${Math.max(hub ? hub - 3 : 0, ph()?.classList.contains('kb') ? 0 : 70)}px`)
}

// ---- Bewegung zweier Ebenen --------------------------------------------------------------------------------------------------------
interface Lauf { stell(p: number, weich?: boolean): void; ende(ok: boolean, dann: () => void): void }
let uhr: ReturnType<typeof setTimeout> | null = null
let offenerSchluss: (() => void) | null = null
/** Laeuft noch ein Einrasten? Sofort fertig machen, damit nichts durcheinander kommt. */
function abschliessen(): void { if (uhr) { clearTimeout(uhr); uhr = null } const f = offenerSchluss; offenerSchluss = null; f?.() }

function lauf(vorn: HTMLElement | null, hinten: HTMLElement | null, art: 'chat' | 'tab', s: number): Lauf {
  const W = ph()?.clientWidth || 400
  const stell = (p: number, weich = false): void => {
    for (const e of [vorn, hinten]) if (e) { e.style.transition = weich ? WEG : 'none'; e.style.willChange = 'transform' }
    if (art === 'chat') {
      if (vorn) vorn.style.transform = `translateX(${p * W}px)`
      if (hinten) { hinten.style.transform = `translateX(${(p - 1) * W * 0.24}px)`; hinten.style.setProperty('--dunkel', String((1 - p) * 0.4)) }
    } else {
      if (vorn) vorn.style.transform = `translateX(${-s * p * W}px)`
      if (hinten) hinten.style.transform = `translateX(${s * (1 - p) * W}px)`
    }
  }
  const weg = (): void => { for (const e of [vorn, hinten]) if (e) { e.style.transition = e.style.transform = e.style.willChange = ''; e.style.removeProperty('--dunkel') } }
  return {
    stell,
    ende(ok, dann) {
      stell(ok ? 1 : 0, true)
      const f = (): void => { flushSync(dann); weg() }
      if (reducedMotion()) { f(); return }
      offenerSchluss = f
      uhr = setTimeout(() => { uhr = null; offenerSchluss = null; f() }, DAUER)
    }
  }
}

/** Chat gleitet von rechts herein (direkt nach dem Einhaengen aufrufen). */
export function chatHinein(): void {
  abschliessen()
  const c = ebene('chat')
  hoch()
  if (!c || reducedMotion()) { app.nachbar(null); return }
  const l = lauf(c, ebene(app.tab()), 'chat', 1)
  l.stell(1)
  void c.offsetWidth
  requestAnimationFrame(() => l.ende(false, () => app.nachbar(null)))
}
/** Chat gleitet nach rechts hinaus. */
export function chatHinaus(dann: () => void): void {
  abschliessen()
  if (reducedMotion() || !ebene('chat')) { dann(); return }
  app.nachbar(app.tab())
  const l = lauf(ebene('chat'), ebene(app.tab()), 'chat', 1)
  l.stell(0)
  void ebene('chat')?.offsetWidth
  l.ende(true, dann)
}
/** Zurueck-Geste von Android mit Vorschau: folgt dem Fortschritt 0..1. */
let geste: Lauf | null = null
export const zurueckGeste = {
  start(): boolean { if (!app.chatOffen()) return false; abschliessen(); app.nachbar(app.tab()); geste = lauf(ebene('chat'), ebene(app.tab()), 'chat', 1); geste.stell(0); return true },
  weiter(p: number): void { geste?.stell(Math.min(1, p) * 0.35) },
  ende(ok: boolean): boolean { const g = geste; geste = null; if (!g) return false; g.ende(ok, () => { if (ok) app.chatZu('geste'); else app.nachbar(null) }); return true }
}

// ---- Finger ------------------------------------------------------------------------------------------------------------------------
interface Zug { x: number; y: number; id: number; ziel: HTMLElement; reihe: HTMLElement | null; art: '' | 'reihe' | 'chat' | 'tab'; s: number; i: number; p: number; v: number; lx: number; lt: number; stufe: number; l?: Lauf }
let zug: Zug | null = null
let gesperrt = -1e9

/** Am aeussersten Element anmelden; gilt fuer alle Seiten (.sc) und den Chat. */
export function wischenAn(el: HTMLElement): () => void {
  const runter = (e: PointerEvent): void => {
    const t = e.target as HTMLElement
    const sc = t.closest<HTMLElement>('.sc')
    if (e.button || zug?.art || !sc || t.closest('.sh,.quer,pre,table,input,textarea') || !(getSelection()?.isCollapsed ?? true)) return
    zug = { x: e.clientX, y: e.clientY, id: e.pointerId, ziel: sc, reihe: t.closest('.rw'), art: '', s: 1, i: 0, p: 0, v: 0, lx: e.clientX, lt: e.timeStamp, stufe: 0 }
  }
  const zieh = (e: PointerEvent): void => {
    const z = zug
    if (!z || z.id !== e.pointerId) return
    const dx = e.clientX - z.x
    if (!z.art) {
      if (!(getSelection()?.isCollapsed ?? true)) { zug = null; return }
      const r = richtung(dx, e.clientY - z.y)
      if (r === 'hoch') zug = null
      if (r !== 'quer') return
      const i = TABS.indexOf(app.tab())
      abschliessen()
      if (app.chatOffen()) {
        if (dx < 0) { zug = null; return }
        app.nachbar(app.tab())
        z.art = 'chat'
        z.l = lauf(ebene('chat'), ebene(app.tab()), 'chat', 1)
      } else if (dx > 0 && z.reihe) z.art = 'reihe'
      else {
        const s = dx < 0 ? 1 : -1
        const n = TABS[i + s]
        if (!n) { zug = null; return }
        app.nachbar(n)
        Object.assign(z, { art: 'tab', s: -s, i, l: lauf(ebene(TABS[i]!), ebene(n), 'tab', s) })
      }
      try { z.ziel.setPointerCapture(e.pointerId) } catch { /* Finger schon weg */ }
    }
    const dt = Math.max(1, e.timeStamp - z.lt)
    z.v = z.v * 0.3 + ((e.clientX - z.lx) / dt) * 0.7
    z.lx = e.clientX
    z.lt = e.timeStamp
    if (z.art === 'reihe') {
      const c = z.reihe!.querySelector<HTMLElement>('.ch')!
      c.style.transition = 'none'
      c.style.transform = `translateX(${zeilenWeg(dx)}px)`
      const st = zeilenStufe(dx)
      if (st !== z.stufe) { z.stufe = st; ticken(); z.reihe!.dataset['s'] = String(st) }
      return
    }
    z.p = Math.max(0, Math.min(1, (dx * z.s) / (ph()?.clientWidth || 400)))
    z.l!.stell(z.p)
    if (z.art === 'tab') leiste.ort(z.i - z.s * z.p, true)
  }
  const hoch = (e: PointerEvent): void => {
    const z = zug
    if (!z || z.id !== e.pointerId) return
    zug = null
    if (!z.art) return
    gesperrt = e.timeStamp
    if (z.art === 'reihe') {
      const c = z.reihe!.querySelector<HTMLElement>('.ch')!
      const id = z.reihe!.dataset['id'] ?? ''
      c.style.transition = ''
      if (z.stufe === 2) { c.style.transform = 'translateX(105%)'; setTimeout(() => app.archivieren(id), 200) }
      else { c.style.transform = ''; if (z.stufe === 1) setTimeout(() => app.anheften(id), 230) }
      return
    }
    const ok = e.type !== 'pointercancel' && rastet(z.p, z.v * z.s)
    if (z.art === 'chat') { z.l!.ende(ok, () => { if (ok) app.chatZu('geste'); else app.nachbar(null) }); return }
    const n = ok ? z.i - z.s : z.i
    leiste.ort(n, false)
    z.l!.ende(ok, () => { if (ok) app.zuTab(TABS[n]!); app.nachbar(null) })
  }
  const klick = (e: MouseEvent): void => { if (e.timeStamp - gesperrt < 350) { e.preventDefault(); e.stopPropagation() } }
  el.addEventListener('pointerdown', runter)
  el.addEventListener('pointermove', zieh)
  el.addEventListener('pointerup', hoch)
  el.addEventListener('pointercancel', hoch)
  el.addEventListener('click', klick, true)
  return () => { el.removeEventListener('pointerdown', runter); el.removeEventListener('pointermove', zieh); el.removeEventListener('pointerup', hoch); el.removeEventListener('pointercancel', hoch); el.removeEventListener('click', klick, true) }
}
