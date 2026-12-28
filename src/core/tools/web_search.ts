// web_search: Suche ueber lokales SearXNG (JSON-API). Startet SearXNG NIE, meldet nur verstaendlich, wenn es fehlt.
import type { ToolDefinition, ToolContext, WebSearchHit, WebSettings } from '../types'
import { WebConfigSchema } from '../types'

export const DEFAULT_WEB: WebSettings = WebConfigSchema.parse({})

export function webConfig(ctx: Pick<ToolContext, 'web'>): WebSettings {
  return ctx.web ?? DEFAULT_WEB
}

interface SearxResponse {
  results?: { title?: string; url?: string; content?: string; engine?: string }[]
  /** SearXNG: Suchmaschinen, die nicht geantwortet haben bzw. blockiert sind ([name, grund]). */
  unresponsive_engines?: unknown[]
}

export interface SearxAnswer {
  hits: WebSearchHit[]
  /** Blockierte/stumme Suchmaschinen mit Grund (z. B. "google (CAPTCHA)"). */
  unresponsive: string[]
}

/** Welle 19 Punkt 6: Wartezeit vor der einen Wiederholung (bei 0 Treffern oder ohne Antwort). Tests setzen sie auf 0. */
export const SEARX_RETRY = { delayMs: 3000 }

/** unresponsive_engines lesbar machen: [["google","CAPTCHA"], ...] -> ["google (CAPTCHA)"]. */
export function formatUnresponsive(raw: unknown[] | undefined): string[] {
  const out: string[] = []
  for (const e of raw ?? []) {
    if (Array.isArray(e)) {
      const name = String(e[0] ?? '').trim()
      const why = String(e[1] ?? '').trim()
      if (name) out.push(why ? `${name} (${why})` : name)
    } else if (typeof e === 'string' && e.trim()) out.push(e.trim())
  }
  return [...new Set(out)]
}

/** Welle 51: erkennt Code-/API-/Fehler-Abfragen -> 'all' (offizielle englische Doku/Issues statt uebersetzter Seiten), sonst 'de-DE'. */
export function searchLanguageFor(query: string): 'all' | 'de-DE' {
  const q = query.trim()
  if (!q) return 'de-DE'
  const techSignal =
    /\b(?:TS\d{3,5}|ERR_[A-Z0-9_]+|ENOENT|EACCES|EBUSY|TypeError|ReferenceError|SyntaxError|AttributeError|ImportError|ModuleNotFoundError|ValueError|RuntimeError|NullPointerException|Segfault|cmake|vitest|pytest|cargo|rustc|npm|pnpm|yarn|pip|uvx|node|electron|react|vue|svelte|angular|vite|zod|typescript|javascript|python|cpp|c\+\+|rust|golang|cuda|vulkan|opengl|webgl|docker|git|mcp|lsp|clangd|pyright|esbuild|eslint|tailwind|nextjs|fastapi|django|flask|sqlalchemy|prisma|sqlite|postgres|redis|graphql|grpc|oauth|jwt|webpack|rollup|playwright|puppeteer|github|stackoverflow|mdn|cppreference|changelog|migration|deprecated|api|docs?|sdk|cli|error|exception|undefined|cannot find|no exported member|not a function|no member named)\b|::|\(\)|\.[a-z]{1,4}\b/i
  if (techSignal.test(q)) return 'all'
  const hasGerman = /[äöüßÄÖÜ]|\b(?:wie|warum|was|wer|welche[rs]?|wann|wo|mit|und|oder|nicht|für|über|unter|gegen|kann|funktioniert|erkläre|deutsch|beispiel|unterschied)\b/i.test(q)
  return hasGerman ? 'de-DE' : 'all'
}

/** Reine Suchfunktion (testbar): fragt SearXNG und liefert Treffer. Wirft bei Netz-/HTTP-Fehlern. */
export async function searxngSearch(searxngUrl: string, query: string, max: number, signal?: AbortSignal, lang?: string): Promise<WebSearchHit[]> {
  return (await searxngQuery(searxngUrl, query, max, signal, lang)).hits
}

