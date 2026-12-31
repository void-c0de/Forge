// Welle 43: Exakten Zeilenbereich (Start..Ende) einer Funktion, Methode, Klasse, Struktur oder eines Typs finden.
// Spart dem Modell das Raten von end_line in großen Dateien: read_file(path, symbol="name") liefert den gesamten Block.
import { C_TYP_VORSATZ, type OutlineLang } from './outline'

export interface SymbolSpan {
  start: number // 1-basiert
  end: number // 1-basiert, inklusiv
  signature: string
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isDeclarationOf(line: string, name: string, lang: OutlineLang): { matched: boolean; topLevel: boolean } {
  const trimmed = line.trim()
  if (!trimmed || /^(\/\/|\/\*|\*|#(?!\s*include))/.test(trimmed)) return { matched: false, topLevel: false }
  const esc = escapeRe(name)
  const topLevel = !/^\s/.test(line)

  if (lang === 'py') {
    const m = new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${esc}\\b`).test(line)
    return { matched: m, topLevel }
  }
  if (lang === 'rust') {
    const m = new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+|unsafe\\s+|const\\s+)*(?:fn|struct|enum|trait|mod|type)\\s+${esc}\\b`).test(line) ||
      new RegExp(`^\\s*impl(?:<[^>]*>)?\\s+(?:[\\w:]+\\s+for\\s+)?${esc}\\b`).test(line)
    return { matched: m, topLevel }
  }
  if (lang === 'go') {
    const m = new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${esc}\\s*[\\[(]`).test(line) ||
      new RegExp(`^\\s*type\\s+${esc}\\b`).test(line)
    return { matched: m, topLevel }
  }
  if (lang === 'c') {
    if (/^(if|for|while|switch|return|else|catch)\b/.test(trimmed)) return { matched: false, topLevel: false }
    const classLike = new RegExp(`^\\s*(?:template\\s*<[^>]*>\\s*)?${C_TYP_VORSATZ}(?:class|struct|namespace|interface|union|enum(?:\\s+class)?)\\s+${esc}\\b`).test(line)
    const fnLike = new RegExp(`(?:^|[\\s*&~:])${esc}\\s*\\([^;]*$`).test(line) && !/=\s*[^=]/.test(line.split('(')[0] ?? '')
    // Welle 89: Kotlin-Funktion mit Empfänger („fun String.laut()“, „fun <T> List<T>.erstes()“) - der Umriss nennt sie, also muss sie hier zu finden sein
    const kotlinFun = new RegExp(`^\\s*(?:@[\\w.:]+(?:\\([^)]*\\))?\\s+)*(?:[a-z]+\\s+)*fun\\s+(?:<[^>]+>\\s*)?[\\w.<>,?\\s]*\\.${esc}\\s*\\(`).test(line)
    return { matched: classLike || fnLike || kotlinFun, topLevel }
  }
  // ts / js / unknown
  if (/^\s*(if|for|while|switch|catch|return|else)\b/.test(line)) return { matched: false, topLevel: false }
  const patterns = [
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*|class\\s+|interface\\s+|type\\s+|enum\\s+)${esc}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*(?::[^=]+)?=`),
    new RegExp(`^\\s+(?:public\\s+|private\\s+|protected\\s+|static\\s+|readonly\\s+|override\\s+|async\\s+|get\\s+|set\\s+)*${esc}\\s*(?:<[^>]*>)?\\s*\\(`)
  ]
  return { matched: patterns.some((re) => re.test(line)), topLevel }
}

/** Python-Blockende über Einrückung bestimmen (ignoriert Leerzeilen, Kommentare und mehrzeilige Strings). */
function findPythonEnd(lines: string[], startIdx: number): number {
  const baseIndent = (lines[startIdx]?.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length
  let lastContent = startIdx
  let inTriple: '"""' | "'''" | null = null

  // Falls die Signatur mehrzeilig bis ':' geht, erst das ':' der Signatur abwarten
  let bodyStart = startIdx + 1
  let parenDepth = 0
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 25); i++) {
    const l = lines[i] ?? ''
    for (const ch of l) {
      if (ch === '(' || ch === '[') parenDepth++
      else if (ch === ')' || ch === ']') parenDepth = Math.max(0, parenDepth - 1)
    }
    if (parenDepth === 0 && /:\s*(#.*)?$/.test(l)) {
      bodyStart = i + 1
      lastContent = i
      break
    }
  }

  for (let i = bodyStart; i < lines.length; i++) {
    const raw = lines[i] ?? ''
    if (inTriple) {
      lastContent = i
      const idx = raw.indexOf(inTriple)
      if (idx >= 0) inTriple = null
      continue
    }
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = (raw.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length
    if (indent <= baseIndent) break
    lastContent = i
    for (const q of ['"""', "'''"] as const) {
      const count = raw.split(q).length - 1
      if (count % 2 === 1) { inTriple = q; break }
    }
  }
  return lastContent + 1
}

/** Klammer-balanciertes Blockende für C/TS/JS/Rust/Go (überspringt Kommentare und Strings). */
function findBraceEnd(lines: string[], startIdx: number): number {
  let braceDepth = 0
  let parenDepth = 0
  let sawOpenBrace = false
  let inBlockComment = false
  let inQuote: "'" | '"' | '`' | null = null

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i] ?? ''
    let zu = false
    for (let k = 0; k < line.length; k++) {
      const ch = line[k]!
      const next = line[k + 1]
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; k++ }
        continue
      }
      if (inQuote) {
        if (ch === '\\') { k++; continue }
        if (ch === inQuote) inQuote = null
        continue
      }
      if (ch === '/' && next === '/') break // Zeilenkommentar
      if (ch === '/' && next === '*') { inBlockComment = true; k++; continue }
      if (ch === "'" || ch === '"' || ch === '`') { inQuote = ch; continue }

      if (ch === '(' || ch === '[') parenDepth++
      else if (ch === ')' || ch === ']') parenDepth = Math.max(0, parenDepth - 1)
      else if (ch === '{') {
        braceDepth++
        sawOpenBrace = true
        zu = false
      } else if (ch === '}') {
        braceDepth--
        // Welle 89: erst am Zeilenende entscheiden. Geht auf derselben Zeile noch eine Klammer auf, war das nicht der Rumpf, sondern
        // z. B. zerlegte Parameter: „const Zeile = memo(({ name }: Props) => {“ endete sonst schon in der ersten Zeile.
        if (sawOpenBrace && braceDepth <= 0) zu = true
      } else if (!sawOpenBrace && parenDepth === 0 && ch === ';') {
        return i + 1
      }
    }
    if (zu) return i + 1
    // Einzeilige Deklaration ohne { und ohne offene Klammer (z. B. TS type X = string)
    if (!sawOpenBrace && parenDepth === 0 && i > startIdx && !(lines[i]?.trim().endsWith('|') || lines[i]?.trim().endsWith('&') || lines[i]?.trim().endsWith('='))) {
      const prevTrim = (lines[i - 1] ?? '').trim()
      if (!/[=|:&,({\\]$/.test(prevTrim)) return i
    }
  }
  return sawOpenBrace ? lines.length : Math.min(lines.length, startIdx + 1)
}

/**
 * Sucht ein Symbol (auch `Klasse.methode` / `Klasse::methode`) und bestimmt Start- und Endzeile (1-basiert).
 */
export function findSymbolRange(
  lines: string[],
  symbolQuery: string,
  lang: OutlineLang
): { kind: 'found'; span: SymbolSpan } | { kind: 'ambiguous'; candidates: { line: number; signature: string }[] } | { kind: 'not_found' } {
  const parts = symbolQuery.trim().split(/::|\.|#/).filter(Boolean)
  if (!parts.length) return { kind: 'not_found' }
  const target = parts[parts.length - 1]!
  const container = parts.length > 1 ? parts[parts.length - 2]! : null

  let searchFrom = 0
  let searchTo = lines.length - 1
  if (container) {
    for (let i = 0; i < lines.length; i++) {
      if (isDeclarationOf(lines[i] ?? '', container, lang).matched) {
        searchFrom = i
        const endLine = lang === 'py' ? findPythonEnd(lines, i) : findBraceEnd(lines, i)
        searchTo = Math.min(lines.length - 1, endLine - 1)
        break
      }
    }
  }

  const hits: { idx: number; topLevel: boolean; sig: string }[] = []
  for (let i = searchFrom; i <= searchTo; i++) {
    const line = lines[i] ?? ''
    // C++ Foo::bar direkt als Ganzes prüfen
    if (container && lang === 'c' && new RegExp(`\\b${escapeRe(container)}::${escapeRe(target)}\\s*\\(`).test(line)) {
      hits.push({ idx: i, topLevel: true, sig: line.trim().slice(0, 140) })
      continue
    }
    const m = isDeclarationOf(line, target, lang)
    if (m.matched && !(container && i === searchFrom)) {
      hits.push({ idx: i, topLevel: m.topLevel, sig: line.trim().slice(0, 140) })
    }
  }

  if (!hits.length) return { kind: 'not_found' }
  let chosen = hits
  if (hits.length > 1 && !container) {
    const top = hits.filter((h) => h.topLevel)
    if (top.length === 1) chosen = top
  }
  if (chosen.length > 1) {
    return { kind: 'ambiguous', candidates: chosen.slice(0, 10).map((h) => ({ line: h.idx + 1, signature: h.sig })) }
  }

  const idx = chosen[0]!.idx
  const end = lang === 'py' ? findPythonEnd(lines, idx) : findBraceEnd(lines, idx)
  return {
    kind: 'found',
    span: { start: idx + 1, end: Math.max(idx + 1, end), signature: chosen[0]!.sig }
  }
}
