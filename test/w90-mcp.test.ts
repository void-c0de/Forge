// Welle 90 (Schritt 19): MCP - ganzes Schema auf Abruf, tote Server bremsen nicht.
//   (1) Liste ohne Schema, mit server und tool das ganze Schema; (2) scheitert ein Aufruf, haengt das Schema an der Fehlermeldung;
//   (3) Uebersicht: alle Server gleichzeitig, hoechstens 3 s, Fehlschlaege 5 Minuten gemerkt; (4) Uebersicht nur bei Aenderung.
// Nur erfundene Schein-Server (Node-Skripte, enden mit dem Elternprozess), kein Modell, kein Netz.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpManager, MCP_FAIL_MEMO_MS, MCP_SUMMARY_WAIT_MS } from '@core/mcp/manager'
import { dispatchTool } from '@core/tools/registry'
import { ForgeAgent } from '@core/agent'
import { startMockServer, type MockServer } from './mock-server'
import type { ChatMessage, McpServerConfig, RunEvent, RunOptions, ToolContext } from '@core/types'

let cwd: string
let mgr: McpManager | undefined

/** Erfundenes Schema mit rund `zeichen` Zeichen (als JSON in einer Zeile). */
function schema(zeichen: number): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (let i = 0; JSON.stringify(properties).length < zeichen; i++) {
    properties[`feld_${i}`] = { type: i % 2 ? 'string' : 'number', description: `Erfundenes Feld Nummer ${i} mit „Anführung“, Komma, und {Klammern}` }
  }
  return { type: 'object', properties, required: ['feld_0'] }
}
const KLEIN = schema(2000)
const RIESIG = schema(20_000)

