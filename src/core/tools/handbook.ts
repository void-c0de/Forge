// Forge-Handbuch fuer das Modell (docs/llm/*.md, deutsch, aus dem Code geschrieben): forge.json, verify, Arbeitsweise, Werkzeuge.
// Abrufbar ueber search_docs (source="forge", oder als Rueckfall ohne Wissensquellen/Treffer) - der Systemprompt waechst nicht.
// Die Dateien werden per ?raw in den Build gebuendelt (electron-vite/vitest), laufen also auch in der gepackten Forge.exe.
import forgeJsonMd from '../../../docs/llm/forge-json.md?raw'
import verifyMd from '../../../docs/llm/verify.md?raw'
import arbeitsweiseMd from '../../../docs/llm/arbeitsweise.md?raw'
import werkzeugeMd from '../../../docs/llm/werkzeuge.md?raw'
import skillsMd from '../../../docs/llm/skills.md?raw' // Welle 92
import type { KnowledgeHit } from '../types'

export const HANDBOOK_NAME = 'Forge-Handbuch'
export const HANDBOOK_FILES: Readonly<Record<string, string>> = {
  'forge-json.md': forgeJsonMd,
  'verify.md': verifyMd,
  'arbeitsweise.md': arbeitsweiseMd,
  'werkzeuge.md': werkzeugeMd,
  'skills.md': skillsMd
}

/** source-Angaben, die das Handbuch meinen (ohne Gross-/Kleinschreibung). */
export function isHandbookRef(ref: string): boolean {
  return /^(?:forge|handbuch|forge-handbuch|forge handbuch|hilfe|help)$/i.test(ref.trim())
}

interface Section { file: string; heading: string; text: string; startLine: number; endLine: number }

let sections: Section[] | null = null
/** Abschnitte je "## "-Ueberschrift (der Teil vor der ersten "## " gehoert zur "# "-Ueberschrift der Datei). */
export function handbookSections(): Section[] {
  if (sections) return sections
  const out: Section[] = []
  for (const [file, md] of Object.entries(HANDBOOK_FILES)) {
    const lines = md.replace(/\r\n?/g, '\n').trimEnd().split('\n')
    let start = 0
    const flush = (end: number): void => {
      const body = lines.slice(start, end)
      if (!body.join('').trim()) return
      const h = body.find((l) => /^#{1,3}\s/.test(l)) ?? file
      out.push({ file, heading: h.replace(/^#+\s*/, ''), text: body.join('\n').trim(), startLine: start + 1, endLine: end })
    }
    lines.forEach((l, i) => {
      if (i > 0 && /^##\s/.test(l)) { flush(i); start = i }
    })
    flush(lines.length)
  }
  sections = out
  return out
}

const STOP = new Set(['der', 'die', 'das', 'und', 'oder', 'ein', 'eine', 'wie', 'was', 'ist', 'mit', 'für', 'fuer', 'von', 'den', 'dem', 'des', 'the', 'and', 'how', 'for', 'nicht', 'kein', 'keine', 'ich', 'mir', 'wird', 'bei', 'auf'])

function terms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}_.\-+]+/u).map((t) => t.replace(/^[.\-]+|[.\-]+$/g, '')).filter((t) => t.length >= 3 && !STOP.has(t)))]
}

function count(hay: string, t: string): number {
  let n = 0
  for (let i = hay.indexOf(t); i >= 0; i = hay.indexOf(t, i + t.length)) n++
  return n
}

/** Sucht im Handbuch (einfaches Wort-Scoring, Ueberschriften zaehlen dreifach). Score 0..1 relativ zum besten Treffer. */
export function searchHandbook(query: string, max = 3): KnowledgeHit[] {
  const ts = terms(query)
  if (!ts.length) return []
  const scored = handbookSections()
    .map((s) => {
      const head = `${s.file} ${s.heading}`.toLowerCase()
      const body = s.text.toLowerCase()
      let score = 0
      let matched = 0
      for (const t of ts) {
        const h = count(head, t)
        const b = Math.min(5, count(body, t))
        if (h || b) matched++
        score += h * 3 + b
      }
      return { s, score: score * (matched / ts.length) }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, max))
  const top = scored[0]?.score ?? 1
  return scored.map(({ s, score }) => ({ sourceId: 'forge', sourceName: HANDBOOK_NAME, file: s.file, startLine: s.startLine, endLine: s.endLine, score: score / top, text: s.text }))
}

/** Themenliste (fuer "keine Treffer im Handbuch"). */
export function handbookTopics(): string {
  return handbookSections().map((s) => `${s.file}: ${s.heading}`).join('; ')
}
