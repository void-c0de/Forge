// Web-Tools (PLAN-W2 3.6): fetch wird gestubbt - kein echtes Netz, kein SearXNG.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { webSearchTool, searxngSearch, formatHits, SEARX_RETRY } from '@core/tools/web_search'
import { webFetchTool, htmlToText, decodeEntities, fetchPage } from '@core/tools/web_fetch'
import type { ToolContext } from '@core/types'

const ctx = (web?: ToolContext['web']): ToolContext => ({
  cwd: process.cwd(), commandTimeoutSec: 10, maxOutputLines: 120, verifyCommand: null, signal: new AbortController().signal, web
})

function jsonResponse(body: unknown, init: { status?: number; type?: string } = {}): Response {
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': init.type ?? 'application/json' } })
}

SEARX_RETRY.delayMs = 0 // Welle 19: Wiederholung nach 3 s im Test ohne Wartezeit
afterEach(() => vi.unstubAllGlobals())

describe('web_search', () => {
  it('JSON-Antwort -> nummerierte Trefferliste, Snippet auf 200 Zeichen', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/search?q=vitest%20fetch&format=json&language=de-DE')
      return jsonResponse({ results: [
        { title: 'Vitest', url: 'https://vitest.dev/', content: 'x'.repeat(500), engine: 'duckduckgo' },
        { title: '', url: 'https://example.org/a', content: 'kurz' },
        { url: 'https://example.org/b' }, { title: 'ohne url' }
      ] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const r = await webSearchTool.run({ query: 'vitest fetch', max_results: 2 }, ctx())
    expect(r.ok).toBe(true)
    const lines = r.output.split('\n')
    expect(lines[0]).toBe('1. Vitest')
    expect(lines[1]).toBe('   https://vitest.dev/')
    expect(lines[2].length).toBe(3 + 200)
    expect(lines[3]).toBe('2. https://example.org/a') // Titel fehlt -> URL
    expect(r.output).not.toContain('example.org/b') // max_results = 2
  })

  it('max_results ist durch Einstellungen begrenzt', async () => {
    const results = Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, url: `https://e.org/${i}`, content: '' }))
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ results })))
    const r = await webSearchTool.run({ query: 'x', max_results: 50 }, ctx({ searxngUrl: 'http://127.0.0.1:8888', searchResults: 3, fetchMaxChars: 1000, fetchTimeoutSec: 5 }))
    expect(r.output.match(/^\d+\. /gm)?.length).toBe(3)
  })

  it('SearXNG nicht erreichbar -> ok:false mit verstaendlicher Meldung', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    const r = await webSearchTool.run({ query: 'x' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Suche nicht verfügbar: SearXNG antwortet nicht auf http://127.0.0.1:8888')
    expect(r.output).toContain('Läuft SearXNG?')
  })

  it('HTTP-Fehler und leere Treffer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, { status: 500 })))
    await expect(searxngSearch('http://127.0.0.1:8888/', 'q', 5)).rejects.toThrow('HTTP 500')
    expect(formatHits([])).toBe('Keine Treffer.')
    expect((await webSearchTool.run({ query: '  ' }, ctx())).ok).toBe(false)
  })
})

describe('web_fetch', () => {
  it('HTML -> Text: Skripte/Styles weg, Bloecke als Zeilen, Entities dekodiert', () => {
    const html = `<html><head><title>Hallo &amp; Welt</title><style>p{color:red}</style></head>
      <body><script>alert(1)</script><h1>Titel</h1><p>Erster&nbsp;Absatz &lt;x&gt; &#39;a&#39; &#xE4;</p>
      <ul><li>eins</li><li>zwei</li></ul><div>Ende</div><!-- weg --><svg><path d="M0"/></svg></body></html>`
    const r = htmlToText(html)
    expect(r.title).toBe('Hallo & Welt')
    expect(r.text).not.toContain('alert')
    expect(r.text).not.toContain('color:red')
    expect(r.text).not.toContain('M0')
    expect(r.text.split('\n').filter(Boolean)).toEqual(['Titel', "Erster Absatz <x> 'a' ä", 'eins', 'zwei', 'Ende'])
    expect(decodeEntities('&quot;&#65;&#x42;&euro;&unknown;')).toBe('"AB€&unknown;')
  })

  it('Seite laden: Kopfzeilen, Kuerzung auf fetchMaxChars mit Hinweis', async () => {
    const body = '<html><head><title>Doku</title></head><body><p>' + 'a'.repeat(5000) + '</p></body></html>'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>)['User-Agent']).toBe('Forge/0.1 (lokal)')
      return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    }))
    const r = await webFetchTool.run({ url: 'https://example.org/doku' }, ctx({ searxngUrl: '', searchResults: 6, fetchMaxChars: 1000, fetchTimeoutSec: 5 }))
    expect(r.ok).toBe(true)
    expect(r.output.startsWith('Titel: Doku\nURL: ')).toBe(true)
    expect(r.output).toContain('(gekürzt auf 1000 Zeichen)')
    expect(r.output.split('\n\n')[1].length).toBe(1000)
  })

  it('Nicht-HTML (JSON/Text) wird roh uebernommen', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ a: 1 })))
    const r = await webFetchTool.run({ url: 'http://127.0.0.1:8888/api' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('{"a":1}')
  })

  it('falsches Schema, Binaerinhalt, HTTP 404, Timeout', async () => {
    expect((await webFetchTool.run({ url: 'file:///C:/Windows/win.ini' }, ctx())).output).toContain('Nur http:// und https://')
    expect((await webFetchTool.run({ url: 'nicht-url' }, ctx())).output).toContain('Ungültige URL')

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 1, 2]), { headers: { 'content-type': 'application/octet-stream' } })))
    const bin = await webFetchTool.run({ url: 'https://e.org/x.bin' }, ctx())
    expect(bin.ok).toBe(false)
    expect(bin.output).toContain('Binärinhalt')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>weg</p>', { status: 404, headers: { 'content-type': 'text/html' } })))
    const nf = await webFetchTool.run({ url: 'https://e.org/weg' }, ctx())
    expect(nf.ok).toBe(false)
    expect(nf.output).toContain('HTTP 404')

    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
      init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })))
    await expect(fetchPage('https://e.org/langsam', { maxChars: 100, timeoutSec: 0.01 })).rejects.toMatchObject({ name: 'AbortError' })
    const to = await webFetchTool.run({ url: 'https://e.org/langsam' }, ctx({ searxngUrl: '', searchResults: 6, fetchMaxChars: 100, fetchTimeoutSec: 3 }))
    expect(to.ok).toBe(false)
    expect(to.output).toContain('Zeitüberschreitung nach 3 s')
  }, 10000)
})

