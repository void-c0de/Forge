// crawl_site: folgt Links derselben Domain (Breitensuche), speichert jede Seite als Markdown und legt eine index.md an (Welle 10).
// Beachtet robots.txt (Disallow fuer User-agent *), 2 parallele Downloads, 150 ms Pause je Seite, Abbruch ueber ctx.signal.
import { join } from 'node:path'
import type { SavedPages, ToolContext, ToolDefinition, WebFetchResult } from '../types'
import { CRAWL_HARD_MAX_PAGES } from '../types'
import { webConfig } from './web_search'
import { fetchPage, htmlToText } from './web_fetch'
import { describeLoadError, pageToMarkdown, resolveSaveDir, slugify, writePage } from './web_save'
import { ToolError, orte, toRel } from './paths'

const SKIP_EXT = /\.(png|jpe?g|gif|svg|webp|ico|bmp|pdf|zip|gz|tgz|bz2|7z|rar|exe|msi|dmg|iso|mp[34]|wav|ogg|avi|mkv|mov|webm|woff2?|ttf|eot|css|js|mjs|json|xml|rss|atom)$/i

/** robots.txt: Disallow-Praefixe fuer User-agent * (einfach, ohne Wildcards). */
export function parseRobots(txt: string): string[] {
  const out: string[] = []
  let applies = false
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const val = m[2].trim()
    if (key === 'user-agent') applies = val === '*' || /forge/i.test(val)
    else if (key === 'disallow' && applies && val) out.push(val.replace(/\*.*$/, ''))
  }
  return out
}

export function robotsAllows(disallow: string[], pathname: string): boolean {
  return !disallow.some((p) => p && pathname.startsWith(p))
}

/** Alle <a href> aus HTML, aufgeloest gegen base; nur http(s), ohne #/mailto/Binaerendungen. */
export function extractLinks(html: string, base: string): string[] {
  const out = new Set<string>()
  const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim()
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(href)) continue
    try {
      const u = new URL(href, base)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue
      u.hash = ''
      if (SKIP_EXT.test(u.pathname)) continue
      out.add(u.toString())
    } catch {
      /* ungueltig */
    }
  }
  return [...out]
}

/** Relativer Dateipfad unter <dir>/<domain>/: URL-Pfad als Unterordner, index.md fuer Ordner, Query als Suffix. */
export function pathForUrl(u: URL): string {
  const segs = u.pathname.split('/').filter(Boolean).map((s) => slugify(decodeURIComponent(s).replace(/\.(html?|php|aspx?|md|txt)$/i, ''), 60) || 'seite')
  const isDir = u.pathname.endsWith('/') || segs.length === 0
  const q = u.search ? '-' + slugify(u.search, 40) : ''
  const host = slugify(u.hostname, 80) || 'seite'
  if (isDir) return [host, ...segs, `index${q}.md`].join('/')
  const last = segs.pop()!
  return [host, ...segs, `${last}${q}.md`].join('/')
}

export interface CrawlOptions {
  startUrl: string
  dir: string
  depth: number
  maxPages: number
  samePathOnly: boolean
  include?: string
  exclude?: string
  timeoutSec: number
  maxChars: number
  signal?: AbortSignal
  pauseMs?: number
  log?: (line: string) => void
}

