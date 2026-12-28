// Reiter „Hintergrund“: oben das Feld fuer einen neuen Auftrag, darunter was laeuft und was fertig ist, ueber alle Chats (Vorlage: pan, Zweig
// „Hintergrund“ in docs/design/quelle/logik.js). Klick auf einen Eintrag klappt Ausgabe bzw. Ergebnis auf, Rechtsklick zeigt alles, was geht.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BgTaskInfo } from '../../../../core/types'
import { useStore, abortRun, stopBgTask, dismissBgTask, startBgTask, insertIntoComposer } from '../../state/store'
import { bgLebt, bringTaskToFront, istAuftrag, openTaskChat, useBgAusgabe } from '../../state/hintergrund'
import { langsamAn } from '../../lib/takt'
import { laeuftNebenher } from '../../lib/leiste'
import { zeigeServer } from '../../lib/seitenfenster'
import { chatTitel } from '../../lib/history'
import { basename } from '../../lib/paths'
import { dauer } from '../../lib/dauer'
import { openChanges } from '../ChangesPanel'
import Markdown from '../Markdown'
import ContextMenu, { contextMenuHandlers, useContextMenu } from '../ui/ContextMenu'
import type { MenuEntry } from '../ui/Menu'

/** „läuft“, ab einer Minute „4 Min.“ - Sekunden zählt hier nichts, damit nichts dauernd neu zeichnet. */
export function laufzeit(ms: number): string {
  const min = Math.floor(ms / 60_000)
  return min < 1 ? 'läuft' : min < 60 ? `${min} Min.` : `${Math.floor(min / 60)} Std. ${min % 60} Min.`
}
/** Uhr fuer die Laufzeiten: alle 20 s, nur solange etwas laeuft und das Fenster zu sehen ist. */
function useUhr(an: boolean): number {
  const [jetzt, setJetzt] = useState(() => Date.now())
  useEffect(() => {
    if (!an) return
    setJetzt(Date.now())
    return langsamAn(() => setJetzt(Date.now()), 20_000)
  }, [an])
  return jetzt
}

function zeile(t: BgTaskInfo, chat: string): { text: string; mono?: boolean; bad?: boolean } {
  const lebt = bgLebt(t)
  if (!istAuftrag(t)) {
    // Heisst der Befehl nur wie er selbst (auch gekuerzt), steht darunter sein Chat statt noch einmal dasselbe
    const eigen = t.title.endsWith('…') ? !t.prompt.replace(/\s+/g, ' ').trim().startsWith(t.title.slice(0, -1).trim()) : t.prompt.trim() !== t.title
    const was = eigen ? t.prompt : chat
    if (!lebt) return { text: t.status === 'done' && t.step === 'Ohne Fehler' ? was : `${t.step} · ${was}`, mono: eigen, bad: t.status === 'error' }
    return { text: was, mono: eigen }
  }
  if (t.waiting) return { text: t.step }
  const wo = t.moved ? 'Ganzer Auftrag' : t.cwd ? `Auftrag in ${basename(t.cwd)}` : 'Auftrag'
  if (!lebt) return { text: t.error || (t.step === 'Fertig' ? wo : `${wo} · ${t.step}`), bad: t.status === 'error' }
  return { text: /^(Läuft|Startet)$/.test(t.step) ? wo : `${wo} · ${t.step}` }
}

function Ausgabe({ id }: { id: string }): React.JSX.Element {
  const text = useBgAusgabe(id)
  const ref = useRef<HTMLPreElement>(null)
  const unten = useRef(true)
  useLayoutEffect(() => { const e = ref.current; if (e && unten.current) e.scrollTop = e.scrollHeight }, [text])
  return <pre ref={ref} className="job-aus" onScroll={(e) => { const x = e.currentTarget; unten.current = x.scrollHeight - x.scrollTop - x.clientHeight < 12 }}>{text === null ? 'Lädt' : text.trim() ? text.trimEnd() : <span className="dim">Noch keine Ausgabe</span>}</pre>
}

