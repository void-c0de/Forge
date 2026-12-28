// Welle 51: Intelligente Web-Recherche & Fehler-Auto-Suche (ausschliesslich erfundene Testdaten)
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webSearchTool, searchLanguageFor, SEARX_RETRY } from '@core/tools/web_search'
import {
  HARNESS_WEB_ASSIST_PREFIX,
  sanitizeErrorForSearch,
  detectPackageVersionHint,
  buildErrorSearchQuery,
  runErrorWebAssist,
  researchContextHint
} from '@core/verify/web-assist'
import { ForgeAgent } from '@core/agent'
import { WebConfigSchema, type RunEvent, type RunOptions, type ToolContext } from '@core/types'
import { startMockServer, type MockServer } from './mock-server'

SEARX_RETRY.delayMs = 0

const tmpDirs: string[] = []
let mockSrv: MockServer | null = null

function mkTmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'forge-w51-'))
  tmpDirs.push(d)
  return d
}

function mkToolCtx(cwd: string, web?: ToolContext['web']): ToolContext {
  return {
    cwd,
    commandTimeoutSec: 10,
    maxOutputLines: 120,
    verifyCommand: null,
    signal: new AbortController().signal,
    web
  }
}

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (mockSrv) { await mockSrv.close(); mockSrv = null }
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

