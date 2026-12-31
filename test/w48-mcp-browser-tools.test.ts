// Welle 48: MCP-Client & Bridge (stdio + Streamable HTTP/SSE), Headless-Browser-Check, Symbol-Lesen & Git-Diff in read_file,
// Risiko-Bewusstsein im Prüfer-Auslöser sowie Härtung für <titel>-Kurzantworten.
// Ausschließlich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpManager } from '@core/mcp/manager'
import { ALL_TOOLS, dispatchTool, callKind, getTool, toOpenAiTools } from '@core/tools/registry'
import { formatBrowserCheck, type BrowserCheckApi } from '@core/tools/browser_check'
import { findSymbolRange } from '@core/context/symbol-range'
import { gitWorkingTreeNote, readGitDiff } from '@core/git/working-tree'
import { autoTriggerDue, isNonCodeFile } from '../src/main/pruefer-flow'
import { ForgeAgent } from '@core/index'
import { startMockServer, type MockServer } from './mock-server'
import type { McpServerConfig, RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
let httpSrv: Server | undefined
let llmSrv: MockServer | undefined

function makeCtx(extra: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd,
    commandTimeoutSec: 15,
    maxOutputLines: 200,
    verifyCommand: null,
    signal: new AbortController().signal,
    readCache: new Map(),
    ...extra
  }
}

