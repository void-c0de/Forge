// Reiter "Änderungen" im Seitenfenster (docs/design/DESIGN.md; Vorlage: pan "Änderungen" in quelle/logik.js): Summe mit Balken, je Datei eine
// Zeile, aufgeklappt der Unterschied mit Zeilennummern; darunter Committen und Alles zurücksetzen. Zustand und Aufrufe: ../ChangesPanel.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { langsamAn } from '../../lib/takt'
import type { RunFileCompare, StepDiff } from '../../../../core/types'
import { computeHunks } from '../../../../core/diff/hunks'
import { visibleUserText } from '../../../../core/prompts/harness-display'
import { auftragOhneZitat } from '../../../../core/zitat'
import { getApi } from '../../state/api'
import { errText, toast, useStore } from '../../state/store'
import { zeigeDatei } from '../../lib/seitenfenster'
import { fetchChanges, FileHunks, GitSection, isUndone, ohneStandText, openChanges, restoreConfirmText, restoreRunFile, SandboxSection, undoRun, useChangesWish, useRunChanges, useRestored, type RunChange } from '../ChangesPanel'
import { Unterschied } from '../schritte/Sichten'
import { Icon } from '../ui/Icon'
import Menu from '../ui/Menu'
import { Balken, PlusMinus, Zahl } from '../ui/Zahl'

const uhr = (t: number): string => new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export interface Auftrag { runId: string; titel: string; at: number; aktiv: boolean; geaendert: boolean }
/** Auftraege dieses Chats, neueste zuerst: laufende und seit dem Start beendete, dazu frueher gespeicherte mit geaenderten Zeilen. */
export function useAuftraege(): Auftrag[] {
  const runs = useStore((s) => s.runs)
  const session = useStore((s) => s.session)
  return useMemo(() => {
    const sid = session?.id
    const m = new Map<string, Auftrag>()
    const titel = new Map<string, string>()
    for (const x of session?.messages ?? []) if (x.role === 'user' && x.runId) titel.set(x.runId, auftragOhneZitat(visibleUserText(x.content), x.zitate).replace(/\s+/g, ' ').trim().slice(0, 80))
    for (const [id, r] of Object.entries(session?.runRecords ?? {})) if (titel.has(id)) m.set(id, { runId: id, titel: titel.get(id)!, at: r.endedAt, aktiv: false, geaendert: r.added + r.removed > 0 })
    for (const r of runs) if (r.sessionId === sid) m.set(r.runId, { runId: r.runId, titel: r.title, at: r.startedAt, aktiv: r.status === 'running' || r.status === 'queued', geaendert: m.get(r.runId)?.geaendert ?? false })
    return [...m.values()].sort((a, b) => b.at - a.at)
  }, [runs, session])
}

export default function Aenderungen(): React.JSX.Element {
  const auftraege = useAuftraege()
  const wunsch = useChangesWish()
  const imChat = wunsch.runId && auftraege.some((a) => a.runId === wunsch.runId) ? wunsch.runId : null
  // Ohne Wunsch: der laufende bzw. der juengste Auftrag, der etwas geaendert hat
  const runId = imChat ?? (auftraege.find((a) => a.aktiv) ?? auftraege.find((a) => a.geaendert) ?? auftraege[0])?.runId ?? null
  const a = auftraege.find((x) => x.runId === runId)
  // Waehrend des Laufs waechst die Liste mit (die Sicherungen entstehen nach und nach)
  useEffect(() => {
    if (!runId || !a?.aktiv) return
    return langsamAn(() => void fetchChanges(runId), 2500)
  }, [runId, a?.aktiv])
  if (!runId || !a) return <div className="panel-body aend"><p className="leer">Noch nichts geändert. Sobald Forge in diesem Chat eine Datei anlegt oder ändert, steht sie hier.</p></div>
  return <Inhalt key={runId} a={a} auftraege={auftraege} datei={wunsch.path} fragen={wunsch.confirm === true && imChat === runId} nr={wunsch.nr} />
}

