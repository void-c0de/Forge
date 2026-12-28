// App-Update: Karte ganz oben auf der Startseite (geht in jedem Zustand, auch ohne PC), Neuigkeiten und die Einstellungen dazu.
// Das Fenster „Forge ist aktualisiert“ sieht aus wie am PC (freigegebener Entwurf, Welle 78); die Regeln stehen in src/core/neuigkeiten.ts.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ForgeZeichen } from '../../../src/renderer/src/components/ui/ForgeZeichen'
import { ausgabeText, type Ausgabe } from '../../../src/core/ausgabe'
import { Icon } from '../components/Icon'
import { ticken } from '../lib/native'
import { NEWS, NEWS_DAVOR, newsKopf, newsMonate, newsPunkt, newsSuche, newsTag, newsZeichen, newsZeile, type NewsEntry, type NewsStueck, type NewsZiel } from '../lib/neuigkeiten'
import { getNewsState, newsAuto, newsAutoSetzen, newsEntschieden, newsHot, newsLesen, newsNeu, useNews } from '../lib/news-store'
import { ZUGANG_NUR_WENN_PRIVAT, ZUGANG_SATZ } from '../../../src/core/update-pause'
import { fmtBytes, progressPct, resultLine, tokenLine, versionLine } from '../lib/update-view'
import { cancelUpdate, checkUpdates, getState, go, installUpdate, openInstallSettings, setUpdateAuto, setUpdateToken, useStore } from '../state/store'
import { fenster, fensterZu, uiStand, useUi, weiter, type Seite } from '../state/ui'
import { Gruppe, Knopf, Schalter, Wert, Zeig } from '../ui/Teile'

const auf = (s: Seite): void => { if (uiStand().seiten.length) weiter(s); else fenster(s) }

export function UpdateKarte(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const o = u?.available
  if (!u || !o) return null
  const laedt = u.phase === 'downloading' || u.phase === 'verifying'
  const titel = u.needsPermission ? 'Android fragt einmal nach' : laedt ? (u.phase === 'verifying' ? 'Wird geprüft' : 'Wird geladen') : u.phase === 'installing' ? 'Android übernimmt' : u.phase === 'ready' ? 'Bereit zum Installieren' : 'Update ist da'
  const klein = u.needsPermission ? 'Forge darf sich dann selbst aktualisieren' : u.phase === 'ready' ? 'Android fragt gleich einmal nach' : u.message && u.phase === 'error' ? u.message : `${ausgabeText(o)}${o.size ? `, ${fmtBytes(o.size)}` : ''}`
  return (
    <div className="kg up">
      <div>
        <Icon name="lade" />
        <button type="button" className="t" aria-label={`${titel}. Neuigkeiten zeigen`} onClick={() => auf(updateSeite({ frisch: o.news?.length ? o.news : [{ titel: '', punkte: o.changes }], build: o.build, hotfix: o.hotfix, aelter: o.olderOmitted }))}>
          {titel}{laedt ? <span className="bar" role="progressbar" aria-valuenow={progressPct(u.progress)}><i className="l" style={{ width: `${progressPct(u.progress)}%` }} /></span> : <small>{klein}</small>}
        </button>
        {u.needsPermission ? <Knopf haupt text="Erlauben" onClick={() => void openInstallSettings()} />
          : laedt ? <Knopf text="Anhalten" onClick={() => void cancelUpdate()} />
          : <Knopf haupt text={u.phase === 'ready' ? 'Installieren' : u.phase === 'error' ? 'Noch einmal' : 'Laden'} aus={u.phase === 'installing'} onClick={() => void installUpdate()} />}
      </div>
    </div>
  )
}

// ---- Neuigkeiten ---------------------------------------------------------------------------------------------------------------------
/** Der laufende Build der App (0 = selbst gebaut, dann ohne Nummer). */
const EIGEN: Ausgabe = { build: typeof __FORGE_BUILD__ === 'number' ? __FORGE_BUILD__ : 0, hotfix: typeof __FORGE_HOTFIX__ === 'number' ? __FORGE_HOTFIX__ : 0 }
const zeileVon = (e: NewsEntry): string => newsZeile(e, 'handy', e.id === NEWS[0]?.id ? EIGEN : 0)

