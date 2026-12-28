// Welle 31 Teil 1: Modellfamilie und gesendete Denkstufe je Modell (ohne Electron, testbar).
// - default (z. B. Qwen 3.8, Architektur qwen35): alles wie bisher - reasoning_effort oben im Body und in chat_template_kwargs.
// - qwen4 (Qwen 4, llama.cpp): kennt nur low/high/xhigh bzw. "none" (Denken aus); "medium" lehnt der Server ab -> medium wird high.
//   Denken aus = reasoning_effort "none" oben im Body, KEIN reasoning_effort in chat_template_kwargs, kein enable_thinking.
// Die Abbildung ist deterministisch: dieselbe Benutzer-Stufe ergibt im ganzen Chat denselben gesendeten Wert (KV-Cache).
import type { ReasoningEffort } from '../types'

/** Welle 81: so darf das Wort einer Denkstufe aussehen - alles andere uebergeht Forge. Steht hier, damit auch die App es ohne zod hat. */
export const STUFEN_WORT = /^[A-Za-z0-9_.-]{1,24}$/

export type ModelFamily = 'qwen4' | 'default'
/** Einstellung model.family: auto = aus Modell-ID bzw. Architektur erkennen. */
export type ModelFamilySetting = 'auto' | 'qwen3' | 'qwen4'

const QWEN4_ID = /qwen[\s._-]?4(?!\d)/i
const QWEN4_ARCH = /^qwen[\s._-]?4(?!\d)/i

/** Familie aus Einstellung (Vorrang, ausser auto), Modell-ID und Architektur laut /props. */
export function modelFamily(modelId: string, arch?: string, setting: ModelFamilySetting = 'auto'): ModelFamily {
  if (setting === 'qwen4') return 'qwen4'
  if (setting === 'qwen3') return 'default'
  if (QWEN4_ID.test(modelId ?? '')) return 'qwen4'
  if (arch && QWEN4_ARCH.test(arch.trim())) return 'qwen4'
  return 'default'
}

/** Welle 78: Qwen 3.x oder Qwen 4 (Modell-ID oder Architektur wie "qwen35")? Nur sie bekommen Denk-Felder auch ohne Modell-Profil. */
export function isQwen(modelId: string, arch?: string): boolean {
  return /qwen[\s._-]?[34]/i.test(modelId ?? '') || /^qwen[\s._-]?[34]/i.test(arch?.trim() ?? '')
}

/** Gesendete Denkstufe: top = reasoning_effort oben im Body, kwargs = chat_template_kwargs.reasoning_effort (fehlt = nicht senden). */
export interface WireEffort {
  top: string
  kwargs?: string
}

/** Qwen-4-Stufe zur Benutzer-Stufe (medium gibt es dort nicht -> high). */
export function qwen4Effort(effort: ReasoningEffort): ReasoningEffort {
  return effort === 'medium' ? 'high' : effort
}

/** Welle 40: Standard-Stufe zur Benutzer-Stufe (Qwen 3.8 kennt low/medium/xhigh - "high" gibt es dort nicht -> xhigh). */
export function defaultEffort(effort: ReasoningEffort): ReasoningEffort {
  return effort === 'high' ? 'xhigh' : effort
}

export function wireEffort(family: ModelFamily, effort: ReasoningEffort, thinkingOff = false): WireEffort {
  if (family !== 'qwen4') {
    const e = defaultEffort(effort)
    return { top: e, kwargs: e }
  }
  if (thinkingOff) return { top: 'none' }
  const e = qwen4Effort(effort)
  return { top: e, kwargs: e }
}

/** Stufen, die der Template-Selbsttest fuer diese Familie prueft (genau die, die Forge senden kann). */
export function familyEffortLevels(family: ModelFamily): string[] {
  return family === 'qwen4' ? ['low', 'high', 'xhigh', 'none'] : ['low', 'medium', 'xhigh']
}

/** Anzeigename der Familie (Doktor, Kontext-Dialog). */
export function familyLabel(family: ModelFamily): string {
  return family === 'qwen4' ? 'Qwen 4' : 'Standard (z. B. Qwen 3.8)'
}

// ---- Welle 32 Punkt 4: Hybrid-Modelle (Attention + rekurrente Schichten) ----
// Sie koennen im KV-Cache nicht beliebig zurueckspringen, sondern nur zu gespeicherten Checkpoints (Abstand >= --checkpoint-min-step).
const HYBRID_ARCH = /^(qwen3(5|6|next)|qwen[\s._-]?4|nemotron[_-]?h|granite[_-]?hybrid|falcon[_-]?h|jamba|mamba|lfm2|plamo2)/i
/** Rueckfall fuer den Checkpoint-Abstand, wenn /running ihn nicht meldet (Tokens). */
export const HYBRID_CHECKPOINT_STEP = 512

/** Hybrid-Modell? Qwen 4 immer, sonst nach der Architektur laut /props (z. B. qwen35 = Qwen 3.8). Unbekannt = nein. */
export function isHybridModel(family: ModelFamily, arch?: string): boolean {
  return family === 'qwen4' || (!!arch && HYBRID_ARCH.test(arch.trim()))
}
