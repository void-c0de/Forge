// Welle 87: „Verlauf zusammenfassen“ und „Alte Ausgaben entfernen“ (Knopf, /komprimieren, Handy-App - alle ueber IPC.CONTEXT_COMPRESS).
// Eigene Datei ohne Fenster-Abhaengigkeit, damit der ganze Ablauf gegen den Mock-Server pruefbar ist.
// Gekuerzt wird nur, was das Modell bekommt (Stand je Chat wie bei der Automatik, core/agent.ts setView). Der gespeicherte, sichtbare
// Chat bleibt Nachricht fuer Nachricht stehen - darum bleiben auch Titel und Reihenfolge der Chat-Liste, wie sie sind.
import { z } from 'zod'
import { contextLimits, type ContextStats, type ContextWindowSource } from '../core/types'
import { estimateMessagesTokens } from '../core/context/tokens'
import { dropToolOutputs, mergeCompressed, SUMMARY_PREFIX } from '../core/context/compressor'
import type { Kuerzung } from '../core/kuerzung'
import { loadSettings } from './settings'
import { getSession, setSessionStats } from './sessions'
import { abortPrewarm, agent, gpuSlot, isRunBusy, isSessionRunBusy, rewarmSession, summarizeSession, yieldLearning } from './runs'
import { fallbackWindow } from './models'
import type { engineMemory } from './engine-info'

/** Welle 91: was die Zeile im Chat zeigt - Token vorher/nachher (was das Modell fuer den Verlauf bekommt) und die Zusammenfassung selbst. */
export interface KuerzErgebnis { removedTokens: number; stats: ContextStats; before: number; after: number; text?: string }
/** Meldung, wenn der Benutzer das Zusammenfassen selbst abgebrochen hat (Fenster und App erkennen sie daran). */
export const KUERZEN_ABGEBROCHEN = 'Zusammenfassen abgebrochen.'
/** Welle 91: laufendes Zusammenfassen je Chat - „Abbrechen“ an der Zeile bzw. Esc beendet genau diesen Modellaufruf. */
const laufend = new Map<string, AbortController>()
/** true = es lief eines und wird jetzt beendet. Der Verlauf bleibt dann, wie er war. */
export function kuerzenAbbrechen(o: unknown): boolean {
  const c = laufend.get(z.object({ sessionId: z.string() }).parse(o).sessionId)
  c?.abort()
  return !!c
}

/**
 * o = { sessionId, method, fokus?, id? }; fokus = Text hinter „/komprimieren“ (woertlich, hoechstens 300 Zeichen gehen ans Modell).
 * id (Welle 91) = Kennung der Zeile, die Fenster bzw. App schon zeigen; unter ihr wird das Ergebnis im Chat gespeichert.
 */