// Welle 8: Seiten-Reader (r.jina.ai o. ae.) - nur wenn erlaubt; auto = lokal zuerst, Reader bei leerer JS-Huelle
import { fetchViaReader, looksLikeJsShell } from '@core/tools/web_fetch'
describe('web_fetch Seiten-Reader', () => {
  const ctxWith = (reader: 'lokal' | 'auto' | 'reader') => ({ cwd: '/', commandTimeoutSec: 5, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal, web: { searxngUrl: 'http://127.0.0.1:1', searchResults: 3, fetchMaxChars: 5000, fetchTimeoutSec: 5, reader, readerUrl: 'http://127.0.0.1:9/reader/' } })
  const shell = '<html><head><title>App</title></head><body><div id="root"></div><noscript>Please enable JavaScript</noscript></body></html>'
  const readerBody = 'Title: Echte Seite\nURL Source: https://x.test/app\n\nMarkdown Content:\n# Hallo\nInhalt aus dem Reader.'
  it('lokal: reader-Anfrage des Modells wird abgelehnt, nichts verlaesst den Rechner', async () => {
    const f = vi.fn(async () => new Response(shell, { status: 200, headers: { 'content-type': 'text/html' } }))
    vi.stubGlobal('fetch', f)
    const r = await webFetchTool.run({ url: 'https://x.test/app', reader: 'reader' }, ctxWith('lokal'))
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Seiten-Reader ist in den Einstellungen aus')
    expect(f).not.toHaveBeenCalled()
    const r2 = await webFetchTool.run({ url: 'https://x.test/app' }, ctxWith('lokal'))
    expect(r2.ok).toBe(true)
    expect((f.mock.calls as unknown as string[][]).every((c) => String(c[0]).startsWith('https://x.test'))).toBe(true)
  })
  it('auto: leere JS-Huelle -> Reader, Kopfzeile nennt den Reader', async () => {
    const f = vi.fn(async (url: string) => (String(url).startsWith('http://127.0.0.1:9/reader/') ? new Response(readerBody, { status: 200 }) : new Response(shell, { status: 200, headers: { 'content-type': 'text/html' } })))
    vi.stubGlobal('fetch', f)
    const r = await webFetchTool.run({ url: 'https://x.test/app' }, ctxWith('auto'))
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Geladen über: Seiten-Reader')
    expect(r.output).toContain('Inhalt aus dem Reader')
    expect(String((f.mock.calls as unknown as [string][])[1][0])).toBe('http://127.0.0.1:9/reader/https://x.test/app')
    expect(looksLikeJsShell('Please enable JavaScript to continue')).toBe(true)
    expect(looksLikeJsShell('x'.repeat(600))).toBe(false)
  })
  it('reader: immer ueber den Dienst; HTTP-Fehler des Dienstes wird gemeldet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    const r = await webFetchTool.run({ url: 'https://x.test/app' }, ctxWith('reader'))
    expect(r.ok).toBe(false)
    expect(r.output).toContain('HTTP 503')
    const parsed = await (async () => { vi.stubGlobal('fetch', vi.fn(async () => new Response(readerBody, { status: 200 }))); return fetchViaReader('https://x.test/app', 'http://127.0.0.1:9/reader', { maxChars: 5000, timeoutSec: 5 }) })()
    expect(parsed.title).toBe('Echte Seite')
    expect(parsed.text.startsWith('# Hallo')).toBe(true)
  })
})
