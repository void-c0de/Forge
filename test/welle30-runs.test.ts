// Welle 30 (Main, runs.ts): Nutzer-Lauf hat Vorrang. Halter des GPU-Slots erscheint in der Wartezeile ("Wartet auf …"), Lernen und
// Nachwaermen weichen einem Auftrag sofort, beim Pruefer gilt die Einstellung (fragen / pausieren / abwarten) samt "Antwort merken",
// Warmhalten nur mit Einstellung, ohne Lauf und bei freiem Slot. Kein echter Server, kein Modell; der Agent ist gestubbt. Erfundene Daten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings, ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as { channel: string; payload: Record<string, unknown> }[],
  settings: null as unknown as Settings,
  saved: [] as Settings[],
  free: [] as number[],
  cwd: ''
}))
h.cwd = join(tmpdir(), 'erfunden-w30')

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => { h.events.push({ channel, payload: payload as Record<string, unknown> }) }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, baseUrl: 'http://127.0.0.1:9' }, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => { h.saved.push(s); h.settings = s; return s }, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
const MSGS: ChatMessage[] = [{ role: 'user', content: 'Erfundene Frage', createdAt: 1 }, { role: 'assistant', content: 'Erfundene Antwort', createdAt: 2 }]
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: id.startsWith('warm') ? MSGS : [], stats: null }),
  applyAutoTitle: () => null,
  appendMessages: () => undefined,
  saveSession: () => undefined,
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
vi.mock('../src/core/llm/wait-watch', async (orig) => ({ ...(await orig<typeof import('../src/core/llm/wait-watch')>()), serverFree: async () => { h.free.push(Date.now()); return true } }))

import { startRun, agent, gpuSlot, replyGpuYield, keepWarmTick, holderName, abortRun } from '../src/main/runs'
import { ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const waits = (runId: string) => h.events.filter((e) => e.channel === IPC.RUN_EVENT && e.payload?.type === 'wait_progress' && e.payload.runId === runId).map((e) => e.payload)
let started: RunOptions[] = []

beforeEach(() => {
  h.events.length = 0
  h.saved.length = 0
  h.free.length = 0
  started = []
  vi.restoreAllMocks()
  h.settings = { ...h.settings, agent: { ...h.settings.agent, prueferYield: 'ask', keepWarm: false } }
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    started.push(o)
    onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: 'ok', verifyGreen: true })
  })
})

