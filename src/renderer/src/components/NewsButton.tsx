// Welle 78: Fenster „Forge ist aktualisiert“ (zum Nachlesen: „Neuigkeiten“) und das Zeichen oben rechts. Die Texte sind eingebaut
// (NEUIGKEITEN.json zur Build-Zeit, kein Netz); was gilt - neu, gelesen, Build-Nummern, Suche - rechnet core/neuigkeiten.ts, auch fuers Handy.
// Nach einem Update geht das Fenster genau einmal von selbst auf (ui.newsAuto), aber nur, wenn es nicht stoert. Sonst steht nur das Zeichen da.
import React, { useEffect, useRef, useState } from 'react'
import { getState, openSettings, useStore } from '../state/store'
import { bereich } from '../state/einstellungen'
import {
  NEWS, newsAufteilen, newsGelesen, newsKopf, newsMonate, newsPunkt, newsSeit, newsStart, newsSuche, newsZeile, type NewsEntry, type NewsStueck, type NewsZiel
} from '../../../core/neuigkeiten'
import { registerPaletteItems } from '../lib/palette'
import { animOn } from '../lib/bewegung'
import { createFlag } from '../lib/flag'
import { openDialogs } from '../lib/layers'
import { Button } from './ui/Button'
import Dialog from './ui/Dialog'
import { ForgeZeichen } from './ui/ForgeZeichen'
import { Chevron, Icon } from './ui/Icon'
import { Klapp } from './ui/Ordner'

/** Kurz nach dem Start: Erst steht Forge da, dann kommt das Fenster - und bis dahin weiss Forge, ob etwas anderes wartet. */
const START_MS = 450
const VERBLASST_MS = 180

const flag = createFlag(false)
/** Was das offene Fenster zeigt. Steht fest, bis es wieder aufgeht: „gelesen“ aendert den gemerkten Stand sofort. */
let inhalt: { erneut: boolean; anzahl: number; grenze: number | null } = { erneut: true, anzahl: 0, grenze: null }

const ui = (): ReturnType<typeof getState>['settings']['ui'] => getState().settings.ui
const merke = (m: { newsSeenId?: string; newsToastId: string } | null): void => { if (m) bereich('ui')(m) }
const gelesen = (): void => merke(newsGelesen(ui()))

/** Zum Nachlesen oeffnen (Einstellungen, „Alle Befehle“) - damit ist alles gelesen - bzw. schliessen. */
export function openNews(open: boolean): void {
  if (open) { inhalt = { erneut: true, anzahl: 0, grenze: null }; gelesen() }
  flag.set(open)
}
/** Nach einem Update: von selbst oder ueber das Zeichen. */
function zeigeNeues(): void {
  inhalt = { erneut: false, ...newsSeit(ui()) }
  flag.set(true)
}

// Befehls-Palette (Strg+K): Eintrag „Neuigkeiten“
registerPaletteItems(() => [{
  id: 'act:news', section: 'aktion', label: 'Neuigkeiten', detail: 'Was die letzten Updates gebracht haben',
  keywords: 'neuigkeiten neu changelog aenderungen update version was ist neu', run: () => openNews(true)
}])

/** Wuerde ein Fenster gerade stoeren? Anderer Dialog, laufender Auftrag, offene Frage oder angefangener Text. */
function stoert(): boolean {
  const s = getState()
  const text = [document.querySelector('.composer textarea'), document.activeElement].some((e) => /^(INPUT|TEXTAREA)$/.test(e?.tagName ?? '') && !!(e as HTMLInputElement).value.trim())
  return text || openDialogs() > 0 || !!s.activeRunId || s.runs.some((r) => r.status === 'running' || r.status === 'queued')
    || !!s.asks.length || !!s.permissions.length || !!s.hooksPrompt || Object.values(s.pruefer).some((p) => p.phase === 'laeuft' || p.phase === 'frage')
}

