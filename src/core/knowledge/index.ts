// Welle 6 - Wissensquellen (RAG, lokal, steckbar), Agent CORE-A. Vertrag: src/core/types.ts. Kein Electron-Import.
//   chunk.ts    - Dateien einsammeln, in Abschnitte zerlegen, Begriffe bilden
//   local.ts    - LocalKnowledgeProvider: BM25-Stichwortindex je Quelle (<indexDir>/<sourceId>.json)
//   provider.ts - Registrierung steckbarer Provider ('local' vorregistriert)
import type { KnowledgeApi, KnowledgeSourceStatus, RunOptions } from '../types'

export { chunkText, collectFiles, tokenize, queryTerms, QUERY_STOPWORDS, termFrequencies, normalizeExts, IGNORE_DIRS, MAX_BYTES_PER_SOURCE, SOURCE_TOO_LARGE } from './chunk'
export { LocalKnowledgeProvider, bm25Scores, chunkRelevance, RELEVANCE_MASS_CAP, indexFileName, LOCAL_INDEX_VERSION } from './local'
export { registerKnowledgeProvider, getKnowledgeProvider, listKnowledgeProviders } from './provider'

/** Frueherer Name; `autoSearch?: boolean` steht seit der Integration direkt im Vertrag (KnowledgeApi, types.ts). */
export type KnowledgeApiWithAutoSearch = KnowledgeApi

/** Pflichtsatz im Systemprompt, sobald mindestens eine Wissensquelle aktiv ist. KV-Cache: fester Text (nie je Anfrage aendern).
 *  Die Quellen sind ein Angebot, kein Thema - sonst bezieht das Modell jede Aufgabe auf die Quellen (z. B. "Wetter-Projekt"). */
export const KNOWLEDGE_PROMPT_RULE = 'Wissensquellen (optional, nur Nachschlagewerk): nur wenn die aktuelle Aufgabe zu einer Quelle passt, nutze search_docs, statt eine unbekannte API zu raten. Passt keine, ignoriere sie und erwähne sie nicht.'

/** Pflichtsatz + Namensliste der aktiven Quellen (reine Funktion). Welle 85: ohne vorab gesuchte Abschnitte - die holt das Modell selbst. */
export function formatKnowledgePromptBlock(sources: KnowledgeSourceStatus[]): string {
  if (!sources.length) return ''
  return `${KNOWLEDGE_PROMPT_RULE} Verfügbare Quellen: ${sources.map((s) => s.name).join(', ')}.`
}

/**
 * Welle 85: nur noch der feste Teil - Pflichtsatz und Namensliste der aktiven Quellen, unabhängig von der Aufgabe und von der früheren
 * Einstellung „Auto-Suche“. Abschnitte holt das Modell selbst mit search_docs; Forge sucht nicht mehr anhand der Worte des Benutzers vor.
 * Leerer String = keine aktive Quelle. Darf nie werfen (Fehler -> '').
 */
export function knowledgePromptBlock(opts: Pick<RunOptions, 'knowledge'>): string {
  try {
    const sources = (opts.knowledge?.listSources() ?? []).filter((s) => s.enabled !== false)
    return sources.length ? formatKnowledgePromptBlock(sources) : ''
  } catch {
    return ''
  }
}