describe('Welle 30 Punkt 2: Auftrag hat Vorrang', () => {
  it('Halter (Prüfer) erscheint in der Wartezeile mit Frage; "Pausieren" + "Antwort merken" verdraengt ihn und speichert die Einstellung', async () => {
    let preempted = 0
    const rel = await gpuSlot.acquire('Prüfer', undefined, { onPreempt: () => { preempted++; rel() } })
    const { runId } = startRun({ sessionId: 's-w30-a', userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
    const w = waits(runId)
    expect(w[0]).toMatchObject({ phase: 'gpu_wait', holder: 'Prüfer', detail: holderName('Prüfer'), preemptible: true, ask: true })
    expect(preempted).toBe(0)
    await new Promise((r) => setTimeout(r, 600)) // Wartephasen unter 0,5 s zaehlen nicht
    expect(replyGpuYield({ runId, pause: true, remember: true })).toBe(true)
    expect(preempted).toBe(1)
    expect(h.saved.at(-1)?.agent.prueferYield).toBe('pause')
    await until(() => started.length === 1)
    // nach dem Abbruch: /slots-Pruefung, Wartephase an den Agenten, Beobachtung eingeschaltet
    expect(h.free.length).toBeGreaterThan(0)
    expect(started[0].waitWatch).toBe(true)
    expect(started[0].waitPhases?.[0]).toMatchObject({ phase: 'gpu_wait' })
  })

  it('Einstellung "pausieren": Prüfer wird ohne Frage pausiert; "abwarten": nichts wird verdraengt, keine Frage', async () => {
    h.settings = { ...h.settings, agent: { ...h.settings.agent, prueferYield: 'pause' } }
    let preempted = 0
    const rel = await gpuSlot.acquire('Prüfer', undefined, { onPreempt: () => { preempted++; rel() } })
    startRun({ sessionId: 's-w30-b', userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
    expect(preempted).toBe(1)
    await until(() => started.length === 1)

    h.settings = { ...h.settings, agent: { ...h.settings.agent, prueferYield: 'wait' } }
    let p2 = 0
    const rel2 = await gpuSlot.acquire('Prüfer', undefined, { onPreempt: () => { p2++; rel2() } })
    const { runId } = startRun({ sessionId: 's-w30-c', userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
    expect(p2).toBe(0)
    expect(waits(runId)[0]).toMatchObject({ phase: 'gpu_wait', holder: 'Prüfer' })
    expect(waits(runId)[0].ask).toBeUndefined()
    rel2()
    await until(() => started.length === 2)
    expect(replyGpuYield({ runId, pause: true })).toBe(false) // wartet nicht mehr
  })

  it('ein startender Auftrag bricht Lernen und Nachwärmen sofort ab', async () => {
    for (const label of ['Lernen', 'Nachwärmen']) {
      started = []
      let preempted = 0
      const rel = await gpuSlot.acquire(label, undefined, { onPreempt: () => { preempted++; setTimeout(rel, 10) } })
      startRun({ sessionId: `s-w30-${label}`, userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
      expect(preempted).toBe(1)
      await until(() => started.length === 1)
    }
  })

  it('Stopp waehrend des Wartens beendet den Lauf, der Halter bleibt unberuehrt', async () => {
    const rel = await gpuSlot.acquire('Zusammenfassen')
    const { runId } = startRun({ sessionId: 's-w30-d', userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
    expect(waits(runId)[0]).toMatchObject({ phase: 'gpu_wait', holder: 'Zusammenfassen', preemptible: false })
    abortRun(runId)
    await until(() => h.events.some((e) => e.payload?.type === 'done' && e.payload.runId === runId))
    expect(gpuSlot.holder()).toBe('Zusammenfassen')
    rel()
  })

  it('Kanal fuer die App freigegeben', () => {
    expect(ALLOWED_CALLS.has(IPC.RUN_GPU_YIELD)).toBe(true)
  })
})

describe('Welle 30 Punkt 4: Modell warm halten', () => {
  it('nur mit Einstellung (Standard aus), ohne Lauf und bei freiem Slot; sendet das Praefix der zuletzt aktiven Sitzung', async () => {
    const warm = vi.spyOn(agent, 'prewarm').mockResolvedValue({ ok: true, promptTokens: 100 })
    startRun({ sessionId: 'warm-1', userInput: 'Erfundener Auftrag', mode: 'auto', model: '' })
    await until(() => started.length === 1)
    await until(() => !gpuSlot.holder())
    await new Promise((r) => setTimeout(r, 20))
    warm.mockClear()
    expect(await keepWarmTick()).toEqual({ ok: false, skipped: 'off' })
    expect(warm).not.toHaveBeenCalled()
    h.settings = { ...h.settings, agent: { ...h.settings.agent, keepWarm: true } }
    const rel = await gpuSlot.acquire('Lernen')
    expect(await keepWarmTick()).toEqual({ ok: false, skipped: 'busy' })
    rel()
    const r = await keepWarmTick()
    expect(r.ok).toBe(true)
    expect(warm).toHaveBeenCalledTimes(1)
    const o = warm.mock.calls[0][0] as RunOptions
    expect(o.sessionId).toBe('warm-1')
    expect(o.messages).toEqual(MSGS) // genau der bisherige Verlauf (haengt nur an)
    expect((warm.mock.calls[0][2] as { onlyIfCold?: boolean }).onlyIfCold).toBeUndefined()
  })
})
