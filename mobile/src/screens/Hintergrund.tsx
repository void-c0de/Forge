// Hintergrund: Auftraege, Befehle und Server ueber alle Chats (dieselbe Liste wie am PC). Antippen zeigt die Ausgabe, live solange es laeuft.
import { useEffect, useState } from 'react'
import { dauer } from '../../../src/renderer/src/components/schritte/sicht'
import { useSekunden } from '../../../src/renderer/src/lib/takt'
import { Icon } from '../components/Icon'
import { tests } from '../../../src/core/pruefstand'
import { agoLang, basename } from '../lib/format'
import { ticken } from '../lib/native'
import type { BgTaskInfo } from '../lib/types'
import { AUSGABE } from '../state/laufend'
import { useStore } from '../state/store'
import { bgAnhalten, bgHolen, bgLaden, bgStarten, bgWeg, bgZusehen } from '../state/taten'
import { fenster, fensterZu, menue } from '../state/ui'
import { oeffneChat } from '../ui/gehen'
import { PcKnopf } from '../blatt/Pc'
import { Gruppe, Knopf, Rund, useAbsenden } from '../ui/Teile'
import { LiveText } from '../ui/Text'

const laeuft = (t: BgTaskInfo): boolean => t.finishedAt === undefined && !t.interrupted
const seit = (t: BgTaskInfo, jetzt = Date.now()): string => { const m = Math.floor((jetzt - t.startedAt) / 60_000); return m < 1 ? 'gerade gestartet' : m < 60 ? `seit ${m} ${m === 1 ? 'Minute' : 'Minuten'}` : `seit ${dauer(Math.floor(m) * 60_000)}` }
/** Meldet der Befehl selbst einen Stand ("34 von 120", "34/120"), wird daraus ein Balken. */
export function bgAnteil(step: string): number | null { const m = /(\d+)\s*(?:von|of|\/)\s*(\d+)/.exec(step); const n = m ? Number(m[1]) / Number(m[2]) : NaN; return Number.isFinite(n) && n >= 0 && n <= 1 ? Math.round(n * 100) : null }
/** Zweite Zeile: was es gerade tut bzw. wie es ausging. */
export function bgZeile(t: BgTaskInfo, jetzt = Date.now()): string {
  if (t.waiting === 'erlaubnis') return 'Wartet auf deine Erlaubnis'
  if (t.waiting === 'frage') return 'Wartet auf deine Antwort'
  if (laeuft(t)) return t.status === 'queued' ? 'Wartet, bis der PC frei ist' : [t.kind === 'server' && t.url ? t.url.replace(/^https?:\/\//, '') : t.step, seit(t, jetzt)].filter(Boolean).join(', ')
  const g = t.kind && t.kind !== 'auftrag' && t.status === 'done' ? tests(t.result) : null
  const wie = g ? (g.rot ? `${g.rot} rot` : `${g.gut} grün`) : t.interrupted ? 'unterbrochen, Forge wurde beendet' : t.status === 'aborted' ? 'angehalten' : t.status === 'error' || (t.exitCode != null && t.exitCode !== 0) ? 'mit Fehler beendet' : t.verifyGreen ? 'fertig, Prüfung grün' : t.changedFiles ? `fertig, ${t.changedFiles} ${t.changedFiles === 1 ? 'Datei' : 'Dateien'} geändert` : 'fertig'
  return `${wie}, ${agoLang(t.finishedAt ?? t.startedAt, jetzt)}`
}

function Inhalt({ id }: { id: string }): React.JSX.Element {
  const t = useStore((s) => s.hintergrund.find((x) => x.id === id))
  const chat = useStore((s) => (t ? s.sessions.find((x) => x.id === t.sessionId) : undefined))
  const an = !!t && laeuft(t)
  const auftrag = !t?.kind || t.kind === 'auftrag'
  useEffect(() => (auftrag ? undefined : bgZusehen(id)), [id, auftrag])
  useSekunden(an)
  if (!t) return <p className="leer">Nicht mehr in der Liste.</p>
  return (
    <>
      <p className="note">{bgZeile(t)}{chat ? `, aus „${chat.title}“` : ''}</p>
      {auftrag ? <><p className="p">{t.prompt}</p>{t.error && <p className="note schlecht">{t.error}</p>}{t.result && <p className="note">{t.result}</p>}</>
        : <><div className="h3">Befehl</div><div className="co quer"><div>{t.prompt}</div></div><div className="h3">Ausgabe</div><div className="co quer"><LiveText runId={AUSGABE} kanal={id} art="klar" className="aus" /></div></>}
      <div className="acts">
        {auftrag ? <Knopf haupt text={an ? 'In den Chat holen' : 'Chat öffnen'} onClick={() => { fensterZu(); if (an) void bgHolen(t); oeffneChat(t.sessionId) }} />
          : an && t.moved ? <Knopf haupt text="In den Chat holen" onClick={() => { fensterZu(); void bgHolen(t).then(() => oeffneChat(t.sessionId)) }} /> : <Knopf text="Chat öffnen" onClick={() => { fensterZu(); oeffneChat(t.sessionId) }} />}
        {an ? <Knopf text="Anhalten" onClick={() => { fensterZu(); void bgAnhalten(t.id) }} /> : <Knopf text="Aus der Liste" onClick={() => { fensterZu(); void bgWeg(t.id) }} />}
      </div>
    </>
  )
}
function Zeile({ t }: { t: BgTaskInfo }): React.JSX.Element {
  const anteil = laeuft(t) && !t.waiting ? bgAnteil(t.step) : null
  return (
    <button type="button" onClick={() => { ticken(); fenster({ name: t.title, inhalt: <Inhalt id={t.id} /> }) }}>
      <span className="t"><span className="cut block">{t.title}</span>{anteil !== null && <span className="bar"><i className="l" style={{ width: `${anteil}%` }} /></span>}<small className="zwei">{bgZeile(t)}</small></span>
      {laeuft(t) && anteil === null && <span className="dt l" />}<Icon name="right" className="cv" />
    </button>
  )
}
function Starten(): React.JSX.Element {
  const [t, setT] = useState('')
  const [wo, setWo] = useState('')
  const projekte = useStore((s) => s.projects)
  const [geht, absenden] = useAbsenden()
  return (
    <>
      <textarea className="feld kbd" rows={4} value={t} onChange={(e) => setT(e.target.value)} placeholder="Was soll Forge nebenbei erledigen?" aria-label="Auftrag für den Hintergrund" />
      <div className="chips quer">{['', ...projekte].map((p) => <button key={p} type="button" className="chip" aria-pressed={p === wo} onClick={() => setWo(p)}>{p ? basename(p) : 'Ohne Ordner'}</button>)}</div>
      <p className="note">Läuft als eigener Chat in den Pausen, in denen vorn nichts zu tun ist. Dein Chat hat immer Vorrang.</p>
      <div className="acts"><Knopf haupt text={geht ? 'Moment …' : 'Starten'} aus={geht || !t.trim()} onClick={() => absenden(() => bgStarten(t.trim(), wo ? { cwd: wo } : { cwd: '' }))} /></div>
    </>
  )
}
export function Hintergrund({ aktiv }: { aktiv: boolean }): React.JSX.Element {
  const l = useStore((s) => s.hintergrund)
  const da = useStore((s) => s.conn === 'connected')
  const an = l.filter(laeuft)
  const fertig = l.filter((t) => !laeuft(t)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
  useEffect(() => { if (aktiv && da) void bgLaden() }, [aktiv, da])
  const neu = (): void => fenster({ name: 'Im Hintergrund starten', inhalt: <Starten /> })
  return (
    <>
      <header className="hd"><PcKnopf /><span className="sp" /><div className="gr">
        <Rund className="" name="mehr" label="Mehr" onClick={(e) => menue(e.currentTarget, [{ symbol: 'plus', text: 'Auftrag starten', tun: neu, aus: !da }, { symbol: 'check', text: 'Fertiges ausblenden', tun: () => { for (const t of fertig) void bgWeg(t.id) }, aus: !fertig.length }], true)} />
      </div></header>
      <h1 className="big">Hintergrund</h1>
      <main className="sf"><div className="sc">
        {!l.length && <button type="button" className="hier" onClick={neu} disabled={!da}><Icon name="plus" />Auftrag im Hintergrund starten</button>}
        {l.length > 0 && (
          <div className={da ? undefined : 'ohne'}>
            {an.length > 0 && <><div className="se">{da ? 'Läuft' : 'Lief zuletzt'}</div><Gruppe>{an.map((t) => <Zeile key={t.id} t={t} />)}</Gruppe></>}
            {fertig.length > 0 && <><div className="se">Fertig</div><Gruppe>{fertig.slice(0, 40).map((t) => <Zeile key={t.id} t={t} />)}</Gruppe></>}
          </div>
        )}
        {!l.length && <p className="leer">Gerade läuft hier nichts. Lange Aufträge und Befehle kannst du hierher schieben, während du weiterschreibst.</p>}
      </div></main>
    </>
  )
}
