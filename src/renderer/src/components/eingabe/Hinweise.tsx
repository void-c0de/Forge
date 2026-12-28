// Hoechstens EINE Hinweiszeile ueber dem Eingabefeld (docs/design/DESIGN.md, Grundsatz 5): ein kurzer Hinweis des Fensters geht vor, sonst
// steht da, was laenger gilt - ein anderer Auftrag rechnet zuerst, oder der Chat ist sehr lang.
import React, { useState } from 'react'
import { useStore, newSession, statsOrDefault, tokenLimits, gpuYield, dismissToast } from '../../state/store'
import { useLayers, openDialogs } from '../../lib/layers'
import { yieldOffer } from '../../lib/waitphases'
import { neuBei } from '../../../../core/chat-ordnung'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { pickToast, useHalten } from '../ui/Toast'
import { tausend } from './Statuszeile'
import { UNDO_KEY } from './Etappen'

const SYMBOL = { error: 'warn', success: 'check', info: null } as const

function Zeile({ id, text, art = 'info', knopf, tip, tun, zu }: { /** Hinweis des Fensters (mit Ablauf) */ id?: number; text: string; art?: 'info' | 'error' | 'success'; knopf?: string; tip?: string; tun?: () => void; zu?: () => void }): React.JSX.Element {
  const symbol = SYMBOL[art]
  const halten = useHalten(id)
  return (
    <div className={`toast ${art}`} role={art === 'error' ? 'alert' : 'status'} title={text} {...halten}>
      {symbol && <Icon name={symbol} />}
      <span className="toast-text">{text}</span>
      {knopf && <button type="button" className="toast-action" title={tip} onClick={tun}>{knopf}</button>}
      {zu && <IconButton icon="x" size={14} label="Hinweis schließen" className="toast-x" onClick={zu} />}
    </div>
  )
}

export function Hinweis(): React.JSX.Element | null {
  const verdeckt = useLayers(() => openDialogs() > 0) // ein offener Dialog zeigt Hinweise selbst
  const laeuft = useStore((s) => s.activeRunId !== null)
  // „Gesendet. Rückgängig“ steht in der Etappen-Zeile, nie hier
  const t = useStore((s) => pickToast(s.toasts.filter((x) => x.key !== UNDO_KEY)))
  const runId = useStore((s) => s.activeRunId)
  const warten = useStore((s) => s.waitProgress)
  const st = useStore((s) => s.session?.stats ?? null)
  const sid = useStore((s) => s.session?.id ?? null)
  const ort = useStore((s) => (s.session ? neuBei(s.session) : null))
  const settings = useStore((s) => s.settings)
  const [spaeter, setSpaeter] = useState<string | null>(null)
  const [vor, setVor] = useState<string | null>(null)
  if (verdeckt) return null
  if (t) return <Zeile key={t.id} id={t.id} text={t.text} art={t.kind} knopf={t.action?.label} tun={() => { dismissToast(t.id); t.action?.run() }} zu={() => dismissToast(t.id)} />
  if (runId && yieldOffer(warten) === 'button' && vor !== runId) {
    return <Zeile text={`Zuerst rechnet noch: ${warten?.detail || warten?.holder || 'ein anderer Auftrag'}`} knopf="Meinen Auftrag vorziehen" tip="Das andere hält an und geht danach weiter" tun={() => { setVor(runId); void gpuYield(runId, true, false).then((ok) => { if (!ok) setVor(null) }) }} />
  }
  if (!laeuft && sid && st && spaeter !== sid) {
    const lim = tokenLimits(statsOrDefault(st), settings)
    if (st.usedTokens >= lim.newChatAt) return <Zeile text={`Dieser Chat ist sehr lang (${tausend(st.usedTokens)} Token). Für etwas Neues ist ein neuer Chat schneller.`} knopf="Neuer Chat" tun={() => void newSession(ort)} zu={() => setSpaeter(sid)} />
  }
  return null
}
