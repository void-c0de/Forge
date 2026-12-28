// Eine ruhige Zeile unten in der linken Leiste - NUR wenn mit dem Modell-Server etwas nicht stimmt oder er gerade startet. Laeuft alles,
// steht dort nichts. Klick oeffnet ein kleines Fenster: Stand, Modell, Adresse, starten/stoppen, uebrig gebliebener alter Server.
import React, { useEffect, useRef, useState } from 'react'
import { isModelBusy } from '../lib/framegate'
import { langsamAn } from '../lib/takt'
import { anyRunActive, errText, getState, openDoctor, openSettings, refreshServerStatus, startServer, stopServer, toast, useStore } from '../state/store'
import { getApi } from '../state/api'
import type { ServerStatus } from '../../../core/types'
import { OrphanBlock } from './OrphanNotice'
import Popover from './ui/Popover'
import { Button } from './ui/Button'

export type ServerLage = 'gut' | 'unbekannt' | 'startet' | 'aus' | 'fehler' | 'alt'
/** Was die Zeile sagt; null = keine Zeile. Ein von aussen gestarteter Server, der antwortet, ist in Ordnung (Forge benutzt ihn einfach). */
export function serverZeile(st: ServerStatus | null, busy: boolean): { lage: ServerLage; text: string } | null {
  if (busy || st?.state === 'starting') return { lage: 'startet', text: 'Modell-Server startet …' }
  if (!st) return null
  if (st.state === 'error') return { lage: 'fehler', text: 'Modell-Server: Fehler' }
  if (st.orphanModelProcesses?.length) return { lage: 'alt', text: 'Alter Modell-Server läuft noch' } // vor „aus“: genau das steht dem Start im Weg
  if (st.state === 'stopped') return { lage: 'aus', text: 'Modell-Server ist aus' }
  return null
}

/** Erklaerung in einem Satz (im kleinen Fenster). */
export function serverErklaerung(st: ServerStatus | null, busy: boolean): string {
  if (busy || st?.state === 'starting') return 'Der Modell-Server startet. Sobald er antwortet, verschwindet die Zeile.'
  if (!st) return 'Der Stand ist noch nicht bekannt.'
  if (st.state === 'error') return [st.error?.message ?? 'Der Server meldet einen Fehler.', st.error?.hint].filter(Boolean).join(' ')
  if (st.state === 'foreign') return `Der Server wurde nicht von Forge gestartet${st.foreignProcesses?.length ? ` (${st.foreignProcesses.join(', ')})` : ''}. Forge benutzt ihn und startet keinen zweiten.`
  if (st.state === 'running') return st.managedByForge ? 'Läuft, von Forge gestartet.' : 'Läuft.'
  if (st.orphanModelProcesses?.length) return 'Ein alter Modell-Server ist übrig geblieben und belegt den Grafikspeicher. Beende ihn, dann kann Forge starten.'
  if (st.otherModelProcesses?.length) return `Ein anderer Modell-Server läuft (${st.otherModelProcesses.join(', ')}), aber nicht unter dieser Adresse. Forge startet keinen zweiten: Beende ihn zuerst oder trage seine Adresse in den Einstellungen ein.`
  return 'Unter dieser Adresse antwortet kein Modell. Ohne Modell kann Forge nicht antworten.'
}

/** Inhalt des kleinen Fensters. */
export function ServerFenster({ onClose }: { onClose: () => void }): React.JSX.Element {
  const st = useStore((s) => s.serverStatus)
  const busy = useStore((s) => s.serverBusy)
  const model = useStore((s) => s.modelsInfo?.models.find((m) => m.id === s.model)?.name ?? s.model)
  const [frage, setFrage] = useState(false)
  useEffect(() => { void refreshServerStatus(true) }, [])
  const laeuft = st?.state === 'running' || st?.state === 'foreign'
  const stoppbar = laeuft && !!(st?.managedByForge || st?.canStop)
  const anderer = !!st?.otherModelProcesses?.length
  const stoppen = (): void => {
    if (!frage && anyRunActive()) { setFrage(true); return }
    setFrage(false)
    void stopServer()
  }
  return (
    <div className="srv">
      <h4>Modell-Server</h4>
      <p className="srv-text">{serverErklaerung(st, busy)}{st?.state === 'error' && st.logPath && !busy && <>{' '}<button type="button" className="lk" title={st.logPath} onClick={() => void getApi().files.openExternal(st.logPath!).catch((e: unknown) => toast(`Öffnen fehlgeschlagen: ${errText(e)}`, 'error'))}>Protokoll öffnen</button></>}</p>
      <div className="kv"><span>Modell</span><b title={model}>{model}</b></div>
      <div className="kv"><span>Adresse</span><b className="mono" title={st?.baseUrl}>{(st?.baseUrl ?? '').replace(/^https?:\/\//, '') || 'nicht eingestellt'}</b></div>
      <OrphanBlock />
      {frage && <p className="srv-text" role="alert">Gerade läuft ein Auftrag. Stoppst du den Server, bricht er ab.</p>}
      <div className="srv-knoepfe">
        {!laeuft && !anderer && <Button kind="primary" small disabled={busy || st?.state === 'starting'} onClick={() => void startServer()}>{busy || st?.state === 'starting' ? 'Startet …' : 'Starten'}</Button>}
        {stoppbar && (frage
          ? <><Button kind="danger" small onClick={stoppen}>Trotzdem stoppen</Button><Button small onClick={() => setFrage(false)}>Weiterlaufen lassen</Button></>
          : <Button small onClick={stoppen}>Stoppen</Button>)}
        {!frage && <Button small onClick={() => { onClose(); openSettings(true, 'server') }}>Einstellungen</Button>}
        {!frage && st?.state === 'error' && <Button small title="Prüft Server, Werkzeuge und System der Reihe nach" onClick={() => { onClose(); openDoctor(true) }}>Doktor öffnen</Button>}
      </div>
    </div>
  )
}

export default function ServerZeile(): React.JSX.Element | null {
  const st = useStore((s) => s.serverStatus)
  const busy = useStore((s) => s.serverBusy)
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    void refreshServerStatus()
    // Nur „antwortet er noch?“ (main/server.ts peek): nie, waehrend das Modell rechnet oder niemand hinsieht
    return langsamAn(() => { if (!isModelBusy(getState())) void refreshServerStatus() }, 15_000)
  }, [])
  const z = serverZeile(st, busy)
  if (!z && !open) return null
  return (
    <>
      <button type="button" ref={btn} className={`sb-leise srv-zeile ${z?.lage ?? 'gut'}`} aria-haspopup="dialog" aria-expanded={open} title="Klick zeigt Modell, Adresse und was du tun kannst" onClick={() => setOpen((o) => !o)}>
        <i aria-hidden /><span>{z?.text ?? 'Modell-Server läuft'}</span>
      </button>
      {open && <Popover anchor={btn} placement="top-start" role="dialog" label="Modell-Server" className="info" onClose={() => setOpen(false)} watch={`${st?.state}${busy}`}><ServerFenster onClose={() => setOpen(false)} /></Popover>}
    </>
  )
}