function Job({ t, chat, jetzt }: { t: BgTaskInfo; chat: string; jetzt: number }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  const menue = useContextMenu()
  const lebt = bgLebt(t)
  const auftrag = istAuftrag(t)
  const d = zeile(t, chat)
  const antworten = (): void => openTaskChat(t)
  const insGespraech = t.result ? (): void => insertIntoComposer(`Ergebnis aus dem Hintergrund („${t.title}“):\n${t.result!.slice(0, 1200)}`) : null
  const eintraege: MenuEntry[] = [
    { label: 'Chat öffnen', run: () => openTaskChat(t) },
    lebt && auftrag && { label: 'Zurückholen', hint: 'Der Auftrag bekommt wieder Vorrang, und sein Chat geht auf.', run: () => void bringTaskToFront(t.id) },
    lebt && !!t.url && { label: 'Vorschau', run: () => void zeigeServer(t.url!, t.sessionId) },
    { label: auf ? 'Zuklappen' : auftrag ? 'Ergebnis zeigen' : 'Ausgabe zeigen', disabled: auftrag && !t.result && !t.error, run: () => setAuf(!auf) },
    !lebt && auftrag && t.sandboxed && { label: 'Änderungen ansehen', hint: 'Dieser Auftrag hat in einer Kopie gearbeitet. Hier übernimmst oder verwirfst du seine Änderungen.', run: () => openChanges(t.id) },
    !lebt && !!insGespraech && { label: 'Ergebnis ins Eingabefeld', run: insGespraech },
    { sep: true },
    lebt ? { label: 'Stoppen', danger: true, run: () => void stopBgTask(t.id) } : { label: 'Aus der Liste nehmen', hint: 'Der Chat bleibt.', run: () => void dismissBgTask(t.id) }
  ]
  const { onContextMenu } = contextMenuHandlers(menue.open)
  return (
    <div className={`job${lebt ? ' on' : ''}${t.status === 'paused' && !t.waiting ? ' ruht' : ''}`} onContextMenu={onContextMenu}>
      <button type="button" className="job-kopf" aria-expanded={auf} title={t.prompt === t.title ? undefined : t.prompt} onClick={() => setAuf(!auf)}>
        <span className="kv"><span>{t.title}</span><b>{lebt ? laufzeit(jetzt - t.startedAt) : t.interrupted ? 'unterbrochen' : t.status === 'aborted' ? 'gestoppt' : dauer((t.finishedAt ?? t.startedAt) - t.startedAt)}</b></span>
        <span className={`dim job-d${d.mono ? ' m' : ''}${d.bad ? ' bad' : ''}`}>{d.text}</span>
      </button>
      {auf && !auftrag && <Ausgabe id={t.id} />}
      {auf && auftrag && <div className="job-text">{t.error ?? (t.result ? <Markdown source={t.result} /> : <span className="dim">{lebt ? 'Noch keine Antwort. Im Chat siehst du jeden Schritt.' : 'Keine Antwort.'}</span>)}</div>}
      {(lebt || auf) && (
        <div className="acts">
          {lebt && t.waiting && <button type="button" className="bt" onClick={antworten}>Antworten</button>}
          {lebt && !t.waiting && auftrag && t.moved && <button type="button" className="bt" title="Der Auftrag bekommt wieder Vorrang, und sein Chat geht auf." onClick={() => void bringTaskToFront(t.id)}>Zurückholen</button>}
          {lebt && !t.waiting && auftrag && !t.moved && <button type="button" className="bt" title="Öffnet den Chat dieses Auftrags. Dort siehst du jeden Schritt." onClick={() => openTaskChat(t)}>Ausgabe</button>}
          {lebt && !auftrag && (t.url ? <button type="button" className="bt" title={t.url} onClick={() => void zeigeServer(t.url!, t.sessionId)}>Vorschau</button> : <button type="button" className="bt" aria-pressed={auf} onClick={() => setAuf(!auf)}>Ausgabe</button>)}
          {lebt && <button type="button" className="bt" onClick={() => void stopBgTask(t.id)}>Stoppen</button>}
          {!lebt && <button type="button" className="bt" onClick={() => openTaskChat(t)}>Chat öffnen</button>}
          {!lebt && auftrag && t.sandboxed && (t.changedFiles ?? 0) > 0 && <button type="button" className="bt" title="Dieser Auftrag hat in einer Kopie gearbeitet. Hier übernimmst oder verwirfst du seine Änderungen." onClick={() => openChanges(t.id)}>Änderungen ({t.changedFiles})</button>}
          {!lebt && <button type="button" className="bt" title="Aus der Liste nehmen. Der Chat bleibt." onClick={() => void dismissBgTask(t.id)}>Ausblenden</button>}
        </div>
      )}
      {menue.at && <ContextMenu at={menue.at} label={t.title} onClose={menue.close} entries={eintraege} />}
    </div>
  )
}

