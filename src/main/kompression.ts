// Welle 87: „Verlauf zusammenfassen“ und „Alte Ausgaben entfernen“ (Knopf, /komprimieren, Handy-App - alle ueber IPC.CONTEXT_COMPRESS).
// Eigene Datei ohne Fenster-Abhaengigkeit, damit der ganze Ablauf gegen den Mock-Server pruefbar ist.
// Gekuerzt wird nur, was das Modell bekommt (Stand je Chat wie bei der Automatik, core/agent.ts setView). Der gespeicherte, sichtbare
// Chat bleibt Nachricht fuer Nachricht stehen - darum bleiben auch Titel und Reihenfolge der Chat-Liste, wie sie sind.
import { z } from 'zod'
import { contextLimits, type ContextStats, type ContextWindowSource } from '../core/types'
import { estimateMessagesTokens } from '../core/context/tokens'
import { dropToolOutputs, mergeCompressed } from '../core/context/compressor'
import { loadSettings } from './settings'
import { getSession, setSessionStats } from './sessions'
import { abortPrewarm, agent, gpuSlot, isRunBusy, isSessionRunBusy, rewarmSession, summarizeSession, yieldLearning } from './runs'
import { fallbackWindow } from './models'
import type { engineMemory } from './engine-info'

/** o = { sessionId, method, fokus? }; fokus = Text hinter „/komprimieren“ (woertlich, hoechstens 300 Zeichen gehen ans Modell). */
export async function verlaufKuerzen(o: unknown, engineInfo?: ReturnType<typeof engineMemory>): Promise<{ removedTokens: number; stats: ContextStats }> {
  const { sessionId, method, fokus } = z.object({ sessionId: z.string(), method: z.enum(['drop_tool_outputs', 'summarize']), fokus: z.string().optional().catch(undefined) }).parse(o)
  // Welle 13b: nie waehrend eines Laufs (der Lauf fuehrt seinen Stand selbst); Zusammenfassen braucht das Modell - nur ein Platz
  if (isSessionRunBusy(sessionId) || (method === 'summarize' && isRunBusy())) {
    throw new Error('Während ein Auftrag läuft, geht das Zusammenfassen nicht – bitte warten, bis er fertig ist.')
  }
  const s = loadSettings()
  if (method === 'summarize') { abortPrewarm(); yieldLearning() } // Vorwaermen und Lernen haben keinen Vorrang - danach wird ohnehin nachgewaermt
  const release = method === 'summarize' ? await gpuSlot.acquire('Zusammenfassen') : null
  let result: { removedTokens: number; stats: ContextStats }
  try {
    const session = getSession(sessionId)
    const start = [...session.messages] // eigene Liste: der Chat kann inzwischen hinten wachsen (z. B. ein Lauf vom Handy)
    const bisher = agent.sentHistory({ sessionId, messages: start })
    const before = estimateMessagesTokens(bisher)
    // Welle 72: Zusammenfassen als Fortsetzung des Chats (gleiches Praefix wie die automatische Kompression, Modell dieses Chats)
    const kurz = method === 'summarize' ? await summarizeSession(sessionId, start, undefined, fokus) : dropToolOutputs(bisher)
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
    setSessionStats(sessionId, stats)
    result = { removedTokens, stats }
  } finally {
    release?.()
  }
  // Der Stand fuers Modell ist vorne neu -> diese Unterhaltung einmal nachwaermen
  if (method === 'summarize') void rewarmSession(sessionId)
  return result
}