/** Ein Update, das erst noch geladen wird: aus dem Manifest, bei alten Manifesten nur die Liste der Änderungen (ohne Titel). */
type FrischesUpdate = Partial<Omit<NewsEntry, 'titel' | 'punkte'>> & { titel: string; punkte: readonly string[] }
interface Aufruf {
  frisch?: readonly FrischesUpdate[]
  /** Build (und Hotfix), der geladen werden kann. */
  build?: number
  hotfix?: number
  /** Es gab noch mehr, als in der Liste steht. */
  aelter?: boolean
}
type Gehe = (z: NewsZiel) => void

/** Eine Zeile kurz hervorheben, zu der ein Verweis geführt hat. */
function zeigeOrt(wahl: string): void {
  setTimeout(() => {
    const e = document.querySelector<HTMLElement>(wahl)
    if (!e) return
    e.scrollIntoView?.({ block: 'center' })
    e.focus({ preventScroll: true })
    e.classList.add('ort-da')
    setTimeout(() => e.classList.remove('ort-da'), 2000)
  }, 60)
}
/** „Einstellungen unter System“ gibt es am Handy nicht. Hier stehen die Neuigkeiten direkt in den Einstellungen, „Jetzt suchen“ unter „App-Update“. */
function hin(ziel: NewsZiel): void {
  fensterZu()
  go('set')
  if (ziel === 'updateSuche') { updateFenster(); zeigeOrt('.fe [data-ort=suche]') } else zeigeOrt('[data-ebene=set] [data-ort=neuigkeiten]')
}

