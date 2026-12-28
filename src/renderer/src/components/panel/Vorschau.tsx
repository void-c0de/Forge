// Reiter „Vorschau“: die gebaute Webseite, wie sie wirklich aussieht (Entwicklungsserver auf diesem PC oder HTML-Datei im Projekt), mit
// Zeitleiste und „Zeigen und ändern“. Vorlage: pan (Zweig Vorschau) in docs/design/quelle/logik.js; Zustand: state/vorschau.ts.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { handyBreite, imBrowser, neuLaden, oeffneAdresse, offeneNotizen, screenshotInChat, setzeVorschau, useVorschau, vorschauApi, vorschauStand, zeigenUmschalten } from '../../state/vorschau'
import { useStore } from '../../state/store'
import { Bruecke } from '../../lib/bruecke'
import { bindingsOf, kurzTaste } from '../../lib/shortcuts'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import Menu from '../ui/Menu'
import Rahmen, { type Gast } from '../vorschau/Rahmen'
import Ebene from '../vorschau/Ebene'
import Liste from '../vorschau/Liste'
import { Frage, Haengt, Meldung } from '../vorschau/Meldung'
import Zeitleiste from '../vorschau/Zeitleiste'

/** Seite in einer Adresse: Pfad, dazu "#/…" bei Seiten, die ihre Unterseiten so benennen. */
export function ortVon(url: string): string {
  try { const u = new URL(url); return `${u.pathname}${/^#!?\//.test(u.hash) ? u.hash : ''}` } catch { return '/' }
}
const labelVon = (url: string, art: 'seite' | 'server'): string => {
  try { const u = new URL(url); return art === 'seite' ? decodeURIComponent(u.pathname.slice(1)) : `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}` } catch { return url }
}

/** Adresse: anklicken und aendern (nur dieser PC bzw. HTML-Dateien des Projekts). */
function Adresse({ text }: { text: string }): React.JSX.Element {
  const [wert, setWert] = useState<string | null>(null)
  return (
    <input className="adr m" value={wert ?? text} placeholder="localhost:5173 oder index.html" spellCheck={false} aria-label="Adresse der Seite" title="Adresse auf diesem PC oder HTML-Datei des Projekts. Enter öffnet sie."
      onFocus={(e) => { setWert(text); requestAnimationFrame(() => e.target.select?.()) }} onBlur={() => setWert(null)} onChange={(e) => setWert(e.target.value)}
      onKeyDown={(e) => {
        const el = e.currentTarget
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setWert(null); el.blur() }
        if (e.key === 'Enter' && wert !== null) { e.preventDefault(); if (wert.trim() === text) { neuLaden(); el.blur() } else void oeffneAdresse(wert).then((ok) => { if (ok) el.blur() }) }
      }} />
  )
}

/** Noch keine Seite: Adresse eingeben oder eine HTML-Datei des Projekts waehlen. */
function Leer(): React.JSX.Element {
  const seiten = useVorschau((s) => s.seiten)
  const da = useVorschau((s) => s.geladen)
  const chat = useStore((s) => !!s.session)
  return (
    <div className="pv-leer">
      {chat && !da ? null : <p>{chat ? 'Hier erscheint die Webseite, sobald Forge eine baut oder einen Entwicklungsserver startet.' : 'Sobald du in einem Chat eine Webseite baust, erscheint sie hier.'}</p>}
      {seiten.map((s) => <button key={s} type="button" className="file-row" onClick={() => void oeffneAdresse(s)}><Icon name="file" /><span className="file-path m">{s}</span></button>)}
    </div>
  )
}

/** Nach dieser Zeit wird eine Seite, die niemand sieht, angehalten. */
const RUHE_NACH_MS = 5000
/** Reiter nicht zu sehen bzw. Forge verdeckt oder minimiert: die Seite anhalten, beim Zurueckkommen sofort weiter. */
function useRuhe(sichtbar: boolean): void {
  useEffect(() => {
    let uhr: ReturnType<typeof setTimeout> | undefined
    const setze = (an: boolean): void => { void vorschauApi()?.ruhe({ an, zu: !sichtbar }).catch(() => undefined) }
    const pruefe = (): void => { clearTimeout(uhr); setze(false); if (!sichtbar || document.hidden) uhr = setTimeout(() => setze(true), RUHE_NACH_MS) }
    pruefe()
    document.addEventListener('visibilitychange', pruefe)
    return () => { clearTimeout(uhr); document.removeEventListener('visibilitychange', pruefe) }
  }, [sichtbar])
}

