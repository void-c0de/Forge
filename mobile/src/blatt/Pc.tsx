// Fenster "PC": Zustand, Wege (Heimnetz, VPN), suchen, anderen PC koppeln, trennen. Dazu das Koppeln per Antippen mit der Zahl.
import { useEffect, useState } from 'react'
import { parsePairLink } from '../lib/client'
import { buzz } from '../lib/native'
import { deviceName } from '../lib/pairing'
import { codeLesbar } from '../../../src/core/remote-sicher'
import { jetztSuchen, koppelnAbbrechen, koppelnMit, koppelnStimmt, pairWith, scannen, trennen, vergiss, wechsleZu, go, setKeepAwake, useStore, verbindungsText } from '../state/store'
import { fenster, fensterZu, melde, uiStand, weiter } from '../state/ui'
import type { GefundenerPc } from '../lib/finden'
import type { Verbindung } from '../state/verbindung'
import { Gruppe, Knopf, Rund, Schalter, Warten, Wert, Zeig } from '../ui/Teile'

/** "heute, 14:02" */
export function wann(t: number, jetzt = Date.now()): string {
  const tag = (x: number): number => new Date(x).setHours(0, 0, 0, 0)
  const n = Math.round((tag(jetzt) - tag(t)) / 86_400_000)
  const uhr = new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return `${n <= 0 ? 'heute' : n === 1 ? 'gestern' : new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}, ${uhr}`
}
/** Kleine Zeile unter dem PC-Namen auf der Startseite. */
export function pcZeile(v: Verbindung): string {
  if (v.art === 'sucht') return 'Sucht im Heimnetz und über VPN'
  if (v.art === 'abgelehnt') return 'Kennt dieses Handy nicht mehr, einmal neu verbinden'
  if (v.hinweis === 'firewall') return 'Ist da, aber die Firewall lässt das Handy nicht durch'
  if (v.hinweis === 'ausweis') return 'Antwortet, kann sich aber nicht ausweisen'
  if (v.art === 'nicht_erreichbar') return v.netz === 'keins' ? 'Das Handy hat gerade kein Netz' : v.netz === 'mobil' ? 'Unterwegs? Schalte das VPN ein' : `Nicht erreichbar${v.zuletzt ? `, zuletzt ${wann(v.zuletzt)}` : ''}`
  return ''
}
/** Dieser PC nimmt die alte Kopplung nicht mehr an: suchen hilft nicht, nur neu verbinden. */
export const neuNoetig = (v: Verbindung): boolean => v.art === 'abgelehnt' || v.hinweis === 'ausweis'
/** Der Fehler sagt nur, dass nichts antwortet (sonst nennt er den Grund: gesperrt, zu alt, am PC abgelehnt). */
export const nurWeg = (v: Verbindung): boolean => !v.fehler || v.fehler === 'PC nicht erreichbar.'
/** Steht er im Heimnetz, gleich mit der Zahl, sonst ueber die Seite „Verbinden“. */
function neuVerbinden(v: Verbindung): void { const p = v.gefunden.find((x) => x.pcId === v.pcId); if (p) koppelFenster(p); else { fensterZu(); go('pair') } }
const heim = (h: string): boolean => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|fd)/i.test(h)

/** Einer der weiteren gekoppelten PCs: wechseln oder vergessen. */
function AndererPc({ id, name }: { id: string; name: string }): React.JSX.Element {
  const [sicher, setSicher] = useState(false)
  return (
    <>
      <Gruppe><Zeig text="Zu diesem PC wechseln" klein="Der bisherige bleibt gekoppelt" onClick={() => { fensterZu(); wechsle(id, name) }} /></Gruppe>
      <Gruppe><Zeig text="Von diesem PC trennen" klein={sicher ? 'Noch einmal tippen: Das Handy vergisst den PC und seine Chat-Liste' : 'Danach musst du ihn neu verbinden'} rot onClick={() => { if (!sicher) { setSicher(true); return } fensterZu(); void vergiss(id); melde(`${name || 'PC'} ist vergessen`) }} /></Gruppe>
    </>
  )
}
/** Zum anderen PC und auf dessen Chat-Liste. */
export function wechsle(id: string, name: string): void { go('sessions'); void wechsleZu(id).then((ok) => { if (!ok) melde(`${name || 'Der PC'} ist nicht mehr gekoppelt`) }) }

