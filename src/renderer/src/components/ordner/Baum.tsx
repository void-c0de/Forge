// Dateibaum: EIN Baustein für das Seitenfenster und für „@“ in der Nachricht. Ordner werden erst beim Aufklappen gelesen, je Projektordner
// eine Wurzel (Schloss = nur lesen), Suche über alle Ordner. Beobachtet wird nur, was offen und zu sehen ist (kein Nachfragen im Takt).
// Tastatur: Pfeile, Pos1/Ende, Enter. Vorlage: baum in docs/design/quelle/logik.js.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FolderInfo } from '../../../../core/types'
import type { FolderScope, TreeEntry, TreeList, TreeSearch } from '../../../../core/ordner-types'
import { Icon } from '../ui/Icon'
import { Klapp, OrdnerSymbol } from '../ui/Ordner'
import { PlusMinus } from '../ui/Zahl'
import { eltern, enthaelt, erwaehnung, stelleVon, suchBaum, trefferTeile, vollPfad, zeigePfad, type SuchKnoten } from '../../lib/baum'
import type { Geaendert } from '../../lib/geaendert'
import { treeApi, ZIEH_DATEI, type Bereich } from '../../state/ordner'
import { errText } from '../../state/store'
import { onWacht, wacheOrdner } from '../../lib/baumwacht'

// ---- Gelesene Ebenen und offene Ordner: gelten fuer alle Baeume und ueberstehen das Schliessen des Seitenfensters ----
const ebenen = new Map<string, TreeList>()
const offen = new Set<string>()
const zu = new Set<string>() // Wurzeln sind offen, bis man sie zuklappt
const EBENEN_MAX = 2000
const sch = (f: FolderInfo, dir: string): string => `${f.path}\n${dir}`
const begruesst = new Set<string>() // Hauptordner, die schon einmal zu sehen waren
export function baumVergessen(): void { ebenen.clear(); offen.clear(); zu.clear(); begruesst.clear() }

export interface BaumProps {
  bereich: Bereich
  suche: string
  /** Auswahl statt Ansehen („@“): bekommt den Anzeige-Pfad und den ganzen Pfad. */
  onDatei: (path: string, abs: string) => void
  /** Offene Datei (hervorgehoben). */
  auswahl?: string | null
  /** Diese Datei liest oder ändert Forge gerade. */
  live?: string | null
  geaendert?: ReadonlyMap<string, Geaendert>
  /** Aufklappen und zeigen; nonce = jedes Mal neu. */
  zeige?: { path: string; nonce: number } | null
  /** Rechtsklick auf einen Projektordner; fehlt = kein Menü (Auswahl). */
  onOrdnerMenue?: (f: FolderInfo, at: { x: number; y: number; viaKey: boolean }) => void
  /** Satz, wenn es noch keinen Ordner gibt; '' = der Rahmen sagt es schon, dann bleibt auch ein leerer Hauptordner still */
  leer?: string
  /** Änderungen auf der Platte beobachten (nur der Baum im Seitenfenster). */
  beobachten?: boolean
}