/** Erfundener lokaler stdio-MCP-Server (Node-Skript), versteht JSON-RPC über Newline-JSON. */
const FAKE_STDIO_MCP = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, terminal: false });
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\\n'); }
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  if (req.id === undefined) return;
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'orion-stdio', version: '1.2.0' }, capabilities: { tools: {}, resources: {} } } });
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: [
      { name: 'calc_orbit', description: 'Berechnet fiktive Umlaufbahn', inputSchema: { type: 'object', properties: { planet: { type: 'string' }, altitudeKm: { type: 'number' } }, required: ['planet'] } }
    ] } });
  } else if (req.method === 'resources/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { resources: [
      { uri: 'orion://katalog/sterne', name: 'Sternenkatalog', mimeType: 'text/plain' }
    ] } });
  } else if (req.method === 'tools/call') {
    const p = req.params?.arguments || {};
    if (p.planet === 'fehler') {
      send({ jsonrpc: '2.0', id: req.id, result: { isError: true, content: [{ type: 'text', text: 'Unbekannter Himmelskörper' }] } });
    } else {
      send({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'Orbit um ' + p.planet + ': ' + (p.altitudeKm ?? 400) + ' km stabil' }] } });
    }
  } else if (req.method === 'resources/read') {
    send({ jsonrpc: '2.0', id: req.id, result: { contents: [{ uri: req.params?.uri, text: 'Sirius, Vega, Rigel' }] } });
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } });
  }
});
`

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w43-'))
})

afterEach(async () => {
  await llmSrv?.close()
  llmSrv = undefined
  if (httpSrv) {
    await new Promise<void>((r) => httpSrv!.close(() => r()))
    httpSrv = undefined
  }
  await rm(cwd, { recursive: true, force: true })
})

describe('Welle 48: MCP-Client, Bridge & Modus-Schutz', () => {
  it('verbindet per stdio, listet Tools/Ressourcen, ruft Tool automatisch über Servernamen auf und liest Ressourcen', async () => {
    const script = join(cwd, 'fake-mcp.cjs')
    await writeFile(script, FAKE_STDIO_MCP, 'utf8')
    const cfg: McpServerConfig = {
      id: 'orion',
      name: 'Orion-Labor',
      enabled: true,
      transport: 'stdio',
      command: process.execPath,
      args: [script]
    }
    const mgr = new McpManager()
    mgr.configure({ enabled: true, servers: [cfg] })
    try {
      const summary = await mgr.promptSummary(cwd)
      expect(summary).toContain('Orion-Labor')
      expect(summary).toContain('calc_orbit')

      const ctx = makeCtx({ mcp: mgr })
      const listed = await dispatchTool('mcp', { action: 'list' }, ctx)
      expect(listed.ok).toBe(true)
      expect(listed.output).toContain('calc_orbit(planet*, altitudeKm)')
      expect(listed.output).toContain('orion://katalog/sterne')

      // Ohne server-Angabe findet McpManager den eindeutigen Server anhand des Toolnamens
      const called = await dispatchTool('mcp', { action: 'call', tool: 'calc_orbit', arguments: { planet: 'Kepler-22b', altitudeKm: 550 } }, ctx)
      expect(called.ok).toBe(true)
      expect(called.output).toContain('Orbit um Kepler-22b: 550 km stabil')

      const errCall = await dispatchTool('mcp', { action: 'call', server: 'orion', tool: 'calc_orbit', arguments: { planet: 'fehler' } }, ctx)
      expect(errCall.ok).toBe(false)
      expect(errCall.output).toContain('Unbekannter Himmelskörper')

      const res = await dispatchTool('mcp', { action: 'read_resource', uri: 'orion://katalog/sterne' }, ctx)
      expect(res.ok).toBe(true)
      expect(res.output).toContain('Sirius, Vega, Rigel')
    } finally {
      await mgr.stopAll()
    }
  })

  it('unterstützt Streamable-HTTP-MCP mit Mcp-Session-Id und text/event-stream (SSE)', async () => {
    let seenSession = ''
    httpSrv = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c.toString('utf8')))
      req.on('end', () => {
        if (req.method === 'DELETE') {
          res.writeHead(200).end()
          return
        }
        const msg = JSON.parse(body || '{}')
        if (msg.id === undefined) {
          res.writeHead(202).end()
          return
        }
        if (msg.method === 'initialize') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-nebula-42' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'nebula-http', version: '2.0' }, capabilities: { tools: {} } } }))
          return
        }
        seenSession = String(req.headers['mcp-session-id'] ?? '')
        if (msg.method === 'tools/list') {
          // Antwort als Server-Sent Events (SSE)
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'ping_nebula', description: 'Prüft Sektor' }] } })}\n\n`)
          return
        }
        if (msg.method === 'resources/list') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { resources: [] } }))
          return
        }
        if (msg.method === 'tools/call') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `Sektor aktiv (${seenSession})` }] } }))
          return
        }
        res.writeHead(404).end()
      })
    })
    await new Promise<void>((r) => httpSrv!.listen(0, '127.0.0.1', () => r()))
    const addr = httpSrv.address() as { port: number }
    const cfg: McpServerConfig = {
      id: 'nebula',
      name: 'Nebula-HTTP',
      enabled: true,
      transport: 'http',
      url: `http://127.0.0.1:${addr.port}/mcp`,
      readOnly: true
    }

    const st = await McpManager.testServer(cfg, cwd)
    expect(st.ok).toBe(true)
    expect(st.tools.map((t) => t.name)).toEqual(['ping_nebula'])

    const mgr = new McpManager()
    mgr.configure({ enabled: true, servers: [cfg] })
    try {
      expect(mgr.isReadOnlyCall({ action: 'call', server: 'nebula', tool: 'ping_nebula' })).toBe(true)
      const out = await mgr.call(cwd, 'nebula', 'ping_nebula', {})
      expect(out.ok).toBe(true)
      expect(out.output).toContain('sess-nebula-42')
    } finally {
      await mgr.stopAll()
    }
  })

  it('erlaubt im Plan-Modus list/read_resource, blockiert normales call, lässt aber readOnly-Server zu', async () => {
    const script = join(cwd, 'fake-mcp.cjs')
    await writeFile(script, FAKE_STDIO_MCP, 'utf8')
    const mgr = new McpManager()
    mgr.configure({
      enabled: true,
      servers: [
        { id: 'write-srv', name: 'SchreibServer', enabled: true, transport: 'stdio', command: process.execPath, args: [script], readOnly: false },
        { id: 'ro-srv', name: 'LeseServer', enabled: true, transport: 'stdio', command: process.execPath, args: [script], readOnly: true }
      ]
    })
    llmSrv = await startMockServer([
      {
        toolCalls: [
          { name: 'mcp', arguments: { action: 'call', server: 'write-srv', tool: 'calc_orbit', arguments: { planet: 'Mars' } } },
          { name: 'mcp', arguments: { action: 'call', server: 'ro-srv', tool: 'calc_orbit', arguments: { planet: 'Venus' } } }
        ]
      },
      { content: 'Plan fertig.' }
    ])
    const events: RunEvent[] = []
    try {
      const opts: RunOptions = {
        runId: 'r-mcp-plan',
        sessionId: 's-mcp-plan',
        cwd,
        mode: 'plan',
        messages: [],
        userInput: 'Prüfe die Umlaufbahn im Plan-Modus.',
        maxToolRounds: 4,
        commandTimeoutSec: 10,
        maxOutputLines: 120,
        verifyCommand: 'node -e "0"',
        mcp: mgr,
        model: { baseUrl: llmSrv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, maxTokens: 512 }
      }
      await new ForgeAgent().startRun(opts, (e) => events.push(e))
      const results = events.filter((e): e is Extract<RunEvent, { type: 'tool_result' }> => e.type === 'tool_result')
      expect(results).toHaveLength(2)
      expect(results[0]!.ok).toBe(false)
      expect(results[0]!.output).toContain('Gesperrt: Dieser Auftrag darf nur lesen (Modus plan)')
      expect(results[1]!.ok).toBe(true)
      expect(results[1]!.output).toContain('Orbit um Venus')
    } finally {
      await mgr.stopAll()
    }
  })
})