export async function verlaufKuerzen(o: unknown, engineInfo?: ReturnType<typeof engineMemory>): Promise<KuerzErgebnis> {
  const { sessionId, method, fokus, id } = z.object({ sessionId: z.string(), method: z.enum(['drop_tool_outputs', 'summarize']), fokus: z.string().optional().catch(undefined), id: z.string().max(80).optional().catch(undefined) }).parse(o)
  const at = Date.now()
  // Welle 13b: nie waehrend eines Laufs (der Lauf fuehrt seinen Stand selbst); Zusammenfassen braucht das Modell - nur ein Platz
  if (isSessionRunBusy(sessionId) || (method === 'summarize' && isRunBusy())) {
    throw new Error('Während ein Auftrag läuft, geht das Zusammenfassen nicht – bitte warten, bis er fertig ist.')
  }
  const s = loadSettings()
  if (method === 'summarize') { abortPrewarm(); yieldLearning() } // Vorwaermen und Lernen haben keinen Vorrang - danach wird ohnehin nachgewaermt
  const ctl = new AbortController()
  if (method === 'summarize') laufend.set(sessionId, ctl)
  const release = method === 'summarize' ? await gpuSlot.acquire('Zusammenfassen') : null
  let result: KuerzErgebnis
  try {
    if (ctl.signal.aborted) throw new Error(KUERZEN_ABGEBROCHEN) // abgebrochen, waehrend noch auf den Platz gewartet wurde
    const session = getSession(sessionId)
    const start = [...session.messages] // eigene Liste: der Chat kann inzwischen hinten wachsen (z. B. ein Lauf vom Handy)
    const bisher = agent.sentHistory({ sessionId, messages: start })
    const before = estimateMessagesTokens(bisher)
    // Welle 72: Zusammenfassen als Fortsetzung des Chats (gleiches Praefix wie die automatische Kompression, Modell dieses Chats)
    const kurz = method === 'summarize' ? await summarizeSession(sessionId, start, ctl.signal, fokus).catch((e: unknown) => { throw ctl.signal.aborted ? new Error(KUERZEN_ABGEBROCHEN) : e }) : dropToolOutputs(bisher)
    // N6: inzwischen angehaengte Nachrichten stehen einfach hinter dem Stand; hat sich der Chat vorne geaendert, nichts setzen
    const jetzt = getSession(sessionId).messages
    if (!mergeCompressed(start, [], jetzt)) throw new Error('Der Chat hat sich beim Zusammenfassen geändert – bitte noch einmal versuchen.')
    const removedTokens = Math.max(0, before - estimateMessagesTokens(kurz))
    if (removedTokens > 0) agent.setView(sessionId, start, kurz) // nur der Stand fuers Modell - keine Nachricht wird entfernt oder geaendert
    const after = estimateMessagesTokens(agent.sentHistory({ sessionId, messages: jetzt }))
    // Welle 15 Punkt 8 / Welle 16: Herkunft behalten bzw. bestimmen (Einstellung -> zuletzt gemessen -> "geschätzt")
    const fb = session.stats?.contextWindow ? null : fallbackWindow(s.model, engineInfo)
    const contextWindow = session.stats?.contextWindow || fb!.contextWindow
    const contextWindowSource: ContextWindowSource | undefined = fb ? fb.source : session.stats?.contextWindowSource
    const lim = contextLimits(contextWindow, s.agent.compressThresholdPct)
    const stats: ContextStats = {
      ...(session.stats ?? { lastPromptTokens: 0, lastCompletionTokens: 0, tokensPerSecond: 0, lastResponseMs: 0 }),
      contextWindow,
      ...(contextWindowSource ? { contextWindowSource } : {}),
      usedTokens: after,
      usedPct: Math.min(100, Math.round((after / contextWindow) * 1000) / 10),
      compressThresholdPct: lim.compressPct,
      compressAtTokens: lim.compressAt,
      warnAtTokens: lim.warnAt,
      newChatAtTokens: lim.newChatAt
    }
    // Welle 91: die Zeile im Chat. Sie steht neben den Nachrichten (nie beim Modell) hinter der letzten Nachricht, die es beim Befehl gab.
    const nachher = removedTokens > 0 ? estimateMessagesTokens(kurz) : before
    const text = method === 'summarize' && removedTokens > 0 ? kurz.find((m) => m.role === 'user' && m.content.startsWith(SUMMARY_PREFIX))?.content.slice(SUMMARY_PREFIX.length).trim() : undefined
    const zeile: Kuerzung = { id: id ?? `k-${at}`, method, at, endAt: Date.now(), nach: start.length, stand: removedTokens > 0 ? 'fertig' : 'nichts', before, after: nachher, ...(text ? { text } : {}) }
    setSessionStats(sessionId, stats, zeile)
    result = { removedTokens, stats, before, after: nachher, ...(text ? { text } : {}) }
  } finally {
    if (laufend.get(sessionId) === ctl) laufend.delete(sessionId)
    release?.()
  }
  // Der Stand fuers Modell ist vorne neu -> diese Unterhaltung einmal nachwaermen
  if (method === 'summarize') void rewarmSession(sessionId)
  return result
}
