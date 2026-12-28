// Welle 14: kleine Helfer fuer Steuern, Plan -> Umsetzen und dauerhafte Freigaben (Vorlage: src/core/permissions.ts,
// src/core/prompts/plan.ts - Kopie, keine Laufzeit-Abhaengigkeit zum Desktop-Code).
import type { ChatMessage, ToolCall } from './types'
import { isHarnessMessage } from './harness'

/** Nutzer-Text beim Knopf "Umsetzen" (wie src/core/types.ts PLAN_IMPLEMENT_TEXT). */
export const PLAN_IMPLEMENT_TEXT = 'Setze die Schritte oben um.'

/**
 * Shell-Befehl eines Aufrufs (run_command/run_background: command, verify: target); null = kein Befehl. Wie am PC: mehrzeilige Befehle
 * (mehrere Befehle in einem Aufruf) bekommen keine dauerhafte Freigabe.
 */
export function commandOfCall(call: Pick<ToolCall, 'name' | 'arguments'>): string | null {
  const a = call.arguments ?? {}
  const raw = call.name === 'run_command' || call.name === 'run_background' ? a.command : call.name === 'verify' ? a.target : undefined
  if (typeof raw !== 'string') return null
  const c = raw.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
  return c && !c.includes('\n') && c.length <= 500 && !c.startsWith('*') ? c : null // wie am PC: Muster hoechstens 500 Zeichen
}

/**
 * Zahl der Plan-Schritte wie am PC (src/core/prompts/plan.ts parsePlanSteps): nummerierte Punkte der obersten Ebene, sonst
 * Checkboxen, sonst Ueberschriften "### Schritt …", sonst Aufzaehlungspunkte; Code-Bloecke zaehlen nicht.
 */
export function planStepCount(content: string): number {
  const lines: string[] = []
  let inCode = false
  for (const l of content.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(l)) { inCode = !inCode; continue }
    if (!inCode) lines.push(l)
  }
  const count = (re: RegExp): number => {
    const hits = lines.map((l) => re.exec(l)).filter((m): m is RegExpExecArray => !!m && m[2].trim().length > 1)
    const top = Math.min(...hits.map((m) => m[1].length))
    return hits.filter((m) => m[1].length === top).length
  }
  for (const re of [/^( {0,3})\d+[.)]\s+(.+)$/, /^( {0,3})[-*+]\s+\[[ xX]\]\s+(.+)$/, /^()#{2,4}\s+(?:Schritt|Step|Etappe|Phase)\s*\d*[.:)]?\s*(.+)$/i, /^( {0,1})[-*+]\s+(.+)$/]) {
    const n = count(re)
    if (n >= 2) return n
  }
  return 0
}

/** Hat die Antwort mindestens zwei Plan-Schritte (wie die Karte "Umsetzen / Ändern" am PC)? */
export function looksLikePlan(content: string): boolean {
  return planStepCount(content) >= 2
}

/**
 * Welle 49: ab welcher Nachricht der Verlauf zum laufenden Auftrag gehoert (Start-Nachricht mit runId, danach eingespeiste
 * Nachrichten) - dort gibt es "Bearbeiten" auch waehrend des Laufs. Ohne bekannte Start-Nachricht: die letzte eigene. -1 = keine.
 */
export function runEditFrom(messages: ChatMessage[], runId: string | null): number {
  if (!runId) return -1
  const start = messages.findIndex((m) => m.role === 'user' && m.runId === runId)
  if (start >= 0) return start
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'user' && !messages[i]!.hidden && !isHarnessMessage(messages[i]!) && !messages[i]!.content.startsWith('[Zusammenfassung')) return i
  return -1
}

/** Welle 49: Hinweis, wenn eine wartende Nachricht schon eingespeist ist. */
export const STEER_TOO_LATE = 'Forge hat es schon gelesen. Zum Ändern lange auf die Nachricht drücken: „Ändern und neu senden“.'