function useBaumDaten(b: Bereich, beobachten: boolean): { hole: (i: number, dir: string, offset?: number) => Promise<void>; neu: () => void } {
  const [, setStand] = useState(0)
  const neu = useCallback(() => setStand((n) => n + 1), [])
  const ref = useRef(b)
  ref.current = b
  const hole = useCallback(async (i: number, dir: string, offset = 0): Promise<void> => {
    const { scope, folders } = ref.current
    const f = folders[i]
    const api = treeApi()
    if (!scope || !f || !api) return
    let r: TreeList
    try { r = await api.list({ scope, folder: i, dir, offset }) } catch (e) { r = { entries: [], total: 0, error: errText(e) } }
    const k = sch(f, dir)
    const alt = offset ? ebenen.get(k) : undefined
    ebenen.delete(k)
    ebenen.set(k, alt ? { ...r, entries: [...alt.entries, ...r.entries] } : r)
    if (ebenen.size > EBENEN_MAX) ebenen.delete(ebenen.keys().next().value!)
    // Beim ersten Ansehen steht „src“ gleich offen (Vorlage) - danach gilt, was der Benutzer auf- und zuklappt
    if (f.main && !dir && !offset && !r.error && !begruesst.has(k)) {
      begruesst.add(k)
      if (r.entries.some((e) => e.dir && e.name === 'src')) { offen.add(sch(f, 'src')); void hole(i, 'src') }
    }
    neu()
  }, [neu])
  const key = b.folders.map((f) => f.path).join('\n')
  // Beim Oeffnen und bei anderen Ordnern: alles Sichtbare frisch lesen (Gelesenes bleibt solange stehen)
  useEffect(() => { for (const [i, dir] of sichtbar(ref.current.folders)) void hole(i, dir) }, [key, hole])
  const dirs = sichtbar(b.folders)
  const dirKey = beobachten ? JSON.stringify([b.scope, key, dirs]) : ''
  useEffect(() => {
    if (beobachten) wacheOrdner(ref.current.scope, sichtbar(ref.current.folders).map(([folder, dir]) => ({ folder, dir })))
  }, [dirKey, beobachten])
  useEffect(() => {
    if (!beobachten) return
    const ab = onWacht((e) => {
      const { folders } = ref.current
      if (e === 'frisch') { for (const [i, dir] of sichtbar(folders)) void hole(i, dir); return }
      for (const d of e.dirs) { const f = folders[d.folder]; if (f && ebenen.has(sch(f, d.dir))) void hole(d.folder, d.dir) }
    })
    return () => { ab(); wacheOrdner(null, []) }
  }, [beobachten, hole])
  return { hole, neu }
}
/** Offene Ebenen (Ordner-Nummer, Pfad), nur wenn auch alles darueber offen ist. */
function sichtbar(folders: readonly FolderInfo[]): [number, string][] {
  const out: [number, string][] = []
  folders.forEach((f, i) => {
    if (folders.length > 1 && zu.has(f.path)) return
    out.push([i, ''])
    for (const k of offen) {
      const [root, dir] = k.split('\n') as [string, string]
      if (root === f.path && dir && eltern(`${dir}/x`).every((d) => offen.has(sch(f, d)))) out.push([i, dir])
    }
  })
  return out
}

function useSuche(scope: FolderScope | null, q: string): TreeSearch | null {
  const [r, setR] = useState<{ q: string; r: TreeSearch } | null>(null)
  const s = JSON.stringify(scope)
  useEffect(() => {
    if (!q || !scope) { setR(null); return }
    let lebt = true
    const t = setTimeout(() => { void treeApi()?.search({ scope, query: q }).then((x) => { if (lebt) setR({ q, r: x }) }).catch(() => { if (lebt) setR({ q, r: { hits: [], more: false } }) }) }, 130)
    return () => { lebt = false; clearTimeout(t) }
  }, [s, q]) // eslint-disable-line react-hooks/exhaustive-deps
  return q ? r?.r ?? null : null
}

interface DateiZeileProps { p: string; abs: string; name: string; tief: number; q: string; c?: Geaendert; an: boolean; lv: boolean; klick: (path: string, abs: string) => void }
/** Eine Datei. Eigenes Bauteil: Bei tausend Zeilen zeichnet sich nur die neu, an der sich etwas ändert. */
const DateiZeile = memo(function DateiZeile({ p, abs, name, tief, q, c, an, lv, klick }: DateiZeileProps): React.JSX.Element {
  const [vor, mitte, nach] = trefferTeile(name, q)
  return (
    <button type="button" role="treeitem" aria-level={tief} tabIndex={-1} data-f={p} data-file-path={p} draggable title={abs}
      className={`or datei-z${c ? ' ge' : ''}${an ? ' on' : ''}${lv ? ' lv' : ''}`} onClick={() => klick(p, abs)}
      onDragStart={(e) => { e.dataTransfer.setData(ZIEH_DATEI, JSON.stringify({ path: p, abs })); e.dataTransfer.setData('text/plain', `${erwaehnung(p)} `); e.dataTransfer.effectAllowed = 'copy' }}>
      <Icon name="file" size={14} />
      <span className="nm">{vor}{mitte && <mark>{mitte}</mark>}{nach}</span>
      {c && c.plus !== undefined && <PlusMinus plus={c.plus} minus={c.minus ?? 0} merken={`baum:${p}`} />}
    </button>
  )
})

