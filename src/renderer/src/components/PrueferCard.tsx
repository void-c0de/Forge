// Welle 19 Punkte 3-4: Karte des unabhaengigen Pruefers im Chat - Fortschritt, Frage bei "mehrdeutig" (Schiedsrichter),
// Vertrauensbericht mit Einstufung, Kennzahlen, verworfenen Tests, "nicht geprueft" und Checkliste. Gleiche Karte in der App.
// Welle 33: Der Bericht steht beim Lauf, den er prueft (ChatView), ist als Standard minimiert (eine Zeile), klappt auf
// und zu, laesst sich schliessen (Link „Vertrauensbericht anzeigen“ bzw. Strg+K → „Vertrauensbericht“) - Zustand je Sitzung und
// Bericht nur in der Oberflaeche (lib/trust.ts), nie im Prompt.
import React, { useEffect, useState } from 'react'
import type { PrueferState, TrustReport } from '../../../core/types'
import { useStore, answerPruefer, stopPruefer, getState } from '../state/store'
import { TRUST_HELP, loadTrustView, onTrustView, saveTrustView, statusText, trustAlert, trustFacts, trustHeadline, trustLine, trustViewKey, verdictText, type TrustView } from '../lib/trust'
import { registerPaletteItems } from '../lib/palette'
import { refereeChoice, refereeQuestions } from '../lib/ask-cards'
import AskCard from './AskCard'
import { Icon, type IconName } from './ui/Icon'
import { Zeile } from './schritte/Zeile'
import { animOn } from '../lib/anim'

const LEVEL_ICON: Record<TrustReport['level'], IconName> = { belegt: 'check', teilweise: 'minus', kompiliert: 'ring', ungeprueft: 'ask', pruefer_fehler: 'x' }

export function TrustReportView({ report }: { report: TrustReport }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className={`trust-report trust-${report.level}`}>
      <div className="trust-head" title={TRUST_HELP[report.level]}>
        <Icon name={LEVEL_ICON[report.level]} className="trust-icon" /> {report.level === 'pruefer_fehler' ? <b>{trustHeadline(report)}</b> : <>Vertrauensbericht: <b>{report.levelText}</b></>}
      </div>
      <div className="trust-summary">{report.summary}</div>
      <ul className="trust-facts">{trustFacts(report).map((f) => <li key={f}>{f}</li>)}</ul>
      {report.checklist.length > 0 && (
        <div className="trust-block">
          <div className="trust-sub" title="Das kann kein Test automatisch prüfen – bitte selbst ansehen">Bitte selbst prüfen</div>
          <ul className="trust-check">{report.checklist.map((c) => <li key={c}><label><input type="checkbox" /> {c}</label></li>)}</ul>
        </div>
      )}
      {report.notChecked.length > 0 && (
        <div className="trust-block">
          <div className="trust-sub">Nicht geprüft</div>
          <ul>{report.notChecked.map((n) => <li key={n.what + n.why}><b>{n.what}:</b> {n.why}</li>)}</ul>
        </div>
      )}
      {report.discarded.length > 0 && (
        <div className="trust-block">
          <div className="trust-sub" title="Diese Tests hat der Schiedsrichter oder du als falsch eingestuft">Verworfene Tests</div>
          <ul>{report.discarded.map((d) => <li key={d.file}><code className="mono">{d.file}</code>: {d.reason}</li>)}</ul>
        </div>
      )}
      <button type="button" className="btn small" onClick={() => setOpen(!open)} title="Jede Testdatei mit Ergebnis und die Urteile des Schiedsrichters">{open ? 'Einzelheiten ausblenden' : 'Einzelheiten'}</button>
      {open && (
        <div className="trust-block">
          <ul>{report.files.map((f) => <li key={f.file}><code className="mono">{f.file}</code> – {statusText(f.status)}{f.reason && f.status !== 'gruen' ? ` (${f.reason})` : ''}{f.warnings ? ` – ${f.warnings} Compiler-Warnung${f.warnings === 1 ? '' : 'en'} (kein Fehler)` : ''}</li>)}</ul>
          {report.verdicts.length > 0 && <ul>{report.verdicts.map((v) => <li key={`${v.round}:${v.file}`}>Runde {v.round}, <code className="mono">{v.file}</code>: <b>{verdictText(v.verdict)}</b> – {v.reason}</li>)}</ul>}
          <div className="muted small">Die Tests liegen in <code className="mono">.forge/pruefer/</code> und laufen ab jetzt bei jeder Prüfung mit.</div>
        </div>
      )}
    </div>
  )
}