function PcInhalt(): React.JSX.Element {
  const v = useStore((s) => s.verbindung)
  const wach = useStore((s) => s.keepAwake)
  const seit = useStore((s) => s.connectedAt)
  const [sicher, setSicher] = useState(false)
  const da = v.art === 'verbunden'
  const host = v.weg?.replace(/:\d+$/, '') ?? ''
  const vpn = v.netz === 'vpn'
  const genau = !!v.hinweis || v.netz === 'mobil' || v.netz === 'keins' // dafuer gibt es einen Satz mit dem naechsten Schritt
  return (
    <>
      <Gruppe>
        <Wert text="Status" punkt={da ? 'g' : 'l'} wert={da ? 'Verbunden' : v.art === 'sucht' ? 'Sucht' : v.art === 'abgelehnt' ? 'Abgelehnt' : 'Nicht erreichbar'} />
        <Wert text="Im Heimnetz" wert={da && !vpn && heim(host) ? 'gefunden' : v.art === 'sucht' ? 'sucht' : v.gefunden.length ? 'gefunden' : da ? 'gerade nicht nötig' : 'keine Antwort'} />
        {da && seit && <Wert text="Verbunden seit" wert={wann(seit)} />}
        <Wert text="Unterwegs (VPN)" wert={vpn ? (da ? 'verbunden' : 'an, keine Antwort') : 'gerade aus'} />
        <Wert text="Dieses Handy heißt" wert={deviceName()} />
      </Gruppe>
      {v.art === 'nicht_erreichbar' && <p className="note">{genau ? verbindungsText(v) : 'Ist der PC an und Forge geöffnet? Sobald er wieder da ist, verbindet sich das Handy von selbst.'}</p>}
      {v.fehler && !da && !(v.art === 'nicht_erreichbar' && (genau || nurWeg(v))) && <p className="note">{v.fehler}</p>}
      {da && <Gruppe><Schalter text="PC wach halten" klein="Der PC geht nicht schlafen, solange das an ist" an={wach} onChange={(an) => void setKeepAwake(an)} /></Gruppe>}
      {v.weitere.length > 0 && (
        <>
          <div className="se">Weitere PCs</div>
          <Gruppe>{v.weitere.map((p) => <Zeig key={p.id} symbol="laptop" text={p.name || 'PC'} klein={p.zuletzt ? `zuletzt ${wann(p.zuletzt)}` : 'gekoppelt'} onClick={() => weiter({ name: p.name || 'PC', inhalt: <AndererPc id={p.id} name={p.name} /> })} />)}</Gruppe>
        </>
      )}
      <Gruppe>
        {!da && (neuNoetig(v) ? <Zeig text="Neu verbinden" onClick={() => neuVerbinden(v)} /> : <Zeig text="Jetzt suchen" onClick={() => { fensterZu(); jetztSuchen() }} />)}
        <Zeig text="Anderen PC verbinden" onClick={() => { fensterZu(); go('pair') }} />
        <Zeig text="QR-Code scannen" onClick={() => void scanne()} />
      </Gruppe>
      <Gruppe><Zeig text="Von diesem PC trennen" klein={sicher ? 'Noch einmal tippen: Das Handy vergisst den PC und die Chat-Liste' : v.weitere.length ? `Danach ist ${v.weitere[0]!.name || 'der nächste PC'} dran` : 'Danach musst du das Handy neu verbinden'} rot onClick={() => { if (!sicher) { setSicher(true); return } fensterZu(); void trennen().then((n) => (n === null ? go('pair') : melde(`Getrennt, jetzt gilt ${n || 'der nächste PC'}`))) }} /></Gruppe>
    </>
  )
}
export function pcFenster(name: string): void { fenster({ name: name || 'PC', inhalt: <PcInhalt /> }) }

