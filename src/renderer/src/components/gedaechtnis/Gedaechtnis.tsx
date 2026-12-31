// Welle 74: Seite "Gedächtnis" (docs/design/DESIGN.md, Vorlage mem/memKarte): Gemerkt, Regeln, Quellen. Ersetzt den 3D-Graphen.
// Welle 85: Filter „Gebaut“ (Arbeitsstände), Vermerk „in jedem Chat“ bzw. „passt nicht mehr hinein“ an den Einträgen des Benutzers.
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { LearnedFilesIndex, MemoryPoint } from '../../../../core/types'
import { getApi } from '../../state/api'
import { ZURUECK, addMemory, errText, learnFiles, learnProgressLine, leaveViews, patchState, refreshMemory, showMemory, toast, useStore } from '../../state/store'
import { projectDisplayName } from '../../lib/history'
import { IconButton } from '../ui/Button'
import ContextMenu, { type OpenAt } from '../ui/ContextMenu'
import { Icon } from '../ui/Icon'
import Menu, { type MenuEntry } from '../ui/Menu'
import { Tabs } from '../ui/Tabs'
import { fragen } from '../ui/Frage'
import { aenderbar, artVon, benutzt, giltFuer, inJedemChat, Karte, vergessen } from './Karte'
import { ohnePlatz } from '../../../../core/memory/uebersicht'
import { weiterbauen } from '../../state/weiterbauen'
import { dateiVon, FILTER, gliedern, istNeu, type Datei, type Filter } from './daten'
import { Liste, type Posten } from './Liste'
import Quellen from './Quellen'
import Regeln from './Regeln'
import { GKopf, GZeile } from './Zeile'
import { pathStyleKey } from '../../../../core/platform'
import { useGemerkteBefehle, vergissPruefbefehl } from '../../state/pruefbefehle'
import { PruefbefehlKarte } from '../schritte/Pruefbefehl'

type Reiter = 'gemerkt' | 'regeln' | 'quellen'
let letzterReiter: Reiter = 'gemerkt'
const REITER = [{ id: 'gemerkt', label: 'Gemerkt' }, { id: 'regeln', label: 'Regeln' }, { id: 'quellen', label: 'Quellen' }] as const

const datum = (t: number): string => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })
const kopieren = (t: string): void => { void navigator.clipboard.writeText(t).then(() => toast('Kopiert')).catch(() => toast('Kopieren ging nicht.', 'error')) }

