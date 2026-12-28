// Reiter „Analyse“: was das Modell neu lesen musste und warum, wo die Zeit blieb, was im Kontext steht, wie viele Token es waren (Vorlage: pan,
// Zweig „Analyse“ in docs/design/quelle/logik.js). Alles gemessen; fehlt ein Wert, steht ein Strich da. Umschalter: dieser Lauf, dieser Chat, insgesamt.
import React, { useMemo, useRef, useState } from 'react'
import { alsCsv, analysiere, rundeInWorten, ueberschrift, type Analyse as Werte, type Runde } from '../../../../core/analyse'
import { useStore, toast } from '../../state/store'
import { auftragText, chatLaeufe, useGewaehlterLauf, useUmfang, waehleLauf, waehleUmfang, type Umfang } from '../../state/zahlen'
import { dauer } from '../../lib/dauer'
import { sichern } from '../../lib/sichern'
import { copyText } from '../Markdown'
import UsageView from '../UsageView'
import { Tabs } from '../ui/Tabs'
import { IconButton } from '../ui/Button'
import Menu from '../ui/Menu'

const STRICH = '–'
/** So viele Balken stehen hoechstens da (die juengsten). */
const BALKEN_MAX = 80
const de = (n: number): string => Math.round(n).toLocaleString('de-DE')
const tsd = (n: number): string => (n < 1000 ? de(n) : `${Math.round(n / 1000).toLocaleString('de-DE')} Tsd.`)

function Kv({ k, v, farbe, title }: { k: string; v: string; farbe?: string; title?: string }): React.JSX.Element {
  return <div className="kv" title={title}><span>{farbe && <i className={`sw ${farbe}`} />}{k}</span><b>{v}</b></div>
}
function Balken({ teile, ganz }: { teile: [string, number, string][]; ganz: number }): React.JSX.Element {
  return <div className="sum" aria-hidden>{ganz > 0 && teile.map(([n, v, f]) => v > 0 && <i key={n} className={f} title={n} style={{ width: `${(v / ganz) * 100}%` }} />)}</div>
}

function Runden({ alle }: { alle: Runde[] }): React.JSX.Element {
  const runden = alle.slice(-BALKEN_MAX)
  const [gewaehlt, setGewaehlt] = useState<number | null>(null)
  const rot = runden.map((r) => r.doppelt > 0).lastIndexOf(true)
  const sel = Math.min(gewaehlt ?? (rot >= 0 ? rot : runden.length - 1), runden.length - 1)
  const mx = Math.max(1, ...runden.map((r) => r.gesamt))
  const w = rundeInWorten(runden[sel]!)
  const ref = useRef<HTMLDivElement>(null)
  const taste = (e: React.KeyboardEvent): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = Math.max(0, Math.min(runden.length - 1, sel + d))
    setGewaehlt(n)
    ;(ref.current?.children[n] as HTMLElement | undefined)?.focus()
  }
  return (
    <>
      <div className={`rounds${runden.length > 40 ? ' eng' : ''}`} ref={ref} onKeyDown={taste}>
        {runden.map((r, i) => (
          <button key={i} type="button" aria-label={`Runde ${r.nummer}${r.neben ? `, ${r.neben}` : ''}${r.doppelt ? ', etwas erneut gelesen' : ''}`} aria-pressed={i === sel} tabIndex={i === sel ? 0 : -1} onClick={() => setGewaehlt(i)}>
            {([['x', r.doppelt], ['n', r.neu], ['c', r.cache]] as const).map(([c, v]) => v > 0 && <i key={c} className={c} style={{ height: `${(v / mx) * 100}%` }} />)}
          </button>
        ))}
      </div>
      <div className="why" aria-live="polite"><b>{w.kopf} </b>{w.text}</div>
      {alle.length > runden.length && <div className="dim">Die letzten {BALKEN_MAX} von {alle.length} Runden.</div>}
    </>
  )
}

/** Dieselben Zahlen als Text zum Einfuegen. */
export function alsText(a: Werte, titel: string, kontext: string[]): string {
  const z = a.zahlen
  const n = (v: number | null | undefined, e = ''): string => (v == null ? 'nicht gemessen' : `${de(v)}${e}`)
  return [
    `Forge, ${titel}`, ueberschrift(a),
    ...(a.zeiten ? ['', `Zeit: ${dauer(a.zeiten.gesamt)}`, `Lesen ${dauer(a.zeiten.lesen)}, Denken ${dauer(a.zeiten.denken)}, Werkzeuge ${dauer(a.zeiten.werkzeuge)}, Schreiben ${dauer(a.zeiten.schreiben)}, Übriges ${dauer(a.zeiten.rest)}`] : []),
    ...(kontext.length ? ['', ...kontext] : []),
    '', `Token: aus dem Cache ${n(z?.ausCache)}, neu ${n(z?.neu)}, erneut gelesen ${n(z?.doppelt)}, geschrieben ${n(z?.geschrieben)}, Durchschnitt ${n(z?.schnitt, ' Tok/s')}`,
    ...(a.runden.length ? ['', ...a.runden.map((r) => { const w = rundeInWorten(r); return `${w.kopf} ${w.text}` })] : [])
  ].join('\n')
}

