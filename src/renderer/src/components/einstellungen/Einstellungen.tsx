// Welle 74: Einstellungen als Seite in der Mitte (docs/design/DESIGN.md, Vorlage settings/SET). Oben die wenigen wichtigen Schalter, der Rest
// unter "Erweitert" auf derselben Seite, eine Suche ueber alles. Was es gibt, steht in felder.ts; hier steht nur, wie es aussieht.
import React, { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ZURUECK, leaveViews, useStore } from '../../state/store'
import { zuruecksetzen } from '../../state/einstellungen'
import { Button, IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { Tabs } from '../ui/Tabs'
import { BLOECKE } from './Bloecke'
import { SEITEN, ZIELE, ORTE, hier, kennung, suchen, type Abschnitt, type Feld, type Ort, type SeitenId } from './felder'
import { SchalterZeile, TextZeile, WahlZeile, ZahlZeile } from './Zeilen'

export function FeldZeile({ f }: { f: Feld }): React.JSX.Element | null {
  if (!hier(f)) return null
  const B = f.art === 'block' ? BLOECKE[f.block] : null
  return (
    <div data-feld={kennung(f)}>
      {f.art === 'schalter' ? <SchalterZeile f={f} /> : f.art === 'zahl' ? <ZahlZeile f={f} /> : f.art === 'text' ? <TextZeile f={f} /> : f.art === 'wahl' ? <WahlZeile f={f} /> : B ? <B f={f} /> : null}
    </div>
  )
}
const Gruppe = ({ a, klein }: { a: Abschnitt; klein?: boolean }): React.JSX.Element => (
  <section data-abschnitt={a.id}>
    {klein ? <h4>{a.titel}</h4> : <h3>{a.titel}</h3>}
    {a.felder.map((f) => <FeldZeile key={kennung(f)} f={f} />)}
  </section>
)

/** Aufgeklappte "Erweitert"-Bereiche bleiben offen, solange Forge laeuft. */
const erweitertOffen = new Set<SeitenId>()

/** Fundstelle in einem Text hervorheben. */
export function Fund({ text, q }: { text: string; q: string }): React.JSX.Element {
  const wort = q.trim().split(/\s+/)[0] ?? ''
  const i = wort ? text.toLowerCase().indexOf(wort.toLowerCase()) : -1
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + wort.length)}</mark>{text.slice(i + wort.length)}</>
}

/** Welle 77: was nach dem Sprung den Cursor bekommt - ein Eingabefeld (dann geht Strg V sofort), sonst der erste Knopf der Zeile. „Mehr“ steht zwar
 *  davor, ist aber nur der Hilfetext. */
export function bedienbar(e: Element): HTMLElement | null {
  for (const q of ['.opt-bed :is(input, select, textarea):not(:disabled)', '.opt-bed button:not(:disabled)', ':is(input, select, textarea):not(:disabled)', '.sc-keys', 'button:not(.mehr-knopf)', 'button']) {
    const f = e.querySelector<HTMLElement>(q)
    if (f) return f
  }
  return null
}
/** Seite und Feld eines Ziels ("wissen", "tastenkuerzel", "feld:ui.fontSize"). */
export function zielVon(ziel: string): { seite: SeitenId; abschnitt?: string; feld?: string; erweitert: boolean } {
  if (ziel.startsWith('feld:')) {
    const o = ORTE.find((x) => kennung(x.feld) === ziel.slice(5) || (x.feld.art === 'block' && x.feld.keys.includes(ziel.slice(5))))
    return o ? { seite: o.seite.id, feld: kennung(o.feld), erweitert: o.erweitert } : { seite: 'allgemein', erweitert: false }
  }
  const z = ZIELE[ziel as keyof typeof ZIELE] ?? { seite: 'allgemein' as const }
  return { ...z, erweitert: !!z.abschnitt && SEITEN.some((s) => s.id === z.seite && s.erweitert.some((a) => a.id === z.abschnitt)) }
}

