// Einstellungen → System → Handy: Zugriff einschalten, koppeln, verbundene Geraete, Weg von unterwegs. Ein/Aus und Schluessel schaltet der
// Hauptprozess sofort (main/remote.ts), Port und "nur Heimnetz" sind normale Einstellungen.
import React, { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { RemoteStatus } from '../../../../preload/api'
import { getApi } from '../../state/api'
import { errText, getState, openSettings, patchState, toast } from '../../state/store'
import { mitWerten } from '../../state/einstellungen'
import { isWindows } from '../../../../core/platform'
import { Button } from '../ui/Button'
import { Switch } from '../ui/Switch'
import type { BlockFeld } from './felder'
import { Nachfrage, Opt, SchalterZeile, ZahlZeile, useWert } from './Zeilen'

const WIN = isWindows()
const remoteApi = (): ReturnType<typeof getApi>['remote'] | undefined => (getApi() as Partial<ReturnType<typeof getApi>>).remote

export function useRemote(): { st: RemoteStatus | null; busy: boolean; fehler: string | null; act: (fn: (r: NonNullable<ReturnType<typeof remoteApi>>) => Promise<RemoteStatus>) => void; da: boolean } {
  const remote = remoteApi()
  const [st, setSt] = useState<RemoteStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  useEffect(() => {
    if (!remote) return
    let da = true
    remote.status().then((s) => { if (da) setSt(s) }).catch((e) => { if (da) setFehler(errText(e)) })
    const off = remote.onStatusChanged((s) => setSt(s))
    return () => { da = false; off() }
  }, [remote])
  const act = (fn: (r: NonNullable<typeof remote>) => Promise<RemoteStatus>): void => {
    if (!remote) return
    setBusy(true); setFehler(null)
    void fn(remote).then((s) => { setSt(s); if (getState().settings.remote.enabled !== s.enabled) patchState((x) => ({ settings: mitWerten(x.settings, [['remote.enabled', s.enabled]]) })) }).catch((e) => setFehler(errText(e))).finally(() => setBusy(false))
  }
  return { st, busy, fehler, act, da: !!remote }
}

/** Ein Satz zum Stand. */
export function handyStand(st: RemoteStatus | null): string {
  if (!st) return 'Der Stand wird geladen.'
  if (!st.enabled) return 'Nur im Heimnetz oder über VPN. Gerade aus: kein Gerät kann sich verbinden.'
  if (!st.listening) return 'Eingeschaltet, startet gerade.'
  const n = st.clients.length
  return `Bereit${st.addresses.length ? ` unter ${st.addresses.join(', ')}` : ''}. ${n === 0 ? 'Kein Gerät verbunden.' : n === 1 ? `Verbunden: ${st.clients[0]!.device}.` : `${n} Geräte verbunden.`}`
}

export function HandySchalter({ f }: { f: BlockFeld }): React.JSX.Element {
  const { st, busy, fehler, act, da } = useRemote()
  if (!da) return <Opt name={f.name} hilfe="Diese Version kennt den Zugriff vom Handy noch nicht." />
  return (
    <Opt name={f.name} hilfe={handyStand(st)} fehler={fehler ?? st?.error} mehr={`Mit der Forge-App siehst du Aufträge live, startest neue und beantwortest Rückfragen. Die Verbindung geht direkt zu diesem PC, ohne Cloud. Hinein kommen nur gekoppelte Geräte. Solange der Zugriff an ist, sagt sich dieser PC im Heimnetz mit seinem Namen an, damit dein Handy ihn von selbst wiederfindet. Aus: keine Ansage, kein Zugang.${WIN ? ' Fragt Windows beim ersten Mal nach der Firewall, „Private Netzwerke“ zulassen.' : ' Ist eine Firewall aktiv, muss der Port fürs Heimnetz frei sein.'}`}>
      {st?.enabled && <Button onClick={() => openSettings(true, 'fernzugriff')}>Handy koppeln</Button>}
      <Switch checked={st?.enabled ?? false} disabled={busy || !st} aria-label={f.name} onChange={(v) => act((r) => r.setEnabled(v))} />
    </Opt>
  )
}

export function HandyVerbinden(): React.JSX.Element {
  const { st, busy, fehler, act, da } = useRemote()
  const port = Number(useWert('remote.port'))
  const [qr, setQr] = useState('')
  const link = st?.pairing ?? ''
  useEffect(() => {
    if (!link) { setQr(''); return }
    let lebt = true
    QRCode.toDataURL(link, { width: 220, margin: 2, errorCorrectionLevel: 'M' }).then((u) => { if (lebt) setQr(u) }).catch(() => setQr(''))
    return () => { lebt = false }
  }, [link])
  const kopieren = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(link); toast('Link kopiert', 'success') } catch { toast('Kopieren ging nicht. Bitte den Link markieren und mit Strg C kopieren.', 'error') }
  }
  if (!da) return <Opt name="Handy verbinden" hilfe="Diese Version kennt den Zugriff vom Handy noch nicht." />
  return (
    <>
      <Opt name="Koppeln" hilfe={st?.enabled ? 'Handy im selben WLAN, Forge-App öffnen, diesen PC antippen, Zahl vergleichen, hier erlauben und am Handy bestätigen. Einmal genügt.' : 'Erst oben „Zugriff vom Handy“ einschalten, dann erscheint hier der Code.'} fehler={fehler} unten={st?.enabled && (
        <div className="koppeln">
          {qr ? <img src={qr} alt="Code zum Koppeln der Forge-App" width={220} height={220} /> : <div className="koppeln-leer dim">{st.addresses.length ? 'Der Code erscheint, sobald alles bereit ist.' : 'Keine Adresse im Heimnetz gefunden. Ist der PC mit dem Netz verbunden?'}</div>}
          <div className="koppeln-text">
            <span className="dim">Findet die App den PC nicht: dort „QR-Code scannen“ und diesen lesen. Zeig ihn niemandem, er ist der Schlüssel zu diesem PC. Ohne Kamera geht es mit dem Link.</span>
            {st.finden?.fehler && <span className="opt-fehler">{st.finden.fehler}</span>}
            {st.vieleVersuche && <span className="opt-fehler">Viele Koppel-Versuche von {st.vieleVersuche.adresse} um {new Date(st.vieleVersuche.zeit).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}. Warst du das nicht, erlaube keine Anfrage. Dein Handy koppelst du dann mit dem QR-Code.</span>}
            {link && <Button small onClick={() => void kopieren()}>Link kopieren</Button>}
            <span className="dim">Handy verloren? Ein neuer Schlüssel trennt alle Geräte sofort.</span>
            <Nachfrage disabled={busy} frage="Alle Geräte trennen und neu koppeln?" ja="Neuer Schlüssel" onJa={() => act((r) => r.newToken())}>Neuer Schlüssel</Nachfrage>
          </div>
        </div>
      )} />
      <Opt name="Verbundene Geräte" hilfe={st?.clients.length ? '„Trennen“ wirft ein Gerät hinaus. Damit es nicht wiederkommt, einen neuen Schlüssel erzeugen.' : 'Gerade ist keines verbunden.'} unten={!!st?.clients.length && st.clients.map((c) => (
        <div key={c.id} className="liste-zeile"><span className="nm">{c.device}</span><span className="dim">{c.address}, seit {new Date(c.connectedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span><Button small disabled={busy} onClick={() => act((r) => r.kick(c.id))}>Trennen</Button></div>
      ))} />
      <SchalterZeile f={{ art: 'schalter', key: 'remote.lanOnly', name: 'Nur Heimnetz und VPN', hilfe: 'Nur private Adressen kommen hinein. Am besten an lassen.' }} />
      <ZahlZeile f={{ art: 'zahl', key: 'remote.port', name: 'Port', hilfe: 'Nur ändern, wenn ein anderes Programm ihn belegt. Im Heimnetz findet das Handy den neuen Port selbst.', mehr: 'Diesen Port niemals im Router ins Internet freigeben.', min: 1024, max: 65535 }} />
      <Opt name="Firewall" hilfe="Findet das Handy diesen PC, kommt aber nicht hinein, blockiert ihn meist die Firewall." mehr={<>
        {WIN ? <>Kam beim Einschalten keine Frage von Windows, in PowerShell als Administrator: <code>New-NetFirewallRule -DisplayName &quot;Forge Fernzugriff&quot; -Direction Inbound -Protocol TCP -LocalPort {port} -Action Allow -Profile Private</code>, und damit das Handy den PC findet: <code>New-NetFirewallRule -DisplayName &quot;Forge im Heimnetz finden&quot; -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private</code></>
          : <>Ist eine aktiv, unter Ubuntu: <code>sudo ufw allow from 192.168.0.0/16 to any port {port} proto tcp</code> und zum Finden <code>sudo ufw allow from 192.168.0.0/16 to any port 5353 proto udp</code>, unter Fedora: <code>sudo firewall-cmd --zone=home --add-port={port}/tcp --permanent &amp;&amp; sudo firewall-cmd --reload</code></>}
      </>} />
      <Opt name="Von unterwegs verbinden" hilfe="Über das VPN deines Routers, Schritt für Schritt." mehr={<>
        <b>1. FRITZ!Box:</b> auf fritz.box unter Internet, Freigaben, VPN (WireGuard) eine Verbindung für ein Einzelgerät anlegen. Es erscheint ein QR-Code. (FRITZ!OS 7.50 oder neuer.){'\n'}
        <b>2. Handy:</b> die App „WireGuard“ installieren und diesen Code scannen. Mit eingeschaltetem VPN ist das Handy wie zu Hause.{'\n'}
        <b>3. MyFRITZ!-Konto:</b> unter Internet, MyFRITZ!-Konto anlegen, dann findet das Handy deinen Anschluss auch bei wechselnder Adresse.{'\n'}
        <b>4. Anschluss ohne eigene IPv4-Adresse (DS-Lite):</b> kein Problem, das VPN läuft dann über IPv6. Unterwegs braucht das Handy dafür IPv6, das haben die meisten Netze.{'\n'}
        Unterwegs findet das Handy den PC über das VPN von selbst, es merkt sich seine Adressen. Eine Portfreigabe im Router ist nicht nötig. Der Port gehört niemals ins Internet.
      </>} />
    </>
  )
}
