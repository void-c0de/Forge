// Startseite: groß "Chats", PC-Zeile, "Zuletzt" (die 4 neuesten), je Ordner eine Zeile (zu, bis man sie oeffnet). Ohne PC bleibt die Seite,
// wie sie ist, mit der Liste vom letzten Mal. Noch nie gekoppelt: PCs im Heimnetz antippen (Vorlage: draw/start in quelle/handy/logik.js).
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import Titel from '../components/Titel'
import { Umordnen } from '../components/Umordnen'
import { umbenennenFenster } from '../blatt/Einzelheiten'
import { koppelFenster, linkFenster, neuNoetig, nurWeg, pcFenster, pcZeile, scanne, wechsle } from '../blatt/Pc'
import { NeuZeichen, UpdateKarte } from '../blatt/Update'
import { basename } from '../lib/format'
import { istNeu } from '../lib/gesehen'
import { chatPlace } from '../lib/project-root'
import { chatTitel, groupAppSessions, NO_PROJECT, zuletzt } from '../lib/sessions'
import { standVon } from '../lib/stand'
import type { ProjectChatsAction, SessionSummary } from '../lib/types'
import { andereSuchen, deleteProject, go, retitleChat, toggleArchive, togglePin, useStore, verbindungsText } from '../state/store'
import { loeschen } from '../state/taten'
import { fenster, fensterZu, menue, weiter } from '../state/ui'
import { neuerChat, oeffneChat } from '../ui/gehen'
import { Gruppe, Knopf, Punkte, Rund, usePuls, Zeig } from '../ui/Teile'

/** Eine Chatzeile. Wischen nach rechts macht ui/ebenen.ts (data-id). */
export const ChatZeile = memo(function ChatZeile({ s, ordner, zweig, k }: { s: SessionSummary; ordner: string; zweig?: boolean; k: string }): React.JSX.Element {
  const runs = useStore((x) => x.runs)
  const permissions = useStore((x) => x.permissions)
  const asks = useStore((x) => x.asks)
  const st = standVon(s, { runs, permissions, asks, neu: istNeu(s.id, s.lastRun?.endedAt) })
  return (
    <div className={`rw${zweig ? ' zweig' : ''}`} data-id={s.id} data-k={k}>
      <div className="ak" aria-hidden><Icon name="pin" /><Icon name="archive" /></div>
      <button type="button" className="ch" onClick={() => oeffneChat(s.id)} onContextMenu={(e) => { e.preventDefault(); chatMenue(e.currentTarget, s) }}>
        <span>
          <span className="t cut">{s.pinned && <Icon name="pin" />}<Titel title={chatTitel(s.title)} vonForge={!s.titleManual} /></span>
          <small className="zst"><span className="cut">{ordner}</span><span className="cut">{'\u00a0· '}{st.text}</span></small>
        </span>
        <span className={`dt ${st.punkt}`} />
      </button>
    </div>
  )
})