function Gemerkt(): React.JSX.Element {
  const punkte = useStore((s) => s.memory)
  const projekte = useStore((s) => s.projects)
  const namen = useStore((s) => s.settings.ui.projectNames)
  const fokus = useStore((s) => s.memoryFocus)
  const stand = useStore((s) => s.learnProgress)
  const befehle = useGemerkteBefehle()
  const [neu, setNeu] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('Alle')
  const [auf, setAuf] = useState<ReadonlySet<string>>(() => new Set(fokus ? [fokus] : []))
  const [bearbeiten, setBearbeiten] = useState<string | null>(null)
  const [alle, setAlle] = useState<ReadonlySet<string>>(new Set()) // Dateien, deren Eintraege einzeln gezeigt werden
  const [zeige, setZeige] = useState<{ key: string; n: number; fokus?: boolean } | null>(null)
  const [gelernt, setGelernt] = useState<LearnedFilesIndex['files']>({})
  const [menue, setMenue] = useState<{ at: OpenAt; eintraege: MenuEntry[] } | null>(null)
  const suche = useDeferredValue(q)
  const G = useMemo(() => gliedern(punkte, { q: suche, filter, projekte, gelernt }), [punkte, suche, filter, projekte, gelernt])
  const zuViel = useMemo(() => ohnePlatz(punkte), [punkte])

  useEffect(() => { void refreshMemory() }, [])
  useEffect(() => { void getApi().memory.learnedFiles().then((i) => setGelernt(i.files)).catch(() => undefined) }, [punkte.length])
  // Sprung von aussen (Klick im Chat, neu gemerkt): Filter weg, Eintrag aufklappen, hinrollen
  useEffect(() => {
    if (!fokus) return
    const p = punkte.find((x) => x.id === fokus)
    if (!p) return
    setQ(''); setFilter('Alle')
    const d = dateiVon(p)
    if (d) setAlle((s) => new Set(s).add(d))
    setAuf((s) => new Set(s).add(p.id))
    setZeige((z) => ({ key: p.id, n: (z?.n ?? 0) + 1 }))
    showMemory(true, null)
  }, [fokus, punkte]) // eslint-disable-line react-hooks/exhaustive-deps

  const um = (id: string): void => { setBearbeiten(null); setAuf((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n }) }
  const oeffnen = (id: string, schreiben: boolean): void => { setAuf((s) => new Set(s).add(id)); setBearbeiten(schreiben ? id : null) }
  const menueFuer = (p: MemoryPoint) => (at: OpenAt): void => setMenue({ at, eintraege: [
    p.art === 'stand' && { icon: 'play', label: 'Weiterbauen', run: () => weiterbauen(p) },
    aenderbar(p) && p.art !== 'stand' && { icon: 'folder', label: 'Gilt für', sub: giltFuer(p) },
    aenderbar(p) && { icon: 'pen', label: 'Bearbeiten', keys: 'F2', run: () => oeffnen(p.id, true) },
    { icon: 'clip', label: 'Kopieren', run: () => kopieren(p.body && p.body !== p.title ? `${p.title}\n${p.body}` : p.title) },
    !p.readOnly && { sep: true },
    !p.readOnly && { icon: 'trash', label: 'Vergessen', keys: 'Entf', run: () => void vergessen(p) }
  ] })
  const dateiWeg = async (d: Datei): Promise<void> => {
    const weg = d.punkte.filter((p) => !p.readOnly)
    const alleDerDatei = punkte.filter((p) => dateiVon(p) === dateiVon(d.punkte[0]!) && !p.readOnly).length
    if (weg.length < alleDerDatei && !(await fragen({ titel: `${weg.length} gefundene Einträge vergessen?`, text: `Die Suche zeigt nur einen Teil von ${d.name}. Die übrigen ${alleDerDatei - weg.length} bleiben.`, ja: 'Vergessen' }))) return
    try { await getApi().memory.delete(weg.map((p) => p.id)) } catch (e) { toast(`Vergessen fehlgeschlagen: ${errText(e)}`, 'error'); return }
    const ids = new Set(weg.map((p) => p.id))
    patchState((s) => ({ memory: s.memory.filter((p) => !ids.has(p.id)) }))
    const zurueck = getApi().memory.restoreAll
    toast(`${weg.length} Einträge vergessen`, 'info', zurueck ? { ms: 10_000, action: { label: 'Rückgängig', run: () => { void zurueck(weg).then(() => refreshMemory()).catch((e) => toast(`Zurückholen fehlgeschlagen: ${errText(e)}`, 'error')) } } } : {})
  }
  const dateiNeu = (d: Datei): void => { toast(`${d.name} wird neu eingelesen, sobald das Modell Pause hat`); void learnFiles([d.pfad!]) }
  const alleZeigen = (d: Datei): void => setAlle((s) => { const n = new Set(s); if (!n.delete(d.punkte[0] ? dateiVon(d.punkte[0])! : d.name)) n.add(dateiVon(d.punkte[0]!)!); return n })

  const rechts = (p: MemoryPoint): string => (zuViel.has(p.id) ? 'passt nicht mehr hinein' : p.art === 'stand' ? datum(p.updatedAt) : istNeu(p) ? 'neu' : inJedemChat(p) ? 'in jedem Chat' : benutzt(p.uses))
  const posten: Posten[] = []
  const zeile = (p: MemoryPoint, einzug?: boolean): void => {
    const offen = auf.has(p.id)
    posten.push({ key: p.id, art: 'zeile', inhalt: (aktiv) => <GZeile k={p.id} aktiv={aktiv} einzug={einzug} symbol={artVon(p).symbol} text={p.title} rechts={rechts(p)} offen={offen} titel={zuViel.has(p.id) ? 'Am Anfang eines Chats ist für deine Einträge kein Platz mehr. Kürze einen oder schalte einen aus.' : p.art === 'stand' ? 'Von Forge nach einem Auftrag festgehalten' : istNeu(p) ? 'Neu gemerkt' : inJedemChat(p) ? 'Steht am Anfang jedes neuen Chats' : p.uses ? `Forge hat es ${benutzt(p.uses)} benutzt` : 'Noch nie benutzt'} onKlick={() => um(p.id)} menue={menueFuer(p)} /> })
    if (offen) posten.push({ key: `k:${p.id}`, art: 'karte', inhalt: () => <div className={`det${einzug ? ' drin' : ''}`}><Karte p={p} bearbeiten={bearbeiten === p.id} onBearbeitet={() => { setBearbeiten(null); setZeige((z) => ({ key: p.id, n: (z?.n ?? 0) + 1 })) }} /></div> })
  }
  // Der Pruefbefehl, den Forge sich fuer ein Projekt gemerkt hat, steht als erste Zeile bei diesem Projekt
  const w = suche.trim().toLowerCase()
  const frei = new Map((filter === 'Alle' || filter === 'Fakten' ? befehle : []).filter((b) => !w || `${b.command} prüfbefehl`.toLowerCase().includes(w)).map((b) => [pathStyleKey(b.cwd), b]))
  const befehlZeile = (projekt: string): void => {
    const b = frei.get(pathStyleKey(projekt))
    if (!b) return
    frei.delete(pathStyleKey(projekt))
    const k = `pb:${projekt}`
    const offen = auf.has(k)
    posten.push({ key: k, art: 'zeile', inhalt: (aktiv) => <GZeile k={k} aktiv={aktiv} symbol="check" text={`${b.command} prüft dieses Projekt`} rechts="" offen={offen} titel="Von Forge gemerkt" onKlick={() => um(k)} menue={(at) => setMenue({ at, eintraege: [{ icon: 'clip', label: 'Kopieren', run: () => kopieren(b.command) }, { sep: true }, { icon: 'trash', label: 'Vergessen', run: () => void vergissPruefbefehl(b.cwd, b.command) }] })} /> })
    if (offen) posten.push({ key: `k:${k}`, art: 'karte', inhalt: () => <div className="det"><PruefbefehlKarte cwd={b.cwd} befehl={b.command} /></div> })
  }
  for (const g of G.gruppen) {
    posten.push({ key: g.ohneOrdner ? 'g:ohne' : `g:${g.projekt ?? ''}`, art: 'kopf', inhalt: () => <GKopf symbol={g.ohneOrdner ? 'box' : 'globe'} ordner={!!g.projekt} name={g.projekt ? projectDisplayName(g.projekt, namen) : g.ohneOrdner ? 'Ohne Projektordner gebaut' : 'Überall'} zusatz={g.punkte.length.toLocaleString('de-DE')} /> })
    if (g.projekt) befehlZeile(g.projekt)
    for (const p of g.punkte) zeile(p)
  }
  for (const b of [...frei.values()]) {
    posten.push({ key: `g:${b.cwd}`, art: 'kopf', inhalt: () => <GKopf symbol="folder" ordner name={projectDisplayName(b.cwd, namen)} zusatz="" /> })
    befehlZeile(b.cwd)
  }
  if (G.dateien.length) posten.push({ key: 'g:dateien', art: 'kopf', inhalt: () => <GKopf symbol="file" name="Aus Dateien gelernt" zusatz={G.ausDateien.toLocaleString('de-DE')} /> })
  for (const d of G.dateien) {
    const id = dateiVon(d.punkte[0]!)!
    const k = `d:${id}`
    const offen = auf.has(k)
    const n = d.punkte.length
    const ganz = alle.has(id)
    const knoepfe: MenuEntry[] = [
      { icon: 'list', label: ganz ? 'Einzelne ausblenden' : 'Alle zeigen', run: () => { setAuf((s) => new Set(s).add(k)); alleZeigen(d) } },
      d.pfad ? { icon: 'again', label: 'Neu einlesen', run: () => dateiNeu(d) } : null,
      { sep: true },
      { icon: 'trash', label: 'Alle vergessen', run: () => void dateiWeg(d) }
    ]
    posten.push({ key: k, art: 'zeile', inhalt: (aktiv) => <GZeile k={k} aktiv={aktiv} symbol="file" text={d.name} rechts={`${n.toLocaleString('de-DE')} ${n === 1 ? 'Eintrag' : 'Einträge'}`} offen={offen || ganz} titel={d.pfad} onKlick={() => { if (ganz) alleZeigen(d); if (ganz === offen || offen) um(k) }} menue={(at) => setMenue({ at, eintraege: knoepfe })} /> })
    if (offen || ganz) posten.push({ key: `k:${k}`, art: 'karte', inhalt: () => (
      <div className="det">
        {!ganz && d.punkte.slice(0, 3).map((p) => <p key={p.id}>{p.title}</p>)}
        <div className="dim">{!ganz && n > 3 ? `… ${(n - 3).toLocaleString('de-DE')} weitere${d.gelerntAm ? `, gelernt am ${datum(d.gelerntAm)}` : ''}` : d.gelerntAm ? `Gelernt am ${datum(d.gelerntAm)}` : 'Zeitpunkt unbekannt'}</div>
        <div className="acts">
          <button type="button" className="sbtn" onClick={() => alleZeigen(d)}>{ganz ? 'Einzelne ausblenden' : 'Alle zeigen'}</button>
          {d.pfad && <button type="button" className="sbtn" onClick={() => dateiNeu(d)}>Neu einlesen</button>}
          <button type="button" className="sbtn" onClick={() => void dateiWeg(d)}>Alle vergessen</button>
        </div>
      </div>
    ) })
    if (ganz) for (const p of d.punkte) zeile(p, true)
  }

  const taste = (e: React.KeyboardEvent, key: string): void => {
    const p = punkte.find((x) => x.id === key)
    if (!p) return
    if (e.key === 'F2' && aenderbar(p)) { e.preventDefault(); oeffnen(p.id, true) }
    if (e.key === 'Delete' && !e.repeat && !p.readOnly) { // gedrueckt halten raeumt nicht die ganze Liste leer
      e.preventDefault()
      // danach steht der Fokus auf dem naechsten Eintrag (sonst dem vorigen), damit ein zweites Entf weitermacht
      const zeilen = posten.filter((x) => x.art === 'zeile')
      const i = zeilen.findIndex((x) => x.key === key)
      const ziel = (zeilen[i + 1] ?? zeilen[i - 1])?.key
      void vergessen(p).then((weg) => { if (weg && ziel) setZeige((z) => ({ key: ziel, n: (z?.n ?? 0) + 1, fokus: true })) })
    }
  }
  return (
    <>
      <form className="gn" onSubmit={(e) => { e.preventDefault(); const t = neu.trim(); if (!t) { e.currentTarget.querySelector('input')?.focus(); return } setNeu(''); void addMemory({ title: t.length > 120 ? `${t.slice(0, 117)}…` : t, body: t.length > 120 ? t : '', tags: ['regel'], ueberall: true }) }}>
        <input type="text" aria-label="Etwas merken" autoComplete="off" placeholder="Etwas merken, zum Beispiel: Schreibe Kommentare auf Deutsch" value={neu} maxLength={2000} onChange={(e) => setNeu(e.target.value)} />
        <button type="submit" className="bt">Merken</button>
      </form>
      <div className="gf">
        <label className="find"><Icon name="search" size={14} /><input type="text" aria-label="Gedächtnis durchsuchen" placeholder="Suchen" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') } }} /></label>
        <div className="ga" role="group" aria-label="Nur zeigen">{FILTER.map((f) => <button type="button" key={f} aria-pressed={f === filter} onClick={() => setFilter(f)}>{f}</button>)}</div>
      </div>
      {stand && stand.phase !== 'fertig' && <div className="dim gh" role="status">{learnProgressLine(stand)}</div>}
      {!posten.length && <div className="dim lee">{punkte.length ? 'Nichts gefunden.' : 'Noch nichts gemerkt. Forge hält hier fest, was gebaut wurde, und du trägst ein, was immer gelten soll.'}</div>}
      <Liste posten={posten} zeige={zeige} label="Gemerktes" onTaste={taste} />
      {!!punkte.length && <div className="dim gh">Jeder neue Chat bekommt eine kurze Übersicht: deine Einträge und was in seinem Ordner gebaut wurde. Alles andere findet das Modell über die Suche.</div>}
      {menue && <ContextMenu at={menue.at} entries={menue.eintraege} label="Eintrag" onClose={() => setMenue(null)} />}
    </>
  )
}