/** Wie searxngSearch, liefert zusaetzlich die blockierten Suchmaschinen. */
export async function searxngQuery(searxngUrl: string, query: string, max: number, signal?: AbortSignal, lang = 'de-DE'): Promise<SearxAnswer> {
  const base = searxngUrl.replace(/\/+$/, '')
  const url = `${base}/search?q=${encodeURIComponent(query)}&format=json&language=${encodeURIComponent(lang)}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10_000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const j = (await res.json()) as SearxResponse
    const hits = (j.results ?? [])
      .filter((r) => typeof r.url === 'string' && r.url)
      .slice(0, max)
      .map((r) => ({
        title: (r.title ?? '').trim() || r.url!,
        url: r.url!,
        snippet: (r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
        engine: r.engine
      }))
    return { hits, unresponsive: formatUnresponsive(j.unresponsive_engines) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export function formatHits(hits: WebSearchHit[]): string {
  if (!hits.length) return 'Keine Treffer.'
  return hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join('\n')
}

export const webSearchTool: ToolDefinition = {
  name: 'web_search',
  kind: 'web',
  description: 'Web-Suche (Doku, GitHub, Reddit, Foren). Bei Fehlern/APIs nutzen; fetch_top=1 liest Treffer.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Suchbegriffe' },
      max_results: { type: 'integer', description: 'max. 20' },
      fetch_top: { type: 'integer', description: 'Top 1-2 lesen' }
    },
    required: ['query']
  },
  async run(args, ctx) {
    const query = String(args.query ?? '').trim()
    if (!query) return { ok: false, output: 'web_search: query fehlt.' }
    const cfg = webConfig(ctx)
    const wanted = Number(args.max_results ?? cfg.searchResults) || cfg.searchResults
    const max = Math.max(1, Math.min(cfg.searchResults, wanted))
    const lang = ctx.web ? (cfg.searchLang === 'auto' ? searchLanguageFor(query) : cfg.searchLang ?? 'de-DE') : 'de-DE'
    // Welle 19 Punkt 6: bei 0 Treffern oder ohne Antwort einmal nach 3 s wiederholen; blockierte Suchmaschinen nennen
    const attempt = async (): Promise<SearxAnswer | Error> => {
      try {
        return await searxngQuery(cfg.searxngUrl, query, max, ctx.signal, lang)
      } catch (e) {
        return e as Error
      }
    }
    let r = await attempt()
    let retried = false
    if ((r instanceof Error || !r.hits.length) && !ctx.signal?.aborted) {
      retried = true
      await waitMs(SEARX_RETRY.delayMs, ctx.signal)
      if (!ctx.signal?.aborted) {
        const second = await attempt()
        // Erste Antwort behalten, wenn die zweite gar nicht antwortet (blockierte Suchmaschinen bleiben sichtbar)
        if (!(second instanceof Error) || r instanceof Error) r = second
      }
    }
    if (r instanceof Error) {
      const again = retried ? ' Auch die Wiederholung nach 3 s brachte keine Antwort.' : ''
      if (r.name === 'AbortError' || /abort/i.test(r.message)) {
        return { ok: false, output: `Suche nicht verfügbar: SearXNG antwortet nicht auf ${cfg.searxngUrl} (Zeitüberschreitung).${again} (Läuft SearXNG?)` }
      }
      return { ok: false, output: `Suche nicht verfügbar: SearXNG antwortet nicht auf ${cfg.searxngUrl}.${again} (Läuft SearXNG?) Details: ${r.message}` }
    }
    const blocked = r.unresponsive.length ? `\nBlockierte bzw. stumme Suchmaschinen: ${r.unresponsive.join(', ')}.` : ''
    if (!r.hits.length) {
      return { ok: true, output: `Keine Treffer${retried ? ' (auch nicht nach einer Wiederholung nach 3 s)' : ''}.${blocked}${blocked ? ' Andere Begriffe versuchen oder die Suchmaschinen in SearXNG prüfen.' : ''}` }
    }
    let out = formatHits(r.hits) + blocked
    const fetchTop = Math.min(2, Math.max(0, Math.floor(Number(args.fetch_top ?? 0) || 0)))
    if (fetchTop > 0 && !ctx.signal?.aborted) {
      const { fetchPage } = await import('./web_fetch')
      const extracts: string[] = []
      const perPageChars = Math.min(4000, cfg.fetchMaxChars)
      const timeoutSec = Math.min(10, cfg.fetchTimeoutSec)
      for (const [idx, hit] of r.hits.slice(0, fetchTop).entries()) {
        if (ctx.signal?.aborted) break
        try {
          const page = await fetchPage(hit.url, { maxChars: perPageChars, timeoutSec, signal: ctx.signal })
          if (page.text.trim()) {
            extracts.push(`--- Auszug [${idx + 1}]: ${page.title} (${page.finalUrl}) ---\n${page.text.trim()}${page.truncated ? '\n… (gekürzt)' : ''}`)
          }
        } catch {
          /* einzelner Seitenfehler darf die Suchtreffer nie kaputtmachen */
        }
      }
      if (extracts.length) out += '\n\n' + extracts.join('\n\n')
    }
    return { ok: true, output: out }
  }
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0) return resolve()
    const t = setTimeout(done, ms)
    function done(): void {
      clearTimeout(t)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done)
  })
}