/** Einmal nach dem Start entscheiden. Ist Forge noch nicht zu sehen (Infobereich, minimiert), erst beim Sichtbarwerden. */
function nachDemStart(): (() => void) | undefined {
  const start = newsStart(ui())
  if (!start.fensterAuf) { merke(start.merken); return undefined }
  let uhr: ReturnType<typeof setTimeout> | undefined
  const weg = (): void => { clearTimeout(uhr); document.removeEventListener('visibilitychange', plane) }
  const entscheide = (): void => {
    weg()
    const jetzt = newsStart(ui()) // inzwischen vielleicht schon nachgelesen oder abgeschaltet
    merke(jetzt.merken) // vor dem Oeffnen: Es kommt kein zweites Mal von selbst
    if (jetzt.fensterAuf && !stoert()) zeigeNeues()
  }
  const plane = (): void => { clearTimeout(uhr); if (!document.hidden) uhr = setTimeout(entscheide, START_MS) }
  document.addEventListener('visibilitychange', plane)
  plane()
  return weg
}

/** Bleibt nach dem Weggehen noch kurz stehen, damit es verblassen kann. */
function useVerblassen(an: boolean): { da: boolean; geht: boolean } {
  const [da, setDa] = useState(an)
  useEffect(() => {
    if (an) { setDa(true); return }
    const t = setTimeout(() => setDa(false), animOn() ? VERBLASST_MS : 0)
    return () => clearTimeout(t)
  }, [an])
  return { da: an || da, geht: !an && da }
}

/** Oben rechts, solange das letzte Update nicht gelesen ist. Ein Klick gilt sofort als gelesen. */
export function NewsZeichen(): React.JSX.Element | null {
  const offen = flag.use()
  const ungelesen = useStore((s) => newsStart(s.settings.ui).zeichen)
  const { da, geht } = useVerblassen(ungelesen && !offen)
  if (!da) return null
  return (
    <button type="button" className={`news-zeichen${geht ? ' geht' : ''}`} aria-label="Neuigkeiten" title="Was das letzte Update gebracht hat"
      onMouseDown={(e) => e.preventDefault() /* Fokus bleibt, wo er war, und kehrt nach dem Fenster dorthin zurueck - dieses Zeichen ist dann weg */} onClick={() => { zeigeNeues(); gelesen() }}>
      <i /><span>Neuigkeiten</span>
    </button>
  )
}

/** Zur genannten Zeile in den Einstellungen. Wer dorthin geht, hat gelesen. */
function hin(ziel: NewsZiel): void {
  gelesen()
  flag.set(false)
  openSettings(true, `feld:block:${ziel}`)
}
const Text = ({ teile }: { teile: readonly NewsStueck[] }): React.JSX.Element => <>{teile.map((t, i) => (t.ziel ? <button key={i} type="button" className="link-btn" onClick={() => hin(t.ziel!)}>{t.text}</button> : t.text))}</>
/** Stichpunkte. gross = erster Satz hell, der Rest ruhiger. */
function Punkte({ e, gross = false }: { e: NewsEntry; gross?: boolean }): React.JSX.Element {
  return (
    <ul className={gross ? 'news-jetzt' : 'news-klein'}>
      {e.punkte.map((p, i) => {
        const { schild, satz, rest } = newsPunkt(p, gross)
        return <li key={i}>{schild && <i className="news-schild">{schild}</i>}<Text teile={satz} />{rest.length > 0 && <>{' '}<span><Text teile={rest} /></span></>}</li>
      })}
    </ul>
  )
}
const Wann = ({ e }: { e: NewsEntry }): React.JSX.Element => <time dateTime={e.datum}>{newsZeile(e, 'pc')}</time>

/** Klappt weich auf. Der Inhalt entsteht erst beim ersten Mal und bleibt dann: Alle alten Updates auf einmal kosteten beim Oeffnen 70 ms. */
function Klappe({ offen, was }: { offen: boolean; was: () => React.ReactNode }): React.JSX.Element {
  const war = useRef(false)
  if (offen) war.current = true
  return <Klapp offen={offen}>{war.current && was()}</Klapp>
}

