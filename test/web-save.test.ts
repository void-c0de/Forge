// Welle 10 (PLAN-W10 Abschnitt 2): save_page + crawl_site. Kein echtes Netz: lokaler node:http-Server auf 127.0.0.1,
// Reader-Variante per gestubbtem fetch.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { savePageTool } from '@core/tools/save_page'
import { crawlSiteTool, crawlSite, parseRobots, robotsAllows, extractLinks, pathForUrl } from '@core/tools/crawl_site'
import { resolveSaveDir, pageToMarkdown, fileNameFor, slugify } from '@core/tools/web_save'
import type { ToolContext, KnowledgeSourceStatus, WebSettings } from '@core/types'

let server: Server
let base = ''
const hits: string[] = []

const pages: Record<string, string> = {
  '/robots.txt': 'User-agent: *\nDisallow: /docs/geheim\nDisallow: /privat/\n',
  '/docs/': `<html><head><title>Doku &amp; Start</title></head><body><h1>Start</h1><p>Willkommen.</p>
    <a href="/docs/a.html">A</a> <a href="b.html">B</a> <a href="/docs/geheim.html">geheim</a>
    <a href="https://extern.test/x">extern</a> <a href="/anderswo.html">anderswo</a> <a href="#oben">oben</a>
    <a href="mailto:x@y.z">mail</a> <a href="/docs/bild.png">bild</a></body></html>`,
  '/docs/a.html': '<html><head><title>Seite A</title></head><body><p>Inhalt A</p><a href="/docs/c.html">C</a></body></html>',
  '/docs/b.html': '<html><head><title>Seite B</title></head><body><p>Inhalt B</p><a href="/docs/">zurück</a></body></html>',
  '/docs/c.html': '<html><head><title>Seite C</title></head><body><p>Inhalt C (Tiefe 2)</p></body></html>',
  '/docs/geheim.html': '<html><head><title>Geheim</title></head><body><p>nicht erlaubt</p></body></html>',
  '/anderswo.html': '<html><head><title>Anderswo</title></head><body><p>außerhalb /docs/</p></body></html>',
  '/einzel': '<html><head><title>Einzelne Seite: Ärger &amp; Öl</title></head><body><p>Absatz eins</p><p>Absatz zwei</p></body></html>'
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]
    hits.push(path)
    const body = pages[path]
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/html' })
      res.end('<p>weg</p>')
      return
    }
    res.writeHead(200, { 'content-type': path.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8' })
    res.end(body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const addr = server.address()
  base = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : ''
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))
afterEach(() => vi.unstubAllGlobals())

const tmp = (): string => mkdtempSync(join(tmpdir(), 'forge-websave-'))
const web = (extra: Partial<WebSettings> = {}): WebSettings => ({ searxngUrl: '', searchResults: 3, fetchMaxChars: 20000, fetchTimeoutSec: 5, reader: 'lokal', readerUrl: 'http://127.0.0.1:9/reader/', ...extra })
const mkCtx = (cwd: string, extra: Partial<ToolContext> = {}): ToolContext => ({
  cwd, commandTimeoutSec: 10, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, web: web(), ...extra
})
const fakeKnowledge = (): { added: { path: string; name?: string }[]; api: NonNullable<ToolContext['knowledge']> } => {
  const added: { path: string; name?: string }[] = []
  return {
    added,
    api: {
      search: async () => [],
      listSources: () => [],
      addSource: async (input): Promise<KnowledgeSourceStatus> => {
        added.push(input)
        return { id: 'x', name: input.name ?? 'docs', path: input.path, enabled: true, provider: 'test', files: 0, chunks: 0, indexedAt: null }
      }
    }
  }
}

describe('web_save Helfer', () => {
  it('resolveSaveDir: Argument > Einstellung > <cwd>/docs/web; Ordner wird angelegt', () => {
    const cwd = tmp()
    expect(resolveSaveDir({ cwd, web: web() })).toBe(join(cwd, 'docs', 'web'))
    expect(existsSync(join(cwd, 'docs', 'web'))).toBe(true)
    expect(resolveSaveDir({ cwd, web: web({ saveDir: 'wissen' }) })).toBe(join(cwd, 'wissen'))
    const other = tmp()
    expect(resolveSaveDir({ cwd, web: web({ saveDir: 'wissen' }) }, join(other, 'wunsch'))).toBe(join(other, 'wunsch'))
    expect(resolveSaveDir({ cwd, web: web() }, 'rel/ordner')).toBe(join(cwd, 'rel', 'ordner'))
    rmSync(cwd, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  })

  it('Systemordner werden verweigert', () => {
    const cwd = tmp()
    expect(() => resolveSaveDir({ cwd, web: web() }, '/etc/forge')).toThrow(/Systemordner/)
    expect(() => resolveSaveDir({ cwd, web: web({ saveDir: '/usr/share/x' }) })).toThrow(/Systemordner/)
    expect(() => resolveSaveDir({ cwd, web: web() }, '/')).toThrow(/Wurzelordner/)
    rmSync(cwd, { recursive: true, force: true })
  })

  it('pageToMarkdown: Kopf + Absaetze; fileNameFor: Slug, 80 Zeichen, Zaehler', () => {
    const md = pageToMarkdown({ url: 'https://x.test/a', finalUrl: 'https://x.test/a', title: 'Titel  hier', text: 'eins\nzwei', truncated: false, status: 200 }, 'https://x.test/a', { savedAt: new Date('2026-10-05T10:00:00Z') })
    expect(md.startsWith('# Titel hier\n\nQuelle: https://x.test/a\nGespeichert: 2026-10-05T10:00:00.000Z\n\neins\n\nzwei\n')).toBe(true)
    const dir = tmp()
    expect(slugify('Ärger & Öl: Straße!')).toBe('aerger-oel-strasse')
    expect(fileNameFor('https://x.test/p', 'T'.repeat(200), dir).length).toBe(80 + 3)
    expect(fileNameFor('https://x.test/docs/api.html', '', dir)).toBe('docs-api.md')
    expect(fileNameFor('https://x.test/', '', dir)).toBe('x-test.md')
    expect(fileNameFor('https://x.test/', 'egal', dir, 'Mein Name')).toBe('mein-name.md')
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('save_page', () => {
  it('speichert Markdown mit Kopf, Dateiname aus Titel, Zaehler bei Dublette, register ruft addSource', async () => {
    const cwd = tmp()
    const kn = fakeKnowledge()
    const ctx = mkCtx(cwd, { knowledge: kn.api })
    const r1 = await savePageTool.run({ url: `${base}/einzel` }, ctx)
    expect(r1.ok).toBe(true)
    const f1 = join(cwd, 'docs', 'web', 'einzelne-seite-aerger-oel.md')
    expect(r1.output).toContain(`gespeichert: ${f1}`)
    expect(r1.output).toContain('Anfang:')
    const md = readFileSync(f1, 'utf8')
    expect(md.startsWith('# Einzelne Seite: Ärger & Öl\n\nQuelle: ' + `${base}/einzel` + '\nGespeichert: ')).toBe(true)
    expect(md).toContain('Absatz eins\n\nAbsatz zwei')
    expect(kn.added).toHaveLength(0)

    const r2 = await savePageTool.run({ url: `${base}/einzel`, register: true }, ctx)
    expect(r2.ok).toBe(true)
    expect(existsSync(join(cwd, 'docs', 'web', 'einzelne-seite-aerger-oel-2.md'))).toBe(true)
    expect(kn.added).toEqual([{ path: join(cwd, 'docs', 'web') }])
    expect(r2.output).toContain('Wissensquelle „docs“ registriert')

    const r3 = await savePageTool.run({ url: `${base}/einzel`, dir: 'eigen', name: 'notiz' }, ctx)
    expect(r3.ok).toBe(true)
    expect(existsSync(join(cwd, 'eigen', 'notiz.md'))).toBe(true)
    rmSync(cwd, { recursive: true, force: true })
  })

  it('Fehler: 404, Systemordner, url fehlt', async () => {
    const cwd = tmp()
    const nf = await savePageTool.run({ url: `${base}/gibtsnicht` }, mkCtx(cwd))
    expect(nf.ok).toBe(false)
    expect(nf.output).toContain('HTTP 404')
    const sys = await savePageTool.run({ url: `${base}/einzel`, dir: '/etc/x' }, mkCtx(cwd))
    expect(sys.ok).toBe(false)
    expect(sys.output).toContain('Systemordner')
    expect((await savePageTool.run({}, mkCtx(cwd))).ok).toBe(false)
    rmSync(cwd, { recursive: true, force: true })
  })

  it('Reader-Variante: reader="reader" nur wenn erlaubt; Text vom Reader wird direkt als Markdown gespeichert', async () => {
    const cwd = tmp()
    const off = await savePageTool.run({ url: 'https://x.test/app', reader: 'reader' }, mkCtx(cwd))
    expect(off.ok).toBe(false)
    expect(off.output).toContain('Seiten-Reader ist in den Einstellungen aus')

    const readerBody = 'Title: Echte Seite\nURL Source: https://x.test/app\n\nMarkdown Content:\n# Hallo\nInhalt aus dem Reader.'
    const f = vi.fn(async (url: string) => {
      expect(String(url)).toBe('http://127.0.0.1:9/reader/https://x.test/app')
      return new Response(readerBody, { status: 200 })
    })
    vi.stubGlobal('fetch', f)
    const ctx = mkCtx(cwd, { web: web({ reader: 'auto' }) })
    const r = await savePageTool.run({ url: 'https://x.test/app', reader: 'reader' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.output).toContain('über Seiten-Reader')
    const md = readFileSync(join(cwd, 'docs', 'web', 'echte-seite.md'), 'utf8')
    expect(md).toContain('# Echte Seite\n\nQuelle: https://x.test/app')
    expect(md.endsWith('# Hallo\nInhalt aus dem Reader.\n')).toBe(true)
    rmSync(cwd, { recursive: true, force: true })
  })
})

describe('crawl_site', () => {
  it('Helfer: robots, Links, Pfade', () => {
    const dis = parseRobots('# kommentar\nUser-agent: Googlebot\nDisallow: /nur-google\n\nUser-agent: *\nDisallow: /docs/geheim\nDisallow: /tmp/*\nAllow: /\n')
    expect(dis).toEqual(['/docs/geheim', '/tmp/'])
    expect(robotsAllows(dis, '/docs/geheim.html')).toBe(false)
    expect(robotsAllows(dis, '/docs/a.html')).toBe(true)
    expect(robotsAllows(dis, '/nur-google')).toBe(true)
    const links = extractLinks(pages['/docs/'], 'http://h.test/docs/')
    expect(links).toEqual(['http://h.test/docs/a.html', 'http://h.test/docs/b.html', 'http://h.test/docs/geheim.html', 'https://extern.test/x', 'http://h.test/anderswo.html'])
    expect(pathForUrl(new URL('http://h.test/docs/'))).toBe('h-test/docs/index.md')
    expect(pathForUrl(new URL('http://h.test/docs/api/Window.html'))).toBe('h-test/docs/api/window.md')
    expect(pathForUrl(new URL('http://h.test/'))).toBe('h-test/index.md')
  })

  it('BFS: same_path_only, robots, externer Link, Tiefe; index.md; Wissensquelle <domain>', async () => {
    const cwd = tmp()
    const kn = fakeKnowledge()
    hits.length = 0
    const r = await crawlSiteTool.run({ url: `${base}/docs/`, depth: 1 }, mkCtx(cwd, { knowledge: kn.api, web: web({ crawlMaxPages: 50 }) }))
    expect(r.ok).toBe(true)
    const host = join(cwd, 'docs', 'web', '127-0-0-1')
    expect(r.output).toContain(`3 Seite(n) gespeichert unter ${host}`)
    expect(r.output).toContain('robots.txt: 1')
    expect(existsSync(join(host, 'docs', 'index.md'))).toBe(true) // Startseite (Ordner-URL)
    expect(existsSync(join(host, 'docs', 'a.md'))).toBe(true)
    expect(existsSync(join(host, 'docs', 'b.md'))).toBe(true)
    expect(existsSync(join(host, 'docs', 'c.md'))).toBe(false) // Tiefe 1 -> C (Tiefe 2) nicht
    expect(existsSync(join(host, 'docs', 'geheim.md'))).toBe(false) // robots
    expect(existsSync(join(host, 'anderswo.md'))).toBe(false) // same_path_only
    expect(hits).not.toContain('/docs/geheim.html')
    expect(hits).not.toContain('/anderswo.html')
    expect(hits.every((h) => !h.includes('extern'))).toBe(true)
    const idx = readFileSync(join(host, 'index.md'), 'utf8')
    expect(idx).toContain('# Gespeicherte Seiten: 127.0.0.1')
    expect(idx).toContain('Seiten: 3')
    expect(idx).toContain('[Seite A](docs/a.md)')
    expect(readFileSync(join(host, 'docs', 'a.md'), 'utf8')).toContain('# Seite A\n\nQuelle: ' + `${base}/docs/a.html`)
    expect(kn.added).toEqual([{ path: host, name: '127.0.0.1' }])
    expect(r.output).toContain('Wissensquelle „127.0.0.1“ registriert')
    rmSync(cwd, { recursive: true, force: true })
  })

  it('Tiefe 2 erreicht C; same_path_only=false nimmt /anderswo; max_pages begrenzt; register=false', async () => {
    const cwd = tmp()
    const kn = fakeKnowledge()
    const r = await crawlSiteTool.run({ url: `${base}/docs/`, depth: 2, same_path_only: false, register: false }, mkCtx(cwd, { knowledge: kn.api }))
    expect(r.ok).toBe(true)
    const host = join(cwd, 'docs', 'web', '127-0-0-1')
    expect(existsSync(join(host, 'docs', 'c.md'))).toBe(true)
    expect(existsSync(join(host, 'anderswo.md'))).toBe(true)
    expect(r.output).toContain('5 Seite(n) gespeichert')
    expect(kn.added).toHaveLength(0)

    const cwd2 = tmp()
    const out = await crawlSite({ startUrl: `${base}/docs/`, dir: join(cwd2, 'w'), depth: 3, maxPages: 2, samePathOnly: true, timeoutSec: 5, maxChars: 20000, pauseMs: 0 })
    expect(out.files.filter((f) => !f.endsWith('127-0-0-1/index.md'))).toHaveLength(2)
    expect(out.skipped).toBeGreaterThan(0) // Rest der Warteschlange
    expect(out.dir).toBe(join(cwd2, 'w', '127-0-0-1'))
    expect(readdirSync(out.dir)).toContain('index.md')
    rmSync(cwd, { recursive: true, force: true })
    rmSync(cwd2, { recursive: true, force: true })
  })

  it('Abbruch ueber signal und ungueltige URL', async () => {
    const cwd = tmp()
    const ac = new AbortController()
    ac.abort()
    const out = await crawlSite({ startUrl: `${base}/docs/`, dir: cwd, depth: 2, maxPages: 10, samePathOnly: true, timeoutSec: 5, maxChars: 1000, signal: ac.signal, pauseMs: 0 })
    expect(out.aborted).toBe(true)
    expect(out.files.filter((f) => !f.endsWith('/index.md') || f.split('/').length > 2)).toHaveLength(0)
    const bad = await crawlSiteTool.run({ url: 'ftp://x.test/' }, mkCtx(cwd))
    expect(bad.ok).toBe(false)
    expect(bad.output).toContain('Nur http:// und https://')
    rmSync(cwd, { recursive: true, force: true })
  })
})
