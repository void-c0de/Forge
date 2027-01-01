// Einstellungen, die mehr als ein Bedienelement brauchen. Grosse Bereiche (Handy, MCP, Updates, Daten …) stehen in eigenen Dateien.
import React, { useEffect, useState } from 'react'
import type { KnowledgeHit, OpenWithStatus, Settings } from '../../../../preload/api'
import { getApi } from '../../state/api'
import { errText, learnDir, learnFiles, learnProgressLine, openMemory, setZoom, startServer, stopServer, toast, useStore } from '../../state/store'
import { bereich, setzeWerte } from '../../state/einstellungen'
import { playChime } from '../../lib/background'
import { probeText } from '../../lib/ctxsource'
import { clampZoom, stepZoom, zoomPercent, ZOOM_MAX, ZOOM_MIN, ZOOM_STEPS } from '../../../../core/ui-zoom'
import { hostPlatform, isWindows } from '../../../../core/platform'
import { serverErklaerung } from '../ServerZeile'
import { Button, IconButton } from '../ui/Button'
import { Switch } from '../ui/Switch'
import { Tabs } from '../ui/Tabs'
import BackupPane from '../BackupPane'
import CommandRules from '../CommandRules'
import DataPane from '../DataPane'
import HooksSettings from '../HooksSettings'
import KeywordSettings from '../KeywordSettings'
import McpSettings from '../McpSettings'
import { openNews } from '../NewsButton'
import PrueferTests from '../PrueferTests'
import ShortcutSettings from '../ShortcutSettings'
import TemplateSettings from '../TemplateSettings'
import UpdateSettings, { UpdateSuche } from '../UpdateSettings'
import VerifySettings from '../VerifySettings'
import type { BlockFeld, BlockId } from './felder'
import { HandySchalter, HandyVerbinden } from './Handy'
import { SprechMikro, SprechModell } from './Sprechen'
import { Nachfrage, Opt, useWert } from './Zeilen'

type P = { f: BlockFeld }
const OS = hostPlatform() === 'win32' ? 'Windows' : hostPlatform() === 'darwin' ? 'macOS' : 'Linux'
const useUi = (): Settings['ui'] => useStore((s) => s.settings.ui)

function Melden({ f }: P): React.JSX.Element {
  const probe = async (): Promise<void> => {
    try {
      const da = await getApi().notify.test()
      toast(da ? 'Meldung gesendet. Siehst du sie am Rand des Bildschirms?' : `${OS} hat die Meldung nicht angenommen.`, da ? 'success' : 'error')
    } catch (e) { toast(`Hat nicht geklappt: ${errText(e)}`, 'error') }
  }
  return <Opt name={f.name} hilfe={f.hilfe} mehr={f.mehr}><Button onClick={() => void probe()}>Ausprobieren</Button></Opt>
}
function Ton({ f }: P): React.JSX.Element {
  const [stumm, setStumm] = useState(false)
  return <Opt name={f.name} hilfe={f.hilfe} fehler={stumm ? 'Auf diesem System gibt es keine Tonausgabe.' : null}><Button onClick={() => setStumm(!playChime('success'))}>Anhören</Button></Opt>
}
function OeffnenMit({ f }: P): React.JSX.Element | null {
  const an = useWert('ui.openWithForge') === true
  const [st, setSt] = useState<OpenWithStatus | null>(null)
  useEffect(() => {
    let da = true
    // kurz nach dem Umschalten nachsehen: eingetragen wird erst beim Speichern
    const t = setTimeout(() => { getApi().background?.openWithStatus().then((s) => { if (da) setSt(s) }).catch(() => undefined) }, 400)
    return () => { da = false; clearTimeout(t) }
  }, [an])
  if (OS === 'macOS') return null
  const schlecht = !!st && !st.installed && /fehlgeschlagen/.test(st.message)
  return (
    <Opt name={f.name} hilfe={<>{f.hilfe}{st && !schlecht && <span className="opt-stand">{st.message}</span>}</>} mehr={f.mehr} fehler={schlecht ? st.message : null}>
      <Switch checked={an} aria-label={f.name} onChange={(v) => void setzeWerte({ 'ui.openWithForge': v })} />
    </Opt>
  )
}

