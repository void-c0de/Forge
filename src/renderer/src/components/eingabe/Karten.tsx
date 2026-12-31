// Alle Karten ueber dem Eingabefeld: Freigabe, Rueckfrage, „Prüfung pausieren?“, Fortsetzen, Plan. Eine Form fuer alle (Karte.tsx).
import React, { useState } from 'react'
import {
  abortRun, clearContinueOffer, continueRun, gpuYield, implementPlan, leavePlan, replyAsk, replyPermission, revisePlan, steerActiveRun, enqueue, getState,
  type AskPrompt, type PermissionPrompt
} from '../../state/store'
import { freigabeSatz } from '../../../../core/freigabe-art'
import { ruleCommandOf } from '../../../../core/permissions'
import { freigabeFrage } from '../../../../core/freigabe'
import { basename } from '../../lib/paths'
import { visibleControls } from '../../lib/exact'
import AskCard from '../AskCard'
import { ExactPre } from '../ExactText'
import { EditDiff, HunkList, useHunkSelection, usePermissionPreview } from '../ChangesPanel'
import { Karte, useAntwortImFeld, Wahl } from './Karte'

/** Rueckfrage des Modells (ask_user): der Auftrag wartet, bis du antwortest (ohne Zeitlimit). */
export function AskUserCard({ p }: { p: AskPrompt }): React.JSX.Element {
  return (
    <AskCard questions={p.questions} onSubmit={(answers) => void replyAsk(p, answers)} imFeld autoFocus ariaLabel="Rückfrage von Forge"
      secondary={{ label: 'Auftrag stoppen', title: 'Nicht antworten und den Auftrag beenden', onClick: () => void abortRun(p.runId) }} />
  )
}

export function PermissionCard({ p }: { p: PermissionPrompt }): React.JSX.Element {
  const f = freigabeFrage(p.call)
  // Unterschied vom Core (alt/neu); fehlt er, der neue Inhalt als Text
  const preview = usePermissionPreview(p.runId, p.call.id)
  // Befehle lassen sich dauerhaft fuer das Projekt erlauben (nicht mehrzeilige oder sehr lange)
  const command = ruleCommandOf(p.call)
  // Aenderung in mehreren Bloecken: jeder Block einzeln annehmen oder ablehnen
  const hunks = preview?.hunks && preview.hunks.length >= 2 ? preview.hunks : undefined
  const sel = useHunkSelection(hunks)
  const picked = hunks ? hunks.filter((h) => sel.selected.has(h.id)).map((h) => h.id) : []
  const teil = !!hunks && picked.length < hunks.length
  const a = p.call.arguments
  // Der Pfad steht einmal da: nicht noch einmal, wenn ihn schon die Frage oder der Kopf des Unterschieds nennt
  const was = f.was && visibleControls(f.was)
  const doppelt = !!f.datei && was === f.was && (f.was === basename(f.was) || (!!preview && !hunks && preview.path === f.was))
  const inhalt = preview ? null : typeof a.new_content === 'string' ? a.new_content : p.call.name === 'write_file' && typeof a.content === 'string' ? a.content : null
  // Eigene Antwort = ablehnen und dem Modell sagen, was es stattdessen tun soll
  useAntwortImFeld((text) => {
    const sid = getState().session?.id
    void replyPermission(p, false, false).then(() => steerActiveRun(text)).then((ok) => { if (!ok && sid) enqueue(sid, text) })
  }, 'Was soll Forge stattdessen tun?', 'Ablehnen und das schreiben')
  return (
    <Karte className="freigabe" holen titel={f.frage} name={f.frage} fuss="Oder schreib unten, was Forge stattdessen tun soll."
      zusatz={((was && !doppelt) || p.why) && <>{was && !doppelt && <div className="mono ak-was" data-file-path={f.datei}>{was}</div>}{p.why && <div className="ak-warum">{p.why}</div>}</>}>
      {(preview || inhalt !== null) && (
        <div className="ak-inhalt">
          {preview && !hunks && <EditDiff preview={preview} />}
          {preview && hunks && <HunkList hunks={hunks} selected={sel.selected} onToggle={sel.toggle} label={`Änderungsblöcke in ${preview.path}`} />}
          {inhalt !== null && <ExactPre text={inhalt} limit={1200} className="perm-preview" />}
        </div>
      )}
      {hunks && <div className="dim ak-hinweis">Nur angehakte Blöcke werden geschrieben. <button type="button" className="link-btn" onClick={teil ? sel.all : sel.none}>{teil ? 'Alle anhaken' : 'Keinen'}</button></div>}
      {teil ? (
        <Wahl disabled={!picked.length} tip="Forge schreibt nur die angehakten Blöcke und sagt dem Modell, welche du abgelehnt hast" sub={`${picked.length} von ${hunks!.length}`} onClick={() => void replyPermission(p, true, false, undefined, picked)}>Ausgewählte übernehmen</Wahl>
      ) : (
        <>
          <Wahl onClick={() => void replyPermission(p, true, false)}>Ja</Wahl>
          <Wahl tip={freigabeSatz(p.call.name, p.call.arguments)} onClick={() => void replyPermission(p, true, true)}>Ja, in diesem Auftrag immer</Wahl>
        </>
      )}
      {command && <Wahl className="perm-rule" tip="Gilt in diesem Projekt auch für spätere Aufträge. Ändern: Einstellungen → Verhalten → Freigaben" sub={<span className="mono">{command}</span>} onClick={() => void replyPermission(p, true, false, command)}>Ja, diesen Befehl immer</Wahl>}
      <Wahl tip="Forge macht ohne diesen Schritt weiter" onClick={() => void replyPermission(p, false, false)}>Nein</Wahl>
    </Karte>
  )
}

