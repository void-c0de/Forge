// Welle 6 - Wissensquellen (RAG, lokal, steckbar), Agent CORE-A. Vertrag: src/core/types.ts. Kein Electron-Import.
//   chunk.ts    - Dateien einsammeln, in Abschnitte zerlegen, Begriffe bilden
//   local.ts    - LocalKnowledgeProvider: BM25-Stichwortindex je Quelle (<indexDir>/<sourceId>.json)
//   provider.ts - Registrierung steckbarer Provider ('local' vorregistriert)
import type { KnowledgeApi, KnowledgeHit, KnowledgeSourceStatus, RunOptions } from '../types'
import { estimateTokens } from '../context/tokens'
import { queryTerms, tokenize } from './chunk'

export { chunkText, collectFiles, tokenize, queryTerms, QUERY_STOPWORDS, termFrequencies, normalizeExts, IGNORE_DIRS, MAX_BYTES_PER_SOURCE, SOURCE_TOO_LARGE } from './chunk'
export { LocalKnowledgeProvider, bm25Scores, chunkRelevance, RELEVANCE_MASS_CAP, indexFileName, LOCAL_INDEX_VERSION } from './local'
export { registerKnowledgeProvider, getKnowledgeProvider, listKnowledgeProviders } from './provider'

/** Frueherer Name; `autoSearch?: boolean` steht seit der Integration direkt im Vertrag (KnowledgeApi, types.ts). */
export type KnowledgeApiWithAutoSearch = KnowledgeApi

/** Pflichtsatz im Systemprompt, sobald mindestens eine Wissensquelle aktiv ist. KV-Cache: fester Text (nie je Anfrage aendern).
 *  Die Quellen sind ein Angebot, kein Thema - sonst bezieht das Modell jede Aufgabe auf die Quellen (z. B. "Wetter-Projekt"). */
export const KNOWLEDGE_PROMPT_RULE = 'Wissensquellen (optional, nur Nachschlagewerk): nur wenn die aktuelle Aufgabe zu einer Quelle passt, nutze search_docs, statt eine unbekannte API zu raten. Passt keine, ignoriere sie und erwähne sie nicht.'

/** Obergrenze des Blocks (Vertrag: < 1,5k Token). Zeichenbudget etwas darunter, damit die Schaetzung sicher passt. */
export const KNOWLEDGE_PROMPT_MAX_TOKENS = 1500
const MAX_BLOCK_CHARS = 4800
const MAX_AUTO_HITS = 3
/** So viele Kandidaten holt die Auto-Suche, bevor die Relevanzpruefung filtert (danach hoechstens MAX_AUTO_HITS). */
const AUTO_CANDIDATES = 10
/** Mindest-Relevanz (0..1) eines Auto-Treffers im strengen Modus: gut ein Drittel des Begriffsgewichts der Anfrage muss im
 *  Abschnitt stehen. Gemessen (test/knowledge-relevanz.test.ts): passende Fragen liegen deutlich darueber (>= 0,5), fremde
 *  Auftraege, die nur ein, zwei allgemeine Woerter teilen ("engine", "health"), darunter (<= 0,3). */
export const AUTO_MIN_RELEVANCE = 0.4
/** Bei langen Anfragen reicht der Anteil an diesen vielen Begriffen (Ersatzrechnung ohne Provider-Relevanz). */
const OVERLAP_CAP = 6

/** Code-Bezeichner aus einem Text (klein): mind. 5 Zeichen und Unterstrich im Wort, Ziffer nach Buchstaben oder mind. zwei
 *  Gross-Klein-Wechsel (vkCreateDevice, LeseSensorBlock, m_iWert, base64). "JavaScript", "Mini-Spiel" zaehlen nicht. */
export function codeIdentifiers(text: string): string[] {
  const out = new Set<string>()
  for (const w of text.match(/[A-Za-z_][A-Za-z0-9_]{4,}/g) ?? []) {
    const humps = (w.match(/[a-z0-9][A-Z]/g) ?? []).length
    if (/[A-Za-z0-9]_[A-Za-z0-9]/.test(w) || /[A-Za-z]\d/.test(w) || humps >= 2) out.add(w.toLowerCase())
  }
  return Array.from(out)
}

/**
 * Gehoert ein Auto-Such-Treffer wirklich zur Anfrage? Gemeinsame aussagekraeftige Begriffe (ohne Fuellwoerter) zaehlen.
 * Streng (Standard): ein woertlich genannter Code-Bezeichner steht im Abschnitt, ODER mind. 2 gemeinsame Begriffe (bei
 * Ein-Wort-Anfragen 1) UND Relevanz >= AUTO_MIN_RELEVANCE (Provider-Wert, sonst Anteil gemeinsamer Begriffe).
 * Locker: 1 gemeinsamer Begriff reicht. Reine Funktion (testbar).
 */
