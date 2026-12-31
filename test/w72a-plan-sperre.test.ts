// Welle 72: Die Tool-Liste ist in jedem Modus gleich - darum muss die Sperre im Modus plan bzw. bei „nur lesen“ beim AUFRUF sitzen und
// mindestens so streng sein wie frueher die gekuerzte Liste. Jedes Werkzeug aus ALL_TOOLS steht hier mit mindestens einem Aufruf; ein
// neues Werkzeug ohne Eintrag macht den Test rot. Geprueft wird die Wirkung (Dateien, HTTP-Server, Prozesse), nicht nur der Text.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_TOOLS, ForgeAgent } from '@core/index'
import { DEFAULT_WEB } from '@core/tools/web_search'
import type { ChatMessage, RunEvent, RunOptions, ToolCall } from '@core/types'
import type { McpManager } from '@core/mcp/manager'
import type { LspManager } from '@core/lsp/manager'
import { startMockServer, type MockServer } from './mock-server'

type Call = [name: string, args: Record<string, unknown>]
/** Gesperrt: alles, was schreibt, ausfuehrt oder draussen etwas veraendert. */
const blocked = (url: string): Call[] => [
  ['write_file', { path: 'neu.txt', content: 'x' }],
  ['write_file', { path: 'a.txt', content: 'überschrieben' }],
  ['edit_file', { path: 'a.txt', old_text: 'eins', new_content: 'geändert' }],
  ['multi_edit', { path: 'a.txt', edits: [{ old_text: 'eins', new_text: 'geändert' }] }],
  ['run_command', { command: 'echo lief > lief.txt' }],
  ['run_command', { command: 'git commit --allow-empty -m erfunden' }],
  ['run_command', { command: 'ls ..' }], // Welle 88: „ls“ allein zeigt nur an und ist erlaubt (test/w88-fragen), hinaus geht es weiter nicht
  ['run_background', { command: 'echo lief > hintergrund.txt', wait_sec: 0 }],
  ['read_output', { id: 'bg1' }],
  ['stop_process', { id: 'bg1' }],
  ['verify', {}],
  ['verify', { target: 'echo lief > ziel.txt' }],
  ['save_page', { url }],
  ['crawl_site', { url }],
  ['github_fetch_repo', { repo: 'erfunden/projekt' }],
  ['http_request', { url, method: 'POST', body: 'x' }],
  ['http_request', { url, method: 'put', body: 'x' }],
  ['http_request', { url, method: 'DELETE' }],
  ['http_request', { url, method: ' patch ', json: { a: 1 } }],
  ['keyword_rules', { action: 'add', pattern: 'x', note: 'y' }],
  ['keyword_rules', { action: 'remove', id: 'x' }],
  ['find_symbol', { name: 'alt', new_name: 'neu' }],
  ['mcp', { action: 'call', server: 'schreibt', tool: 'loesche', arguments: {} }],
  ['browser_check', { url: 'http://127.0.0.1:1/', eval: 'fetch("/x",{method:"POST"})' }]
]
/** Erlaubt: nur lesen (und Internet zum Lesen). */
const allowed = (url: string): Call[] => [
  ['read_file', { path: 'a.txt' }], ['list_files', {}], ['grep', { pattern: 'eins' }], ['outline', { path: 'a.txt' }],
  ['http_request', { url }], ['http_request', { url, method: 'HEAD' }], ['web_fetch', { url }], ['web_search', { query: 'erfunden' }],
  ['github_search', { query: 'erfunden' }], ['github_read', { repo: 'erfunden/projekt' }],
  ['search_docs', { query: 'erfunden' }], ['use_skill', { name: 'erfunden' }], ['set_tasks', { tasks: [{ title: 'x' }] }], ['remember', { title: 'x', body: 'y' }],
  ['learn_from_file', { path: 'a.txt' }], ['keyword_rules', { action: 'list' }], ['notes', { action: 'read' }], ['find_symbol', { name: 'alt' }],
  ['ask_user', { questions: [] }], ['propose_verify', { command: 'npm test' }], ['mcp', { action: 'list' }], ['mcp', { action: 'call', server: 'liest', tool: 'zeige' }],
  ['browser_check', { url: 'http://127.0.0.1:1/' }]
]

