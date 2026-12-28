// Blatt-Knopf im Chat: hohes Fenster mit Vorschau (die echte Seite, bedienbar: blatt/Vorschau.tsx), Aenderungen und Dateien.
import { useCallback, useEffect, useState } from 'react'
import type { ChatFolders, TreeEntry } from '../../../src/core/ordner-types'
import type { RunFileDiff } from '../../../src/core/types'
import { PlusMinus } from '../../../src/renderer/src/components/ui/Zahl'
import { highlightFile } from '../../../src/renderer/src/lib/markdown'
import { Icon } from '../components/Icon'
import { Zitierbar } from '../components/Zitierbar'
import { basename } from '../lib/format'
import type { Notiz } from '../lib/stuecke'
import type { RunChanges } from '../lib/types'
import { gitCommit, gitUndo, loadChanges, sandboxAktion, undoRun, useStore } from '../state/store'
import { baum, dateiDiff, dateiLesen, klartext, ordnerVon } from '../state/taten'
import { fenster, fensterZu, uiStand, weiter, type Seite } from '../state/ui'
import { Gruppe, Knopf, Teiler, Warten } from '../ui/Teile'
import { kopiere } from '../ui/Text'
import { Code } from './Schritte'
import { Vorschau } from './Vorschau'

const auf = (s: Seite): void => { if (uiStand().seiten.length) weiter(s); else fenster(s) }
/** Etwas vom PC holen: laedt, Fehler in Klartext, neu laden. */
function useHolen<T>(f: (() => Promise<T>) | null, abh: unknown[]): { d: T | null; fehler: string; neu: () => void } {
  const [d, setD] = useState<T | null>(null)
  const [fehler, setF] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => { let an = true; if (!f) return; setF(''); f().then((x) => { if (an) setD(x) }, (e) => { if (an) setF(klartext(e)) }); return () => { an = false } }, [...abh, n]) // eslint-disable-line react-hooks/exhaustive-deps
  return { d, fehler, neu: useCallback(() => { setD(null); setN((x) => x + 1) }, []) }
}

export type Reiter = 'vorschau' | 'aenderungen' | 'dateien'
let zuletzt: Reiter = 'vorschau'
const NAMEN = [['vorschau', 'Vorschau'], ['aenderungen', 'Änderungen'], ['dateien', 'Dateien']] as const
/** stelle = Notiz auf der Webseite: die Vorschau zeigt dorthin. */
export function blattFenster(r?: Reiter, name = 'Projekt', runId?: string, stelle?: Notiz): void { if (r) zuletzt = r; auf({ name, voll: true, inhalt: <Blatt runId={runId} stelle={stelle} /> }) }
function Blatt({ runId, stelle }: { runId?: string; stelle?: Notiz }): React.JSX.Element {
  const [r, setR] = useState<Reiter>(zuletzt)
  const id = useStore((s) => s.session?.id)
  return (
    <>
      <Teiler name="Ansicht" punkte={NAMEN} wert={r} onWahl={(x) => { zuletzt = x; setR(x) }} />
      {!id ? null : r === 'vorschau' ? <Vorschau id={id} stelle={stelle} /> : r === 'aenderungen' ? <Aenderungen runId={runId} /> : <Dateien id={id} />}
    </>
  )
}

