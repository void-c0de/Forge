// Welle 89 (Fahrplan 20): Der Folgeauftrag in einem Chat mit offener Kopie arbeitet in DERSELBEN Kopie weiter.
// Echter Weg runs.ts -> agent.ts gegen die Server-Attrappe, mit einem erfundenen git-Ordner. Ohne Modell, ohne Netz.
// Geprüft: zweiter Folgeauftrag, Übernehmen, Verwerfen, Neustart dazwischen, die Handy-App als Auslöser.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Mode, RunChanges, RunEvent, SandboxInfo, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as [string, unknown][], onEvent: null as null | ((ch: string, p: unknown) => void), griffe: new Map<string, (e: unknown, a: unknown) => Promise<unknown>>() }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: (ch: string, f: (e: unknown, a: unknown) => Promise<unknown>) => { h.griffe.set(ch, f) } } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.events.push([channel, p]); h.onEvent?.(channel, p) } }))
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

import { isRunBusy, startRun, startRunRemote, waitForRun } from '../src/main/runs'
import { createSession, getSession } from '../src/main/sessions'
import * as kopien from '../src/main/sandbox'
import { IPC } from '../src/core/ipc-channels'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

let hasGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hasGit = false }
const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

let sim: KvSim
let root = ''
let projekt = ''
let n = 0
const call = (name: string, args: Record<string, unknown>): SimTurn => ({ reasoning: 'Ich arbeite.', calls: [{ name, arguments: args }] })
const say = (content: string): SimTurn => ({ reasoning: 'Antwort.', content })
const lies = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const worktrees = (): string[] => { try { return readdirSync(join(h.dir, 'worktrees')) } catch { return [] } }

/** Store neu verdrahten (wie beim Forge-Start): leerer Zwischenspeicher, liest nur noch von der Platte. */
async function verdrahten(): Promise<void> {
  const vorher = kopien.sandboxes
  kopien.registerSandboxIpc()
  for (let i = 0; i < 400 && (kopien.sandboxes === vorher || !h.griffe.has(IPC.RUN_SANDBOX_APPLY)); i++) await new Promise((r) => setTimeout(r, 5))
  if (!kopien.sandboxes || kopien.sandboxes === vorher) throw new Error('Kopien-Store nicht verdrahtet')
}
const griff = (kanal: string, runId: string): Promise<RunChanges> => h.griffe.get(kanal)!({}, runId) as Promise<RunChanges>

interface Lauf { runId: string; status: string; hinweise: string[] }
async function send(sessionId: string, text: string, turns: SimTurn[], o: { sandbox?: boolean; background?: boolean; app?: boolean; mode?: Mode; beimWerkzeug?: (runId: string) => Promise<void> } = {}): Promise<Lauf> {
  sim.turns = [...turns]
  const start = o.app ? startRunRemote : startRun
  const { runId } = start({ sessionId, userInput: text, mode: o.mode ?? 'auto', model: sim.model, ...(o.sandbox !== undefined ? { sandbox: o.sandbox } : {}), ...(o.background ? { background: true } : {}) })
  let dabei: Promise<void> | null = null
  h.onEvent = (_ch, p) => {
    const e = p as RunEvent
    if (e?.type === 'tool_result' && e.runId === runId && o.beimWerkzeug && !dabei) dabei = o.beimWerkzeug(runId)
  }
  const s = await waitForRun(runId, undefined, 20)
  h.onEvent = null
  await dabei
  while (isRunBusy()) await new Promise((r) => setTimeout(r, 5))
  const hinweise = h.events.map(([, p]) => p as RunEvent).filter((e) => e?.type === 'error' && e.runId === runId && e.fatal === false).map((e) => (e as { message: string }).message)
  return { runId, status: s?.status ?? '', hinweise }
}
const toolOut = (sessionId: string, name: string): string[] => getSession(sessionId).messages.filter((m) => m.role === 'tool' && m.toolName === name).map((m) => m.content)

beforeAll(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w89-kopie-')))
  h.dir = join(root, 'daten')
  mkdirSync(h.dir)
  sim = await startKvSim()
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: 'sim', contextWindow: 200_000 }
  h.settings.server.autoStart = false
  h.settings.agent = { ...h.settings.agent, autoLearn: false, scout: false, prewarm: false, sandbox: false }
  if (hasGit) await verdrahten()
})
afterAll(async () => { await sim.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }) })
beforeEach(() => {
  resetKvRegistry(); resetEngineRegistry()
  h.events.length = 0
  projekt = join(root, `p${++n}`, 'laden')
  mkdirSync(projekt, { recursive: true })
  if (!hasGit) return
  g(projekt, 'init', '-q')
  g(projekt, 'config', 'user.name', 'Test Person')
  g(projekt, 'config', 'user.email', 'test@beispiel.de')
  g(projekt, 'config', 'commit.gpgsign', 'false')
  g(projekt, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(projekt, 'a.txt'), 'eins\n')
  g(projekt, 'add', '.')
  g(projekt, 'commit', '-q', '-m', 'Start')
})