export interface CrawlOutcome extends SavedPages {
  domain: string
  robotsBlocked: number
  errors: string[]
  progress: string[]
  aborted: boolean
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Reine Crawl-Funktion (testbar gegen lokalen http-Server). */
export async function crawlSite(o: CrawlOptions): Promise<CrawlOutcome> {
  const start = new URL(o.startUrl)
  if (start.protocol !== 'http:' && start.protocol !== 'https:') throw new ToolError(`Nur http:// und https:// sind erlaubt (nicht ${start.protocol}).`)
  start.hash = ''
  const domain = start.hostname
  const basePath = start.pathname.endsWith('/') ? start.pathname : start.pathname.replace(/[^/]*$/, '')
  const maxPages = Math.max(1, Math.min(CRAWL_HARD_MAX_PAGES, o.maxPages))
  const pauseMs = o.pauseMs ?? 150
  const fo = { maxChars: o.maxChars, timeoutSec: o.timeoutSec, signal: o.signal }

  let disallow: string[] = []
  try {
    const rb = await fetchPage(new URL('/robots.txt', start).toString(), { ...fo, maxChars: 200_000 })
    if (rb.status < 400) disallow = parseRobots(rb.text)
  } catch {
    /* keine robots.txt -> alles erlaubt */
  }

  const hostDir = slugify(domain, 80) || 'seite'
  const seen = new Set<string>([start.toString()])
  const queue: { url: string; depth: number }[] = [{ url: start.toString(), depth: 0 }]
  const files: string[] = []
  const saved: { url: string; title: string; file: string }[] = []
  const errors: string[] = []
  const progress: string[] = []
  let robotsBlocked = 0
  let skipped = 0
  let aborted = false

  const accept = (u: URL): boolean => {
    if (u.hostname !== domain) return false
    if (o.samePathOnly && !u.pathname.startsWith(basePath)) return false
    const s = u.toString()
    if (o.include && !s.includes(o.include)) return false
    if (o.exclude && s.includes(o.exclude)) return false
    return true
  }

  const one = async (item: { url: string; depth: number }): Promise<void> => {
    const u = new URL(item.url)
    if (!robotsAllows(disallow, u.pathname)) {
      robotsBlocked++
      skipped++
      return
    }
    let r: WebFetchResult
    let html = ''
    try {
      // Links brauchen das rohe HTML: einmal roh laden, Text daraus ableiten (wie fetchPage, aber ohne Doppel-Download).
      const raw = await fetchRaw(u.toString(), o.timeoutSec, o.signal)
      html = raw.html
      r = raw.result
      if (r.text.length > o.maxChars) r = { ...r, text: r.text.slice(0, o.maxChars), truncated: true }
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`)
    } catch (e) {
      if (o.signal?.aborted) {
        aborted = true
        return
      }
      skipped++
      errors.push(`${u.toString()}: ${describeLoadError(e, u.toString(), o.timeoutSec)}`)
      return
    }
    let rel = pathForUrl(new URL(r.finalUrl || u.toString()))
    if (rel === `${hostDir}/index.md`) rel = `${hostDir}/startseite.md` // index.md der Domain ist die Übersicht
    if (files.includes(rel)) return
    writePage(o.dir, rel, pageToMarkdown(r, u.toString()))
    files.push(rel)
    saved.push({ url: u.toString(), title: r.title, file: rel })
    if (saved.length % 10 === 0) {
      const line = `… ${saved.length} Seiten gespeichert, ${queue.length} in Warteschlange`
      progress.push(line)
      o.log?.(line)
    }
    if (item.depth < o.depth && html) {
      for (const l of extractLinks(html, r.finalUrl || u.toString())) {
        if (seen.has(l)) continue
        const lu = new URL(l)
        if (!accept(lu)) continue
        seen.add(l)
        queue.push({ url: l, depth: item.depth + 1 })
      }
    }
  }

  while (queue.length && saved.length < maxPages && !aborted) {
    if (o.signal?.aborted) {
      aborted = true
      break
    }
    const room = maxPages - saved.length
    const batch = queue.splice(0, Math.min(2, room))
    await Promise.all(batch.map((b) => one(b)))
    if (queue.length && saved.length < maxPages && pauseMs > 0) await sleep(pauseMs)
  }
  if (queue.length && saved.length >= maxPages) skipped += queue.length

  // index.md
  const indexLines = [`# Gespeicherte Seiten: ${domain}`, '', `Start: ${start.toString()}`, `Gespeichert: ${new Date().toISOString()}`, `Seiten: ${saved.length}`, '']
  for (const s of saved) indexLines.push(`- [${(s.title || s.url).replace(/[\[\]]/g, '')}](${s.file.split('/').slice(1).join('/')}) – ${s.url}`)
  writePage(o.dir, `${hostDir}/index.md`, indexLines.join('\n') + '\n')
  if (!files.includes(`${hostDir}/index.md`)) files.push(`${hostDir}/index.md`)

  return { dir: join(o.dir, hostDir), files, skipped, domain, robotsBlocked, errors, progress, aborted }
}

/** Laedt eine Seite roh (HTML behalten) und liefert zugleich das WebFetchResult. */
async function fetchRaw(url: string, timeoutSec: number, signal?: AbortSignal): Promise<{ html: string; result: WebFetchResult }> {
  // fetchPage liefert nur Text. Fuer Links brauchen wir das HTML: eigener Abruf mit gleichen Regeln, dann htmlToText aus web_fetch.
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), Math.max(1, timeoutSec) * 1000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Forge/0.1 (lokal)', Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' } })
    const ctype = (res.headers.get('content-type') ?? '').toLowerCase()
    const isHtml = ctype.includes('html') || ctype.includes('xml') || !ctype
    const isText = ctype.startsWith('text/')
    if (!isHtml && !isText) throw new Error(`Binärinhalt (${ctype.split(';')[0]}) übersprungen`)
    const body = (await res.text()).slice(0, 2 * 1024 * 1024)
    const conv = isHtml ? htmlToText(body) : { title: '', text: body }
    const u = new URL(url)
    return {
      html: isHtml ? body : '',
      result: { url, finalUrl: res.url || url, title: conv.title || u.hostname, text: conv.text, truncated: false, status: res.status }
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export const crawlSiteTool: ToolDefinition = {
  name: 'crawl_site',
  kind: 'write',
  description:
    'Speichert einen Doku-Bereich (Links derselben Domain ab url) als Markdown unter <Speicherordner>/<domain>/ und registriert ihn als Wissensquelle (search_docs). Beachtet robots.txt.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Start-URL' },
      dir: { type: 'string', description: 'Zielordner, leer = Standard' },
      depth: { type: 'integer', description: 'Link-Tiefe, 0 = nur Startseite' },
      max_pages: { type: 'integer', description: `max. ${CRAWL_HARD_MAX_PAGES}` },
      same_path_only: { type: 'boolean', description: 'nur unter dem Startpfad (Standard)' },
      include: { type: 'string', description: 'Teilstring' },
      exclude: { type: 'string', description: 'Teilstring' },
      register: { type: 'boolean' }
    },
    required: ['url']
  },
  async run(args, ctx: ToolContext) {
    const url = String(args.url ?? '').trim()
    if (!url) return { ok: false, output: 'crawl_site: url fehlt.' }
    const cfg = webConfig(ctx)
    try {
      const dir = resolveSaveDir(ctx, args.dir === undefined ? undefined : String(args.dir))
      const depth = Number.isFinite(Number(args.depth)) && args.depth !== undefined ? Math.max(0, Math.min(4, Number(args.depth))) : (cfg.crawlDepth ?? 2)
      const maxPages = Math.min(CRAWL_HARD_MAX_PAGES, Math.max(1, Number(args.max_pages) || cfg.crawlMaxPages || 50))
      const out = await crawlSite({
        startUrl: url, dir, depth, maxPages,
        samePathOnly: args.same_path_only !== false,
        include: args.include ? String(args.include) : undefined,
        exclude: args.exclude ? String(args.exclude) : undefined,
        timeoutSec: cfg.fetchTimeoutSec, maxChars: cfg.fetchMaxChars, signal: ctx.signal
      })
      const pages = out.files.length - 1 // ohne die Übersicht index.md
      const lines = [
        `${out.aborted ? 'Abgebrochen: ' : ''}${pages} Seite(n) gespeichert unter ${out.dir} (index.md angelegt).`,
        `Übersprungen: ${out.skipped} (robots.txt: ${out.robotsBlocked}, Fehler: ${out.errors.length}${out.skipped - out.robotsBlocked - out.errors.length > 0 ? `, über dem Limit max_pages=${maxPages}: ${out.skipped - out.robotsBlocked - out.errors.length}` : ''}).`
      ]
      if (args.register !== false) {
        if (!ctx.knowledge?.addSource) lines.push('Wissensquelle: nicht verfügbar (Wissensquellen in dieser Sitzung aus).')
        else {
          const st = await ctx.knowledge.addSource({ path: out.dir, name: out.domain })
          out.registered = st.name
          lines.push(st.error ? `Wissensquelle „${st.name}“: ${st.error}` : `Wissensquelle „${st.name}“ registriert (${toRel(orte(ctx), out.dir)}) – durchsuchbar mit search_docs.`)
        }
      }
      if (out.progress.length) lines.push('', ...out.progress)
      if (out.errors.length) lines.push('', 'Fehler:', ...out.errors.slice(0, 10).map((e) => '- ' + e))
      return { ok: true, output: lines.join('\n') }
    } catch (e) {
      if (e instanceof ToolError) return { ok: false, output: `crawl_site: ${e.message}` }
      return { ok: false, output: `Crawl fehlgeschlagen: ${describeLoadError(e, url, cfg.fetchTimeoutSec)}` }
    }
  }
}