function Stuecke({ s, gehe }: { s: readonly NewsStueck[]; gehe: Gehe }): React.JSX.Element {
  return <>{s.map((x, i) => (x.ziel ? <button key={i} type="button" className="hin" onClick={() => gehe(x.ziel!)}>{x.text}</button> : <Fragment key={i}>{x.text}</Fragment>))}</>
}
/** Stichpunkte: groß mit Linien dazwischen (erster Satz hell, Rest ruhiger) oder klein. „Handy: …“ wird zum Schild davor. */
function Stichpunkte({ punkte, gross = false, gehe }: { punkte: readonly string[]; gross?: boolean; gehe: Gehe }): React.JSX.Element {
  return (
    <ul className={gross ? 'jetzt' : 'klein'}>{punkte.map((p, i) => {
      const z = newsPunkt(p, gross)
      return <li key={i}>{z.schild && <i className="wo">{z.schild}</i>}<Stuecke s={z.satz} gehe={gehe} />{z.rest.length > 0 && <> <span><Stuecke s={z.rest} gehe={gehe} /></span></>}</li>
    })}</ul>
  )
}
/** Eines der Updates vor dem neuesten. Bei mehr als vier Punkten stehen zuerst drei da. */
function Davor({ e, gehe }: { e: NewsEntry; gehe: Gehe }): React.JSX.Element {
  const [alle, setAlle] = useState(e.punkte.length <= 4)
  return (
    <section className="davor">
      {e.titel && <h3>{e.titel}<time>{zeileVon(e)}</time></h3>}
      <Stichpunkte punkte={alle ? e.punkte : e.punkte.slice(0, 3)} gehe={gehe} />
      {!alle && <button type="button" className="rest" onClick={(ev) => { ev.currentTarget.closest<HTMLElement>('.fe')?.focus({ preventScroll: true }); setAlle(true) }}>Noch {e.punkte.length - 3} Punkte zeigen</button>}
    </section>
  )
}
/** Zeile zum Aufklappen. Der Inhalt entsteht erst beim ersten Öffnen, sonst stünden alle alten Texte unsichtbar da. */
function Klappe({ offen, um, haupt, kopf, children }: { offen: boolean; um: () => void; haupt?: boolean; kopf: ReactNode; children: ReactNode }): React.JSX.Element {
  const war = useRef(false)
  if (offen) war.current = true
  return (
    <>
      <button type="button" className={`ar${haupt ? ' haupt' : ''}`} aria-expanded={offen} onClick={um}><Icon name="right" />{kopf}</button>
      <div className={`auf-zu${offen ? ' auf' : ''}`}><div>{war.current && children}</div></div>
    </>
  )
}
/** So viel Platz soll unter dem Suchfeld für die Treffer bleiben (px). */
const PLATZ_TREFFER = 160
/** Ältere Updates: Suchfeld, darunter nach Monat. */
function Archiv({ liste, gehe }: { liste: readonly NewsEntry[]; gehe: Gehe }): React.JSX.Element {
  const [q, setQ] = useState('')
  const [offen, setOffen] = useState<ReadonlySet<string>>(() => new Set())
  const treffer = useMemo(() => newsSuche(liste, q), [liste, q])
  // Wenige Treffer stehen gleich offen da
  const suche = (w: string): void => { const t = newsSuche(liste, w); setQ(w); setOffen(new Set(w.trim() && t.length < 4 ? t.map((e) => e.id) : [])) }
  const um = (id: string): void => setOffen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Mit offener Tastatur lägen die Treffer unsichtbar unter dem Rand: Dann rückt das Feld nach oben. Zweites Mal, wenn die Treffer aufgeklappt sind.
  const feld = useRef<HTMLLabelElement>(null)
  useEffect(() => {
    if (!q) return
    const hoch = (): void => {
      const kasten = feld.current?.closest('.sb')
      if (!kasten) return
      const f = feld.current!.getBoundingClientRect(), k = kasten.getBoundingClientRect()
      if (k.bottom - f.bottom < PLATZ_TREFFER) kasten.scrollTop += f.top - k.top - 8
    }
    hoch()
    const t = setTimeout(hoch, 260)
    return () => clearTimeout(t)
  }, [q])
  return (
    <>
      <label ref={feld} className="finden"><Icon name="search" /><input className="kbd" type="search" value={q} placeholder="Ältere Updates durchsuchen" aria-label="Ältere Updates durchsuchen" enterKeyHint="search" autoComplete="off"
        onChange={(e) => suche(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); suche('') } else if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
      {newsMonate(treffer).map((g) => (
        <section key={g.monat}>
          <h3 className="monat">{g.monat}<span>{g.eintraege.length}</span></h3>
          {g.eintraege.map((e) => (
            <div key={e.id} className="e"><Klappe offen={offen.has(e.id)} um={() => um(e.id)} kopf={<span>{e.titel}<time>{zeileVon(e)}</time></span>}><Stichpunkte punkte={e.punkte} gehe={gehe} /></Klappe></div>
          ))}
        </section>
      ))}
      <p className="leer" role="status" hidden={treffer.length > 0}>Nichts gefunden.</p>
    </>
  )
}
/**
 * Inhalt des Fensters: das neueste Update groß, die drei davor, der Rest unter „Ältere Updates“. grenze: Stelle, vor der „Ab hier kennst
 * du alles schon“ steht. Mit frisch (Update-Karte, noch nicht geladen) stehen dessen Neuigkeiten oben, darunter alles, was schon da ist.
 */
export function Neuigkeiten({ frisch, aelter, grenze = null }: Aufruf & { grenze?: number | null }): React.JSX.Element {
  const [offen, setOffen] = useState(false)
  const neue = frisch?.length ?? 0
  const liste = useMemo<readonly NewsEntry[]>(() => (frisch?.length ? [...frisch.map((n, i) => ({ id: `frisch-${i}`, datum: '', ...n, punkte: [...n.punkte] })), ...NEWS.filter((e) => !frisch.some((n) => n.id === e.id))] : NEWS), [frisch])
  const bis = Math.max(1 + NEWS_DAVOR, neue)
  const aeltere = useMemo(() => liste.slice(bis), [liste, bis])
  const linie = neue || grenze
  const gehe: Gehe = (z) => { if (!neue) newsLesen(); hin(z) }
  const mehr = (i: number): ReactNode => aelter && i === neue - 1 && <p className="und">… und ältere Änderungen</p>
  const neu = liste[0]
  if (!neu) return <p className="leer">Noch keine Neuigkeiten.</p>
  return (
    <>
      {neu.titel && <h2>{neu.titel}</h2>}
      <Stichpunkte gross punkte={neu.punkte} gehe={gehe} />
      {mehr(0)}
      {liste.slice(1, bis).map((e, i) => <Fragment key={e.id}>{i + 1 === linie && <div className="grenze">{neue ? 'Ab hier hast du alles schon' : 'Ab hier kennst du alles schon'}</div>}<Davor e={e} gehe={gehe} />{mehr(i + 1)}</Fragment>)}
      {aeltere.length > 0 && (
        <section className="alt">
          <Klappe haupt offen={offen} um={() => setOffen(!offen)} kopf={<><span>Ältere Updates</span><span>{aeltere.length}</span></>}><Archiv liste={aeltere} gehe={gehe} /></Klappe>
        </section>
      )}
    </>
  )
}