// ---- Aenderungen eines Auftrags ------------------------------------------------------------------------------------------------------------
function useLetzterLauf(): string | null {
  return useStore((s) => {
    const sid = s.session?.id
    if (s.activeRunId) return s.activeRunId
    const r = s.runs.filter((x) => x.sessionId === sid).sort((a, b) => b.startedAt - a.startedAt)[0]?.runId
    if (r) return r
    const m = [...(s.session?.messages ?? [])].reverse().find((x) => x.role === 'user' && x.runId && !x.hidden)
    return m?.runId ?? null
  })
}
function Aenderungen({ runId }: { runId?: string }): React.JSX.Element {
  const letzter = useLetzterLauf()
  const lauf = runId ?? letzter
  const { d, fehler } = useHolen(lauf ? () => loadChanges(lauf) : null, [lauf])
  const [neu, setNeu] = useState<RunChanges | null>(null)
  const [frage, setFrage] = useState<null | 'undo' | 'commit' | 'gitundo' | 'verwerfen'>(null)
  const [text, setText] = useState('')
  const [laeuft, setL] = useState(false)
  if (!lauf) return <p className="leer">In diesem Chat hat Forge noch nichts geändert.</p>
  if (fehler) return <p className="leer">{fehler}</p>
  const r = neu ?? d
  if (!r) return <Warten text="Holt die Änderungen" />
  const g = r.git
  const kopie = r.sandbox && r.sandbox.state === 'open' ? r.sandbox : null
  const tue = (f: () => Promise<RunChanges | null>): void => { setL(true); void f().then((x) => { if (x) setNeu(x) }).finally(() => { setL(false); setFrage(null) }) }
  const FRAGE = {
    undo: ['Alles zurücknehmen?', 'Die Dateien werden aus den Sicherungen wiederhergestellt, neu angelegte werden gelöscht.', 'Zurücknehmen', () => undoRun(lauf)],
    commit: ['Einchecken?', 'Legt am PC einen Commit mit den Dateien dieses Auftrags an. Es wird nichts hochgeladen.', 'Einchecken', () => gitCommit(lauf, (text || g?.suggestion || '').trim())],
    gitundo: ['Über git zurücksetzen?', 'Setzt die Dateien auf den Stand vor dem Auftrag, auch das, was Befehle geändert haben.', 'Zurücksetzen', () => gitUndo(lauf)],
    verwerfen: ['Kopie verwerfen?', 'Dein Ordner bleibt, wie er ist. Die Änderungen aus der Kopie sind dann weg.', 'Verwerfen', () => sandboxAktion(lauf, 'verwerfen')]
  } as const
  return (
    <>
      {r.changes.length === 0 ? <p className="leer">{r.undone ? 'Dieser Auftrag wurde zurückgenommen.' : 'Dieser Auftrag hat keine Dateien geändert.'}</p> : (
        <>
          {r.undone && <div className="h3">Zurückgenommen</div>}
          <Gruppe>{r.changes.map((c) => (
            <button key={c.path} type="button" onClick={() => unterschiedFenster(lauf, c.path)}>
              <span className="t m umbruch">{c.path}{c.conflict && <small>Seitdem noch einmal geändert, bleibt beim Zurücknehmen unberührt</small>}</span><PlusMinus plus={c.added ?? 0} minus={c.removed ?? 0} />
            </button>))}</Gruppe>
        </>
      )}
      {kopie && <p className="note">Forge hat in einer Kopie gearbeitet. Dein Ordner ändert sich erst, wenn du übernimmst.</p>}
      {g?.committed && <p className="note">Eingecheckt als <code>{g.committed.slice(0, 8)}</code>, nur auf deinem PC.</p>}
      {frage === 'commit' && <textarea className="feld kbd" rows={3} aria-label="Text zum Einchecken" value={text || g?.suggestion || ''} onChange={(e) => setText(e.target.value)} />}
      {frage ? (
        <><p className="p">{FRAGE[frage][1]}</p><div className="acts"><Knopf haupt text={laeuft ? 'Moment …' : FRAGE[frage][2]} aus={laeuft} onClick={() => tue(FRAGE[frage][3])} /><Knopf text="Abbrechen" aus={laeuft} onClick={() => setFrage(null)} /></div></>
      ) : (
        <div className="acts">
          {kopie && <><Knopf haupt text="Übernehmen" aus={laeuft} onClick={() => tue(() => sandboxAktion(lauf, 'uebernehmen'))} /><Knopf text="Verwerfen" onClick={() => setFrage('verwerfen')} /></>}
          {!kopie && r.canUndo && <Knopf text="Alles zurücknehmen" onClick={() => setFrage('undo')} />}
          {g?.suggestion && !g.committed && !g.undone && <Knopf text="Einchecken" onClick={() => setFrage('commit')} />}
          {g?.after && !g.undone && !g.committed && <Knopf text="Über git zurücksetzen" onClick={() => setFrage('gitundo')} />}
        </div>
      )}
    </>
  )
}
export const unterschiedFenster = (runId: string, path: string): void => auf({ name: basename(path), titel: <span className="m">{basename(path)}</span>, inhalt: <DateiDiff runId={runId} path={path} /> })
function DateiDiff({ runId, path }: { runId: string; path: string }): React.JSX.Element {
  const { d, fehler } = useHolen<RunFileDiff>(() => dateiDiff(runId, path), [runId, path])
  if (fehler) return <p className="leer">{fehler}</p>
  if (!d) return <Warten text="Holt den Unterschied" />
  const z = (d.hunks ?? []).flatMap((h, i) => [...(i ? [{ t: '…', k: 'g' }] : []), ...h.lines.map((l) => ({ t: `${l.kind} ${l.text}`, k: l.kind === '+' ? 'a' : l.kind === '-' ? 'd' : '' }))])
  return (
    <>
      {d.unavailable && <p className="note">{d.unavailable}</p>}
      {z.length > 0 ? <Zitierbar art="aenderung" name={path} lauf={runId}><Code zeilen={z.map((x) => x.t)} klassen={z.map((x) => x.k || undefined)} /></Zitierbar> : !d.unavailable && <p className="leer">Die Datei ist wieder wie vor dem Auftrag.</p>}
      <div className="acts"><Knopf text="Ganze Datei" onClick={() => dateiFenster(path)} /></div>
    </>
  )
}

