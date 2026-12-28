// Welle 32 (Main, runs.ts): kein Modell-Tausch durch Forge - Lauf, Engine-Werte und Nebenaufrufe nutzen das Modell des Chats, nicht
// die Einstellung; Denktext-Einstellung je Chat fest (Qwen 4 an, Qwen 3.8 aus). Agent gestubbt, Server = Mock, erfundene Daten.
import { describe, it, expect, vi, beforeEach, afterAll, beforeAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings, ChatMessage, Session } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

const h = vi.hoisted(() => ({
  events: [] as { channel: string; payload: Record<string, unknown> }[],
  settings: null as unknown as Settings,
  saved: [] as Partial<Session>[],
  dir: '',
  sessions: new Map<string, { model: string; messages: ChatMessage[]; keepReasoning?: boolean }>()
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => { h.events.push({ channel, payload: payload as Record<string, unknown> }) }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, model: 'Qwen3.8-27B-lokal' }, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: false } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.dir }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => {
    const s = h.sessions.get(id) ?? { model: 'Qwen4-35B-A3B', messages: [] }
    return { id, title: 'Erfundene Unterhaltung', cwd: h.dir, mode: 'auto', createdAt: 1, updatedAt: 1, stats: null, ...s }
  },
  applyAutoTitle: () => null,
  appendMessages: () => undefined,
  saveSession: (s: Session) => {
    h.saved.push(s)
    const cur = h.sessions.get(s.id)
    if (cur) h.sessions.set(s.id, { ...cur, model: s.model, ...(s.keepReasoning !== undefined ? { keepReasoning: s.keepReasoning } : {}) })
  },
  setMessageDelivery: () => undefined
}))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, agent, engineReport, currentModelId, sessionModelId } from '../src/main/runs'
import { resetEngineRegistry } from '../src/core/llm/engine'

let srv: MockServer
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
let started: RunOptions[] = []

beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w32r-'))
  srv = await startMockServer([])
})
afterAll(async () => {
  await srv.close()
  rmSync(h.dir, { recursive: true, force: true })
})
beforeEach(() => {
  h.events.length = 0
  h.saved.length = 0
  started = []
  resetEngineRegistry()
  srv.propsRequests.length = 0
  srv.engineRequests.length = 0
  h.settings = { ...h.settings, model: { ...h.settings.model, baseUrl: srv.url } }
  srv.setEngine({ upstream: true, applyTemplate: true, preserveReasoning: true, running: { running: [{ model: 'Qwen4-35B-A3B', state: 'ready', ttl: 1800 }] } })
  vi.restoreAllMocks()
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    started.push(o)
    onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: 'ok', verifyGreen: true })
  })
})

const ids = (urls: string[]): string[] => urls.map((u) => /^\/upstream\/([^/]+)\//.exec(u)?.[1]).filter((x): x is string => !!x).map(decodeURIComponent)

describe('Welle 32 Punkt 3: kein Modell-Tausch durch Forge', () => {
  it('Chat mit Qwen 4, Einstellung Qwen 3.8: Lauf, Engine-Abfragen und Template-Test nutzen nur die Modell-ID des Chats', async () => {
    h.sessions.set('s-w32-q4', { model: 'Qwen4-35B-A3B', messages: [] })
    startRun({ sessionId: 's-w32-q4', userInput: 'Hey', mode: 'auto', model: '' })
    await until(() => started.length === 1)
    expect(started[0]!.model.model).toBe('Qwen4-35B-A3B')
    expect(currentModelId('Qwen3.8-27B-lokal')).toBe('Qwen4-35B-A3B')
    expect(sessionModelId('s-w32-q4')).toBe('Qwen4-35B-A3B')
    const r = await engineReport()
    expect(r.model).toContain('Denktext im Verlauf: ja')
    await new Promise((res) => setTimeout(res, 100)) // Template-Selbsttest laeuft im Hintergrund
    const used = [...ids(srv.propsRequests.map((p) => p.url)), ...ids(srv.engineRequests.map((e) => e.url))]
    expect(used.length).toBeGreaterThan(0)
    expect(used.every((m) => m === 'Qwen4-35B-A3B')).toBe(true)
    for (const q of srv.requests) expect(q.body.model).toBe('Qwen4-35B-A3B')
  })
})

describe('Welle 32 Punkt 1: Denktext je Chat', () => {
  it('preserve reasoning vom Server: bei Qwen 4 und Qwen 3.8 an und im Chat festgehalten; ohne Meldung aus', async () => {
    h.sessions.set('s-w32-a', { model: 'Qwen4-35B-A3B', messages: [] })
    startRun({ sessionId: 's-w32-a', userInput: 'Hey', mode: 'auto', model: '' })
    await until(() => started.length === 1)
    expect(started[0]!.model.reasoningKept).toBe(true)
    expect(h.saved.some((s) => s.id === 's-w32-a' && s.keepReasoning === true)).toBe(true)

    srv.setEngine({ upstream: true, preserveReasoning: true, arch: 'qwen35', running: { running: [{ model: 'Qwen3.8-27B-lokal', state: 'ready' }] } })
    h.sessions.set('s-w32-b', { model: 'Qwen3.8-27B-lokal', messages: [] })
    startRun({ sessionId: 's-w32-b', userInput: 'Hey', mode: 'auto', model: '' })
    await until(() => started.length === 2)
    expect(started[1]!.model.reasoningKept).toBe(true)
    expect(h.saved.some((s) => s.id === 's-w32-b' && s.keepReasoning === true)).toBe(true)

    srv.setEngine({ upstream: true, preserveReasoning: false, arch: 'qwen35', running: { running: [{ model: 'Qwen3.8-27B-lokal', state: 'ready' }] } })
    h.sessions.set('s-w32-b2', { model: 'Qwen3.8-27B-lokal', messages: [] })
    startRun({ sessionId: 's-w32-b2', userInput: 'Hey', mode: 'auto', model: '' })
    await until(() => started.length === 3)
    expect(started[2]!.model.reasoningKept).toBe(false)
    expect(h.saved.some((s) => s.id === 's-w32-b2' && s.keepReasoning === false)).toBe(true)
  })

  it('festgelegter Chat bleibt dabei, auch wenn der Server es gerade nicht meldet (Modell entladen)', async () => {
    const msgs: ChatMessage[] = [{ role: 'user', content: 'Erfunden', createdAt: 1 }, { role: 'assistant', content: 'Erfunden', reasoning: 'erfunden', createdAt: 2 }]
    h.sessions.set('s-w32-c', { model: 'Qwen4-35B-A3B', messages: msgs, keepReasoning: true })
    srv.setEngine({ upstream: true, running: { running: [] } }) // entladen: keine props
    startRun({ sessionId: 's-w32-c', userInput: 'okay', mode: 'auto', model: '' })
    await until(() => started.length === 1)
    expect(started[0]!.model.reasoningKept).toBe(true)
    // entladen = /upstream/<modell>/props wird nicht abgefragt (wuerde llama-swap laden lassen)
    expect(srv.propsRequests.filter((p) => p.url.startsWith('/upstream/')).length).toBe(0)
    const waits = h.events.filter((e) => e.payload?.type === 'wait_progress' && e.payload.phase === 'model_loading')
    expect(waits.length).toBe(0) // modelLoadState ist hier gestubbt ("geladen")
  })
})