function Verbindung({ f }: P): React.JSX.Element {
  const [r, setR] = useState<{ text: string; ok: boolean } | null>(null)
  const [laeuft, setLaeuft] = useState(false)
  const pruefe = async (): Promise<void> => {
    setLaeuft(true); setR(null)
    try { const p = await getApi().models.probe(); setR(p.ok ? { text: probeText(p), ok: true } : { text: p.error ?? 'Der Server antwortet nicht.', ok: false }) } catch (e) { setR({ text: errText(e), ok: false }) } finally { setLaeuft(false) }
  }
  return <Opt name={f.name} hilfe={r?.ok ? r.text : f.hilfe} fehler={r && !r.ok ? r.text : null}><Button disabled={laeuft} onClick={() => void pruefe()}>{laeuft ? 'Prüft …' : 'Prüfen'}</Button></Opt>
}
function Server({ f }: P): React.JSX.Element {
  const st = useStore((s) => s.serverStatus)
  const busy = useStore((s) => s.serverBusy)
  const laeuft = st?.state === 'running' || st?.state === 'foreign'
  const startet = busy || st?.state === 'starting'
  return (
    <Opt name={f.name} hilfe={serverErklaerung(st, busy)}>
      {!laeuft && !st?.otherModelProcesses?.length && <Button disabled={startet} onClick={() => void startServer()}>{startet ? 'Startet …' : 'Starten'}</Button>}
      {laeuft && !!(st?.managedByForge || st?.canStop) && <Nachfrage frage="Server stoppen? Ein laufender Auftrag bricht dann ab." ja="Stoppen" onJa={() => void stopServer()}>Stoppen</Nachfrage>}
    </Opt>
  )
}

const THEMES = [{ id: 'light', label: 'Hell' }, { id: 'dark', label: 'Dunkel' }, { id: 'system', label: isWindows() ? 'Wie Windows' : 'Wie das System' }] as const
const AKZENTE = [{ id: 'glut', label: 'Glut' }, { id: 'patina', label: 'Patina' }, { id: 'stahl', label: 'Stahl' }] as const
function Farben(): React.JSX.Element {
  const theme = useStore((s) => s.settings.ui.theme ?? 'dark')
  const akzent = useStore((s) => s.settings.ui.akzent ?? 'glut')
  return (
    <>
      <Opt feld name="Hell oder dunkel" hilfe={`Wirkt sofort. „${THEMES[2].label}“ wechselt mit dem System.`}>
        <Tabs className="seg" label="Hell oder dunkel" value={theme} onChange={(v) => void setzeWerte({ 'ui.theme': v })} items={THEMES} />
      </Opt>
      <Opt feld name="Signalfarbe" hilfe="Zeigt, wo gerade etwas arbeitet oder auf dich wartet. Alles andere bleibt grau.">
        <Tabs className="seg" label="Signalfarbe" value={akzent} onChange={(v) => void setzeWerte({ 'ui.akzent': v })} items={AKZENTE.map((a) => ({ id: a.id, label: <><i className="akzent-dot" data-akzent={a.id} />{a.label}</> }))} />
      </Opt>
    </>
  )
}
/** Auswahl der Zoom-Stufen; ein abweichender gespeicherter Wert erscheint zusaetzlich. */
export function zoomOptions(current: number): number[] {
  const c = clampZoom(current)
  const list: number[] = [...ZOOM_STEPS]
  if (!list.some((s) => Math.abs(s - c) < 0.001)) list.push(c)
  return list.sort((a, b) => a - b)
}
function Zoom({ f }: P): React.JSX.Element {
  const zoom = useStore((s) => clampZoom(s.settings.ui.zoom ?? 1))
  return (
    <Opt name={f.name} hilfe={f.hilfe}>
      {zoom !== 1 && <IconButton icon="undo" size={14} className="opt-zurueck" label="Zurück auf 100 %" onClick={() => void setZoom(1)} />}
      <IconButton icon="minus" label="Kleiner (Strg Minus)" disabled={zoom <= ZOOM_MIN} onClick={() => void setZoom(stepZoom(zoom, -1))} />
      <select className="kurz" value={String(zoom)} aria-label="Zoom" onChange={(e) => void setZoom(Number(e.target.value))}>{zoomOptions(zoom).map((z) => <option key={z} value={String(z)}>{zoomPercent(z)}</option>)}</select>
      <IconButton icon="plus" label="Größer (Strg Plus)" disabled={zoom >= ZOOM_MAX} onClick={() => void setZoom(stepZoom(zoom, 1))} />
    </Opt>
  )
}

const Gedaechtnis = ({ f }: P): React.JSX.Element => <Opt name={f.name} hilfe={f.hilfe}><Button onClick={() => openMemory()}>Öffnen</Button></Opt>

const Neuigkeiten = ({ f }: P): React.JSX.Element => <Opt name={f.name} hilfe={f.hilfe}><Button onClick={() => openNews(true)}>Ansehen</Button></Opt>

