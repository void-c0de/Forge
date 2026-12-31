// Welle 51: Fehler-getriggerte Auto-Recherche (SearXNG) & dezenter Recherche-Anstoß.
// Verhindert, dass kleine lokale Modelle bei API-/Versions-Abweichungen endlos raten, ohne bei normalen Aufgaben lästig zu werden.
// Privatsphäre: Lokale Dateipfade und Zeilennummern werden vor jeder Suchanfrage vollständig entfernt.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WebSettings } from '../types'
import { searxngQuery } from '../tools/web_search'

export const HARNESS_WEB_ASSIST_PREFIX = '[Harness] Web-Hinweis zum Fehler'

const API_ERROR_RE =
  /\b(?:TS2305|TS2307|TS2339|TS2345|TS2554|TS2769|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|has no exported member|does not exist on type|No overload matches this call|is not a function|does not provide an export named|ModuleNotFoundError|ImportError|AttributeError|unexpected keyword argument|no member named|was not declared in this scope|no matching function for call to|No such file or directory|undefined reference to|unrecognized command-line option|unknown argument|unresolved import|no method named|cannot find .* in this scope|unknown flag|unknown option|CMake Error)\b/i

const GENERIC_ERROR_LINE_RE = /(?:^|\s)(?:error(?:\s+TS\d+)?|TypeError|ReferenceError|SyntaxError|RuntimeError|ValueError|ImportError|ModuleNotFoundError|AttributeError|fatal error|CMake Error|FAILED)\s*[:\-]/i
const TRIVIAL_ASSERT_RE = /\b(?:AssertionError|expected .+ to (?:be|equal|contain|match)|assert\w*\s+failed)\b/i

/** Entfernt lokale Pfade, Laufwerksbuchstaben, Zeilen-/Spaltennummern und überflüssige Zeichen (nie private Pfade senden). */
export function sanitizeErrorForSearch(line: string): string {
  return line
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/[A-Za-z]:\\[^\s:'"()]+/g, '')
    .replace(/(?:\/[\w.-]+){2,}(?::\d+(?::\d+)?)?/g, '')
    .replace(/\b[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|cpp|cc|cxx|c|h|hpp|rs|go):\d+(?::\d+)?\b/gi, '')
    .replace(/\(\d+,\d+\)\s*:/g, ' ')
    .replace(/['"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 130)
}

/** Liest relevante Paketnamen + Hauptversion aus package.json / pyproject.toml / Cargo.toml, falls im Fehler erwähnt. */
export function detectPackageVersionHint(cwd: string, text: string): string {
  const low = text.toLowerCase()
  const found: string[] = []
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
    for (const [name, ver] of Object.entries(deps)) {
      const short = name.includes('/') ? name.split('/').pop()! : name
      if (short.length < 3) continue
      if (low.includes(name.toLowerCase()) || new RegExp(`\\b${short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) {
        const maj = /(\d+)/.exec(String(ver ?? ''))?.[1]
        found.push(maj ? `${name} ${maj}` : name)
        if (found.length >= 2) break
      }
    }
  } catch { /* kein package.json */ }

  if (!found.length) {
    try {
      const py = readFileSync(join(cwd, 'pyproject.toml'), 'utf8')
      for (const m of py.matchAll(/["']([a-zA-Z0-9_-]{3,40})\s*(?:==|>=|~=|!=|\^)\s*(\d+)/g)) {
        if (low.includes(m[1]!.toLowerCase())) {
          found.push(`${m[1]} ${m[2]}`)
          if (found.length >= 2) break
        }
      }
    } catch { /* kein pyproject.toml */ }
  }
  return found.join(' ')
}

/** Extrahiert eine saubere Suchanfrage aus einer roten verify-Ausgabe; null = kein Web-Such-Bedarf (z. B. normaler Logik-Testfehler). */
export function buildErrorSearchQuery(verifyOutput: string, cwd: string, repeated: boolean): string | null {
  const lines = verifyOutput.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const apiLine = lines.find((l) => API_ERROR_RE.test(l))
  if (apiLine) {
    const clean = sanitizeErrorForSearch(apiLine)
    if (clean.split(/\s+/).length < 2) return null
    const pkg = detectPackageVersionHint(cwd, verifyOutput)
    return `${pkg ? `${pkg} ` : ''}${clean}`.trim().slice(0, 160)
  }
  if (!repeated) return null
  const errLine = lines.find((l) => GENERIC_ERROR_LINE_RE.test(l) && !TRIVIAL_ASSERT_RE.test(l))
  if (!errLine) return null
  const clean = sanitizeErrorForSearch(errLine)
  if (clean.split(/\s+/).length < 3) return null
  const pkg = detectPackageVersionHint(cwd, verifyOutput)
  return `${pkg ? `${pkg} ` : ''}${clean}`.trim().slice(0, 160)
}

export interface ErrorWebAssistResult {
  query: string
  hitCount: number
  text: string
}

/** Fragt bei API-/Versions-Fehlern oder wiederholtem Rot einmal lautlos SearXNG ab (Timeout 3,5 s, nie fatal). */
export async function runErrorWebAssist(opts: {
  verifyOutput: string
  cwd: string
  repeated: boolean
  web: WebSettings
  alreadyQueried: Set<string>
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<ErrorWebAssistResult | null> {
  const query = buildErrorSearchQuery(opts.verifyOutput, opts.cwd, opts.repeated)
  if (!query) return null
  const key = query.toLowerCase()
  if (opts.alreadyQueried.has(key)) return null
  opts.alreadyQueried.add(key)

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 3500)
  const onAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const ans = await searxngQuery(opts.web.searxngUrl, query, 3, ctrl.signal, 'all')
    if (!ans.hits.length) return null
    const lines = [
      `${HARNESS_WEB_ASSIST_PREFIX} (automatische Suche: „${query}“):`,
      ...ans.hits.slice(0, 3).map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`),
      'Nutze bei Bedarf web_fetch auf die beste URL oder web_search mit fetch_top=1 – rate keine APIs oder Flags.'
    ]
    return { query, hitCount: ans.hits.length, text: lines.join('\n') }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}
