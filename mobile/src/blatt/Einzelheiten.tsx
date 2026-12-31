// Einzelheiten eines Chats, Umbenennen, Teilen, Ordner dazunehmen, Datei aus dem Projekt waehlen.
import { useEffect, useRef, useState } from 'react'
import type { ChatFolders } from '../../../src/core/ordner-types'
import { basename } from '../lib/format'
import { splitUserContent, isHarnessMessage } from '../lib/harness'
import { teilen } from '../lib/native'
import { Icon } from '../components/Icon'
import { CH, type Session } from '../lib/types'
import { call, startPruefer, useStore } from '../state/store'
import { antworten, stuecke } from '../lib/stuecke'
import { klartext, ordnerAendern, ordnerBekannt, ordnerVon, umbenennen } from '../state/taten'
import { eineZurueck, fenster, fensterZu, melde, uiStand, weiter, type Seite } from '../state/ui'
import { wieAngezeigt } from '../../../src/core/prompts/harness-display'
import { wunschZeilen } from '../../../src/core/zwischen'
import { ohneFertig } from '../../../src/renderer/src/components/schritte/sicht'
import { Gruppe, Knopf, Warten, Wert, Zeig } from '../ui/Teile'
import { kopiere } from '../ui/Text'
import { modellName, modusName } from './Modell'
import { wann } from './Pc'
import { prueferFenster } from './Pruefer'

const auf = (s: Seite): void => { if (uiStand().seiten.length) weiter(s); else fenster(s) }

function Umbenennen({ id, titel }: { id: string; titel: string }): React.JSX.Element {
  const [t, setT] = useState(titel)
  const f = useRef<HTMLInputElement>(null)
  useEffect(() => { const u = setTimeout(() => { f.current?.focus(); f.current?.select() }, 320); return () => clearTimeout(u) }, [])
  const los = (): void => { fensterZu(); void umbenennen(id, t) }
  return <><form className="nt fest" onSubmit={(e) => { e.preventDefault(); los() }}><input ref={f} className="kbd" value={t} onChange={(e) => setT(e.target.value)} aria-label="Name des Chats" enterKeyHint="done" maxLength={120} /></form><div className="acts"><Knopf haupt text="Speichern" aus={!t.trim()} onClick={los} /></div></>
}
export function umbenennenFenster(id: string, titel: string): void { fenster({ name: 'Umbenennen', inhalt: <Umbenennen id={id} titel={titel} /> }) }