/** Lange druecken: anheften, umbenennen, archivieren, loeschen. */
function chatMenue(el: Element, s: SessionSummary): void {
  menue(el, [
    { symbol: 'pin', text: s.pinned ? 'Lösen' : 'Anheften', tun: () => void togglePin(s) },
    { symbol: 'pen', text: 'Umbenennen', tun: () => umbenennenFenster(s.id, s.title) },
    { symbol: 'again', text: 'Titel neu finden', tun: () => void retitleChat(s.id) },
    null,
    { symbol: 'archive', text: s.archived ? 'Aus dem Archiv holen' : 'Archivieren', tun: () => void toggleArchive(s) },
    { symbol: 'trash', text: 'Löschen', rot: true, tun: () => loeschFenster(s) }
  ], true)
}
export function loeschFenster(s: SessionSummary): void {
  fenster({
    name: 'Chat löschen?', inhalt: (
      <>
        <p className="p">„{chatTitel(s.title)}“ wird am PC gelöscht. Was Forge daraus gelernt hat, bleibt. Deine Dateien bleiben unberührt.</p>
        <div className="acts"><Knopf haupt text="Löschen" onClick={() => { fensterZu(); void loeschen(s) }} /><Knopf text="Lieber archivieren" onClick={() => { fensterZu(); void toggleArchive(s) }} /></div>
      </>)
  })
}
/** Lange auf einen Ordner druecken: neuer Chat darin, aus der Liste nehmen (der Ordner am PC bleibt). */
function ordnerFenster(cwd: string, name: string, n: number): void {
  const los = (was: ProjectChatsAction): void => { fensterZu(); void deleteProject(cwd, was) }
  const wirklich = { name: 'Wirklich löschen?', inhalt: <><p className="p">{n} {n === 1 ? 'Chat' : 'Chats'} in „{name}“ {n === 1 ? 'wird' : 'werden'} gelöscht. Vom Handy aus lässt sich das nicht zurücknehmen.</p><div className="acts"><Knopf haupt text="Löschen" onClick={() => los('delete')} /></div></> }
  fenster({
    name, inhalt: (
      <>
        <p className="note">{cwd}</p>
        <Gruppe><Zeig symbol="plus" text={`Neuer Chat in ${name}`} onClick={() => void neuerChat(cwd)} /></Gruppe>
        <Gruppe>
          <Zeig symbol="minus" text="Aus der Liste nehmen" klein={n ? `${n} ${n === 1 ? 'Chat zieht' : 'Chats ziehen'} zu „Ohne Ordner“ um` : 'Der Ordner am PC bleibt, wie er ist'} onClick={() => los('move')} />
          {n > 0 && <Zeig symbol="trash" rot text="Samt Chats löschen" klein="Der Ordner am PC und Gelerntes bleiben" onClick={() => weiter(wirklich)} />}
        </Gruppe>
      </>)
  })
}

const ortName = (s: SessionSummary, projects: readonly string[]): string => { const o = chatPlace(s, projects); return o.kind === 'project' ? basename(o.cwd) : 'ohne Ordner' }

function Suche(): React.JSX.Element {
  const [q, setQ] = useState('')
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const treffer = useMemo(() => { const g = groupAppSessions(sessions, q, projects); return [...g.groups.flatMap((x) => x.items), ...g.archived] }, [sessions, q, projects])
  return (
    <>
      <div className="nt fest"><input className="kbd" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titel oder Ordner" aria-label="Chats suchen" enterKeyHint="search" /></div>
      <div className="inset">{treffer.slice(0, 80).map((s) => <ChatZeile key={s.id} k={`s${s.id}`} s={s} ordner={`${ortName(s, projects)}${s.archived ? ', Archiv' : ''}`} />)}</div>
      {!treffer.length && <p className="leer">Nichts gefunden.</p>}
    </>
  )
}
function Archiv(): React.JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const l = groupAppSessions(sessions, '', projects).archived
  if (!l.length) return <p className="leer">Nichts im Archiv. Wische in der Liste einen Chat weit nach rechts, dann landet er hier.</p>
  return <><p className="note">Lange drücken holt einen Chat zurück in die Liste.</p><div className="inset">{l.map((s) => <ChatZeile key={s.id} k={`a${s.id}`} s={s} ordner={ortName(s, projects)} />)}</div></>
}

/** Das „⋮“ im Kopf der Startseite und der Einstellungen (Entwurf: docs/design/quelle/handy/logik.js, kopf). */
export const kopfMenue = (knopf: Element): void => menue(knopf, [
  { symbol: 'chat', text: 'Neuer Chat', tun: () => void neuerChat('') },
  { symbol: 'archive', text: 'Archivierte Chats', tun: () => fenster({ name: 'Archiv', voll: true, inhalt: <Archiv /> }) }
], true)

function NeuFeld(): React.JSX.Element {
  const da = useStore((s) => s.conn === 'connected')
  const [t, setT] = useState('')
  return (
    <form className="nt" onSubmit={(e) => { e.preventDefault(); const x = t.trim(); setT(''); (document.activeElement as HTMLElement | null)?.blur(); void neuerChat('', x).then((ok) => { if (!ok) setT((jetzt) => jetzt || x) }) }}>
      <Rund className="" name="plus" label="Neuer Chat mit Fotos oder Dateien" aus={!da} onClick={() => { void neuerChat('').then((ok) => ok && setTimeout(() => document.querySelector<HTMLElement>('.chat .br .c')?.click(), 340)) }} />
      <input id="neu" value={t} onChange={(e) => setT(e.target.value)} placeholder={da ? 'Neuer Chat' : 'Sobald dein PC da ist'} aria-label="Neuer Chat" disabled={!da} enterKeyHint="send" />
      <button type="submit" className="go" aria-label="Senden" disabled={!da}><Icon name="up" /></button>
    </form>
  )
}