export default function Gedaechtnis(): React.JSX.Element {
  const [reiter, setReiter] = useState<Reiter>(letzterReiter)
  const fokus = useStore((s) => s.memoryFocus)
  const [mehr, setMehr] = useState(false)
  const mehrRef = useRef<HTMLButtonElement>(null)
  const wechsel = (r: Reiter): void => { letzterReiter = r; setReiter(r) }
  useEffect(() => { if (fokus) wechsel('gemerkt') }, [fokus])
  return (
    <div className="seite">
      <div className="set gm">
        <div className="gk">
          <Tabs label="Gedächtnis" value={reiter} onChange={wechsel} items={REITER} />
          <span className="spacer" />
          <IconButton icon="dots" label="Mehr" btnRef={mehrRef} aria-haspopup="menu" aria-expanded={mehr} onClick={() => setMehr((o) => !o)} />
          <IconButton icon="x" className="seite-zu" label={ZURUECK} onClick={leaveViews} />
        </div>
        <div role="tabpanel" aria-label={REITER.find((r) => r.id === reiter)!.label}>{reiter === 'gemerkt' ? <Gemerkt /> : reiter === 'regeln' ? <Regeln /> : <Quellen />}</div>
      </div>
      {mehr && <Menu anchor={mehrRef} placement="bottom-end" label="Mehr" onClose={() => setMehr(false)} entries={[
        { icon: 'file', label: 'Aus Dateien lernen …', desc: 'Das Modell liest sie und merkt sich das Wichtige', run: () => void learnFiles() },
        { icon: 'folder', label: 'Ordner des Gedächtnisses öffnen', run: () => void getApi().memory.openFolder().catch((e: unknown) => toast(errText(e), 'error')) }
      ]} />}
    </div>
  )
}
