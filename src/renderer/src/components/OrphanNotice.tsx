// Welle 18 C Punkt 10: Meldung "Anderer Modell-Server läuft" fuer verwaiste llama-server (laufen ohne llama-swap, nicht auf dem
// Port der Basis-URL - z. B. nach einem Absturz von llama-swap uebrig geblieben). Steht im kleinen Fenster „Modell-Server“
// (components/ServerZeile.tsx) statt als Karte ueber der Leiste. Knopf "Beenden" mit Rueckfrage: beendet genau
// diese eine PID (Hauptprozess prueft erneut, nie per Name/Muster). Die Meldung steht, solange der Server laeuft; "Ausblenden"
// gilt fuer genau diese Prozesse, bis ein Serverstart erneut daran scheitert.
import React, { useState } from 'react'
import type { OrphanModelProcess } from '../../../core/types'
import { useStore, killOrphanServer } from '../state/store'

/** "llama-server (PID 4711, Port 5800)" */
export function orphanLabel(o: OrphanModelProcess): string {
  return `${o.name} (PID ${o.pid}${o.port ? `, Port ${o.port}` : ''})`
}

/** Ausfuehrliche Erklaerung (Tooltip an der Zeile; der kurze Satz steht oben im Fenster, ServerZeile.tsx). */
export function orphanNoticeText(list: readonly OrphanModelProcess[]): string {
  const who = list.length === 1 ? `${orphanLabel(list[0])} läuft` : `${list.length} llama-server laufen`
  return `${who} ohne llama-swap – vermutlich übrig geblieben, nachdem llama-swap abgestürzt ist oder hart beendet wurde. ${list.length === 1 ? 'Er belegt' : 'Sie belegen'} Grafikspeicher (VRAM), und Forge startet keinen zweiten Modell-Server, solange ${list.length === 1 ? 'er läuft' : 'sie laufen'}.`
}

export function OrphanBlock(): React.JSX.Element | null {
  const list = useStore((s) => s.serverStatus?.orphanModelProcesses) ?? []
  const [confirm, setConfirm] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  if (!list.length) return null
  const kill = (pid: number): void => {
    setBusy(true)
    void killOrphanServer(pid).finally(() => { setBusy(false); setConfirm(null) })
  }
  return (
    <div className="orphan">
      {list.map((o) => (
        <div key={o.pid} className="orphan-row" title={orphanNoticeText([o])}>
          <span className="mono small">{orphanLabel(o)}</span>
          {confirm === o.pid ? (
            <span className="orphan-confirm" role="group" aria-label="Beenden bestätigen">
              <span className="small">Wirklich beenden? Nutzt ein anderes Programm ihn noch, bricht dort die Antwort ab.</span>
              <button type="button" className="btn small-btn danger" disabled={busy} title="Genau diesen Prozess jetzt beenden" onClick={() => kill(o.pid)}>{busy ? 'Beendet …' : 'Ja, beenden'}</button>
              <button type="button" className="btn small-btn" disabled={busy} onClick={() => setConfirm(null)}>Abbrechen</button>
            </span>
          ) : (
            <button type="button" className="btn small-btn danger" title="Beendet genau diesen einen Prozess – Forge fragt vorher nach" onClick={() => setConfirm(o.pid)}>Beenden</button>
          )}
        </div>
      ))}
    </div>
  )
}
