// Kopf ueber dem Chat (46 px): Leisten-Knopf, Titel, Projekt … Neuigkeiten (nach einem Update), Vorschau, geaenderte Zeilen, Hintergrund, „⋯“, Leisten-Knopf rechts.
// Vorbild: top/doors in docs/design/quelle/logik.js. Die Fensterknoepfe sitzen immer in der Ecke des Fensters (Fensterknoepfe unten):
// ist das Seitenfenster offen, macht dessen Reiterzeile ihnen Platz, sonst dieser Kopf.
import React, { useRef, useState } from 'react'
import {
  closePanel, exportSession, getState, openPalette, runVerifyNow, setSessionMeta, togglePanel, toggleSidebar, toggleSidePanel, toggleTree, useStore,
  windowClose, windowMaximize, windowMinimize
} from '../state/store'
import { bindingsOf, kurzTaste, type ShortcutId } from '../lib/shortcuts'
import { chatTitel } from '../lib/history'
import { fokusWennWeg } from '../lib/fokus'
import { useFensterArt } from '../lib/fenster'
import { laeuftNebenher } from '../lib/leiste'
import { serverZeile } from './ServerZeile'
import { updatePill } from './UpdateButton'
import { NewsZeichen } from './NewsButton'
import TitelText from './ui/Titel'
import { Icon } from './ui/Icon'
import { IconButton } from './ui/Button'
import Menu from './ui/Menu'
import { OrdnerSymbol } from './ui/Ordner'
import { OrdnerDazu } from './ordner/OrdnerWahl'
import { useBereich } from '../state/ordner'
import { PlusMinus } from './ui/Zahl'

const taste = (id: ShortcutId): string => { const c = kurzTaste(bindingsOf(getState().settings.ui.shortcuts)[id]); return c ? ` (${c})` : '' }

export interface LeistenZeichen { art: 'bad' | 'sig' | 'ruhig'; text: string }
/** Eingefahrene Leiste: was unten in ihr stuende (Modell-Server, Update), meldet ein Punkt am Leisten-Knopf. */
export function leistenZeichen(server: ReturnType<typeof serverZeile>, update: ReturnType<typeof updatePill>): LeistenZeichen | null {
  if (server) return { art: server.lage === 'fehler' ? 'bad' : server.lage === 'startet' ? 'sig' : 'ruhig', text: server.text }
  return update.kind ? { art: update.kind === 'token' ? 'bad' : 'ruhig', text: update.kind === 'token' ? 'Der Zugang für Updates ist abgelaufen' : update.kind === 'umzug' ? 'Forge kann schneller starten' : `Update: ${update.label === 'Update' ? 'neue Version ist da' : update.label}` } : null
}

/** Leisten-Knopf: Rahmen mit Streifen. Leiste offen = Streifen breit und gefuellt, zu = schmal und leer. */
export function Tuer({ rechts, offen, onClick, zeichen }: { rechts?: boolean; offen: boolean; onClick: () => void; zeichen?: LeistenZeichen | null }): React.JSX.Element {
  const t = `${rechts ? 'Seitenfenster' : 'Chats'} ${offen ? 'einfahren' : 'ausfahren'}`
  return <button type="button" className={`door${rechts ? ' r' : ''}${offen ? ' auf' : ''}`} aria-expanded={offen} aria-label={zeichen ? `${t}. ${zeichen.text}` : t} title={`${t}${taste(rechts ? 'sidePanel' : 'sidebar')}${zeichen ? `\n${zeichen.text}` : ''}`} onClick={onClick}><i />{zeichen && <b className={zeichen.art} />}</button>
}

