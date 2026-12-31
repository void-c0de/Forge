// Welle 47 "Jetzt senden" (Main, runs.ts): wartende Steuer-Nachricht sofort einspeisen. Der Agent ist gestubbt; geprueft wird, dass
// nur agent.interrupt (Modellanfrage) und nie agent.abort (Lauf) aufgerufen wird. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { RunOptions, RunEvent, Settings, ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  saved: [] as Settings[],
  messages: [] as ChatMessage[],
  cwd: process.platform === 'win32' ? 'C:/tmp/erfunden-w47' : '/tmp/erfunden-w47'
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => {
    if (channel === 'run:event') h.events.push(payload as Record<string, unknown>)
  }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], zwischenantwort: false /* Welle 84: hier geht es um den Weg ohne Antwort zwischendurch */ } }
  return {
    loadSettings: () => h.settings,
    saveSettings: (s: Settings) => { h.settings = s; h.saved.push(s); return s },
    dataDir: () => h.cwd
  }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: h.messages, stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: () => undefined,
  saveSession: () => undefined
}))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: (paths: string[]) => paths.map((p) => ({ path: p, name: p.split('/').pop(), content: 'erfunden', truncated: false, chars: 8 })) }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, steerRun, steerNow, agent, listRuns } from '../src/main/runs'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const ofRun = (runId: string, type: string) => h.events.filter((e) => e.runId === runId && e.type === type)

beforeEach(() => {
  h.events.length = 0
  h.messages = []
  vi.restoreAllMocks()
})

describe('Welle 47: Jetzt senden (Main)', () => {
  it('wartende Nachricht: steerNow unterbricht nur die Modellanfrage; unbekannte id -> ok false; kein Abbruch, kein Folgeauftrag', async () => {
    let gate: (() => void) | null = null
    const taken: unknown[] = []
    const calls: RunOptions[] = []
    const interrupts: string[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      await new Promise<void>((r) => { gate = r })
      taken.push(...o.steer!.take())
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const abort = vi.spyOn(agent, 'abort').mockImplementation(() => undefined)
    vi.spyOn(agent, 'interrupt').mockImplementation((runId: string) => { interrupts.push(runId); return true })
    const { runId } = startRun({ sessionId: 's-w47', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => gate !== null)
    const r = steerRun({ runId, text: 'Erfundener Hinweis' })
    expect(r.ok).toBe(true)
    expect(interrupts).toEqual([]) // Enter allein unterbricht nichts (Welle 14 bleibt)
    expect(steerNow({ runId, id: 'gibt-es-nicht' })).toMatchObject({ ok: false })
    expect(steerNow({ runId: 'gibt-es-nicht', id: r.id! })).toMatchObject({ ok: false })
    expect(steerNow({ runId, id: r.id! })).toEqual({ ok: true })
    expect(interrupts).toEqual([runId])
    gate!()
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
    expect(abort).not.toHaveBeenCalled()
    expect(taken).toEqual([{ id: r.id, text: 'Erfundener Hinweis' }])
    expect(ofRun(runId, 'done').map((d) => d.status)).toEqual(['success'])
    await new Promise((res) => setTimeout(res, 30))
    expect(calls).toHaveLength(1) // genau ein Lauf, kein Folgeauftrag
    expect(steerNow({ runId, id: r.id! })).toMatchObject({ ok: false }) // schon eingespeist
  })

  it('steerRun mit now (Umschalt+Strg+Enter): einreihen und sofort unterbrechen', async () => {
    let gate: (() => void) | null = null
    const interrupts: string[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      await new Promise<void>((r) => { gate = r })
      o.steer!.take()
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    vi.spyOn(agent, 'interrupt').mockImplementation((runId: string) => { interrupts.push(runId); return true })
    const { runId } = startRun({ sessionId: 's-w47b', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => gate !== null)
    const r = steerRun({ runId, text: 'Sofort bitte', now: true })
    expect(r.ok).toBe(true)
    expect(ofRun(runId, 'steer')).toEqual([{ type: 'steer', runId, id: r.id, text: 'Sofort bitte', state: 'pending' }])
    expect(interrupts).toEqual([runId])
    gate!()
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
  })
})