/** Schein-Server: antwortet auf alles; tools/call scheitert, wenn feld_0 fehlt. Endet, sobald die Eingabe schliesst. */
const SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin, terminal: false });
process.stdin.on('end', () => process.exit(0));
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const tools = JSON.parse(process.argv[2]);
rl.on('line', (line) => {
  let req; try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return;
  if (req.method === 'initialize') send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'schein', version: '1.0.0' }, capabilities: { tools: {} } } });
  else if (req.method === 'tools/list') send({ jsonrpc: '2.0', id: req.id, result: { tools } });
  else if (req.method === 'resources/list') send({ jsonrpc: '2.0', id: req.id, result: { resources: [] } });
  else if (req.method === 'tools/call') {
    const a = (req.params && req.params.arguments) || {};
    if (a.feld_0 === undefined) send({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'Invalid params: feld_0 fehlt' } });
    else send({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'gebucht ' + a.feld_0 }] } });
  } else send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } });
});
`
/** Schein-Server, der nie antwortet (liest nur). */
const STUMM = `process.stdin.on('end', () => process.exit(0)); process.stdin.resume();`

const TOOLS = [
  { name: 'buche_termin', description: `Bucht einen erfundenen Termin. ${'Lange Beschreibung. '.repeat(20)}ENDE-BESCHREIBUNG`, inputSchema: KLEIN },
  { name: 'riesen_formular', description: 'Füllt ein erfundenes Formular', inputSchema: RIESIG },
  { name: 'ohne_schema', description: 'Braucht nichts' }
]

function server(id: string, quelle = SERVER, extra: Partial<McpServerConfig> = {}): McpServerConfig {
  const script = join(cwd, `${id}.cjs`)
  writeFileSync(script, quelle, 'utf8')
  return { id, name: `Schein ${id}`, enabled: true, transport: 'stdio', command: process.execPath, args: [script, JSON.stringify(TOOLS)], ...extra }
}
const ctx = (): ToolContext => ({ cwd, commandTimeoutSec: 15, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), mcp: mgr })
/** Das JSON hinter „Schema“ in einer Ausgabe (bis zum Ende bzw. zur naechsten Leerzeile). */
const schemaAus = (text: string): unknown => JSON.parse(text.slice(text.indexOf('\n', text.indexOf('Schema')) + 1).split('\n\n')[0]!)

beforeEach(() => {
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w90-mcp-')))
})
afterEach(async () => {
  await mgr?.stopAll()
  mgr = undefined
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('(1) Liste ohne Schema, ganzes Schema auf Abruf', () => {
  beforeEach(async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('kalender')] })
  })
  it('die Liste nennt je Werkzeug eine Zeile, kein abgeschnittenes JSON, und sagt, wie man das Schema bekommt', async () => {
    const r = await dispatchTool('mcp', { action: 'list' }, ctx())
    expect(r.ok).toBe(true)
    const zeilen = r.output.split('\n')
    expect(zeilen.filter((z) => z.startsWith('  - '))).toHaveLength(3)
    expect(zeilen.find((z) => z.includes('buche_termin'))).toMatch(/^ {2}- buche_termin\(feld_0\*, feld_1, .*\): Bucht einen erfundenen Termin\./)
    expect(r.output).not.toContain('Schema: {')
    expect(r.output).not.toContain('"properties"')
    expect(r.output).toContain('action="list" mit server und tool')
    expect(zeilen.find((z) => z.includes('riesen_formular'))).toMatch(/feld_11, \+\d+\): Füllt ein erfundenes Formular$/) // viele Parameter: 12 genannt, Rest gezählt
    expect(r.output.length).toBeLessThan(1200)
  })
  it('Schema mit 2.000 Zeichen kommt als gültiges JSON an (10 von 10)', async () => {
    expect(JSON.stringify(KLEIN).length).toBeGreaterThanOrEqual(2000)
    for (let i = 0; i < 10; i++) {
      const r = await dispatchTool('mcp', { action: 'list', server: 'kalender', tool: 'buche_termin' }, ctx())
      expect(r.ok).toBe(true)
      expect(schemaAus(r.output)).toEqual(KLEIN)
      expect(r.output).toContain('ENDE-BESCHREIBUNG') // die Beschreibung ungekuerzt
    }
    // ohne server: der eine Server, der das Werkzeug anbietet
    expect(schemaAus((await dispatchTool('mcp', { action: 'list', tool: 'buche_termin' }, ctx())).output)).toEqual(KLEIN)
  })
  it('über 12.000 Zeichen liegt das ganze Schema in der Auslagerungsdatei', async () => {
    const r = await dispatchTool('mcp', { action: 'list', server: 'kalender', tool: 'riesen_formular' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output.length).toBeLessThanOrEqual(12_000)
    const rel = /\[Volle Ausgabe \(\d+ Zeilen\): (\S+)/.exec(r.output)?.[1]
    expect(rel).toMatch(/^\.forge\/tmp\/mcp-/)
    const datei = join(cwd, rel!)
    expect(existsSync(datei)).toBe(true)
    const voll = readFileSync(datei, 'utf8')
    expect(JSON.parse(voll.slice(voll.indexOf('\n', voll.indexOf('Schema')) + 1))).toEqual(RIESIG)
    expect(voll.split('\n').length).toBeGreaterThan(100) // zeilenweise: read_file mit Bereich greift
  })
  it('unbekanntes Werkzeug bzw. Werkzeug ohne Schema: klare Antwort', async () => {
    const fehlt = await dispatchTool('mcp', { action: 'list', server: 'kalender', tool: 'gibt_es_nicht' }, ctx())
    expect(fehlt.ok).toBe(false)
    expect(fehlt.output).toContain('buche_termin, riesen_formular, ohne_schema')
    const ohne = await dispatchTool('mcp', { action: 'list', server: 'kalender', tool: 'ohne_schema' }, ctx())
    expect(ohne.ok).toBe(true)
    expect(ohne.output).toContain('kein Schema')
  })
})

describe('(2) scheitert ein Aufruf, hängt das Schema an der Fehlermeldung', () => {
  it('Fehler: Meldung des Servers und dahinter das ganze Schema; Erfolg: unverändert', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('kalender')] })
    const rot = await dispatchTool('mcp', { action: 'call', server: 'kalender', tool: 'buche_termin', arguments: { falsch: 1 } }, ctx())
    expect(rot.ok).toBe(false)
    expect(rot.output.startsWith('MCP-Fehler (Schein kalender/buche_termin): Invalid params: feld_0 fehlt')).toBe(true)
    expect(schemaAus(rot.output)).toEqual(KLEIN)
    const gruen = await dispatchTool('mcp', { action: 'call', server: 'kalender', tool: 'buche_termin', arguments: { feld_0: 7 } }, ctx())
    expect(gruen).toMatchObject({ ok: true, output: 'gebucht 7' })
    const fremd = await dispatchTool('mcp', { action: 'call', server: 'kalender', tool: 'gibt_es_nicht', arguments: {} }, ctx())
    expect(fremd.ok).toBe(false)
    expect(fremd.output).toContain('Werkzeuge dieses Servers: buche_termin, riesen_formular, ohne_schema')
  })
})

describe('(3) Übersicht: gleichzeitig, höchstens 3 s, Fehlschläge gemerkt', () => {
  it('Server ohne Antwort: erste Übersicht höchstens 3 s, zweite sofort, Text bleibt gleich; der gute Server steht trotzdem da', async () => {
    expect(MCP_SUMMARY_WAIT_MS).toBe(3000)
    expect(MCP_FAIL_MEMO_MS).toBe(5 * 60_000)
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('stumm-a', STUMM, { timeoutSec: 30 }), server('kalender'), server('stumm-b', STUMM, { timeoutSec: 30 })] })
    let t0 = Date.now()
    const erste = await mgr.promptSummary(cwd)
    const dauer1 = Date.now() - t0
    expect(dauer1).toBeGreaterThanOrEqual(2900)
    expect(dauer1).toBeLessThan(4500) // zwei stumme Server kosten zusammen 3 s, nicht 2 x 30 s
    expect(erste).toContain('- Schein kalender (server="kalender"): buche_termin, riesen_formular, ohne_schema')
    expect(erste).toContain('- Schein stumm-a (stumm-a): antwortet noch nicht (3 s gewartet')
    expect(erste).toContain('- Schein stumm-b (stumm-b): antwortet noch nicht (3 s gewartet')
    t0 = Date.now()
    const zweite = await mgr.promptSummary(cwd)
    expect(Date.now() - t0).toBeLessThan(300)
    expect(zweite).toBe(erste) // gleicher Text = gleiche Pruefsumme = die Uebersicht geht nicht noch einmal ans Modell (4)
    // nach 5 Minuten wird wieder versucht (Zeit von aussen gegeben, kein Warten im Test)
    t0 = Date.now()
    const spaeter = await mgr.promptSummary(cwd, Date.now() + MCP_FAIL_MEMO_MS + 1, 150)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140)
    expect(spaeter).toContain('stumm-a')
  }, 30_000)
  it('Beenden, während ein zweiter Auftrag auf denselben hängenden Start wartet: kein neuer Prozess bleibt zurück', async () => {
    const starts = join(cwd, 'starts.txt')
    const zaehlt = `require('node:fs').appendFileSync(${JSON.stringify(starts)}, 'x'); ${STUMM}`
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('stumm', zaehlt, { timeoutSec: 30 })] })
    await mgr.promptSummary(cwd, Date.now(), 1500)
    await mgr.promptSummary(cwd, Date.now() + MCP_FAIL_MEMO_MS + 1, 100) // wartet auf denselben Start
    await mgr.stopAll()
    await new Promise((r) => setTimeout(r, 1500))
    expect(readFileSync(starts, 'utf8')).toBe('x')
  }, 30_000)
  it('ein Server, der sich sofort beendet, wird gemerkt; geänderte Einstellungen löschen den Merker', async () => {
    mgr = new McpManager()
    const kaputt = server('kaputt', 'process.exit(3)')
    await mgr.configure({ enabled: true, servers: [kaputt] })
    const erste = await mgr.promptSummary(cwd)
    expect(erste).toContain('Schein kaputt (kaputt): nicht erreichbar')
    writeFileSync(join(cwd, 'kaputt.cjs'), SERVER, 'utf8') // jetzt ginge er - aber der Merker gilt noch
    expect(await mgr.promptSummary(cwd)).toBe(erste)
    // ein ausdruecklicher Aufruf des Modells versucht es trotzdem sofort
    expect((await dispatchTool('mcp', { action: 'list', server: 'kaputt' }, ctx())).output).toContain('buche_termin')
    expect(await mgr.promptSummary(cwd)).toContain('(server="kaputt"): buche_termin')
    // Merker faellt auch mit geaenderten Einstellungen
    writeFileSync(join(cwd, 'kaputt.cjs'), 'process.exit(3)', 'utf8')
    await mgr.stopAll()
    expect(await mgr.promptSummary(cwd)).toContain('nicht erreichbar')
    writeFileSync(join(cwd, 'kaputt.cjs'), SERVER, 'utf8')
    await mgr.configure({ enabled: true, servers: [{ ...kaputt, timeoutSec: 20 }] })
    expect(await mgr.promptSummary(cwd)).toContain('(server="kaputt"): buche_termin')
  })
  it('Aufruf ohne server: ein gemerkter toter Server hält die Suche nicht auf', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('stumm', STUMM, { timeoutSec: 30 }), server('kalender')] })
    await mgr.promptSummary(cwd, Date.now(), 200)
    const t0 = Date.now()
    const r = await dispatchTool('mcp', { action: 'call', tool: 'buche_termin', arguments: { feld_0: 3 } }, ctx())
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(r).toMatchObject({ ok: true, output: 'gebucht 3' })
    const fehlt = await dispatchTool('mcp', { action: 'call', tool: 'gibt_es_nicht', arguments: {} }, ctx())
    expect(fehlt.ok).toBe(false)
    expect(fehlt.output).toContain('stumm') // sagt, welcher Server nicht gefragt wurde
  }, 30_000)
})

describe('(4) Übersicht nur bei Änderung (seit Welle 85 so, hier als Zahl belegt)', () => {
  let srv: MockServer | undefined
  afterEach(async () => { await srv?.close(); srv = undefined })
  it('10 Aufträge ohne Änderung: die Übersicht steht 1-mal im Verlauf - auch mit einem Server, der nicht startet', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('kalender'), server('kaputt', 'process.exit(3)')] })
    srv = await startMockServer(Array.from({ length: 10 }, (_, i) => ({ content: `Antwort ${i}` })))
    const agent = new ForgeAgent()
    const verlauf: ChatMessage[] = []
    for (let i = 0; i < 10; i++) {
      const events: RunEvent[] = []
      const opts: RunOptions = {
        runId: `w90m-${i}`, sessionId: 'w90m', cwd, mode: 'auto', messages: [...verlauf], userInput: `Frage ${i}`,
        maxToolRounds: 5, commandTimeoutSec: 10, maxOutputLines: 100, compressThresholdPct: 90, verifyCommand: undefined,
        stages: false, autoLearn: false, loopGuard: false, mcp: mgr,
        model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 256 }
      }
      await agent.startRun(opts, (e) => events.push(e))
      for (const e of events) if (e.type === 'message') verlauf.push(e.message)
    }
    expect(srv.requests).toHaveLength(10)
    const letzte = (srv.requests[9]!.body.messages as { content: unknown }[]).map((x) => JSON.stringify(x.content))
    expect(letzte.reduce((n, t) => n + t.split('Verfügbare MCP-Server').length - 1, 0)).toBe(1)
    expect(letzte.some((t) => t.includes('Schein kaputt (kaputt): nicht erreichbar'))).toBe(true)
    // jede Anfrage setzt die vorige nur fort (nichts wird vorne geaendert)
    for (let i = 1; i < 10; i++) {
      const vor = srv.requests[i - 1]!.body.messages as unknown[]
      expect(JSON.stringify((srv.requests[i]!.body.messages as unknown[]).slice(0, vor.length)), `Anfrage ${i}`).toBe(JSON.stringify(vor))
    }
  }, 30_000)
})