/** Titel des Chats: anklicken = umbenennen. */
function Titel(): React.JSX.Element {
  const id = useStore((s) => s.session?.id ?? null)
  const title = useStore((s) => (s.settingsOpen ? 'Einstellungen' : s.memoryOpen ? 'Gedächtnis' : s.session ? chatTitel(s.session.title) : 'Neuer Chat'))
  const fest = useStore((s) => s.memoryOpen || s.settingsOpen || !s.session)
  const vonForge = useStore((s) => !!s.session && !s.session.titleManual)
  const [edit, setEdit] = useState<string | null>(null)
  const fertig = useRef(false)
  if (fest || !id) return <span className="ttl"><TitelText title={title} /></span>
  if (edit === null) return <button type="button" className="ttl knopf" title={`${title}\nKlicken zum Umbenennen`} onClick={() => { fertig.current = false; setEdit(title) }}><TitelText key={id} title={title} vonForge={vonForge} /></button>
  const ende = (speichern: boolean): void => {
    if (fertig.current) return
    fertig.current = true
    const t = edit.trim()
    if (speichern && t && t !== title) void setSessionMeta(id, { title: t })
    setEdit(null)
  }
  return <input className="ren" autoFocus aria-label="Name des Chats" value={edit} onFocus={(e) => e.target.select()} onChange={(e) => setEdit(e.target.value)} onBlur={() => ende(true)}
    onKeyDown={(e) => { if (e.key === 'Enter') ende(true); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ende(false) } if (e.key === 'Enter' || e.key === 'Escape') fokusWennWeg(() => document.querySelector<HTMLElement>('.top .ttl.knopf')) }} />
}

/** Chat ohne Projekt, der noch keinen Ordner hat (Vorlage: „Ordner wählen“ neben dem Titel). */
function OrdnerWaehlen(): React.JSX.Element {
  const btn = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  return (
    <>
      <button type="button" ref={btn} className="ob" aria-label="Ordner wählen" aria-haspopup="dialog" aria-expanded={auf} title="Einen Ordner dazuholen, in dem Forge in diesem Chat lesen und arbeiten darf" onClick={() => setAuf(!auf)}><Icon name="folderPlus" /><span>Ordner wählen</span></button>
      {auf && <OrdnerDazu anchor={btn} placement="bottom-start" onClose={() => setAuf(false)} />}
    </>
  )
}

/** Projekt des Chats: derselbe Schalter wie der Ordner-Knopf im Seitenfenster (Dateibaum auf/zu). „+1“ = so viele weitere Ordner. */
function Projekt(): React.JSX.Element | null {
  const session = useStore((s) => (s.memoryOpen || s.settingsOpen ? null : s.session))
  const b = useBereich()
  const offen = useStore((s) => s.tree && s.panel !== null)
  // Loser Chat: sein Arbeitsordner gehoert Forge, gezeigt wird der erste Ordner, den der Benutzer gewaehlt hat
  const echte = session?.noFolder && !b.project ? b.folders.slice(1) : b.folders
  if (!session) return null
  if (!echte.length) return <OrdnerWaehlen />
  const name = b.project ? b.name : echte[0]!.name
  const n = echte.length - 1
  return <button type="button" className="ob" aria-label={`Ordner ${name}${n ? ` und ${n} weitere` : ''}`} aria-expanded={offen} title={`${echte.map((f) => f.path).join('\n')}\nKlick zeigt die Dateien${taste('tree')}`} onClick={() => toggleTree()}><OrdnerSymbol offen={offen} size={15} /><span>{name}</span>{n > 0 && <b>+{n}</b>}</button>
}

/** „⋯“: was nicht jeden Tag gebraucht wird. Alles Weitere steht in „Alle Befehle“ und in den Einstellungen. */
function Mehr(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const chat = useStore((s) => !!s.session)
  return (
    <>
      <IconButton btnRef={btn} icon="dots" label="Mehr" className="tb-mehr" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      {open && (
        <Menu anchor={btn} placement="bottom-end" label="Mehr" onClose={() => setOpen(false)} entries={[
          { icon: 'term', label: 'Terminal', hint: 'Ausgaben der Werkzeuge in diesem Chat', run: () => togglePanel('terminal') },
          { icon: 'file', label: 'Dateien dieses Chats', hint: 'Was Forge hier gelesen oder geändert hat', run: () => togglePanel('files') },
          { icon: 'globe', label: 'Web-Ergebnisse', hint: 'Letzte Suchen und gelesene Seiten', run: () => togglePanel('web') },
          { sep: true },
          { icon: 'check', label: 'Prüfbefehl ausführen', disabled: !chat, hint: 'Führt den Prüfbefehl des Projekts sofort aus, ohne einen Auftrag zu starten', run: () => void runVerifyNow() },
          { icon: 'save', label: 'Chat exportieren', disabled: !chat, hint: 'Als Textdatei (Markdown) speichern', run: () => void exportSession() },
          { sep: true },
          { icon: 'search', label: 'Alle Befehle …', keys: taste('palette').replace(/^ \(|\)$/g, ''), hint: 'Chats, Projekte, Einstellungen und Aktionen suchen', run: () => openPalette(true) }
        ]} />
      )}
    </>
  )
}

