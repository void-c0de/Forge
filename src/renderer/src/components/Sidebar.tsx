// Linke Leiste (docs/design/DESIGN.md, "Aufbau" → Links; Vorbild: side/drop/move/kill in docs/design/quelle/logik.js):
// Forge · Neuer Chat · Suchen · Projekte mit ihren Chats · „Neues Projekt“ · unten Gedächtnis und Einstellungen. Projekte klappen mit
// demselben Ordner-Symbol wie der Dateibaum, zugeklappt steht die Zahl der Chats da und ein Punkt, wenn einer laeuft.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getState, leaveViews, moveChats, newSession, openDrawer, openMemory, openProjectDialog, openSettings, renameProject, revealFolder, setPanelSize, setPinnedProjects, setSessionFilter, setzeGanz, setzeZu,
  setSidebarCollapsed, trashChats, useSessionFilter, useStore
} from '../state/store'
import { LEISTE_ZU, PANEL_LIMITS, applySavedLayoutSizes, getCssPx, leisteMax, savePanelSize, setCssPx } from '../lib/resize'
import { GLEITEN } from '../lib/gleiten'
import { fokusWennWeg } from '../lib/fokus'
import { moveProject } from '../lib/history'
import { BLOCK_MAX, OHNE_PROJEKT, ausschnitt, istEntwurf, leiste, neueAuswahl, reihenfolge, zeilenSchluessel, type LeistenChat, type LeistenGruppe } from '../lib/leiste'
import { Umordnen } from '../lib/umordnen'
import EntwurfZeile from './EntwurfZeile'
import SessionItem, { ZIEH_CHAT } from './SessionItem'
import { ForgeZeichen } from './ui/ForgeZeichen'
import { Chevron, Icon } from './ui/Icon'
import { Griff } from './ui/Griff'
import { Klapp, OrdnerSymbol } from './ui/Ordner'
import { contextMenuHandlers } from './ui/ContextMenu'
import Menu from './ui/Menu'
import type { Anchor } from './ui/Popover'
import ChatSearch, { type SuchStand } from './ChatSearch'
import { gesehen, istNeu } from '../../../core/gesehen'
import ServerZeile from './ServerZeile'
import UpdateButton from './UpdateButton'
import { bindingsOf, kurzTaste } from '../lib/shortcuts'
import { pathStyleKey } from '../../../core/platform'
import ProjectDeleteDialog from './ProjectDeleteDialog'
import { basename } from '../lib/paths'

const ZIEH_PROJEKT = 'text/forge-projekt'
const ZURUECK = 'Zurück zum Chat (Esc)'
const gleich = (a: string, b: string): boolean => pathStyleKey(a) === pathStyleKey(b)
/** Angeheftete Projekte ohne dieses. */
const moveOut = (gruppen: readonly LeistenGruppe[], cwd: string): string[] => gruppen.filter((g) => g.angeheftet && g.cwd !== cwd).map((g) => g.cwd)