function Einzelheiten(): React.JSX.Element {
  const s = useStore((x) => x.session)
  const mode = useStore((x) => x.mode)
  const modell = useStore((x) => modellName(x.session?.model ?? '', x.modelsInfo))
  const laeuft = useStore((x) => !!x.activeRunId)
  const pr = useStore((x) => (x.session ? x.pruefer[x.session.id] : undefined))
  const [o, setO] = useState<ChatFolders | null>(null)
  useEffect(() => { let an = true; if (s) ordnerVon(s.id).then((x) => { if (an) setO(x) }, () => undefined); return () => { an = false } }, [s?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return <p className="leer">Kein Chat offen.</p>
  const letzter = [...s.messages].reverse().find((m) => m.role === 'user' && m.runId && !m.hidden)?.runId
  return (
    <>
      <Gruppe>
        <Wert text="Ordner" klein={s.noFolder ? undefined : s.cwd} wert={s.noFolder ? 'ohne Ordner' : o?.name || basename(s.cwd)} />
        {o && o.folders.length > 1 && o.folders.slice(1).map((f) => <Wert key={f.path} text={f.name} klein={f.path} wert={f.access === 'lesen' ? 'nur lesen' : 'darf ändern'} />)}
        <Wert text="Modell" wert={modell} />
        <Wert text="Berechtigung" wert={modusName(mode)} />
        <Wert text="Begonnen" wert={wann(s.createdAt)} />
      </Gruppe>
      <Gruppe>
        <Zeig text="Unabhängig prüfen" klein={pr?.phase === 'laeuft' ? 'Läuft gerade' : 'Ein zweites Gespräch schreibt Tests nur aus deiner Aufgabe und führt sie aus'} aus={!pr && (laeuft || !letzter)} onClick={() => { if (pr && pr.phase !== 'fehler') prueferFenster(s.id); else { fensterZu(); void startPruefer(s.id, letzter); melde('Prüfung läuft') } }} />
        {!s.noFolder && <Zeig text="Ordner hinzufügen" onClick={() => ordnerFenster(s.id)} />}
      </Gruppe>
    </>
  )
}
export const einzelheitenFenster = (): void => fenster({ name: 'Einzelheiten', inhalt: <Einzelheiten /> })

/** Chat als lesbarer Text: eigene Nachrichten und Antworten, ohne Werkzeug-Rohdaten. */
export function chatText(s: Pick<Session, 'title' | 'messages'>): string {
  const t = s.messages.filter((m) => !m.hidden).map(wieAngezeigt).filter((m) => (m.role === 'user' && !isHarnessMessage(m)) || (m.role === 'assistant' && m.content.trim()))
    .map((m) => (m.role === 'user' ? `Ich: ${splitUserContent(m.content).text.trim()}` : `Forge: ${ohneFertig(m.content)}${wunschZeilen(m, null).map((w) => `\n${w.wort}: ${w.text}`).join('')}`)).filter((x) => x.length > 7)
  return `${s.title}\n\n${t.join('\n\n')}\n`
}
export async function chatTeilen(s: Session): Promise<void> { const r = await teilen(s.title, chatText(s)); if (r === 'kopiert') melde('Als Text kopiert') }

const alleAntworten = (s: Session): ReturnType<typeof antworten> => antworten(stuecke({ messages: s.messages, records: s.runRecords, laufId: null }))
/** Eine fruehere Antwort als Markdown kopieren: Liste aller Antworten, neueste zuerst. */
function AntwortWahl({ s }: { s: Session }): React.JSX.Element {
  const l = alleAntworten(s)
  return <Gruppe>{l.map((a) => <Zeig key={a.key} symbol="copy" text={<span className="zwei">{lesezeile(a.text)}</span>} klein={wann(s.messages[a.index]!.createdAt)} onClick={() => { fensterZu(); kopiere(a.text) }} />)}</Gruppe>
}
const lesezeile = (t: string): string => t.replace(/```[^\n]*\n?/g, ' ').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)

export function teilenFenster(s: Session): void {
  const letzte = s.messages.map(wieAngezeigt).reverse().find((m) => m.role === 'assistant' && !m.hidden && m.content.trim())
  fenster({ name: 'Teilen', inhalt: <Gruppe>
    <Zeig symbol="share" text="Chat teilen" klein="Als Text, ohne die einzelnen Schritte" onClick={() => { fensterZu(); void chatTeilen(s) }} />
    {letzte && <Zeig symbol="copy" text="Letzte Antwort kopieren" onClick={() => { fensterZu(); kopiere(ohneFertig(letzte.content)) }} />}
    {alleAntworten(s).length > 1 && <Zeig symbol="copy" text="Frühere Antwort kopieren" klein="Aus der Liste wählen" onClick={() => weiter({ name: 'Antwort kopieren', inhalt: <AntwortWahl s={s} /> })} />}
    <Zeig symbol="copy" text="Ganzen Chat kopieren" onClick={() => { fensterZu(); kopiere(chatText(s)) }} />
  </Gruppe> })
}

// ---- Ordner dazunehmen ---------------------------------------------------------------------------------------------------------------------
function OrdnerWahl({ id }: { id: string }): React.JSX.Element {
  const [l, setL] = useState<{ name: string; path: string }[] | null>(null)
  const [f, setF] = useState('')
  useEffect(() => { let an = true; Promise.all([ordnerBekannt(), ordnerVon(id)]).then(([b, o]) => { if (an) setL(b.filter((x) => !o.folders.some((y) => y.path === x.path))) }, (e) => { if (an) setF(klartext(e)) }); return () => { an = false } }, [id])
  if (f) return <p className="leer">{f}</p>
  if (!l) return <Warten text="Holt die Ordner" />
  const dazu = (p: string, name: string, access: 'lesen' | 'aendern'): void => { fensterZu(); void ordnerAendern(id, { op: 'add', folders: [{ path: p, access }] }).then((ok) => { if (ok) melde(`${name} ist dabei`, 'Rückgängig', () => void ordnerAendern(id, { op: 'remove', path: p })) }) }
  return (
    <>
      {l.length ? <Gruppe>{l.map((x) => <Zeig key={x.path} symbol="folder" text={x.name} klein={x.path} onClick={() => weiter({ name: x.name, inhalt: <><p className="note">Was darf Forge in diesem Ordner?</p><Gruppe><Zeig symbol="lock" text="Nur lesen" klein="Ansehen und durchsuchen, nichts ändern" onClick={() => dazu(x.path, x.name, 'lesen')} /><Zeig symbol="pen" text="Darf ändern" klein="Auch dort Dateien ändern und anlegen" onClick={() => dazu(x.path, x.name, 'aendern')} /></Gruppe></> })} />)}</Gruppe> : <p className="leer">Keine weiteren Ordner bekannt.</p>}
      <p className="note">Hier stehen Ordner, die am PC schon einmal dabei waren. Einen neuen wählst du am PC.</p>
    </>
  )
}
export const ordnerFenster = (id: string): void => auf({ name: 'Ordner hinzufügen', inhalt: <OrdnerWahl id={id} /> })

// ---- Datei aus dem Projekt -----------------------------------------------------------------------------------------------------------------
export interface DateiTreffer { path: string; isDir: boolean; symbol?: { name: string; kind: string; line: number } }
export const sucheDateien = (id: string, query: string, limit = 30): Promise<DateiTreffer[]> => call(CH.FILES_SUGGEST, { sessionId: id, query, limit })
function ProjektDatei({ id, nimm }: { id: string; nimm: (p: string) => void }): React.JSX.Element {
  const [q, setQ] = useState('')
  const [l, setL] = useState<DateiTreffer[] | null>(null)
  const [f, setF] = useState('')
  useEffect(() => { let an = true; const t = setTimeout(() => sucheDateien(id, q).then((x) => { if (an) setL((x ?? []).filter((y) => !y.symbol)) }, (e) => { if (an) setF(klartext(e)) }), q ? 160 : 0); return () => { an = false; clearTimeout(t) } }, [id, q])
  return (
    <>
      <div className="nt fest"><input className="kbd" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Datei suchen" aria-label="Datei suchen" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></div>
      {f ? <p className="leer">{f}</p> : !l ? <Warten text="Sucht" /> : l.length ? <Gruppe>{l.map((x) => <button key={x.path} type="button" onClick={() => { eineZurueck(); nimm(x.path) }}><Icon name={x.isDir ? 'folder' : 'file'} /><span className="t">{basename(x.path)}<small className="umbruch">{x.path}</small></span></button>)}</Gruppe> : <p className="leer">Nichts gefunden.</p>}
    </>
  )
}
export const projektDateiFenster = (id: string, nimm: (p: string) => void): void => auf({ name: 'Aus dem Projekt', voll: true, inhalt: <ProjektDatei id={id} nimm={nimm} /> })