const TEILE = [['system', 'Systemanweisung', 'g1'], ['tools', 'Werkzeuge', 'g2'], ['files', 'Gelesene Dateien', 'g3'], ['talk', 'Gespräch', 'g4']] as const

function Messwerte({ umfang, setUmfang }: { umfang: 'lauf' | 'chat'; setUmfang: (u: Umfang) => void }): React.JSX.Element {
  const session = useStore((s) => s.session)
  const activeRunId = useStore((s) => s.activeRunId)
  const runTelemetry = useStore((s) => s.runTelemetry)
  const runs = useStore((s) => s.runs)
  const einst = useStore((s) => s.settings.model.contextWindow)
  const wunsch = useGewaehlterLauf()
  const laeufe = useMemo(() => chatLaeufe({ session, activeRunId, runTelemetry, runs }), [session, activeRunId, runTelemetry, runs])
  const da = laeufe.findIndex((l) => l.runId === wunsch)
  const at = da >= 0 ? da : laeufe.length - 1
  const lauf = laeufe[at]
  const a = useMemo(() => analysiere(umfang === 'chat' ? laeufe.map((l) => l.telemetry) : lauf ? [lauf.telemetry] : []), [umfang, laeufe, lauf])
  const [menue, setMenue] = useState(false)
  const knopf = useRef<HTMLButtonElement>(null)
  const st = session?.stats ?? null
  const fenster = st?.contextWindow || einst || 0
  const p = st?.parts
  const { zeiten: t, zahlen: z } = a
  const { toolsOffered: angeboten, scoutFiles: vorab } = lauf?.telemetry ?? {}
  const text = lauf ? auftragText({ session }, lauf.runId) : ''
  const kopf = <Umschalter umfang={umfang} setUmfang={setUmfang}>
    {a.runden.length > 0 && <IconButton icon="save" label="Zahlen weitergeben" btnRef={knopf} aria-haspopup="menu" aria-expanded={menue} onClick={() => setMenue(!menue)} />}
  </Umschalter>
  if (!lauf || (!a.runden.length && !z)) {
    return <>{kopf}<div className="dim">{!session ? 'Öffne einen Chat. Dann steht hier, was das Modell gelesen hat, wo die Zeit blieb und wie voll der Kontext ist.' : activeRunId ? 'Die erste Runde läuft noch. Danach stehen hier die ersten Zahlen.' : 'Zu diesem Chat gibt es noch keine Messwerte. Sie entstehen mit dem nächsten Auftrag.'}</div></>
  }
  const titel = umfang === 'chat' ? `dieser Chat (${laeufe.length} ${laeufe.length === 1 ? 'Auftrag' : 'Aufträge'})` : `Auftrag${text ? ` „${text}“` : ''}`
  const kontextText = st && st.usedTokens > 0 ? [`Kontext: ${de(st.usedTokens)}${fenster ? ` von ${de(fenster)}` : ''}`, ...(p ? [TEILE.map(([k, n]) => `${n} ${de(p[k])}`).join(', ')] : [])] : []
  const zeit: [string, number, string][] = t ? [['Lesen', t.lesen, 'g1'], ['Denken', t.denken, 'g2'], ['Werkzeuge', t.werkzeuge, 'g3'], ['Schreiben', t.schreiben, 'g4']] : []
  const n = (v: number | null | undefined, e = ''): string => (v == null ? STRICH : `${de(v)}${e}`)
  const name = `forge-analyse-${new Date().toISOString().slice(0, 10)}`
  return (
    <>
      {kopf}
      {umfang === 'lauf' && laeufe.length > 1 && (
        <div className="ana-lauf">
          <IconButton icon="left" label="Auftrag davor" disabled={at === 0} onClick={() => waehleLauf(laeufe[at - 1]!.runId)} />
          <span className="dim" title={text || undefined}>Auftrag {at + 1} von {laeufe.length}{lauf.status === 'aborted' ? ', gestoppt' : lauf.status === 'error' ? ', fehlgeschlagen' : lauf.live ? ', läuft' : ''}{text ? `: ${text}` : ''}</span>
          <IconButton icon="right" label="Auftrag danach" disabled={at === laeufe.length - 1} onClick={() => waehleLauf(at + 1 === laeufe.length - 1 ? null : laeufe[at + 1]!.runId)} />
        </div>
      )}
      <h3>Neu einlesen</h3>
      <div className="big">{ueberschrift(a)}</div>
      {a.runden.length > 0
        ? <><div className="dim">Jeder Balken ist eine Runde. Farbig heißt: Das Modell musste etwas noch einmal lesen.</div><Runden key={umfang + lauf.runId} alle={a.runden} /></>
        : <div className="dim">Die einzelnen Runden hebt Forge nur für die letzten Aufträge auf. Von diesem gibt es noch die Summen.</div>}
      <h3>Zeit: {t ? dauer(t.gesamt) : STRICH}</h3>
      <Balken teile={zeit} ganz={t?.gesamt ?? 0} />
      {zeit.map(([k, v, f]) => <Kv key={k} k={k} v={dauer(v)} farbe={f} />)}
      {t && t.rest >= 1000 && <Kv k="Übriges" v={dauer(t.rest)} title="Warten auf dich, auf andere Aufträge oder auf das Laden des Modells, dazu Vorbereitung." />}
      <h3>Kontext: {st && st.usedTokens > 0 ? `${fenster ? `${Math.round((st.usedTokens / fenster) * 100)} % von ${tsd(fenster)}` : tsd(st.usedTokens)}` : STRICH}</h3>
      {p && <Balken teile={TEILE.map(([k, nn, f]) => [nn, p[k], f])} ganz={fenster || st!.usedTokens} />}
      {p ? TEILE.map(([k, nn, f]) => <Kv key={k} k={nn} v={de(p[k])} farbe={f} />) : <Kv k="Belegt" v={st && st.usedTokens > 0 ? de(st.usedTokens) : STRICH} title="Die Aufteilung misst Forge ab dem nächsten Auftrag." />}
      {st && fenster > 0 && <Kv k="Frei" v={de(Math.max(0, fenster - st.usedTokens))} />}
      <h3>{umfang === 'chat' ? 'Token in diesem Chat' : 'Token in diesem Lauf'}</h3>
      <Kv k="Aus dem Cache" v={n(z?.ausCache)} title="Hatte das Modell noch im Gedächtnis." />
      <Kv k="Neu gelesen" v={z?.neu == null || z.doppelt == null ? STRICH : de(z.neu + z.doppelt)} title="Neuer Text und alles, was erneut gelesen wurde." />
      <Kv k="Geschrieben" v={n(z?.geschrieben)} title="Vom Modell geschrieben, samt Nachdenken." />
      <Kv k="Durchschnitt" v={n(z?.schnitt, ' Tok/s')} title="Geschriebene Token geteilt durch die Schreibzeit, ohne das Lesen." />
      {umfang === 'lauf' && (angeboten !== undefined || vorab !== undefined) && <>
        <h3>Vorbereitung</h3>
        {angeboten !== undefined && <Kv k="Werkzeuge angeboten" v={de(angeboten)} title="So viele Werkzeuge kannte das Modell in diesem Auftrag. Jedes steht am Anfang des Kontexts." />}
        {vorab !== undefined && <Kv k="Dateien vorab gefunden" v={de(vorab)} title="Forge sucht vor der ersten Runde selbst nach passenden Dateien und nennt sie dem Modell." />}
      </>}
      {menue && <Menu anchor={knopf} label="Zahlen weitergeben" onClose={() => setMenue(false)} entries={[
        { icon: 'copy', label: 'Zahlen kopieren', run: () => { void copyText(alsText(a, titel, kontextText)).then(() => toast('Zahlen kopiert')) } },
        { icon: 'save', label: 'Als Tabelle speichern (CSV)', hint: 'Eine Zeile je Runde, für Excel oder LibreOffice', run: () => sichern(`${name}.csv`, alsCsv(a), 'text/csv;charset=utf-8') },
        { icon: 'save', label: 'Als JSON speichern', hint: 'Alle Messwerte, wie Forge sie aufhebt', run: () => sichern(`${name}.json`, JSON.stringify({ umfang: titel, kontext: st ? { belegt: st.usedTokens, fenster, ...(p ? { teile: p } : {}) } : null, auftraege: umfang === 'chat' ? laeufe.map(({ runId, status, telemetry }) => ({ runId, status, telemetry })) : [{ runId: lauf.runId, status: lauf.status, telemetry: lauf.telemetry }] }, null, 2), 'application/json') }
      ]} />}
    </>
  )
}

function Umschalter({ umfang, setUmfang, children }: { umfang: Umfang; setUmfang: (u: Umfang) => void; children?: React.ReactNode }): React.JSX.Element {
  return <div className="ana-kopf"><Tabs className="seg" label="Umfang" value={umfang} onChange={setUmfang} items={[{ id: 'lauf', label: 'Dieser Lauf' }, { id: 'chat', label: 'Dieser Chat' }, { id: 'alles', label: 'Insgesamt' }]} />{children}</div>
}

export default function Analyse(): React.JSX.Element {
  const gewaehlt = useUmfang()
  const chat = useStore((s) => !!s.session)
  const umfang = gewaehlt ?? (chat ? 'lauf' : 'alles') // ohne offenen Chat gibt es keinen Lauf zu zeigen
  const setUmfang = waehleUmfang
  return (
    <div className="panel-body zahlen ana">
      {umfang === 'alles' ? <><Umschalter umfang={umfang} setUmfang={setUmfang} /><UsageView /></> : <Messwerte umfang={umfang} setUmfang={setUmfang} />}
    </div>
  )
}
