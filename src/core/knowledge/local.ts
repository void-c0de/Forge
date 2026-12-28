// Welle 6 (CORE-A): lokaler Wissens-Provider = BM25-Stichwortindex ohne Modell und ohne Netz.
// Index je Quelle: <indexDir>/<sourceId>.json (atomar geschrieben: tmp + rename). Reines Node, kein Electron.
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { writeFileAtomic } from '../fs-atomic'
import { join } from 'node:path'
import type { KnowledgeHit, KnowledgeProvider, KnowledgeSource, KnowledgeSourceStatus } from '../types'
import { chunkText, collectFiles, queryTerms, readTextFile, termFrequencies, tokenize } from './chunk'

export const LOCAL_INDEX_VERSION = 1

export interface IndexedChunk {
  file: number // Index in files
  startLine: number
  endLine: number
  text: string
  tf: Record<string, number> // Begriff -> Haeufigkeit
  len: number // Zahl der Begriffe (Dokumentlaenge fuer BM25)
}

export interface LocalIndex {
  version: number
  sourceId: string
  path: string
  indexedAt: number
  chunkChars: number
  files: { rel: string; bytes: number }[]
  chunks: IndexedChunk[]
  df: Record<string, number> // Begriff -> Zahl der Abschnitte, die ihn enthalten
}

// BM25-Parameter (uebliche Werte): k1 = Saettigung der Haeufigkeit, b = Laengennormierung.
const K1 = 1.2
const B = 0.75

/** Quellen-ID zu einem sicheren Dateinamen machen (keine Pfadtrennzeichen). */
export function indexFileName(sourceId: string): string {
  return sourceId.replace(/[^A-Za-z0-9_-]/g, '_') + '.json'
}

async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await writeFileAtomic(path, JSON.stringify(data)) // auch auf NTFS unter Linux (Rueckfall: kopieren)
}

/** BM25-Bewertung aller Abschnitte eines Index fuer die Suchbegriffe; nur Abschnitte mit Score > 0. */
export function bm25Scores(index: LocalIndex, queryTerms: string[]): { chunk: IndexedChunk; score: number }[] {
  const n = index.chunks.length
  if (!n || !queryTerms.length) return []
  const avgdl = index.chunks.reduce((s, c) => s + c.len, 0) / n || 1
  const terms = Array.from(new Set(queryTerms))
  const idf = new Map<string, number>()
  for (const t of terms) {
    const df = index.df[t] ?? 0
    if (df > 0) idf.set(t, Math.log(1 + (n - df + 0.5) / (df + 0.5)))
  }
  if (!idf.size) return []
  const out: { chunk: IndexedChunk; score: number }[] = []
  for (const c of index.chunks) {
    let s = 0
    for (const [t, w] of idf) {
      const tf = c.tf[t]
      if (!tf) continue
      s += w * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * c.len) / avgdl)))
    }
    if (s > 0) out.push({ chunk: c, score: s })
  }
  return out
}

/** Deckel fuer den Nenner der Relevanz: lange Auftraege muessen nicht ALLE Begriffe treffen, sondern Begriffe im Gewicht von
 *  hoechstens so vielen "ganz seltenen" Woertern (sonst haette ein ausfuehrlicher Auftrag nie einen Treffer). */
export const RELEVANCE_MASS_CAP = 6

/**
 * Absolute Relevanz eines Abschnitts (0..1, unabhaengig vom besten Treffer): Anteil des IDF-Gewichts der aussagekraeftigen
 * Anfragebegriffe (queryTerms, ohne Fuellwoerter), der im Abschnitt vorkommt. Begriffe, die in der Quelle GAR NICHT vorkommen,
 * zaehlen mit vollem Gewicht im Nenner - fragt jemand nach "Spiel-Engine mit Lebenssystem" und die Quelle kennt nur "engine",
 * bleibt die Relevanz klein. Der Nenner ist auf RELEVANCE_MASS_CAP seltene Woerter gedeckelt (lange Auftraege).
 */
export function chunkRelevance(index: LocalIndex, terms: string[], chunk: IndexedChunk): number {
  const n = index.chunks.length
  if (!n || !terms.length) return 0
  const idfOf = (df: number): number => Math.log(1 + (n - df + 0.5) / (df + 0.5))
  const idfMax = idfOf(0)
  let total = 0
  let hit = 0
  for (const t of terms) {
    const w = idfOf(index.df[t] ?? 0)
    total += w
    if (chunk.tf[t]) hit += w
  }
  const denom = Math.min(total, RELEVANCE_MASS_CAP * idfMax)
  return denom > 0 ? Math.min(1, Math.round((hit / denom) * 1000) / 1000) : 0
}

