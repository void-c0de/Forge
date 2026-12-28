// Welle 74: Was gerade in einem laufenden Auftrag passiert (Wartezeile, Live-Schritt, Werkzeug-Karten). Fuer den offenen Chat steht es
// im Store, fuer alle anderen laufenden Auftraege hier - so ist beim Wechsel in einen anderen Chat und zurueck nichts weg.
// Der Text selbst liegt je Auftrag in lib/strom.ts.
import type { RunEvent } from '../../../core/types'
import { closeMarks, nextWait, type WaitMark, type WaitState } from '../lib/waitphases'
import type { LiveStep, ToolMeta } from './store'

export interface LaufLive {
  /** Antwort bzw. Gedanke laeuft gerade ein (der Text steht in lib/strom.ts) */
  liveText: boolean
  liveDenkt: boolean
  /** zaehlt mit jeder fertigen Antwort: die naechste beginnt mit einer leeren Anzeige */
  liveRunde: number
  liveStep: LiveStep | null
  waitSince: number | null
  waitProgress: WaitState | null
  waitMarks: WaitMark[]
  toolMeta: Record<string, ToolMeta>
}
export const LEER: LaufLive = { liveText: false, liveDenkt: false, liveRunde: 0, liveStep: null, waitSince: null, waitProgress: null, waitMarks: [], toolMeta: {} }

/** Erstes Stueck Text eines Kanals: Wartezeile zu Ende. Spaetere Stuecke aendern nichts (null = nichts zu tun). */
export function beiText(s: LaufLive, kanal: 'content' | 'reasoning', jetzt: number): Partial<LaufLive> | null {
  const an = kanal === 'content' ? s.liveText : s.liveDenkt
  if (an && s.waitSince === null && s.waitProgress === null) return null
  return {
    ...(kanal === 'content' ? { liveText: true } : { liveDenkt: true }),
    waitSince: null, waitProgress: null,
    ...(s.waitMarks.some((m) => m.end === undefined) ? { waitMarks: closeMarks(s.waitMarks, jetzt) } : {})
  }
}
export const toolStatus = (e: Extract<RunEvent, { type: 'tool_result' }>): ToolMeta => ({
  status: /vom Benutzer abgelehnt/i.test(e.output) ? 'denied' : e.ok ? 'ok' : 'error', output: e.output, ...(e.full ? { full: e.full } : {}), durationMs: e.durationMs, ...(e.extra ? { extra: e.extra } : {})
})

/** Welle 75: Runde zu Ende, verworfen oder von einer Nachricht unterbrochen - was gerade entstand, steht nicht mehr da. */
export const rundeWeg = (s: Pick<LaufLive, 'liveRunde'>): Pick<LaufLive, 'liveText' | 'liveDenkt' | 'liveRunde' | 'liveStep'> => ({ liveText: false, liveDenkt: false, liveRunde: s.liveRunde + 1, liveStep: null })

/** Stand eines Auftrags, dessen Chat gerade nicht offen ist, nach einem Ereignis (dieselben Regeln wie im Store fuer den offenen). */
export function naechster(s: LaufLive, e: RunEvent, jetzt: number): LaufLive {
  switch (e.type) {
    case 'token': { const p = beiText(s, e.channel, jetzt); return p ? { ...s, ...p } : s }
    case 'message':
      if (e.message.role === 'assistant') return { ...s, ...rundeWeg(s), waitProgress: null }
      return e.message.role === 'user' ? { ...s, ...rundeWeg(s), waitSince: jetzt } : s
    case 'round_restart': return { ...s, ...rundeWeg(s) }
    case 'tool_pending': return s.liveStep?.name === e.name && s.liveStep.path === e.path ? s : { ...s, liveStep: { name: e.name, path: e.path } }
    case 'tool_call': return { ...s, waitSince: null, waitProgress: null, toolMeta: { ...s.toolMeta, [e.call.id]: { status: 'running', at: jetzt } } }
    case 'tool_result': return { ...s, toolMeta: { ...s.toolMeta, [e.callId]: toolStatus(e) }, waitSince: jetzt, waitMarks: [] }
    case 'wait_progress': { const n = nextWait({ progress: s.waitProgress, marks: s.waitMarks }, e, jetzt); return { ...s, waitProgress: n.progress, waitMarks: n.marks } }
    default: return s
  }
}
