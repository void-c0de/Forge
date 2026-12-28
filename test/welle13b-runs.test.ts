// Pruefung Welle 13b (Main, runs.ts): "Stopp" wirkt auch, solange der Auftrag noch vor dem Agenten steht - waehrend
// "Modell wird geladen" (frisch gestarteter Server, /upstream/<modell>/health mit Geduld). Vorher kannte agent.abort den Lauf noch
// nicht und der Auftrag lief nach dem Laden trotzdem los. Kein echter Server, kein Modell; nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({
  events: [] as { type: string; runId?: string; status?: string; message?: string }[],
  healthSignal: null as AbortSignal | null | undefined,
  healthCalls: 0,
  cwd: ''
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => {
    if (channel === 'run:event') h.events.push(payload as never)
  }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const s = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: true }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false } }
  return { loadSettings: () => s, saveSettings: () => s, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: () => undefined,
  saveSession: () => undefined
}))
vi.mock('../src/main/services', () => ({
  memoryStore: {},
  usageStore: { record: () => undefined },
  // Server aus -> Forge startet ihn (Mock), danach wartet der Auftrag auf das Modell
  serverManager: { status: async () => ({ state: 'stopped' }), start: async () => ({ ok: true, status: { state: 'running' } }) }
}))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({
  // "Modell wird geladen": endet erst mit dem Abbruch (oder nach 300 ms - dann liefe ohne Abbruch-Signal der Agent los)
  modelHealthy: (_cfg: unknown, o: { signal?: AbortSignal } = {}) => {
    h.healthCalls++
    h.healthSignal = o.signal
    return new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(true), 300)
      o.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(false) }, { once: true })
    })
  }
}))

import { startRun, abortRun, agent, gpuSlot, listRuns } from '../src/main/runs'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('Pruefung 13b: Abbruch vor dem Agenten-Start', () => {
  it('Stopp waehrend "Modell wird geladen" beendet den Auftrag sofort (aborted), der Agent startet nie, der GPU-Slot wird frei', async () => {
    h.cwd = mkdtempSync(join(tmpdir(), 'forge-runs13b-'))
    const spy = vi.spyOn(agent, 'startRun').mockImplementation(async () => undefined)
    const { runId } = startRun({ sessionId: 's-erfunden', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => h.healthCalls > 0)
    expect(h.healthSignal).toBeInstanceOf(AbortSignal) // das Warten auf das Modell ist abbrechbar
    expect(h.events.some((e) => e.type === 'error' && /Modell wird geladen/.test(e.message ?? ''))).toBe(true)
    abortRun(runId)
    await until(() => h.events.some((e) => e.type === 'done' && e.runId === runId))
    expect(h.events.find((e) => e.type === 'done' && e.runId === runId)?.status).toBe('aborted')
    await new Promise((r) => setTimeout(r, 350)) // auch nach Ablauf der Ladezeit startet nichts mehr
    expect(spy).not.toHaveBeenCalled()
    await until(() => gpuSlot.holder() === null)
    expect(listRuns().find((r) => r.runId === runId)?.status).toBe('aborted')
    spy.mockRestore()
  })
})