describe('Welle 48: Headless-Browser-Werkzeug (browser_check)', () => {
  it('blockiert fremde file://-URLs, löst Projekt-HTML sicher auf, meldet Fehler/0px-Canvas und stuft eval als exec ein', async () => {
    const def = getTool('browser_check')!
    expect(callKind(def, { url: 'http://localhost:5173' })).toBe('read')
    expect(callKind(def, { url: 'http://localhost:5173', eval: 'window.appReady' })).toBe('exec')

    await writeFile(join(cwd, 'index.html'), '<!doctype html><title>Demo</title><canvas></canvas>', 'utf8')
    let capturedTarget = ''
    const mockBrowser: BrowserCheckApi = async (req) => {
      capturedTarget = req.targetUrl
      return {
        ok: true,
        title: 'Sternwarte UI',
        consoleErrors: ['[Konsole:12] ReferenceError: renderSky is not defined'],
        consoleWarnings: [],
        networkFailures: ['HTTP 404 GET http://localhost:5173/assets/sky.png'],
        bodyRect: { width: 1280, height: 720 },
        visibleText: 'Sternwarte bereit',
        canvases: { count: 1, zeroSized: 1 },
        selectorInfo: { found: true, count: 1, visible: true, rect: '400×300', text: 'Hauptpanel' },
        screenshotPath: '.forge/tmp/browser-demo.png'
      }
    }
    const ctx = makeCtx({ browserCheck: mockBrowser })

    // file:// direkt in url ist verboten (um Ausbruch aus dem Projektordner zu verhindern)
    const blocked = await dispatchTool('browser_check', { url: 'file:///C:/Windows/win.ini' }, ctx)
    expect(blocked.ok).toBe(false)
    expect(blocked.output).toContain('Nur http:// oder https://')

    // Lokale Projektdatei über path wird sauber über resolveInCwd geprüft
    const checked = await dispatchTool('browser_check', { path: 'index.html', selector: '#main', screenshot: true }, ctx)
    expect(checked.ok).toBe(true)
    expect(capturedTarget.startsWith('file://')).toBe(true)
    expect(checked.output).toContain('WARNUNG (1 Konsolenfehler)')
    expect(checked.output).toContain('1 mit 0px!')
    expect(checked.output).toContain('ReferenceError: renderSky')
    expect(checked.output).toContain('HTTP 404 GET')
    expect(checked.output).toContain('.forge/tmp/browser-demo.png')

    const red = formatBrowserCheck('http://localhost:9999', {
      ok: false,
      loadError: 'ERR_CONNECTION_REFUSED (-102)',
      title: '',
      consoleErrors: [],
      consoleWarnings: [],
      networkFailures: [],
      visibleText: ''
    })
    expect(red.ok).toBe(false)
    expect(red.output).toContain('BROWSER ROT')
  })

  it('hält die gesamte serialisierte Werkzeugliste unter dem Token-Budget von 17200 Zeichen (Welle 85: +250 für Gedächtnis-Suche und remember)', () => {
    const size = JSON.stringify(toOpenAiTools(ALL_TOOLS)).length
    expect(size).toBeLessThanOrEqual(17200)
  })
})

