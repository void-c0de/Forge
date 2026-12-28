// Fenster zu einer Schrittgruppe: Liste mit duenner Linie zwischen den Symbolen, Antippen schiebt den Inhalt des Schritts herein. Laeuft der
// Block noch, waechst die Liste mit; unten "In den Hintergrund" und "Anhalten". Aufgeklappt gibt es immer lesbaren Inhalt (Sichten des PCs).
import { useState } from 'react'
import { beschreibe, dauer, lesbar, type Sicht } from '../../../src/renderer/src/components/schritte/sicht'
import type { StepDiff } from '../../../src/core/types'
import { useSekunden } from '../../../src/renderer/src/lib/takt'
import { marksSummary } from '../../../src/renderer/src/lib/waitphases'
import { visibleControls } from '../lib/exact'
import { Icon } from '../components/Icon'
import { antwortZu, gruppenSatz, schrittErgebnis, type Schritt } from '../lib/stuecke'
import { AUSGABE, useLiveRunde } from '../state/laufend'
import { abortRun, getState, useStore } from '../state/store'
import { bgSchritt, bgVerschieben, schrittAbbrechen } from '../state/taten'
import { fenster, fensterZu, weiter } from '../state/ui'
import { geradeVon, verlaufVon } from '../state/verlauf'
import { PlusMinus } from '../../../src/renderer/src/components/ui/Zahl'
import { BilderGross } from '../ui/Bilder'
import { Zitierbar } from '../components/Zitierbar'
import { Knopf, Punkte, Satz } from '../ui/Teile'
import { kopiere, LiveText, Text } from '../ui/Text'
import { dateiFenster } from './Datei'
import { pruefbefehlFenster } from './Pruefbefehl'
import { punktFenster } from './Punkt'

const schritteVon = (key: string) => (s: Parameters<typeof verlaufVon>[0]): Schritt[] | null => { const g = verlaufVon(s).find((x) => x.key === key); return g?.art === 'gruppe' ? g.schritte : null }

/** key null = die Gruppe entsteht gerade erst (noch kein fertiger Schritt). */
export function schritteFenster(key: string | null, live: boolean): void { fenster({ name: 'Schritte', titel: <Titelzeile k={key} live={live} />, inhalt: <Liste k={key} live={live} /> }) }

