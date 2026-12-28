// Welle 74: das Ende eines Laufs - eine Zeile, und nur, wenn etwas geaendert oder geprueft wurde oder der Lauf nicht glatt endete
// (docs/design/DESIGN.md, "Ende eines Laufs" und "Prüfen und Plaudern"). Gespraeche bekommen nichts.
import React, { useRef, useState } from 'react'
import type { RunSummary, SessionRunRecord } from '../../../../core/types'
import { cleanStrayFiles, startPruefer, useStore } from '../../state/store'
import { zeigeAnalyse } from '../../lib/seitenfenster'
import { openChanges, useRunChanges, type RunChange } from '../ChangesPanel'
import { showTrustReport } from '../PrueferCard'
import { Icon } from '../ui/Icon'
import Menu, { type MenuEntry } from '../ui/Menu'
import { Balken, Ergebnis, PlusMinus, Zahl } from '../ui/Zahl'
import { dauer } from './sicht'

type Status = RunSummary['status']
/** Ergebnis der letzten Pruefung eines Laufs, z. B. "49 Tests grün", "2 Tests rot", "Prüfung rot". */
export type Pruefung = { text: string; gut: boolean } | null

const KOPF: Partial<Record<Status, (d: string) => string>> = {
  success: (d) => (d ? `Fertig in ${d}` : 'Fertig'),
  aborted: (d) => (d ? `Abgebrochen nach ${d}` : 'Abgebrochen'),
  incomplete: (d) => (d ? `Nicht fertig geworden, nach ${d} angehalten` : 'Nicht fertig geworden'),
  error: (d) => (d ? `Mit Fehler beendet nach ${d}` : 'Mit Fehler beendet')
}

export interface EndzeileProps {
  runId: string
  sessionId: string
  pruefung?: Pruefung
  /** In diesem Chat laeuft gerade etwas: Pruefen und Zuruecknehmen warten so lange. */
  busy?: boolean
  /** Weitere Punkte im „⋯“ (Antwort kopieren, neu generieren). */
  mehr?: MenuEntry[]
  /** Gibt es nichts zu melden (reine Antwort), steht stattdessen dies da. */
  sonst?: React.ReactNode
}

export function Endzeile({ runId, sessionId, pruefung = null, busy, mehr = [], sonst = null }: EndzeileProps): React.JSX.Element {
  const run = useStore((s) => s.runs.find((r) => r.runId === runId))
  const rec = useStore((s) => s.session?.runRecords?.[runId]) as SessionRunRecord | undefined
  const telemetry = useStore((s) => s.runTelemetry[runId])
  const inKarte = useStore((s) => { const k = s.continueOffer[sessionId]; return k?.runId === runId ? k.message : undefined }) // „nicht fertig geworden“ sagt es dann schon
  const { changes, info, undone } = useRunChanges(runId)
  const status: Status | undefined = run && run.status !== 'running' && run.status !== 'queued' ? run.status : rec?.status
  const sandbox = info?.sandbox && info.sandbox.files.length > 0 ? info.sandbox : undefined
  const dateien: RunChange[] = changes.length ? changes : sandbox ? sandbox.files.map((f) => ({ path: f.path, kind: f.kind === 'created' ? 'created' as const : 'modified' as const, backedUp: false })) : []
  const plus = dateien.some((c) => c.added !== undefined) ? dateien.reduce((s, c) => s + (c.added ?? 0), 0) : rec?.added ?? 0
  const minus = dateien.some((c) => c.removed !== undefined) ? dateien.reduce((s, c) => s + (c.removed ?? 0), 0) : rec?.removed ?? 0
  const [auf, setAuf] = useState(false)
  const [menu, setMenu] = useState(false)
  const dots = useRef<HTMLButtonElement>(null)
  if (!status || status === 'running' || status === 'queued') return <>{sonst}</>
  const etwas = dateien.length > 0 || plus > 0 || minus > 0 || !!pruefung
  if (status === 'success' && !etwas) return <>{sonst}</>
  const ms = telemetry?.totalMs ?? rec?.telemetry?.totalMs ?? (run?.endedAt ? run.endedAt - run.startedAt : undefined)
  const hoechst = Math.max(1, ...dateien.map((f) => (f.added ?? 0) + (f.removed ?? 0)))
  const zurueck = undone || info?.undone === true
  const grund = status === 'error' ? run?.endMessage ?? rec?.endMessage : undefined
  return (
    <div className="laufende" role="group" aria-label="Ende des Auftrags">
      <div className="eh">
        <span>{KOPF[status]!(dauer(ms).replace(',0 ', ' '))}</span>
        {dateien.length > 0 ? (
          <button type="button" className="eg" aria-expanded={auf} onClick={() => setAuf((o) => !o)}>
            {zurueck ? <span>{dateien.length === 1 ? '1 Datei zurückgesetzt' : `${dateien.length} Dateien zurückgesetzt`}</span>
              : <><span><Zahl wert={dateien.length} merken={`e:${runId}d`} />{` ${dateien.length === 1 ? 'Datei' : 'Dateien'} geändert`}</span><PlusMinus plus={plus} minus={minus} merken={`e:${runId}`} /></>}
            <span className="cv"><Icon name="down" size={14} /></span>
          </button>
        ) : (plus > 0 || minus > 0) && <span>geändert <PlusMinus plus={plus} minus={minus} merken={`e:${runId}`} /></span>}
        {pruefung && <span className={pruefung.gut ? 'good' : 'err'}><Ergebnis text={pruefung.text} merken={`e:${runId}t`} /></span>}
        {sandbox?.state === 'open' && <button type="button" className="lk" onClick={() => openChanges(runId)}>In einer Kopie geändert, noch nicht übernommen</button>}
        <span className="eh-mehr">
          <button type="button" className="lk" onClick={() => zeigeAnalyse(runId)}>Statistik</button>
          <button type="button" className="ib ep" ref={dots} aria-label="Mehr zu diesem Auftrag" title="Mehr" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((o) => !o)}><Icon name="dots" /></button>
        </span>
      </div>
      {grund && grund !== inKarte && <div className="muted eh-grund">{grund}</div>}
      {auf && (
        <div className="efs">
          {dateien.map((f, i) => (
            <button key={f.path} type="button" className="fl" onClick={() => openChanges(runId, f.path)}>
              <span className="m" data-file-path={f.path} data-run-id={runId}>{f.path}</span>
              <PlusMinus plus={f.added ?? 0} minus={f.removed ?? 0} />
              <Balken plus={f.added ?? 0} minus={f.removed ?? 0} von={hoechst} zeile={i} />
            </button>
          ))}
        </div>
      )}
      {menu && <EndMenue runId={runId} sessionId={sessionId} anker={dots} onClose={() => setMenu(false)} busy={busy} dateien={dateien.length} kannZurueck={!!info?.canUndo} mehr={mehr} />}
    </div>
  )
}