export default function Sidebar({ initialProjMenu = null }: { initialProjMenu?: string | null } = {}): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const runs = useStore((s) => s.runs)
  const projects = useStore((s) => s.projects)
  const memoryOpen = useStore((s) => s.memoryOpen)
  const settingsOpen = useStore((s) => s.settingsOpen)
  // auf der Seite „Gedächtnis“ ist kein Chat gewaehlt
  const currentId = useStore((s) => (s.memoryOpen || s.settingsOpen ? null : s.session?.id ?? s.entwurf))
  const entwuerfe = useStore((s) => s.entwuerfe)
  const pins = useStore((s) => s.settings.ui.pinnedProjects)
  const projectNames = useStore((s) => s.settings.ui.projectNames)
  const permissions = useStore((s) => s.permissions)
  const asks = useStore((s) => s.asks)
  const zuListe = useStore((s) => s.projekteZu)
  const ganzListe = useStore((s) => s.projekteGanz)
  const neuTaste = useStore((s) => kurzTaste(bindingsOf(s.settings.ui.shortcuts).newChat))
  const drawer = useStore((s) => s.drawerOpen)
  const filter = useSessionFilter()
  const searching = filter.trim().length > 0
  const waiting = useMemo(() => new Set([...permissions.map((p) => p.runId), ...asks.map((a) => a.runId)]), [permissions, asks])
  // Wer einen Chat offen hat, hat gesehen, was darin steht: beim Oeffnen, beim Verlassen und wenn er vor seinen Augen fertig wird
  const offenWar = useRef(currentId)
  if (offenWar.current !== currentId) { if (offenWar.current) gesehen(offenWar.current); offenWar.current = currentId }
  useEffect(() => { if (currentId && !document.hidden) gesehen(currentId) }, [currentId, runs])
  const liste = useMemo(() => leiste({ sessions, runs, suche: filter, neu: (id, ende) => id !== currentId && istNeu(id, ende), projects, angeheftet: pins ?? [], waiting, names: projectNames, entwuerfe }), [sessions, runs, filter, projects, pins, waiting, projectNames, entwuerfe, currentId])
  const istZu = useCallback((cwd: string): boolean => !searching && zuListe.some((p) => gleich(p, cwd)), [searching, zuListe])
  const sicht = useMemo(() => ({ zu: istZu, ganz: (cwd: string): boolean => searching || ganzListe.some((p) => gleich(p, cwd)), offen: currentId }), [istZu, searching, ganzListe, currentId])

  const [projMenu, setProjMenu] = useState<{ cwd: string; anchor: Anchor; viaKey: boolean } | null>(initialProjMenu === null ? null : { cwd: initialProjMenu, anchor: { x: 0, y: 0 }, viaKey: false })
  const [renaming, setRenaming] = useState<{ cwd: string; text: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [archivOffen, setArchivOffen] = useState(false)
  const [textStand, setTextStand] = useState<SuchStand>('aus')
  const root = useRef<HTMLElement>(null)
  const kasten = useRef<HTMLDivElement>(null)

  // ---- Mehrfachauswahl (Strg/Umschalt) ----
  const [auswahl, setAuswahl] = useState<ReadonlySet<string>>(() => new Set())
  const anker = useRef<string | null>(null)
  const order = useMemo(() => reihenfolge(liste, sicht), [liste, sicht])
  const orderRef = useRef(order)
  orderRef.current = order
  const currentRef = useRef(currentId)
  currentRef.current = currentId
  const onWahl = useCallback((id: string, taste: { strg: boolean; umschalt: boolean }): void => {
    const von = anker.current ?? currentRef.current // vor dem Setzen festhalten: React ruft die Funktion unten evtl. erst spaeter auf
    setAuswahl((a) => neueAuswahl(a, orderRef.current, von, id, taste))
    if (!taste.umschalt) anker.current = id
  }, [])
  const auswahlWeg = useCallback((): void => { anker.current = null; setAuswahl((a) => (a.size ? new Set() : a)) }, [])
  const gewaehlt = useMemo(() => [...auswahl].filter((id) => sessions.some((s) => s.id === id)), [auswahl, sessions])

  // ---- Ziehen: Chats auf Projekte, Projekte untereinander ----
  const [ziel, setZiel] = useState<string | null>(null)
  const [zieht, setZieht] = useState<string | null>(null)
  const [einf, setEinf] = useState<{ cwd: string; nach: boolean } | null>(null)
  // „Ohne Projekt“ steht sonst nur da, wenn es Chats darin gibt - waehrend man einen Chat zieht, muss es als Ziel zu sehen sein
  const [chatZieht, setChatZieht] = useState(false)
  const gruppen = chatZieht && !liste.gruppen.some((g) => !g.cwd) ? [...liste.gruppen, { cwd: '', name: OHNE_PROJEKT, chats: [], zahl: 0, laeuft: false, angeheftet: false }] : liste.gruppen
  // Reihenfolge der ganzen Leiste als Text: aendert sie sich, gleiten die Zeilen (lib/umordnen.tsx)
  const folge = useMemo(() => liste.gruppen.map((g) => `${g.cwd}>${g.chats.map((c) => zeilenSchluessel(c.item.summary.id)).join()}`).join('|'), [liste])
  const offenZeit = entwuerfe.find((e) => e.id === currentId)?.at ?? sessions.find((s) => s.id === currentId)?.lastUserAt ?? 0
  const ziehEnde = (): void => { setZiel(null); setZieht(null); setEinf(null); setChatZieht(false) }
  const ordenbar = !searching && liste.gruppen.length > 1
  const ziehUeber = (e: React.DragEvent, g: LeistenGruppe): void => {
    const t = e.dataTransfer.types
    if (t.includes(ZIEH_CHAT)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (ziel !== g.cwd) setZiel(g.cwd)
    } else if (zieht) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      // nur unter den angehefteten zaehlt die genaue Stelle; darunter ordnet die Zeit, das gezogene kommt also hinter sie
      const feste = liste.gruppen.filter((x) => x.angeheftet && x.cwd !== zieht)
      const r = e.currentTarget.getBoundingClientRect()
      const at = g.angeheftet && g.cwd !== zieht ? { cwd: g.cwd, nach: e.clientY > r.top + r.height / 2 } : feste.length ? { cwd: feste[feste.length - 1]!.cwd, nach: true } : { cwd: liste.gruppen[0]!.cwd, nach: false }
      if (!einf || einf.cwd !== at.cwd || einf.nach !== at.nach) setEinf(at)
    }
  }
  const ablegen = (e: React.DragEvent, g: LeistenGruppe): void => {
    const roh = e.dataTransfer.getData(ZIEH_CHAT)
    const drag = zieht, at = einf
    ziehEnde()
    if (roh) {
      e.preventDefault()
      try { const ids = JSON.parse(roh) as string[]; auswahlWeg(); void moveChats(ids, g.cwd) } catch { /* fremder Inhalt */ }
    } else if (drag && at) {
      e.preventDefault()
      void setPinnedProjects(moveProject(liste.gruppen.filter((x) => x.angeheftet).map((x) => x.cwd), drag, at.cwd, at.nach))
    }
  }

  const commitRename = (): void => { const r = renaming; if (!r) return; setRenaming(null); void renameProject(r.cwd, r.text) }
  const klapp = (cwd: string): void => setzeZu(cwd, !istZu(cwd))

  const zeile = (c: LeistenChat, wo = ''): React.JSX.Element => (
    <React.Fragment key={c.item.summary.id}>
      {[c.item, ...c.zweige].map((i) => istEntwurf(i.summary.id) ? <EntwurfZeile key={i.summary.id} id={i.summary.id} active={i.summary.id === currentId} wo={wo} /> : (
        <SessionItem key={i.summary.id} item={i} active={i.summary.id === currentId} unter={i === c.item ? undefined : c.item.summary.title ?? ''} gewaehlt={auswahl.has(i.summary.id)} auswahl={auswahl.has(i.summary.id) ? gewaehlt : undefined} onWahl={onWahl} onAuswahlWeg={auswahlWeg} />
      ))}
    </React.Fragment>
  )

  // ---- Breite ----
  const breite = (): number => root.current?.offsetWidth || getCssPx('--sb-w', PANEL_LIMITS.sidebar.def)
  const setzeB = (px: number): void => setCssPx('--sb-w', px)
  const merkUhr = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const normB = (): void => { clearTimeout(merkUhr.current); setCssPx('--sb-w', null); savePanelSize(PANEL_LIMITS.sidebar, PANEL_LIMITS.sidebar.def); setPanelSize('sidebar', undefined) }
  const ziehtB = (an: boolean): void => {
    document.documentElement.toggleAttribute('data-zieht', an)
    if (an) return
    // erst nach dem Loslassen merken: wird dabei eingeklappt (schliess), gilt weiter die Breite von vorher
    merkUhr.current = setTimeout(() => { const w = breite(); savePanelSize(PANEL_LIMITS.sidebar, w); setPanelSize('sidebar', w) }, 0)
  }

  // Schublade (schmales Fenster): Klick daneben schliesst sie
  useEffect(() => {
    if (!drawer) return
    const h = (e: MouseEvent): void => { const t = e.target as Element | null; if (!t?.closest?.('.side, .hd, .pop, .overlay')) openDrawer(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [drawer])

  const pm = projMenu && liste.gruppen.find((g) => g.cwd === projMenu.cwd)
  return (
    <aside className={`side${drawer ? ' open' : ''}`} ref={root} aria-label="Chats"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && auswahl.size && !e.defaultPrevented) { e.preventDefault(); auswahlWeg() }
        if (e.key === 'Delete' && gewaehlt.length > 1 && !e.defaultPrevented) { e.preventDefault(); auswahlWeg(); void trashChats(gewaehlt) }
      }}>
      <div className="brand">
        <ForgeZeichen />
        Forge
      </div>
      <button type="button" className="nav sb-new" onClick={() => void newSession()} title="Neuer Chat ohne Projekt. In einem Projekt: das Plus neben seinem Namen."><Icon name="plus" /><span>Neuer Chat</span><span className="k">{neuTaste}</span></button>
      <label className="find sb-search">
        <Icon name="search" />
        <input value={filter} placeholder="Suchen" autoComplete="off" spellCheck={false} aria-label="Chats durchsuchen" onChange={(e) => setSessionFilter(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && filter) { e.preventDefault(); e.stopPropagation(); setSessionFilter('') } }}
          title="Sucht sofort in Titeln, Stichwörtern und Projekten, ab zwei Zeichen auch im Text aller Chats. „In Anführungszeichen“ findet genau diese Wortfolge. Esc leert das Feld." />
      </label>

      <div className="sb-list" ref={kasten} onDragEnd={ziehEnde} onDragStart={(e) => { if (e.dataTransfer.types.includes(ZIEH_CHAT)) setTimeout(() => setChatZieht(true), 0) }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setZiel(null); setEinf(null) } }}>
        <Umordnen kasten={kasten} folge={folge} still={searching} offen={currentId} wann={offenZeit} />
        {gruppen.map((g) => {
          const zu = istZu(g.cwd)
          const teil = ausschnitt(g, sicht)
          const neuHier = g.cwd ? `Neuer Chat in ${g.name}` : 'Neuer Chat ohne Projekt'
          const einfKl = einf && einf.cwd === g.cwd && zieht !== g.cwd ? (einf.nach ? ' drop-after' : ' drop-before') : ''
          const menueAuf = (viaKey: boolean, anchor: Anchor): void => { if (g.cwd) setProjMenu({ cwd: g.cwd, anchor, viaKey }) }
          const ctx = contextMenuHandlers(menueAuf)
          return (
            <div key={g.cwd || '-'} data-proj={g.cwd || undefined} data-k={`p${pathStyleKey(g.cwd)}`} data-block="" className={`sb-proj${g.cwd ? '' : ' lose'}${zieht === g.cwd && g.cwd ? ' dragging' : ''}${einfKl}`} onDragOver={(e) => ziehUeber(e, g)} onDrop={(e) => ablegen(e, g)}>
              {renaming?.cwd === g.cwd ? (
                <div className="pj">
                  <OrdnerSymbol offen={!zu} size={14} />
                  <input className="ren" autoFocus aria-label="Name des Projekts" onFocus={(e) => e.target.select()} value={renaming.text} placeholder={basename(g.cwd)}
                    title="Name in der Leiste. Enter speichert, Esc bricht ab, leer = wieder der Ordnername. Der Ordner selbst heißt weiter wie bisher."
                    onChange={(e) => setRenaming({ cwd: g.cwd, text: e.target.value })}
                    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); if (e.key === 'Enter' || e.key === 'Escape') fokusWennWeg(() => root.current?.querySelector<HTMLElement>(`[data-proj="${CSS.escape(g.cwd)}"] .pj`)) }} onBlur={commitRename} />
                </div>
              ) : (
                <div className="pjw">
                <button type="button" className={`pj${zu ? ' zu' : ''}${ziel === g.cwd ? ' drop' : ''}`} aria-expanded={!zu} title={g.cwd ? `${g.cwd}${g.angeheftet ? '\nAngeheftet: bleibt oben. Lösen per Rechtsklick.' : ''}` : 'Chats ohne eigenen Ordner'} onClick={() => klapp(g.cwd)}
                  draggable={ordenbar && !!g.cwd} onDragStart={(e) => { setZieht(g.cwd); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(ZIEH_PROJEKT, g.cwd) }} onDragEnd={ziehEnde}
                  onContextMenu={g.cwd ? ctx.onContextMenu : undefined} onKeyDown={g.cwd ? (e) => { if (!ctx.onKeyDown(e) && e.key === 'F2') { e.preventDefault(); setRenaming({ cwd: g.cwd, text: g.name }) } } : undefined}>
                  <OrdnerSymbol offen={!zu} size={14} />
                  <span className="pj-name">{g.name}</span>
                  <span className="cz">{g.zahl}</span>
                  {g.laeuft && <i className="dot-live ld2" aria-label="Hier arbeitet gerade etwas" />}
                </button>
                <button type="button" className="hpl" aria-label={neuHier} title={neuHier} onClick={() => void newSession(g.cwd || null)}><Icon name="plus" size={14} /></button>
                </div>
              )}
              <Klapp offen={!zu}>
                {teil.chats.map((c) => zeile(c, g.cwd && g.name))}
                {(teil.mehr > 0 || (!searching && g.chats.length > BLOCK_MAX)) && (
                  <button type="button" className="sb-mehr" data-k={`m${pathStyleKey(g.cwd)}`} aria-expanded={!teil.mehr} onClick={() => setzeGanz(g.cwd, teil.mehr > 0)} title={teil.mehr ? 'Auch die älteren Chats zeigen' : `Nur die ${BLOCK_MAX} neuesten zeigen`}>
                    {teil.mehr ? `Mehr (${teil.mehr})` : 'Weniger'}{teil.mehrLaeuft && <i className="dot-live" aria-label="Hier arbeitet gerade etwas" />}
                  </button>
                )}
              </Klapp>
            </div>
          )
        })}
        {liste.archiv.length > 0 && (
          <div className="sb-proj">
            <button type="button" className={`pj${archivOffen || searching ? '' : ' zu'}`} aria-expanded={archivOffen || searching} onClick={() => setArchivOffen((o) => !o)} title="Archivierte Chats: aus der Liste genommen, nicht gelöscht. Rechtsklick → „Weiteres“ holt einen zurück.">
              <Icon name="archive" size={14} /><span className="pj-name">Archiv</span><span className="cz">{liste.archiv.length}</span><Chevron open={archivOffen || searching} />
            </button>
            <Klapp offen={archivOffen || searching}>{archivOffen || searching ? liste.archiv.map((i) => zeile({ item: i, zweige: [] })) : null}</Klapp>
          </div>
        )}
        {searching && liste.gruppen.length === 0 && liste.archiv.length === 0 && (textStand === 'aus' || textStand === 'nichts') && <div className="pj still">{textStand === 'aus' ? 'Kein Titel passt' : 'Nichts gefunden'}</div>}
        {!searching && <button type="button" className="pj np" onClick={() => openProjectDialog()} title="Ein Projekt ist ein Name mit einem oder mehreren Ordnern"><Icon name="folderNew" size={14} /><span>Neues Projekt</span></button>}
        {searching && <ChatSearch filter={filter} onStand={setTextStand} />}
      </div>

      <div className="foot">
        <ServerZeile />
        <UpdateButton />
        <button type="button" className={`nav sb-gedaechtnis${memoryOpen ? ' on' : ''}`} onClick={() => (memoryOpen ? leaveViews() : openMemory())} title={memoryOpen ? ZURUECK : 'Was Forge sich gemerkt hat: ansehen, ändern, löschen'}><Icon name="mark" /><span>Gedächtnis</span></button>
        <button type="button" className={`nav${settingsOpen ? ' on' : ''}`} onClick={() => (settingsOpen ? leaveViews() : openSettings(true))} title={settingsOpen ? ZURUECK : undefined}><Icon name="gear" /><span>Einstellungen</span></button>
      </div>

      {projMenu && pm && (
        <Menu className="sb-proj-menu" label={`Projekt „${pm.name}“`} anchor={projMenu.anchor} focus={projMenu.viaKey ? 'item' : 'panel'} onClose={() => setProjMenu(null)} entries={[
          { head: pm.cwd },
          { icon: 'plus', label: 'Neuer Chat hier', run: () => void newSession(pm.cwd) },
          { icon: 'folderPlus', label: 'Ordner verwalten …', hint: 'Name, weitere Ordner und was Forge dort darf', run: () => openProjectDialog(pm.cwd) },
          { icon: 'extern', label: 'Im Explorer zeigen', run: () => void revealFolder(pm.cwd) },
          pm.angeheftet
            ? { icon: 'pin', label: 'Lösen', hint: 'Steht dann wieder dort, wo sein neuester Chat hingehört', run: () => void setPinnedProjects(moveOut(liste.gruppen, pm.cwd)) }
            : { icon: 'pin', label: 'Oben anheften', hint: 'Bleibt oben in der Leiste. Ziehen heftet auch an.', run: () => void setPinnedProjects([...moveOut(liste.gruppen, pm.cwd), pm.cwd]) },
          { sep: true },
          { icon: 'pen', label: 'Umbenennen', keys: 'F2', hint: 'Nur der Name in der Leiste, der Ordner bleibt', run: () => setRenaming({ cwd: pm.cwd, text: pm.name }) },
          { icon: 'trash', className: 'sb-proj-weg', label: 'Projekt löschen …', hint: 'Fragt nach, was mit den Chats passieren soll. Der Ordner auf der Festplatte und gelerntes Wissen bleiben.', run: () => setConfirmDel(pm.cwd) }
        ]} />
      )}
      {confirmDel && <ProjectDeleteDialog cwd={confirmDel} onClose={() => setConfirmDel(null)} />}
      <Griff name="Chats" kante="rechts" ist={breite} min={PANEL_LIMITS.sidebar.min} max={() => leisteMax(window.innerWidth, getCssPx('--pan-w', 0))} zuUnter={LEISTE_ZU}
        setze={setzeB} norm={normB} zieht={ziehtB} flaeche={() => root.current} schliess={() => { clearTimeout(merkUhr.current); setSidebarCollapsed(true); setTimeout(() => applySavedLayoutSizes(getState().settings.ui.panelSizes), GLEITEN.duration) }} />
    </aside>
  )
}