/** Auftrag 1 wie ein Hintergrund-Auftrag (bg-tasks-wire: background + Kopie): ändert a.txt in der Kopie. */
const erster = (sessionId: string): Promise<Lauf> => send(sessionId, 'Schreib zwei in a.txt.', [call('write_file', { path: 'a.txt', content: 'zwei\n' }), say('Erledigt.')], { sandbox: true, background: true })
const kopieVon = async (runId: string): Promise<SandboxInfo | undefined> => kopien.sandboxes!.get(runId)

describe.skipIf(!hasGit)('w89 Folgeauftrag bleibt in der offenen Kopie', () => {
  it('Auftrag 2 liest den geänderten Inhalt, es bleibt bei einer Kopie, das Projekt ist bis zum Übernehmen unverändert', async () => {
    const s = createSession(projekt, 'auto', 'sim')
    const a = await erster(s.id)
    // der Auftrag darf in seiner Kopie arbeiten, obwohl sie in Forges Datenordner liegt
    expect(toolOut(s.id, 'write_file').join('\n')).not.toContain('Datenordner')
    expect(lies(join(h.dir, 'worktrees', a.runId, 'a.txt'))).toBe('zwei\n')
    expect(lies(join(projekt, 'a.txt'))).toBe('eins\n')
    expect(worktrees()).toEqual([a.runId])
    // Folgeauftrag wie im Chat getippt: ohne Schalter, Einstellung „Kopie“ ist aus
    const b = await send(s.id, 'Lies a.txt und leg b.txt an.', [call('read_file', { path: 'a.txt' }), call('write_file', { path: 'b.txt', content: 'neu\n' }), say('Fertig.')])
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('zwei')
    expect(toolOut(s.id, 'read_file').at(-1)).not.toContain('eins')
    expect(worktrees()).toEqual([a.runId]) // genau 1 Kopie je Chat
    expect(lies(join(projekt, 'a.txt'))).toBe('eins\n')
    expect(existsSync(join(projekt, 'b.txt'))).toBe(false)
    // im Chat steht, wo gearbeitet wird
    expect(b.hinweise.join('\n')).toContain('Forge arbeitet in der Kopie dieses Chats weiter')
    expect(b.hinweise.join('\n')).toContain(join(h.dir, 'worktrees', a.runId))
    expect(a.hinweise.join('\n')).toContain('Forge arbeitet in einer Kopie')
    // EIN Gesamtunterschied, von beiden Aufträgen aus derselbe
    const k = await kopieVon(b.runId)
    expect(k?.state).toBe('open')
    expect(k?.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
    expect((await kopieVon(a.runId))?.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
    // Übernehmen (vom ersten Auftrag aus, wie im Panel des Hintergrund-Auftrags): alles kommt an
    const r = await griff(IPC.RUN_SANDBOX_APPLY, a.runId)
    expect(r.sandbox?.state).toBe('applied')
    expect(lies(join(projekt, 'a.txt'))).toBe('zwei\n')
    expect(lies(join(projekt, 'b.txt'))).toBe('neu\n')
    expect(worktrees()).toEqual([])
    expect((await kopieVon(b.runId))?.state).toBe('applied')
    // danach arbeitet der Chat wieder im Projekt (keine Kopie mehr, kein Hinweis)
    const c = await send(s.id, 'Lies b.txt.', [call('read_file', { path: 'b.txt' }), call('write_file', { path: 'c.txt', content: 'direkt\n' }), say('Gelesen.')])
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('neu')
    expect(lies(join(projekt, 'c.txt'))).toBe('direkt\n')
    expect(c.hinweise.join('\n')).not.toContain('Kopie')
    expect(worktrees()).toEqual([])
  })

  it('Übernehmen und Verwerfen sind gesperrt, solange der Folgeauftrag läuft; danach geht Verwerfen und nichts landet im Projekt', async () => {
    const s = createSession(projekt, 'auto', 'sim')
    const a = await erster(s.id)
    const fehler: string[] = []
    const b = await send(s.id, 'Leg b.txt an.', [call('write_file', { path: 'b.txt', content: 'neu\n' }), say('Fertig.')], {
      beimWerkzeug: async (runId) => {
        for (const [kanal, id] of [[IPC.RUN_SANDBOX_APPLY, a.runId], [IPC.RUN_SANDBOX_DISCARD, a.runId], [IPC.RUN_SANDBOX_APPLY, runId]] as const) {
          await griff(kanal, id).then(() => fehler.push('ging durch'), (e: Error) => fehler.push(e.message))
        }
      }
    })
    expect(fehler).toHaveLength(3)
    for (const f of fehler) expect(f).toMatch(/läuft|arbeitet gerade/)
    expect(lies(join(projekt, 'a.txt'))).toBe('eins\n')
    expect(worktrees()).toEqual([a.runId])
    expect((await kopieVon(b.runId))?.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
    const r = await griff(IPC.RUN_SANDBOX_DISCARD, b.runId)
    expect(r.sandbox?.state).toBe('discarded')
    expect((await kopieVon(a.runId))?.state).toBe('discarded')
    expect(lies(join(projekt, 'a.txt'))).toBe('eins\n')
    expect(existsSync(join(projekt, 'b.txt'))).toBe(false)
    expect(worktrees()).toEqual([])
    // nach dem Verwerfen: der nächste Auftrag sieht wieder das Projekt
    await send(s.id, 'Lies a.txt.', [call('read_file', { path: 'a.txt' }), say('Gelesen.')])
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('eins')
  })

  it('Neustart dazwischen und Auftrag aus der Handy-App: weiter in derselben Kopie, dritter Auftrag auch', async () => {
    const s = createSession(projekt, 'auto', 'sim')
    const a = await erster(s.id)
    await verdrahten() // Forge neu gestartet: nichts mehr im Speicher
    const b = await send(s.id, 'Lies a.txt und leg b.txt an.', [call('read_file', { path: 'a.txt' }), call('write_file', { path: 'b.txt', content: 'vom Handy\n' }), say('Fertig.')], { app: true })
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('zwei')
    expect(b.hinweise.join('\n')).toContain('Forge arbeitet in der Kopie dieses Chats weiter')
    await verdrahten()
    // dritter Auftrag, diesmal mit Schalter „Kopie“ an: keine zweite Kopie
    const c = await send(s.id, 'Lies b.txt und ändere a.txt.', [call('read_file', { path: 'b.txt' }), call('write_file', { path: 'a.txt', content: 'drei\n' }), say('Fertig.')], { sandbox: true, app: true })
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('vom Handy')
    expect(worktrees()).toEqual([a.runId])
    expect(lies(join(projekt, 'a.txt'))).toBe('eins\n')
    expect(existsSync(join(projekt, 'b.txt'))).toBe(false)
    await verdrahten()
    // Übernehmen aus der App (gleicher Kanal), vom letzten Auftrag aus
    const r = await griff(IPC.RUN_SANDBOX_APPLY, c.runId)
    expect(r.sandbox?.state).toBe('applied')
    expect(r.sandbox?.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
    expect(lies(join(projekt, 'a.txt'))).toBe('drei\n')
    expect(lies(join(projekt, 'b.txt'))).toBe('vom Handy\n')
    expect((await kopieVon(a.runId))?.state).toBe('applied')
    expect((await kopieVon(b.runId))?.state).toBe('applied')
  })

  it('Plan-Modus als Folgeauftrag liest denselben Stand und ändert nichts', async () => {
    const s = createSession(projekt, 'auto', 'sim')
    const a = await erster(s.id)
    const b = await send(s.id, 'Plane den nächsten Schritt.', [call('read_file', { path: 'a.txt' }), say('Plan: nichts weiter.')], { mode: 'plan' })
    expect(toolOut(s.id, 'read_file').at(-1)).toContain('zwei')
    expect(b.hinweise.join('\n')).toContain('Forge arbeitet in der Kopie dieses Chats weiter')
    const k = await kopieVon(a.runId)
    expect(k?.state).toBe('open')
    expect(k?.files.map((f) => f.path)).toEqual(['a.txt'])
    expect(worktrees()).toEqual([a.runId])
  })

  it('ein anderer Chat im selben Ordner bekommt die Kopie nicht', async () => {
    const s = createSession(projekt, 'auto', 'sim')
    const a = await erster(s.id)
    const t = createSession(projekt, 'auto', 'sim')
    const b = await send(t.id, 'Lies a.txt.', [call('read_file', { path: 'a.txt' }), say('Gelesen.')])
    expect(toolOut(t.id, 'read_file').at(-1)).toContain('eins')
    expect(b.hinweise.join('\n')).not.toContain('Kopie')
    expect((await kopieVon(b.runId))).toBeUndefined()
    expect((await kopieVon(a.runId))?.state).toBe('open')
  })
})
