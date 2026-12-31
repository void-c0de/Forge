// Welle 85: Befehle und Verweise in der Nutzer-Nachricht, die FORGE ausführt - OHNE Node-Importe, damit Oberfläche (Hervorhebung,
// Test in den Einstellungen, /stichwörter) und Kern (agent.ts) dieselben Funktionen nutzen. Alles reine Funktionen.
//
// Forge deutet keine Wörter mehr: was der Benutzer meint, entscheidet das Modell. Erkannt wird nur, was eine eindeutige Schreibweise hat:
// „Prüfbefehl: <befehl>“ am Zeilenanfang, „#Name“ (Wissensquelle), „github:owner/repo“ und die eigenen Stichwörter des Benutzers
// (Einstellungen → Stichwörter, agent.keywordRules). @datei, Anhänge und /-Befehle laufen über die Oberfläche.
import type { CustomKeywordRule, Directives } from '../types'

/**
 * Buchstaben und Ziffern der lateinischen Schrift, ausgeschrieben statt \p{L}\p{N}: mit den Schaltern i und u baut Chromium fuer \p{L} jedes Mal
 * eine Liste mit hunderten Bereichen, das kostete beim Absenden und am Ende einer Antwort bis zu 200 ms am Stueck. × und ÷ gehoeren nicht dazu.
 */
const LETTER = 'A-Za-z\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f'
const LETTER_NUM = `${LETTER}0-9\\u00b2\\u00b3\\u00b9\\u00bc-\\u00be`

/** Dasselbe Muster zum Durchgehen aller Treffer - einmal uebersetzt und behalten, statt je Regel und Text neu (matchAll legt jedes Mal ein neues an). */
const alleTreffer = new WeakMap<RegExp, RegExp>()
function* treffer(re: RegExp, text: string): Generator<RegExpExecArray> {
  let g = alleTreffer.get(re)
  if (!g) alleTreffer.set(re, g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))
  let ab = 0
  for (;;) {
    g.lastIndex = ab
    const m = g.exec(text)
    if (!m) return
    ab = m.index + (m[0].length || (text.codePointAt(m.index)! > 0xffff ? 2 : 1)) // leerer Treffer: nie mitten in ein Emoji
    yield m
  }
}

/** Regex mit Unicode-Wortgrenzen: `\b` und `\w` gelten auch fuer Umlaute (JS-`\b` kennt nur ASCII). `\w` nicht in [...] benutzen. */
const L = `[${LETTER_NUM}_]`

