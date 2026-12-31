// Zusammengefasster Stand eines Chats fuers Modell: welche gespeicherten Nachrichten er ersetzt und wann er noch passt. Eigene kleine Datei
// (Welle 87), damit Sitzungen und Stand-Dateien im Hauptprozess dafuer nicht den ganzen Agenten laden.
import { createHash } from 'node:crypto'
import type { ChatMessage } from './types'

/** Schluessel einer Verlaufs-Nachricht (wie gespeichert): erkennt die Nachrichten einer Sitzung im naechsten Lauf wieder. */
export function messageKey(m: ChatMessage): string {
  const body = `${m.content}\u0000${m.toolCallId ?? ''}\u0000${m.toolCalls ? JSON.stringify(m.toolCalls) : ''}`
  return `${m.role}|${m.createdAt}|${createHash('sha1').update(body).digest('hex').slice(0, 16)}`
}
/** Welle 27 Punkt 1: im Request zusammengefasste Nachricht - Schluessel der gespeicherten Nachrichten, die sie darstellt. */
export type CoveringMessage = ChatMessage & { covers?: string[] }
/** Komprimierter Stand einer Sitzung: welche gespeicherten Nachrichten (covered) im letzten Request durch replacement ersetzt waren. */
export interface CompressedView {
  covered: string[]
  replacement: ChatMessage[]
}
/**
 * Welle 87: der Stand, soweit er zu diesem Verlauf passt. Passt jeder Schluessel, ist es der Stand selbst. Fehlt nur das Ende des
 * abgedeckten Teils („Neu generieren“, „Bearbeiten“, Abzweig, Zurueckspulen) und stehen genau diese Nachrichten woertlich am Ende von
 * replacement, gilt der Stand ohne sie weiter: gesendet wird dann ein Anfang dessen, was schon gesendet war. Reicht die Stelle in den
 * zusammengefassten Teil oder hat sich vorn etwas geaendert: undefined (voller Verlauf, wie bisher).
 */
export function viewFor(view: CompressedView | undefined, messages: readonly ChatMessage[]): CompressedView | undefined {
  if (!view) return undefined
  let n = 0
  while (n < view.covered.length && n < messages.length && view.covered[n] === messageKey(messages[n])) n++
  if (n === view.covered.length) return view
  const weg = view.covered.length - n
  const bleibt = view.replacement.length - weg
  if (bleibt < 1) return undefined
  for (let i = 0; i < weg; i++) {
    const m = view.replacement[bleibt + i] as CoveringMessage
    if (m.covers || messageKey(m) !== view.covered[n + i]) return undefined
  }
  return { covered: view.covered.slice(0, n), replacement: view.replacement.slice(0, bleibt) }
}
/** Welle 39 Punkt 3: dauerhafter Speicher der komprimierten Staende (Main: Datei je Chat). Fehlt = nur im Speicher (wie frueher). */
export interface CompressedViewStore {
  load(sessionId: string): CompressedView | undefined
  save(sessionId: string, view: CompressedView): void
}
