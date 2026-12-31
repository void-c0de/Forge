// Alles, was ueber dem Textfeld steht (Vorlage: dock in docs/design/quelle/logik.js): Hinweiszeile, Etappen-Zeile, Karten - im neuen Chat
// die Projektleiste. Eigenes Bauteil neben dem Textfeld: Tippen zeichnet hier nichts neu.
import React from 'react'
import { useStore } from '../../state/store'
import { fragenVon, freigabenVon } from '../../state/anfragen'
import { parsePlanSteps, planFromMessages } from '../../../../core/prompts/plan'
import { yieldOffer } from '../../lib/waitphases'
import type { State } from '../../state/store'
import Projektleiste from '../ordner/Projektleiste'
import HooksPromptCard from '../HooksPromptCard'
import { LoopCard } from '../LoopBrake'
import { AskUserCard, ContinueCard, PermissionCard, PlanCard, VorrangKarte } from './Karten'
import Etappen from './Etappen'
import { Hinweis } from './Hinweise'
import { QueueList, SteerList } from './Wartend'

/** Letzter Auftrag war ein Plan (Modus Plan oder /plan) und endete mit einer Antwort aus mehreren Schritten: seine Kennung, sonst null. */
export function planLauf(s: Pick<State, 'session' | 'runs' | 'activeRunId'> & Partial<Pick<State, 'planWeg'>>): string | null {
  const sid = s.session?.id
  if (!sid || s.activeRunId) return null
  let r: State['runs'][number] | undefined
  for (const x of s.runs) if (x.sessionId === sid && (!r || x.startedAt > r.startedAt)) r = x
  if (r?.mode !== 'plan' || r.status !== 'success' || s.planWeg?.includes(r.runId)) return null // weggeklickt mit „So lassen“
  const alle = s.session!.messages
  let i = alle.length - 1
  while (alle[i]?.hidden) i-- // hinter dem Plan kann die versteckte Titel-Nachfrage stehen
  const m = alle[i]
  // Welle 84: hinter dem Plan kann noch eine kurze Antwort von zwischendurch stehen
  return m?.role === 'assistant' && parsePlanSteps(m.zwischen ? planFromMessages(alle) : m.content).length >= 2 ? r.runId : null
}
export const planOffen = (s: Parameters<typeof planLauf>[0]): boolean => planLauf(s) !== null

const Karten = React.memo(function Karten(): React.JSX.Element {
  const sid = useStore((s) => s.session?.id ?? null)
  const runId = useStore((s) => s.activeRunId)
  const permissions = useStore((s) => s.permissions)
  const asks = useStore((s) => s.asks)
  const runs = useStore((s) => s.runs)
  const bgTasks = useStore((s) => s.bgTasks)
  const session = useStore((s) => s.session)
  const angebot = useStore((s) => (s.activeRunId === null && s.session ? s.continueOffer[s.session.id] ?? null : null))
  const vorrang = useStore((s) => s.activeRunId !== null && yieldOffer(s.waitProgress) === 'ask')
  const plan = useStore(planLauf)
  const stand = { permissions, asks, runs, bgTasks, activeRunId: runId, session }
  return (
    <>
      {freigabenVon(stand).map((x) => <PermissionCard key={`${x.runId}:${x.call.id}`} p={x} />)}
      {fragenVon(stand).map((x) => <AskUserCard key={`${x.runId}:${x.askId}`} p={x} />)}
      {vorrang && runId && <VorrangKarte key={runId} runId={runId} />}
      {sid && angebot && (angebot.loop ? <LoopCard sessionId={sid} message={angebot.message} /> : <ContinueCard sessionId={sid} message={angebot.message} detail={angebot.detail} />)}
      {sid && plan && !angebot && <PlanCard key={plan} sessionId={sid} runId={plan} />}
      {sid && !runId && <HooksPromptCard sessionId={sid} />}
    </>
  )
})

export default React.memo(function Dock(): React.JSX.Element {
  const neu = useStore((s) => !s.session)
  return (
    <>
      <Hinweis />
      <div className="dock-karten"><Karten /></div>
      <SteerList />
      <QueueList />
      {neu && <Projektleiste />}
      {/* Welle 91: zuletzt, die Karte sitzt direkt am Eingabefeld */}
      <Etappen />
    </>
  )
})
