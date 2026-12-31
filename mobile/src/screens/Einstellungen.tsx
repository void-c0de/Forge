// Einstellungen: dieselben Namen und Werte wie am PC, soweit sie am Handy Sinn haben. Aussehen und Farbe gelten nur fuer dieses Geraet,
// Modell und Verhalten gelten auf beiden. Dazu Mitteilungen, Verbindung und Updates.
import { useEffect, useState } from 'react'
import { aufwandFenster, aufwandName, modellFenster, modellName, modusName, useTune } from '../blatt/Modell'
import { insgesamtFenster } from '../blatt/Nutzung'
import { PcKnopf, pcFenster } from '../blatt/Pc'
import { NeuigkeitenZeilen, updateFenster } from '../blatt/Update'
import { ausgabeText } from '../../../src/core/ausgabe'
import { MODES } from '../../../src/renderer/src/lib/modus'
import { FEATURES, filterFeatures, groupFeatures } from '../../../src/renderer/src/lib/features'
import { AKZENTE, GROESSEN, lookSetzen, THEMEN, useLook, type Akzent, type Groesse, type Thema } from '../lib/look'
import { mitteilungen, mitteilungenSetzen } from '../lib/mitteilungen'
import { beiRueckkehr, mitteilungenErlaubt } from '../lib/native'
import type { Mode } from '../lib/types'
import { versionLine } from '../lib/update-view'
import { go, refreshServer, startServer, stopServer, useStore } from '../state/store'
import { einstellen, einstellung } from '../state/taten'
import { fenster, fensterZu } from '../state/ui'
import { Gruppe, Knopf, Rund, Schalter, Wahl, Wert, Zeig } from '../ui/Teile'
import { kopfMenue } from './Start'

const nameVon = <T extends string>(l: readonly (readonly [T, string, ...unknown[]])[], w: T): string => l.find((x) => x[0] === w)?.[1] ?? ''