/** „Ältere Updates“: eingeklappt, darin Suche und Monate, jedes Update einzeln aufklappbar. */
function Aeltere({ liste }: { liste: readonly NewsEntry[] }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  const [suche, setSuche] = useState('')
  const [offen, setOffen] = useState<ReadonlySet<string>>(new Set())
  const treffer = newsSuche(liste, suche)
  const sucht = (q: string): void => {
    const da = newsSuche(liste, q)
    setSuche(q)
    setOffen(new Set(q.trim() && da.length < 4 ? da.map((e) => e.id) : [])) // wenige Treffer: gleich aufgeklappt
  }
  const klappe = (id: string): void => setOffen((alt) => { const neu = new Set(alt); if (!neu.delete(id)) neu.add(id); return neu })
  return (
    <section className="news-alt">
      <button type="button" className="news-zeile haupt" aria-expanded={auf} onClick={() => setAuf(!auf)}><Chevron open={auf} /><span>Ältere Updates</span><small>{liste.length}</small></button>
      <Klappe offen={auf} was={() => <>
        <label className="feat-search news-suche"><Icon name="search" />
          <input type="search" value={suche} placeholder="Ältere Updates durchsuchen" aria-label="Ältere Updates durchsuchen" spellCheck={false} onChange={(e) => sucht(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && suche) { e.preventDefault(); sucht('') } }} />
        </label>
        {newsMonate(treffer).map((m) => (
          <div key={m.monat}>
            <h4><span>{m.monat}</span><small>{m.eintraege.length}</small></h4>
            {m.eintraege.map((e) => (
              <div key={e.id} className="news-eintrag" data-news={e.id}>
                <button type="button" className="news-zeile" aria-expanded={offen.has(e.id)} onClick={() => klappe(e.id)}><Chevron open={offen.has(e.id)} /><span>{e.titel}</span><Wann e={e} /></button>
                <Klappe offen={offen.has(e.id)} was={() => <Punkte e={e} />} />
              </div>
            ))}
          </div>
        ))}
        <p className="news-leer" role="status">{treffer.length ? '' : 'Nichts gefunden.'}</p>
      </>} />
    </section>
  )
}

/** Inhalt des Fensters (ohne Store). grenze = Stelle in der Liste, ab der alles schon bekannt ist; null = keine Linie. */
export function NewsBody({ liste = NEWS, grenze = null }: { liste?: readonly NewsEntry[]; grenze?: number | null }): React.JSX.Element {
  const { neu, davor, aeltere } = newsAufteilen(liste)
  if (!neu) return <div className="muted">Keine Neuigkeiten eingebaut.</div>
  return (
    <>
      <section data-news={neu.id}><h3 className="news-titel">{neu.titel}</h3><Punkte e={neu} gross /></section>
      {davor.map((e, i) => (
        <React.Fragment key={e.id}>
          {grenze === i + 1 && <div className="news-grenze">Ab hier kennst du alles schon</div>}
          <section className="news-davor" data-news={e.id}><h3><span>{e.titel}</span><Wann e={e} /></h3><Punkte e={e} /></section>
        </React.Fragment>
      ))}
      {aeltere.length > 0 && <Aeltere liste={aeltere} />}
    </>
  )
}

function NewsDialog({ geht }: { geht: boolean }): React.JSX.Element {
  const { erneut, anzahl, grenze } = inhalt
  // Die Nummern in der Liste sind die der Windows-Builds. Unter Linux zaehlt GitHub anders, die eigene Nummer passte dort nicht dazu.
  const build = useStore((s) => (s.update?.platform === 'windows' ? s.update.current : 0))
  const { titel, zeile } = newsKopf({ seite: 'pc', eigenerBuild: build, anzahl, erneut })
  const zu = (): void => openNews(false)
  const rolle = useRef<HTMLDivElement>(null)
  useEffect(() => rolle.current?.focus({ preventScroll: true }), []) // Pfeiltasten, Bild ab und Leertaste rollen gleich den Text
  return (
    <Dialog className="news-dialog" overlayClassName="news-tuch" geht={geht} zeichen={<ForgeZeichen size={34} />} title={titel} note={zeile} onClose={zu} actions={<>
      {!erneut && <span className="muted small">Zum Nachlesen: Einstellungen, System</span>}
      <Button kind="primary" onClick={() => { gelesen(); zu() }}>{erneut ? 'Schließen' : 'Alles klar'}</Button>
    </>}>
      <div ref={rolle} className="news-body" tabIndex={-1}><NewsBody grenze={grenze} /></div>
    </Dialog>
  )
}

/** Das Fenster und die Entscheidung nach dem Start. */
export function NewsHost(): React.JSX.Element | null {
  const offen = flag.use()
  const { da, geht } = useVerblassen(offen)
  // Jedes Oeffnen ist ein neues Fenster: Ginge es waehrend des Verblassens wieder auf, bliebe der Fokus sonst dahinter
  const war = useRef(false), nr = useRef(0)
  if (offen && !war.current) nr.current++
  war.current = offen
  useEffect(nachDemStart, [])
  return da ? <NewsDialog key={nr.current} geht={geht} /> : null
}
