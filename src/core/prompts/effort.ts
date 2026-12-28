// Welle 12b Baustein 5a: Schwierigkeit schaetzen -> Denkaufwand pro Runde.
// KV-Cache: Systemprompt und reasoning_effort (das Template rendert ihn in den Systemprompt) bleiben IMMER gleich. Pro Runde aendert
// sich nur das Request-Feld enable_thinking; der Denkaufwand steht als Harness-Text in der Nachricht ("Reasoning effort: low/xhigh").
// Welle 13b: kein eigenes Denk-Budget mehr - der Server gibt es vor (16384); "leicht" wirkt nur ueber den Hinweis.
// Rein, ohne Datei-/Prozesszugriff.
import type { ChatMessage, Difficulty } from '../types'
import { HARNESS_EFFORT_PREFIX } from '../types'

export interface DifficultyInput {
  intents: readonly string[] // RULES-IDs aus parseDirectives (fix, debug, feature ...)
  files: number // genannte/angehaengte Dateien bzw. Dateien der Etappe
  userInput: string
}
export interface DifficultyEstimate {
  level: Difficulty
  reasons: string[] // deutsch, kurz (Anzeige im Hinweis und in der Hinweiszeile)
}

// Absicht -> Punkte (>= 3 schwer, >= 1 mittel)
const INTENT_SCORE: Record<string, { score: number; label: string }> = {
  debug: { score: 3, label: 'Debuggen' }, // Ursache unbekannt -> allein schon schwer
  fix: { score: 1, label: 'Fehler beheben' },
  broken: { score: 1, label: 'Fehler beheben' },
  perf: { score: 1, label: 'Performance' },
  refactor: { score: 1, label: 'Refactoring' },
  feature: { score: 1, label: 'neues Feature' }
}
// Reine Antwort-/Gespraechs-Absichten: ohne weitere Punkte immer leicht
const LIGHT_INTENTS = new Set(['explain', 'docs', 'question', 'brief', 'confirm', 'stop', 'knowledgeQ', 'codeOnly'])

/** Schwierigkeit aus Absicht, Dateizahl und Umfang der Aufgabe (deterministisch). */
export function estimateDifficulty(i: DifficultyInput): DifficultyEstimate {
  let score = 0
  const reasons: string[] = []
  for (const id of new Set(i.intents)) {
    const s = INTENT_SCORE[id]
    if (!s || reasons.includes(s.label)) continue
    score += s.score
    reasons.push(s.label)
  }
  if (i.files >= 3) { score += 2; reasons.push(`${i.files} Dateien`) }
  else if (i.files === 2) { score += 1; reasons.push('2 Dateien') }
  const text = i.userInput.trim()
  const listItems = text.split('\n').filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(l)).length
  if (listItems >= 3) { score += 1; reasons.push(`${listItems} Teilaufgaben`) }
  else if (text.length > 500) { score += 1; reasons.push('lange Aufgabe') }
  if (score >= 3) return { level: 'schwer', reasons }
  if (score >= 1) return { level: 'mittel', reasons }
  const light = i.intents.some((id) => LIGHT_INTENTS.has(id))
  if (light || text.length < 200) return { level: 'leicht', reasons: light ? ['nur Antwort/Erklärung'] : ['kleine Aufgabe'] }
  return { level: 'mittel', reasons }
}

/** Hinweis im Harness-Block (leer bei "mittel": dann gilt das normale Verhalten, kein Zusatztext). */
export function effortNote(e: DifficultyEstimate): string {
  const why = e.reasons.length ? ` (${e.reasons.join(', ')})` : ''
  if (e.level === 'leicht') return `${HARNESS_EFFORT_PREFIX}: niedrig (Reasoning effort: low)${why}. Kurz überlegen, dann direkt handeln – keine langen Abwägungen.`
  if (e.level === 'schwer') return `${HARNESS_EFFORT_PREFIX}: hoch${why}. Denke gründlich nach: Zusammenhänge und Ursache zuerst klären (lesen, belegen), dann in kleinen, prüfbaren Schritten ändern.`
  return ''
}

/** Harness-Nachricht nach `streak` roten verify in Folge: Denkaufwand fuer die naechste Runde sehr hoch. */
export function escalateNote(streak: number): string {
  return `${HARNESS_EFFORT_PREFIX} für diese Runde: sehr hoch (Reasoning effort: xhigh). verify war ${streak}× in Folge rot. Denke jetzt gründlich nach, bevor du etwas änderst: Was sagt die Fehlerausgabe genau? Welche Annahme deiner bisherigen Versuche war falsch? Welcher andere Ansatz behebt die Ursache?`
}

/** Kurztext fuer die Hinweiszeile (loop_guard effort). */
export function difficultyLabel(e: DifficultyEstimate): string {
  return `Schwierigkeit ${e.level}${e.reasons.length ? ` (${e.reasons.join(', ')})` : ''}`
}

const RANK: Record<Difficulty, number> = { leicht: 0, mittel: 1, schwer: 2 }
/** Hoehere der beiden Stufen. */
export function maxDifficulty(a: Difficulty, b: Difficulty): Difficulty {
  return RANK[a] >= RANK[b] ? a : b
}

/**
 * Welle 13c: Stufe des vorigen Laufs aus dem Verlauf (fuer "weiter"/Fragen: sonst galt die kurze Nachricht als "leicht" und eine
 * schwere Aufgabe lief mit wenig Nachdenken weiter). Letzte echte Nutzer-Nachricht (kein Harness-Text) und alles danach: Hinweis
 * "Denkaufwand: niedrig" -> leicht, "hoch"/"sehr hoch" (Eskalation nach rot) -> schwer, sonst mittel. null = kein voriger Lauf.
 */
export function effortFromHistory(messages: readonly ChatMessage[]): Difficulty | null {
  let start = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user' && !m.content.startsWith('[Harness]') && !m.content.startsWith('[Zusammenfassung')) { start = i; break }
  }
  if (start < 0) return null
  let level: Difficulty | null = null
  for (const m of messages.slice(start)) {
    if (m.role !== 'user' || !m.content.includes(HARNESS_EFFORT_PREFIX)) continue
    const l: Difficulty = /Denkaufwand(?: für diese Runde)?: (?:sehr )?hoch/.test(m.content) ? 'schwer' : /Denkaufwand: niedrig/.test(m.content) ? 'leicht' : 'mittel'
    level = level ? maxDifficulty(level, l) : l
  }
  return level ?? 'mittel'
}
