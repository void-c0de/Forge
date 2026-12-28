// Steht der Auftrag noch in der Warteschlange? Dann rechnet fuer ihn niemand: die Oberflaeche sagt, worauf er wartet, und zaehlt keine Zeit.
// Welle 77: Haengt der Auftrag davor an einer Frage oder Erlaubnis, laeuft gar nichts - dann sagt sie auch das und fuehrt dorthin.
import type { RunSummary, SessionSummary } from '../../../core/types'
import { isDefaultTitle, titelAnzeige } from '../../../core/title'

type Chats = readonly Pick<SessionSummary, 'id' | 'title'>[]
/** Offene Fragen und Erlaubnisse (nur ihr Auftrag zaehlt). */
type Offene = readonly { runId: string }[]
/** Der Auftrag, hinter dem dieser wartet; undefined = er ist schon dran oder gleich dran. */
function davor(runs: readonly RunSummary[], runId: string | null | undefined): { ich: RunSummary; vorn: RunSummary } | undefined {
  const ich = runId ? runs.find((r) => r.runId === runId) : undefined
  if (ich?.status !== 'queued') return undefined
  const laufend = runs.filter((r) => r.status === 'running' && r.runId !== runId)
  // Im selben Chat arbeitet noch ein Auftrag im Hintergrund: erst der, dann dieser
  const vorn = laufend.find((r) => r.sessionId === ich.sessionId && r.background) ?? laufend.find((r) => !r.background)
  return vorn && { ich, vorn }
}

/** „Wartet, bis „…“ fertig ist“ bzw. „„…“ wartet auf deine Antwort“; null, wenn der Auftrag schon dran ist oder gleich drankommt (nichts laeuft vor ihm). */
export function wartetAuf(runs: readonly RunSummary[], sessions: Chats, runId: string | null | undefined, ...offene: Offene[]): string | null {
  const d = davor(runs, runId)
  if (!d) return null
  const { ich, vorn } = d
  const fragt = offene.some((l) => l.some((x) => x.runId === vorn.runId))
  if (vorn.sessionId === ich.sessionId) {
    const wer = vorn.background ? 'der Auftrag dieses Chats im Hintergrund' : 'der laufende Auftrag'
    return fragt ? `${wer[0]!.toUpperCase()}${wer.slice(1)} wartet auf deine Antwort` : `Wartet, bis ${wer} fertig ist`
  }
  const titel = sessions.find((s) => s.id === vorn.sessionId)?.title ?? vorn.title
  const chat = isDefaultTitle(titel) ? null : `„${titelAnzeige(titel)}“`
  return fragt ? `${chat ?? 'Ein anderer Chat'} wartet auf deine Antwort` : `Wartet, bis ${chat ?? 'der Auftrag in einem anderen Chat'} fertig ist`
}

/** Der andere Chat, dessen offene Frage oder Erlaubnis alles aufhaelt; null = keiner (im eigenen Chat steht die Karte schon da). */
export function haeltAuf(runs: readonly RunSummary[], runId: string | null | undefined, ...offene: Offene[]): string | null {
  const d = davor(runs, runId)
  return d && d.vorn.sessionId !== d.ich.sessionId && offene.some((l) => l.some((x) => x.runId === d.vorn.runId)) ? d.vorn.sessionId : null
}
