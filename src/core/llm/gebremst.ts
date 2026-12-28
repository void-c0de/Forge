// Welle 78: Modellaufruf mit Bremse gegen endlose Wiederholung (review/text-wiederholung.ts). Bleibt das Modell haengen, endet nur diese
// eine Anfrage (derselbe Abbruch wie bei „Jetzt senden“); zurueck kommt eine ganz normale Antwort, in der der Abschnitt einmal steht.
import { kuerzeWiederholung, WiederholungsWache } from '../review/text-wiederholung'
import { requestSegments, type ChatRequest, type CompletionResult, type StreamCallbacks } from './openai-client'

export interface Festgefahren {
  /** Nur der Denktext steckte fest (die Antwort hatte noch nicht begonnen). */
  denken: boolean
  /** Was vor der Wiederholung stand, ohne den Abschnitt selbst. */
  davor: string
}
export type GebremsteAntwort = CompletionResult & { festgefahren?: Festgefahren }

/** an = false: der Aufruf laeuft unveraendert durch. */
export async function gebremst(an: boolean, req: ChatRequest, cb: StreamCallbacks, aufruf: (req: ChatRequest, cb: StreamCallbacks) => Promise<CompletionResult>): Promise<GebremsteAntwort> {
  if (!an) return aufruf(req, cb)
  const halt = new AbortController()
  const texte = { content: '', reasoning: '' }
  const wachen = { content: new WiederholungsWache(), reasoning: new WiederholungsWache() }
  let werkzeug = false // ein Werkzeug-Aufruf kommt: diese Antwort nie abbrechen
  let fund: { kanal: 'content' | 'reasoning'; laenge: number } | null = null
  const lies = (kanal: 'content' | 'reasoning', t: string, weiter?: (t: string) => void): void => {
    if (fund) return // Rest, der schon unterwegs war
    texte[kanal] += t
    weiter?.(t)
    if (werkzeug) return
    const laenge = wachen[kanal].push(t)
    if (laenge < 0) return
    fund = { kanal, laenge }
    halt.abort()
  }
  let res: CompletionResult | null = null
  try {
    res = await aufruf({ ...req, signal: req.signal ? AbortSignal.any([req.signal, halt.signal]) : halt.signal }, {
      ...cb,
      onContent: (t) => lies('content', t, cb.onContent),
      onReasoning: (t) => lies('reasoning', t, cb.onReasoning),
      onToolCallDelta: (i, name, args) => { werkzeug = true; if (!fund) cb.onToolCallDelta?.(i, name, args) },
      onToolCallText: (i, name, text) => { werkzeug = true; if (!fund) cb.onToolCallText?.(i, name, text) }
    })
  } catch (e) {
    if (!fund || req.signal?.aborted) throw e
  }
  const f = fund as { kanal: 'content' | 'reasoning'; laenge: number } | null
  // Kam die ganze Antwort trotzdem an und hat das Modell sie selbst beendet (Server ohne Streaming), steckte es nicht fest: sie bleibt, wie sie ist
  if (!f || (res && (res.toolCalls.length || res.finishReason === 'stop'))) return res!
  const kurz = kuerzeWiederholung(texte[f.kanal], f.laenge)
  return {
    ...(res ?? { usage: null, timings: null, segments: requestSegments(req) }),
    content: texte.content, reasoning: texte.reasoning, [f.kanal]: kurz.text,
    toolCalls: [], finishReason: 'stop', festgefahren: { denken: f.kanal === 'reasoning', davor: kurz.davor }
  }
}
