// Welle 90 (Gegenprobe Schritte 18 und 19): Grenzfaelle, die die ersten Tests nicht trafen.
//   Skills: die wieder angehaengte Anleitung darf das naechste Kuerzen nicht selbst ausloesen (kleines Fenster).
//   MCP: ein Server, der nur langsam startet, heisst nicht "nicht erreichbar"; Aus- und Einschalten versucht es sofort neu;
//        ein sehr grosses Schema haengt nicht an jeder Fehlermeldung.
// Nur erfundene Testdaten und Schein-Server (Node-Skripte, enden mit dem Elternprozess), Modell = Mock-Server, kein Netz.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSkills, readSkill } from '@core/skills/store'
import { HARNESS_SKILL_PREFIX, skillsWieder } from '@core/skills/wieder'
import { McpManager } from '@core/mcp/manager'
import { dispatchTool } from '@core/tools/registry'
import { ForgeAgent } from '@core/agent'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import type { McpServerConfig, RunEvent, RunOptions, SkillsApi, ToolContext } from '@core/types'

let root: string
let globalDir: string
let cwd: string
let srv: MockServer | undefined
let mgr: McpManager | undefined

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w90-gp-')))
  globalDir = join(root, 'global')
  cwd = join(root, 'projekt')
  mkdirSync(globalDir, { recursive: true })
  mkdirSync(cwd, { recursive: true })
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await mgr?.stopAll()
  mgr = undefined
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('Skills: wieder angehängte Anleitung und kleines Fenster', () => {
  const api = (): SkillsApi => ({ list: (c) => listSkills(globalDir, c), read: (name, c, max) => readSkill(name, globalDir, c, max) })
  function skill(name: string, md: string): void {
    mkdirSync(join(globalDir, name), { recursive: true })
    writeFileSync(join(globalDir, name, 'SKILL.md'), md, 'utf8')
  }
  const lang = (name: string): string => `name: ${name}\ndescription: lang\n\n${`MARKE-${name} ${'x'.repeat(70)}\n`.repeat(140)}`

  it('skillsWieder hält eine kleinere Grenze ein; reicht es für keine Anleitung, bleibt die Zeile mit den Namen', () => {
    const geladen = new Map([['eins', `# Skill: eins\n\n${'a'.repeat(9000)}`], ['zwei', `# Skill: zwei\n\n${'b'.repeat(9000)}`]])
    for (const grenze of [12_000, 7000, 3000, 1500, 900]) {
      const text = skillsWieder(geladen, [], grenze)
      expect(text.length, String(grenze)).toBeLessThanOrEqual(grenze)
      expect(text, String(grenze)).toContain('# Skill: zwei') // zuletzt geladen zuerst bedient
      expect(text, String(grenze)).toContain('eins') // die andere mindestens mit Namen
    }
    for (const grenze of [300, 0, -50]) {
      const text = skillsWieder(geladen, [], grenze)
      expect(text.startsWith(HARNESS_SKILL_PREFIX)).toBe(true)
      expect(text).toContain('bei Bedarf mit use_skill erneut laden: eins, zwei')
      expect(text.length).toBeLessThan(250)
    }
    expect(skillsWieder(geladen, [])).toBe(skillsWieder(geladen, [], 12_000)) // ohne Angabe wie bisher
    expect(skillsWieder(geladen, [], 50_000).length).toBeLessThanOrEqual(12_000)
  })

  it('kleines Fenster, zwei lange Anleitungen, 30 kleine Schritte: die Anleitung löst nicht selbst das nächste Kürzen aus', async () => {
    for (const name of ['eins', 'zwei']) skill(name, lang(name))
    writeFileSync(join(cwd, 'klein.txt'), 'eine Zeile\n', 'utf8')
    const lade = (name: string): MockTurn => ({ toolCalls: [{ name: 'use_skill', arguments: { name } }] })
    const lese: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'klein.txt' } }] }
    // Fenster 98.304, Schwelle 8 % (rund 7.900 Token), Systemprompt und Werkzeugliste rund 5.600: Platz fuer rund 2.300 Token.
    // Zwei Anleitungen mit zusammen 12.000 Zeichen (rund 3.400 Token) passen dort nicht hinein.
    srv = await startMockServer([lade('eins'), lade('zwei'), ...Array.from({ length: 30 }, () => lese), { content: '## Fertig' }, { content: '## Fertig' }, { content: '## Fertig' }])
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'w90gp-1', sessionId: 'w90gp-1', cwd, mode: 'auto', messages: [], userInput: 'Fülle das Formular aus.',
      maxToolRounds: 40, commandTimeoutSec: 10, maxOutputLines: 400, compressThresholdPct: 8,
      stages: false, autoLearn: false, loopGuard: false, skills: api(),
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 98304, temperature: 0, maxTokens: 512 }
    }
    await new ForgeAgent().startRun(opts, (e) => events.push(e))
    expect((events.find((e) => e.type === 'done') as { status: string } | undefined)?.status).toBe('success')
    const art = events.flatMap((e) => (e.type === 'compressed' ? [e.method] : []))
    expect(art.length).toBeGreaterThanOrEqual(1)
    expect(art.length, art.join(',')).toBeLessThanOrEqual(4) // vorher 12-mal in 33 Runden (jede dritte Runde neu eingelesen)
    const letzte = (srv.requests[srv.requests.length - 1]!.body.messages as { content: string }[]).map((x) => String(x.content))
    const wieder = letzte.filter((t) => t.includes(HARNESS_SKILL_PREFIX))
    expect(wieder).toHaveLength(1)
    expect(wieder[0]).toContain('zwei') // beide Skills sind genannt (ganz, gekappt oder mit Namen)
    expect(wieder[0]).toContain('eins')
  }, 60_000)
})