function seite(o: { titel: string; zeile: string; inhalt: ReactNode; hinweis?: string; knopf: string; tun: () => void }): Seite {
  return {
    name: o.titel, klasse: 'nf', inhalt: o.inhalt,
    kopf: <><ForgeZeichen size={34} /><div className="nk"><h2>{o.titel}</h2>{o.zeile && <small>{o.zeile}</small>}</div></>,
    fuss: <>{o.hinweis && <span>{o.hinweis}</span>}<button type="button" onClick={() => { ticken(); o.tun() }}>{o.knopf}</button></>
  }
}
/** Update-Karte, vor dem Laden: Was bringt es? */
export function updateSeite(a: Aufruf): Seite {
  const tag = newsTag(a.frisch?.[0]?.datum ?? '')
  return seite({ titel: `Neu in ${ausgabeText({ build: a.build ?? 0, hotfix: a.hotfix })}`, zeile: [tag, 'Noch nicht installiert'].filter(Boolean).join('. '), inhalt: <Neuigkeiten {...a} />, knopf: 'Schließen', tun: fensterZu })
}
/**
 * Das Fenster nach einem Update. selbst: beim ersten Start; gelesen ist es erst mit „Alles klar“. zeichen: „Neuigkeiten“ auf der Startseite
 * angetippt, gilt sofort als gelesen. nachlesen: aus den Einstellungen, ohne „seit dem letzten Mal“.
 */
export function neuigkeitenFenster(wie: 'selbst' | 'zeichen' | 'nachlesen' = 'nachlesen'): void {
  const erneut = wie === 'nachlesen'
  const { anzahl, grenze } = newsNeu() // vor dem Merken fragen
  if (wie !== 'selbst') newsLesen()
  auf(seite({
    ...newsKopf({ seite: 'handy', eigenerBuild: EIGEN, anzahl, erneut }),
    inhalt: <Neuigkeiten grenze={erneut ? null : grenze} />,
    ...(erneut ? { knopf: 'Schließen', tun: fensterZu } : { hinweis: 'Zum Nachlesen: Einstellungen, Neuigkeiten', knopf: 'Alles klar', tun: () => { newsLesen(); fensterZu() } })
  }))
}

/** Stört das Fenster gerade? Frage oder Freigabe offen, Koppeln, ein Chat (auch aus einer Benachrichtigung), Text im Feld, etwas anderes offen. */
function beschaeftigt(): boolean {
  const s = getState()
  const u = uiStand()
  return !['sessions', 'pair'].includes(s.screen) || s.permissions.length > 0 || s.asks.length > 0 || !!s.verbindung.koppeln || u.seiten.length > 0 || !!u.menue || !!u.gross
    || !!document.querySelector<HTMLInputElement>('#neu')?.value.trim() || !!document.activeElement?.matches('input,textarea')
}
const START_MS = 1200
const SPAETESTENS_MS = 2500
const STAND_MS = 300
/** Erster Start nach einem Update: kurz warten, bis klar ist, ob gerade etwas anderes dran ist (der PC meldet offene Fragen erst nach dem Verbinden). Dann das Fenster, sonst nur das Zeichen. */
export function neuigkeitenVonSelbst(): void {
  const start = Date.now()
  let verbunden = 0
  const schau = (): void => {
    if (typeof document === 'undefined') return
    if (beschaeftigt()) { newsEntschieden(); return }
    const jetzt = Date.now()
    const s = getState()
    if (s.conn === 'connected') verbunden ||= jetzt
    const klar = verbunden ? jetzt - verbunden >= STAND_MS : s.verbindung.art !== 'sucht'
    if (jetzt - start < (klar ? START_MS : SPAETESTENS_MS)) { setTimeout(schau, 100); return }
    // Seite „Verbinden“: Da wird gerade gekoppelt
    if (s.screen === 'sessions' && s.verbindung.art !== 'nie_gekoppelt' && newsZeichen(getNewsState().stand)) neuigkeitenFenster('selbst')
    newsEntschieden()
  }
  schau()
}

