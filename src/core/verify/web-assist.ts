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

const EXTERNAL_RESEARCH_SIGNAL_RE =
  /\b(?:aktuell\w*|neueste[nrs]?|latest|migration|migrier\w*|upgrade|updaten?|breaking\s+change|dokumentation|doku\b|changelog|release\s+notes|api[- ]?referenz|wie\s+(?:funktioniert|geht|kann\s+ich|baue?\s+ich)|warum\s+funktioniert|best\s+practice|workaround|vergleich\w*|empfehl\w*|syntax\s+von|konfiguration\s+f(?:ü|ue)r|einricht\w*|setup|installier\w*|integrier\w*|anbind\w*|kompilier\w*|linker|shader|treiber|github|reddit|youtube|stackoverflow|forum|foren|community|architektur|performance|optimier\w*|fehler|bug|crash|st(?:ü|ue)rzt|h(?:ä|ae)ngt|funktioniert\s+nicht|klappt\s+nicht)\b/i

const TRIVIAL_LOCAL_EDIT_RE =
  /^(?:benenne|umbenennen|rename|ersetze\s+wort|tippfehler|typo|einr(?:ü|ue)ckung|formatier|kommentar\s+entfern)/i

const EXTERNAL_TECH_RE =
  /\b(?:electron\b|vite\b|zod\b|react\b|next\.?js|three\.?js|gsap|fastapi|pydantic|tokio|vulkan|directx|opengl|cuda|rocm|webgpu|playwright|docker|kubernetes|postgres|sqlite|oauth2?|stripe|graphql|grpc|llama\.?cpp|llama-swap|qwen|capacitor|android|unity|unreal|godot|roblox|luau|cmake|clangd|pyright|typescript|vitest|webpack|esbuild|nginx|systemd|wireguard|searxng|mcp)\b/i

/**
 * Welle 51/62: Proaktiver Recherche- & Plan-Anstoß für den runContext (nie im Systemprompt -> KV-Cache bleibt stabil).
 * Rät dem Modell vor dem ersten Edit kurz zu recherchieren (Doku, GitHub, Reddit, Foren), eine Hypothese + Mini-Plan
 * aufzustellen und dann gezielt zu bauen – nie bei reinem Smalltalk oder trivialem lokalem Umbenennen.
 */
export function researchContextHint(userInput: string, cwd: string): string {
  const text = userInput.trim()
  if (text.length < 18 || TRIVIAL_LOCAL_EDIT_RE.test(text)) return ''
  const explicitSignal = EXTERNAL_RESEARCH_SIGNAL_RE.test(text)
  const pkgHint = detectPackageVersionHint(cwd, text)
  const mentionsExternalTech = EXTERNAL_TECH_RE.test(text)
  if (!explicitSignal && !mentionsExternalTech && !pkgHint) return ''
  if (!explicitSignal && !mentionsExternalTech && pkgHint && !/\b(?:bau\w*|erstell\w*|implement\w*|einbau\w*|nutz\w*|verwend\w*|bind\w*|integrier\w*|fehler|fix|bug|problem)\b/i.test(text)) {
    return ''
  }
  const ref = pkgHint ? ` (${pkgHint})` : ''
  return [
    `Web-Recherche-Hinweis & Vorgehen${ref}:`,
    '1. Erst recherchieren statt aus dem Kopf raten: Bei unbekannten APIs, Fehlern, Best Practices, Libraries oder Community-Workarounds zuerst kurz per web_search (mit fetch_top=1; offizielle Doku, GitHub Issues, Reddit, StackOverflow, Foren – englische Begriffe + Version) nachsehen.',
    '2. Hypothese & Mini-Plan: Vor dem ersten Edit kurz festlegen, was Ursache/Lösung ist, welche Dateien geändert werden und wie geprüft wird.',
    '3. Gezielt umsetzen & abschließen: Dann sauber ändern und mit verify belegen – nicht blind endlos durchprobieren.'
  ].join('\n')
}

export const HARNESS_STUCK_WEB_PREFIX = '[Harness] Tipp: kurz im Web prüfen'
export const STUCK_WEB_CMD_FAILS = 2
export const STUCK_WEB_ROUNDS = 6

export interface StuckWebInput {
  enabled: boolean
  alreadyNudged: boolean
  webUsed: boolean
  cmdFailStreak: number
  loopHint: boolean
  roundsWithoutProgress: number
}

/**
 * Welle 64: Einmaliger „Feststeck-Web-Stupser“ mitten im Lauf (auch ohne verify!).
 * Holt das Modell aus dem lokalen Tunnel, wenn run_command >= 2× scheitert, die Schleifen-Bremse warnt
 * oder viele Runden ohne Fortschritt vergehen – hoechstens 1× pro Lauf und nur wenn web_search noch ungenutzt ist.
 */
export function stuckWebNudge(input: StuckWebInput): string {
  if (!input.enabled || input.alreadyNudged || input.webUsed) return ''
  let reason = ''
  if (input.cmdFailStreak >= STUCK_WEB_CMD_FAILS) reason = `${input.cmdFailStreak}× Befehlsfehler in Folge`
  else if (input.loopHint) reason = 'Wiederholung erkannt'
  else if (input.roundsWithoutProgress >= STUCK_WEB_ROUNDS) reason = `${input.roundsWithoutProgress} Runden ohne Abschluss`
  if (!reason) return ''
  return `${HARNESS_STUCK_WEB_PREFIX} (${reason}): Falls du bei einer API, Library, Config oder Fehlermeldung feststeckst, schau kurz per web_search(..., fetch_top=1) auf GitHub Issues, Reddit oder in der offiziellen Doku nach (englische Begriffe), statt weiter lokal zu raten.`
}
