// search_docs (Welle 6, Agent CORE-A): durchsucht die konfigurierten Wissensquellen (lokaler BM25-Index, kein Modell).
import type { KnowledgeHit, KnowledgeSourceStatus, ToolDefinition } from '../types'
import { existsSync } from 'node:fs'
import { HANDBOOK_NAME, handbookTopics, isHandbookRef, searchHandbook } from './handbook'
import { leseGedaechtnis } from '../memory/uebersicht'

/** Welle 85: source="gedächtnis" (auch gedaechtnis/memory) = Gebautes und Gemerktes aus früheren Chats. */
export function isMemoryRef(ref: string): boolean {
  return /^(?:gedächtnis|gedaechtnis|memory)$/i.test(ref.trim())
}

export const SEARCH_DOCS_MAX_RESULTS = 20

/** Score mit Komma (deutsch), zwei Stellen: 0.8349 -> "0,83". */
export function formatScore(score: number): string {
  return Math.max(0, Math.min(1, score)).toFixed(2).replace('.', ',')
}

/** Trefferliste fuer das Modell: "1. <Quelle>/<datei>:<a>-<b> (Score 0,83)\n<Abschnitt>". */
export function formatDocHits(hits: KnowledgeHit[]): string {
  return hits
    .map((h, i) => `${i + 1}. ${h.sourceName}/${h.file}:${h.startLine}-${h.endLine} (Score ${formatScore(h.score)})\n${h.text.trimEnd()}`)
    .join('\n\n')
}

/** Quelle nach ID oder Name (ohne Gross-/Kleinschreibung) finden. */
export function findSource(sources: KnowledgeSourceStatus[], ref: string): KnowledgeSourceStatus | undefined {
  const q = ref.trim().toLowerCase()
  return sources.find((s) => s.id.toLowerCase() === q) ?? sources.find((s) => s.name.toLowerCase() === q)
}

export const searchDocsTool: ToolDefinition = {
  name: 'search_docs',
  kind: 'read',
  description:
    'Durchsucht die angehängten Wissensquellen (Doku, SDK-Header, Referenzen); liefert Abschnitte mit Fundstelle. source="gedächtnis": Gebautes und Gemerktes aus früheren Chats, query = Kennung aus dem Überblick oder Suchwörter. source="forge": Forge-Handbuch (forge.json, verify, Werkzeuge).',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Suchbegriffe' },
      max_results: { type: 'integer', description: 'Anzahl Abschnitte' },
      source: { type: 'string', description: 'Optional: nur diese Quelle' }
    },
    required: ['query']
  },
  async run(args, ctx) {
    const query = String(args.query ?? '').trim()
    const ref = args.source === undefined || args.source === null ? '' : String(args.source).trim()
    const wanted = Number(args.max_results)
    const limit = Number.isFinite(wanted) && wanted > 0 ? Math.min(SEARCH_DOCS_MAX_RESULTS, Math.floor(wanted)) : undefined
    // Forge-Handbuch (docs/llm): gezielt mit source="forge", sonst Rueckfall ohne Wissensquellen bzw. ohne Treffer
    const sources = ctx.knowledge?.listSources().filter((s) => s.enabled !== false) ?? []
    // Welle 85: Gedächtnis nachlesen (heißt eine Quelle des Benutzers so, gewinnt sie - wie bei „forge“). Lesen schreibt nichts auf die Platte;
    // ob der Ordner eines Eintrags noch da ist, wird erst hier geprüft.
    if (ref && isMemoryRef(ref) && !findSource(sources, ref)) {
      if (!ctx.memory) return { ok: false, output: 'search_docs: Gedächtnis ist in diesem Lauf nicht verfügbar.' }
      const r = leseGedaechtnis(ctx.memory.list(), query, (ort) => existsSync(ort))
      const gelesen = r.gelesen.length ? (ctx.memory.read?.(r.gelesen) ?? []) : []
      return { ok: r.ok, output: r.output, ...(gelesen.length ? { memoryRead: gelesen } : {}) }
    }
    if (ref && isHandbookRef(ref) && !findSource(sources, ref)) {
      if (!query) return { ok: false, output: `search_docs: query fehlt. ${HANDBOOK_NAME} – Themen: ${handbookTopics()}` }
      const hits = searchHandbook(query, limit ?? 3)
      return hits.length ? { ok: true, output: formatDocHits(hits) } : { ok: false, output: `Keine Treffer im ${HANDBOOK_NAME}. Themen: ${handbookTopics()}` }
    }
    const fallback = (prefix: string): { ok: true; output: string } | null => {
      const hits = searchHandbook(query, Math.min(limit ?? 3, 3))
      return hits.length ? { ok: true, output: `${prefix} Treffer aus dem ${HANDBOOK_NAME}:\n${formatDocHits(hits)}` } : null
    }
    if (!ctx.knowledge) {
      return (query ? fallback('search_docs: keine Wissensquellen konfiguriert.') : null) ?? { ok: false, output: `search_docs: keine Wissensquellen konfiguriert (Gedächtnis → Quellen). ${HANDBOOK_NAME}: source="forge".` }
    }
    if (!query) return { ok: false, output: 'search_docs: query fehlt.' }
    if (!sources.length) {
      return fallback('search_docs: keine aktive Wissensquelle.') ?? { ok: false, output: 'search_docs: keine aktive Wissensquelle. Unter Gedächtnis → Quellen einen Ordner hinzufügen (z. B. SDK-Header oder Doku).' }
    }
    let sourceId: string | undefined
    if (ref) {
      const found = findSource(sources, ref)
      if (!found) {
        return { ok: false, output: `search_docs: Quelle „${ref}“ unbekannt. Aktive Quellen: ${sources.map((s) => s.name).join(', ')}.` }
      }
      sourceId = found.id
    }
    const hits = await ctx.knowledge.search(query, limit, sourceId)
    if (!hits.length) {
      const n = sourceId ? 1 : sources.length
      const miss = `Keine Treffer in ${n} ${n === 1 ? 'Quelle' : 'Quellen'}`
      return (sourceId ? null : fallback(`${miss}.`)) ?? { ok: false, output: `${miss} – andere Begriffe (englische Bezeichner) probieren.` }
    }
    return { ok: true, output: formatDocHits(hits) }
  }
}