export default function Baum({ bereich: b, suche, onDatei, auswahl, live, geaendert, zeige, onOrdnerMenue, leer, beobachten = false }: BaumProps): React.JSX.Element {
  const q = suche.trim()
  const { hole, neu } = useBaumDaten(b, beobachten)
  const treffer = useSuche(b.scope, q)
  const wurzel = useRef<HTMLDivElement>(null)
  const [wink, setWink] = useState<string | null>(null)
  const viele = b.folders.length > 1
  const klickRef = useRef(onDatei)
  klickRef.current = onDatei
  const klickDatei = useCallback((path: string, abs: string): void => klickRef.current(path, abs), [])
  const suchwort = q.split('/').pop()!
  const pfade = useMemo(() => [...(geaendert?.keys() ?? [])], [geaendert])

  useEffect(() => {
    if (!zeige) return
    const z = stelleVon(b.folders, zeige.path)
    if (!z) return
    const f = b.folders[z.i]!
    zu.delete(f.path)
    for (const d of eltern(z.rel)) { offen.add(sch(f, d)); void hole(z.i, d) }
    void hole(z.i, '')
    neu()
    const p = zeigePfad(f, z.rel)
    setWink(p)
    const a = setTimeout(() => wurzel.current?.querySelector(`[data-f="${CSS.escape(p)}"]`)?.scrollIntoView({ block: 'center' }), 280)
    const e = setTimeout(() => setWink((x) => (x === p ? null : x)), 2600)
    return () => { clearTimeout(a); clearTimeout(e) }
  }, [zeige?.nonce, b.folders]) // eslint-disable-line react-hooks/exhaustive-deps

  const klappe = (i: number, dir: string): void => {
    const f = b.folders[i]!
    if (!dir) { if (zu.has(f.path)) { zu.delete(f.path); void hole(i, '') } else zu.add(f.path) }
    else { const k = sch(f, dir); if (offen.has(k)) offen.delete(k); else { offen.add(k); void hole(i, dir) } }
    neu()
  }

  const taste = (e: React.KeyboardEvent): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.or')
    if (!el || e.altKey || e.ctrlKey || e.metaKey) return
    const alle = [...(wurzel.current?.querySelectorAll<HTMLElement>('.or') ?? [])].filter((x) => !x.closest('.klapp:not(.auf)'))
    const i = alle.indexOf(el)
    const auf = el.getAttribute('aria-expanded')
    let ziel: HTMLElement | undefined
    if (e.key === 'ArrowDown') ziel = alle[i + 1]
    else if (e.key === 'ArrowUp') ziel = alle[i - 1]
    else if (e.key === 'Home') ziel = alle[0]
    else if (e.key === 'End') ziel = alle[alle.length - 1]
    else if (e.key === 'ArrowRight') { if (auf === 'false') { el.click(); ziel = el } else if (auf === 'true') ziel = alle[i + 1] }
    else if (e.key === 'ArrowLeft') { if (auf === 'true') { el.click(); ziel = el } else ziel = el.closest('.klapp')?.previousElementSibling as HTMLElement | undefined }
    else return
    e.preventDefault()
    ziel?.focus()
  }

  const datei = (i: number, rel: string, tief: number): React.JSX.Element => {
    const f = b.folders[i]!
    const p = zeigePfad(f, rel)
    return <DateiZeile key={`f${rel}`} p={p} abs={vollPfad(f, rel)} name={rel.split('/').pop()!} tief={tief} q={suchwort} c={geaendert?.get(p)} an={auswahl === p || wink === p} lv={!!live && live === p} klick={klickDatei} />
  }
  const ordner = (i: number, dir: string, auf: boolean, tief: number, kinder: () => React.ReactNode): React.JSX.Element => {
    const f = b.folders[i]!
    const p = zeigePfad(f, dir)
    const lv = !!live && !auf && (live === p || live.startsWith(`${p}/`))
    return (
      <React.Fragment key={`d${dir}`}>
        <button type="button" role="treeitem" aria-level={tief} aria-expanded={auf} tabIndex={-1} data-file-path={p} data-dir="1" className={`or${lv ? ' lv' : ''}`} title={vollPfad(f, dir)} onClick={() => { if (!q) klappe(i, dir) }}>
          <OrdnerSymbol offen={auf} size={14} /><span className="nm">{dir.split('/').pop()}</span>
          {enthaelt(pfade, f, dir, b.folders) && <i className="gp" title="Darin hat Forge etwas geändert" />}
        </button>
        <Klapp offen={auf} className="of">{auf || ebenen.has(sch(f, dir)) ? kinder() : null}</Klapp>
      </React.Fragment>
    )
  }
  const ebene = (i: number, dir: string, tief: number): React.ReactNode => {
    const f = b.folders[i]!
    const l = ebenen.get(sch(f, dir))
    if (!l) return null
    if (l.error) return <div className="lee">{l.error}</div>
    if (!l.entries.length) return leer === '' && !dir ? null : <div className="lee">Der Ordner ist leer.</div>
    const rel = (e: TreeEntry): string => (dir ? `${dir}/${e.name}` : e.name)
    return (
      <>
        {l.entries.map((e) => (e.dir ? ordner(i, rel(e), offen.has(sch(f, rel(e))), tief, () => ebene(i, rel(e), tief + 1)) : datei(i, rel(e), tief)))}
        {l.total > l.entries.length && <button type="button" className="or mehr" tabIndex={-1} onClick={() => void hole(i, dir, l.entries.length)}><span className="nm">{(l.total - l.entries.length).toLocaleString('de-DE')} weitere anzeigen</span></button>}
      </>
    )
  }
  const fund = (i: number, n: SuchKnoten, dir: string, tief: number): React.ReactNode => (
    <>
      {[...n.dirs].map(([x, k]) => { const d = dir ? `${dir}/${x}` : x; return ordner(i, d, true, tief, () => fund(i, k, d, tief + 1)) })}
      {n.files.map((rel) => datei(i, rel, tief))}
    </>
  )

  if (!b.folders.length) return leer === '' ? <></> : <div className="lee">{leer ?? 'Dieser Chat hat noch keinen Ordner.'}</div>
  return (
    <div ref={wurzel} className="baum" role="tree" aria-label="Dateien" tabIndex={0} onKeyDown={taste} onFocus={(e) => { if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) wurzel.current?.querySelector<HTMLElement>('.or')?.focus({ preventScroll: true }) }}>
      {b.folders.map((f, i) => {
        const fund0 = q ? treffer && suchBaum(treffer.hits, i) : null
        if (q && !(fund0 && (fund0.dirs.size || fund0.files.length))) return null
        const inhalt = q ? fund(i, fund0!, '', viele ? 2 : 1) : ebene(i, '', viele ? 2 : 1)
        if (!viele) return <React.Fragment key={f.path}>{inhalt}</React.Fragment>
        const auf = !!q || !zu.has(f.path)
        const lv = !!live && !auf && stelleVon(b.folders, live)?.i === i
        return (
          <React.Fragment key={f.path}>
            <button type="button" role="treeitem" aria-level={1} aria-expanded={auf} tabIndex={-1} className={`or wz${lv ? ' lv' : ''}`} title={`${f.path}${f.main ? ' · hier wird gebaut' : f.access === 'lesen' ? ' · nur lesen' : ' · darf ändern'}`}
              onClick={() => { if (!q) klappe(i, '') }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onOrdnerMenue?.(f, { x: e.clientX, y: e.clientY, viaKey: false }) }}
              onKeyDown={(e) => { if (onOrdnerMenue && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onOrdnerMenue(f, { x: r.left + 12, y: r.bottom - 4, viaKey: true }) } }}>
              <OrdnerSymbol offen={auf} size={14} /><span className="nm">{f.name}</span>
              {enthaelt(pfade, f, '', b.folders) && <i className="gp" />}
              {!f.main && f.access === 'lesen' && <span className="schl" title="Nur lesen"><Icon name="lock" size={13} label="Nur lesen" /></span>}
            </button>
            <Klapp offen={auf} className="of">{inhalt}</Klapp>
          </React.Fragment>
        )
      })}
      {q && treffer && !treffer.hits.length && <div className="lee">Keine Datei gefunden.</div>}
      {q && treffer?.more && <div className="lee">Es gibt noch mehr Treffer – tippe genauer.</div>}
    </div>
  )
}