export function Start({ aktiv }: { aktiv: boolean }): React.JSX.Element {
  const v = useStore((s) => s.verbindung)
  const nie = useStore((s) => s.screen === 'pair') || v.art === 'nie_gekoppelt'
  return (
    <>
      <header className="hd">
        {nie && v.art !== 'nie_gekoppelt'
          ? <Rund name="back" label="Zurück zu den Chats" onClick={() => go('sessions')} />
          : !nie && <Rund name="laptop" label="PC und Verbindung" onClick={() => pcFenster(v.pc)} />}
        <span className="sp" />
        {!nie && (
          <div className="gr">
            <Rund className="" name="search" label="Chats suchen" onClick={() => fenster({ name: 'Suchen', voll: true, inhalt: <Suche /> })} />
            <Rund className="" name="mehr" label="Mehr" onClick={(e) => kopfMenue(e.currentTarget)} />
          </div>
        )}
        {nie && <NeuZeichen />}
      </header>
      <div className="tz"><h1 className="big">{nie ? 'Verbinden' : 'Chats'}</h1>{!nie && <NeuZeichen />}</div>
      <main className="sf">
        {nie ? <Verbinden /> : <Liste aktiv={aktiv} />}
        {!nie && <><div className="fd" /><NeuFeld /></>}
      </main>
    </>
  )
}

function Verbinden(): React.JSX.Element {
  const v = useStore((s) => s.verbindung)
  // Auch wenn schon ein PC verbunden ist, wird hier nach weiteren gesucht; beim Verlassen ist damit Schluss
  useEffect(() => { andereSuchen(true); return () => andereSuchen(false) }, [])
  const ohneWlan = v.netz === 'mobil' || v.netz === 'keins'
  // Gerade per QR-Code oder Link gekoppelt und noch nie verbunden (nicht: die Suche nach dem alten PC)
  const frisch = !!v.pc && v.zuletzt === null
  const verbindet = frisch && v.art === 'sucht' && <div className="ln still" role="status"><Punkte /><span className="t">Verbindet mit {v.pc}</span></div>
  const fehler = frisch && v.art === 'nicht_erreichbar' && nurWeg(v) ? `${verbindungsText(v)}${v.hinweis || ohneWlan ? '' : ' Ist der PC an und Forge geöffnet?'}` : v.fehler
  return (
    <div className="sc">
      <UpdateKarte />
      <div className="p mk">
        <p>Forge auf dem Handy arbeitet mit Forge auf deinem PC zusammen.</p>
        <p>Schalte am PC unter Einstellungen → System „Zugriff vom Handy“ ein. Beide müssen einmal im selben WLAN sein.</p>
      </div>
      {v.gefunden.length > 0
        ? <><div className="se">Im Heimnetz gefunden</div><Gruppe>{v.gefunden.map((p) => {
          const bekannt = v.weitere.some((w) => w.id === p.pcId)
          if (p.pcId === v.pcId) return <Zeig key={p.pcId + p.host} symbol="laptop" text={p.name} {...(neuNoetig(v) ? { klein: 'Antippen zum Neuverbinden', onClick: () => koppelFenster(p) } : { klein: 'Mit diesem PC ist das Handy schon gekoppelt', onClick: () => go('sessions') })} />
          return <Zeig key={p.pcId + p.host} symbol="laptop" text={p.name} klein={bekannt ? 'Schon gekoppelt, antippen zum Wechseln' : 'Antippen zum Verbinden'} onClick={() => (bekannt ? wechsle(p.pcId, p.name) : koppelFenster(p))} />
        })}</Gruppe>{verbindet}</>
        : verbindet || (ohneWlan ? <p className="note" style={{ marginTop: 14 }}>Das Handy ist gerade nicht im WLAN. Zum ersten Verbinden braucht es das WLAN deines PCs.</p>
          : <div className="ln still" role="status"><Punkte /><span className="t">Sucht im Heimnetz</span></div>)}
      {fehler && <p className="note schlecht">{fehler}</p>}
      <div className="se">Nichts gefunden?</div>
      <Gruppe><Zeig symbol="qr" text="QR-Code scannen" onClick={() => void scanne()} /><Zeig symbol="link" text="Link einfügen" onClick={linkFenster} /></Gruppe>
    </div>
  )
}

