// Welle 10: http_request - GET/POST/PUT/PATCH/DELETE mit eigenen Headern und Body (JSON-APIs, Downloads als Text).
// Antwort gekuerzt, JSON huebsch formatiert, Fehler verstaendlich. Nur http/https. Kein Modellserver, kein Cloud-KI-Aufruf.
import type { ToolDefinition } from '../types'
import { webConfig } from './web_search'

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const MAX_BODY_BYTES = 4 * 1024 * 1024

/** Antworttext fuer das Modell: JSON eingerueckt, sonst roh; auf maxChars gekuerzt. */
export function formatHttpBody(text: string, contentType: string, maxChars: number): { body: string; truncated: boolean; kind: 'json' | 'text' | 'html' } {
  let kind: 'json' | 'text' | 'html' = 'text'
  let body = text
  if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
    try {
      body = JSON.stringify(JSON.parse(text), null, 2)
      kind = 'json'
    } catch {
      /* kein gueltiges JSON -> roh */
    }
  } else if (/html/i.test(contentType)) kind = 'html'
  const truncated = body.length > maxChars
  if (truncated) body = body.slice(0, maxChars)
  return { body, truncated, kind }
}

export const httpRequestTool: ToolDefinition = {
  name: 'http_request',
  kind: 'web',
  description:
    'HTTP-Anfrage für APIs: Status, Header-Auszug, Body (JSON formatiert, gekürzt). Webseiten: web_fetch.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s)-URL' },
      method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], description: 'Standard GET' },
      headers: { type: 'object', additionalProperties: { type: 'string' } },
      body: { type: 'string' },
      json: { type: 'object', description: 'statt body', additionalProperties: true },
      timeout_sec: { type: 'integer', description: 'Sekunden' },
      max_chars: { type: 'integer', description: 'Antwort kürzen auf' }
    },
    required: ['url']
  },
  async run(args, ctx) {
    const cfg = webConfig(ctx)
    const url = String(args.url ?? '').trim()
    if (!url) return { ok: false, output: 'http_request: url fehlt.' }
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return { ok: false, output: `Ungültige URL: ${url}` }
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, output: `Nur http:// und https:// sind erlaubt (nicht ${u.protocol}).` }
    const method = String(args.method ?? 'GET').toUpperCase()
    if (!METHODS.has(method)) return { ok: false, output: `Unbekannte Methode: ${method}` }
    const headers: Record<string, string> = { 'User-Agent': 'Forge/0.1 (lokal)', Accept: 'application/json, text/plain, */*;q=0.8' }
    if (args.headers && typeof args.headers === 'object') for (const [k, v] of Object.entries(args.headers as Record<string, unknown>)) if (v !== undefined && v !== null) headers[k] = String(v)
    let body: string | undefined
    if (args.json !== undefined && args.json !== null) {
      body = typeof args.json === 'string' ? args.json : JSON.stringify(args.json)
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json'
    } else if (args.body !== undefined && args.body !== null) body = String(args.body)
    if (body !== undefined && (method === 'GET' || method === 'HEAD')) return { ok: false, output: `${method} erlaubt keinen Body. Für Daten POST/PUT/PATCH nutzen.` }
    const timeoutSec = Math.max(1, Number(args.timeout_sec ?? cfg.fetchTimeoutSec) || cfg.fetchTimeoutSec)
    const maxChars = Math.max(500, Number(args.max_chars ?? cfg.fetchMaxChars) || cfg.fetchMaxChars)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutSec * 1000)
    const onAbort = (): void => ctrl.abort()
    ctx.signal?.addEventListener('abort', onAbort)
    const t0 = Date.now()
    try {
      const res = await fetch(u.toString(), { method, headers, body, signal: ctrl.signal, redirect: 'follow' })
      const ctype = res.headers.get('content-type') ?? ''
      const buf = Buffer.from(await res.arrayBuffer())
      const slice = buf.length > MAX_BODY_BYTES ? buf.subarray(0, MAX_BODY_BYTES) : buf
      const isBinary = slice.includes(0) && !/json|text|xml|html|javascript/i.test(ctype)
      const text = isBinary ? '' : slice.toString('utf8')
      const { body: shown, truncated, kind } = formatHttpBody(text, ctype, maxChars)
      const keep = ['content-type', 'content-length', 'location', 'x-ratelimit-remaining', 'x-ratelimit-limit', 'retry-after', 'etag', 'last-modified', 'server']
      const hdrs = keep.filter((k) => res.headers.get(k)).map((k) => `${k}: ${res.headers.get(k)}`)
      const head = [`${method} ${res.url || u.toString()}`, `Status: ${res.status} ${res.statusText}`.trim(), `Dauer: ${Date.now() - t0} ms`, ...hdrs]
      if (isBinary) head.push(`Body: Binärdaten (${buf.length} Bytes, ${ctype.split(';')[0] || 'unbekannt'}) – nicht angezeigt`)
      else if (truncated) head.push(`Body: gekürzt auf ${maxChars} Zeichen (${text.length} gesamt, ${kind})`)
      else head.push(`Body: ${text.length} Zeichen (${kind})`)
      const out = head.join('\n') + (isBinary || !text ? '' : '\n\n' + shown)
      return { ok: res.status < 400, output: res.status >= 400 ? `Server meldet HTTP ${res.status}.\n${out}` : out }
    } catch (e) {
      const err = e as Error
      if (err.name === 'AbortError' || /abort/i.test(err.message)) return { ok: false, output: `Zeitüberschreitung nach ${timeoutSec} s (${url}).` }
      return { ok: false, output: `Anfrage fehlgeschlagen: ${err.message}${/ECONNREFUSED|ENOTFOUND/.test(err.message) ? ' (Server nicht erreichbar oder Hostname unbekannt)' : ''}` }
    } finally {
      clearTimeout(timer)
      ctx.signal?.removeEventListener('abort', onAbort)
    }
  }
}