/** Knopf links oben auf jeder Seite. */
export function PcKnopf(): React.JSX.Element { const v = useStore((s) => s.verbindung); return <Rund name="laptop" label="PC und Verbindung" onClick={() => (v.art === 'nie_gekoppelt' ? go('pair') : pcFenster(v.pc))} /> }

export async function scanne(): Promise<void> {
  try { if (await scannen()) fensterZu() } catch (e) { melde((e as Error).message) }
}

// ---- Koppeln per Antippen --------------------------------------------------------------------------------------------------------------
function Koppeln({ pc }: { pc: GefundenerPc }): React.JSX.Element {
  const k = useStore((s) => s.verbindung.koppeln)
  const fehler = useStore((s) => s.verbindung.fehler)
  const [aus, setAus] = useState(false)
  const start = (): void => {
    setAus(false)
    void koppelnMit(pc).then((ok) => { if (ok) { void buzz('success'); fensterZu() } else setAus(true) })
  }
  // Nur einmal je Fenster fragen; schliesst man es, ist die Anfrage zurueckgezogen
  useEffect(() => { start(); return () => koppelnAbbrechen() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (aus && !k) return <><p className="p">{fehler ?? 'Das hat nicht geklappt.'}</p><div className="acts"><Knopf haupt text="Noch einmal" onClick={start} /></div></>
  return (
    <>
      <p className="p">{!k?.code ? 'Fragt am PC an.' : k.stimmt ? 'Jetzt noch am PC auf „Erlauben“ klicken.' : 'Auf deinem PC fragt Forge jetzt nach. Steht dort dieselbe Zahl, klick dort auf „Erlauben“ und tippe hier auf „Stimmt“.'}</p>
      <div className="code" aria-label={k?.code ? `Zahl ${k.code.split('').join(' ')}` : 'Zahl kommt gleich'}>{k?.code ? codeLesbar(k.code) : '\u00a0'}</div>
      {k?.code && !k.stimmt
        ? <div className="acts mitte"><Knopf haupt text="Stimmt" onClick={() => koppelnStimmt(true)} /><Knopf text="Stimmt nicht" onClick={() => { koppelnStimmt(false); fensterZu() }} /></div>
        : <Warten text="Wartet auf deinen PC" />}
      <p className="note">Danach verbindet sich das Handy immer von selbst.</p>
    </>
  )
}
export function koppelFenster(pc: GefundenerPc): void { fenster({ name: pc.name, inhalt: <Koppeln pc={pc} /> }) }

// ---- Link einfuegen --------------------------------------------------------------------------------------------------------------------
function LinkInhalt(): React.JSX.Element {
  const [t, setT] = useState('')
  const los = (): void => {
    const p = parsePairLink(t.trim())
    if (!p) { melde('Das ist kein Link von Forge. Er beginnt mit forge://pair?'); void buzz('error'); return }
    fensterZu()
    void pairWith(p)
  }
  return (
    <>
      <form className="nt fest" onSubmit={(e) => { e.preventDefault(); los() }}><input className="kbd" value={t} onChange={(e) => setT(e.target.value)} placeholder="forge://pair?…" aria-label="Link vom PC" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></form>
      <p className="note">Den Link kopierst du am PC unter Einstellungen → System → Handy.</p>
      <div className="acts"><Knopf haupt text="Verbinden" aus={!t.trim()} onClick={los} /></div>
    </>
  )
}
export function linkFenster(): void { const s = { name: 'Link einfügen', inhalt: <LinkInhalt /> }; if (uiStand().seiten.length) weiter(s); else fenster(s) }
