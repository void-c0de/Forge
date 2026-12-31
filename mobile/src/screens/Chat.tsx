// Chat (Vorlage: stueck/zeile/kopf in docs/design/quelle/handy/logik.js): eigene Nachrichten rechts als ruhige Flaeche, Antworten als Text,
// Schritte als EINE graue Zeile, Screenshots als Reihe, Endzeile nur nach echter Arbeit. Lange Chats zeigen zuerst nur das Ende.
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PlusMinus, Zahl } from '../../../src/renderer/src/components/ui/Zahl'
import { useSekunden } from '../../../src/renderer/src/lib/takt'
import { Icon } from '../components/Icon'
import Titel from '../components/Titel'
import { blattFenster } from '../blatt/Datei'
import { einzelheitenFenster, teilenFenster, umbenennenFenster } from '../blatt/Einzelheiten'
import { nutzungFenster } from '../blatt/Nutzung'
import { prueferFenster, prueferSatz } from '../blatt/Pruefer'
import { wann } from '../blatt/Pc'
import { schrittFenster, schritteFenster } from '../blatt/Schritte'
import { zeigeStelle } from '../blatt/Stelle'
import { basename } from '../lib/format'
import { useBild } from '../lib/bilder'
import { gesehen } from '../lib/gesehen'
import { reducedMotion, ticken } from '../lib/native'
import { chatTitel } from '../lib/sessions'
import { runEditFrom } from '../lib/steer'
import { eigenes, endeVon, gruppenSatz, type Schritt, type Stueck } from '../lib/stuecke'
import type { ChatImage, ChatMessage, SessionSummary } from '../lib/types'
import { useLiveRunde, useTempo } from '../state/laufend'
import type { SteerNote } from '../state/reducer'
import { beigabenVon, editDuringRun, getState, go, insFeld, resendFailed, retitleChat, steerCancel, steerNow, toggleArchive, togglePin, useStore } from '../state/store'
import { abzweigen } from '../state/taten'
import { fenster, fensterZu, gross, melde, menue, uiStand } from '../state/ui'
import { geradeVon, verlaufVon } from '../state/verlauf'
import { appendDraft } from '../lib/entwurf'
import { BilderReihe } from '../ui/Bilder'
import { zurListe } from '../ui/gehen'
import { Knopf, Punkte, Rund, Satz } from '../ui/Teile'
import { auswahlUebernehmen, kopiere, LiveText, Text } from '../ui/Text'
import { imFenster, ZitatBlock, springeZurStelle, useZitatMarken } from '../components/ZitatKarten'
import { ZitatKnopf } from '../components/ZitatKnopf'
import { alsEntwurf } from '../../../src/core/zitat'
import { holeZitate, legeZitat, textMarkiert, useZitate, zitateZu } from '../lib/zitat'
import { alsNachricht, liestSatz, SCHRITT_DAUERT_MS, vorleseSatz, wartendeBlasen, type WunschZeile } from '../../../src/core/zwischen'
import { offenerSchritt } from '../../../src/renderer/src/lib/offener-schritt'
import type { Zitat } from '../../../src/core/zitat'
import { Eingabe } from './Eingabe'
import { loeschFenster } from './Start'

export function Chat(): React.JSX.Element {
  const id = useStore((s) => s.session?.id)
  return <><Kopf />{<Raum key={id ?? 'leer'} />}</>
}

