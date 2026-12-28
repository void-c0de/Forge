// Welle 18 C Punkt 11 (Main, runs.ts): Markierung laufender Auftraege - ab der ersten gespeicherten Nachricht im Datenordner,
// nach dem normalen Ende weg; wird Forge mitten im Lauf geschlossen (shutdownRuns), bleibt sie mit Grund "beendet" (Hinweis
// "Weiter" beim naechsten Start). Agent gestubbt, kein Modell, kein Server. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '' }))
h.dir = mkdtempSync(join(tmpdir(), 'forge-w18c-runs-'))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: () => undefined }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, hooks: false } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.dir }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.dir, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  workspaceRoot: () => h.dir, listProjects: () => [], // Welle 74: Pfad-Prüfung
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

import { startRun, agent, shutdownRuns, runMarker } from '../src/main/runs'
import { RUN_MARKER_FILE } from '../src/main/run-marker'

const file = join(h.dir, RUN_MARKER_FILE)
const marks = (): { active: { runId: string; quit?: boolean }[]; interrupted: unknown[] } => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { active: [], interrupted: [] })
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => { vi.restoreAllMocks() })
afterAll(() => { rmSync(h.dir, { recursive: true, force: true }) })

describe('Welle 18 C: Markierung laufender Auftraege (runs.ts)', () => {
  it('erst ab der ersten Nachricht markiert, nach dem Ende wieder weg', async () => {
    let gate: (() => void) | null = null
    let seenBefore = -1
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      seenBefore = marks().active.length // vor der ersten Nachricht: noch nichts
      onEvent({ type: 'message', runId: o.runId, message: { role: 'user', content: 'Erfundene Aufgabe', createdAt: 1 } })
      await new Promise<void>((r) => { gate = r })
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const { runId } = startRun({ sessionId: 's-w18c', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => gate !== null)
    expect(seenBefore).toBe(0)
    expect(marks().active.map((a) => a.runId)).toEqual([runId])
    gate!()
    await until(() => marks().active.length === 0)
    expect(runMarker.list()).toEqual([])
  })

  it('Forge wird mitten im Lauf geschlossen: Markierung bleibt mit quit (Hinweis "beendet" beim naechsten Start)', async () => {
    let started = false
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      onEvent({ type: 'message', runId: o.runId, message: { role: 'user', content: 'Erfundene lange Aufgabe', createdAt: 2 } })
      started = true
      await new Promise((r) => setTimeout(r, 30)) // shutdownRuns bricht ab; der Lauf endet danach
      onEvent({ type: 'done', runId: o.runId, status: 'aborted', finalMessage: '', verifyGreen: false })
    })
    vi.spyOn(agent, 'abort').mockImplementation(() => undefined)
    const { runId } = startRun({ sessionId: 's-w18c-2', userInput: 'Erfundene lange Aufgabe', mode: 'auto', model: '' })
    await until(() => started)
    shutdownRuns()
    await new Promise((r) => setTimeout(r, 80))
    const m = marks()
    expect(m.active).toMatchObject([{ runId, quit: true }])
  })
})
