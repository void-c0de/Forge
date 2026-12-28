// Ordner wählen: EIN Baustein für alle Stellen (Projektleiste, Fenster „Neues Projekt“, Dateibaum, „+“ am Eingabefeld). Zuletzt benutzte zum
// Anhaken, mehrere auf einmal, Pfad einfügen, „Durchsuchen …“ öffnet das Ordnerfenster des Systems. Vorlage: ordWahl in logik.js.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import Popover, { type Anchor } from '../ui/Popover'
import type { Placement } from '../../lib/place'
import { Icon } from '../ui/Icon'
import { OrdnerSymbol } from '../ui/Ordner'
import { dazu, foldersApi, gleich, nameVon, useBereich } from '../../state/ordner'
import { errText, toast } from '../../state/store'

export interface OrdnerWahlProps {
  anchor: Anchor
  placement?: Placement
  /** Diese Pfade sind schon dabei (ausgegraut). */
  da: readonly string[]
  onOk: (paths: string[]) => void
  onClose: () => void
}

/** Sieht die Eingabe wie ein ganzer Pfad aus? */
export const istPfad = (q: string): boolean => /^["']?([a-z]:[\\/]|\\\\|\/)/i.test(q.trim())
const sauber = (q: string): string => q.trim().replace(/^["']|["']$/g, '').replace(/(.)[\\/]+$/, '$1')

export default function OrdnerWahl({ anchor, placement, da, onOk, onClose }: OrdnerWahlProps): React.JSX.Element {
  const [zuletzt, setZuletzt] = useState<{ name: string; path: string }[] | null>(null)
  const [q, setQ] = useState('')
  const [an, setAn] = useState<{ name: string; path: string }[]>([])
  const [pfad, setPfad] = useState<{ path: string; name: string; ok: boolean; reason?: string } | null>(null)
  const feld = useRef<HTMLInputElement>(null)
  const liste = useRef<HTMLDivElement>(null)
  useEffect(() => {
    feld.current?.focus({ preventScroll: true })
    let lebt = true
    void foldersApi()?.recent().then((l) => { if (lebt) setZuletzt(l) }).catch(() => { if (lebt) setZuletzt([]) })
    return () => { lebt = false }
  }, [])
  // Eingefügter Pfad: Der Hauptprozess sagt, ob es den Ordner gibt und ob er dazu darf
  useEffect(() => {
    setPfad(null)
    if (!istPfad(q)) return
    let lebt = true
    const t = setTimeout(() => { void foldersApi()?.check([sauber(q)]).then((r) => { if (lebt) setPfad(r[0] ?? null) }).catch(() => undefined) }, 120)
    return () => { lebt = false; clearTimeout(t) }
  }, [q])
  const zeilen = useMemo(() => {
    const ql = q.trim().toLowerCase()
    const r = (zuletzt ?? []).filter((f) => `${f.name} ${f.path}`.toLowerCase().includes(istPfad(q) ? sauber(q).toLowerCase() : ql))
    if (pfad && !r.some((f) => gleich(f.path, pfad.path))) r.unshift({ name: pfad.name || nameVon(pfad.path), path: pfad.path })
    if (!ql) for (const f of an) if (!r.some((x) => gleich(x.path, f.path))) r.unshift(f)
    return r
  }, [zuletzt, q, an, pfad])
  const um = (f: { name: string; path: string }): void => setAn((l) => (l.some((x) => gleich(x.path, f.path)) ? l.filter((x) => !gleich(x.path, f.path)) : [...l, f]))
  const ok = (l: string[]): void => { onClose(); if (l.length) onOk(l) }
  const suchen = async (): Promise<void> => {
    try {
      const l = await foldersApi()?.pick({ multi: true })
      if (l?.length) ok([...an.map((f) => f.path), ...l])
    } catch (e) { toast(`Das Ordnerfenster ließ sich nicht öffnen: ${errText(e)}`, 'error') }
  }
  const gesperrt = (f: { path: string }): string | null => (da.some((p) => gleich(p, f.path)) ? 'schon dabei' : pfad && !pfad.ok && gleich(pfad.path, f.path) ? 'geht nicht' : null)
  const enter = (): void => {
    if (an.length && !q.trim()) { ok(an.map((f) => f.path)); return }
    const f = zeilen.find((x) => !gesperrt(x))
    if (f) { if (!an.some((x) => gleich(x.path, f.path))) um(f); setQ('') }
  }
  const taste = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const l = [...(liste.current?.querySelectorAll<HTMLElement>('.oz:not(:disabled)') ?? [])]
    if (!l.length) return
    e.preventDefault()
    const i = l.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)
    if (i < 0) feld.current?.focus()
    else l[Math.min(i, l.length - 1)]!.focus()
  }
  return (
    <Popover anchor={anchor} placement={placement} onClose={onClose} className="pick ow" role="dialog" label="Ordner wählen" watch={zeilen.length} onKeyDown={taste}>
      <label className="find">
        <Icon name="search" size={14} />
        <input ref={feld} value={q} placeholder="Suchen oder Pfad einfügen" aria-label="Suchen oder Pfad einfügen" autoComplete="off" spellCheck={false}
          title="Tippen sucht in den zuletzt benutzten Ordnern. Ein ganzer Pfad, zum Beispiel C:\Projekte\wetter-app, geht auch."
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter() } }} />
      </label>
      <div className="ol" ref={liste} role="group" aria-label="Ordner">
        {!q.trim() && zeilen.length > 0 && <div className="ow-kopf">Zuletzt benutzt</div>}
        {zeilen.length === 0 && zuletzt !== null && <div className="lee">Nichts gefunden. Du kannst auch einen Pfad einfügen.</div>}
        {zeilen.map((f) => {
          const nein = gesperrt(f)
          const drin = an.some((x) => gleich(x.path, f.path))
          const grund = pfad && !pfad.ok && gleich(pfad.path, f.path) ? pfad.reason : undefined
          return (
            <button key={f.path} type="button" role="checkbox" aria-checked={drin || nein === 'schon dabei'} disabled={!!nein} className={`or oz${drin ? ' an' : ''}${grund ? ' nein' : ''}`} title={grund ?? f.path} onClick={() => um(f)}>
              <span className="hk"><Icon name="check" size={12} /></span>
              <OrdnerSymbol offen={drin || nein === 'schon dabei'} />
              <span className="nm"><span>{f.name}</span><span className="sub mono">{grund ?? f.path}</span></span>
              {nein && <span className="dim">{nein}</span>}
            </button>
          )
        })}
      </div>
      <div className="of2">
        <button type="button" className="btn" title="Das Ordnerfenster des Systems öffnen. Dort lassen sich auch mehrere Ordner auf einmal wählen." onClick={() => void suchen()}>Durchsuchen …</button>
        <button type="button" className="btn voll" disabled={!an.length} onClick={() => ok(an.map((f) => f.path))}>{an.length > 1 ? `${an.length} hinzufügen` : 'Hinzufügen'}</button>
      </div>
    </Popover>
  )
}

/** „Ordner hinzufügen“ für den offenen bzw. neuen Chat - an jedem Knopf (Projektleiste, Dateibaum, „+“ am Eingabefeld). */
export function OrdnerDazu({ anchor, placement = 'top-start', onClose }: { anchor: Anchor; placement?: Placement; onClose: () => void }): React.JSX.Element {
  const b = useBereich()
  return <OrdnerWahl anchor={anchor} placement={placement} da={b.folders.map((f) => f.path)} onClose={onClose} onOk={(l) => void dazu(l.map((path) => ({ path })))} />
}