function Suchprobe({ f }: P): React.JSX.Element {
  const quellen = useStore((s) => s.knowledge.length)
  const max = useStore((s) => s.settings.knowledge.maxResults)
  const [q, setQ] = useState('')
  const [r, setR] = useState<{ hits?: KnowledgeHit[]; fehler?: string } | null>(null)
  const [laeuft, setLaeuft] = useState(false)
  const los = async (): Promise<void> => {
    if (!q.trim()) return
    setLaeuft(true)
    try { setR({ hits: await getApi().knowledge.search({ query: q.trim(), limit: max }) }) } catch (e) { setR({ fehler: errText(e) }) } finally { setLaeuft(false) }
  }
  return (
    <Opt name={f.name} hilfe={quellen ? f.hilfe : 'Erst im Gedächtnis unter „Quellen“ einen Ordner hinzufügen.'} fehler={r?.fehler} unten={!!quellen && (
      <>
        <div className="zeile-ein"><input type="text" value={q} aria-label="Suchwort" placeholder="Zum Beispiel ein Funktionsname oder eine Fehlermeldung" spellCheck={false} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void los() } }} /><Button disabled={!q.trim() || laeuft} onClick={() => void los()}>{laeuft ? 'Sucht …' : 'Suchen'}</Button></div>
        {r?.hits && !r.hits.length && <div className="dim">Nichts gefunden. Englische Bezeichner aus dem Code finden meist mehr.</div>}
        {r?.hits?.map((h, i) => (
          <div key={`${h.sourceId}:${h.file}:${h.startLine}:${i}`} className="treffer">
            <div className="treffer-kopf"><span className="mono">{h.file}:{h.startLine}</span><span className="dim">{h.sourceName}</span></div>
            <pre className="mono">{h.text.length > 600 ? `${h.text.slice(0, 600)} …` : h.text}</pre>
          </div>
        ))}
      </>
    )} />
  )
}

function Lernen({ f }: P): React.JSX.Element {
  const ordner = useStore((s) => s.settings.memory.learnDir.trim())
  const stand = useStore((s) => s.learnProgress)
  const [laeuft, setLaeuft] = useState(false)
  const run = async (fn: () => Promise<unknown>): Promise<void> => { setLaeuft(true); try { await fn() } finally { setLaeuft(false) } }
  return (
    <Opt name={f.name} hilfe={stand ? <span role="status">{learnProgressLine(stand)}</span> : f.hilfe} mehr={f.mehr} unten={
      <div className="acts">
        <Button small disabled={laeuft} onClick={() => void run(() => learnFiles())}>Dateien wählen …</Button>
        <Button small disabled={laeuft || !ordner} title={ordner ? 'Neue und geänderte Dateien des Lernordners' : 'Erst unten einen Lernordner eintragen'} onClick={() => void run(() => learnDir(false))}>Lernordner jetzt lesen</Button>
        <Nachfrage disabled={laeuft || !ordner} frage="Alle Dateien noch einmal lesen? Das kann lange dauern." ja="Alles lesen" onJa={() => void run(() => learnDir(true))}>Alles neu lesen</Nachfrage>
      </div>} />
  )
}

const Huelle = ({ f, children }: P & { children: React.ReactNode }): React.JSX.Element => <Opt name={f.name} hilfe={f.hilfe} mehr={f.mehr} unten={children} />

export const BLOECKE: Record<BlockId, (p: P) => React.JSX.Element | null> = {
  melden: Melden, ton: Ton, oeffnenMit: OeffnenMit, verbindung: Verbindung, server: Server, farben: Farben, zoom: Zoom, gedaechtnis: Gedaechtnis, suchprobe: Suchprobe, lernen: Lernen,
  handy: HandySchalter, handyMehr: HandyVerbinden, sprechMikro: SprechMikro, sprechModell: SprechModell,
  tasten: ({ f }) => <Huelle f={f}><ShortcutSettings ui={useUi()} u={bereich('ui')} /></Huelle>,
  vorlagen: ({ f }) => <Huelle f={f}><TemplateSettings /></Huelle>,
  pruefbefehl: ({ f }) => <Huelle f={f}><VerifySettings /></Huelle>,
  pruefer: ({ f }) => <Huelle f={f}><PrueferTests /></Huelle>,
  freigaben: ({ f }) => <Huelle f={f}><CommandRules /></Huelle>,
  hooks: ({ f }) => <Huelle f={f}><HooksSettings enabled={useWert('agent.hooks', true) === true} /></Huelle>,
  stichwoerter: ({ f }) => <Huelle f={f}><KeywordSettings rules={useStore((s) => s.settings.agent.keywordRules) ?? []} setRules={(keywordRules) => bereich('agent')({ keywordRules })} /></Huelle>,
  mcp: ({ f }) => <Huelle f={f}><McpSettings draft={useStore((s) => s.settings.mcp) ?? { enabled: true, servers: [] }} onChange={bereich('mcp')} /></Huelle>,
  updateSuche: () => <UpdateSuche />, neuigkeiten: Neuigkeiten,
  updates: () => <UpdateSettings />,
  sicherung: () => <BackupPane />,
  daten: () => <DataPane />
}
