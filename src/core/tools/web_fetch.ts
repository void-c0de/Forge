// web_fetch: laedt eine http(s)-Seite und wandelt HTML in lesbaren Text (gekuerzt). Nur wenn das Modell es aufruft.
import type { ToolDefinition, WebFetchResult } from '../types'
import { webConfig } from './web_search'

const MAX_BODY_BYTES = 2 * 1024 * 1024

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', copy: '©', hellip: '…', ndash: '–', mdash: '—'
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&([a-zA-Z]+);/g, (m, n: string) => NAMED_ENTITIES[n] ?? (n === '#39' ? "'" : m))
    .replace(/&#39;/g, "'")
}

function safeChar(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

/** HTML -> Klartext (reine Funktion, testbar). */
export function htmlToText(html: string): { title: string; text: string } {
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleM ? decodeEntities(titleM[1]).replace(/\s+/g, ' ').trim() : ''
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|hr)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|blockquote|pre|ul|ol|table|dd|dt)\s*>/gi, '\n')
    .replace(/<(p|div|li|h[1-6]|tr|section|article|header|footer|blockquote|pre|ul|ol|table|dd|dt)\b[^>]*>/gi, '\n')
    .replace(/<\/?(td|th)\b[^>]*>/gi, '\t')
    .replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title, text: s }
}

export interface FetchOptions {
  maxChars: number
  timeoutSec: number
  signal?: AbortSignal
}

/** Laedt eine Seite (reine Funktion, testbar mit gestubbtem fetch). Wirft bei Verstoessen/Fehlern. */
export async function fetchPage(rawUrl: string, o: FetchOptions): Promise<WebFetchResult> {
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    throw new Error(`Ungültige URL: ${rawUrl}`)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Nur http:// und https:// sind erlaubt (nicht ${u.protocol}).`)
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), Math.max(1, o.timeoutSec) * 1000)
  const onAbort = (): void => ctrl.abort()
  o.signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(u.toString(), {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Forge/0.1 (lokal)', Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5' }
    })
    const ctype = (res.headers.get('content-type') ?? '').toLowerCase()
    const isHtml = ctype.includes('html') || ctype.includes('xml')
    const isText = ctype.startsWith('text/') || ctype.includes('json') || ctype.includes('javascript')
    if (ctype && !isHtml && !isText) {
      throw new Error(`Binärinhalt (${ctype.split(';')[0]}) wird nicht geladen – nur Text/HTML.`)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    const slice = buf.length > MAX_BODY_BYTES ? buf.subarray(0, MAX_BODY_BYTES) : buf
    if (slice.includes(0) && !isHtml) throw new Error('Binärinhalt wird nicht geladen – nur Text/HTML.')
    const body = slice.toString('utf8')
    let title = ''
    let text = body
    if (isHtml || (!ctype && /<html|<body|<div|<p[\s>]/i.test(body))) {
      const r = htmlToText(body)
      title = r.title
      text = r.text
    }
    const truncated = text.length > o.maxChars || buf.length > MAX_BODY_BYTES
    if (text.length > o.maxChars) text = text.slice(0, o.maxChars)
    return { url: rawUrl, finalUrl: res.url || u.toString(), title: title || u.hostname, text, truncated, status: res.status }
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', onAbort)
  }
}

/** Seite ueber den Reader-Dienst (z. B. r.jina.ai) laden: liefert sauberen Text/Markdown auch fuer JavaScript-Seiten.
 *  Die URL verlaesst dabei den Rechner (Cloud) - nur wenn in den Einstellungen erlaubt. */