// ---- Kopf ------------------------------------------------------------------------------------------------------------------------------------
const U = 2 * Math.PI * 14.5
function Ring(): React.JSX.Element {
  const pct = useStore((s) => Math.round(s.session?.stats?.usedPct ?? 0))
  const laeuft = useStore((s) => !!s.activeRunId && s.conn === 'connected')
  return (
    <button type="button" aria-label={`Kontext ${pct} Prozent, Nutzung zeigen`} onClick={() => { ticken(); nutzungFenster() }}>
      <svg className="ring" viewBox="0 0 34 34" aria-hidden><circle cx="17" cy="17" r="14.5" stroke="var(--line2)" />{pct > 0 && <circle cx="17" cy="17" r="14.5" stroke={laeuft ? 'var(--live)' : 'var(--ink2)'} strokeDasharray={`${(U * Math.min(100, pct)) / 100} ${U}`} />}</svg>
      <span>{pct}</span>
    </button>
  )
}
const alsZeile = (): SessionSummary | null => { const s = getState(); const x = s.session; return x ? s.sessions.find((y) => y.id === x.id) ?? { id: x.id, title: x.title, cwd: x.cwd, updatedAt: x.updatedAt, pinned: x.pinned } : null }
function Kopf(): React.JSX.Element {
  const id = useStore((s) => s.session?.id)
  const titel = useStore((s) => s.session?.title)
  const wunsch = useStore((s) => (s.session || !s.wunschChat ? '' : s.sessions.find((x) => x.id === s.wunschChat)?.title ?? 'Chat'))
  const selbst = useStore((s) => !!s.session?.titleManual)
  const bg = useStore((s) => s.hintergrund.filter((t) => t.status === 'running' || t.status === 'queued').length)
  const mehr = (e: React.MouseEvent<HTMLButtonElement>): void => {
    const s = alsZeile()
    const x = getState().session
    if (!s || !x) return
    menue(e.currentTarget, [
      { symbol: 'info', text: 'Einzelheiten', tun: einzelheitenFenster },
      { symbol: 'bg', text: 'Hintergrund', ...(bg ? { klein: `${bg} ${bg === 1 ? 'läuft' : 'laufen'}` } : {}), tun: () => go('bg') },
      null,
      { symbol: 'pin', text: s.pinned ? 'Lösen' : 'Anheften', tun: () => void togglePin(s) },
      { symbol: 'pen', text: 'Umbenennen', tun: () => umbenennenFenster(x.id, chatTitel(x.title)) },
      { symbol: 'again', text: 'Titel neu finden', tun: () => void retitleChat(x.id) },
      { symbol: 'share', text: 'Teilen', tun: () => teilenFenster(x) },
      null,
      { symbol: 'archive', text: s.archived ? 'Aus dem Archiv holen' : 'Archivieren', tun: () => { void toggleArchive(s); if (!s.archived) zurListe() } },
      { symbol: 'trash', text: 'Löschen', rot: true, tun: () => loeschFenster(s) }
    ], true)
  }
  return (
    <header className="hd">
      <Rund name="back" label="Zurück zu den Chats" onClick={zurListe} />
      <h1 className="cut" onClick={() => id && umbenennenFenster(id, chatTitel(titel))}>{id ? <Titel key={id} title={chatTitel(titel)} vonForge={!selbst} /> : wunsch ? chatTitel(wunsch) : 'Chat'}</h1>
      <div className="gr"><Ring /><Rund className="" name="file" label="Vorschau, Änderungen und Dateien" onClick={() => blattFenster(undefined, projektName())} /><Rund className="" name="mehr" label="Mehr" onClick={mehr} /></div>
    </header>
  )
}
const projektName = (): string => { const s = getState().session; return s && !s.noFolder ? basename(s.cwd) : 'Projekt' }

// ---- Verlauf ---------------------------------------------------------------------------------------------------------------------------------
const KEINE: ChatMessage[] = []
/** So viele Stuecke stehen beim Oeffnen da; weiter oben kommt beim Hochwischen mehr dazu. */
const ERST = 40
const DAZU = 60