export default function Einstellungen(): React.JSX.Element {
  const ziel = useStore((s) => s.settingsTab)
  const mal = useStore((s) => s.settingsNonce)
  const start = zielVon(ziel)
  const [seite, setSeite] = useState<SeitenId>(start.seite)
  const [, neu] = useState(0)
  const [sprung, setSprung] = useState<{ sel: string; markieren: boolean; n: number } | null>(null)
  const [q, setQ] = useState('')
  const [wahl, setWahl] = useState(0)
  const suche = useDeferredValue(q)
  const treffer = useMemo(() => suchen(suche), [suche])
  const rahmen = useRef<HTMLDivElement>(null)
  const S = SEITEN.find((x) => x.id === seite)!
  const offen = erweitertOffen.has(seite)
  const klappen = (id: SeitenId, auf: boolean): void => { if (auf) erweitertOffen.add(id); else erweitertOffen.delete(id); neu((n) => n + 1) }

  // Ziel von aussen (Palette, Doktor, Menues) oder aus der Suche: Seite zeigen, bei Bedarf "Erweitert" oeffnen, hinspringen
  const gehe = (z: ReturnType<typeof zielVon>): void => {
    setSeite(z.seite)
    if (z.erweitert) klappen(z.seite, true)
    setSprung(z.feld ? { sel: `[data-feld="${CSS.escape(z.feld)}"]`, markieren: true, n: Date.now() } : z.abschnitt ? { sel: `[data-abschnitt="${z.abschnitt}"]`, markieren: false, n: Date.now() } : null)
  }
  const erstes = useRef(true)
  useEffect(() => { if (erstes.current && mal === 0) { erstes.current = false; rahmen.current?.querySelector<HTMLInputElement>('.set-kopf input')?.focus({ preventScroll: true }); return } erstes.current = false; setQ(''); gehe(zielVon(ziel)) }, [ziel, mal]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { rahmen.current?.scrollTo?.({ top: 0 }) }, [seite])
  const sucht = !!suche.trim()
  useEffect(() => {
    if (!sprung || sucht) return // erst muss die Seite wieder dastehen
    const e = rahmen.current?.querySelector<HTMLElement>(sprung.sel)
    if (!e) return
    // hoeher als das Fenster: mit der Ueberschrift anfangen, sonst waere sie aus dem Bild
    e.scrollIntoView?.({ block: sprung.markieren && e.offsetHeight <= (rahmen.current?.clientHeight ?? 0) ? 'center' : 'start' })
    if (!sprung.markieren) return
    e.classList.add('gefunden')
    bedienbar(e)?.focus({ preventScroll: true })
    const t = setTimeout(() => e.classList.remove('gefunden'), 2200)
    return () => { clearTimeout(t); e.classList.remove('gefunden') }
  }, [sprung, sucht])

  const nimm = (o: Ort | undefined): void => { if (!o) return; setQ(''); setWahl(0); gehe({ seite: o.seite.id, feld: kennung(o.feld), erweitert: o.erweitert }) }
  const taste = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setWahl((w) => Math.max(0, Math.min(treffer.length - 1, w + (e.key === 'ArrowDown' ? 1 : -1)))) }
    else if (e.key === 'Enter') { e.preventDefault(); nimm(treffer[wahl]) }
    else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') }
  }
  useEffect(() => { rahmen.current?.querySelector('.fund[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [wahl])

  const felder = [...S.oben, ...S.erweitert].flatMap((a) => a.felder)
  return (
    <div className="seite" ref={rahmen}>
      <div className="set">
        <div className="set-kopf">
          <h2>Einstellungen</h2>
          <label className="find"><Icon name="search" size={14} />
            <input type="text" role="combobox" aria-expanded={sucht} aria-controls="set-funde" aria-label="Einstellungen durchsuchen" placeholder="Suchen" autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); setWahl(0) }} onKeyDown={taste} />
          </label>
          <IconButton icon="x" className="seite-zu" label={ZURUECK} onClick={leaveViews} />
        </div>
        <div className="dim">Was man wirklich umstellt. Alles andere liegt gesammelt unter Erweitert.</div>
        <Tabs className="set-seiten" label="Seiten der Einstellungen" value={seite} onChange={(id) => { setQ(''); setSprung(null); setSeite(id) }} items={SEITEN.map((x) => ({ id: x.id, label: x.titel }))} />
        {sucht ? (
          <div className="funde" id="set-funde" role="listbox" aria-label="Gefundene Einstellungen">
            {!treffer.length && <div className="dim lee">Nichts gefunden. Vielleicht hilft ein anderes Wort.</div>}
            {treffer.map((o, i) => (
              <button type="button" key={kennung(o.feld)} role="option" aria-selected={i === wahl} className="fund" onMouseMove={() => setWahl(i)} onClick={() => nimm(o)}>
                <span className="fund-name"><Fund text={o.feld.name} q={suche} /></span>
                <span className="fund-ort">{o.seite.titel}{o.erweitert ? `, ${o.abschnitt.titel}` : ''}</span>
                <small><Fund text={o.feld.hilfe} q={suche} /></small>
              </button>
            ))}
          </div>
        ) : (
          <div role="tabpanel" aria-label={S.titel} key={seite}>
            {S.oben.map((a) => <Gruppe key={a.id} a={a} />)}
            <h3>Erweitert</h3>
            <div className="opt">
              <div className="opt-text">{S.dahinter}<small>Durchsuchbar, mit Knopf zum Zurücksetzen</small></div>
              <Button aria-expanded={offen} onClick={() => klappen(seite, !offen)}>{offen ? 'Schließen' : 'Öffnen'}</Button>
            </div>
            {offen && S.erweitert.map((a) => <Gruppe key={a.id} a={a} klein />)}
            <div className="set-fuss">
              <button type="button" className="sbtn" title="Setzt nur diese Seite zurück. Eigene Listen, Zugänge und die Kopplung bleiben." onClick={() => zuruecksetzen(zurueckKeys(felder), `Seite „${S.titel}“ auf Standard zurückgesetzt`)}>Diese Seite zurücksetzen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Was "Diese Seite zurücksetzen" anfasst: einfache Werte und das Aussehen, nie eigene Listen, Zugaenge oder die Kopplung. */
const NIE = new Set(['web.githubToken', 'model.apiKey'])
export const zurueckKeys = (felder: readonly Feld[]): string[] => felder.flatMap((f) => (f.art === 'block' ? (f.block === 'farben' ? [...f.keys] : []) : NIE.has(f.key) ? [] : [f.key]))
