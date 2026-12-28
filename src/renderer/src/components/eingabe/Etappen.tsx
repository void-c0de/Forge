// Zeile ueber dem Eingabefeld, solange ein Auftrag laeuft: „Etappe 2 von 3  Test für Oktober schreiben“, ohne Etappen „Arbeitet seit 14 Sek.“.
// Aufgeklappt: die Etappen und „Auftrag in den Hintergrund“ (Vorlage: dock in docs/design/quelle/logik.js).
import React, { useEffect, useRef, useState } from 'react'
import type { RunTask } from '../../../../core/types'
import { useStore, bringTaskToFront, moveActiveRunToBackground, dismissToast, openSession } from '../../state/store'
import { anfrageOffen } from '../../state/anfragen'
import { seit } from '../../lib/dauer'
import { langsamAn } from '../../lib/takt'
import { haeltAuf, wartetAuf } from '../../lib/warteschlange'
import { visibleControls } from '../../lib/exact'
import { Icon } from '../ui/Icon'

const KEINE: RunTask[] = []
export const UNDO_KEY = 'undo-send'

/** Stand der Liste: laufende Etappe, sonst die erste offene; Titel der Zeile. */
export function etappenStand(tasks: readonly RunTask[]): { nr: number; von: number; titel: string } | null {
  if (!tasks.length) return null
  const i = tasks.findIndex((t) => t.status === 'running')
  const j = i >= 0 ? i : tasks.findIndex((t) => t.status === 'open')
  const k = j >= 0 ? j : tasks.length - 1
  return { nr: k + 1, von: tasks.length, titel: tasks[k]!.title }
}

/** Uhr ohne React: schreibt einmal je Sekunde den Text, und nur, wenn man das Fenster sieht. */
function Uhr({ von }: { von: number }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const zeig = (): void => { if (ref.current) ref.current.textContent = seit(Date.now() - von) }
    zeig()
    return langsamAn(zeig, 1000)
  }, [von])
  return <span ref={ref} className="stg-uhr">{seit(Date.now() - von)}</span>
}

function Etappe({ t, nr }: { t: RunTask; nr: number }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  const mehr = t.summary || t.files.length > 0
  const zeichen = t.status === 'done' ? <Icon name="check" /> : t.status === 'failed' ? <Icon name="x" /> : <span className="nr">{nr}</span>
  return (
    <>
      {mehr ? <button type="button" className={`et${t.status === 'running' ? ' on' : ''}`} aria-expanded={auf} title="Einzelheiten dieser Etappe" onClick={() => setAuf(!auf)}>{zeichen}<span>{t.title}</span></button>
        : <div className={`et${t.status === 'running' ? ' on' : ''}`}>{zeichen}<span>{t.title}</span></div>}
      {auf && <div className="et-mehr">{t.files.length > 0 && <div className="mono">{t.files.join(', ')}</div>}{t.summary}</div>}
    </>
  )
}

export default function Etappen(): React.JSX.Element | null {
  const runId = useStore((s) => s.activeRunId)
  const hinten = useStore((s) => (s.runs.some((r) => r.runId === s.activeRunId && r.background) ? s.activeRunId : null)) // laeuft schon im Hintergrund
  const tasks = useStore((s) => (s.activeRunId ? s.tasks[s.activeRunId] ?? KEINE : KEINE))
  const notiz = useStore((s) => (s.activeRunId ? (s.runNotes[s.activeRunId] ?? '').trim() : ''))
  const start = useStore((s) => (s.activeRunId ? s.runs.find((r) => r.runId === s.activeRunId)?.startedAt ?? s.runStartAt[s.activeRunId] ?? null : null))
  const wartet = useStore((s) => anfrageOffen(s))
  const schlange = useStore((s) => wartetAuf(s.runs, s.sessions, s.activeRunId, s.permissions, s.asks))
  const fragt = useStore((s) => haeltAuf(s.runs, s.activeRunId, s.permissions, s.asks)) // Welle 77: dieser Chat haelt alles auf
  // „Rückgängig“ fuer die eben gesendete Nachricht steht ein paar Sekunden hier statt in einer eigenen Hinweiszeile
  const undo = useStore((s) => s.toasts.find((t) => t.key === UNDO_KEY) ?? null)
  const [auf, setAuf] = useState(false)
  const [notizAuf, setNotizAuf] = useState(false)
  useEffect(() => { setAuf(false); setNotizAuf(false) }, [runId])
  if (!runId) return null
  const st = etappenStand(tasks)
  return (
    <>
      <div className="stg">
        <button type="button" className="stg-zeile" aria-expanded={auf} title={auf ? 'Einklappen' : tasks.length ? 'Alle Etappen zeigen' : 'Mehr zu diesem Auftrag'} onClick={() => setAuf(!auf)}>
          {st ? <><b>Etappe {st.nr} von {st.von}</b><span className="stg-text">{st.titel}</span></>
            : wartet ? <b>Wartet auf dich</b>
              : schlange ? <b className="stg-text">{schlange}</b>
              : <b>Arbeitet{start ? <> seit <Uhr von={start} /></> : ' …'}</b>}
          <Icon name="down" className={`ch${auf ? ' auf' : ''}`} />
        </button>
        {fragt && <button type="button" className="sbtn" title="Öffnet den Chat, der auf dich wartet. Danach geht es hier weiter." onClick={() => void openSession(fragt)}>Antworten</button>}
        {undo?.action && <button type="button" className="sbtn" title="Hält den Auftrag an und holt den Text zurück ins Feld" onClick={() => { dismissToast(undo.id); undo.action!.run() }}>{undo.action.label}</button>}
      </div>
      {auf && (
        <div className="stl">
          {tasks.map((t, i) => <Etappe key={t.id} t={t} nr={i + 1} />)}
          {st && !schlange && start !== null && <div className="et dim">Arbeitet seit&nbsp;<Uhr von={start} /></div>}
          {notiz && <button type="button" className="et" aria-expanded={notizAuf} title="Was sich das Modell für diesen Auftrag notiert hat" onClick={() => setNotizAuf(!notizAuf)}><Icon name="note" /><span>Notizen des Modells</span></button>}
          {notiz && notizAuf && <pre className="et-mehr">{visibleControls(notiz)}</pre>}
          <div className="acts">{hinten
            ? <button type="button" className="sbtn" title="Dieser Auftrag rechnet nur in den Pausen. Zurückgeholt hat er wieder Vorrang." onClick={() => void bringTaskToFront(hinten)}>Zurückholen</button>
            : <button type="button" className="sbtn" title="Der Auftrag läuft nebenher weiter, der Chat ist wieder frei" onClick={() => void moveActiveRunToBackground()}>Auftrag in den Hintergrund</button>}</div>
        </div>
      )}
    </>
  )
}