/** Laeuft diese Gruppe noch? Nur die letzte kann es. */
function useLive(k: string | null, live: boolean): ReturnType<typeof geradeVon> {
  return useStore((s) => { if (!live) return null; const v = verlaufVon(s); const letzte = v[v.length - 1]; return !k || letzte?.key === k ? geradeVon(s) : null })
}
function useGruppe(k: string | null, live: boolean): Schritt[] {
  const g = useStore((s) => { if (k) return schritteVon(k)(s); if (!live) return null; const v = verlaufVon(s); const l = v[v.length - 1]; return l?.art === 'gruppe' ? l.schritte : null })
  return g ?? NICHTS
}
const NICHTS: Schritt[] = []
function Titelzeile({ k, live }: { k: string | null; live: boolean }): React.JSX.Element {
  const g = useGruppe(k, live)
  const l = useLive(k, live)
  return <>{l ? `${g.length} ${g.length === 1 ? 'Schritt' : 'Schritte'}, läuft noch` : g.length ? <Satz text={gruppenSatz(g).text} /> : 'Schritte'}</>
}
function Liste({ k, live }: { k: string | null; live: boolean }): React.JSX.Element {
  const g = useGruppe(k, live)
  const l = useLive(k, live)
  const runId = useStore((s) => s.activeRunId)
  const phasen = useStore((s) => s.waitMarks)
  const antwort = useStore((s) => (k && !l ? antwortZu(verlaufVon(s), k)?.text ?? null : null))
  return (
    <>
      {g.map((s) => <Zeile key={s.key} s={s} />)}
      {l && (
        <button type="button" className="st" disabled={!l.call && !l.roh && l.text !== 'Denkt nach'} onClick={() => weiter({ name: 'Läuft gerade', titel: <Satz text={l.text} />, inhalt: l.call ? <Zitierbar art="schritt" name={schrittName({ satz: l.text })} n={zeitVon('', l.call.id)}><LiveSchritt call={l.call.id} name={l.call.name} befehl={String(l.call.arguments?.['command'] ?? l.call.arguments?.['target'] ?? '')} /></Zitierbar> : l.roh ? <LiveRoh /> : <LiveGedanke /> })}>
          <Punkte /><span className="t"><Satz text={l.text} /></span><span className="e">{(l.call || l.roh || l.text === 'Denkt nach') && <Icon name="right" />}</span>
        </button>
      )}
      {l && phasen.length > 0 && <p className="note">Gewartet: {marksSummary(phasen)}</p>}
      {l && runId && <div className="acts"><Knopf text="In den Hintergrund" onClick={() => { fensterZu(); void bgVerschieben(runId) }} /><Knopf text="Anhalten" onClick={() => { fensterZu(); void abortRun() }} /></div>}
      {antwort && <div className="acts"><Knopf text="Antwort kopieren" onClick={() => kopiere(antwort)} /></div>}
    </>
  )
}
function Zeile({ s }: { s: Schritt }): React.JSX.Element {
  const e = schrittErgebnis(s)
  const pm = /^\+(\d+)(?: ?[−-](\d+))?$/.exec(e.text)
  const d = s.ms && s.ms >= 1000 && s.call && !/Sek|Min/.test(e.text) ? `${e.text ? ', ' : ''}${dauer(s.ms)}` : ''
  return (
    <button type="button" className="st" onClick={() => schrittFenster(s)}>
      <Icon name={s.symbol} />
      <span><span className="t"><Satz text={s.satz} /></span>{pm ? <span className="n"><PlusMinus plus={Number(pm[1])} minus={Number(pm[2] ?? 0)} /></span> : (e.text || d) && <span className="n">{e.text}{d}</span>}</span>
      <span className="e">{s.schlecht && <Icon name="warn" className="w" />}<Icon name="right" /></span>
    </button>
  )
}
/** Name eines Schritts in einem Zitat („Aus dem Schritt …“). */
export const schrittName = (s: Pick<Schritt, 'satz'>): string => s.satz.replace(/`/g, '').slice(0, 200)
/** Zeitstempel der Nachricht, zu der ein Schritt gehoert (r<Nummer> = Gedanke, sonst der Aufruf). */
function zeitVon(key: string, call?: string): number | undefined {
  const m = getState().session?.messages ?? []
  return (call ? m.find((x) => x.toolCalls?.some((c) => c.id === call)) : m[Number(/^r(\d+)$/.exec(key)?.[1] ?? -1)])?.createdAt
}
export function schrittFenster(s: Schritt): void {
  if (s.pruefbefehl) { pruefbefehlFenster(getState().session?.cwd ?? '', s.pruefbefehl); return }
  if (s.art === 'gemerkt' && s.refs?.[0]) { punktFenster(s.refs[0].id, s.refs[0].title, true); return }
  weiter({ name: s.satz.replace(/`/g, ''), titel: <Satz text={s.satz} />, inhalt: <Zitierbar art={s.art === 'denken' ? 'gedanke' : 'schritt'} {...(s.art === 'denken' ? {} : { name: schrittName(s) })} n={zeitVon(s.key, s.call?.id)}><SchrittInhalt s={s} /></Zitierbar> })
}

