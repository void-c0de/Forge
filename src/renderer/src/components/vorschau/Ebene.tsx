// „Zeigen und ändern“ ueber der Seite: Rahmen mit Namen, acht Griffe, Notizfeld, nummerierte Marken. Vorlage: aimLayer, hl, griffe, noteBox,
// pins und thread in docs/design/quelle/logik.js. Die Seite darunter sieht davon nichts; sie beantwortet nur Fragen (lib/bruecke.ts).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Rechteck, SeitenNotiz } from '../../../../core/vorschau-types'
import type { Bruecke, Fund } from '../../lib/bruecke'
import type { Lage } from '../../lib/zeiger'
import { offeneNotizen, setzeVorschau, useVorschau, vorschauStand, zeigenUmschalten } from '../../state/vorschau'
import { Icon } from '../ui/Icon'
import Faden from './Faden'
import { Notizfeld } from './Notizfeld'

const HINWEIS_MIN = 8
const ZIEL = 'ziel'
type Griffstelle = 'm' | 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se'
const GRIFFE: Griffstelle[] = ['m', 'n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']

/** Rahmen in Signalfarbe mit dem Namen der Stelle; fest = mit Griffen. */
function Markierung({ r, name, fest, children }: { r: Rechteck; name: string; fest?: boolean; children?: React.ReactNode }): React.JSX.Element {
  return (
    <div className={`hl${fest ? ' fest' : ''}${r.y < 34 ? ' low' : ''}`} style={{ left: r.x - 5, top: r.y - 5, width: r.w + 10, height: r.h + 10 }}>
      <span>{name}</span>{children}
    </div>
  )
}

export interface EbeneProps { bruecke: Bruecke; /** 0 = Seite laedt noch */ bereit: number; ort: string; seite: string; rahmen: React.RefObject<HTMLDivElement | null> }

