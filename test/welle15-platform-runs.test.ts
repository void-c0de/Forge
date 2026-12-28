// Welle 15 Punkt 8 (Main, runs.ts): Kennt der Modell-Server die gewuenschte Modell-ID nicht, nimmt der Auftrag das vorhandene
// Modell, meldet es (RunEvent model_fallback mit deutschem Hinweis) und merkt es in der Sitzung; Vorwaermen nutzt dasselbe Modell
// (sonst laege der Vorlauf im falschen Modell). Kein echter Server, kein Modell; der Agent ist gestubbt. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  saved: [] as { model: string }[],
  resolved: [] as string[],
  cwd: ''
}))
h.cwd = join(tmpdir(), 'erfunden-w15p')

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => {
    if (channel === 'run:event') h.events.push(payload as Record<string, unknown>)
  }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: true, chatPromptFreeze: false } } // Welle 46b: Prompt-Festhalten speichert sonst die (zustandslose) Attrappen-Sitzung zusaetzlich
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: 1, updatedAt: 1, messages: [], stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: () => undefined,
  saveSession: (s: { model: string }) => { h.saved.push({ model: s.model }) }
}))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', async () => {
  const { modelFallbackText } = await import('../src/core/model-fallback')
  return {
    modelLoadState: async () => 'loaded',
    modelFallbackText,
    // erfundener Server kennt nur "qwen-linux-erfunden" (und "vorhanden")
    resolveModelId: async (_d: unknown, w: string) => {
      h.resolved.push(w)
      return w === 'qwen-linux-erfunden' || w === 'vorhanden' ? { id: w } : { id: 'qwen-linux-erfunden', fallbackFrom: w }
    }
  }
})
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, agent, listRuns, prewarmSession } from '../src/main/runs'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => {
  h.events.length = 0
  h.saved.length = 0
  h.resolved.length = 0
  vi.restoreAllMocks()
})

describe('Welle 15 Punkt 8: Modell-ID-Rueckfall im Auftrag', () => {
  it('fehlende ID -> Auftrag nutzt das vorhandene Modell, Ereignis model_fallback mit Hinweis, Sitzung merkt sich das Modell', async () => {
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const { runId } = startRun({ sessionId: 's-w15p', userInput: 'Erfundene Aufgabe', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
    expect(calls[0].model.model).toBe('qwen-linux-erfunden')
    const fb = h.events.filter((e) => e.type === 'model_fallback')
    expect(fb).toEqual([{ type: 'model_fallback', runId, wanted: 'Qwen3.8-27B-lokal', used: 'qwen-linux-erfunden', text: expect.stringMatching(/^Modell „Qwen3.8-27B-lokal“ gibt es auf dem Modell-Server nicht – Forge nutzt „qwen-linux-erfunden“/) }])
    expect(h.saved).toContainEqual({ model: 'qwen-linux-erfunden' })
    // Reihenfolge: Hinweis vor dem Start des Agenten (vor allen Lauf-Ereignissen)
    expect(h.events.findIndex((e) => e.type === 'model_fallback')).toBeLessThan(h.events.findIndex((e) => e.type === 'done'))
  })

  it('vorhandene ID -> kein Hinweis, Modell unveraendert', async () => {
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w15p', userInput: 'Erfundene Aufgabe', mode: 'auto', model: 'vorhanden' })
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
    expect(calls[0].model.model).toBe('vorhanden')
    expect(h.events.some((e) => e.type === 'model_fallback')).toBe(false)
  })

  it('Vorwaermen nimmt dasselbe Modell wie der naechste Auftrag (still, ohne Hinweis)', async () => {
    let model = ''
    vi.spyOn(agent, 'prewarm').mockImplementation(async (o: RunOptions) => { model = o.model.model; return { ok: true } })
    const r = await prewarmSession({ sessionId: 's-w15p', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    expect(r.ok).toBe(true)
    expect(model).toBe('qwen-linux-erfunden')
    expect(h.resolved).toContain('Qwen3.8-27B-lokal')
    expect(h.events.some((e) => e.type === 'model_fallback')).toBe(false)
  })
})
