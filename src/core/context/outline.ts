// Welle 8: Umriss einer Datei (Deklarationen mit Zeilennummer), Regex-basiert.
// Wird vom Tool outline und von der Kompression (read_file-Ausgaben -> Umriss statt alles loeschen) genutzt.

export type OutlineLang = 'ts' | 'py' | 'c' | 'rust' | 'go' | 'unknown'

export const OUTLINE_MAX_LINES = 60

export function langOf(path?: string): OutlineLang {
  const ext = (path ?? '').toLowerCase().match(/\.([a-z0-9+]+)$/)?.[1] ?? ''
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts'].includes(ext)) return 'ts'
  if (['py', 'pyw'].includes(ext)) return 'py'
  if (['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'java', 'kt'].includes(ext)) return 'c'
  if (ext === 'rs') return 'rust'
  if (ext === 'go') return 'go'
  return 'unknown'
}

const C_KEYWORDS = /^(if|for|while|switch|return|else|do|catch|sizeof|new|delete|case)\b/
// Welle 89: Modifizierer vor class/struct/interface/enum (Java, C#, Kotlin), davor auch Annotationen wie @Entity.
export const C_TYP_VORSATZ = String.raw`(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|static|final|abstract|sealed|non-sealed|partial|open|data|inner|inline|value|annotation|readonly|unsafe|strictfp|export|typedef|expect|actual|external|file|fun)\s+)*`
// Welle 89: Kotlin „fun name(“, auch mit Annotation (@JvmStatic), Modifizierern, Typ-Parametern und Empfänger (fun <T> List<T>.erstes()).
const KOTLIN_FUN = /^\s*(?:@[\w.:]+(?:\([^)]*\))?\s+)*(?:[a-z]+\s+)*fun\s+(?:<[^>]+>\s*)?[A-Za-z_][\w.<>,?\s]*\(/

const PATTERNS: Record<Exclude<OutlineLang, 'unknown'>, RegExp[]> = {
  ts: [
    /^\s*export\s+(default\s+)?(async\s+)?(function|class|interface|type|enum|const|let|var|abstract\s+class)\b/,
    /^\s*export\s*\{/,
    /^\s*(async\s+)?function\s*\*?\s*[A-Za-z_$][\w$]*\s*[<(]/,
    /^\s*(abstract\s+)?class\s+[A-Za-z_$]/,
    /^\s*(interface|type|enum)\s+[A-Za-z_$][\w$]*/,
    /^\s*(const|let|var)\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*(async\s+)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*(:[^=]+)?=>/,
    /^\s+(public|private|protected|static|async|get|set|readonly\s+)*\s*[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(:[^{]+)?\{\s*$/,
    // Welle 89: React-Bausteine „const Name = memo(“ / „forwardRef(“
    /^\s*(const|let|var)\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*(React\.)?(memo|forwardRef)\s*[<(]/
  ],
  py: [/^\s*(async\s+)?def\s+\w+/, /^\s*class\s+\w+/],
  c: [
    /^\s*#\s*include\b/,
    new RegExp(`^\\s*(template\\s*<.*>\\s*)?${C_TYP_VORSATZ}(class|struct|namespace|enum|interface|union)\\b[^;]*$`),
    KOTLIN_FUN,
    /^\s*(public|private|protected|static|virtual|inline|const|unsigned|final|override|async|extern|\s)*[A-Za-z_][\w:<>,*&\s\[\]]*\s+[*&]?[A-Za-z_~][\w:~]*\s*\([^;]*\)\s*(const|override|noexcept|throws [\w, ]+|\s)*\{?\s*$/
  ],
  rust: [/^\s*(pub(\([^)]*\))?\s+)?(async\s+)?(unsafe\s+)?(fn|struct|enum|impl|trait|mod|type)\b/],
  go: [/^\s*func\b/, /^\s*type\s+\w+/]
}

function matches(lang: Exclude<OutlineLang, 'unknown'>, line: string): boolean {
  if (!line.trim() || /^\s*(\/\/|\/\*|\*|#(?!\s*include))/.test(line) && lang !== 'py') {
    if (!(lang === 'c' && /^\s*#\s*include/.test(line))) return false
  }
  if (lang === 'py' && /^\s*#/.test(line)) return false
  if (lang === 'c') {
    const t = line.trim()
    if (C_KEYWORDS.test(t)) return false
    // Kotlin: „fun name(): T =“ endet auf „=“ und ist trotzdem eine Deklaration
    if (/[=;]\s*$/.test(t) && !/^#/.test(t) && !/\)\s*\{?\s*$/.test(t) && !(/=\s*$/.test(t) && KOTLIN_FUN.test(t))) return false
    if (/^(else\s+)?if\b|^\}/.test(t)) return false
  }
  if (lang === 'ts' && /^\s+(if|for|while|switch|catch|return)\b/.test(line)) return false
  return PATTERNS[lang].some((re) => re.test(line))
}

function fallback(line: string): boolean {
  const t = line.trimEnd()
  if (!t.trim() || /^\s/.test(t)) return false // nur Top-Level
  return /\{$/.test(t) || /:$/.test(t)
}

/** Umriss aus nummerierten Zeilen. Liefert "NNN| signatur" (Signatur gekuerzt auf 160 Zeichen). */
export function outlineOfLines(lines: { n: number; text: string }[], lang: OutlineLang, max = OUTLINE_MAX_LINES): string[] {
  const width = Math.max(3, String(lines.length ? lines[lines.length - 1].n : 0).length)
  const out: string[] = []
  for (const { n, text } of lines) {
    const ok = lang === 'unknown' ? fallback(text) : matches(lang, text)
    if (!ok) continue
    let sig = text.replace(/\s+$/, '').replace(/\t/g, '  ')
    if (sig.length > 160) sig = sig.slice(0, 157) + '…'
    out.push(`${String(n).padStart(width, '0')}| ${sig}`)
    if (out.length >= max) {
      out.push('… (Umriss gekürzt)')
      break
    }
  }
  return out
}

/** Umriss eines Datei-Textes. lang = Ergebnis von langOf(pfad). */
export function outlineOf(text: string, lang: OutlineLang = 'unknown', max = OUTLINE_MAX_LINES): string[] {
  const lines = text.split('\n').map((t, i) => ({ n: i + 1, text: t.replace(/\r$/, '') }))
  return outlineOfLines(lines, lang, max)
}
