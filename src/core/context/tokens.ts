// Token-Schaetzung (SPEC 5)
import type { ChatMessage } from '../types'

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5)
}

/** Welle 13b: reasoning zaehlt nicht - der Denktext wird normalerweise nicht zurueckgesendet (toOpenAiMessages).
 *  o.reasoning (Welle 32): Denktext zaehlt mit, weil er mitgeschickt wird (ModelConfig.reasoningKept). */
export function estimateMessageTokens(m: ChatMessage, o: { reasoning?: boolean } = {}): number {
  let n = estimateTokens(m.content) + 4
  if (m.role === 'user' && m.vorab) n += estimateTokens(m.vorab) + 4 // Welle 95: geht als eigene Nachricht davor mit
  if (o.reasoning && m.role === 'assistant' && m.reasoning) n += estimateTokens(m.reasoning)
  if (m.toolCalls?.length) n += estimateTokens(JSON.stringify(m.toolCalls))
  // Welle 31: Bilder zaehlen mit ihrer Schaetzung (Patches a 28 px bzw. pauschal 1024) - auch zur Kompressions-Schwelle
  if (m.images?.length && !m.imagesDropped) for (const i of m.images) n += i.tokens > 0 ? i.tokens : 1024
  return n
}

export function estimateMessagesTokens(messages: ChatMessage[], o: { reasoning?: boolean } = {}): number {
  return messages.reduce((s, m) => s + estimateMessageTokens(m, o), 0)
}