/** Der Pruefer rechnet gerade, dein Auftrag wartet: wer ist zuerst dran? */
export function VorrangKarte({ runId }: { runId: string }): React.JSX.Element | null {
  const [merken, setMerken] = useState(false)
  const [weg, setWeg] = useState(false)
  if (weg) return null
  const antwort = (pause: boolean): void => { setWeg(true); void gpuYield(runId, pause, merken).then((ok) => { if (!ok) setWeg(false) }) }
  return (
    <Karte titel="Prüfung pausieren und weiterarbeiten?" holen zusatz="Gerade prüft Forge noch den letzten Auftrag. Das Modell kann nur eines nach dem anderen."
      fuss={<label className="ak-merken" title="Dann fragt Forge nicht mehr. Ändern: Einstellungen → Verhalten"><input type="checkbox" checked={merken} onChange={(e) => setMerken(e.target.checked)} /> Antwort merken</label>}>
      <Wahl tip="Die Prüfung geht danach weiter" onClick={() => antwort(true)}>Ja, mein Auftrag zuerst</Wahl>
      <Wahl tip="Dein Auftrag beginnt, sobald dieser Prüfschritt fertig ist" onClick={() => antwort(false)}>Nein, Prüfung abwarten</Wahl>
    </Karte>
  )
}

/** Die Antwort brach ab (Verbindung, Server, Kontext): weitermachen? */
export function ContinueCard({ sessionId, message, detail }: { sessionId: string; message: string; detail?: string }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  return (
    <Karte className="weiter" titel="Der Auftrag ist nicht fertig geworden." zusatz={detail ? <>{message} <button type="button" className="lk" aria-expanded={auf} title="Was der Modell-Server wörtlich gemeldet hat" onClick={() => setAuf(!auf)}>Einzelheiten</button>{auf && <pre className="ak-roh">{detail}</pre>}</> : message} fuss="Oder schreib unten, wie es weitergehen soll.">
      <Wahl tip="Forge setzt den Auftrag mit dem gespeicherten Verlauf fort" onClick={() => void continueRun(sessionId)}>Weitermachen</Wahl>
      <Wahl onClick={() => clearContinueOffer(sessionId)}>So lassen</Wahl>
    </Karte>
  )
}

/** Plan fertig: umsetzen, aendern oder einfach stehen lassen. */
export function PlanCard({ sessionId, runId }: { sessionId: string; runId: string }): React.JSX.Element {
  const [aendern, setAendern] = useState(false)
  // Nach „Plan ändern“ rückt die Karte zusammen: der zweite Klick eines Doppelklicks läge auf „Ja, umsetzen“ und startete den Plan (darum e.detail)
  return (
    <Karte className="plan" titel={aendern ? 'Schreib unten, was am Plan anders sein soll.' : 'Der Plan steht. Soll Forge ihn umsetzen?'}>
      <Wahl tip="Forge arbeitet die Schritte der Reihe nach ab und hakt sie ab" onClick={(e) => { if (e.detail < 2) void implementPlan(sessionId) }}>Ja, umsetzen</Wahl>
      {!aendern && <Wahl tip="Schreib unten, was anders sein soll. Forge plant dann neu, ohne etwas zu ändern" onClick={() => { setAendern(true); revisePlan() }}>Plan ändern</Wahl>}
      <Wahl tip="Die Karte verschwindet, der Plan bleibt im Chat stehen" onClick={() => leavePlan(runId)}>So lassen</Wahl>
    </Karte>
  )
}