function LiveGedanke(): React.JSX.Element {
  const id = useStore((s) => s.activeRunId)
  const da = useStore((s) => !!s.liveReasoning)
  const runde = useLiveRunde()
  return id && da ? <Zitierbar art="gedanke"><LiveText key={runde} runId={id} kanal="reasoning" art="klar" className="gedanke" /></Zitierbar> : <p className="leer">Gerade kein Gedanke zu sehen.</p>
}
/** Das Modell schreibt den Befehl gerade noch: Zeile fuer Zeile, mit Umbruechen. */
function LiveRoh(): React.JSX.Element {
  const roh = useStore((s) => s.liveStep?.path ?? '')
  return roh ? <Code zeilen={roh.split('\n')} /> : <p className="note">Fertig geschrieben, läuft jetzt.</p>
}
function LiveSchritt({ call, name, befehl }: { call: string; name: string; befehl: string }): React.JSX.Element {
  const runId = useStore((s) => s.activeRunId)
  const seit = useStore((s) => s.toolMeta[call]?.at)
  const laeuft = useStore((s) => s.toolMeta[call]?.status === 'running')
  useSekunden(laeuft)
  const mitAusgabe = name === 'run_command' || name === 'verify'
  return (
    <>
      {befehl && <><div className="h3">Befehl</div><Code zeilen={befehl.split('\n')} /></>}
      <div className="h3">{laeuft ? `Läuft${seit ? ` seit ${dauer(Math.max(1000, Math.floor((Date.now() - seit) / 1000) * 1000))}` : ''}` : 'Fertig'}</div>
      {mitAusgabe && <div className="co quer"><LiveText runId={AUSGABE} kanal={call} art="klar" className="aus" /></div>}
      {laeuft && runId && (
        <div className="acts">
          {mitAusgabe && <Knopf text="In den Hintergrund" onClick={() => { fensterZu(); void bgSchritt(runId, call) }} />}
          <Knopf text="Schritt abbrechen" onClick={() => void schrittAbbrechen(runId, call)} />
        </div>
      )}
    </>
  )
}

