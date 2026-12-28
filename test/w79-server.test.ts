// Welle 79, Hauptprozess: „Stoppen“ wirkt sofort, auch solange der Modell-Server erst startet; der Grund eines gescheiterten Starts bleibt am
// Auftrag; Zwischenstände sind keine Fehler. Kein echter Server, kein Modell; nur erfundene Testdaten.
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  starts: 0,
  start: (async () => ({ ok: true, status: { state: 'running' } })) as () => Promise<unknown>,
  cwd: ''
}))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (channel: string, payload: unknown) => { if (channel === 'run:event') h.events.push(payload as never) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const s = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: true }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false } }
  return { loadSettings: () => s, saveSettings: () => s, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner',
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }),
  applyAutoTitle: () => null, appendMessages: () => undefined, saveSession: () => undefined
}))
vi.mock('../src/main/services', () => ({
  memoryStore: {}, usageStore: { record: () => undefined },
  serverManager: { status: async () => ({ state: 'stopped' }), start: () => { h.starts++; return h.start() } }
}))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, abortRun, agent, gpuSlot, listRuns } from '../src/main/runs'

const von = (runId: string): RunEvent[] => h.events.filter((e) => e.runId === runId) as RunEvent[]
const bis = (f: () => void): Promise<void> => vi.waitFor(f, { timeout: 5000, interval: 5 })
const auftrag = (): string => startRun({ sessionId: 's-erfunden', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' }).runId
beforeEach(() => { h.events.length = 0; h.starts = 0; h.cwd = mkdtempSync(join(tmpdir(), 'forge-w79-')); vi.spyOn(agent, 'startRun').mockImplementation(async () => undefined) })

describe('Modell-Server startet', () => {
  it('„Stoppen“ wirkt sofort, der Startversuch läuft im Hintergrund weiter', async () => {
    h.start = () => new Promise(() => undefined) // kommt nie hoch
    const id = auftrag()
    await bis(() => expect(h.starts).toBe(1))
    expect(von(id)).toMatchObject([
      { type: 'error', message: 'Der Modell-Server startet. Dein Auftrag beginnt danach von selbst.', fatal: false, hinweis: true },
      { type: 'wait_progress', phase: 'prep', detail: 'Server-Start' } // steht sofort in der Wartezeile, nicht erst nach 2 s
    ])
    const t0 = Date.now()
    abortRun(id)
    await bis(() => expect(von(id).at(-1)).toMatchObject({ type: 'done', status: 'aborted' }))
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(von(id).filter((e) => e.type === 'error' && e.fatal)).toEqual([])
    expect(agent.startRun).not.toHaveBeenCalled()
    await bis(() => expect(gpuSlot.holder()).toBeNull())
    expect(listRuns().find((r) => r.runId === id)).toMatchObject({ status: 'aborted' })
  })
  it('kommt er nicht hoch, bleibt der Grund am Auftrag', async () => {
    h.start = async () => ({ ok: false, status: { state: 'stopped' }, error: { code: 'not_found', message: 'llama-swap nicht gefunden: /x.', hint: 'Den Pfad stellst du ein.' } })
    const id = auftrag()
    await bis(() => expect(listRuns().find((r) => r.runId === id)?.status).toBe('error'))
    expect(von(id).at(-1)).toMatchObject({ type: 'error', fatal: true, server: true, message: 'llama-swap nicht gefunden: /x. Den Pfad stellst du ein.' })
    expect(listRuns().find((r) => r.runId === id)!.endMessage).toBe('llama-swap nicht gefunden: /x. Den Pfad stellst du ein.')
  })
  it('danach lädt das Modell: auch das ist ein Zwischenstand und endet, bevor der Auftrag beginnt', async () => {
    h.start = async () => ({ ok: true, status: { state: 'running' } })
    const id = auftrag()
    await bis(() => expect(agent.startRun).toHaveBeenCalled())
    const l = von(id)
    expect(l.filter((e) => e.type === 'error').every((e) => e.type === 'error' && !!e.hinweis && !e.fatal)).toBe(true)
    expect(l.filter((e) => e.type === 'wait_progress')).toMatchObject([{ phase: 'prep', detail: 'Server-Start' }, { phase: 'model_loading' }, { phase: 'model_loading', detail: 'ende' }])
  })
})