export default function Hintergrund(): React.JSX.Element {
  const tasks = useStore((s) => s.bgTasks)
  const runs = useStore((s) => s.runs)
  const sessions = useStore((s) => s.sessions)
  const offen = useStore((s) => s.session?.id ?? null)
  const permissions = useStore((s) => s.permissions)
  const asks = useStore((s) => s.asks)
  const [text, setText] = useState('')
  const [startet, setStartet] = useState(false)
  const chat = (id: string): string => chatTitel(sessions.find((x) => x.id === id)?.title)
  const laeuft = tasks.filter(bgLebt)
  const fertig = tasks.filter((t) => !bgLebt(t))
  const andere = laeuftNebenher(tasks, runs, offen, permissions, asks).filter((n) => !n.aufgabe) // Laeufe vorne in einem anderen Chat
  const jetzt = useUhr(laeuft.length + andere.length > 0)
  const los = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const t = text.trim()
    if (!t || startet) return
    setStartet(true)
    if (await startBgTask(t)) setText('')
    setStartet(false)
  }
  return (
    <div className="panel-body zahlen hg">
      <form className="bgn" onSubmit={(e) => void los(e)}>
        <input id="bgi" value={text} onChange={(e) => setText(e.target.value)} placeholder="Auftrag direkt im Hintergrund starten" aria-label="Auftrag direkt im Hintergrund starten"
          title="Forge arbeitet daran in einem eigenen Chat, immer wenn der Chat vorne Pause hat. Hat das Projekt git, arbeitet es in einer Kopie, und du übernimmst die Änderungen am Ende." />
        <button className="bt" disabled={startet}>Starten</button>
      </form>
      {laeuft.length + andere.length > 0 && <h3>Läuft</h3>}
      {laeuft.map((t) => <Job key={t.id} t={t} chat={chat(t.sessionId)} jetzt={jetzt} />)}
      {andere.map((n) => {
        const r = runs.find((x) => x.runId === n.id)!
        return (
          <div key={n.id} className="job on">
            <div className="kv"><span>{chat(n.sessionId)}</span><b>{r.status === 'queued' ? 'wartet' : laufzeit(jetzt - r.startedAt)}</b></div>
            <div className="dim job-d">{n.wartet ? 'Wartet auf dich' : 'Läuft vorne in einem anderen Chat'}</div>
            <div className="acts"><button type="button" className="bt" onClick={() => openTaskChat(n)}>{n.wartet ? 'Antworten' : 'Chat öffnen'}</button><button type="button" className="bt" onClick={() => void abortRun(n.id)}>Stoppen</button></div>
          </div>
        )
      })}
      {fertig.length > 0 && <h3>Fertig</h3>}
      {fertig.map((t) => <Job key={t.id} t={t} chat={chat(t.sessionId)} jetzt={jetzt} />)}
      {laeuft.length + andere.length + fertig.length === 0 && <div className="dim">Hier läuft gerade nichts. Aufträge aus diesem Feld, verschobene Aufträge und Entwicklungsserver stehen hier, egal aus welchem Chat.</div>}
    </div>
  )
}
