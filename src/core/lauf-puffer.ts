// Was in laufenden Auftraegen gerade geschrieben wird - fuer alle, die spaeter dazukommen: das Fenster nach dem Neuladen (F5) und die App
// beim (Neu-)Verbinden. Gefuettert mit genau den Ereignissen, die hinausgegangen sind: Wer den Puffer holt, haengt alles Spaetere einfach an.
import type { RunEvent, RunTask, SteerAnzeige } from './types'
import type { NachrichtZitate } from './zitat'

/** Letzter Stand der Etappen/Todo-Liste eines laufenden Auftrags (Event 'tasks' ist immer vollstaendig). */
export interface StageBuf { tasks: RunTask[]; todo?: boolean }
export interface LiveBuf {
  content: string
  reasoning: string
  step: { name: string; path?: string } | null
  /** Werkzeug-Aufruf, den das Modell gerade schreibt (roher Anfang der Angaben, z. B. der Code einer Datei) */
  code?: { index: number; name: string; text: string }
  /** laufende Schritte: seit wann */
  calls?: Record<string, number>
}
/** steer (Welle 84, nur Fenster): Nachrichten, die in laufenden Auftraegen noch warten - sie stehen nach dem Neuladen wieder da. */
export interface LaufendStand { live: Record<string, LiveBuf>; stages: Record<string, StageBuf>; notes: Record<string, string>; steer?: Record<string, ({ id: string; text: string; zitate?: NachrichtZitate } & SteerAnzeige)[]> }
const TEXT_MAX = 60_000
/** Code laenger als das: nicht mehr mitschreiben (abgeschnitten waeren die Angaben nicht mehr lesbar). */
const CODE_MAX = 400_000

export class LaufPuffer {
  private live = new Map<string, LiveBuf>()
  private stages = new Map<string, StageBuf>()
  private notes = new Map<string, string>()
  constructor(private readonly jetzt: () => number = Date.now) {}

  nimm(e: RunEvent): void {
    if (!e || typeof e !== 'object') return
    if (e.type === 'tasks') { this.stages.set(e.runId, { tasks: e.tasks, ...(e.todo ? { todo: true } : {}) }); return }
    if (e.type === 'notes') { this.notes.set(e.runId, e.text); return }
    if (e.type === 'done' || (e.type === 'error' && e.fatal)) { this.stages.delete(e.runId); this.notes.delete(e.runId); this.live.delete(e.runId); return }
    const b = this.live.get(e.runId) ?? { content: '', reasoning: '', step: null }
    switch (e.type) {
      case 'token':
        if (e.channel === 'content') b.content = (b.content + e.text).slice(-TEXT_MAX)
        else b.reasoning = (b.reasoning + e.text).slice(-TEXT_MAX)
        break
      case 'tool_pending': b.step = { name: e.name, path: e.path }; break
      case 'tool_text':
        if (b.code?.index !== e.index || b.code.name !== e.name) b.code = { index: e.index, name: e.name, text: '' }
        if (b.code.text.length < CODE_MAX) b.code.text += e.text
        break
      case 'tool_call': b.calls = { ...b.calls, [e.call.id]: this.jetzt() }; delete b.code; break
      case 'tool_result': if (b.calls) delete b.calls[e.callId]; break
      // Welle 75: auch eine eingespeiste Nachricht und eine verworfene Runde beenden, was gerade entstand
      case 'round_restart':
      case 'message': b.content = ''; b.reasoning = ''; b.step = null; delete b.code; break
      default: return
    }
    this.live.set(e.runId, b)
  }
  stand(): LaufendStand { return { live: Object.fromEntries(this.live), stages: Object.fromEntries(this.stages), notes: Object.fromEntries(this.notes) } }
  leer(): void { this.live.clear(); this.stages.clear(); this.notes.clear() }
}

/** Neu geholter Stand ganz und was inzwischen schon ankam (schon): der Anfang von schon kann in ganz enthalten sein. */
export function zusammen(ganz: string, schon: string): string {
  if (!schon) return ganz
  for (let k = Math.min(ganz.length, schon.length); k > 0; k--) if (ganz.endsWith(schon.slice(0, k))) return ganz + schon.slice(k)
  return ganz + schon
}
