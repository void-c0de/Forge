// Gedaechtnis: was Forge sich gemerkt hat, nach Geltung (ueberall, je Projekt), zuletzt eine Zeile je Datei, aus der es gelernt hat.
// Suchen, merken, bearbeiten, umschalten, vergessen mit "Rückgängig". Tausende Eintraege bleiben fluessig: gezeichnet wird stueckweise.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { PcKnopf } from '../blatt/Pc'
import { punktFenster } from '../blatt/Punkt'
import { pruefbefehlFenster } from '../blatt/Pruefbefehl'
import { regelnFenster, useRegelZahl } from '../blatt/Regeln'
import { basename, samePath } from '../lib/format'
import { FILTER, gliedern, istNeu, klasse, type Datei, type Filter, type Gliederung } from '../lib/gedaechtnis'
import { ticken } from '../lib/native'
import { CH, type MemoryPoint } from '../lib/types'
import { call, refreshMemory, useStore } from '../state/store'
import { pruefbefehlVon, usePruefbefehle } from '../state/pruefbefehle'
import { klartext, merken, vergessen } from '../state/taten'
import { fenster, fensterZu, melde, menue, weiter } from '../state/ui'
import { Gruppe, Knopf, Rund, Satz, useAbsenden, Warten, Zeig } from '../ui/Teile'

const STUECK = 60
function Zeile({ p }: { p: MemoryPoint }): React.JSX.Element {
  return <button type="button" onClick={() => { ticken(); punktFenster(p.id, p.title) }}><span className="t"><span className="zwei"><Satz text={p.title} /></span></span><span className="v">{p.art === 'stand' ? 'gebaut' : p.uses ? `${p.uses} Mal` : istNeu(p) ? 'neu' : klasse(p) === 'benutzer' ? 'immer' : 'nie'}</span></button>
}
/** Lange Liste: erst 60, der Rest kommt beim Scrollen. */
function Punkte({ l, vorn }: { l: MemoryPoint[]; vorn?: React.ReactNode }): React.JSX.Element {
  const [n, setN] = useState(STUECK)
  const ende = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ende.current || n >= l.length) return
    const io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) setN((x) => x + STUECK) }, { rootMargin: '800px' })
    io.observe(ende.current)
    return () => io.disconnect()
  }, [n, l.length])
  return <><div className="kg">{vorn}{l.slice(0, n).map((p) => <Zeile key={p.id} p={p} />)}</div>{n < l.length && <div ref={ende} className="mehr-da">{l.length - n} weitere</div>}</>
}

function Neu(): React.JSX.Element {
  const [t, setT] = useState('')
  const [projekt, setProjekt] = useState<string>('')
  const projekte = useStore((s) => s.projects)
  const [geht, absenden] = useAbsenden()
  const los = (): void => { if (t.trim()) absenden(() => merken(t, projekt || null).then((ok) => { if (ok) melde('Gemerkt'); return ok })) }
  return (
    <>
      <textarea className="feld kbd" rows={3} value={t} onChange={(e) => setT(e.target.value)} placeholder="Zum Beispiel: Antworten kurz und auf Deutsch" aria-label="Etwas merken" />
      {projekte.length > 0 && <div className="chips quer">{['', ...projekte].map((p) => <button key={p} type="button" className="chip" aria-pressed={p === projekt} onClick={() => setProjekt(p)}>{p ? basename(p) : 'Überall'}</button>)}</div>}
      <p className="note">Steht am Anfang jedes neuen Chats, in dem es gilt. Ausschalten kannst du das am Eintrag.</p>
      <div className="acts"><Knopf haupt text={geht ? 'Moment …' : 'Merken'} aus={geht || !t.trim()} onClick={los} /></div>
    </>
  )
}
function Suche(): React.JSX.Element {
  const memory = useStore((s) => s.memory)
  const [q, setQ] = useState('')
  const [f, setF] = useState<Filter>('Alle')
  const spaet = useDeferredValue(q)
  const l = useMemo(() => { const g = gliedern(memory, { q: spaet, filter: f }); return [...g.gruppen.flatMap((x) => x.punkte), ...g.dateien.flatMap((x) => x.punkte)] }, [memory, spaet, f])
  return (
    <>
      <div className="nt fest"><input className="kbd" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Im Gedächtnis suchen" aria-label="Im Gedächtnis suchen" enterKeyHint="search" /></div>
      <div className="chips quer">{FILTER.map((x) => <button key={x} type="button" className="chip" aria-pressed={x === f} onClick={() => setF(x)}>{x}</button>)}</div>
      {l.length ? <Punkte key={`${spaet}|${f}`} l={l} /> : <p className="leer">Nichts gefunden.</p>}
    </>
  )
}
function DateiInhalt({ name }: { name: string }): React.JSX.Element {
  const memory = useStore((s) => s.memory)
  const d = useMemo(() => gliedern(memory).dateien.find((x) => x.name === name), [memory, name])
  const [sicher, setSicher] = useState(false)
  if (!d) return <p className="leer">Aus dieser Datei ist nichts mehr da.</p>
  return <><Punkte l={d.punkte} /><div className="acts"><Knopf text={sicher ? `Wirklich ${d.punkte.length} vergessen?` : 'Alles daraus vergessen'} onClick={() => { if (!sicher) { setSicher(true); return } fensterZu(); void vergessen(d.punkte) }} /></div></>
}
function Dateien({ l }: { l: Datei[] }): React.JSX.Element {
  return <Gruppe>{l.map((d) => <Zeig key={d.name} symbol="file" text={d.name} wert={String(d.punkte.length)} onClick={() => weiter({ name: d.name, inhalt: <DateiInhalt name={d.name} /> })} />)}</Gruppe>
}
interface QuelleStand { id: string; name: string; path: string; enabled: boolean; files: number; chunks: number; indexedAt: number | null; error?: string; indexing?: boolean; unreachable?: boolean }
function Quellen(): React.JSX.Element {
  const [l, setL] = useState<QuelleStand[] | null>(null)
  const [f, setF] = useState('')
  useEffect(() => { let an = true; call<QuelleStand[]>(CH.KNOWLEDGE_LIST).then((r) => { if (an) setL(r ?? []) }, (e) => { if (an) setF(klartext(e)) }); return () => { an = false } }, [])
  if (f) return <p className="leer">{f}</p>
  if (!l) return <Warten text="Holt die Quellen" />
  if (!l.length) return <p className="leer">Noch keine Ordner zum Nachschlagen. Hinzufügen kannst du sie am PC unter Gedächtnis, Quellen.</p>
  return <Gruppe>{l.map((q) => <div key={q.id}><Icon name="folder" /><span className="t">{q.name}<small className="umbruch">{q.path}</small></span><span className="v">{q.indexing ? 'liest ein' : q.unreachable || q.error ? 'nicht da' : `${q.files} Dateien`}</span></div>)}</Gruppe>
}