export default function Ebene({ bruecke, bereit, ort, seite, rahmen }: EbeneProps): React.JSX.Element {
  const an = useVorschau((s) => s.zeigen)
  const notizen = useVorschau((s) => s.notizen)
  const offenId = useVorschau((s) => s.offen)
  const jetzt = useVorschau((s) => s.punkt === null)
  const [lagen, setLagen] = useState<Record<string, Lage>>({})
  // Entwurf: Stelle, zu der gerade geschrieben wird; alt = Marke einer vorhandenen Notiz verschoben; feld = das Notizfeld steht schon da
  const [entwurf, setEntwurf] = useState<{ fund: Fund; alt?: SeitenNotiz; feld: boolean } | null>(null)
  const [gezogen, setGezogen] = useState(false)
  const [schwebt, setSchwebt] = useState<Fund | null>(null)
  const [zieht, setZieht] = useState<Rechteck | null>(null)
  const nl = useRef<HTMLDivElement>(null)
  const hier = offeneNotizen(notizen).filter((n) => n.ort === ort)
  const offen = hier.find((n) => n.id === offenId) ?? null
  const gross = (): { w: number; h: number } => ({ w: rahmen.current?.clientWidth ?? 0, h: rahmen.current?.clientHeight ?? 0 })

  useEffect(() => { bruecke.onLage = setLagen; return () => { bruecke.onLage = () => undefined } }, [bruecke])
  // Marken und die offene Stelle verfolgen: die Seite meldet sich nur, wenn sich dort etwas bewegt
  const folge = JSON.stringify(bereit && jetzt ? [...hier.map((n) => ({ id: String(n.id), stelle: stelleVon(n) })), ...(entwurf ? [{ id: ZIEL, stelle: entwurf.fund.stelle }] : [])] : [])
  useEffect(() => { if (bereit) bruecke.folge(JSON.parse(folge) as { id: string; stelle: SeitenNotiz }[]) }, [bruecke, bereit, folge])

  const zu = useCallback((): void => { setEntwurf(null); setSchwebt(null); setZieht(null) }, [])
  // Pfeil gedrueckt: war auf der Seite Text markiert, gilt gleich dieser Text
  useEffect(() => {
    if (!an) { setSchwebt(null); setZieht(null); return }
    zu()
    let da = true
    void bruecke.auswahl().then((f) => { if (da && f) { setzeVorschau({ zeigen: false }); setEntwurf({ fund: f, feld: true }) } })
    return () => { da = false }
  }, [an, bruecke, zu])
  useEffect(() => { if (!jetzt) zu() }, [jetzt, zu])
  // Der Pfeil bleibt gedrueckt, solange das Feld offen ist; ein Klick darauf bricht ab
  const schreibt = useVorschau((s) => s.schreibt)
  const feldOffen = !!entwurf?.feld
  const war = useRef(false)
  useEffect(() => {
    if (feldOffen !== war.current) { war.current = feldOffen; setzeVorschau({ schreibt: feldOffen }) }
    else if (feldOffen && !schreibt) zu()
  }, [feldOffen, schreibt, zu])
  // Offene Notiz in den Blick holen (Klick in der Liste oder im Chat)
  const gezeigt = useRef<number | null>(null)
  useEffect(() => {
    if (!offen || !bereit) { gezeigt.current = null; return }
    const l = lagen[offen.id]
    if (gezeigt.current === offen.id || !l) return
    gezeigt.current = offen.id
    if (l.r.y < 0 || l.r.y + Math.min(l.r.h, 40) > gross().h) bruecke.zeige(stelleVon(offen))
  }, [offen, bereit, lagen, bruecke]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (offenId !== null) setEntwurf(null) }, [offenId])
  useEffect(() => {
    if (!an && !entwurf) return
    const h = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); zu(); if (vorschauStand().zeigen) zeigenUmschalten(false) } }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [an, entwurf, zu])

  // ---- waehlen ----
  const lauf = useRef({ fragt: false, wieder: null as { x: number; y: number } | null, start: null as { x: number; y: number } | null })
  const punkt = (e: { clientX: number; clientY: number }): { x: number; y: number } => { const b = rahmen.current!.getBoundingClientRect(); return { x: e.clientX - b.left - rahmen.current!.clientLeft, y: e.clientY - b.top - rahmen.current!.clientTop } }
  const suche = (p: { x: number; y: number }): void => {
    const l = lauf.current
    if (l.fragt) { l.wieder = p; return } // nur eine Frage unterwegs, danach die neueste Stelle
    l.fragt = true
    void bruecke.treffer(p.x, p.y).then((f) => {
      l.fragt = false
      if (!vorschauStand().zeigen) return
      if (!l.start) setSchwebt(f)
      const w = l.wieder
      l.wieder = null
      if (w) suche(w)
    })
  }
  const bewegt = (e: React.PointerEvent): void => {
    const p = punkt(e)
    const s = lauf.current.start
    if (!s) return suche(p)
    const r = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }
    if (zieht || r.w > HINWEIS_MIN || r.h > HINWEIS_MIN) { setZieht(r); setSchwebt(null) }
  }
  const los = (e: React.PointerEvent): void => {
    const s = lauf.current.start
    lauf.current.start = null
    if (!s) return
    const r = zieht
    setZieht(null)
    void (r ? bruecke.bereich(r).then((f) => f ?? { stelle: { n: 'Bereich', art: 'bereich' as const, doc: bruecke.hin(r) }, r }) : bruecke.treffer(punkt(e).x, punkt(e).y)).then((f) => {
      if (!f || !vorschauStand().zeigen) return
      setzeVorschau({ zeigen: false })
      setSchwebt(null)
      setEntwurf({ fund: f, feld: true })
    })
  }

  // ---- verschieben und an den Griffen ziehen ----
  const griff = (basis: Fund, alt: SeitenNotiz | undefined, feld: boolean) => (k: Griffstelle) => (e: React.PointerEvent<HTMLElement>): void => {
    e.preventDefault()
    e.stopPropagation()
    const g = e.currentTarget
    g.setPointerCapture(e.pointerId)
    const a = basis.r
    const [x0, y0] = [e.clientX, e.clientY]
    const { w: fw, h: fh } = gross()
    const [W, H] = [fw - 12, fh - 12]
    let fund = basis
    let bewegtSich = false
    let fragt = false
    let ende = false
    const frage = (): void => {
      if (fragt) return
      fragt = true
      const r = fund.r
      void bruecke.bereich(r).then((f) => {
        fragt = false
        if (f) { fund = { ...f, r: fund.r }; setze(false) }
        if (fund.r !== r) frage()
        else if (ende) fertig()
      })
    }
    const setze = (da: boolean): void => setEntwurf({ fund, feld: feld || da, ...(alt ? { alt } : {}) })
    const fertig = (): void => { if (bewegtSich) { setze(true); setGezogen(false) } }
    g.onpointermove = (v) => {
      const [dx, dy] = [v.clientX - x0, v.clientY - y0]
      if (!bewegtSich && Math.abs(dx) + Math.abs(dy) < 3) return
      if (!bewegtSich) { bewegtSich = true; setGezogen(true); if (alt) setzeVorschau({ offen: null }) }
      let [l, o, re, u] = [a.x, a.y, a.x + a.w, a.y + a.h]
      if (k === 'm') {
        const mx = Math.max(12 - l, Math.min(W - re, dx)); const my = Math.max(12 - o, Math.min(H - u, dy))
        l += mx; re += mx; o += my; u += my
      } else {
        if (k.includes('w')) l = Math.max(12, Math.min(re - 14, l + dx))
        if (k.includes('e')) re = Math.min(W, Math.max(l + 14, re + dx))
        if (k.includes('n')) o = Math.max(12, Math.min(u - 14, o + dy))
        if (k.includes('s')) u = Math.min(H, Math.max(o + 14, u + dy))
      }
      fund = { ...fund, r: { x: l, y: o, w: re - l, h: u - o } }
      setze(false)
      frage()
    }
    g.onpointerup = g.onpointercancel = () => {
      g.onpointermove = g.onpointerup = g.onpointercancel = null
      ende = true
      if (!fragt) fertig()
    }
  }
  const griffe = (basis: Fund, alt: SeitenNotiz | undefined, feld: boolean): React.ReactNode => { const h = griff(basis, alt, feld); return GRIFFE.map((k) => <i key={k} className={`gr-${k}`} onPointerDown={h(k)} />) }

  // ---- Lagen ----
  const eLage = entwurf ? (gezogen ? entwurf.fund.r : lagen[ZIEL]?.r ?? entwurf.fund.r) : null
  const oLage = offen ? lagen[offen.id] : undefined
  const { w: fw, h: fh } = gross()
  const marken = platziere(hier, lagen, fw, fh)
  const ankerRef = useRef<{ pin: Rechteck; marke: Rechteck } | null>(null)
  const oPin = offen ? marken.find((m) => m.n.id === offen.id) : undefined
  const offenDa = offen && oLage && !entwurf ? { r: oLage.r, pin: oPin ?? { x: oLage.r.x, y: Math.max(4, oLage.r.y - 16) } } : null
  const fest: { fund: Fund; alt?: SeitenNotiz; zu?: boolean } | null = entwurf && eLage ? { fund: { ...entwurf.fund, r: eLage }, ...(entwurf.alt ? { alt: entwurf.alt } : {}) }
    : offenDa && offen ? { fund: { stelle: stelleVon(offen), r: offenDa.r }, alt: offen, zu: offen.st === 'arbeitet' } : null
  useLayoutEffect(() => {
    const b = rahmen.current?.getBoundingClientRect()
    ankerRef.current = offenDa && b ? { pin: { x: b.left + offenDa.pin.x, y: b.top + offenDa.pin.y, w: 26, h: 26 }, marke: { x: b.left + offenDa.r.x - 5, y: b.top + offenDa.r.y - 5, w: offenDa.r.w + 10, h: offenDa.r.h + 10 } } : null
  })

  return (
    <div ref={nl} className="nl" onWheel={(e) => { if (!(e.target as Element).closest('.nb')) { const p = punkt(e); bruecke.rolle(p.x, p.y, e.deltaX, e.deltaY) } }}>
      {an && jetzt && <div className="av" onPointerMove={bewegt} onPointerUp={los} onPointerLeave={() => { if (!lauf.current.start) setSchwebt(null) }}
        onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); lauf.current.start = punkt(e) }} />}
      {an && zieht && <Markierung r={{ x: zieht.x + 5, y: zieht.y + 5, w: zieht.w - 10, h: zieht.h - 10 }} name="Bereich" />}
      {an && !zieht && schwebt && <Markierung r={schwebt.r} name={schwebt.stelle.n} />}
      {/* Dasselbe Element fuer Entwurf und offene Notiz: beim Ziehen an den Ecken wechselt eins ins andere, die Maus bleibt am Griff */}
      {fest && <Markierung key="fest" r={fest.fund.r} name={fest.fund.stelle.n} fest={!fest.zu}>{!fest.zu && griffe(fest.fund, fest.alt, !!entwurf?.feld)}</Markierung>}
      {jetzt && marken.map(({ n, x, y }) => (
        <button key={n.id} type="button" className={`pin ${n.st}`} data-notiz={n.id} aria-label={`Notiz ${n.id}: ${n.text}`} title={n.text} style={{ left: x, top: y }}
          onClick={() => { zu(); setzeVorschau({ offen: offenId === n.id ? null : n.id, zeigen: false }) }}>
          {n.st === 'fertig' ? <Icon name="check" size={14} /> : n.id}
        </button>
      ))}
      {entwurf?.feld && eLage && <Notizfeld key={entwurf.alt?.id ?? 'neu'} fund={{ ...entwurf.fund, r: eLage }} alt={entwurf.alt} ruht={gezogen} breite={fw} hoehe={fh} bruecke={bruecke} ort={ort} seite={seite} zu={zu} />}
      {offenDa && offen && <Faden n={offen} anker={ankerRef} ebene={nl} stelle={`${offenDa.r.x}|${offenDa.r.y}|${offenDa.r.w}|${offenDa.r.h}|${fw}|${fh}`} verschiebe={() => { setzeVorschau({ offen: null }); setEntwurf({ fund: { stelle: stelleVon(offen), r: offenDa.r }, alt: offen, feld: true }) }} />}
    </div>
  )
}