function Question({ st }: { st: PrueferState }): React.JSX.Element | null {
  const q = st.question
  if (!q) return null
  // Gegenpruefung F5: Modus "manuell" - einmal je Pruefung die Befehle freigeben
  if (q.kind === 'freigabe') {
    return (
      <div className="pruefer-question">
        <div><b>Freigabe nötig</b>: {q.question}</div>
        <div className="muted small">{q.reason}</div>
        <pre className="mono small">{(q.commands ?? []).join('\n') || q.excerpt}</pre>
        <div className="verify-prompt-row">
          <button type="button" className="btn primary" title="Diese Befehle einmal für diese Prüfung ausführen" onClick={() => void answerPruefer(st.sessionId, q.id, 'erlauben')}>Ausführen erlauben</button>
          <button type="button" className="btn" title="Nichts ausführen – die Tests bleiben ungeprüft liegen" onClick={() => void answerPruefer(st.sessionId, q.id, 'ablehnen')}>Nicht ausführen</button>
        </div>
      </div>
    )
  }
  // Gegenpruefung F4: Prueftests von aussen veraendert - der Benutzer entscheidet (kein Rot im verify)
  if (q.kind === 'manipuliert') {
    return (
      <div className="pruefer-question">
        <div><b>{q.question}</b></div>
        <ul>{(q.commands ?? [q.file]).map((f) => <li key={f}><code className="mono">{f}</code></li>)}</ul>
        <div className="muted small">{q.reason}</div>
        <div className="verify-prompt-row">
          <button type="button" className="btn primary" title="Der jetzige Stand gilt als neuer Prüftest und läuft wieder bei jeder Prüfung mit" onClick={() => void answerPruefer(st.sessionId, q.id, 'uebernehmen')}>Übernehmen</button>
          <button type="button" className="btn" title="Die veränderten Tests löschen – sie laufen nicht mehr mit" onClick={() => void answerPruefer(st.sessionId, q.id, 'verwerfen')}>Verwerfen</button>
          <button type="button" className="btn" title="Später unter Einstellungen → Verhalten → Tests und zweite Prüfung entscheiden" onClick={() => void answerPruefer(st.sessionId, q.id, 'skip')}>Später</button>
        </div>
      </div>
    )
  }
  // Welle 21: dieselbe Karte wie die Rueckfrage ask_user (Optionen + "Sonstiges" mit Freitext, Tastatur 1-4/Enter)
  return (
    <AskCard
      className="pruefer-question"
      title="Frage des Schiedsrichters"
      ariaLabel="Frage des Schiedsrichters"
      questions={refereeQuestions(q.question, q.file)}
      intro={<>Zu <code className="mono">{q.file}</code>: {q.reason}</>}
      extra={<details><summary>Test und Fehlermeldung</summary><pre className="mono small">{q.excerpt}</pre></details>}
      otherPlaceholder="Wie soll es sich verhalten? (Forge passt den Code danach an)"
      onSubmit={(answers) => { const r = refereeChoice(answers); void answerPruefer(st.sessionId, q.id, r.choice, r.note) }}
    />
  )
}

// Befehls-Palette (Strg+K): Eintrag „Vertrauensbericht“, sobald die offene Unterhaltung einen hat
registerPaletteItems(() => {
  const s = getState()
  const id = s.session?.id
  const rep = id ? s.pruefer[id]?.report : undefined
  if (!id || !rep) return []
  return [{
    id: 'act:trust', section: 'aktion', label: 'Vertrauensbericht', detail: `${trustLine(rep)} – aufklappen und hinspringen`,
    keywords: 'prüfbericht vertrauensbericht pruefer prüfer bericht unabhaengig unabhängig tests anzeigen', run: () => showTrustReport(id, rep.at)
  }]
})

/** Bericht wieder anzeigen (aufgeklappt) und in den sichtbaren Bereich holen. */
export function showTrustReport(sessionId: string, reportAt: number): void {
  saveTrustView(trustViewKey(sessionId, reportAt), 'offen')
  setTimeout(() => document.querySelector('[data-trust-card]')?.scrollIntoView?.({ block: 'nearest', behavior: animOn() ? 'smooth' : 'auto' }), 50)
}

/** Zustand der Karte (zu/offen/geschlossen) je Sitzung und Bericht, mit Aenderungen von aussen (Palette). */
function useTrustView(key: string): [TrustView, (v: TrustView) => void] {
  const [view, setView] = useState<TrustView>(() => loadTrustView(key))
  useEffect(() => {
    setView(loadTrustView(key))
    return onTrustView(() => setView(loadTrustView(key)))
  }, [key])
  return [view, (v) => saveTrustView(key, v)]
}

