// Untere Leiste mit der Pille (Vorlage: takt/tb in docs/design/quelle/handy/logik.js). Antippen: sie federt hinueber. Draufhalten (0,17 s)
// oder ziehen: sie hebt ab, folgt dem Finger, dehnt sich mit dem Tempo, darueber steht der Name. Nur transform; ruht alles, laeuft nichts.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { taktAn } from '../../../src/renderer/src/lib/takt'
import { Icon, type IconName } from '../components/Icon'
import { feldUnter, mitte, pille, pilleWeiter } from '../lib/federn'
import { reducedMotion, ticken } from '../lib/native'
import { wartetWo } from '../lib/stand'
import type { State } from '../state/reducer'
import { useStore } from '../state/store'
import { gehTab, tabVon } from './gehen'
import { app, leiste, TABS } from './ebenen'

const FELDER: [IconName, string][] = [['chat', 'Chats'], ['bg', 'Hintergrund'], ['mark', 'Gedächtnis'], ['gear', 'Einstellungen']]
const HALTEN_MS = 170
const WARTET = 'dort wartet Forge auf dich'
/** Wo Forge auf dich wartet, als Zahl (1 = Chats, 2 = Hintergrund): Beim Schreiben aendert sie sich nicht, dann zeichnet hier auch nichts neu. */
const wartet = (s: State): number => { const w = wartetWo(s, s.screen === 'chat' ? s.session?.id : null); return (w.chats ? 1 : 0) + (w.hintergrund ? 2 : 0) }

export function Leiste(): React.JSX.Element {
  const tab = useStore((s) => tabVon(s.screen))
  // Punkt an „Chats“: Ein Chat wartet auf dich. Am Hintergrund auch, solange dort etwas arbeitet
  const w = useStore(wartet)
  const bg = useStore((s) => s.hintergrund.some((t) => t.status === 'running' || t.status === 'queued'))
  const punkt = [w & 1 ? WARTET : '', w & 2 ? WARTET : bg ? 'dort läuft etwas' : '']
  const i = Math.max(0, TABS.indexOf(tab))
  const nav = useRef<HTMLElement>(null)
  const pil = useRef<HTMLElement>(null)
  const nam = useRef<HTMLSpanElement>(null)
  const f = useRef(pille())
  const ab = useRef<(() => void) | null>(null)
  const hand = useRef({ x0: null as number | null, an: false, nah: -1, uhr: undefined as ReturnType<typeof setTimeout> | undefined, fest: false })

  const breite = (): number => nav.current?.clientWidth || 360
  const male = (): void => {
    const { x, g, h } = f.current
    const knoepfe = nav.current?.querySelectorAll<HTMLElement>('button')
    if (pil.current) pil.current.style.transform = `translate(${x.p - 36}px,0) scale(${(g.p * (1 + h.p)).toFixed(4)},${(g.p * (1 - h.p * 0.55)).toFixed(4)})`
    if (nam.current) nam.current.style.transform = `translate(${x.p}px,0) translate(-50%,0)`
    const B = breite()
    knoepfe?.forEach((b, k) => { const n = Math.max(0, 1 - Math.abs(x.p - mitte(k, B)) / 52); (b.firstElementChild as HTMLElement).style.transform = g.p === 1 ? '' : `scale(${(1 + n * (g.p - 1) * 0.9).toFixed(3)})` })
  }
  const laufe = (): void => {
    const p = f.current
    if (reducedMotion()) { p.x.p = p.x.z; p.g.p = p.g.z; p.h.p = 0; male(); return }
    ab.current ??= taktAn((_t, dt) => { const an = pilleWeiter(p, dt); male(); if (!an) { ab.current?.(); ab.current = null } })
  }
  const setzeOrt = (k: number, fest: boolean): void => { hand.current.fest = fest; f.current.x.z = mitte(k, breite()); laufe() }

  useLayoutEffect(() => {
    leiste.ort = setzeOrt
    const p = f.current.x
    const still = (): void => { p.p = p.z = mitte(Math.max(0, TABS.indexOf(app.tab())), breite()); male() }
    if (!p.p) still()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(still)
    let b0 = breite()
    const re = (): void => { if (breite() !== b0) { b0 = breite(); still() } }
    addEventListener('resize', re)
    return () => { removeEventListener('resize', re); ro?.disconnect(); ab.current?.(); ab.current = null }
  }, [])
  useEffect(() => { if (!hand.current.fest) setzeOrt(i, false) }, [i])

  const ort = (e: React.PointerEvent): number => e.clientX - nav.current!.getBoundingClientRect().left
  const zieh = (x: number): void => {
    const h = hand.current
    const B = breite()
    f.current.x.z = Math.max(mitte(0, B), Math.min(mitte(3, B), x))
    const k = feldUnter(x, B)
    if (k !== h.nah) {
      if (h.nah >= 0) ticken()
      h.nah = k
      nav.current?.querySelectorAll('button').forEach((b, n) => b.classList.toggle('nah', n === k))
      if (nam.current) nam.current.textContent = FELDER[k]![1]
    }
    laufe()
  }
  const heben = (x: number): void => { const h = hand.current; h.an = true; h.fest = true; f.current.g.z = 1.2; nav.current?.classList.add('halt'); ticken(true); zieh(x) }
  const ende = (ok: boolean): void => {
    const h = hand.current
    if (h.x0 === null) return
    clearTimeout(h.uhr)
    const k = h.an ? h.nah : feldUnter(h.x0, breite())
    h.x0 = null
    h.fest = false
    nav.current?.classList.remove('halt')
    nav.current?.querySelectorAll('button').forEach((b) => b.classList.remove('nah'))
    const p = f.current
    p.g.z = 1
    p.g.v += h.an ? -2 : 2.6
    p.x.z = mitte(ok ? k : Math.max(0, TABS.indexOf(app.tab())), breite())
    laufe()
    if (ok) gehTab(TABS[k]!)
  }
  return (
    <nav className="tb" ref={nav} aria-label="Bereiche" onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => { const h = hand.current; const x = ort(e); try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* egal */ } Object.assign(h, { x0: x, an: false, nah: -1 }); clearTimeout(h.uhr); h.uhr = setTimeout(() => heben(x), HALTEN_MS) }}
      onPointerMove={(e) => { const h = hand.current; if (h.x0 === null) return; const x = ort(e); if (!h.an && Math.abs(x - h.x0) > 7) { clearTimeout(h.uhr); heben(x) } if (h.an) zieh(x) }}
      onPointerUp={() => ende(true)} onPointerCancel={() => ende(false)}>
      <i className="pil" ref={pil} /><span className="nam" ref={nam} />
      {FELDER.map(([s, n], k) => (
        <button key={n} type="button" aria-label={punkt[k] ? `${n}, ${punkt[k]}` : n} aria-current={k === i ? 'page' : undefined} onClick={(e) => { if (e.detail === 0) gehTab(TABS[k]!) }}>
          <Icon name={s} />{punkt[k] && <b />}
        </button>
      ))}
    </nav>
  )
}