export default function Vorschau(): React.JSX.Element {
  const ziel = useVorschau((s) => s.ziel)
  const ansicht = useVorschau((s) => s.ansicht)
  const punkt = useVorschau((s) => s.punkt)
  const schmal = useVorschau((s) => s.schmal)
  const zeigen = useVorschau((s) => s.zeigen)
  const gedrueckt = useVorschau((s) => s.zeigen || s.schreibt)
  const neu = useVorschau((s) => s.neu)
  const notizen = useVorschau((s) => s.notizen)
  const offen = useVorschau((s) => s.offen)
  const taste = useStore((s) => kurzTaste(bindingsOf(s.settings.ui.shortcuts).zeigen))
  // Reiter gewechselt oder Seitenfenster zu: das Seitenfenster behaelt diese Seite noch kurz, damit man genau dorthin zurueckkommt
  const sichtbar = useStore((s) => s.panel === 'vorschau')
  const rahmen = useRef<HTMLDivElement>(null)
  const gast = useRef<Gast | null>(null)
  const mehr = useRef<HTMLButtonElement>(null)
  const blase = useRef<HTMLButtonElement>(null)
  const [menue, setMenue] = useState(false)
  const [liste, setListe] = useState(false)
  // zaehlt mit, wie oft das Zeige-Skript bereit war (jedes Neuladen beginnt von vorn); 0 = gerade nicht
  const [bereit, setBereit] = useState(0)
  const [fehlt, setFehlt] = useState<string | null>(null)
  const [seite, setSeite] = useState<string | null>(null)
  const [, setMass] = useState(0)
  const bruecke = useMemo(() => new Bruecke((f) => gast.current?.schicke(f), () => rahmen.current?.clientWidth ?? 0), [])

  const grund = ansicht && 'url' in ansicht ? ansicht.url : ziel?.url ?? null
  // Welche Seite gerade geladen werden soll; beim Blaettern in der Zeitleiste bleibt die Unterseite dieselbe
  const [fahrt, setFahrt] = useState<string | null>(grund)
  const ort = seite ? ortVon(seite) : grund ? ortVon(grund) : '/'
  const ortRef = useRef(ort)
  ortRef.current = ort
  const zielRef = useRef(ziel?.url)
  useEffect(() => {
    if (!grund) { setFahrt(null); return }
    const gleicheSeite = zielRef.current === ziel?.url && !!seite
    zielRef.current = ziel?.url
    setFahrt(gleicheSeite ? new URL(ortRef.current, grund).toString() : grund)
    if (!gleicheSeite) setSeite(null)
  }, [grund, ziel?.url]) // eslint-disable-line react-hooks/exhaustive-deps
  // Wartet die Seite gerade auf eine Antwort, steht ihr Prozess still und naehme das Neuladen nicht an: erst absagen
  const geladen = useRef(0)
  useEffect(() => { if (neu && sichtbar && geladen.current !== neu) { geladen.current = neu; setFehlt(null); void (vorschauApi()?.antwort({ id: 0, ok: false }) ?? Promise.resolve()).catch(() => undefined).then(() => gast.current?.neuLaden()) } }, [neu, sichtbar])
  useEffect(() => { bruecke.onBereit = () => setBereit((n) => Math.abs(n) + 1); bruecke.onWeg = () => setBereit((n) => -Math.abs(n)) }, [bruecke])
  // Notiz auf einer anderen Unterseite: erst dorthin
  useEffect(() => {
    const n = notizen.find((x) => x.id === offen)
    if (n && grund && n.ort !== ortRef.current) setFahrt(new URL(n.ort, grund).toString())
  }, [offen]) // eslint-disable-line react-hooks/exhaustive-deps
  // Groesse des Rahmens: Marken sitzen in Forge-Pixeln
  useEffect(() => {
    const el = rahmen.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(() => setMass((m) => m + 1))
    o.observe(el)
    return () => o.disconnect()
  }, [!!grund]) // eslint-disable-line react-hooks/exhaustive-deps
  // Reiter verlassen: nichts bleibt im Zeige-Modus haengen
  useEffect(() => {
    const ab = (): void => { if (vorschauStand().zeigen || vorschauStand().schreibt || vorschauStand().offen) setzeVorschau({ zeigen: false, schreibt: false, offen: null }) }
    if (!sichtbar) ab()
    return ab
  }, [sichtbar])
  useRuhe(sichtbar)

  const text = ziel ? (seite && !(ansicht && 'url' in ansicht) ? labelVon(seite, ziel.art) : ziel.label) : ''
  const da = notizen.length > 0
  const zahl = offeneNotizen(notizen).length
  const bild = ansicht && 'bild' in ansicht ? ansicht.bild : null
  const satz = ansicht && 'satz' in ansicht ? ansicht.satz : null
  return (
    <div className="pv">
      <div className="url">
        <IconButton icon="again" label="Neu laden" disabled={!ziel} onClick={neuLaden} />
        <Adresse text={text} />
        {da && <IconButton icon="note" label="Alle Notizen" btnRef={blase} aria-expanded={liste} onClick={() => setListe(!liste)}>{zahl > 0 && <span className="cnt">{zahl}</span>}</IconButton>}
        <IconButton icon="aim" label="Zeigen und ändern" tip={`Zeigen und ändern${taste ? ` (${taste})` : ''}`} className="ziel-knopf" aria-pressed={gedrueckt} disabled={!ziel || !!fehlt} onClick={() => zeigenUmschalten()} />
        <IconButton icon="dots" label="Mehr" btnRef={mehr} aria-expanded={menue} disabled={!ziel} onClick={() => setMenue(!menue)} />
        {liste && <Liste anker={blase} zu={() => setListe(false)} ort={ort} />}
        {menue && <Menu anchor={mehr} placement="bottom-end" gap={4} label="Vorschau" onClose={() => setMenue(false)} entries={[
          { icon: schmal ? 'screen' : 'phone', label: schmal ? 'Volle Breite' : 'Handy-Breite', run: () => handyBreite() },
          { icon: 'cam', label: 'Screenshot in den Chat', disabled: !!fehlt || !!bild || !!satz, run: () => void screenshotInChat() },
          { icon: 'bg', label: 'Im Browser öffnen', run: () => imBrowser() }
        ]} />}
      </div>
      {!fahrt || !ziel ? <Leer /> : (
        <div ref={rahmen} className={`frame${schmal ? ' ph' : ''}${zeigen ? ' aim' : ''}`}>
          <div className="host" style={bild || satz || fehlt ? { visibility: 'hidden' } : undefined}>
            <Rahmen url={fahrt} bruecke={bruecke} gast={gast}
              onSeite={(u) => { setSeite(u); setzeVorschau({ fehler: [], haengt: null }); if (ziel.art === 'server' && !vorschauStand().punkte.length) setTimeout(() => void vorschauApi()?.foto({ sessionId: vorschauStand().sessionId!, zweck: 'verlauf' }).catch(() => undefined), 1200) }}
              onFehlt={(g) => { setFehlt(g) }}
              onFehler={(t) => { const l = vorschauStand().fehler; if (l.length < 20 && !l.includes(t)) setzeVorschau({ fehler: [...l, t.slice(0, 500)] }) }}
              // Ein Klick in die Seite schliesst offene Menues und kleine Fenster wie jeder andere Klick daneben
              onFokus={() => rahmen.current?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))} />
          </div>
          {bild && <img className="pv-bild" src={bild} alt="Bild der Seite von diesem Stand" />}
          {(satz || (fehlt && !bild)) && <div className="pv-satz"><p>{satz ?? fehlt}</p>{!satz && <button type="button" className="sbtn" onClick={neuLaden}>Neu laden</button>}</div>}
          <Ebene bruecke={bruecke} bereit={fehlt ? 0 : Math.max(0, bereit)} ort={ort} seite={text} rahmen={rahmen} />
        </div>
      )}
      {ziel && bild && <div className="pv-m"><Icon name="image" size={14} /><span className="pv-mt">Bild von damals: Die Seite läuft über einen Entwicklungsserver, alte Stände laufen dort nicht mehr.</span></div>}
      {ziel && !bild && !satz && !fehlt && <Haengt />}
      {ziel && <Frage />}
      {ziel && punkt === null && <Meldung />}
      {ziel && <Zeitleiste />}
    </div>
  )
}