export function Gedaechtnis({ aktiv }: { aktiv: boolean }): React.JSX.Element {
  const memory = useStore((s) => s.memory)
  const projekte = useStore((s) => s.projects)
  const da = useStore((s) => s.conn === 'connected')
  const [art, setArt] = useState<'alles' | 'viel'>('alles')
  const regeln = useRegelZahl(aktiv && da)
  const [quellen, setQuellen] = useState<number | null>(null)
  useEffect(() => {
    if (!aktiv || !da) return
    void refreshMemory()
    void call<QuelleStand[]>(CH.KNOWLEDGE_LIST).then((l) => setQuellen(Array.isArray(l) ? l.length : null), () => undefined)
  }, [aktiv, da])
  const g = useMemo(() => gliedern(memory, { projekte }), [memory, projekte])
  // Womit Forge ein Projekt prueft, steht bei seinem Gemerkten - auch wenn es sonst noch nichts gibt
  const pb = usePruefbefehle(aktiv && da) ?? []
  const gruppen: Gliederung['gruppen'] = [...g.gruppen, ...pb.filter((x) => !g.gruppen.some((y) => y.projekt && samePath(y.projekt, x.cwd))).map((x) => ({ projekt: x.cwd, punkte: [] as MemoryPoint[] }))]
  const pruef = (cwd: string | null | undefined): React.ReactNode => { const b = cwd && pruefbefehlVon(pb, cwd); return b ? <button type="button" onClick={() => { ticken(); pruefbefehlFenster(cwd, b) }}><span className="t"><Satz text={`\`${b}\` prüft dieses Projekt`} /></span></button> : null }
  const neuDazu = (): void => fenster({ name: 'Etwas merken', inhalt: <Neu /> })
  return (
    <>
      <header className="hd"><PcKnopf /><span className="sp" /><div className="gr">
        <Rund className="" name="search" label="Im Gedächtnis suchen" onClick={() => fenster({ name: 'Suchen', voll: true, inhalt: <Suche /> })} />
        <Rund className="" name="mehr" label="Mehr" onClick={(e) => menue(e.currentTarget, [{ symbol: 'mark', text: 'Etwas merken', tun: neuDazu, aus: !da }, { symbol: 'list', text: art === 'alles' ? 'Meistbenutzte zuerst' : 'Neueste zuerst', tun: () => setArt(art === 'alles' ? 'viel' : 'alles') }], true)} />
      </div></header>
      <h1 className="big">Gedächtnis</h1>
      <main className="sf"><div className="sc">
        {!memory.length && <button type="button" className="hier" onClick={neuDazu} disabled={!da}><Icon name="plus" />Etwas merken</button>}
        {!memory.length && <p className="leer">{da ? 'Noch nichts gemerkt. Forge hält hier fest, was gebaut wurde, und du trägst ein, was immer gelten soll.' : 'Sobald dein PC da ist, steht hier, was Forge sich gemerkt hat.'}</p>}
        {gruppen.map((x) => { const l = art === 'viel' ? [...x.punkte].sort((a, b) => b.uses - a.uses) : x.punkte; return <section key={x.projekt ?? (x.ohneOrdner ? 'ohne' : '')}><div className="se">{x.projekt ? basename(x.projekt) : x.ohneOrdner ? 'Ohne Projektordner gebaut' : 'Überall'}</div><Punkte l={l} vorn={pruef(x.projekt)} /></section> })}
        <div className="se">Mehr</div>
        <Gruppe>
          {g.dateien.length > 0 && <Zeig text="Aus Dateien gelernt" wert={`${g.dateien.length} ${g.dateien.length === 1 ? 'Datei' : 'Dateien'}`} onClick={() => fenster({ name: 'Aus Dateien gelernt', inhalt: <Dateien l={g.dateien} /> })} />}
          <Zeig text="Regeln" aus={!da} wert={regeln} onClick={regelnFenster} />
          <Zeig text="Quellen" aus={!da} wert={quellen === null ? '' : quellen ? `${quellen} Ordner` : 'noch keine'} onClick={() => fenster({ name: 'Quellen', inhalt: <Quellen /> })} />
        </Gruppe>
      </div></main>
    </>
  )
}
