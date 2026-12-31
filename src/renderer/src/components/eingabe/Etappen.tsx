// Karte am oberen Rand des Eingabefelds, solange ein Auftrag laeuft (Welle 91, Entwurf „Am Eingabefeld“). Kopf: je Etappe ein kleiner Balken,
// Titel der laufenden Etappe, „2 von 4“, Pfeil. Aufgeklappt: die Liste mit Haken, Ring, Kreis, darunter „Arbeitet seit …“ und
// „In den Hintergrund“. Ohne Etappen dieselbe Karte als flache Zeile („Arbeitet seit 14 Sek.“, „Wartet auf dich“, Warteschlange).
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { RunTask } from '../../../../core/types'
import { useStore, bringTaskToFront, moveActiveRunToBackground, dismissToast, openSession } from '../../state/store'
import { anfrageOffen } from '../../state/anfragen'
import { seit } from '../../lib/dauer'
import { BALKEN_MAX, ZEICHEN_WORT, dateienSatz, etappenStand, zeichenVon, zeigLaufende, type Zeichen } from '../../lib/etappen'
import { langsamAn } from '../../lib/takt'
import { haeltAuf, wartetAuf } from '../../lib/warteschlange'
import { visibleControls } from '../../lib/exact'
import { Icon } from '../ui/Icon'

const KEINE: RunTask[] = []
export const UNDO_KEY = 'undo-send'
export { BALKEN_MAX, etappenStand }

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

/** Eine Zeile der Liste. Das Zeichen ist reines CSS (styles/composer.css, .et-m): Haken, Ring, Kreis, Kreuz. */
function Etappe({ t, z, steht }: { t: RunTask; z: Zeichen; steht: boolean }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  const mehr = t.summary || t.files.length > 0
  const innen = <><span className="et-m" role="img" aria-label={ZEICHEN_WORT[z]} /><span className="et-t">{t.title}</span>{t.files.length > 0 && <small>{dateienSatz(t.files.length)}</small>}</>
  return (
    <li className={`et ${z}${z === 'on' && steht ? ' steht' : ''}`}>
      {mehr ? <button type="button" className="et-z" aria-expanded={auf} title="Einzelheiten dieser Etappe" onClick={() => setAuf(!auf)}>{innen}</button>
        : <div className="et-z">{innen}</div>}
      {auf && <div className="et-mehr">{t.files.length > 0 && <div className="mono">{t.files.join(', ')}</div>}{t.summary}</div>}
    </li>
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
  const id = useId()
  const liste = useRef<HTMLDivElement>(null)
  useEffect(() => { setAuf(false); setNotizAuf(false) }, [runId])
  useLayoutEffect(() => { if (auf) zeigLaufende(liste.current) }, [auf])
  if (!runId) return null
  const ruht = wartet || !!schlange // dann dreht sich nichts
  const st = etappenStand(tasks, ruht)
  const lage = wartet ? 'Wartet auf dich' : schlange ?? null
  return (
    <div className={`stg${st ? '' : ' flach'}`}>
      <div className="stg-kopf">
        <button type="button" className="stg-zeile" aria-expanded={auf} aria-controls={id} aria-label={st ? `Etappe ${st.nr} von ${st.von}: ${st.titel}` : undefined}
          title={auf ? 'Einklappen' : tasks.length ? 'Alle Etappen zeigen' : 'Mehr zu diesem Auftrag'} onClick={() => setAuf(!auf)}>
          {st ? <>
            {st.von <= BALKEN_MAX && <span className={`stg-seg${st.von > 6 ? ' viele' : ''}`} aria-hidden="true">{tasks.map((t, i) => <i key={t.id} className={zeichenVon(t, i === st.laufend)} />)}</span>}
            <span className="stg-text">{auf ? 'Etappen' : st.titel}</span><span className="stg-zahl">{st.nr} von {st.von}</span>
          </>
            : wartet ? <b>Wartet auf dich</b>
              : schlange ? <b className="stg-text">{schlange}</b>
              : <b>Arbeitet{start ? <> seit <Uhr von={start} /></> : ' …'}</b>}
          <Icon name="down" className={`ch${auf ? ' auf' : ''}`} />
        </button>
        {fragt && <button type="button" className="sbtn" title="Öffnet den Chat, der auf dich wartet. Danach geht es hier weiter." onClick={() => void openSession(fragt)}>Antworten</button>}
        {undo?.action && <button type="button" className="sbtn" title="Hält den Auftrag an und holt den Text zurück ins Feld" onClick={() => { dismissToast(undo.id); undo.action!.run() }}>{undo.action.label}</button>}
      </div>
      {/* Falten ueber grid-template-rows (styles/composer.css, .falt): zugeklappt unsichtbar und nicht mit der Tastatur erreichbar */}
      <div className={`falt${auf ? ' auf' : ''}`} id={id}>
        <div className="falt-in">
          <div className="stl" ref={liste}>
            {st && <ol className="etl">{tasks.map((t, i) => <Etappe key={t.id} t={t} z={zeichenVon(t, i === st.laufend)} steht={ruht} />)}</ol>}
            {notiz && <button type="button" className="et-z et-nz" aria-expanded={notizAuf} title="Was sich das Modell für diesen Auftrag notiert hat" onClick={() => setNotizAuf(!notizAuf)}><Icon name="note" /><span className="et-t">Notizen des Modells</span></button>}
            {notiz && notizAuf && <pre className="et-mehr">{visibleControls(notiz)}</pre>}
          </div>
          {/* der Fuss rollt nicht mit: bei vielen Etappen bleibt er stehen */}
          <div className="stg-fuss">
            {/* die Uhr laeuft nur, solange man sie sieht */}
            <span>{st && (lage ?? (auf && start !== null ? <>Arbeitet seit&nbsp;<Uhr von={start} /></> : null))}</span>
            {hinten
              ? <button type="button" className="sbtn" title="Dieser Auftrag rechnet nur in den Pausen. Zurückgeholt hat er wieder Vorrang." onClick={() => void bringTaskToFront(hinten)}>Zurückholen</button>
              : <button type="button" className="sbtn" title="Der Auftrag läuft nebenher weiter, der Chat ist wieder frei" onClick={() => void moveActiveRunToBackground()}>In den Hintergrund</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
