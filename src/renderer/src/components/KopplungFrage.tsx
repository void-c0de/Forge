// Welle 74: Ein Handy moechte sich per Antippen koppeln (main/kopplung.ts). Der Benutzer vergleicht die Zahl und erlaubt oder lehnt ab.
// Es gibt kein "immer erlauben". Beim Erscheinen ist kein Knopf vorgewaehlt: wer gerade tippt, erlaubt nichts aus Versehen.
import React, { useEffect, useState } from 'react'
import { codeLesbar } from '../../../core/remote-sicher'
import type { KopplungsFrage } from '../../../core/types'
import { getApi } from '../state/api'
import { toast } from '../state/store'
import { Button } from './ui/Button'
import Dialog from './ui/Dialog'

/** So lange ist "Erlauben" nach dem Erscheinen jeder neuen Frage gesperrt: ein Doppelklick auf die vorige darf sie nicht treffen. */
const SPERRE_MS = 1_500

export default function KopplungFrage(): React.JSX.Element | null {
  const [f, setF] = useState<KopplungsFrage | null>(null)
  const [busy, setBusy] = useState(false)
  const [frei, setFrei] = useState('') // id der Frage, die lange genug zu sehen war
  const id = f?.id
  useEffect(() => {
    if (!id) return
    const u = setTimeout(() => setFrei(id), SPERRE_MS)
    return () => clearTimeout(u)
  }, [id])
  useEffect(() => {
    const r = (getApi() as Partial<ReturnType<typeof getApi>>).remote
    if (!r?.onPairAsk) return
    let da = true
    r.pairState().then((x) => { if (da && x) setF(x) }).catch(() => undefined)
    const ab = r.onPairAsk((x) => { setF(x); setBusy(false) })
    return () => { da = false; ab() }
  }, [])
  if (!f) return null
  const antworte = async (erlauben: boolean): Promise<void> => {
    setBusy(true)
    try {
      const ok = await getApi().remote.pairReply({ id: f.id, erlauben })
      if (erlauben) toast(ok ? `${f.geraet} ist erlaubt. Tippe am Handy noch auf „Stimmt“.` : 'Die Anfrage gilt nicht mehr. Am Handy noch einmal antippen.', ok ? 'success' : 'info')
    } catch { toast('Die Antwort kam nicht an. Am Handy noch einmal antippen.', 'error') }
    setF((x) => (x?.id === f.id ? null : x))
    setBusy(false)
  }
  return (
    <Dialog
      size="small" className="kopplung" title={`${f.geraet} möchte sich verbinden`} busy={busy} keepOnBackdrop closeTitle="Ablehnen (Esc)" onClose={() => void antworte(false)}
      actions={<>
        <Button disabled={busy} onClick={() => void antworte(false)}>Ablehnen</Button>
        <Button kind="primary" disabled={busy || frei !== f.id} title={frei === f.id ? undefined : 'Gleich möglich, erst die Zahl vergleichen'} onClick={() => void antworte(true)}>Erlauben</Button>
      </>}
    >
      <div className="dialog-body">
        <p>Steht dort auch <b className="kopplung-code">{codeLesbar(f.code)}</b>?</p>
        <p className="hint">Nur erlauben, wenn du gerade selbst am Handy getippt hast und die Zahl gleich ist. Das Gerät kann Forge auf diesem PC danach steuern. Adresse im Heimnetz: {f.adresse}. Am Handy tippst du danach auf „Stimmt“. Die Anfrage verfällt nach 2 Minuten.</p>
      </div>
    </Dialog>
  )
}
