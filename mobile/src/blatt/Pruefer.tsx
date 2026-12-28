// Unabhaengige Pruefung: Stand, Bericht und Rueckfragen des Pruefers in einem ruhigen Fenster.
import { statusText, trustFacts, trustHeadline, verdictText } from '../lib/trust'
import { refereeChoice, refereeQuestions } from '../lib/ask-cards'
import type { PrueferChoice, PrueferState, TrustReport } from '../lib/types'
import { answerPruefer, startPruefer, stopPruefer, useStore } from '../state/store'
import { fenster, fensterZu, melde, uiStand, weiter } from '../state/ui'
import { Gruppe, Knopf, Warten, Zeig } from '../ui/Teile'
import { FrageForm } from './Karten'
import { Code } from './Schritte'

/** Ein Satz fuer die Zeile im Chat; '' = nichts zu zeigen. */
export function prueferSatz(p: PrueferState | undefined): string {
  if (!p) return ''
  if (p.phase === 'laeuft') return 'Prüft unabhängig'
  if (p.phase === 'frage') return 'Der Prüfer hat eine Frage'
  if (p.report) return trustHeadline(p.report)
  return p.phase === 'fehler' ? 'Die unabhängige Prüfung ging nicht' : ''
}
export function prueferFenster(sessionId: string): void { const s = { name: 'Unabhängig geprüft', inhalt: <Pruefer id={sessionId} /> }; if (uiStand().seiten.length) weiter(s); else fenster(s) }

function Pruefer({ id }: { id: string }): React.JSX.Element {
  const p = useStore((s) => s.pruefer[id])
  if (!p) return <p className="leer">Hier läuft keine Prüfung.</p>
  if (p.phase === 'laeuft') return <><Warten text={p.progress || 'Prüft'} /><p className="note">{p.round ? `Runde ${p.round} von 3. ` : ''}Ein zweites Gespräch schreibt Tests nur aus deiner Aufgabe, ohne den Code zu kennen, und führt sie aus.</p><div className="acts"><Knopf text="Anhalten" onClick={() => { fensterZu(); void stopPruefer(id) }} /></div></>
  if (p.phase === 'frage' && p.question) return <Frage p={p} />
  if (p.report) return <Bericht r={p.report} />
  return <><p className="p">{p.progress || 'Die Prüfung ging nicht.'}</p><div className="acts"><Knopf haupt text="Noch einmal" onClick={() => { fensterZu(); void startPruefer(id, p.runId); melde('Prüfung läuft') }} /></div></>
}
function Frage({ p }: { p: PrueferState }): React.JSX.Element {
  const q = p.question!
  const antwort = (c: PrueferChoice, note?: string): void => { fensterZu(); void answerPruefer(p.sessionId, q.id, c, note) }
  if (q.kind === 'freigabe' || q.kind === 'manipuliert') {
    return (
      <>
        <p className="p">{q.question}</p><p className="note">{q.reason}</p>
        <Code zeilen={(q.commands ?? [q.excerpt || q.file]).join('\n').split('\n')} />
        <div className="acts">{q.kind === 'freigabe'
          ? <><Knopf haupt text="Ausführen" onClick={() => antwort('erlauben')} /><Knopf text="Nicht ausführen" onClick={() => antwort('ablehnen')} /></>
          : <><Knopf haupt text="Übernehmen" onClick={() => antwort('uebernehmen')} /><Knopf text="Verwerfen" onClick={() => antwort('verwerfen')} /><Knopf text="Später" onClick={() => antwort('skip')} /></>}</div>
      </>
    )
  }
  return (
    <>
      <p className="note">{q.reason} (<code>{q.file}</code>)</p>
      <FrageForm key={q.id} fragen={refereeQuestions(q.question, q.file)} eigene="Wie soll es sich verhalten?" onAntwort={(a) => { const r = refereeChoice(a); antwort(r.choice, r.note) }} />
      {q.excerpt && <><div className="h3">Test und Fehlermeldung</div><Code zeilen={q.excerpt.split('\n')} /></>}
    </>
  )
}
function Bericht({ r }: { r: TrustReport }): React.JSX.Element {
  const L = ({ t, l }: { t: string; l: string[] }): React.JSX.Element | null => (l.length ? <><div className="h3">{t}</div><ul className="punkte">{l.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null)
  return (
    <>
      <p className="p">{trustHeadline(r)}</p><p className="note">{r.summary}</p>
      <L t="Belegt" l={trustFacts(r)} />{r.checklist.length > 0 && <><div className="h3">Bitte selbst ansehen</div><div className="haken">{r.checklist.map((x) => <label key={x}><input type="checkbox" />{x}</label>)}</div></>}<L t="Nicht geprüft" l={r.notChecked.map((n) => `${n.what}: ${n.why}`)} />
      {(r.files.length > 0 || r.verdicts.length > 0 || r.discarded.length > 0) && <Gruppe><Zeig text="Einzelheiten" wert={`${r.files.length} ${r.files.length === 1 ? 'Test' : 'Tests'}`} onClick={() => weiter({ name: 'Einzelheiten', inhalt: <><L t="Tests" l={r.files.map((f) => `${f.file}: ${statusText(f.status)}${f.reason && f.status !== 'gruen' ? ` (${f.reason})` : ''}`)} /><L t="Entscheidungen" l={r.verdicts.map((v) => `Runde ${v.round}, ${v.file}: ${verdictText(v.verdict)}. ${v.reason}`)} /><L t="Verworfen" l={r.discarded.map((d) => `${d.file}: ${d.reason}`)} /><p className="note">Die Tests liegen am PC in <code>.forge/pruefer/</code> und laufen ab jetzt bei jeder Prüfung mit.</p></> })} /></Gruppe>}
    </>
  )
}