function Wahlfenster<T extends 'thema' | 'akzent' | 'groesse'>({ was }: { was: T }): React.JSX.Element {
  const look = useLook()
  if (was === 'thema') return <Wahl<Thema> name="Hell und dunkel" wert={look.thema} onWahl={(w) => { lookSetzen({ thema: w }); fensterZu() }} punkte={THEMEN.map(([wert, text, klein]) => ({ wert, text, klein }))} />
  if (was === 'groesse') return <Wahl<Groesse> name="Schriftgröße" wert={look.groesse} onWahl={(w) => lookSetzen({ groesse: w })} punkte={GROESSEN.map(([wert, text, klein]) => ({ wert, text, klein }))} />
  return <><Wahl<Akzent> name="Farbe" wert={look.akzent} onWahl={(w) => { lookSetzen({ akzent: w }); fensterZu() }} punkte={AKZENTE.map(([wert, text, klein]) => ({ wert, text: wert === 'glut' ? `${text} (Standard)` : text, klein, farbe: `var(--akz-${wert})` }))} /><p className="note">Die Farbe zeigt nur, wo gerade etwas arbeitet oder auf dich wartet.</p></>
}
const SERVER = { running: 'läuft', starting: 'startet', stopped: 'aus', foreign: 'fremder Server', error: 'Fehler' } as const
function Server(): React.JSX.Element {
  const st = useStore((s) => s.serverStatus)
  const busy = useStore((s) => s.serverBusy)
  const m = useStore((s) => s.modelsInfo)
  useEffect(() => { void refreshServer() }, [])
  const an = st?.state === 'running' || st?.state === 'starting'
  const [sicher, setSicher] = useState(false) // Ausschalten braucht wie am PC einen zweiten Tipp
  useEffect(() => setSicher(false), [st?.state])
  return (
    <>
      <Gruppe><Wert text="Zustand" punkt={an ? 'g' : ''} wert={SERVER[st?.state ?? 'stopped']} /><Wert text="Modell" wert={modellName(m?.current ?? '')} />{st?.baseUrl && <Wert text="Adresse am PC" wert={st.baseUrl.replace(/^https?:\/\//, '')} />}</Gruppe>
      {st?.error && <p className="note schlecht">{st.error.message}</p>}
      <p className="note">{st?.state === 'foreign' ? 'Ein anderes Programm hat den Server gestartet. Forge benutzt ihn, fasst ihn aber nicht an.' : sicher ? 'Ein laufender Auftrag bricht dann ab.' : 'Der Server rechnet das Modell auf der Grafikkarte deines PCs. Ausschalten gibt den Speicher frei.'}</p>
      <div className="acts">{an ? <Knopf text={sicher ? 'Wirklich ausschalten?' : 'Ausschalten'} aus={busy || !st?.managedByForge} onClick={() => { setSicher(!sicher); if (sicher) void stopServer() }} /> : <Knopf haupt text="Einschalten" aus={busy || st?.state === 'foreign'} onClick={() => void startServer()} />}</div>
    </>
  )
}
/** Dieselbe Einstellung wie am PC (Verhalten → Neue Chats starten in). */
function Startmodus(): React.JSX.Element {
  const st = useStore((s) => s.pcSettings)
  return (
    <>
      <Wahl<Mode> name="Neue Chats starten in" wert={einstellung<Mode>(st, 'agent.defaultMode') ?? 'manual'} onWahl={(w) => { fensterZu(); void einstellen('agent.defaultMode', w) }} punkte={MODES.map((m) => ({ wert: m.value, text: m.label, klein: m.desc }))} />
      <p className="note">Gilt für neue Chats auf Handy und PC. In einem offenen Chat stellst du es unter „+“ → Berechtigung um.</p>
    </>
  )
}
export function Funktionen(): React.JSX.Element {
  const [q, setQ] = useState('')
  return (
    <>
      <div className="nt fest"><input className="kbd" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Funktion suchen" aria-label="Funktion suchen" /></div>
      {groupFeatures(filterFeatures(FEATURES, q)).map((g) => <section key={g.area.id}><div className="h3">{g.area.title}</div><div className="kg">{g.items.map((f) => <div key={f.id}><span className="t">{f.name}<small>{f.text}{f.nurPc ? ' (nur am PC)' : ''}</small></span></div>)}</div></section>)}
    </>
  )
}

export function Einstellungen({ aktiv }: { aktiv: boolean }): React.JSX.Element {
  const look = useLook()
  const st = useStore((s) => s.pcSettings)
  const da = useStore((s) => s.conn === 'connected')
  const model = useStore((s) => s.model || s.modelsInfo?.current || '')
  const server = useStore((s) => s.serverStatus?.state)
  const v = useStore((s) => s.verbindung)
  const u = useStore((s) => s.update)
  const tune = useTune()
  const start = einstellung<Mode>(st, 'agent.defaultMode')
  const [mit, setMit] = useState(mitteilungen)
  // Was Android erlaubt, kann sich ausserhalb der App aendern: beim Oeffnen und bei der Rueckkehr nachsehen
  const [darf, setDarf] = useState(true)
  useEffect(() => {
    if (!aktiv) return
    const sieh = (): void => { void mitteilungenErlaubt().then(setDarf) }
    sieh()
    return beiRueckkehr(sieh)
  }, [aktiv])
  const s = (weg: string, text: string, klein: string, sonst: boolean): React.JSX.Element => <Schalter text={text} klein={klein} an={einstellung<boolean>(st, weg) ?? sonst} aus={!da || !st} onChange={(an) => void einstellen(weg, an)} />
  return (
    <>
      <header className="hd"><PcKnopf /><span className="sp" /><div className="gr"><Rund className="" name="mehr" label="Mehr" onClick={(e) => kopfMenue(e.currentTarget)} /></div></header>
      <h1 className="big">Einstellungen</h1>
      <main className="sf"><div className="sc">
        <div className="se">Aussehen</div>
        <Gruppe>
          <Zeig text="Hell und dunkel" wert={nameVon(THEMEN, look.thema)} onClick={() => fenster({ name: 'Hell und dunkel', inhalt: <Wahlfenster was="thema" /> })} />
          <Zeig text="Farbe" wert={<><i className="fb" />{nameVon(AKZENTE, look.akzent)}</>} onClick={() => fenster({ name: 'Farbe', inhalt: <Wahlfenster was="akzent" /> })} />
          <Zeig text="Schriftgröße" wert={nameVon(GROESSEN, look.groesse)} onClick={() => fenster({ name: 'Schriftgröße', inhalt: <Wahlfenster was="groesse" /> })} />
        </Gruppe>
        <div className="se">Modell{!da && <span className="zz">sobald dein PC da ist</span>}</div>
        <Gruppe>
          <Zeig text="Modell" wert={model ? modellName(model) : ''} aus={!da} onClick={modellFenster} />
          <Zeig text="Aufwand" wert={st ? aufwandName(tune) : ''} aus={!da} onClick={aufwandFenster} />
          {s('server.loadOnStart', 'Modell beim Start laden', 'Der erste Auftrag beginnt dann ohne Wartezeit', false)}
          <Zeig text="Modell-Server" wert={server ? SERVER[server] : ''} aus={!da} onClick={() => fenster({ name: 'Modell-Server', inhalt: <Server /> })} />
          <Zeig text="Nutzung insgesamt" aus={!da} onClick={insgesamtFenster} />
        </Gruppe>
        <div className="se">Verhalten</div>
        <Gruppe>
          <Zeig text="Neue Chats starten in" klein="Wie viel Forge ohne Rückfrage darf" wert={start ? modusName(start) : ''} aus={!da || !st} onClick={() => fenster({ name: 'Neue Chats starten in', inhalt: <Startmodus /> })} />
          {s('agent.autoVerify', 'Nach Änderungen prüfen', 'Führt den Prüfbefehl des Projekts aus', true)}
          {einstellung<boolean>(st, 'agent.zwischenantwort') !== undefined && s('agent.zwischenantwort', 'Zwischendurch antworten', 'Du schreibst, Forge antwortet kurz und arbeitet weiter', true)}
          {s('agent.sandbox', 'In einer Kopie arbeiten', 'Du übernimmst die Änderungen am Ende', false)}
        </Gruppe>
        <div className="se">Mitteilungen</div>
        <Gruppe>
          <Schalter text="Wenn etwas fertig ist" klein="Solange ein Auftrag läuft, auch wenn die App zu ist" an={mit.fertig} onChange={(an) => setMit(mitteilungenSetzen({ fertig: an }))} />
          <Schalter text="Wenn Forge dich etwas fragt" klein="Damit nichts auf dich wartet" an={mit.frage} onChange={(an) => setMit(mitteilungenSetzen({ frage: an }))} />
        </Gruppe>
        {!darf && <p className="note">Android lässt Mitteilungen von Forge gerade nicht zu. Erlaube sie in den Android-Einstellungen bei Forge.</p>}
        <div className="se">Verbindung und Updates</div>
        <Gruppe>
          <Zeig text={v.pc || 'PC'} wert={{ verbunden: 'verbunden', sucht: 'sucht', nicht_erreichbar: 'nicht erreichbar', abgelehnt: 'neu verbinden', nie_gekoppelt: 'noch keiner' }[v.art]} onClick={() => (v.art === 'nie_gekoppelt' ? go('pair') : pcFenster(v.pc))} />
          <Zeig text="App-Update" wert={u?.available ? `${ausgabeText(u.available)} ist da` : u ? versionLine(u) : 'nur in der App'} onClick={updateFenster} />
          <NeuigkeitenZeilen />
          <Zeig text="Was kann Forge?" onClick={() => fenster({ name: 'Was kann Forge?', voll: true, inhalt: <Funktionen /> })} />
        </Gruppe>
        <p className="note">Was mit Modell und Verhalten zu tun hat, gilt auf Handy und PC. Aussehen gilt nur hier.</p>
      </div></main>
    </>
  )
}
