// Welle 96: Einstellungen → Allgemein → Sprechen. Mikrofon waehlen und ausprobieren; Spracherkennung laden, anhalten, loeschen (mit Groesse).
import React, { useEffect, useRef, useState } from 'react'
import { megabyte, mikroFehlerText, SPRACH_LIZENZEN } from '../../../../core/sprache'
import { hostPlatform } from '../../../../core/platform'
import { gewaehltesMikro, mikrofone, oeffneMikro, waehleMikro, type Mikro, type MikroGeraet } from '../../lib/mikro'
import { ladeSprachStand, sprachLaden, sprachLadenAnhalten, sprachLoeschen, useSprechen } from '../../state/sprache'
import { Button } from '../ui/Button'
import type { BlockFeld } from './felder'
import { Nachfrage, Opt } from './Zeilen'

type P = { f: BlockFeld }
/** So lange hoert die Probe hoechstens zu. */
const PROBE_MS = 20_000

export function SprechMikro({ f }: P): React.JSX.Element {
  const [liste, setListe] = useState<MikroGeraet[]>([])
  const [wahl, setWahl] = useState(gewaehltesMikro)
  const [probe, setProbe] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const balken = useRef<HTMLElement>(null)
  const offen = useRef<Mikro | null>(null)
  const uhr = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lies = (): void => { void mikrofone().then(setListe) }
  useEffect(lies, [])
  const aus = (): void => { offen.current?.stop(); offen.current = null; if (uhr.current) clearTimeout(uhr.current); uhr.current = null; setProbe(false) }
  useEffect(() => aus, []) // Seite verlassen: Mikrofon wieder zu
  const an = async (): Promise<void> => {
    setFehler(null)
    try {
      offen.current = await oeffneMikro(wahl, (_ton, pegel) => { if (balken.current) balken.current.style.transform = `scaleX(${pegel.toFixed(3)})` })
      setProbe(true)
      uhr.current = setTimeout(aus, PROBE_MS)
      lies() // jetzt nennt das System die Namen der Mikrofone
    } catch (e) { setFehler(mikroFehlerText((e as { name?: string })?.name ?? '', hostPlatform(), false)) }
  }
  const fehlt = !!wahl && liste.length > 0 && !liste.some((g) => g.id === wahl)
  return (
    <Opt feld name={f.name} hilfe={probe ? 'Sprich etwas: der Balken muss ausschlagen. Nichts davon wird gespeichert.' : f.hilfe} mehr={f.mehr} fehler={fehler}
      unten={probe ? <div className="sprech-probe" role="img" aria-label="Lautstärke des Mikrofons"><i ref={balken} /></div> : undefined}>
      <select value={fehlt ? '' : wahl} aria-label="Mikrofon" onChange={(e) => { setWahl(e.target.value); waehleMikro(e.target.value); if (probe) aus() }}>
        <option value="">Standard des Systems</option>
        {liste.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <Button onClick={() => (probe ? aus() : void an())}>{probe ? 'Beenden' : 'Ausprobieren'}</Button>
    </Opt>
  )
}

export function SprechModell({ f }: P): React.JSX.Element {
  const st = useSprechen((s) => s.stand)
  useEffect(() => { void ladeSprachStand() }, [])
  if (!st) return <Opt name={f.name} hilfe={f.hilfe} mehr={f.mehr} />
  if (!st.unterstuetzt) return <Opt name={f.name} hilfe="Für dieses System gibt es die Spracherkennung noch nicht (nur Windows und Linux mit 64-Bit-Prozessor von Intel oder AMD)." />
  const mb = megabyte(st.gesamt)
  const hilfe = st.laedt ? <span role="status">Lädt: {megabyte(st.geladen)} von {mb} MB.</span>
    : st.bereit ? `Geladen, belegt ${megabyte(st.belegt)} MB im Datenordner. Deine Stimme verlässt den PC nie.`
      : st.geladen > 0 ? `Angefangen: ${megabyte(st.geladen)} von ${mb} MB liegen schon im Datenordner.`
        : `Noch nicht geladen. Einmalig rund ${mb} MB, danach läuft alles auf deinem PC.`
  return (
    <Opt name={f.name} hilfe={hilfe} fehler={st.fehler} mehr={<>{f.mehr} Danke an: {SPRACH_LIZENZEN}.</>}>
      {st.laedt ? <Button onClick={() => void sprachLadenAnhalten()}>Anhalten</Button>
        : st.bereit ? <Nachfrage frage={`Spracherkennung löschen? Das gibt ${megabyte(st.belegt)} MB frei. Zum Sprechen lädst du sie wieder.`} ja="Löschen" onJa={() => void sprachLoeschen()}>Löschen</Nachfrage>
          : <>
            {st.belegt > 0 && <Nachfrage frage={`Das Angefangene löschen? Das gibt ${megabyte(st.belegt)} MB frei.`} ja="Löschen" onJa={() => void sprachLoeschen()}>Löschen</Nachfrage>}
            <Button onClick={() => void sprachLaden()}>{st.geladen > 0 ? 'Weiter laden' : 'Laden'}</Button>
          </>}
    </Opt>
  )
}