function Raum(): React.JSX.Element {
  const alle = useStore(verlaufVon)
  const laedt = useStore((s) => s.sessionLoading && !s.session)
  const leer = useStore((s) => !!s.session && !s.session.messages.length && !s.activeRunId)
  const wunsch = useStore((s) => !s.session && !s.sessionLoading && !!s.wunschChat)
  const id = useStore((s) => s.session?.id)
  const lauf = useStore((s) => s.activeRunId)
  const schreibt = useStore((s) => !!s.activeRunId && !!s.liveContent)
  const runde = useLiveRunde()
  const [ab, setAb] = useState(() => Math.max(0, alle.length - ERST))
  const sc = useRef<HTMLDivElement>(null), vl = useRef<HTMLDivElement>(null), cp = useRef<HTMLDivElement>(null), oben = useRef<HTMLDivElement>(null), sf = useRef<HTMLElement>(null)
  const folg = useRef(true)
  const y0 = useRef(0), h0 = useRef(0) // letzter bekannter Stand: Ort und Hoehe des Inhalts
  const [weit, setWeit] = useState(false)
  const unten = (): void => { const el = sc.current; if (el) { el.scrollTop = el.scrollHeight; y0.current = el.scrollTop; h0.current = el.scrollHeight } }

  // Mitlaufen, bis jemand hochwischt; ganz unten wieder mitlaufen
  const rollt = (): void => {
    const el = sc.current
    if (!el) return
    const y = el.scrollTop
    const rest = el.scrollHeight - y - el.clientHeight
    // Geht eine Karte zu, wird der Inhalt kuerzer und der Browser rueckt selbst nach oben: das ist kein Hochwischen
    if (y < y0.current - 2 && el.scrollHeight >= h0.current) folg.current = false
    if (rest < 16) folg.current = true
    y0.current = y
    h0.current = el.scrollHeight
    const w = rest >= 130
    if (w !== weit) setWeit(w)
  }
  // Der Inhalt waechst (Text, neue Schritte, Bilder) oder das Eingabefeld wird hoeher: unten bleiben, wenn man unten war
  useLayoutEffect(() => {
    unten()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (cp.current) (sf.current?.parentElement ?? sf.current)?.style.setProperty('--k', `${cp.current.offsetHeight + 14}px`)
      if (folg.current && !textMarkiert()) unten() // beim Markieren bleibt der Text unter dem Finger stehen
    })
    for (const el of [vl.current, cp.current, sc.current]) if (el) ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => { const f = (): void => { folg.current = true; unten() }; document.addEventListener('forge:unten', f); return () => document.removeEventListener('forge:unten', f) }, [])
  // Aeltere Stuecke dazu, ohne dass der Text springt
  const hoehe = useRef(0)
  useEffect(() => {
    if (!oben.current || ab === 0) return
    const io = new IntersectionObserver((e) => { if (!e[0]?.isIntersecting || !sc.current) return; hoehe.current = sc.current.scrollHeight; setAb((a) => Math.max(0, a - DAZU)) }, { root: sc.current, rootMargin: '900px 0px 0px' })
    io.observe(oben.current)
    return () => io.disconnect()
  }, [ab])
  useLayoutEffect(() => { const el = sc.current; if (el && hoehe.current) { el.scrollTop += el.scrollHeight - hoehe.current; hoehe.current = 0; y0.current = el.scrollTop; h0.current = el.scrollHeight } }, [ab])
  // Zum ersten Mal da: nur das Ende zeigen
  const erst = useRef(false)
  useLayoutEffect(() => { if (!erst.current && alle.length) { erst.current = true; setAb(Math.max(0, alle.length - ERST)); requestAnimationFrame(unten) } }, [alle.length])
  useEffect(() => { if (id) { gesehen(id); return () => gesehen(id) } return undefined }, [id, lauf])

  useLayoutEffect(() => auswahlUebernehmen(vl.current), [alle, schreibt])

  // Zitate: die zitierten Stellen bleiben markiert, Antippen einer Karte springt hin (aeltere Stuecke werden dafuer eingehaengt)
  const zitate = useZitate(id)
  const nachrichten = useStore((s) => s.session?.messages ?? KEINE)
  useZitatMarken(zitate, nachrichten, ab)
  const hin = useCallback((z: Zitat): void => { if (imFenster(z) && zeigeStelle(z)) return; folg.current = false; setAb(0); requestAnimationFrame(() => springeZurStelle(z, getState().session?.messages ?? [])) }, [])
  const prLauf = useStore((s) => (id ? s.pruefer[id]?.runId : undefined))
  const geprueft = useMemo(() => endeVon(alle, prLauf), [alle, prLauf])
  // Unten kam etwas dazu, waehrend man weiter oben liest: der Knopf bekommt einen Punkt
  const [gelesen, setGelesen] = useState(0)
  useEffect(() => { if (!weit) setGelesen(alle.length) }, [weit, alle.length])
  const neuDa = weit && (alle.length > gelesen || schreibt)
  // Welle 84: eigene Nachrichten, die Forge noch nicht gelesen hat, stehen als Blase ganz unten. Ein laufender Schritt steht darueber, die Zeile
  // „Denkt nach“ bzw. „Liest …“ darunter - genau so liegen sie auch, wenn die Nachricht im Verlauf ist: Beim Einspeisen bewegt sich nichts.
  const blasen = useBlasen(nachrichten)
  const stand = useStand(blasen.length > 0)
  const wartetNur = useStore((s) => !s.liveStep && !s.liveReasoning && !geradeVon(s)?.call)
  const darunter = blasen.length > 0 && wartetNur
  const letzte = alle[alle.length - 1]
  const offeneGruppe = lauf && letzte?.art === 'gruppe' && !schreibt && !darunter ? letzte.key : null
  const klein = useCallback((e: React.TouchEvent) => { wisch.current = e.touches[0]!.clientY }, [])
  const wisch = useRef(0)
  return (
    <main className="sf" ref={sf}>
      <div className="sc" ref={sc} onScroll={rollt} data-zitat-raum="chat">
        <div ref={vl}>
          {ab > 0 && <div ref={oben} className="lade-oben"><Punkte /></div>}
          {laedt && <div className="ln still"><Punkte /><span className="t">Holt den Chat</span></div>}
          {wunsch && <p className="leer">Sobald dein PC da ist, erscheint der Chat hier von selbst.</p>}
          {leer && <p className="leer">Was soll Forge tun?</p>}
          {alle.slice(ab).map((s) => (s.key === offeneGruppe ? null : <Fragment key={s.key}><Teil s={s} hin={hin} />{id && s.key === geprueft && <PrueferZeile id={id} />}</Fragment>))}
          {lauf && schreibt && <LiveText key={`${lauf}-t${runde}`} runId={lauf} kanal="content" />}
          {lauf && !darunter && <Gerade k={offeneGruppe} />}
          {blasen.map((n, i) => <Wartet key={n.id} n={n} runId={n.von ? null : lauf} satz={i < blasen.length - 1 ? '' : n.von ? liestSatz({}) : stand} hin={hin} />)}
          {lauf && darunter && <Gerade k={null} />}
          {id && geprueft === null && <PrueferZeile id={id} />}
        </div>
      </div>
      <Vorlesen messages={nachrichten} wartend={blasen.length} satz={stand} />
      <div className="fd" />
      <button type="button" className={`dn${weit ? '' : ' aus'}`} aria-label={neuDa ? 'Zum Ende springen, dort ist etwas Neues' : 'Zum Ende springen'} tabIndex={weit ? 0 : -1} onClick={() => { ticken(); folg.current = true; const el = sc.current; el?.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' }) }}><Icon name="end" />{neuDa && <b className={lauf ? 'l' : ''} />}</button>
      <div className="cp" ref={cp} onTouchStart={klein} onTouchMove={(e) => { const t = document.querySelector<HTMLTextAreaElement>('#feld'); if (e.touches[0]!.clientY - wisch.current > 38 && !(e.target as Element).closest('.karte') && (t?.scrollTop ?? 0) <= 0) t?.blur() }}><Eingabe onHin={hin} /></div>
      <ZitatKnopf nachrichtVon={(i) => getState().session?.messages[i]} unten={() => (uiStand().seiten.length ? innerHeight - 20 : cp.current?.getBoundingClientRect().top ?? innerHeight)}
        onZitat={(z) => {
          if (!id) return
          ticken()
          if (!legeZitat(id, z)) { melde('Mehr Zitate passen nicht in eine Nachricht'); return }
          fensterZu() // aus einem Fenster zitiert: zurueck ans Eingabefeld, wo die Karte jetzt liegt
          document.querySelector<HTMLTextAreaElement>('#feld')?.focus({ preventScroll: true }) // im selben Tipp: die Tastatur geht auf
        }} />
    </main>
  )
}

/** Die Zeile des laufenden Blocks: ein Satz, drei Punkte, rechts leise die Tok/s. Danach wird sie zum Satz der Gruppe. */
function Gerade({ k }: { k: string | null }): React.JSX.Element | null {
  const g = useStore(geradeVon)
  const tok = useTempo(!!g)
  const seit = useStore((x) => x.waitSince ?? x.waitProgress?.at ?? null)
  if (!g) return null
  const wartet = /^Wartet auf deine/.test(g.text)
  return (
    <button type="button" className="ln" onClick={() => { ticken(); schritteFenster(k, true) }}>
      <Punkte /><span className="t cut" aria-live="polite"><Satz text={g.text} /></span><Icon name="right" className="cv" />
      <span className="r">{wartet ? '' : tok > 0 ? `${tok} Tok/s` : <Sekunden seit={seit} />}</span>
    </button>
  )
}
/** Es kommt noch nichts: ab 3 Sekunden steht dort, wie lange schon. */
function Sekunden({ seit }: { seit: number | null }): React.JSX.Element | null {
  useSekunden(seit !== null)
  const n = seit === null ? 0 : Math.floor((Date.now() - seit) / 1000)
  return n >= 3 ? <>{n < 60 ? `${n} Sek.` : `${Math.floor(n / 60)} Min. ${n % 60} Sek.`}</> : null
}
/** Unabhaengige Pruefung: eine Zeile hinter dem geprueften Auftrag. Ein Fehlschlag ohne Bericht verschwindet, sobald es weitergeht. */
function PrueferZeile({ id }: { id: string }): React.JSX.Element | null {
  const p = useStore((s) => s.pruefer[id])
  const weiter = useStore((s) => !!s.activeRunId || (!!p?.runId && s.runs.some((r) => r.sessionId === id && r.runId !== p.runId && r.startedAt > (p.updatedAt || p.startedAt))))
  const t = prueferSatz(p)
  if (!t || (p?.phase === 'fehler' && weiter)) return null
  return <button type="button" className="ln" onClick={() => prueferFenster(id)}>{p?.phase === 'laeuft' ? <Punkte /> : <Icon name="shield" />}<span className="t cut">{t}</span><Icon name="right" className="cv" /></button>
}

const Teil = memo(function Teil({ s, hin }: { s: Stueck; hin: (z: Zitat) => void }): React.JSX.Element | null {
  switch (s.art) {
    case 'ich': return <Ich s={s} hin={hin} />
    case 'text': return <div data-mi={s.index}><Text text={s.text} /></div>
    case 'gruppe': return <Gruppenzeile k={s.key} g={s.schritte} />
    case 'bilder': return <BilderReihe bilder={s.bilder} />
    case 'ende': return <Endzeile e={s.ende} />
    case 'schnitt': return <p className={`note${s.still ? ' still' : ''}`}>{s.text}</p>
    case 'wunsch': return <div className="wuensche">{s.zeilen.map((z, i) => <div key={i} className="ln wunsch" data-wunsch={z.art}><Icon name={WUNSCH[z.art]} /><span className="t">{z.wort}: {z.text}</span></div>)}</div>
  }
})
const WUNSCH: Record<WunschZeile['art'], 'clock' | 'check' | 'x' | 'plus'> = { gleich: 'clock', erledigt: 'check', nicht: 'x', dazu: 'plus' }
function Gruppenzeile({ k, g }: { k: string; g: Schritt[] }): React.JSX.Element {
  const x = gruppenSatz(g)
  const einer = g.length === 1 && g[0]!.art === 'gemerkt' && (g[0]!.refs?.[0] || g[0]!.pruefbefehl) ? g[0]! : null
  return (
    <button type="button" className="ln" onClick={() => { ticken(); if (einer) schrittFenster(einer); else schritteFenster(k, false) }}>
      <Icon name={x.symbol} /><span className="t cut"><Satz text={x.text} /></span>{x.schlecht > 0 && <Icon name="warn" className="w" />}<Icon name="right" className="cv" />
    </button>
  )
}
function Endzeile({ e }: { e: Extract<Stueck, { art: 'ende' }>['ende'] }): React.JSX.Element {
  const m = `ende-${e.runId}`
  return (
    <button type="button" className="ln" onClick={() => { ticken(); blattFenster('aenderungen', projektName(), e.runId) }}>
      <Icon name={e.gut ? 'check' : 'warn'} />
      <span className="t">{e.zahl !== undefined && <><Zahl wert={e.zahl} merken={`${m}-n`} /> </>}{e.text}</span>
      <PlusMinus plus={e.plus} minus={e.minus} merken={m} />
      <Icon name="right" className="cv" />
    </button>
  )
}

// ---- Eigene Nachricht -----------------------------------------------------------------------------------------------------------------------
function MeinBild({ b, onClick }: { b: ChatImage; onClick: () => void }): React.JSX.Element {
  const url = useBild({ name: b.name, datei: b.file }, 'klein')
  return <button type="button" aria-label={`${b.name} groß zeigen`} onClick={onClick}>{url && <img src={url} alt="" draggable={false} />}</button>
}
/** wartet (Welle 84) = Forge hat sie noch nicht gelesen: eigenes Menue und die Angabe darunter, sonst dieselbe Blase. */
function Ich({ s, hin, wartet }: { s: Extract<Stueck, { art: 'ich' }>; hin: (z: Zitat) => void; wartet?: { satz: string; menue: Parameters<typeof menue>[1] } }): React.JSX.Element {
  const lang = s.text.length > 1400
  const [ganz, setGanz] = useState(false)
  const weg = s.msg.delivery === 'failed'
  const bearbeiten = (): void => {
    const st = getState()
    if (!st.session) return
    const ab = runEditFrom(st.session.messages, st.activeRunId)
    if (st.activeRunId && ab >= 0 && s.index >= ab) {
      fenster({ name: 'Auftrag anhalten?', inhalt: <><p className="p">Forge arbeitet gerade daran. Zum Ändern hält der Auftrag an, und alles ab dieser Nachricht verschwindet aus dem Chat. Geänderte Dateien bleiben.</p><div className="acts"><Knopf haupt text="Anhalten und ändern" onClick={() => { fensterZu(); void editDuringRun({ messageIndex: s.index, createdAt: s.msg.createdAt, text: s.text.trim() }) }} /><Knopf text="Weiterlaufen lassen" onClick={fensterZu} /></div></> })
      return
    }
    holeZitate(st.session.id, alsEntwurf(s.zitate))
    appendDraft(st.session.id, s.text.trim())
  }
  return (
    <div className={`me${wartet ? ' wartet' : ''}`} data-mi={wartet ? undefined : s.index} data-zitat-art={wartet ? undefined : 'eigene'} onContextMenu={(e) => {
      if (!(getSelection()?.isCollapsed ?? true)) return
      e.preventDefault()
      if (wartet) return menue(e.currentTarget, wartet.menue, true)
      const id = getState().session?.id
      menue(e.currentTarget, [{ symbol: 'copy', text: 'Kopieren', klein: `gesendet ${wann(s.msg.createdAt)}`, tun: () => kopiere(s.text) }, { symbol: 'pen', text: 'Ändern und neu senden', tun: bearbeiten }, ...(id ? [{ symbol: 'branch' as const, text: 'Als neuen Chat abzweigen', tun: () => void abzweigen(id, s.index) }] : [])], true)
    }}>
      {s.notiz && <button type="button" className="nh" aria-label={`Notiz ${s.notiz.nr} zu „${s.notiz.name}“, Stelle zeigen`} onClick={() => { ticken(); blattFenster('vorschau', projektName(), undefined, s.notiz) }}><Icon name="aim" /><span className="cut">{s.notiz.name}</span></button>}
      {s.zitate && <ZitatBlock zitate={s.zitate} onHin={hin} />}
      {s.bilder.length > 0 && <div className="im">{s.bilder.map((b, i) => <MeinBild key={b.file + i} b={b} onClick={() => gross(s.bilder.map((x) => ({ name: x.name, datei: x.file })), i)} />)}</div>}
      {s.dateien.length > 0 && <div className="anh">{s.dateien.map((d) => <span key={d}><Icon name="clip" />{basename(d)}</span>)}</div>}
      <span className="mt">{lang && !ganz ? `${s.text.slice(0, 1200)} …` : s.text}</span>
      {lang && <button type="button" className="mehr" onClick={() => setGanz(!ganz)}>{ganz ? 'Weniger' : 'Alles zeigen'}</button>}
      {weg && <div className="nz"><Icon name="warn" /><span>Nicht zugestellt</span><button type="button" className="mehr" onClick={() => void resendFailed(s.msg.createdAt)}>Noch einmal senden</button></div>}
      {wartet?.satz && <span className="liest">{wartet.satz}</span>}
    </div>
  )
}

// ---- Nachricht, die Forge noch nicht gelesen hat (Welle 84, SPEC.md 3.18a) --------------------------------------------------------------------
type Blase = SteerNote & { von?: string }
const NICHTS: never[] = []
function useBlasen(messages: ChatMessage[]): Blase[] {
  const lauf = useStore((s) => (s.activeRunId ? s.steering[s.activeRunId] ?? NICHTS : NICHTS))
  const folgt = useStore((s) => (s.session ? s.folgt[s.session.id] ?? NICHTS : NICHTS))
  return useMemo(() => (lauf.length || folgt.length ? wartendeBlasen<Blase>([...folgt, ...lauf], messages) : NICHTS), [lauf, folgt, messages])
}
/** Worauf sie wartet. Ein kurzer Schritt aendert den Satz nicht. */
function useStand(an: boolean): string {
  const schlange = useStore((s) => an && s.runs.find((r) => r.runId === s.activeRunId)?.status === 'queued')
  const seit = useStore((s) => (an && offenerSchritt(s.session?.messages) ? Object.values(s.toolMeta).reduce((n, t) => (t.status === 'running' && t.at ? Math.max(n, t.at) : n), 0) : 0))
  useSekunden(!!seit)
  return liestSatz({ schlange, schritt: !!seit && Date.now() - seit >= SCHRITT_DAUERT_MS })
}
/** runId null = der naechste Auftrag beginnt gerade damit: nichts mehr zu ändern. */
function Wartet({ n, runId, satz, hin }: { n: Blase; runId: string | null; satz: string; hin: (z: Zitat) => void }): React.JSX.Element {
  const s = useMemo(() => { const zitate = zitateZu(n.text); return eigenes(alsNachricht({ ...n, ...(zitate ? { zitate } : {}) }), -1, n.id) }, [n])
  const zurueck = (danach?: () => void): void => { ticken(); void steerCancel(runId!, n.id).then((ok) => { if (ok) danach?.() }) }
  return (
    <Ich s={s} hin={hin} wartet={{ satz, menue: [
      { symbol: 'copy', text: 'Kopieren', tun: () => kopiere(s.text) },
      ...(runId ? [
        { symbol: 'up' as const, text: 'Jetzt senden', klein: 'Wartet nicht, bis Forge fertig geschrieben hat', tun: () => { ticken(); void steerNow(runId, n.id) } },
        { symbol: 'pen' as const, text: 'Ändern', klein: 'Kommt zurück ins Eingabefeld', tun: () => { const b = beigabenVon(n.id), id = getState().session?.id; zurueck(() => { if (id) insFeld(id, { text: n.text, ...b }) }) } },
        { symbol: 'x' as const, text: 'Zurückziehen', klein: 'Forge liest sie dann nicht', tun: () => zurueck() }
      ] : [])
    ] }} />
  )
}
/** Fuer den Vorleser: dass die Nachricht wartet, die Antwort darauf und jeder neue Stand des Wunsches. Zu sehen ist nichts davon. */
function Vorlesen({ messages, wartend, satz }: { messages: ChatMessage[]; wartend: number; satz: string }): React.JSX.Element {
  const lauf = useStore((s) => s.activeRunId)
  const t = useMemo(() => vorleseSatz(messages, lauf, wartend, satz), [messages, lauf, wartend, satz])
  return <div className="nur-vor" role="status">{t}</div>
}