export async function fetchViaReader(rawUrl: string, readerUrl: string, o: FetchOptions): Promise<WebFetchResult> {
  const u = new URL(rawUrl)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`Nur http:// und https:// sind erlaubt (nicht ${u.protocol}).`)
  const base = readerUrl.replace(/\/+$/, '') + '/'
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), Math.max(1, o.timeoutSec) * 1000)
  const onAbort = (): void => ctrl.abort()
  o.signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(base + u.toString(), {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Forge/0.1 (lokal)', Accept: 'text/plain', 'X-Return-Format': 'markdown' }
    })
    const body = (await res.text()).slice(0, MAX_BODY_BYTES)
    if (res.status >= 400) throw new Error(`Reader-Dienst meldet HTTP ${res.status}: ${body.slice(0, 300)}`)
    // Jina-Format: "Title: ...\nURL Source: ...\n\nMarkdown Content:\n..." - Kopf abtrennen
    const titleM = /^Title:\s*(.+)$/m.exec(body)
    const title = titleM ? titleM[1].trim() : u.hostname
    const idx = body.indexOf('Markdown Content:')
    let text = (idx >= 0 ? body.slice(idx + 'Markdown Content:'.length) : body).trim()
    const truncated = text.length > o.maxChars
    if (truncated) text = text.slice(0, o.maxChars)
    return { url: rawUrl, finalUrl: u.toString(), title, text, truncated, status: res.status }
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', onAbort)
  }
}

/** Sieht die lokale Ausgabe nach einer leeren JavaScript-Huelle aus? (Dann lohnt der Reader.) */
export function looksLikeJsShell(text: string): boolean {
  const t = text.trim()
  return t.length < 500 || /(enable javascript|javascript (is )?required|aktiviere(n sie)? javascript|please enable js|loading\.\.\.?\s*$)/i.test(t.slice(0, 2000))
}

export function formatFetch(r: WebFetchResult, maxChars: number, via?: string): string {
  const head = [`Titel: ${r.title}`, `URL: ${r.finalUrl}`, `Status: ${r.status}`]
  if (via) head.push(`Geladen über: ${via}`)
  if (r.truncated) head.push(`(gekürzt auf ${maxChars} Zeichen)`)
  return head.join('\n') + '\n\n' + r.text
}

export const webFetchTool: ToolDefinition = {
  name: 'web_fetch',
  kind: 'web',
  description:
    'Lädt eine Webseite (http/https) als Text, gekürzt. Nur leere JavaScript-Hülle? Erneut mit reader="reader" (falls erlaubt).',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s)-URL' },
      reader: { type: 'string', enum: ['lokal', 'reader'], description: 'lokal (Standard) oder reader (Reader-Dienst)' }
    },
    required: ['url']
  },
  async run(args, ctx) {
    const url = String(args.url ?? '').trim()
    if (!url) return { ok: false, output: 'web_fetch: url fehlt.' }
    const cfg = webConfig(ctx)
    const mode = cfg.reader ?? 'lokal'
    const readerUrl = cfg.readerUrl ?? 'https://r.jina.ai/'
    const wantReader = String(args.reader ?? '') === 'reader'
    const fo = { maxChars: cfg.fetchMaxChars, timeoutSec: cfg.fetchTimeoutSec, signal: ctx.signal }
    try {
      if (wantReader && mode === 'lokal') {
        return { ok: false, output: 'Seiten-Reader ist in den Einstellungen aus (Internet → Seiten-Reader: lokal). Lade die Seite ohne reader oder bitte den Benutzer, den Reader zu erlauben.' }
      }
      if (mode === 'reader' || wantReader) {
        const r = await fetchViaReader(url, readerUrl, fo)
        return { ok: true, output: formatFetch(r, cfg.fetchMaxChars, `Seiten-Reader ${readerUrl}`) }
      }
      const r = await fetchPage(url, fo)
      if (r.status >= 400) return { ok: false, output: `Seite meldet HTTP ${r.status}: ${r.finalUrl}\n\n${r.text.slice(0, 500)}` }
      if (mode === 'auto' && looksLikeJsShell(r.text)) {
        try {
          const rr = await fetchViaReader(url, readerUrl, fo)
          if (rr.text.length > r.text.length) return { ok: true, output: formatFetch(rr, cfg.fetchMaxChars, `Seiten-Reader ${readerUrl} (lokal nur ${r.text.length} Zeichen)`) }
        } catch {
          /* Reader nicht erreichbar -> lokale Ausgabe */
        }
      }
      return { ok: true, output: formatFetch(r, cfg.fetchMaxChars) }
    } catch (e) {
      const err = e as Error
      if (err.name === 'AbortError' || /abort/i.test(err.message)) {
        return { ok: false, output: `Seite konnte nicht geladen werden: Zeitüberschreitung nach ${cfg.fetchTimeoutSec} s (${url}).` }
      }
      return { ok: false, output: `Seite konnte nicht geladen werden: ${err.message}` }
    }
  }
}
