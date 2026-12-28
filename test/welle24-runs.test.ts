// Welle 24 (Main, runs.ts): Lesebestaetigung - die Benutzer-Nachricht des Laufs wird als "gesendet" gespeichert und gemeldet,
// beim ersten Einlese-Fortschritt "gelesen" (gespeichert + Ereignis 'delivery'), beim Fehlstart "nicht zugestellt". Zusatz: Endgrund
// und "Weiter" stehen in der Laufliste (die App zeigt die Karte auch, wenn sie das Ende verpasst hat). Agent gestubbt, kein Modell,
// nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { RunOptions, RunEvent, Settings, ChatMessage, MessageDelivery } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as { channel: string; payload: Record<string, unknown> }[],
  appended: [] as ChatMessage[],
  deliveries: [] as { id: string; e: { runId: string; createdAt: number; state: MessageDelivery } }[],
  settings: null as unknown as Settings,
  cwd: '/tmp/erfunden-w24'
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => { h.events.push({ channel, payload: payload as Record<string, unknown> }) }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }),
  applyAutoTitle: () => null, // Welle 26b
  appendMessages: (_id: string, m: ChatMessage[]) => { h.appended.push(...m) },
  saveSession: () => undefined,
  setMessageDelivery: (id: string, e: { runId: string; createdAt: number; state: MessageDelivery }) => { h.deliveries.push({ id, e }); return true }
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

import { startRun, listRuns, agent } from '../src/main/runs'
import { IPC } from '../src/core/ipc-channels'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const runEvents = (): Record<string, unknown>[] => h.events.filter((e) => e.channel === IPC.RUN_EVENT).map((e) => e.payload)

beforeEach(() => {
  h.events.length = 0
  h.appended.length = 0
  h.deliveries.length = 0
  vi.restoreAllMocks()
})

function stub(script: (o: RunOptions, emit: (e: RunEvent) => void) => void): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => { script(o, onEvent) })
}

describe('Welle 24: Lesebestaetigung im Main-Prozess', () => {
  it('gesendet -> gelesen: gespeichert und an alle Geraete gemeldet; Endgrund + "Weiter" in der Laufliste', async () => {
    stub((o, emit) => {
      emit({ type: 'message', runId: o.runId, message: { role: 'user', content: 'Erfundene Aufgabe', createdAt: 4242, runId: o.runId } })
      emit({ type: 'wait_progress', runId: o.runId, phase: 'prompt', processed: 5, total: 50 })
      emit({ type: 'token', runId: o.runId, text: 'ok', channel: 'content' })
      emit({ type: 'done', runId: o.runId, status: 'incomplete', finalMessage: 'x', verifyGreen: false, reason: 'round_limit', canContinue: true })
    })
    const { runId } = startRun({ sessionId: 's-w24', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => listRuns().some((r) => r.runId === runId && r.status === 'incomplete'))
    expect(h.appended[0].delivery).toBe('sent') // gespeichert als "gesendet"
    const msg = runEvents().find((e) => e.type === 'message') as { message: ChatMessage }
    expect(msg.message.delivery).toBe('sent')
    expect(h.deliveries).toEqual([{ id: 's-w24', e: { runId, createdAt: 4242, state: 'read' } }])
    const dl = runEvents().filter((e) => e.type === 'delivery')
    expect(dl).toEqual([{ type: 'delivery', runId, createdAt: 4242, state: 'read' }])
    // Ereignis kommt vor dem Einlese-Fortschritt, der es ausloeste, raus
    const types = runEvents().map((e) => e.type)
    expect(types.indexOf('delivery')).toBeLessThan(types.indexOf('wait_progress'))
    expect(listRuns().find((r) => r.runId === runId)).toMatchObject({ endReason: 'round_limit', canContinue: true })
  })

  it('Fehlstart nach der Nachricht -> nicht zugestellt; error canContinue steht mit Text in der Laufliste', async () => {
    stub((o, emit) => {
      emit({ type: 'message', runId: o.runId, message: { role: 'user', content: 'Erfunden', createdAt: 77, runId: o.runId } })
      emit({ type: 'error', runId: o.runId, message: 'Server nicht erreichbar (erfunden)', detail: 'HTTP 503: {}', fatal: true })
    })
    const { runId } = startRun({ sessionId: 's-w24b', userInput: 'Erfunden', mode: 'auto', model: '' })
    await until(() => listRuns().some((r) => r.runId === runId && r.status === 'error'))
    expect(h.deliveries.map((d) => d.e.state)).toEqual(['failed'])
    expect(listRuns().find((r) => r.runId === runId)).toMatchObject({ canContinue: false, endMessage: 'Server nicht erreichbar (erfunden)', endDetail: 'HTTP 503: {}' })
  })

  it('zwei Auftraege nacheinander: der zweite steht als wartend da, seine Zeit beginnt erst, wenn er dran ist', async () => {
    const enden: (() => void)[] = []
    vi.spyOn(agent, 'startRun').mockImplementation((o: RunOptions, emit: (e: RunEvent) => void) => new Promise<void>((r) => { enden.push(() => { emit({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false }); r() }) }))
    const wo = (id: string): ReturnType<typeof listRuns>[number] => listRuns().find((r) => r.runId === id)!
    const eins = startRun({ sessionId: 's-eins', userInput: 'Erfunden eins', mode: 'auto', model: '' }).runId
    await until(() => enden.length === 1)
    const zwei = startRun({ sessionId: 's-zwei', userInput: 'Erfunden zwei', mode: 'auto', model: '' }).runId
    const gesendet = wo(zwei).startedAt
    await new Promise((r) => setTimeout(r, 120))
    expect([wo(eins).status, wo(zwei).status]).toEqual(['running', 'queued'])
    enden[0]!()
    await until(() => enden.length === 2)
    expect(wo(zwei).status).toBe('running')
    expect(wo(zwei).startedAt - gesendet).toBeGreaterThanOrEqual(115)
    enden[1]!()
    await until(() => wo(zwei).status === 'success')
  })
})