/** Oben rechts auf der Startseite, solange das letzte Update nicht gelesen ist. */
export function NeuZeichen(): React.JSX.Element | null {
  const neu = useNews(newsHot)
  const offen = useUi((u) => u.seiten.some((s) => s.klasse === 'nf'))
  if (!neu || offen) return null
  return <button type="button" className="neuz" onClick={() => { ticken(); neuigkeitenFenster('zeichen') }}><i />Neuigkeiten</button>
}
/** „Neuigkeiten“ und der Schalter dazu: in den Einstellungen und unter „App-Update“ gleich. */
export function NeuigkeitenZeilen(): React.JSX.Element {
  const neu = useNews(newsHot)
  const an = useNews(newsAuto)
  return (
    <>
      <Zeig ort="neuigkeiten" text="Neuigkeiten" klein="Was die letzten Updates gebracht haben" wert={neu ? 'neu' : undefined} onClick={() => neuigkeitenFenster()} />
      <Schalter text="Nach Updates automatisch zeigen" klein="Sonst erscheint auf der Startseite oben rechts nur „Neuigkeiten“" an={an} onChange={newsAutoSetzen} />
    </>
  )
}

function UpdateInhalt(): React.JSX.Element {
  const u = useStore((s) => s.update)
  const [t, setT] = useState('')
  if (!u) return <p className="note">Updates gibt es nur in der Android-App.</p>
  const tl = tokenLine(u)
  const rl = resultLine(u)
  const fehlt = !u.token.set && u.lastResult === 'ohne-token' && u.phase !== 'checking' // GitHub zeigt Forge ohne Zugang (noch) nicht
  return (
    <>
      <UpdateKarte />
      <Gruppe>
        <Wert text="Diese Version" wert={versionLine(u)} />
        <Schalter text="Von selbst nach Updates suchen" klein="Fragt nach dem Start und alle 6 Stunden bei GitHub, ob es eine neue Version gibt. Lädt dabei nur eine winzige Liste. Über dich geht nichts hinaus." an={u.autoCheck} onChange={(an) => void setUpdateAuto(an)} />
        <Zeig ort="suche" text={u.phase === 'checking' ? 'Sucht …' : 'Jetzt suchen'} klein={(fehlt ? `${ZUGANG_SATZ} Eintragen kannst du ihn hier unten.` : rl.text) || undefined} aus={u.phase === 'checking'} onClick={() => void checkUpdates()} />
        <NeuigkeitenZeilen />
      </Gruppe>
      <div className="h3">Zugang zu GitHub (optional)</div>
      <p className={`note${tl.bad ? ' schlecht' : ''}`}>{tl.text}</p>
      <p className="note">{u.token.set ? `${ZUGANG_NUR_WENN_PRIVAT} ` : ''}Am einfachsten: am PC unter Einstellungen → System bei „Zugang ans Handy geben“ auf „An Handy senden“ tippen. Oder hier einen Lese-Token von GitHub einfügen (nur für das Repository Forge, nur „Contents: Read-only“). Er bleibt auf diesem Handy und geht nur an GitHub.</p>
      <form className="nt fest" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void setUpdateToken(t).then((ok) => { if (ok) setT('') }) }}>
        <input className="kbd" type="password" value={t} onChange={(e) => setT(e.target.value)} placeholder={u.token.set ? 'Neuen Token einfügen' : 'github_pat_…'} aria-label="Lese-Token von GitHub" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </form>
      <div className="acts">
        <Knopf haupt text="Speichern" aus={!t.trim()} onClick={() => void setUpdateToken(t).then((ok) => { if (ok) setT('') })} />
        {u.token.set && <Knopf text="Token entfernen" onClick={() => void setUpdateToken('')} />}
      </div>
    </>
  )
}
export function updateFenster(): void { auf({ name: 'App-Update', inhalt: <UpdateInhalt /> }) }
