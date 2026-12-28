// Welle 24: Lesebestaetigung an Benutzer-Nachrichten (wie Claude Desktop). Reine Logik ohne Node-Importe - genutzt vom
// Hauptprozess (runs.ts: Status setzen und speichern), vom Chat am PC (MessageActions) und, als Kopie, von der Android-App
// (mobile/src/lib/delivery.ts).
//   - gesendet (✓): angenommen bzw. in der Warteschlange
//   - gelesen (✓✓): das Modell hat mit dem Einlesen begonnen (erster Einlese-Fortschritt bzw. erstes Token); Steuer-Nachricht: eingespeist
//   - nicht zugestellt (!): Lauf-Start fehlgeschlagen (Knopf "Neu senden")
// Das Feld delivery geht nie ans Modell (toOpenAiMessages nimmt nur role/content/Tool-Felder) - der KV-Praefix bleibt gleich.
import type { ChatMessage, MessageDelivery, RunEvent } from './types'

/** Status einer Benutzer-Nachricht; ohne Feld (alte Chats, Steuer-Nachrichten) = gelesen. */
export function deliveryOf(m: Pick<ChatMessage, 'delivery'>): MessageDelivery {
  return m.delivery ?? 'read'
}

export interface DeliveryView {
  icon: string
  tooltip: string
  /** CSS-Klasse (sent / read / failed) - gelesen in Forge-Lila. */
  cls: MessageDelivery
}

/** Anzeige: Haekchen und Tooltip. queued = der Lauf wartet noch in der Warteschlange (anderer Auftrag laeuft). */
export function deliveryView(state: MessageDelivery, queued = false): DeliveryView {
  if (state === 'read') return { icon: '✓✓', tooltip: 'Gelesen von Forge', cls: 'read' }
  if (state === 'failed') return { icon: '!', tooltip: 'Nicht zugestellt – der Auftrag konnte nicht starten. „Neu senden“ versucht es noch einmal.', cls: 'failed' }
  return { icon: '✓', tooltip: queued ? 'Wartet in der Warteschlange' : 'Gesendet', cls: 'sent' }
}

/** Relative Zeit unter der Nachricht: "gerade eben", "vor 1 Minute", "vor 5 Minuten", "vor 2 Stunden", "gestern", Datum. */
export function sinceText(ts: number, now: number): string {
  const min = Math.floor(Math.max(0, now - ts) / 60_000)
  if (min < 1) return 'gerade eben'
  if (min < 60) return min === 1 ? 'vor 1 Minute' : `vor ${min} Minuten`
  const h = Math.floor(min / 60)
  if (h < 24) return h === 1 ? 'vor 1 Stunde' : `vor ${h} Stunden`
  const d = Math.floor(h / 24)
  if (d === 1) return 'gestern'
  if (d < 7) return `vor ${d} Tagen`
  return new Date(ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Absolute Zeit fuer den Tooltip der relativen Zeit. */
export function absoluteTime(ts: number): string {
  return new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Index der Benutzer-Nachricht, die ein delivery-Ereignis meint: gleiche createdAt, sonst gleicher Lauf, sonst die letzte
 *  noch "gesendete" (lokal angehaengte Nachricht eines aelteren Hauptprozesses). -1 = keine. */
export function deliveryIndex(messages: readonly ChatMessage[], e: { runId: string; createdAt: number }): number {
  // von hinten: die juengste passende Nachricht (zwei Nachrichten in derselben Millisekunde)
  const users = messages.map((m, i) => ({ m, i })).filter((x) => x.m.role === 'user' && !x.m.hidden).reverse()
  const hit = users.find((x) => x.m.createdAt === e.createdAt && x.m.delivery !== undefined)
    ?? users.find((x) => x.m.runId === e.runId)
    ?? users.find((x) => x.m.delivery === 'sent')
  return hit ? hit.i : -1
}

/** Status in die Nachrichtenliste uebernehmen (neue Liste; unveraendert, wenn keine Nachricht passt oder der Status gleich ist).
 *  Welle 77: Liest das Modell eine Nachricht, liest es auch die davor, die an einem Serverfehler gescheitert waren - sie stehen im selben Verlauf
 *  (nur die mit Lauf-Nummer; ohne sie steht die Nachricht bloss im Fenster). */
export function applyDelivery(messages: ChatMessage[], e: { runId: string; createdAt: number; state: MessageDelivery }): ChatMessage[] {
  const i = deliveryIndex(messages, e)
  if (i < 0 || messages[i].delivery === e.state) return messages
  const next = messages.slice()
  next[i] = { ...messages[i], delivery: e.state }
  if (e.state === 'read') for (let k = 0; k < i; k++) if (next[k].delivery === 'failed' && next[k].runId) next[k] = { ...next[k], delivery: 'read' }
  return next
}

/** Welle 77: „Neu senden“ an der letzten eigenen Nachricht, die schon im Verlauf steht (der Auftrag scheiterte erst danach am Server): dann
 *  geht der Auftrag weiter - eine Kopie stuende zweimal im Chat und beim Modell. */
export function weitermachenReicht(messages: readonly ChatMessage[], m: ChatMessage): boolean {
  return !!m.runId && messages.filter((x) => x.role === 'user' && !x.hidden && x.delivery !== undefined).at(-1) === m
}

export interface DeliveryStep {
  /** Ereignis zum Weitergeben (die Benutzer-Nachricht des Laufs bekommt delivery 'sent'). */
  event: RunEvent
  /** Neuer Status der Benutzer-Nachricht (speichern und als 'delivery'-Ereignis melden). */
  update?: { createdAt: number; state: MessageDelivery }
}

/**
 * Hauptprozess: verfolgt je Lauf die Benutzer-Nachricht (die 'message' mit runId des Laufs). Sie startet als 'sent';
 * 'read' beim ersten Einlese-Fortschritt (wait_progress prompt) bzw. ersten Token bzw. Laufende ohne Abbruch;
 * 'failed', wenn der Lauf vorher mit einem fatalen Fehler endet. Steuer-Nachrichten (ohne runId) bleiben ohne Feld = gelesen,
 * denn sie erscheinen erst, wenn sie eingespeist sind.
 */
export function deliveryTracker(runId: string): (e: RunEvent) => DeliveryStep {
  let pending: number | null = null
  let settled = false
  return (e) => {
    if (e.runId !== runId || settled) return { event: e }
    if (e.type === 'message' && e.message.role === 'user' && e.message.runId === runId && pending === null) {
      pending = e.message.createdAt
      return { event: { ...e, message: { ...e.message, delivery: 'sent' } } }
    }
    if (pending === null) return { event: e }
    const read = (e.type === 'wait_progress' && e.phase === 'prompt') || e.type === 'token' || (e.type === 'done' && e.status !== 'aborted')
    const failed = e.type === 'error' && e.fatal
    if (!read && !failed) return { event: e }
    settled = true
    return { event: e, update: { createdAt: pending, state: read ? 'read' : 'failed' } }
  }
}
