// Gegenpruefung Welle 15 Punkt 8 (Main, runs.ts): Beim Modell-Rueckfall merkt sich die Sitzung das genutzte Modell. Zwischen dem
// Lesen der Sitzung am Auftragsbeginn und diesem Speichern liegen Serverstart und Modellabfrage (bis zu Minuten). Ein in dieser
// Zeit umbenannter/angehefteter Chat darf dabei NICHT auf den alten Stand zurueckfallen (vorher: altes Objekt gespeichert).
// Kein echter Server, kein Modell; Agent gestubbt. Nur erfundene Testdaten.
import { describe, it, expect, vi } from 'vitest'
import type { RunOptions, RunEvent, Settings } from '../src/core/types'

interface FakeSession { id: string; title: string; pinned?: boolean; cwd: string; mode: string; model: string; createdAt: number; updatedAt: number; messages: unknown[]; stats: null }

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  store: new Map<string, FakeSession>(),
  cwd: '/tmp/erfunden-w15g'
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => {
    if (channel === 'run:event') h.events.push(payload as Record<string, unknown>)
  }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: false } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
// Sitzungen wie auf der Platte: jedes getSession liefert eine frische Kopie, saveSession schreibt das uebergebene Objekt
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => {
    const s = h.store.get(id)
    if (!s) throw new Error('Sitzung nicht gefunden: ' + id)
    return structuredClone(s)
  },
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: () => undefined,
  saveSession: (s: FakeSession) => { h.store.set(s.id, structuredClone(s)) }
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
    // Waehrend der (langsamen) Modellabfrage benennt der Benutzer den Chat um und heftet ihn an (anderes Fenster/Handy)
    resolveModelId: async (_d: unknown, w: string) => {
      const s = h.store.get('s-w15g')!
      h.store.set('s-w15g', { ...s, title: 'Umbenannt waehrenddessen', pinned: true })
      await new Promise((r) => setTimeout(r, 5))
      return w === 'qwen-da-erfunden' ? { id: w } : { id: 'qwen-da-erfunden', fallbackFrom: w }
    }
  }
})
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, agent, listRuns } from '../src/main/runs'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('Gegenpruefung Welle 15: Modell-Rueckfall speichert die Sitzung frisch', () => {
  it('Umbenennen/Anheften waehrend Serverstart und Modellabfrage bleibt erhalten; Modell = genutztes', async () => {
    h.store.set('s-w15g', { id: 's-w15g', title: 'Erfundener Chat', cwd: h.cwd, mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: 1, updatedAt: 1, messages: [], stats: null })
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const { runId } = startRun({ sessionId: 's-w15g', userInput: 'Erfundene Aufgabe', mode: 'auto', model: 'Qwen3.8-27B-lokal' })
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
    expect(calls[0].model.model).toBe('qwen-da-erfunden')
    const saved = h.store.get('s-w15g')!
    expect(saved.model).toBe('qwen-da-erfunden')
    expect(saved.title).toBe('Umbenannt waehrenddessen')
    expect(saved.pinned).toBe(true)
    expect(h.events.filter((e) => e.type === 'model_fallback')).toHaveLength(1)
  })
})