describe('Welle 48: Symbol-Lesen & Git-Diff in read_file', () => {
  it('liest exakte Funktions- und Methodengrenzen in TypeScript, Python und C++ per symbol', async () => {
    const tsCode = [
      'export interface Sensor {',
      '  id: string',
      '}',
      '',
      'export class Telemetrie {',
      '  private faktor = 2',
      '',
      '  berechnePegel(wert: number): number {',
      '    const roh = wert * this.faktor',
      '    if (roh > 100) {',
      '      return 100',
      '    }',
      '    return roh',
      '  }',
      '',
      '  reset(): void {',
      '    this.faktor = 1',
      '  }',
      '}'
    ].join('\n')
    await writeFile(join(cwd, 'telemetrie.ts'), tsCode, 'utf8')

    const pyCode = [
      'def hilfe():',
      '    return 1',
      '',
      'def analysiere_spektrum(werte):',
      '    """Mehrzeiliger Docstring',
      '    ohne falsches Blockende"""',
      '    summe = 0',
      '    for w in werte:',
      '        summe += w',
      '',
      '    return summe',
      '',
      'def danach():',
      '    return 2'
    ].join('\n')
    await writeFile(join(cwd, 'spektrum.py'), pyCode, 'utf8')

    const ctx = makeCtx()
    const tsRead = await dispatchTool('read_file', { path: 'telemetrie.ts', symbol: 'Telemetrie.berechnePegel' }, ctx)
    expect(tsRead.ok).toBe(true)
    expect(tsRead.output).toContain('Zeilen 8-14 von 19')
    expect(tsRead.output).toContain('berechnePegel(wert: number)')
    expect(tsRead.output).not.toContain('reset(): void')

    const pyRead = await dispatchTool('read_file', { path: 'spektrum.py', symbol: 'analysiere_spektrum' }, ctx)
    expect(pyRead.ok).toBe(true)
    expect(pyRead.output).toContain('Zeilen 4-11 von 14')
    expect(pyRead.output).toContain('return summe')
    expect(pyRead.output).not.toContain('def danach')

    const missing = await dispatchTool('read_file', { path: 'telemetrie.ts', symbol: 'gibtsNicht' }, ctx)
    expect(missing.ok).toBe(false)
    expect(missing.output).toContain('Verfügbare Deklarationen')

    // C++ Klammer-Scanner ignoriert geschweifte Klammern in Strings/Kommentaren
    const cppLines = [
      'int vorab() { return 0; }',
      'int rechneWelle(int x) {',
      '  const char* s = "} kein Ende {";',
      '  // } ebenfalls kein Ende',
      '  return x + 7;',
      '}',
      'int nachher() { return 1; }'
    ]
    const cppRange = findSymbolRange(cppLines, 'rechneWelle', 'c')
    expect(cppRange).toEqual({ kind: 'found', span: { start: 2, end: 6, signature: 'int rechneWelle(int x) {' } })
  })

  it('liefert uncommitteten Arbeitsbaum-Überblick und git_diff ohne Shell-Aufruf', async () => {
    execFileSync('git', ['init'], { cwd, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd, stdio: 'ignore' })
    await mkdir(join(cwd, 'src'), { recursive: true })
    await writeFile(join(cwd, 'src/antrieb.ts'), 'export const schub = 10\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd, stdio: 'ignore' })

    // Sauberer Baum -> leerer Hinweis (0 Tokens Verschwendung)
    expect(await gitWorkingTreeNote(cwd)).toBe('')

    // Änderung + neue unversionierte Datei
    await writeFile(join(cwd, 'src/antrieb.ts'), 'export const schub = 42\n', 'utf8')
    await writeFile(join(cwd, 'src/sensor.ts'), 'export const aktiv = true\n', 'utf8')

    const note = await gitWorkingTreeNote(cwd)
    expect(note).toContain('src/antrieb.ts')
    expect(note).toContain('src/sensor.ts (?)')

    const diffSingle = await dispatchTool('read_file', { path: 'src/antrieb.ts', git_diff: true }, makeCtx())
    expect(diffSingle.ok).toBe(true)
    expect(diffSingle.output).toContain('-export const schub = 10')
    expect(diffSingle.output).toContain('+export const schub = 42')

    const diffNew = await readGitDiff(cwd, 'src/sensor.ts')
    expect(diffNew.ok).toBe(true)
    expect(diffNew.output).toContain('unversioniert')
    expect(diffNew.output).toContain('+export const aktiv = true')
  })
})

describe('Welle 48: Risiko-basierter Prüfer-Auslöser & <titel>-Härtung', () => {
  it('unterscheidet Doku/Stil von echtem Code und sichert Projekte ohne Prüfbefehl schon ab 1 Code-Datei ab', () => {
    expect(isNonCodeFile('README.md')).toBe(true)
    expect(isNonCodeFile('styles/app.css')).toBe(true)
    expect(isNonCodeFile('STAND.md')).toBe(true)
    expect(isNonCodeFile('src/kern.ts')).toBe(false)

    // 4 reine Markdown-/CSS-Dateien ohne Etappen -> KEIN Blind-Tester-Lauf nötig
    expect(
      autoTriggerDue({
        status: 'success',
        verifyGreen: true,
        mode: 'auto',
        stages: 0,
        files: 4,
        changedFiles: ['README.md', 'STAND.md', 'NEUIGKEITEN.json', 'src/theme.css']
      })
    ).toBe(false)

    // 1 geänderte Code-Datei MIT echtem Prüfbefehl -> kein Auto-Prüfer (kleine Änderung durch Tests gedeckt)
    expect(
      autoTriggerDue({
        status: 'success',
        verifyGreen: true,
        mode: 'auto',
        stages: 0,
        files: 1,
        changedFiles: ['src/rechner.ts'],
        verifyNeutral: false,
        hasPrueferTests: false
      })
    ).toBe(false)

    // 1 geänderte Code-Datei OHNE Prüfbefehl (VERIFY NEUTRAL) und ohne Prüftests -> Risiko hoch, Auto-Prüfer greift!
    expect(
      autoTriggerDue({
        status: 'success',
        verifyGreen: true,
        mode: 'auto',
        stages: 0,
        files: 1,
        changedFiles: ['src/rechner.ts'],
        verifyNeutral: true,
        hasPrueferTests: false
      })
    ).toBe(true)

    // Im Profil „schnell“ bleibt Auto-Prüfer immer aus
    expect(
      autoTriggerDue({
        status: 'success',
        verifyGreen: true,
        mode: 'auto',
        stages: 0,
        files: 1,
        changedFiles: ['src/rechner.ts'],
        verifyNeutral: true,
        hasPrueferTests: false,
        profile: 'schnell'
      })
    ).toBe(false)
  })

  // Welle 85: Forge deutet „Hallo!“ nicht mehr als Gruß. Für jede Nachricht gilt dasselbe: ein Neuversuch ohne Nachdenken; ist auch der nur
  // der Titel, wird der Titeltext zur Antwort (kein Kreisen, kein leeres Ende).
  it('Antwort nur aus <titel>…</titel>: ein Neuversuch, danach gilt der Titeltext als Antwort', async () => {
    llmSrv = await startMockServer([{ content: '<titel>Kurzer Gruß</titel>' }, { content: '<titel>Kurzer Gruß</titel>' }])
    const events: RunEvent[] = []
    await new ForgeAgent().startRun(
      {
        runId: 'r-title-only',
        sessionId: 's-title-only',
        cwd,
        mode: 'auto',
        messages: [],
        userInput: 'Hallo!',
        maxToolRounds: 3,
        commandTimeoutSec: 10,
        maxOutputLines: 120,
        verifyCommand: 'node -e "0"',
        modelTitle: true,
        model: { baseUrl: llmSrv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, maxTokens: 512 }
      },
      (e) => events.push(e)
    )
    expect(llmSrv.requests).toHaveLength(2)
    const done = events.find((e): e is Extract<RunEvent, { type: 'done' }> => e.type === 'done')
    expect(done?.status).toBe('success')
    expect(done?.finalMessage).toBe('Kurzer Gruß')
  })
})
