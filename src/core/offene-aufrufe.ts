// Welle 86: Kein Werkzeug-Aufruf bleibt ohne Ergebnis im Verlauf. Die Antwort mit den Aufrufen wird gespeichert, BEVOR die Werkzeuge
// laufen; ein „Stopp“ oder ein Absturz mitten in der Runde liess die uebrigen Aufrufe ohne Ergebnis stehen, und das Modell wusste beim
// naechsten Auftrag nicht, welcher Befehl noch lief. Nachgetragen wird NUR am Ende des Verlaufs (nie in der Mitte: sonst laese der Server
// ab dort neu ein), je offenem Aufruf eine Werkzeug-Nachricht mit einem von zwei festen Saetzen. Rein, ohne Datei- und Netzzugriff.
// Aufgerufen im Abbruch-Zweig des Laufs (agent.ts) und vor dem naechsten Start (main/runs.ts, deckt den Absturz ab).
import { HARNESS_OFFEN_PREFIX, type ChatMessage } from './types'
import { callKind, getTool } from './tools/registry'
import { estimateMessageTokens } from './context/tokens'

/** Lesender Aufruf, der nicht mehr lief: nichts ist geschehen. */
export const AUFRUF_NICHT_AUSGEFUEHRT = `${HARNESS_OFFEN_PREFIX}: Dieser Aufruf wurde nicht mehr ausgeführt. Wiederhole ihn, falls er noch nötig ist.`
/** Schreibender oder ausfuehrender Aufruf: ob und wie weit er lief, ist nicht bekannt. */
export const AUFRUF_UNTERBROCHEN = `${HARNESS_OFFEN_PREFIX}: Dieser Aufruf wurde unterbrochen, seine Wirkung ist unbekannt. Sieh erst nach, was davon schon geschehen ist, und wiederhole ihn nur, falls nötig.`

/**
 * Werkzeug-Nachrichten fuer die Aufrufe ohne Ergebnis am ENDE des Verlaufs (leer = nichts offen). Der Verlauf selbst bleibt unveraendert;
 * der Aufrufer haengt das Ergebnis hinten an. Steht hinter der Antwort mit den Aufrufen schon etwas anderes als Werkzeug-Ergebnisse, wird
 * nichts nachgetragen.
 */
export function offeneAufrufeNachtragen(messages: readonly ChatMessage[]): ChatMessage[] {
  let i = messages.length - 1
  while (i >= 0 && messages[i].role === 'tool') i--
  const a = messages[i]
  if (!a || a.role !== 'assistant' || !a.toolCalls?.length) return []
  const da = new Set(messages.slice(i + 1).map((m) => m.toolCallId))
  return a.toolCalls.filter((c) => !da.has(c.id)).map((c) => {
    const def = getTool(c.name)
    const lesend = !!def && callKind(def, c.arguments ?? {}) === 'read'
    const m: ChatMessage = { role: 'tool', content: lesend ? AUFRUF_NICHT_AUSGEFUEHRT : AUFRUF_UNTERBROCHEN, toolCallId: c.id, toolName: c.name, ok: false, createdAt: Date.now(), ...(a.fixRun ? { fixRun: a.fixRun } : {}) }
    m.tokens = estimateMessageTokens(m)
    return m
  })
}