/** Der Bericht als Schritt-Zeile "Unabhängig geprüft"; Klick klappt ihn auf. Ausgeblendet holt ihn die Endzeile („⋯“) oder Strg+K zurueck. */
export function CompactTrust({ sessionId, report }: { sessionId: string; report: TrustReport }): React.JSX.Element | null {
  const [view, setView] = useTrustView(trustViewKey(sessionId, report.at))
  if (view === 'geschlossen') return null
  const alert = trustAlert(report)
  return (
    <div className={`trust-compact trust-${report.level}${alert ? ' trust-alert' : ''}`} data-trust-card>
      <Zeile symbol="shield" verb="Unabhängig geprüft" ziel={report.levelText} titel={TRUST_HELP[report.level]} ergebnis={report.red ? `${report.red} rot` : report.green ? `${report.green} grün` : ''} ton={alert ? 'schlecht' : report.green ? 'gut' : undefined}
        merken={`p:${sessionId}:${report.at}`} kennung="pruefbericht" auf={view === 'offen'} onAuf={(a) => setView(a ? 'offen' : 'zu')}>
        {() => <><TrustReportView report={report} /><div className="acts"><button type="button" className="sbtn" title="Zurückholen: im Menü der Endzeile oder mit Strg K, „Vertrauensbericht“" onClick={() => setView('geschlossen')}>Ausblenden</button></div></>}
      </Zeile>
    </div>
  )
}

/** Welle 52: reiner Hinweis ohne Vertrauensbericht (z. B. "Unterbrochen" oder Fehler) - weg-x-bar und nach neuem Lauf weg. */
export function isPrueferNotice(st: PrueferState | undefined): boolean {
  return !!st && (st.phase === 'fehler' || (st.phase === 'fertig' && !st.report))
}

/** Welle 52: veralteter Hinweis, weil bereits ein neuerer Lauf laeuft oder abgeschlossen ist. */
export function isStalePrueferNotice(st: PrueferState | undefined, o: { busy?: boolean; lastRunId?: string; lastRunStartedAt?: number }): boolean {
  if (!st || !isPrueferNotice(st)) return false
  if (o.busy) return true
  if (o.lastRunId && st.runId && o.lastRunId !== st.runId) return true
  const noticeAt = st.updatedAt || st.startedAt
  if (typeof o.lastRunStartedAt === 'number' && noticeAt > 0 && o.lastRunStartedAt > noticeAt) return true
  return false
}

export default function PrueferCard({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const st = useStore((s) => s.pruefer[sessionId])
  const noticeKey = st ? trustViewKey(sessionId, st.updatedAt || st.startedAt || 0) : `${sessionId}:0`
  const [noticeView, setNoticeView] = useTrustView(noticeKey)
  if (!st) return null
  if (st.phase === 'fertig' && st.report) return <CompactTrust sessionId={sessionId} report={st.report} />
  // Welle 52: Fehler-/Unterbrochen-Hinweis laesst sich per × dauerhaft schliessen
  if (isPrueferNotice(st) && noticeView === 'geschlossen') return null
  const laeuft = st.phase === 'laeuft' || (st.phase === 'frage' && st.question?.kind !== 'manipuliert')
  return (
    <div className="pruefer" role="group" aria-label="Unabhängige Prüfung">
      {laeuft && (
        <Zeile symbol="shield" verb="Prüft unabhängig" ziel={`${st.round ? `Runde ${st.round}/3: ` : ''}${st.progress}`} laeuft seit={st.startedAt} kennung="prueft">
          {() => <><p>{st.progress}</p><p className="dim">Ein frisches Gespräch schreibt Tests nur aus deiner Aufgabe, ohne den Code zu kennen. Forge führt sie wirklich aus.</p><div className="acts"><button type="button" className="sbtn" title="Der Bericht zeigt den Stand bis hier" onClick={() => void stopPruefer(sessionId)}>Prüfung abbrechen</button></div></>}
        </Zeile>
      )}
      {st.phase === 'frage' && <Question st={st} />}
      {isPrueferNotice(st) && (
        <Zeile symbol="shield" verb="Unabhängige Prüfung" ziel={st.progress} ergebnis={st.phase === 'fehler' ? 'nicht fertig' : ''} ton={st.phase === 'fehler' ? 'schlecht' : undefined} kennung="pruefhinweis">
          {() => <><p>{st.progress}</p><div className="acts"><button type="button" className="sbtn" onClick={() => setNoticeView('geschlossen')}>Ausblenden</button></div></>}
        </Zeile>
      )}
    </div>
  )
}
