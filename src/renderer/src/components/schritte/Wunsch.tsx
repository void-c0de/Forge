// Welle 84 „Zwischendurch antworten“: was aus einem Wunsch wurde, den der Benutzer waehrend des Auftrags geschrieben hat. Eine ruhige Zeile unter der
// Antwort, das Symbol steht in der Spalte der Schritte. Gezeigt wird nur, was das Modell selbst gesagt hat (core/zwischen.ts wunschZeile).
import React from 'react'
import type { ChatMessage } from '../../../../core/types'
import { wunschZeilen, type WunschZeile } from '../../../../core/zwischen'
import { Icon, type IconName } from '../ui/Icon'

const SYMBOL: Record<WunschZeile['art'], IconName> = { gleich: 'clock', erledigt: 'check', nicht: 'x', dazu: 'plus' }
const TIP: Record<WunschZeile['art'], string> = {
  gleich: 'Forge baut das in diesem Auftrag noch ein. Du musst nichts tun.',
  erledigt: 'Forge hat gemeldet, dass dein Wunsch umgesetzt ist.',
  nicht: 'Forge hat gemeldet, dass es das in diesem Auftrag nicht geschafft hat.',
  dazu: 'Das kam während des Auftrags dazu. Ob es umgesetzt ist, hat Forge nicht gesagt.'
}
export function Wunschzeilen({ msg, laufId }: { msg: Pick<ChatMessage, 'zwischen'>; laufId: string | null }): React.JSX.Element | null {
  const l = wunschZeilen(msg, laufId)
  if (!l.length) return null
  return <div className="wuensche">{l.map((w, i) => <div key={i} className="wunsch" data-wunsch={w.art} title={TIP[w.art]}><Icon name={SYMBOL[w.art]} /><span>{w.wort}: {w.text}</span></div>)}</div>
}
