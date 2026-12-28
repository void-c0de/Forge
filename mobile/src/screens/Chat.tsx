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
import { endeVon, gruppenSatz, type Schritt, type Stueck } from '../lib/stuecke'
import type { ChatImage, ChatMessage, SessionSummary } from '../lib/types'
import { useLiveRunde, useTempo } from '../state/laufend'
import { editDuringRun, getState, go, resendFailed, retitleChat, toggleArchive, togglePin, useStore } from '../state/store'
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
import { holeZitate, legeZitat, textMarkiert, useZitate } from '../lib/zitat'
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
  const letzte = alle[alle.length - 1]
  const offeneGruppe = lauf && letzte?.art === 'gruppe' && !schreibt ? letzte.key : null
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
          {lauf && <Gerade k={offeneGruppe} />}
          {id && geprueft === null && <PrueferZeile id={id} />}
        </div>
      </div>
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
    case 'schnitt': return <p className="note">{s.text}</p>
  }
})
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
function Ich({ s, hin }: { s: Extract<Stueck, { art: 'ich' }>; hin: (z: Zitat) => void }): React.JSX.Element {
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
    <div className="me" data-mi={s.index} data-zitat-art="eigene" onContextMenu={(e) => {
      if (!(getSelection()?.isCollapsed ?? true)) return
      e.preventDefault()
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
    </div>
  )
}