// ---- Inhalt eines Schritts ---------------------------------------------------------------------------------------------------------------
const KURZ = 60
export function Code({ zeilen, von, klassen }: { zeilen: string[]; von?: number; klassen?: (string | undefined)[] }): React.JSX.Element {
  const [alles, setAlles] = useState(false)
  const kurz = !alles && zeilen.length > KURZ + 10
  return (
    <>
      <div className="co quer">{(kurz ? zeilen.slice(0, KURZ) : zeilen).map((z, i) => <div key={i} className={klassen?.[i]}>{von !== undefined && <u data-kein-text>{von + i}</u>}{visibleControls(z) || ' '}</div>)}</div>
      {kurz && <div className="acts"><Knopf text={`Alles zeigen (${zeilen.length - KURZ} weitere Zeilen)`} onClick={() => setAlles(true)} /></div>}
    </>
  )
}
export function Unterschied({ d, mitName }: { d: StepDiff; mitName?: boolean }): React.JSX.Element {
  return (
    <>
      <div className="h3">{mitName && <><code>{d.path}</code> </>}<PlusMinus plus={d.added} minus={d.removed} /></div>
      <Code zeilen={d.lines.map((l) => (l.k === '…' ? '…' : `${l.k} ${l.t}`))} klassen={d.lines.map((l) => (l.k === '+' ? 'a' : l.k === '-' ? 'd' : l.k === '…' ? 'g' : undefined))} />
      {!!d.more && <p className="note">Dazu {d.more} weitere Zeilen, nicht gezeigt.</p>}
    </>
  )
}
export function SichtInhalt({ s }: { s: Sicht }): React.JSX.Element {
  switch (s.art) {
    case 'zeilen': return <><Code zeilen={s.zeilen} von={s.von} />{s.gesamt > s.zeilen.length && <p className="note">Zeile {s.von} bis {s.von + s.zeilen.length - 1} von {s.gesamt}</p>}</>
    case 'diff': return <>{s.diffs.map((d) => <Unterschied key={d.path} d={d} mitName={s.diffs.length > 1} />)}</>
    case 'befehl': return <><div className="h3">Befehl</div><Code zeilen={s.befehl.split('\n')} />{s.stand && <div className="h3">{s.stand}</div>}{s.aus && <Ausgabe text={s.aus} />}</>
    case 'treffer': return <>{s.dateien.map((d) => <div key={d.name}><div className="h3 m">{d.name}</div><div className="co quer">{d.treffer.map((t, i) => <div key={i} className={t.umgebung ? 'g' : undefined}><u data-kein-text>{t.nr || ''}</u>{t.text}</div>)}</div></div>)}</>
    case 'frage': return <>{s.fragen.map((f, i) => <div key={i}><p className="p">{f.frage}</p><div className="kg">{[...f.optionen, ...f.gewaehlt.filter((g) => !f.optionen.includes(g))].map((o) => <div key={o}><span className={`t${f.gewaehlt.includes(o) ? ' on' : ''}`}>{o}</span>{f.gewaehlt.includes(o) && <span className="on"><Icon name="check" /></span>}</div>)}</div></div>)}</>
    case 'web': return <div className="kg">{s.liste.map((w, i) => <div key={i}><span className="t">{w.titel}<small className="m">{w.adresse}</small>{w.text && <small>{w.text}</small>}</span></div>)}</div>
    case 'seite': return <><p className="note m">{s.adresse}</p><Text text={s.text.slice(0, 40_000)} /></>
    case 'angaben': return <div className="kg">{s.liste.map((a, i) => <div key={i} className="spalte"><small>{a.name}</small><span className={a.klein ? 'm' : undefined}>{a.wert}</span></div>)}</div>
    case 'tabelle': return <div className="co quer"><table><thead><tr>{s.kopf.map((k, i) => <th key={i}>{k}</th>)}</tr></thead><tbody>{s.zeilen.slice(0, 200).map((z, i) => <tr key={i}>{z.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
    case 'liste': return <ol className="etappen">{s.punkte.map((p, i) => <li key={i} data-stand={p.stand}>{p.text}</li>)}</ol>
    case 'text': return <>{s.ueber && <div className="h3">{s.ueber}</div>}{s.md ? <Text text={s.text} /> : <Ausgabe text={s.text} schlecht={s.schlecht} />}</>
  }
}
/** Ausgabe eines Befehls: gruene und rote Testzeilen wie am PC. */
function Ausgabe({ text, schlecht }: { text: string; schlecht?: boolean }): React.JSX.Element {
  const z = text.replace(/\n+$/, '').split('\n')
  return <Code zeilen={z} klassen={z.map((l) => (/^\s*(?:FAIL|✗|×|✕|Error|Fehler)\b|^\s*[✗×✕]/.test(l) || (schlecht && z.length < 4) ? 'rot' : /^\s*[✓✔]|^\s*PASS\b/.test(l) ? 'gut' : undefined))} />
}
function SchrittInhalt({ s }: { s: Schritt }): React.JSX.Element {
  if (s.art === 'erinnert' && s.refs) return <>{s.zeile && <p className="note">{s.zeile}</p>}<div className="kg">{s.refs.map((r) => <button key={r.id} type="button" onClick={() => punktFenster(r.id, r.title, true)}><span className="t">{r.title}</span><Icon name="right" className="cv" /></button>)}</div></>
  if (!s.call && s.extra?.images?.length) return <><BilderGross bilder={s.extra.images} /><p className="note">Von dir aus der Vorschau in den Chat gelegt. Forge sieht das Bild mit deiner nächsten Nachricht, wenn das Modell Bilder versteht.</p></>
  if (s.etappen) return <ol className="etappen">{s.etappen.map((t, i) => <li key={i} data-stand={t.status}>{t.title}</li>)}</ol>
  if (!s.call || s.zustand === undefined) return s.text ? (s.art === 'denken' ? <div className="gedanke">{s.text.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div> : <Text text={s.text} />) : <p className="note">{s.zeile || 'Dazu gibt es nichts weiter.'}</p>
  const b = beschreibe({ call: s.call, zustand: s.zustand, aus: s.aus, voll: s.voll, ms: s.ms, extra: s.extra })
  const kopie = s.voll ?? s.aus ?? ''
  const leer = !b.sichten.length && !b.bilder.length
  return (
    <>
      {b.bilder.length > 0 && <BilderGross bilder={b.bilder} />}
      {b.sichten.map((x, i) => <SichtInhalt key={i} s={x} />)}
      {leer && <p className="note">{kopie ? lesbar(kopie) : b.ergebnis || 'Dieser Schritt hat nichts ausgegeben.'}</p>}
      {(kopie || b.kopf.datei) && (
        <div className="acts">
          {kopie && <Knopf text="Kopieren" onClick={() => kopiere(kopie)} />}
          {b.kopf.datei && <Knopf text="Ganze Datei" onClick={() => dateiFenster(b.kopf.datei!)} />}
        </div>
      )}
    </>
  )
}
