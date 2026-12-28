// Welle 14 Teil 2 (Main, runs.ts): Antwort mit ausgewaehlten Aenderungsbloecken erreicht den Agenten als PermissionDecision,
// globale FORGE.md aus dem Datenordner geht als RunOptions.globalRules mit (abschaltbar). Agent gestubbt, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings, ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  messages: [] as ChatMessage[],
  dir: ''
}))
h.dir = mkdtempSync(join(tmpdir(), 'forge-w14b-runs-'))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: () => undefined }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => { h.settings = s; return s }, dataDir: () => h.dir }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.dir, mode: 'manual', model: 'm', createdAt: 1, updatedAt: 1, messages: h.messages, stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: () => undefined,
  saveSession: () => undefined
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

import { startRun, replyPermission, agent } from '../src/main/runs'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => {
  h.messages = []
  vi.restoreAllMocks()
})
afterAll(() => rmSync(h.dir, { recursive: true, force: true }))

describe('Welle 14 Teil 2: Antwort mit Aenderungsbloecken (Main)', () => {
  it('hunks bei write_file -> { allow, hunks } (ohne Dubletten/ungueltige IDs); bei Befehlen und ohne hunks -> true/false', async () => {
    const results: unknown[] = []
    let opts: RunOptions | null = null
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      opts = o
      results.push(await o.askPermission!({ id: 'w1', name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }))
      results.push(await o.askPermission!({ id: 'w2', name: 'edit_file', arguments: { path: 'a.txt', start_line: 1, end_line: 1, new_content: 'y' } }))
      results.push(await o.askPermission!({ id: 'c1', name: 'run_command', arguments: { command: 'npm test' } }))
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w14b', userInput: 'Erfundene Aufgabe', mode: 'manual', model: '' })
    await until(() => opts !== null)
    await new Promise((r) => setTimeout(r, 10))
    replyPermission({ runId, callId: 'w1', allow: true, always: false, hunks: [1, 1, -2, 0.5, 3] })
    await until(() => results.length === 1)
    expect(results[0]).toEqual({ allow: true, hunks: [1, 3] })
    replyPermission({ runId, callId: 'w2', allow: false, always: false, hunks: [0] })
    await until(() => results.length === 2)
    expect(results[1]).toBe(false)
    replyPermission({ runId, callId: 'c1', allow: true, always: false, hunks: [0] })
    await until(() => results.length === 3)
    expect(results[2]).toBe(true)
  })

  it('globale FORGE.md aus dem Datenordner geht als globalRules mit; Einstellung aus -> nichts', async () => {
    writeFileSync(join(h.dir, 'FORGE.md'), '- Erfundene globale Regel\n')
    const seen: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      seen.push(o)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    startRun({ sessionId: 's-w14b', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => seen.length === 1)
    expect(seen[0].ruleFiles).toBe(true)
    expect(seen[0].globalRules).toBe('- Erfundene globale Regel\n')
    h.settings = { ...h.settings, agent: { ...h.settings.agent, ruleFiles: false } }
    startRun({ sessionId: 's-w14b', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => seen.length === 2)
    expect(seen[1].ruleFiles).toBe(false)
    expect(seen[1].globalRules).toBe('')
  })
})
