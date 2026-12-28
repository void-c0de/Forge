// Eigene Stichwoerter vom Modell anlegen lassen (Tool keyword_rules): reine Pruef- und Aenderungsfunktionen auf der Liste
// settings.agent.keywordRules. Main (src/main/keyword-rules.ts) laedt/speichert, der Kern bleibt ohne Dateizugriff.
import type { CustomKeywordEffect, CustomKeywordRule } from './types'
import { customPatternToRegex } from './prompts/directive-patterns'

export const KEYWORD_RULES_MAX = 200
export const KEYWORD_EFFECTS: CustomKeywordEffect[] = ['none', 'readOnly', 'noVerify', 'noTools', 'thinkHard']

export interface KeywordRuleInput {
  pattern?: string
  label?: string
  note?: string
  effect?: string
  regex?: boolean
  enabled?: boolean
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')
const newId = (): string => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Prueft eine (fertige) Regel; wirft einen deutschen Fehlertext. */
export function validateKeywordRule(r: CustomKeywordRule, others: readonly CustomKeywordRule[]): void {
  if (!r.pattern.trim()) throw new Error('Muster (pattern) ist leer.')
  if (r.pattern.length > 500) throw new Error('Muster ist zu lang (max. 500 Zeichen).')
  if (!r.note.trim()) throw new Error('Hinweis ans Modell (note) ist leer.')
  if (r.note.length > 2000) throw new Error('Hinweis ist zu lang (max. 2000 Zeichen).')
  if ((r.label ?? '').length > 60) throw new Error('Name (name) ist zu lang (max. 60 Zeichen).')
  if (r.effect && !KEYWORD_EFFECTS.includes(r.effect)) throw new Error(`Unbekannte Wirkung "${r.effect}". Erlaubt: ${KEYWORD_EFFECTS.join(', ')}.`)
  try {
    customPatternToRegex(r.pattern, !!r.regex)
  } catch (e) {
    throw new Error(`Ungültiger regulärer Ausdruck: ${(e as Error).message}`)
  }
  const dup = others.find((o) => o.id !== r.id && norm(o.pattern) === norm(r.pattern) && !!o.regex === !!r.regex)
  if (dup) throw new Error(`Ein Stichwort mit diesem Muster gibt es schon (id ${dup.id}). Nutze update statt add.`)
}

function effectOf(v: unknown): CustomKeywordEffect | undefined {
  if (v === undefined || v === null || v === '') return undefined
  return String(v) as CustomKeywordEffect
}

/** Neue Liste mit der hinzugefuegten Regel (wirft bei Fehler). */
export function addKeywordRule(list: readonly CustomKeywordRule[], input: KeywordRuleInput): { list: CustomKeywordRule[]; rule: CustomKeywordRule } {
  if (list.length >= KEYWORD_RULES_MAX) throw new Error(`Höchstens ${KEYWORD_RULES_MAX} eigene Stichwörter. Entferne zuerst eines.`)
  const rule: CustomKeywordRule = {
    id: newId(),
    enabled: input.enabled !== false,
    pattern: String(input.pattern ?? '').trim(),
    regex: !!input.regex,
    label: String(input.label ?? '').trim(),
    note: String(input.note ?? '').trim(),
    effect: effectOf(input.effect) ?? 'none'
  }
  validateKeywordRule(rule, list)
  return { list: [...list, rule], rule }
}

export function updateKeywordRule(list: readonly CustomKeywordRule[], id: string, patch: KeywordRuleInput): { list: CustomKeywordRule[]; rule: CustomKeywordRule } {
  const old = list.find((r) => r.id === id)
  if (!old) throw new Error(`Kein eigenes Stichwort mit id "${id}". Hole die ids mit action "list".`)
  const rule: CustomKeywordRule = {
    ...old,
    ...(patch.pattern !== undefined ? { pattern: String(patch.pattern).trim() } : {}),
    ...(patch.label !== undefined ? { label: String(patch.label).trim() } : {}),
    ...(patch.note !== undefined ? { note: String(patch.note).trim() } : {}),
    ...(patch.regex !== undefined ? { regex: !!patch.regex } : {}),
    ...(patch.enabled !== undefined ? { enabled: !!patch.enabled } : {}),
    ...(effectOf(patch.effect) ? { effect: effectOf(patch.effect) } : {})
  }
  validateKeywordRule(rule, list)
  return { list: list.map((r) => (r.id === id ? rule : r)), rule }
}

export function removeKeywordRule(list: readonly CustomKeywordRule[], id: string): { list: CustomKeywordRule[]; rule: CustomKeywordRule } {
  const rule = list.find((r) => r.id === id)
  if (!rule) throw new Error(`Kein eigenes Stichwort mit id "${id}". Hole die ids mit action "list".`)
  return { list: list.filter((r) => r.id !== id), rule }
}