export class LocalKnowledgeProvider implements KnowledgeProvider {
  readonly name = 'local'
  private cache = new Map<string, { mtimeMs: number; index: LocalIndex }>()

  constructor(private readonly indexDir: string) {}

  indexPath(sourceId: string): string {
    return join(this.indexDir, indexFileName(sourceId))
  }

  async index(source: KnowledgeSource, opts: { chunkChars: number; maxFileKb: number; exts: string[]; signal?: AbortSignal }): Promise<{ files: number; chunks: number }> {
    let rootStat
    try {
      rootStat = await stat(source.path)
    } catch {
      throw new Error(`Ordner nicht gefunden: ${source.path}`)
    }
    if (!rootStat.isDirectory() && !rootStat.isFile()) throw new Error(`Kein Ordner und keine Datei: ${source.path}`)
    const files = await collectFiles(source.path, { exts: opts.exts, maxFileKb: opts.maxFileKb, signal: opts.signal })
    const idx: LocalIndex = {
      version: LOCAL_INDEX_VERSION,
      sourceId: source.id,
      path: source.path,
      indexedAt: Date.now(),
      chunkChars: opts.chunkChars,
      files: [],
      chunks: [],
      df: {}
    }
    for (const f of files) {
      if (opts.signal?.aborted) throw new Error('Indizierung abgebrochen')
      const text = await readTextFile(f.abs)
      if (text === null) continue
      const fileNo = idx.files.length
      idx.files.push({ rel: f.rel, bytes: f.bytes })
      for (const c of chunkText(text, opts.chunkChars)) {
        const tokens = tokenize(c.text)
        const tf = termFrequencies(tokens)
        for (const t of Object.keys(tf)) idx.df[t] = (idx.df[t] ?? 0) + 1
        idx.chunks.push({ file: fileNo, startLine: c.startLine, endLine: c.endLine, text: c.text, tf, len: tokens.length })
      }
    }
    await mkdir(this.indexDir, { recursive: true })
    const p = this.indexPath(source.id)
    await writeJsonAtomic(p, idx)
    const st = await stat(p)
    this.cache.set(source.id, { mtimeMs: st.mtimeMs, index: idx })
    return { files: idx.files.length, chunks: idx.chunks.length }
  }

  /** Index laden (mit Cache nach Aenderungszeit); null, wenn keiner existiert oder er unlesbar/veraltet ist. */
  async load(sourceId: string): Promise<LocalIndex | null> {
    const p = this.indexPath(sourceId)
    let st
    try {
      st = await stat(p)
    } catch {
      this.cache.delete(sourceId)
      return null
    }
    const hit = this.cache.get(sourceId)
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.index
    try {
      const idx = JSON.parse(await readFile(p, 'utf8')) as LocalIndex
      if (idx.version !== LOCAL_INDEX_VERSION || !Array.isArray(idx.chunks)) return null
      this.cache.set(sourceId, { mtimeMs: st.mtimeMs, index: idx })
      return idx
    } catch {
      return null
    }
  }

  async search(query: string, sources: KnowledgeSource[], limit: number): Promise<KnowledgeHit[]> {
    const terms = tokenize(query.slice(0, 4000))
    if (!terms.length || !sources.length) return []
    const relTerms = queryTerms(query.slice(0, 4000))
    const max = Math.max(1, Math.floor(limit))
    const all: { hit: KnowledgeHit; raw: number }[] = []
    for (const src of sources) {
      const idx = await this.load(src.id)
      if (!idx) continue
      for (const { chunk, score } of bm25Scores(idx, terms)) {
        all.push({
          raw: score,
          hit: {
            sourceId: src.id,
            sourceName: src.name,
            file: idx.files[chunk.file]?.rel ?? '?',
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            score: 0,
            relevance: chunkRelevance(idx, relTerms, chunk),
            text: chunk.text
          }
        })
      }
    }
    if (!all.length) return []
    all.sort((a, b) => b.raw - a.raw || a.hit.file.localeCompare(b.hit.file) || a.hit.startLine - b.hit.startLine)
    const best = all[0].raw
    return all.slice(0, max).map((e) => ({ ...e.hit, score: Math.round((e.raw / best) * 100) / 100 }))
  }

  async remove(sourceId: string): Promise<void> {
    this.cache.delete(sourceId)
    await rm(this.indexPath(sourceId), { force: true })
  }

  async status(source: KnowledgeSource): Promise<Pick<KnowledgeSourceStatus, 'files' | 'chunks' | 'indexedAt'>> {
    const idx = await this.load(source.id)
    if (!idx) return { files: 0, chunks: 0, indexedAt: null }
    return { files: idx.files.length, chunks: idx.chunks.length, indexedAt: idx.indexedAt }
  }
}
