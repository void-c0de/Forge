// Welle 60: Deterministischer Scout vor Runde 1 (Zero-Search-Start fuer lokale 27B-Modelle).
// Sucht rein lokal (< 250 ms, KEIN LLM-Aufruf) per RepoMap nach passenden Dateien/Symbolen zur Nutzer-Anfrage
// und legt die Top-Treffer kompakt in den runContext (nie in den Systemprompt -> KV-Cache bleibt 100 % stabil).
import { getRepoMap } from './repomap'
import { queryTerms } from '../knowledge/chunk'

export const HARNESS_SCOUT_PREFIX = '[Harness] Scout – passende Stellen'
export const SCOUT_MAX_FILES = 4
export const SCOUT_MAX_SYMBOLS_PER_FILE = 4
export const SCOUT_MAX_CHARS = 1200

export interface ScoutHit {
  file: string
  score: number
  symbols: { name: string; line: number; signature: string }[]
}

/** Extrahiert aussagekraeftige Code-Begriffe aus einer Nutzer-Nachricht (inkl. Dateiteile/Bezeichner). */
export function scoutTerms(userInput: string): string[] {
  const terms = queryTerms(userInput).filter((t) => t.length >= 3)
  return terms.slice(0, 14)
}

/** Bewertet Repo-Symbole und Dateipfade deterministisch gegen die Suchbegriffe (reine Funktion, testbar). */
export function rankScoutHits(
  entries: readonly { file: string; name: string; line: number; signature: string }[],
  terms: readonly string[],
  maxFiles = SCOUT_MAX_FILES
): ScoutHit[] {
  if (!terms.length || !entries.length) return []
  const byFile = new Map<string, { score: number; matchedTerms: Set<string>; symbols: Map<string, { name: string; line: number; signature: string; score: number }> }>()

  for (const e of entries) {
    const fileLow = e.file.toLowerCase()
    const nameLow = e.name.toLowerCase()
    const sigLow = e.signature.toLowerCase()
    let symScore = 0
    const matchedHere: string[] = []

    for (const t of terms) {
      if (nameLow === t) { symScore += 8; matchedHere.push(t) }
      else if (nameLow.includes(t)) { symScore += 4; matchedHere.push(t) }
      else if (sigLow.includes(t)) { symScore += 2; matchedHere.push(t) }
      if (fileLow.includes(t)) { symScore += 3; matchedHere.push(t) }
    }
    if (symScore <= 0) continue

    let bucket = byFile.get(e.file)
    if (!bucket) {
      bucket = { score: 0, matchedTerms: new Set(), symbols: new Map() }
      byFile.set(e.file, bucket)
    }
    for (const m of matchedHere) bucket.matchedTerms.add(m)
    bucket.score += symScore
    const key = `${e.line}:${e.name}`
    const prev = bucket.symbols.get(key)
    if (!prev || symScore > prev.score) {
      bucket.symbols.set(key, { name: e.name, line: e.line, signature: e.signature, score: symScore })
    }
  }

  const hits: ScoutHit[] = []
  for (const [file, b] of byFile.entries()) {
    // Dateien, die mehrere verschiedene Begriffe treffen, bekommen einen deutlichen Bonus
    const diversityBonus = b.matchedTerms.size * 5
    const symbols = [...b.symbols.values()]
      .sort((a, c) => c.score - a.score || a.line - c.line)
      .slice(0, SCOUT_MAX_SYMBOLS_PER_FILE)
      .map(({ name, line, signature }) => ({ name, line, signature }))
    hits.push({ file, score: b.score + diversityBonus, symbols })
  }

  return hits
    .filter((h) => h.score >= 6)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, maxFiles)
}

/** Formatiert Scout-Treffer als kompakten runContext-Hinweis (max SCOUT_MAX_CHARS). */
export function formatScoutBlock(hits: readonly ScoutHit[]): string {
  if (!hits.length) return ''
  const lines = [
    `${HARNESS_SCOUT_PREFIX} (automatische Vorabsuche, direkt mit read_file / files=[…] lesbar):`
  ]
  for (const h of hits) {
    const syms = h.symbols.map((s) => `${s.name}:${s.line}`).join(', ')
    const line = syms ? `- ${h.file} (${syms})` : `- ${h.file}`
    if (lines.join('\n').length + line.length + 1 > SCOUT_MAX_CHARS) break
    lines.push(line)
  }
  return lines.length > 1 ? lines.join('\n') : ''
}

/** Fuehrt den schnellen RepoMap-Scout fuer ein Projekt aus (nie fatal, liefert leeren String bei Fehlern). */
export async function runScout(cwd: string, userInput: string): Promise<{ text: string; files: number }> {
  const terms = scoutTerms(userInput)
  if (!terms.length) return { text: '', files: 0 }
  try {
    const map = await getRepoMap(cwd)
    const entries = map.allSymbols().map((s) => ({ file: s.file, name: s.name, line: s.line, signature: s.signature }))
    const hits = rankScoutHits(entries, terms)
    return { text: formatScoutBlock(hits), files: hits.length }
  } catch {
    return { text: '', files: 0 }
  }
}
