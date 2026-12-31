// Welle 88 (Schritt 11): „In diesem Auftrag immer“ fuer ein MCP-Werkzeug gilt nur fuer genau dieses Werkzeug dieses Servers - nicht mehr
// fuer alle. Der echte Weg runs.ts -> agent.ts gegen die Server-Attrappe; die MCP-Gegenstelle ist erfunden und schreibt nur mit.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', aufrufe: [] as string[], onEvent: null as null | ((ch: string, p: unknown) => void) }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.onEvent?.(channel, p) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.ui.modelTitle = false
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), ensureRunning: async () => undefined, onStatus: () => () => undefined }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))
vi.mock('../src/core/mcp/manager', () => {
  const m = {
    configure: () => undefined, hasEnabledServers: () => true, promptSummary: async () => '', isReadOnlyCall: (a: Record<string, unknown>) => a.action !== 'call',
    describeForTool: async () => ({ ok: true, output: 'Server: kalender, notizen' }), readResource: async () => ({ ok: true, output: '' }),
    call: async (_cwd: string, server: string | undefined, tool: string) => { h.aufrufe.push(`${server}:${tool}`); return { ok: true, output: 'erledigt' } }
  }
  return { sharedMcpManager: () => m, stopSharedMcp: async () => undefined, McpManager: class {} }
})

import { isRunBusy, pendingPermissions, replyPermission, startRun, waitForRun } from '../src/main/runs'
import { createSession } from '../src/main/sessions'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { freigabeArt, freigabeSatz } from '../src/core/freigabe-art'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
let root = ''
const mcp = (server: string, tool: string): SimTurn => ({ reasoning: 'Ich rufe das Werkzeug.', calls: [{ name: 'mcp', arguments: { action: 'call', server, tool, arguments: {} } }] })

/** Laesst die Aufrufe der Reihe nach laufen; jede Frage wird mit „Ja, in diesem Auftrag immer“ beantwortet. Liefert, wonach gefragt wurde. */
async function lauf(turns: SimTurn[]): Promise<string[]> {
  const sessionId = createSession(join(root, 'projekt'), 'manual', 'sim').id
  sim.turns = [...turns, { reasoning: 'Fertig.', content: 'Erledigt.' }]
  const fragen: string[] = []
  const { runId } = startRun({ sessionId, userInput: 'Trag den Termin ein.', mode: 'manual', model: sim.model })
  h.onEvent = (_ch, p) => {
    const e = p as RunEvent
    if (e?.type !== 'permission_request') return
    setTimeout(() => {
      // das Ereignis kommt auch, wenn die Freigabe schon gilt - gezaehlt wird nur, was wirklich auf eine Antwort wartet
      if (!pendingPermissions().some((x) => (x.call as { id: string }).id === e.call.id)) return
      fragen.push(`${String(e.call.arguments.server)}:${String(e.call.arguments.tool)}`)
      replyPermission({ runId, callId: e.call.id, allow: true, always: true })
    }, 5)
  }
  await waitForRun(runId, undefined, 10)
  h.onEvent = null
  while (isRunBusy()) await new Promise((r) => setTimeout(r, 5))
  return fragen
}

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w88-mcp-')))
  h.dir = join(root, 'daten')
  mkdirSync(h.dir)
  mkdirSync(join(root, 'projekt'))
  sim = await startKvSim()
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: 'sim', contextWindow: 200_000 }
  h.settings.server.autoStart = false
  h.settings.agent = { ...h.settings.agent, autoLearn: false, scout: false, prewarm: false }
})
afterAll(async () => { await sim.close(); rmSync(root, { recursive: true, force: true }) })
beforeEach(() => { resetKvRegistry(); resetEngineRegistry(); h.aufrufe.length = 0 })

describe('w88: Freigabe fuer ein MCP-Werkzeug gilt nur fuer dieses', () => {
  it('Werkzeug A erlaubt, Werkzeug B fragt (1 Frage mehr); A fragt kein zweites Mal', async () => {
    const fragen = await lauf([mcp('kalender', 'create_event'), mcp('kalender', 'create_event'), mcp('kalender', 'delete_event'), mcp('kalender', 'delete_event')])
    expect(fragen).toEqual(['kalender:create_event', 'kalender:delete_event'])
    expect(h.aufrufe).toEqual(['kalender:create_event', 'kalender:create_event', 'kalender:delete_event', 'kalender:delete_event'])
  })
  it('gleicher Werkzeugname auf einem anderen Server fragt neu', async () => {
    expect(await lauf([mcp('kalender', 'suche'), mcp('notizen', 'suche'), mcp('Kalender', 'suche')])).toEqual(['kalender:suche', 'notizen:suche'])
  })
  it('der Schluessel nennt Server und Werkzeug; Dateien und Befehle bleiben, wie sie waren', () => {
    expect(freigabeArt('mcp', { action: 'call', server: ' Kalender ', tool: 'create_event' })).toBe('mcp:kalender:create_event')
    expect(freigabeArt('mcp', { action: 'call', tool: 'x' })).toBe('mcp::x')
    expect(freigabeArt('write_file', { path: 'a' })).toBe('dateien')
    expect(freigabeArt('run_command', { command: 'npm test' })).toBe('befehle')
    expect(freigabeArt('web_fetch')).toBe('web_fetch')
    expect(freigabeSatz('mcp', { server: 'kalender', tool: 'create_event' })).toBe('„create_event“ von „kalender“ in diesem Auftrag ohne Rückfrage')
    expect(freigabeSatz('edit_file')).toBe('Weitere Dateiänderungen in diesem Auftrag ohne Rückfrage')
  })
})