export const stelleVon = (n: SeitenNotiz): Fund['stelle'] => ({ n: n.n, art: n.art, doc: n.doc, ...(n.sel ? { sel: n.sel } : {}), ...(n.rel ? { rel: n.rel } : {}), ...(n.tag ? { tag: n.tag } : {}), ...(n.t ? { t: n.t } : {}) })

/** Marke oben rechts an der Stelle (bei Text an seinem Ende); was nicht zu sehen ist, bekommt keine, was sich deckt, rueckt zur Seite. */
export function platziere(notizen: readonly SeitenNotiz[], lagen: Record<string, Lage>, w: number, h: number): { n: SeitenNotiz; x: number; y: number }[] {
  const out: { n: SeitenNotiz; x: number; y: number }[] = []
  for (const n of notizen) {
    const l = lagen[n.id]
    if (!l || !l.r.w || l.r.y + l.r.h < 0 || l.r.y > h || l.r.x > w || l.r.x + l.r.w < 0) continue
    const breit = l.tb && n.art === 'element' ? Math.min(l.r.w, l.tb) : l.r.w
    let x = Math.max(4, Math.min(w - 32, l.r.x + breit + 4))
    const y = Math.max(4, l.r.y - 16)
    while (out.some((o) => Math.abs(o.x - x) < 24 && Math.abs(o.y - y) < 24) && x > 30) x -= 28
    out.push({ n, x, y })
  }
  return out
}