/** „Prüfbefehl: npm test“ - nur auf Deutsch und nur am Zeilenanfang („Verify: der Kunde muss …“ mitten im Satz führt nichts aus). Gruppe 1 = Befehl. */
export const VERIFY_COMMAND_RE = /^[ \t]*pr(?:ü|ue|u)fbefehl[ \t]*[:=][ \t]*`?([^`\n]{2,200}?)`?[ \t]*$/im

/** Wissensquelle: "#Name" (Gruppe 1 = Name, ohne Leerzeichen). */
export const KNOWLEDGE_RE = /(?:^|\s)#([\w][\w.-]{1,60})/g

/** GitHub-Repo in der Kurzform "github:owner/repo" (Gruppe 1 = owner/repo). Adressen im Fließtext liest das Modell selbst. */
export const GITHUB_RE = /\bgithub:([\w.-]+\/[\w.-]*[\w-])/gi

/** owner/repo aus einem GITHUB_RE-Treffer (ohne .git). */
export function githubRepoOf(raw: string): string {
  return raw.replace(/\.git$/i, '')
}

export type SpanKind = 'keyword' | 'knowledge' | 'github'
export interface DirectiveSpan { start: number; end: number; kind: SpanKind }

// ---------------------------------------------------------------------------
// Eingebaute Befehle (für die Hilfe und das Werkzeug keyword_rules)
// ---------------------------------------------------------------------------
export type RuleGroup = 'arbeitsweise'
export const RULE_GROUPS: { id: RuleGroup; title: string }[] = [{ id: 'arbeitsweise', title: 'Arbeitsweise' }]
export interface KeywordRule {
  id: string
  group: RuleGroup
  /** Chip-Text (deutsch). */
  label: string
  /** Erklärung für den Benutzer (Hilfe /stichwörter). */
  help: string
  /** Beispiele (Hilfe + Tests). */
  examples: string[]
}
export const RULES: KeywordRule[] = [
  { id: 'verifyCommand', group: 'arbeitsweise', label: 'Prüfbefehl', help: 'Prüfbefehl nur für diesen Auftrag, in einer eigenen Zeile (Format: „Prüfbefehl: <befehl>“). Er läuft ohne Rückfrage.', examples: ['Prüfbefehl: npm test'] }
]

// ---------------------------------------------------------------------------
// Eigene Stichwoerter (Einstellungen → Stichwörter)
// ---------------------------------------------------------------------------
export interface CompiledCustomRule { rule: CustomKeywordRule; re: RegExp | null; error?: string }
/** Einfacher Text: Gross/Klein egal, `*` = beliebige Zeichen, Leerzeichen = beliebig viele; Wortgrenzen an den Enden. Regex-Schalter = JS-Regex. */
export function customPatternToRegex(pattern: string, regex: boolean): RegExp {
  const p = pattern.trim()
  if (!p) throw new Error('Muster ist leer')
  if (regex) return new RegExp(p, 'iu')
  const esc = p.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('.*?')
  const startB = /^[\p{L}\p{N}_]/u.test(p) ? `(?<!${L})` : ''
  const endB = /[\p{L}\p{N}_]$/u.test(p) ? `(?!${L})` : ''
  return new RegExp(`${startB}${esc}${endB}`, 'iu')
}
const uebersetzt = new WeakMap<CustomKeywordRule, CompiledCustomRule & { von: string }>()
export function compileCustomRules(rules: readonly CustomKeywordRule[] | undefined): CompiledCustomRule[] {
  return (rules ?? []).filter((r) => r && r.enabled !== false && r.pattern?.trim()).map((rule) => {
    const von = `${rule.regex ? 'r' : 't'}${rule.pattern}`
    let da = uebersetzt.get(rule)
    if (da?.von !== von) {
      try { da = { rule, re: customPatternToRegex(rule.pattern, !!rule.regex), von } }
      catch (e) { da = { rule, re: null, error: (e as Error).message, von } }
      uebersetzt.set(rule, da)
    }
    return da
  })
}
/** Chip-Text einer eigenen Regel. */
export function customLabel(r: CustomKeywordRule): string {
  return (r.label?.trim() || r.pattern.trim()).slice(0, 40)
}


// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------
export interface RuleHit { rule: KeywordRule; start: number; end: number; label: string; value?: string }

/** Welche eingebauten Befehle stehen in der Nachricht (heute nur der Prüfbefehl). */
export function matchRules(text: string): RuleHit[] {
  const m = VERIFY_COMMAND_RE.exec(text)
  if (!m) return []
  const cmd = m[1].trim()
  const lead = m[0].length - m[0].trimStart().length
  return [{ rule: RULES[0], start: m.index + lead, end: m.index + m[0].trimEnd().length, label: `Prüfbefehl: ${cmd}`, value: cmd }]
}

export type ParsedDirectives = Directives

/** Erkennt Prüfbefehl, eigene Stichwörter, #Quelle und github: (rein, ohne Dateizugriff). `labels` sind die deutschen Chip-Texte. */
export function parseDirectives(text: string, custom?: readonly CustomKeywordRule[]): ParsedDirectives {
  const d: ParsedDirectives = { labels: [] }
  for (const h of matchRules(text)) {
    d.verifyCommand = h.value
    d.labels.push(h.label)
  }
  // Eigene Stichwörter des Benutzers (auf dem Rohtext, damit auch Code/Dateinamen gemeint sein können)
  const notes: string[] = []
  for (const c of compileCustomRules(custom)) {
    if (!c.re || !c.re.test(text)) continue
    const r = c.rule
    const label = customLabel(r)
    if (!d.labels.includes(label)) d.labels.push(label)
    if (r.note?.trim()) notes.push(`Eigenes Stichwort „${label}“: ${r.note.trim()}`)
    if (r.effect === 'readOnly') d.readOnly = true
    else if (r.effect === 'noVerify') d.noVerify = true
    else if (r.effect === 'noTools') { d.noTools = true; d.noToolsLabel ??= label }
    else if (r.effect === 'thinkHard') d.thinking = 'auto'
  }
  if (notes.length) d.notes = notes
  const kn: string[] = []
  for (const m of treffer(KNOWLEDGE_RE, text)) kn.push(m[1].trim().replace(/[.,;:!?]+$/, ''))
  if (kn.length) d.knowledge = [...new Set(kn.map((k) => k.toLowerCase()))]
  const gh: string[] = []
  const ghSeen = new Set<string>()
  for (const m of treffer(GITHUB_RE, text)) {
    const g = githubRepoOf(m[1])
    if (!ghSeen.has(g.toLowerCase())) { ghSeen.add(g.toLowerCase()); gh.push(g) }
  }
  if (gh.length) {
    d.github = gh
    for (const g of d.github) d.labels.push(`GitHub: ${g}`)
  }
  return d
}

// ---------------------------------------------------------------------------
// Hervorhebung
// ---------------------------------------------------------------------------
/** Textbereiche, die wirklich etwas tun (#Quelle, github:, Prüfbefehl, eigene Stichwörter) - für die blaue Hervorhebung. Nicht überlappend, sortiert. */
export function directiveSpans(text: string, custom?: readonly CustomKeywordRule[]): DirectiveSpan[] {
  const spans: DirectiveSpan[] = []
  for (const m of treffer(KNOWLEDGE_RE, text)) {
    const lead = m[0].length - m[0].trimStart().length
    spans.push({ start: m.index + lead, end: m.index + m[0].length, kind: 'knowledge' })
  }
  for (const m of treffer(GITHUB_RE, text)) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'github' })
  for (const h of matchRules(text)) spans.push({ start: h.start, end: h.end, kind: 'keyword' })
  for (const c of compileCustomRules(custom)) {
    if (!c.re) continue
    const m = c.re.exec(text) // ohne g, merkt sich also keine Stelle
    if (m && m[0]) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'keyword' })
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const out: DirectiveSpan[] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    if (last && s.start < last.end) continue
    if (s.end <= s.start) continue
    out.push(s)
  }
  return out
}
