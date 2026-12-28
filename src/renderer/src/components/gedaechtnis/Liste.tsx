// Lange Liste, von der nur der sichtbare Teil im Fenster steht: auch mit tausenden Eintraegen gleich schnell. Zeilen haben feste Hoehen,
// aufgeklappte Karten werden gemessen. Pfeiltasten wandern durch die Zeilen, auch durch die gerade nicht gezeichneten.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ausschnitt } from './daten'

export interface Posten { key: string; art: 'kopf' | 'zeile' | 'karte'; inhalt: (aktiv: boolean) => React.ReactNode }
export const HOEHE = { kopf: 48, zeile: 36, karte: 130 } as const
const VORRAT = 400 // so viele Pixel ueber und unter dem Fenster stehen schon bereit

function Gemessen({ k, melden, children }: { k: string; melden: (k: string, h: number) => void; children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const e = ref.current
    if (!e) return
    const mass = (): void => { if (e.offsetHeight) melden(k, e.offsetHeight) }
    mass()
    if (typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(mass)
    o.observe(e)
    return () => o.disconnect()
  }, [k, melden])
  return <div ref={ref} className="gmessen">{children}</div>
}

export function Liste({ posten, zeige, label, onTaste }: { posten: readonly Posten[]; /** Zeile, die in den Blick soll; Zaehler = noch einmal */ zeige?: { key: string; n: number; /** auch den Fokus dorthin */ fokus?: boolean } | null; label: string; onTaste?: (e: React.KeyboardEvent, key: string) => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [hoehen, setHoehen] = useState<ReadonlyMap<string, number>>(new Map())
  const [blick, setBlick] = useState<[number, number]>([0, 1000])
  const [aktiv, setAktiv] = useState<string | null>(null)
  const holen = useRef(false) // nach dem Zeichnen den Fokus auf die aktive Zeile setzen
  const oben = useMemo(() => { let y = 0; return posten.map((p) => { const da = y; y += p.art === 'karte' ? hoehen.get(p.key) ?? HOEHE.karte : HOEHE[p.art]; return da }) }, [posten, hoehen])
  const letzter = posten[posten.length - 1]
  const gesamt = letzter ? oben[oben.length - 1]! + (letzter.art === 'karte' ? hoehen.get(letzter.key) ?? HOEHE.karte : HOEHE[letzter.art]) : 0
  const melden = useCallback((k: string, h: number) => setHoehen((m) => (m.get(k) === h ? m : new Map(m).set(k, h))), [])
  const [a, b] = posten.length ? ausschnitt(oben, blick[0] - VORRAT, blick[1] + VORRAT) : [0, -1]

  // Rollen: nur neu zeichnen, wenn der Ausschnitt wirklich ein anderer wird (Schritte von 200 px)
  useEffect(() => {
    const e = ref.current
    const s = e?.closest<HTMLElement>('.seite')
    if (!e || !s) return
    const messen = (): void => {
      const y = Math.max(0, s.scrollTop - (e.offsetTop - s.offsetTop))
      const neu: [number, number] = [Math.floor(y / 200) * 200, Math.ceil((y + s.clientHeight) / 200) * 200]
      setBlick((x) => (x[0] === neu[0] && x[1] === neu[1] ? x : neu))
    }
    messen()
    s.addEventListener('scroll', messen, { passive: true })
    window.addEventListener('resize', messen)
    return () => { s.removeEventListener('scroll', messen); window.removeEventListener('resize', messen) }
  }, [])

  const inBlick = (key: string): void => {
    const e = ref.current
    const s = e?.closest<HTMLElement>('.seite')
    const i = posten.findIndex((p) => p.key === key)
    if (!e || !s || i < 0) return
    const y = oben[i]! + (e.offsetTop - s.offsetTop)
    const h = HOEHE.zeile + (posten[i + 1]?.art === 'karte' ? hoehen.get(posten[i + 1]!.key) ?? HOEHE.karte : 0)
    if (y < s.scrollTop + 8) s.scrollTop = Math.max(0, y - 60)
    else if (y + h > s.scrollTop + s.clientHeight - 8) s.scrollTop = y + h - s.clientHeight + 24
  }
  useEffect(() => { if (zeige) { inBlick(zeige.key); setAktiv(zeige.key); if (zeige.fokus) holen.current = true } }, [zeige?.key, zeige?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!holen.current || !aktiv) return
    const z = ref.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(aktiv)}"]`)
    if (z) { holen.current = false; z.focus({ preventScroll: true }) }
  })

  const zeilen = posten.filter((p) => p.art === 'zeile')
  const vorn = aktiv && zeilen.some((z) => z.key === aktiv) ? aktiv : zeilen[0]?.key ?? null
  const taste = (e: React.KeyboardEvent): void => {
    const k = (e.target as HTMLElement).dataset?.key
    if (!k) return
    const i = zeilen.findIndex((z) => z.key === k)
    const n = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? zeilen.length - 1 : e.key === 'PageDown' ? Math.min(zeilen.length - 1, i + 12) : e.key === 'PageUp' ? Math.max(0, i - 12) : -1
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(e.key)) {
      e.preventDefault()
      const ziel = zeilen[n]
      if (!ziel) return
      holen.current = true
      inBlick(ziel.key)
      setAktiv(ziel.key)
      return
    }
    onTaste?.(e, k)
  }
  return (
    <div ref={ref} className="gliste" role="group" aria-label={label} onKeyDown={taste} onFocus={(e) => { const k = (e.target as HTMLElement).dataset?.key; if (k) setAktiv(k) }} style={{ paddingTop: oben[a] ?? 0, height: gesamt }}>
      {posten.slice(a, b + 1).map((p) => (p.art === 'karte' ? <Gemessen key={p.key} k={p.key} melden={melden}>{p.inhalt(false)}</Gemessen> : <React.Fragment key={p.key}>{p.inhalt(p.key === vorn)}</React.Fragment>))}
    </div>
  )
}