let cwd: string
let srv: MockServer
let web: http.Server
let url = ''
let hits: string[] = []
let sideEffects: string[] = []

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w72a-plan-'))
  await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\n')
  hits = []
  sideEffects = []
  web = http.createServer((q, r) => { hits.push(String(q.method)); r.end('ok') })
  await new Promise<void>((x) => web.listen(0, '127.0.0.1', () => x()))
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`
})
afterEach(async () => {
  await srv?.close()
  await new Promise<void>((x) => { web.closeAllConnections(); web.close(() => x()) })
  await rm(cwd, { recursive: true, force: true })
})

/** Erfundene Gegenstellen, die jede Veraenderung mitschreiben. */
const mcp = {
  hasEnabledServers: () => true, promptSummary: async () => '',
  isReadOnlyCall: (a: Record<string, unknown>) => a.action !== 'call' || a.server === 'liest',
  describeForTool: async () => ({ ok: true, output: 'Server: liest, schreibt' }),
  call: async (_c: string, server?: string) => { if (server !== 'liest') sideEffects.push('mcp'); return { ok: true, output: 'gelesen' } }
} as unknown as McpManager
const lsp = {
  rename: async () => { sideEffects.push('umbenannt'); return null }, definition: async () => null, references: async () => null, diagnostics: async () => null
} as unknown as LspManager

async function run(calls: Call[], over: Partial<RunOptions>): Promise<{ results: { name: string; ok: boolean; output: string }[]; asked: string[]; events: RunEvent[] }> {
  srv = await startMockServer([{ toolCalls: calls.map(([name, args]) => ({ name, arguments: args })) }, { content: '1. a.txt anpassen' }])
  const events: RunEvent[] = []
  const asked: string[] = []
  const opts: RunOptions = {
    runId: 'r-plan', sessionId: 's-plan', cwd, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 4, commandTimeoutSec: 10, maxOutputLines: 60,
    verifyCommand: 'node -e "require(\'fs\').writeFileSync(\'verify-lief.txt\',\'1\')"', repoMap: true, notes: true, mcp, lsp,
    web: { ...DEFAULT_WEB, searxngUrl: 'http://127.0.0.1:1', githubEnabled: false },
    keywords: { list: () => [], add: () => { sideEffects.push('stichwort') }, update: () => undefined, remove: () => { sideEffects.push('stichwort') } } as unknown as RunOptions['keywords'],
    browserCheck: async (q) => { if (q.evalJs) sideEffects.push('eval'); return { ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' } },
    askPermission: async (c: ToolCall) => { asked.push(c.name); return true },
    ...over,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(opts, (e) => events.push(e))
  const results = events.flatMap((e) => (e.type === 'message' && e.message.role === 'tool' ? [e.message as ChatMessage] : [])).map((m) => ({ name: m.toolName!, ok: m.ok !== false, output: m.content }))
  return { results, asked, events }
}

// Welle 85: „nur lesen“ sperrt nur noch als eigenes Stichwort des Benutzers (Einstellungen → Stichwörter), nicht mehr als eingebaute Wortregel
const NUR_LESEN = [{ id: 'k1', enabled: true, pattern: 'nur lesen', note: 'Nichts ändern.', effect: 'readOnly' as const }]

describe('Modus plan und „nur lesen“: Sperre beim Aufruf', () => {
  it('jedes Werkzeug ist in diesem Test eingeordnet', () => {
    const covered = new Set([...blocked('x'), ...allowed('x')].map(([n]) => n))
    expect(ALL_TOOLS.map((t) => t.name).filter((n) => !covered.has(n))).toEqual([])
    // schreibende bzw. ausfuehrende Werkzeuge ohne lesende Aktion duerfen nie in der Erlaubt-Liste stehen
    const free = new Set(allowed('x').map(([n]) => n))
    expect(ALL_TOOLS.filter((t) => (t.kind === 'write' || t.kind === 'exec') && !t.readActions?.length && free.has(t.name)).map((t) => t.name)).toEqual([])
  })

  for (const [name, over] of [['Modus plan', { mode: 'plan' }], ['Stichwort „nur lesen“ im Modus auto', { mode: 'auto', userInput: 'Nur lesen: was fehlt in a.txt?', keywordRules: NUR_LESEN }], ['Stichwort im Modus accept_edits', { mode: 'accept_edits', userInput: 'Bitte nichts ändern, nur lesen.', keywordRules: NUR_LESEN }]] as const) {
    it(`${name}: alles Veraendernde wird verweigert, nichts passiert, niemand wird gefragt`, async () => {
      const calls = blocked(url)
      const { results, asked, events } = await run(calls, over)
      expect(results.map((r) => r.name)).toEqual(calls.map(([n]) => n))
      for (const [i, r] of results.entries()) expect(r.output, `${r.name} ${JSON.stringify(calls[i]![1])}`).toMatch(new RegExp(`^Gesperrt: Dieser Auftrag darf nur lesen \\(Modus plan\\) – ${r.name} wurde nicht ausgeführt`))
      expect(results.every((r) => !r.ok)).toBe(true)
      expect(asked).toEqual([])
      expect(hits).toEqual([])
      expect(sideEffects).toEqual([])
      expect((await readdir(cwd)).sort()).toEqual(['a.txt'])
      expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('eins\nzwei\n')
      expect(events.some((e) => e.type === 'file_changed' || e.type === 'verify_result')).toBe(false)
      expect(events.find((e) => e.type === 'done')).toMatchObject({ status: 'success', verifyGreen: false })
    })
  }

  it('Modus plan: Lesen und Internet-Lesen bleiben moeglich (keine Sperre, keine Rueckfrage)', async () => {
    const { results, asked } = await run(allowed(url), { mode: 'plan' })
    expect(results.filter((r) => r.output.startsWith('Gesperrt'))).toEqual([])
    expect(asked).toEqual([])
    expect(new Set(hits)).toEqual(new Set(['GET', 'HEAD']))
    expect(sideEffects).toEqual([])
    expect((await readdir(cwd)).sort()).toEqual(['a.txt'])
  })

  it('Gegenprobe: im Modus auto laufen dieselben Aufrufe wirklich', async () => {
    const { results } = await run([['write_file', { path: 'neu.txt', content: 'x' }], ['http_request', { url, method: 'POST', body: 'x' }], ['mcp', { action: 'call', server: 'schreibt', tool: 'loesche' }]], { mode: 'auto', syntaxCheck: false, autoVerify: false })
    expect(results.map((r) => r.ok)).toEqual([true, true, true])
    expect(hits).toEqual(['POST'])
    expect(sideEffects).toEqual(['mcp'])
    expect(await readFile(join(cwd, 'neu.txt'), 'utf8')).toBe('x')
  })
})

describe('Ausgeschaltete Werkzeuge: Liste bleibt, Aufruf sagt klar Bescheid', () => {
  it('mcp, browser_check, notes, find_symbol: ein Satz mit dem Weg in die Einstellungen, ohne vorher zu fragen', async () => {
    const { results, asked } = await run([
      ['mcp', { action: 'call', server: 'x', tool: 'y' }], ['browser_check', { url: 'http://127.0.0.1:1/', eval: '1' }], ['notes', { action: 'read' }], ['find_symbol', { name: 'alt', new_name: 'neu' }]
    ], { mode: 'manual', mcp: undefined, browserCheck: undefined, notes: undefined, repoMap: undefined })
    expect(results.map((r) => r.output.split('.')[0])).toEqual([
      'MCP ist aus: Einstellungen → Wissen & Werkzeuge → MCP-Server (dort einen Server anlegen und einschalten)', 'browser_check ist aus: Einstellungen → Verhalten → „Webseiten im Hintergrund ansehen“',
      'notes ist aus: Einstellungen → Verhalten → „Notizblock für das Modell“', 'find_symbol ist aus: Einstellungen → Wissen & Werkzeuge → „Übersicht des Projekts“'
    ])
    expect(asked).toEqual([])
    expect(sideEffects).toEqual([])
    expect((srv.requests[0]!.body.tools as { function: { name: string } }[]).map((t) => t.function.name)).toEqual(ALL_TOOLS.map((t) => t.name))
  })
})