describe('MCP: langsamer Start, Aus- und Einschalten, großes Schema am Fehler', () => {
  /** Schein-Server; argv[2] = Werkzeuge, argv[3] = Wartezeit vor der ersten Antwort in ms. tools/call scheitert immer (isError). */
  const SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin, terminal: false });
process.stdin.on('end', () => process.exit(0));
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const tools = JSON.parse(process.argv[2]);
const warte = Number(process.argv[3] || 0);
rl.on('line', (line) => {
  let req; try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return;
  if (req.method === 'initialize') setTimeout(() => send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'schein', version: '1.0.0' }, capabilities: { tools: {} } } }), warte);
  else if (req.method === 'tools/list') send({ jsonrpc: '2.0', id: req.id, result: { tools } });
  else if (req.method === 'resources/list') send({ jsonrpc: '2.0', id: req.id, result: { resources: [] } });
  else if (req.method === 'tools/call') send({ jsonrpc: '2.0', id: req.id, result: { isError: true, content: [{ type: 'text', text: 'Element nicht gefunden' }] } });
  else send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } });
});
`
  function schema(zeichen: number): Record<string, unknown> {
    const properties: Record<string, unknown> = {}
    for (let i = 0; JSON.stringify(properties).length < zeichen; i++) properties[`feld_${i}`] = { type: 'string', description: `Erfundenes Feld Nummer ${i}` }
    return { type: 'object', properties }
  }
  const TOOLS = [{ name: 'klick', description: 'Klickt', inputSchema: schema(1500) }, { name: 'formular', description: 'Füllt aus', inputSchema: schema(9000) }]
  function server(id: string, warteMs = 0, quelle = SERVER, extra: Partial<McpServerConfig> = {}): McpServerConfig {
    const script = join(cwd, `${id}.cjs`)
    writeFileSync(script, quelle, 'utf8')
    return { id, name: `Schein ${id}`, enabled: true, transport: 'stdio', command: process.execPath, args: [script, JSON.stringify(TOOLS), String(warteMs)], ...extra }
  }
  const ctx = (): ToolContext => ({ cwd, commandTimeoutSec: 15, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), mcp: mgr })

  it('ein Server, der nur langsam startet, heißt nicht „nicht erreichbar“ – die Zeile sagt, wie man ihn trotzdem nutzt', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('langsam', 900)] })
    const erste = await mgr.promptSummary(cwd, Date.now(), 150)
    const zeile = erste.split('\n').find((z) => z.includes('langsam'))!
    expect(zeile).not.toContain('nicht erreichbar')
    expect(zeile).toContain('antwortet noch nicht')
    expect(zeile).toContain('server="langsam"') // ein Aufruf mit server wartet auf den Start
    expect(await mgr.promptSummary(cwd, Date.now(), 150)).toBe(erste) // gemerkt: gleicher Text, kein neues Warten
    // derselbe Auftrag: der Aufruf mit server wartet auf den laufenden Start (kein zweiter Prozess, kein Fehler)
    const r = await dispatchTool('mcp', { action: 'list', server: 'langsam' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('klick(')
    expect(await mgr.promptSummary(cwd, Date.now(), 150)).toContain('(server="langsam"): klick, formular')
  }, 20_000)

  it('ein Server, der wirklich scheitert, heißt weiter „nicht erreichbar“', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('kaputt', 0, 'process.exit(3)')] })
    expect(await mgr.promptSummary(cwd)).toContain('Schein kaputt (kaputt): nicht erreichbar – ')
  }, 20_000)

  it('Aus- und wieder Einschalten löscht den gemerkten Fehlschlag (derselbe Stand der Einstellungen)', async () => {
    mgr = new McpManager()
    const kaputt = server('kaputt', 0, 'process.exit(3)')
    await mgr.configure({ enabled: true, servers: [kaputt] })
    const erste = await mgr.promptSummary(cwd)
    expect(erste).toContain('nicht erreichbar')
    writeFileSync(join(cwd, 'kaputt.cjs'), SERVER, 'utf8') // die Ursache ist behoben, die Einstellungen sind dieselben
    await mgr.configure({ enabled: true, servers: [kaputt] }) // jeder Auftrag stellt neu ein: der Merker bleibt
    expect(await mgr.promptSummary(cwd)).toBe(erste)
    await mgr.configure({ enabled: true, servers: [{ ...kaputt, enabled: false }] })
    await mgr.configure({ enabled: true, servers: [kaputt] })
    expect(await mgr.promptSummary(cwd)).toContain('(server="kaputt"): klick, formular')
    // dasselbe mit dem Hauptschalter
    writeFileSync(join(cwd, 'kaputt.cjs'), 'process.exit(3)', 'utf8')
    await mgr.stopAll()
    expect(await mgr.promptSummary(cwd)).toContain('nicht erreichbar')
    writeFileSync(join(cwd, 'kaputt.cjs'), SERVER, 'utf8')
    await mgr.configure({ enabled: false, servers: [kaputt] })
    await mgr.configure({ enabled: true, servers: [kaputt] })
    expect(await mgr.promptSummary(cwd)).toContain('(server="kaputt"): klick, formular')
  }, 20_000)

  it('zehn gescheiterte Aufrufe eines Werkzeugs mit großem Schema: kein Schema-Berg, keine Auslagerungsdatei je Fehler', async () => {
    mgr = new McpManager()
    await mgr.configure({ enabled: true, servers: [server('seite')] })
    let zeichen = 0
    for (let i = 0; i < 10; i++) {
      const r = await dispatchTool('mcp', { action: 'call', server: 'seite', tool: 'formular', arguments: {} }, ctx())
      expect(r.ok).toBe(false)
      expect(r.output.startsWith('Element nicht gefunden')).toBe(true)
      expect(r.output).toContain('action="list" server="seite" tool="formular"') // der Weg zum ganzen Schema
      zeichen += r.output.length
    }
    expect(zeichen).toBeLessThan(5000) // vorher 10 x rund 9.300 Zeichen
    const tmp = join(cwd, '.forge', 'tmp')
    expect(existsSync(tmp) ? readdirSync(tmp) : []).toEqual([])
    // ein kleines Schema haengt weiter ganz an der Fehlermeldung (Schritt 19 Teil 2)
    const klein = await dispatchTool('mcp', { action: 'call', server: 'seite', tool: 'klick', arguments: {} }, ctx())
    expect(JSON.parse(klein.output.slice(klein.output.indexOf('\n', klein.output.indexOf('Schema')) + 1))).toEqual(TOOLS[0]!.inputSchema)
    // und auf Abruf kommt auch das grosse ganz
    const ganz = await dispatchTool('mcp', { action: 'list', server: 'seite', tool: 'formular' }, ctx())
    expect(JSON.parse(ganz.output.slice(ganz.output.indexOf('\n', ganz.output.indexOf('Schema')) + 1))).toEqual(TOOLS[1]!.inputSchema)
  }, 20_000)
})
