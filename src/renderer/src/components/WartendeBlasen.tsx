// Welle 84 „Zwischendurch antworten“: Was der Benutzer waehrend eines Auftrags schreibt, steht sofort als normale Blase am Ende des Chats. Bis Forge
// es gelesen hat, laesst es sich ändern und zurückziehen. Gezeichnet wird es mit demselben Bauteil wie jede eigene Nachricht und mit denselben
// Abstaenden: Kommt die Nachricht im Verlauf an, bleibt sie genau dort stehen.
import React, { useMemo, useState } from 'react'
import type { ChatMessage } from '../../../core/types'
import { emojifyOutsideCode } from '../../../core/emoji'
import { eigenerText, mitEigenemText } from '../../../core/zitat'
import { alsNachricht, liestSatz, SCHRITT_DAUERT_MS, vorleseSatz, wartendeBlasen } from '../../../core/zwischen'
import { offenerSchritt } from '../lib/offener-schritt'
import { useSekunden } from '../lib/takt'
import { getState, insertIntoComposer, steerCancelQueued, steerEditQueued, steerNowQueued, STEER_TOO_LATE, toast, useStore, type SteerNote } from '../state/store'
import { STEER_CANCEL_TIP, STEER_EDIT_TIP, STEER_NACH_SCHRITT_TIP, STEER_NACH_WARTEN_TIP, STEER_NOW_TIP } from './eingabe/Wartend'
import { EditBox } from './MessageActions'

const KEINE: never[] = []
/** Der Knopf oder das Feld mit dem Fokus ist gleich weg: Tippen geht im Eingabefeld weiter. */
const zumFeld = (): void => document.querySelector<HTMLElement>('.composer textarea')?.focus()
/** Wartende Nachrichten des offenen Chats, die als Blase im Chat stehen. */
export function useWartendeBlasen(messages: readonly ChatMessage[]): (SteerNote & { von?: string })[] {
  const lauf = useStore((s) => (s.activeRunId ? s.steering[s.activeRunId] ?? KEINE : KEINE))
  const folgt = useStore((s) => (s.session ? s.folgt[s.session.id] ?? KEINE : KEINE))
  return useMemo(() => (lauf.length || folgt.length ? wartendeBlasen([...folgt, ...lauf], messages) : KEINE), [lauf, folgt, messages])
}

/** Worauf die Nachricht wartet. Laeuft ein Schritt laenger, sagt sie das; ein kurzer aendert den Satz nicht. */
function useStand(an: boolean): { satz: string; tip: string } {
  const schlange = useStore((s) => an && s.runs.some((r) => r.runId === s.activeRunId && r.status === 'queued'))
  const offen = useStore((s) => an && offenerSchritt(s.session?.messages))
  const seit = useStore((s) => (an && offen ? Object.values(s.toolMeta).reduce((n, t) => (t.status === 'running' && t.at ? Math.max(n, t.at) : n), 0) : 0))
  useSekunden(!!seit)
  const schritt = offen && Date.now() - seit >= SCHRITT_DAUERT_MS
  return { satz: liestSatz({ schlange, schritt }), tip: schlange ? STEER_NACH_WARTEN_TIP : offen ? STEER_NACH_SCHRITT_TIP : STEER_NOW_TIP }
}

export function WartendeBlasen({ liste, zeichne }: { liste: (SteerNote & { von?: string })[]; zeichne: (m: ChatMessage) => React.JSX.Element }): React.JSX.Element | null {
  const runId = useStore((s) => s.activeRunId)
  const { satz, tip } = useStand(liste.length > 0)
  if (!liste.length) return null
  return <>{liste.map((n, i) => <Blase key={n.id} n={n} runId={n.von ? null : runId} tip={tip} satz={i === liste.length - 1 ? (n.von ? liestSatz({}) : satz) : ''} zeichne={zeichne} />)}</>
}

/** runId null = der naechste Auftrag beginnt gerade damit: nichts mehr zu ändern. */
function Blase({ n, runId, tip, satz, zeichne }: { n: SteerNote; runId: string | null; tip: string; satz: string; zeichne: (m: ChatMessage) => React.JSX.Element }): React.JSX.Element {
  const [an, setAn] = useState(false)
  const text = eigenerText(n.text, n.zitate)
  const weg = (e: React.MouseEvent): void => {
    const tastatur = e.detail === 0
    void steerCancelQueued(runId!, n.id).then((ok) => { if (ok && tastatur) zumFeld() })
  }
  return (
    <div className="msg user wartet" data-wartet={n.id}>
      {an && runId ? (
        <EditBox
          initial={text} zitate={n.zitate} hasAttachments={!!(n.attachments?.length || n.images?.length)}
          wartet={{ verloren: (t) => { toast(STEER_TOO_LATE, 'error'); if (t.trim()) insertIntoComposer(t) } }} // Forge las sie, waehrend noch getippt wurde
          onCancel={() => { setAn(false); zumFeld() }}
          onSubmit={async (t) => {
            const neu = emojifyOutsideCode(t)
            const ok = neu.trim() === text.trim() || await steerEditQueued(runId, n.id, mitEigenemText(n.text, n.zitate, neu.trim())) || !(getState().steering[runId] ?? []).some((x) => x.id === n.id)
            if (!ok) return false
            setAn(false)
            zumFeld()
          }}
        />
      ) : (
        <div className="w7-msg-wrap">
          {zeichne(alsNachricht(n))}
          {runId && (
            <div className="w7-msg-foot">
              <div className="w7-actions user" role="toolbar" aria-label="Aktionen zur wartenden Nachricht">
                <button type="button" className="w7-act" disabled={!!n.jetzt} title={tip} onClick={() => void steerNowQueued(runId, n.id)}>Jetzt senden</button>
                <button type="button" className="w7-act" title={STEER_EDIT_TIP} onClick={() => setAn(true)}>Bearbeiten</button>
                <button type="button" className="w7-act" title={STEER_CANCEL_TIP} onClick={weg}>Zurückziehen</button>
              </div>
            </div>
          )}
        </div>
      )}
      {satz && <span className="liest">{satz}</span>}
    </div>
  )
}

/** Fuer den Vorleser: dass die Nachricht wartet, die Antwort darauf und jeder neue Stand des Wunsches. Zu sehen ist nichts davon. */
export function VorleseZeile({ messages, wartend }: { messages: readonly ChatMessage[]; wartend: number }): React.JSX.Element {
  const runId = useStore((s) => s.activeRunId)
  const { satz } = useStand(wartend > 0)
  const t = useMemo(() => vorleseSatz(messages, runId, wartend, satz), [messages, runId, wartend, satz])
  return <div className="sr-only" role="status">{t}</div>
}