export function isRelevantAutoHit(query: string, hit: KnowledgeHit, strict = true): boolean {
  const raw = query.slice(0, 4000)
  const q = queryTerms(raw)
  if (!q.length) return false
  const inHit = new Set(tokenize(hit.text))
  const matched = q.filter((t) => inHit.has(t)).length
  if (!strict) return matched >= 1
  // Ein im Auftrag woertlich genannter Code-Bezeichner (vkCreateDevice, m_iWert), der im Abschnitt steht, ist eindeutig
  // genug - deutsche Auftraege zu englischen APIs haetten sonst wegen der vielen Fremdwoerter kaum eine Chance.
  if (codeIdentifiers(raw).some((id) => inHit.has(id))) return true
  if (matched < Math.min(2, q.length)) return false
  const rel = typeof hit.relevance === 'number' ? hit.relevance : matched / Math.min(q.length, OVERLAP_CAP)
  return rel >= AUTO_MIN_RELEVANCE
}

/** Block aus Quellenliste + Treffern bauen (reine Funktion, testbar). Haelt das Zeichen-/Tokenbudget ein. */
export function formatKnowledgePromptBlock(sources: KnowledgeSourceStatus[], hits: KnowledgeHit[]): string {
  if (!sources.length) return ''
  const names = sources.map((s) => s.name).join(', ')
  const head = `${KNOWLEDGE_PROMPT_RULE} Verfügbare Quellen: ${names}.`
  const lines: string[] = [head]
  let used = head.length
  const shown = hits.slice(0, MAX_AUTO_HITS)
  if (shown.length) {
    const sub = 'Passende Abschnitte zur Aufgabe (Auto-Suche, gekürzt):'
    lines.push(sub)
    used += sub.length + 1
    for (let i = 0; i < shown.length; i++) {
      const h = shown[i]
      const title = `[${i + 1}] ${h.sourceName}/${h.file}:${h.startLine}-${h.endLine}`
      const room = MAX_BLOCK_CHARS - used - title.length - 2
      if (room < 80) break
      let text = h.text.replace(/[ \t]+\n/g, '\n').trim()
      if (text.length > room) text = text.slice(0, room - 1).trimEnd() + '…'
      lines.push(title, text)
      used += title.length + text.length + 2
    }
  }
  let block = lines.join('\n')
  // Sicherheitsnetz gegen die Tokenschaetzung: notfalls hart kuerzen.
  while (estimateTokens(block) >= KNOWLEDGE_PROMPT_MAX_TOKENS && block.length > head.length) {
    block = block.slice(0, Math.floor(block.length * 0.9)).trimEnd() + '…'
  }
  return block
}

/**
 * Block fuer den Systemprompt (Auto-Suche vor dem ersten Request): Hinweis auf search_docs, Liste der aktiven Quellen
 * und bis zu drei passende Abschnitte zur Aufgabe. Nur wenn autoSearch an ist und mindestens eine Quelle aktiv ist.
 * Leerer String = nichts anhaengen. Darf nie werfen (Fehler -> '').
 */
export async function knowledgePromptBlock(opts: Pick<RunOptions, 'knowledge' | 'userInput' | 'cwd'>): Promise<string> {
  const p = await knowledgePromptParts(opts)
  return p.hits ? `${p.statik}\n${p.hits}` : p.statik
}

/** Getrennt: statischer Teil (Pflichtsatz + Quellenliste, bleibt je Sitzung gleich -> Systemprompt) und aufgabenabhaengige
 *  Treffer (-> Harness-Kontext-Nachricht, damit der Systemprompt zwischen den Nachrichten identisch bleibt / KV-Cache). */
export async function knowledgePromptParts(opts: Pick<RunOptions, 'knowledge' | 'userInput' | 'cwd'>): Promise<{ statik: string; hits: string }> {
  try {
    const api = opts.knowledge
    if (!api || api.autoSearch === false) return { statik: '', hits: '' }
    const sources = (api.listSources() ?? []).filter((s) => s.enabled !== false)
    if (!sources.length) return { statik: '', hits: '' }
    let hits: KnowledgeHit[] = []
    try {
      const q = String(opts.userInput ?? '').trim().slice(0, 2000)
      const strict = api.autoSearchStrict !== false
      // Nur wirklich passende Abschnitte: ohne Treffer ueber der Schwelle gibt es KEINEN Block (nicht "die 3 besten von nichts")
      hits = q ? ((await api.search(q, AUTO_CANDIDATES)) ?? []).filter((h) => isRelevantAutoHit(q, h, strict)).slice(0, MAX_AUTO_HITS) : []
    } catch {
      hits = []
    }
    const statik = formatKnowledgePromptBlock(sources, [])
    const full = formatKnowledgePromptBlock(sources, hits)
    const hitPart = full.length > statik.length ? full.slice(statik.length).replace(/^\n+/, '') : ''
    return { statik, hits: hitPart }
  } catch {
    return { statik: '', hits: '' }
  }
}
