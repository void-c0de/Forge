// Laeuft in diesem Chat gerade ein Schritt (Befehl, Datei lesen …)? Dann schreibt das Modell nicht: Neues kommt erst danach an die Reihe.
import type { ChatMessage } from '../../../core/types'

/** Hat die letzte Antwort einen Schritt ohne Ergebnis (er laeuft gerade)? */
export function offenerSchritt(messages: ChatMessage[] | undefined): boolean {
  const da = new Set<string>()
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const m = messages![i]
    if (m.role === 'tool') da.add(m.toolCallId ?? '')
    else if (m.role === 'assistant') return !!m.toolCalls?.some((c) => !da.has(c.id))
    else return false
  }
  return false
}