// ---- Dateien -------------------------------------------------------------------------------------------------------------------------------
function Dateien({ id }: { id: string }): React.JSX.Element {
  const o = useHolen<ChatFolders>(() => ordnerVon(id), [id])
  if (o.fehler) return <p className="leer">{o.fehler}</p>
  if (!o.d) return <Warten text="Holt die Ordner" />
  if (o.d.folders.length === 1) return <Ebene id={id} ordner={0} dir="" name="" />
  return <Gruppe>{o.d.folders.map((f, i) => <button key={f.path} type="button" onClick={() => weiter({ name: f.name, voll: true, inhalt: <Ebene id={id} ordner={i} dir="" name={f.name} /> })}><Icon name={f.access === 'lesen' ? 'lock' : 'folder'} /><span className="t">{f.name}<small className="umbruch">{f.main ? 'Hauptordner' : f.access === 'lesen' ? 'nur lesen' : 'darf ändern'} · {f.path}</small></span><Icon name="right" className="cv" /></button>)}</Gruppe>
}
function Ebene({ id, ordner, dir, name }: { id: string; ordner: number; dir: string; name: string }): React.JSX.Element {
  const { d, fehler } = useHolen(() => baum(id, ordner, dir), [id, ordner, dir])
  if (fehler) return <p className="leer">{fehler}</p>
  if (!d) return <Warten text="Holt die Dateien" />
  if (d.error || d.missing) return <p className="leer">{d.error ?? 'Der Ordner ist gerade nicht erreichbar.'}</p>
  if (!d.entries.length) return <p className="leer">Hier ist noch nichts.</p>
  const pfad = (e: TreeEntry): string => (dir ? `${dir}/${e.name}` : e.name)
  return (
    <>
      <Gruppe>{d.entries.map((e) => <button key={e.name} type="button" onClick={() => (e.dir ? weiter({ name: e.name, voll: true, inhalt: <Ebene id={id} ordner={ordner} dir={pfad(e)} name={name} /> }) : dateiFenster(name ? `${name}/${pfad(e)}` : pfad(e)))}><Icon name={e.dir ? 'folder' : 'file'} /><span className="t cut">{e.name}</span>{e.dir && <Icon name="right" className="cv" />}</button>)}</Gruppe>
      {d.total > d.entries.length && <p className="note">{d.total - d.entries.length} weitere sind nicht gezeigt.</p>}
    </>
  )
}
export function dateiFenster(pfad: string): void { const p = pfad.replace(/:\d+(?::\d+)?$/, ''); auf({ name: basename(p), titel: <span className="m">{basename(p)}</span>, voll: true, inhalt: <DateiInhalt pfad={p} /> }) }
function DateiInhalt({ pfad }: { pfad: string }): React.JSX.Element {
  const id = useStore((s) => s.session?.id)
  const { d, fehler } = useHolen(id ? () => dateiLesen(id, pfad) as Promise<{ path: string; content: string; language: string }> : null, [id, pfad])
  if (fehler) return <><p className="note m umbruch">{pfad}</p><p className="leer">{fehler}</p></>
  if (!d) return <Warten text="Holt die Datei" />
  const kurz = d.content.length > 120_000 ? d.content.slice(0, 120_000) : d.content
  return (
    <>
      <p className="note m umbruch">{d.path}</p>
      <Zitierbar art="datei" name={pfad}><pre className="co quer datei" dangerouslySetInnerHTML={{ __html: highlightFile(kurz, d.path, d.language) }} /></Zitierbar>
      {kurz.length < d.content.length && <p className="note">Nur der Anfang der Datei.</p>}
      <div className="acts"><Knopf text="Kopieren" onClick={() => kopiere(d.content)} /><Knopf text="Schließen" onClick={fensterZu} /></div>
    </>
  )
}