function Inhalt({ a, auftraege, datei, fragen, nr }: { a: Auftrag; auftraege: Auftrag[]; datei?: string; fragen: boolean; nr: number }): React.JSX.Element {
  const { runId, aktiv } = a
  const rc = useRunChanges(runId)
  const { info } = rc
  const zurueck = rc.undone || isUndone(info)
  const einzeln = useRestored(runId)
  const zeilen: { c: RunChange; zurueck: boolean }[] = [
    ...rc.changes.map((c) => ({ c, zurueck: zurueck && !c.conflict })),
    ...(zurueck ? [] : einzeln.filter((x) => !rc.changes.some((c) => c.path === x.path)).map((c) => ({ c, zurueck: true })))
  ]
  const plus = rc.changes.reduce((s, c) => s + (c.added ?? 0), 0)
  const minus = rc.changes.reduce((s, c) => s + (c.removed ?? 0), 0)
  const [frage, setFrage] = useState(fragen)
  const zurueckZu = useRef(false)
  const [git, setGit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [wahl, setWahl] = useState(false)
  const wahlRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (fragen) setFrage(true) }, [fragen, nr])
  const konflikte = rc.changes.filter((c) => c.conflict)
  const machbar = rc.changes.filter((c) => c.backedUp && !c.conflict)
  const alles = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await undoRun(runId, rc.changes)
      const n = (r.changes.length || rc.changes.length) - r.changes.filter((c) => c.conflict).length
      toast(`${n === 1 ? '1 Datei' : `${n} Dateien`} zurückgesetzt.`, 'success')
    } catch (e) { toast(`Zurücksetzen fehlgeschlagen: ${errText(e)}`, 'error') } finally { setBusy(false); setFrage(false) }
  }
  const mitAenderung = auftraege.filter((x) => x.geaendert || x.aktiv || x.runId === runId)
  const ohneSicherung = rc.changes.some((c) => !c.backedUp)
  const gitDa = !!info?.git?.after && info.git.files.length > 0
  return (
    <div className="panel-body aend">
      {mitAenderung.length > 1 && (
        <button type="button" className="rolle auftrag" ref={wahlRef} aria-haspopup="menu" aria-expanded={wahl} title="Welcher Auftrag dieses Chats" onClick={() => setWahl((o) => !o)}>
          <span>{a.titel}</span><Icon name="down" size={13} />
        </button>
      )}
      {wahl && <Menu anchor={wahlRef} label="Auftrag" onClose={() => setWahl(false)} entries={mitAenderung.map((x) => ({ id: x.runId, label: x.titel || 'Auftrag', desc: x.aktiv ? 'läuft' : uhr(x.at), checked: x.runId === runId, run: () => openChanges(x.runId) }))} />}
      <h3>{zurueck ? `${zeilen.length === 1 ? '1 Datei' : `${zeilen.length} Dateien`} zurückgesetzt` : <><Zahl wert={rc.changes.length} merken={`a:${runId}n`} />{` ${rc.changes.length === 1 ? 'Datei' : 'Dateien'} `}<PlusMinus plus={plus} minus={minus} merken={`a:${runId}`} /></>}</h3>
      {!zurueck && plus + minus > 0 && <Balken plus={plus} minus={minus} von={plus + minus} className="ges" />}
      {zeilen.length === 0 && <p className="leer">{aktiv ? 'Der Auftrag läuft, bisher ist keine Datei geändert.' : info?.sandbox ? 'In deinem Projekt ist nichts geändert.' : 'Dieser Auftrag hat keine Datei geändert.'}</p>}
      {zeilen.map(({ c, zurueck: z }) => <Datei key={c.path} runId={runId} c={c} zurueck={z} fest={aktiv || zurueck} offenNr={datei === c.path ? nr : 0} />)}
      {konflikte.length > 0 && !zurueck && <p className="hinw">{konflikte.length === 1 ? 'Eine Datei wurde' : `${konflikte.length} Dateien wurden`} nach diesem Auftrag noch einmal geändert. „Alles zurücksetzen“ lässt sie, wie sie sind.</p>}
      {ohneSicherung && !zurueck && <p className="hinw">Für eine Datei „ohne Sicherung“ gibt es keinen früheren Stand, sie bleibt unverändert.</p>}
      {rc.changes.length > 0 && !zurueck && !frage && (
        <div className="acts">
          {gitDa && !info!.git!.committed && !info!.git!.ablage && <button type="button" className="bt" aria-expanded={git} disabled={aktiv} title={aktiv ? 'Geht, sobald der Auftrag fertig ist' : 'Nur die Dateien dieses Auftrags, nur auf diesem PC'} onClick={() => setGit((o) => !o)}>Committen</button>}
          <button type="button" className="bt" ref={fokusZurueck(zurueckZu)} disabled={busy || aktiv || !info?.canUndo} title={aktiv ? 'Geht, sobald der Auftrag fertig ist' : info?.canUndo ? 'Fragt vorher nach' : 'Es gibt keinen früheren Stand, zu dem Forge zurück könnte'} onClick={() => setFrage(true)}>Alles zurücksetzen</button>
        </div>
      )}
      {frage && !zurueck && (
        <Rueckfrage label="Zurücksetzen bestätigen" ja="Zurücksetzen" busy={busy} gesperrt={!machbar.length || !info?.canUndo} onJa={() => void alles()} onZu={() => { zurueckZu.current = true; setFrage(false) }}>
          {machbar.length === 1 ? 'Die Datei' : `Alle ${machbar.length} Dateien`} auf den Stand vor diesem Auftrag zurücksetzen?{machbar.some((c) => c.kind === 'created') && ' Neu angelegte Dateien werden gelöscht.'}{' '}Was Befehle geändert haben, bleibt. Das lässt sich nicht umkehren.
        </Rueckfrage>
      )}
      {/* Welle 91: Ordner ohne eigenes git - der Abschnitt steht immer da (auch wenn nur ein Befehl etwas geändert hat), und fehlt der Stand, sagt eine Zeile warum */}
      {info?.ohneStand && <p className="hinw">{ohneStandText(info.ohneStand, info.ohneStandNeuAb)}</p>}
      {info?.git && (info.git.ablage || git || info.git.committed || info.git.undone) && <GitSection runId={runId} git={info.git} active={aktiv} />}
      {info?.sandbox && <SandboxSection runId={runId} box={info.sandbox} active={aktiv} />}
    </div>
  )
}

