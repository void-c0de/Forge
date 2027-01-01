// Welle 61: Adaptive Thinking-Bremse pro Runde (speziell fuer Qwen 4 35B-A3B / lokale Thinking-Modelle).
// Steuert ausschliesslich das Request-Feld reasoning_budget_tokens (nie den Systemprompt oder reasoning_effort) -> KV-Cache bleibt 100 % stabil!
// In Lese-/Suchrunden knappes Budget (stoppt 1500+ Token Overthinking vor einem simplen grep/read_file),
// beim Editieren mittel, nach rotem verify voll (ungebremst).
import type { EffortChoice, ReasoningEffort } from '../types'

// Welle 69: vorher 768/2048, kam aber nie beim Server an (falscher Feldname). Jetzt wirkt die Bremse - deshalb grosszuegiger.
export const THINKING_BUDGET_EXPLORE = 4096
export const THINKING_BUDGET_EDIT = 8192
/** Welle 72: „low“ nur fuer einen Auftrag - kurz nachdenken, ohne die Denkstufe am Prompt-Anfang zu aendern. */
export const THINKING_BUDGET_LOW = 1024
/** Welle 93: Steht der Chat auf „low“, galt trotzdem die Grenze von „high“ - manche Modelle halten sich nicht an das Wort allein. Beim Aendern etwas mehr. */
export const THINKING_BUDGET_LOW_EDIT = 2048
/** Welle 94: „high“ ist gewaehlt, damit das Modell gruendlich denkt. Gemessen (NemoChonk, Strata): eine schwere Frage braucht 7.504 Denk-Token, bei 4.096
 *  waere sie mitten im Gedanken abgeschnitten - und die abgeschnittenen Antworten waren falsch. */
export const THINKING_BUDGET_HIGH = 8192
export const THINKING_BUDGET_HIGH_EDIT = 16384

const GEBREMST: readonly ReasoningEffort[] = ['minimal', 'low', 'medium', 'high']

export interface ThinkingBudgetInput {
  enabled: boolean
  round: number
  hasEdited: boolean
  verifyRedStreak: number
  noThinking?: boolean
  baseBudget?: number
  reasoningEffort?: ReasoningEffort
  thinkHard?: boolean
  /** Welle 72: Aufwand nur fuer diesen Auftrag (die Stufe im Prompt bleibt) - hier wirkt er. */
  once?: EffortChoice
}

/**
 * Liefert ein adaptives reasoning_budget fuer die aktuelle Runde oder undefined (= Server-Standard / ungebremst).
 * Respektiert ausdrueckliche Nutzer-Vorgaben (baseBudget, xhigh, thinkHard, noThinking).
 */
export function adaptiveThinkingBudget(input: ThinkingBudgetInput): number | undefined {
  if (input.noThinking) return undefined
  if (input.once === 'low' || input.once === 'minimal') return THINKING_BUDGET_LOW
  if (input.once === 'high' || input.once === 'xhigh' || input.once === 'max') return undefined
  if (!input.enabled) return undefined
  if (typeof input.baseBudget === 'number' && input.baseBudget > 0) return undefined
  if (input.thinkHard) return undefined
  // Hoechste Stufen (und Woerter, die Forge nicht einordnen kann) sind eine ausdrueckliche Wahl: ungebremst
  if (input.reasoningEffort && !GEBREMST.includes(input.reasoningEffort)) return undefined
  // Nach rotem verify: volles Denken fuer echte Ursachenanalyse
  if (input.verifyRedStreak >= 1) return undefined
  // Orientierungs-/Suchphase (erste Runden ohne Edit): knappes Budget gegen Overthinking
  const knapp = input.reasoningEffort === 'low' || input.reasoningEffort === 'minimal'
  const gruendlich = input.reasoningEffort === 'high'
  if (!input.hasEdited && input.round < 4) return knapp ? THINKING_BUDGET_LOW : gruendlich ? THINKING_BUDGET_HIGH : THINKING_BUDGET_EXPLORE
  // Editier-Phase oder tiefere Analyse ohne rotes verify: mittleres Budget
  return knapp ? THINKING_BUDGET_LOW_EDIT : gruendlich ? THINKING_BUDGET_HIGH_EDIT : THINKING_BUDGET_EDIT
}