function Liste({ aktiv }: { aktiv: boolean }): React.JSX.Element {
  const v = useStore((s) => s.verbindung)
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const [offen, setOffen] = useState<ReadonlySet<string>>(() => new Set())
  const kasten = useRef<HTMLDivElement>(null)
  const da = v.art === 'verbunden'
  // Kommt der PC zurueck, wird der Punkt mit einem kleinen Plopp gruen
  const [plopp, setPlopp] = useState(false)
  const war = useRef(da)
  const punkt = useRef<HTMLSpanElement>(null)
  usePuls(punkt, v.art === 'sucht') // sucht: der Punkt atmet
  useEffect(() => {
    const kam = da && !war.current
    war.current = da
    if (!kam) return
    setPlopp(true)
    const t = setTimeout(() => setPlopp(false), 600)
    return () => clearTimeout(t)
  }, [da])

  const { groups } = useMemo(() => groupAppSessions(sessions, '', projects, true), [sessions, projects])
  const neueste = useMemo(() => zuletzt(sessions, 4), [sessions])
  const folge = [...neueste.map((s) => s.id), ...groups.map((g) => `${g.key}:${offen.has(g.key) ? g.items.map((s) => s.id).join(',') : ''}`)].join('|')
  const um = (k: string): void => setOffen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const klein = pcZeile(v)
  return (
    <div className="sc" ref={kasten}>
      <Umordnen kasten={kasten} folge={folge} still={!aktiv} />
      <UpdateKarte />
      <button type="button" className={`pc ${da ? 'an' : v.art === 'sucht' ? 'sucht' : 'aus'}`} onClick={() => pcFenster(v.pc)}>
        <span ref={punkt} className={`o${plopp ? ' neu' : ''}`}><Icon name="laptop" /></span>
        <span className="n">{v.pc || 'PC'}{klein && <small>{klein}</small>}</span><Icon name="down" />
      </button>
      {neueste.length > 0 && <div className="se">Zuletzt</div>}
      <div className={da ? undefined : 'ohne'}>{neueste.map((s) => <ChatZeile key={s.id} k={`c${s.id}`} s={s} ordner={ortName(s, projects)} />)}</div>
      {!groups.length && da && <p className="leer">Noch keine Chats. Schreib unten, was du brauchst.</p>}
      {groups.map((g) => {
        const auf = offen.has(g.key)
        const ohne = g.key === NO_PROJECT
        const name = ohne ? 'Ohne Ordner' : g.title
        return (
          <section key={g.key} data-k={`o${g.key}`} data-block="">
            <button type="button" className="se" aria-expanded={auf} onClick={() => um(g.key)} onContextMenu={(e) => { e.preventDefault(); if (!ohne) ordnerFenster(g.key, name, g.items.length) }}>
              <Icon name={ohne ? 'chat' : 'folder'} />{name}<span className="zz">{g.items.length}</span><Icon name="down" className="cv" />
            </button>
            {auf && (
              <div className={da ? undefined : 'ohne'}>
                {!ohne && da && <button type="button" className="hier" onClick={() => void neuerChat(g.key)}><Icon name="plus" />Neuer Chat in {name}</button>}
                {!g.items.length && !da && <p className="note">Noch keine Chats</p>}
                {g.items.map((s) => <ChatZeile key={s.id} k={`${g.key}:${s.id}`} s={s} ordner={ohne ? 'ohne Ordner' : name} zweig={g.zweige.has(s.id)} />)}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