describe('Welle 51 – Intelligente Web-Recherche', () => {
  it('waehlt Suchsprache automatisch: Code/API/Fehler international (all), deutsche Alltagsfragen de-DE', () => {
    expect(searchLanguageFor('TS2305 Module acme-sdk has no exported member createWidget')).toBe('all')
    expect(searchLanguageFor('vite 6 build rollupOptions external')).toBe('all')
    expect(searchLanguageFor('wie wird das Wetter morgen in Hamburg')).toBe('de-DE')
    expect(searchLanguageFor('öffnungszeiten stadtbibliothek münchen')).toBe('de-DE')
  })

  it('web_search nutzt searchLang=auto und laedt mit fetch_top=1 den ersten Treffer direkt mit', async () => {
    const seenUrls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input)
      seenUrls.push(url)
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [
            { title: 'Acme SDK Migration Guide', url: 'https://docs.example.test/acme/v4', content: 'Use initWidget instead of createWidget in v4.' },
            { title: 'Other Result', url: 'https://docs.example.test/other', content: 'Other snippet.' }
          ]
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === 'https://docs.example.test/acme/v4') {
        return new Response('<html><head><title>Acme v4</title></head><body><h1>Migration</h1><p>Replace createWidget() with initWidget({ mode: "fast" }).</p></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' }
        })
      }
      return new Response('Not Found', { status: 404 })
    }))

    const res = await webSearchTool.run(
      { query: 'acme-sdk TS2305 createWidget', fetch_top: 1 },
      mkToolCtx(mkTmp(), WebConfigSchema.parse({}))
    )
    expect(res.ok).toBe(true)
    expect(seenUrls[0]).toContain('language=all')
    expect(seenUrls).toContain('https://docs.example.test/acme/v4')
    expect(res.output).toContain('Acme SDK Migration Guide')
    expect(res.output).toContain('--- Auszug [1]:')
    expect(res.output).toContain('Replace createWidget() with initWidget')
  })

  it('bereinigt lokale Pfade, erkennt Paketversionen und baut Fehler-Suchanfragen gezielt', () => {
    const dir = mkTmp()
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'demo-app',
      dependencies: { 'acme-sdk': '^4.2.1' }
    }))

    const clean = sanitizeErrorForSearch(`C:\\Users\\demo\\proj\\src\\app.ts(42,10): error TS2305: Module '"acme-sdk"' has no exported member 'createWidget'.`)
    expect(clean).not.toContain('C:\\Users\\demo')
    expect(clean).toContain('TS2305')
    expect(clean).toContain('acme-sdk')

    expect(detectPackageVersionHint(dir, `Module '"acme-sdk"' has no exported member`)).toBe('acme-sdk 4')

    // 1. roter API-Fehler -> Query erzeugt
    const qApi = buildErrorSearchQuery(`src/app.ts(12,5): error TS2305: Module '"acme-sdk"' has no exported member 'createWidget'.`, dir, false)
    expect(qApi).not.toBeNull()
    expect(qApi).toContain('acme-sdk 4')

    // Einfacher Logik-/Assertion-Fehler -> KEINE Web-Suche
    expect(buildErrorSearchQuery('AssertionError: expected 2 to be 3', dir, false)).toBeNull()
    expect(buildErrorSearchQuery('AssertionError: expected 2 to be 3', dir, true)).toBeNull()

    // Generischer Build-Fehler: beim 1. Mal noch lokal, beim 2. Mal in Folge -> Web-Suche
    expect(buildErrorSearchQuery('linker failed with exit code 1: undefined reference to fooBar', dir, false)).not.toBeNull()
    expect(buildErrorSearchQuery('Error: custom bundler pipeline crashed during transform step', dir, false)).toBeNull()
    expect(buildErrorSearchQuery('Error: custom bundler pipeline crashed during transform step', dir, true)).not.toBeNull()
  })

  it('runErrorWebAssist dedupliziert Anfragen und verschluckt Netzwerkfehler leise', async () => {
    const dir = mkTmp()
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      results: [
        { title: 'Fix TS2305', url: 'https://docs.example.test/fix', content: 'Import initWidget from acme-sdk/core.' }
      ]
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const queried = new Set<string>()
    const web = WebConfigSchema.parse({})
    const out = `src/index.ts(3,10): error TS2305: Module '"acme-sdk"' has no exported member 'createWidget'.`

    const first = await runErrorWebAssist({ verifyOutput: out, cwd: dir, repeated: false, web, alreadyQueried: queried })
    expect(first).not.toBeNull()
    expect(first!.text).toContain(HARNESS_WEB_ASSIST_PREFIX)
    expect(first!.text).toContain('Import initWidget from acme-sdk/core.')

    // Zweiter identischer Fehler im selben Lauf -> kein weiterer HTTP-Aufruf
    const second = await runErrorWebAssist({ verifyOutput: out, cwd: dir, repeated: true, web, alreadyQueried: queried })
    expect(second).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Netzwerkfehler -> null, kein Throw
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const failed = await runErrorWebAssist({
      verifyOutput: `ModuleNotFoundError: No module named 'novalib_xyz'`,
      cwd: dir,
      repeated: false,
      web,
      alreadyQueried: new Set<string>()
    })
    expect(failed).toBeNull()
  })

  it('researchContextHint stoesst nur bei externen Bibliotheken/Versionen/Dokus an, nie bei lokalem Refactoring', () => {
    const dir = mkTmp()
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'acme-sdk': '^4.2.1' } }))

    const hintLib = researchContextHint('Wie migriere ich acme-sdk auf die neueste API laut Doku?', dir)
    expect(hintLib).toContain('web_search')
    expect(hintLib).toContain('fetch_top')

    expect(researchContextHint('Benenne die Variable foo in bar um', dir)).toBe('')
    expect(researchContextHint('hallo', dir)).toBe('')
  })

  it('Agent speist bei rotem verify (API-Fehler) Web-Hinweis in die naechste Runde ein', async () => {
    const dir = mkTmp()
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { 'acme-sdk': '^4.2.1' } }))
    writeFileSync(join(dir, 'verify-fail.cjs'), `console.error("src/app.ts(1,1): error TS2305: Module '\\"acme-sdk\\"' has no exported member 'createWidget'."); process.exit(1);\n`)

    const searchCalls: string[] = []
    const origFetch = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/search?')) {
        searchCalls.push(url)
        return new Response(JSON.stringify({
          results: [
            { title: 'Acme SDK v4 API', url: 'https://docs.example.test/acme-v4', content: 'createWidget was renamed to initWidget in 4.0.' }
          ]
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return origFetch(input, init)
    }))

    mockSrv = await startMockServer([
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'Ich habe den Web-Hinweis gesehen: initWidget statt createWidget.' }
    ])

    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w51-assist',
      sessionId: 's-w51-assist',
      cwd: dir,
      mode: 'auto',
      messages: [],
      userInput: 'Prüfe den Build und sag mir, warum createWidget fehlt.',
      maxToolRounds: 6,
      commandTimeoutSec: 10,
      maxOutputLines: 120,
      compressThresholdPct: 40,
      verifyCommand: 'node verify-fail.cjs',
      web: WebConfigSchema.parse({ autoErrorResearch: true }),
      autoVerify: false,
      model: { baseUrl: mockSrv.url, apiKey: 'local', model: 'mock-model', contextWindow: 32000, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))

    const vr = events.find((e) => e.type === 'verify_result')
    expect(vr && vr.type === 'verify_result' ? { ok: vr.ok, neutral: vr.neutral, out: vr.output.slice(0, 120) } : null).toMatchObject({ ok: false })
    expect(searchCalls.length).toBe(1)
    expect(mockSrv.requests.length).toBeGreaterThanOrEqual(2)
    // Welle 20 KV-Cache: reine [Harness]-Nachrichten nach einem Tool-Ergebnis werden an die tool-Nachricht gefaltet
    const secondToolText = ((mockSrv.requests[1].body.messages ?? []) as Array<{ role: string; content: string }>)
      .filter((m) => m.role === 'tool' && typeof m.content === 'string')
      .map((m) => m.content)
      .join('\n---\n')
    expect(secondToolText).toContain(HARNESS_WEB_ASSIST_PREFIX)
    expect(secondToolText).toContain('renamed to initWidget')
  })

  it('allowSearchNoAsk=true erlaubt web_search im manual-Modus ohne Rueckfrage', async () => {
    const dir = mkTmp()
    const origFetch = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/search?')) {
        return new Response(JSON.stringify({
          results: [{ title: 'Result', url: 'https://docs.example.test/r', content: 'Snippet' }]
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return origFetch(input, init)
    }))

    mockSrv = await startMockServer([
      { toolCalls: [{ name: 'web_search', arguments: { query: 'acme-sdk initWidget' } }] },
      { content: 'Fertig gesucht.' }
    ])

    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w51-noask',
      sessionId: 's-w51-noask',
      cwd: dir,
      mode: 'manual',
      messages: [],
      userInput: 'Suche kurz nach acme-sdk initWidget',
      maxToolRounds: 4,
      commandTimeoutSec: 10,
      maxOutputLines: 120,
      compressThresholdPct: 40,
      verifyCommand: undefined,
      web: WebConfigSchema.parse({ allowSearchNoAsk: true, autoErrorResearch: false }),
      autoVerify: false,
      model: { baseUrl: mockSrv.url, apiKey: 'local', model: 'mock-model', contextWindow: 32000, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => events.push(e))

    expect(events.some((e) => e.type === 'permission_request')).toBe(false)
    expect(events.some((e) => e.type === 'tool_result' && e.name === 'web_search' && e.ok)).toBe(true)
  })
})