/** Der Knopf hinter der Rueckfrage ist waehrend der Frage weg; abgebrochen bekommt er den Fokus wieder, sobald er zurueck ist. */
const fokusZurueck = (soll: React.RefObject<boolean>) => (b: HTMLButtonElement | null): void => { if (b && soll.current) { soll.current = false; b.focus() } }
/** Rueckfrage an Ort und Stelle: Der Fokus steht auf „Abbrechen“ (Enter allein setzt nie etwas zurueck), Esc bricht ab. */
function Rueckfrage({ label, ja, busy, gesperrt, onJa, onZu, children }: { label: string; ja: string; busy: boolean; gesperrt?: boolean; onJa: () => void; onZu: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="frage-weg" role="alertdialog" aria-label={label} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); e.stopPropagation(); onZu() } }}>
      <p>{children}</p>
      <div className="acts"><button type="button" className="bt weg" disabled={busy || gesperrt} onClick={onJa}>{busy ? 'Setzt zurück …' : ja}</button><button type="button" className="bt" autoFocus disabled={busy} onClick={onZu}>Abbrechen</button></div>
    </div>
  )
}

/** Eine Datei: Zeile mit +/−, aufgeklappt der Unterschied und "Datei zurücksetzen". */
export function Datei({ runId, c, zurueck, fest, offenNr = 0, offen }: { runId: string; c: RunChange; zurueck: boolean; fest: boolean; offenNr?: number; offen?: boolean }): React.JSX.Element {
  const [auf, setAuf] = useState(offen === true || offenNr > 0)
  const [cmp, setCmp] = useState<RunFileCompare | null>(null)
  const [fehler, setFehler] = useState('')
  const [frage, setFrage] = useState(false)
  const zurueckZu = useRef(false)
  const [stellen, setStellen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (offenNr > 0) { setAuf(true); ref.current?.scrollIntoView?.({ block: 'nearest' }) } }, [offenNr])
  const laden = async (): Promise<RunFileCompare | null> => {
    try {
      const f = getApi().changes.fileCompare
      if (!f) throw new Error('Diese Version kennt den Vergleich noch nicht.')
      const r = await f({ runId, path: c.path })
      setCmp(r); setFehler('')
      return r
    } catch (e) { setFehler(errText(e)); return null }
  }
  // neu laden, wenn sich die Datei waehrend des Laufs weiter aendert
  useEffect(() => { if (auf) void laden() }, [auf, c.added, c.removed, c.path, zurueck]) // eslint-disable-line react-hooks/exhaustive-deps
  const diff = useMemo(() => (cmp && !cmp.unavailable ? alsDiff(cmp) : null), [cmp])
  const konflikt = cmp?.conflict ?? c.conflict === true
  const ruecksetzen = async (): Promise<void> => {
    setBusy(true)
    try {
      await restoreRunFile(runId, c, konflikt)
      toast(c.kind === 'created' ? `${c.path} gelöscht.` : `${c.path} zurückgesetzt.`, 'success')
      setAuf(false)
    } catch (e) { toast(`Zurücksetzen fehlgeschlagen: ${errText(e)}`, 'error') } finally { setBusy(false); setFrage(false) }
  }
  const darf = !zurueck && !fest && c.backedUp
  return (
    <div className="file" ref={ref}>
      <button type="button" aria-expanded={auf} onClick={() => setAuf((o) => !o)}>
        <Icon name="down" />
        <span className="n" data-file-path={c.path} data-run-id={runId}>{c.path}</span>
        {zurueck ? <span className="dim">zurückgesetzt</span> : <>
          {!c.backedUp && <span className="dim" title="Zum Beispiel zu groß: Für diese Datei gibt es keinen früheren Stand">ohne Sicherung</span>}
          {c.conflict && <span className="dim" title="Nach diesem Auftrag noch einmal geändert, von einem anderen Auftrag oder von Hand">seitdem geändert</span>}
          <PlusMinus plus={c.added ?? 0} minus={c.removed ?? 0} merken={`a:${runId}:${c.path}`} />
        </>}
      </button>
      {auf && (
        <div className="file-in">
          {fehler && <p className="hinw">{fehler}</p>}
          {!fehler && !cmp && <p className="hinw">Lädt …</p>}
          {cmp?.unavailable && <p className="hinw">{cmp.unavailable}</p>}
          {!stellen && diff && (diff.lines.length ? <Unterschied diff={diff} /> : <p className="hinw">Kein Unterschied mehr zum Stand vor diesem Auftrag.</p>)}
          {stellen && <FileHunks runId={runId} path={c.path} />}
          {cmp && !frage && (
            <div className="acts">
              {cmp.exists && <button type="button" className="sbtn" onClick={() => zeigeDatei(c.path)}>Datei öffnen</button>}
              {darf && <button type="button" className="sbtn" ref={fokusZurueck(zurueckZu)} disabled={busy} onClick={() => { void laden().then(() => setFrage(true)) }}>{c.kind === 'created' ? 'Datei löschen' : 'Datei zurücksetzen'}</button>}
              {darf && c.kind === 'modified' && !c.conflict && (diff?.lines.length ?? 0) > 0 && <button type="button" className="sbtn" aria-pressed={stellen} title="Einzelne Stellen behalten oder verwerfen" onClick={() => { setStellen((o) => !o); if (stellen) void laden() }}>{stellen ? 'Ganzen Unterschied zeigen' : 'Stellen auswählen'}</button>}
            </div>
          )}
          {frage && (
            <Rueckfrage label={`Zurücksetzen von ${c.path} bestätigen`} ja={c.kind === 'created' ? 'Löschen' : 'Zurücksetzen'} busy={busy} onJa={() => void ruecksetzen()} onZu={() => { zurueckZu.current = true; setFrage(false) }}>
              {restoreConfirmText({ ...c, conflict: konflikt })}
            </Rueckfrage>
          )}
        </div>
      )}
    </div>
  )
}

/** Vergleich (vorher/jetzt) als Unterschied mit zwei Zeilen Umgebung. */
export function alsDiff(cmp: Pick<RunFileCompare, 'path' | 'kind' | 'before' | 'after' | 'truncated'>): StepDiff {
  const h = computeHunks(cmp.before, cmp.after, 2)
  return {
    path: cmp.path, kind: cmp.kind, added: h.reduce((s, x) => s + x.added, 0), removed: h.reduce((s, x) => s + x.removed, 0),
    lines: h.flatMap((x, i) => [...(i ? [{ k: '…' as const, t: '' }] : []), ...x.lines.map((l) => ({ k: l.kind, t: l.text, n: l.kind === '-' ? l.oldNo : l.newNo }))])
  }
}