function EndMenue({ runId, sessionId, anker, onClose, busy, dateien, kannZurueck, mehr }: { runId: string; sessionId: string; anker: React.RefObject<HTMLElement | null>; onClose: () => void; busy?: boolean; dateien: number; kannZurueck: boolean; mehr: MenuEntry[] }): React.JSX.Element {
  const phase = useStore((s) => s.pruefer[sessionId]?.phase)
  const stray = useStore((s) => s.strayFiles[runId]) ?? []
  const prueft = phase === 'laeuft' || phase === 'frage'
  const bericht = useStore((s) => (s.pruefer[sessionId]?.runId === runId ? s.pruefer[sessionId]?.report?.at : undefined))
  const entries: MenuEntry[] = [
    ...mehr, ...(mehr.length ? [{ sep: true as const }] : []),
    { id: 'pruefen', icon: 'shield', label: prueft ? 'Wird unabhängig geprüft …' : 'Unabhängig prüfen', disabled: prueft || busy,
      hint: 'Ein frisches Gespräch schreibt Tests nur aus deiner Aufgabe, ohne den Code zu sehen. Forge führt sie aus und zeigt dir das Ergebnis. Kostet einmal neu einlesen.', run: () => void startPruefer(sessionId, runId) },
    ...(bericht ? [{ id: 'bericht', icon: 'shield' as const, label: 'Vertrauensbericht zeigen', run: () => showTrustReport(sessionId, bericht) }] : []),
    ...(dateien ? [
      { id: 'ansehen', icon: 'pen' as const, label: 'Änderungen ansehen', run: () => openChanges(runId) },
      { id: 'zurueck', icon: 'back' as const, label: 'Alles zurücksetzen …', disabled: !kannZurueck || busy, hint: 'Alle Dateien dieses Auftrags auf den Stand davor zurücksetzen. Fragt vorher nach.', run: () => openChanges(runId, undefined, true) }
    ] : []),
    ...(stray.length ? [{ id: 'aufraeumen', icon: 'trash' as const, label: `${stray.length === 1 ? '1 Testprogramm' : `${stray.length} Testprogramme`} löschen`, disabled: busy, hint: `Hat der Auftrag nebenbei im Projekt angelegt:\n${stray.join('\n')}`, run: () => void cleanStrayFiles(runId) }] : [])
  ]
  return <Menu anchor={anker} label="Mehr zu diesem Auftrag" onClose={onClose} entries={entries} />
}