function Knoepfe(): React.JSX.Element {
  const panel = useStore((s) => s.panel)
  const id = useStore((s) => (s.memoryOpen || s.settingsOpen ? null : s.session?.id ?? null))
  const plus = useStore((s) => s.sessions.find((x) => x.id === s.session?.id)?.diff?.added ?? 0)
  const minus = useStore((s) => s.sessions.find((x) => x.id === s.session?.id)?.diff?.removed ?? 0)
  const n = useStore((s) => laeuftNebenher(s.bgTasks, s.runs, s.session?.id ?? null).length)
  const warten = useStore((s) => laeuftNebenher(s.bgTasks, s.runs, s.session?.id ?? null, s.permissions, s.asks).filter((x) => x.wartet).length)
  const wartet = warten ? `${warten} ${warten > 1 ? 'warten' : 'wartet'} auf dich` : ''
  return (
    <>
      {id && <button type="button" className="tb" aria-label="Vorschau" title="Vorschau" aria-pressed={panel === 'vorschau'} onClick={() => togglePanel('vorschau')}><Icon name="globe" /></button>}
      {id && (plus > 0 || minus > 0) && <button type="button" className="tb" aria-label={`Änderungen, ${plus} dazu, ${minus} weg`} title="Änderungen" aria-pressed={panel === 'aenderungen'} onClick={() => togglePanel('aenderungen')}><PlusMinus plus={plus} minus={minus} merken={`kopf-${id}`} /></button>}
      {n > 0 && <button type="button" className="tb" aria-label={`Hintergrund, ${n} ${n > 1 ? 'laufen' : 'läuft'}${wartet ? `, ${wartet}` : ''}`} title={wartet || 'Hintergrund'} aria-pressed={panel === 'hintergrund'} onClick={() => togglePanel('hintergrund')}><span className="jb"><i className={`dot-live${wartet ? ' fragt' : ''}`} />{n}</span></button>}
      <Mehr />
    </>
  )
}

export default function TitleBar(): React.JSX.Element {
  const zu = useStore((s) => s.sidebarCollapsed)
  const drawer = useStore((s) => s.drawerOpen)
  const panel = useStore((s) => s.panel !== null)
  const schmal = useFensterArt() === 'schmal'
  const offen = schmal ? drawer : !zu
  const server = useStore((s) => s.serverStatus)
  const startet = useStore((s) => s.serverBusy)
  const update = useStore((s) => s.update)
  const zeichen = offen ? null : leistenZeichen(serverZeile(server, startet), updatePill(update))
  return (
    <header className="hd">
      <Tuer offen={offen} onClick={toggleSidebar} zeichen={zeichen} />
      <div className="top">
        <div className="top-l"><Titel /><Projekt /></div>
        <span className="sp" />
        <div className="top-r">
          <NewsZeichen />
          <Knoepfe />
        </div>
      </div>
      <Tuer rechts offen={panel} onClick={() => { if (panel) closePanel(); else toggleSidePanel() }} />
    </header>
  )
}

/** Minimieren, Maximieren, Schliessen - immer oben rechts im Fenster. */
export function Fensterknoepfe(): React.JSX.Element {
  const max = useStore((s) => s.maximized)
  return (
    <div className="fenster">
      <button type="button" title="Minimieren" aria-label="Minimieren" onClick={() => void windowMinimize()}><Icon name="winMin" /></button>
      <button type="button" title={max ? 'Wiederherstellen' : 'Maximieren'} aria-label={max ? 'Wiederherstellen' : 'Maximieren'} onClick={() => void windowMaximize()}><Icon name={max ? 'winRestore' : 'winMax'} /></button>
      <button type="button" className="zu" title="Schließen" aria-label="Schließen" onClick={() => void windowClose()}><Icon name="x" /></button>
    </div>
  )
}
