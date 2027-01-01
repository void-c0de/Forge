// Welle 96: Sprechen statt tippen - Mikro-Knopf neben „Senden“, die Zeile waehrend der Aufnahme (Pegel, Zeit, „Verwerfen“, „Fertig“) und die
// Karte „Spracherkennung laden?“ beim ersten Mal. Der Text landet an der Schreibmarke im Feld, abgeschickt wird nie von selbst.
// Bewegung: nur der Pegel (transform), nur waehrend aufgenommen wird; die Uhr schreibt am React-Baum vorbei.
import React, { useEffect, useRef } from 'react'
import { megabyte, sprachZeit } from '../../../../core/sprache'
import { bindingsOf, kurzTaste } from '../../lib/shortcuts'
import { beiPegel, sprachKarteZu, sprachLaden, sprachLadenAnhalten, sprechen, sprechenFertig, sprechenUmschalten, sprechenVerwerfen, useSprechen } from '../../state/sprache'
import { useStore } from '../../state/store'
import { Icon } from '../ui/Icon'
import { Karte, Wahl } from './Karte'

/** Hoehe der fuenf Balken bei vollem Pegel (Mitte am hoechsten). */
const BALKEN = [0.55, 0.8, 1, 0.8, 0.55]

export function SprechKnopf(): React.JSX.Element {
  const phase = useSprechen((s) => s.phase)
  const taste = useStore((s) => kurzTaste(bindingsOf(s.settings.ui.shortcuts).sprechen))
  const an = phase === 'nimmtAuf'
  const name = an ? 'Aufnahme beenden' : 'Sprechen'
  return (
    <button type="button" className={`ib mikro${an ? ' an' : ''}`} aria-label={name} aria-pressed={an} disabled={phase === 'schreibt'}
      title={an ? 'Fertig: schreibt auf, was du gesagt hast' : `Sprechen statt tippen${taste ? ` (${taste})` : ''}. Läuft auf deinem PC, der Text steht danach im Feld.`}
      onClick={() => void sprechenUmschalten()}><Icon name="mic" /></button>
  )
}

/** Steht waehrend der Aufnahme anstelle von „+“, Modus und Modell in der Knopfzeile: die Zeile wird dabei nicht hoeher. */
export function SprechZeile(): React.JSX.Element | null {
  const phase = useSprechen((s) => s.phase)
  const text = useSprechen((s) => s.text)
  const pegel = useRef<HTMLSpanElement>(null)
  const uhr = useRef<HTMLSpanElement>(null)
  const nimmt = phase === 'nimmtAuf'
  useEffect(() => {
    if (!nimmt) return
    const balken = Array.from(pegel.current?.children ?? []) as HTMLElement[]
    const ab = beiPegel((p) => balken.forEach((b, i) => { b.style.transform = `scaleY(${(0.18 + 0.82 * p * BALKEN[i]!).toFixed(3)})` }))
    const zeit = (): void => { if (uhr.current) uhr.current.textContent = sprachZeit(Date.now() - sprechen().seit) }
    zeit()
    const takt = setInterval(zeit, 500)
    // Esc verwirft, egal wo die Schreibmarke steht (vor Menues und Dialogen: die Aufnahme ist das, was gerade laeuft)
    const taste = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); void sprechenVerwerfen() } }
    window.addEventListener('keydown', taste, true)
    return () => { ab(); clearInterval(takt); window.removeEventListener('keydown', taste, true) }
  }, [nimmt])
  if (phase === 'ruhe') return null
  if (phase === 'schreibt') return <span className="sprech" role="status"><span className="sprech-text">Schreibt auf …</span></span>
  const ende = text.length > 90 ? `… ${text.slice(-90).replace(/^\S*\s/, '')}` : text
  return (
    <span className="sprech" role="group" aria-label="Aufnahme läuft">
      <span className="sprech-pegel" ref={pegel} aria-hidden>{BALKEN.map((_, i) => <i key={i} />)}</span>
      <span className="sprech-zeit" ref={uhr} aria-label="Dauer der Aufnahme">0:00</span>
      <span className="sprech-text" aria-live="polite" title={text || undefined}>{ende || 'Sprich jetzt'}</span>
      <button type="button" className="sbtn" title="Aufnahme wegwerfen (Esc)" onClick={() => void sprechenVerwerfen()}>Verwerfen</button>
      <button type="button" className="sbtn sprech-fertig" title="Schreibt auf, was du gesagt hast. Abschicken musst du selbst." onClick={() => void sprechenFertig()}>Fertig</button>
    </span>
  )
}

/** Beim ersten Mal: ohne Klick auf „Laden“ geht keine Anfrage ins Internet. */
export function SprechKarte(): React.JSX.Element | null {
  const offen = useSprechen((s) => s.karte)
  const st = useSprechen((s) => s.stand)
  const grund = useSprechen((s) => s.kartenText)
  if (!offen || !st) return null
  const mb = megabyte(st.gesamt)
  const da = megabyte(st.geladen)
  const teil = st.gesamt > 0 ? Math.min(1, st.geladen / st.gesamt) : 0
  if (st.laedt) {
    return (
      <Karte className="sprech-karte" wartet={false} titel="Spracherkennung wird geladen" name="Spracherkennung wird geladen" zusatz={<span role="status">{da} von {mb} MB. Du kannst so lange weiterarbeiten.</span>}>
        <div className="sprech-balken" role="progressbar" aria-label="Fortschritt" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(teil * 100)}><i style={{ transform: `scaleX(${teil.toFixed(4)})` }} /></div>
        <Wahl tip="Was schon geladen ist, bleibt. Später geht es dort weiter." onClick={() => void sprachLadenAnhalten()}>Anhalten</Wahl>
      </Karte>
    )
  }
  const angefangen = st.geladen > 0
  return (
    <Karte className="sprech-karte" holen titel={st.fehler ? 'Laden hat nicht geklappt' : angefangen ? 'Spracherkennung weiter laden?' : 'Spracherkennung laden?'} name="Spracherkennung laden"
      zusatz={<>
        {st.fehler && <span className="sprech-fehler" role="alert">{st.fehler} </span>}
        {grund && !st.fehler && <span>{grund} </span>}
        {angefangen ? `Schon da: ${da} von ${mb} MB. ` : `Einmalig rund ${mb} MB. `}Danach läuft alles auf deinem PC, deine Stimme verlässt ihn nie.
      </>}>
      <Wahl sub={angefangen ? `noch ${megabyte(st.gesamt - st.geladen)} MB` : `${mb} MB`} tip="Lädt die Spracherkennung von Hugging Face und die Bibliothek aus der npm-Registry, jede Datei mit Prüfsumme" onClick={() => void sprachLaden()}>{st.fehler ? 'Noch einmal versuchen' : angefangen ? 'Weiter laden' : 'Laden'}</Wahl>
      <Wahl tip="Es wird nichts geladen" onClick={sprachKarteZu}>Abbrechen</Wahl>
    </Karte>
  )
}
