// Welle 48b (Main, runs.ts): Punkt 2 - Titel-Regel (ui.modelTitle) je Chat festgehalten (Umschalten gilt nur fuer neue Chats; der
// direkte Stil steht seit Welle 72 im eingefrorenen Prompt-Anfang, ein Umschalten kommt als Hinweis - test/w72a-*.test.ts); Punkt 3 - Verdrahtung des Chat-Caches (chat-slots.ts) in runs.ts: Wechsel A -> B -> A
// sichert/laedt die Slot-Dateien, beim Beenden wird der aktive Chat gesichert. Agent gestubbt, Server = Mock (Slot sichern/laden,
// /running mit --slot-save-path). Ausschliesslich erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterAll, beforeAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings, Session, PrewarmResult } from '../src/core/types'
import { startMockServer, type MockServer } from './mock-server'

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  dir: '',
  sessions: new Map<string, Session>()
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: () => undefined }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, model: { ...DEFAULT_SETTINGS.model, model: 'm' }, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => h.dir }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => {
    const s = h.sessions.get(id)
    if (!s) throw new Error(`Sitzung ${id} fehlt`)
    return structuredClone(s)
  },
  applyAutoTitle: () => null,
  applyModelTitle: () => null,
  appendMessages: () => undefined,
  saveSession: (s: Session) => { h.sessions.set(s.id, structuredClone(s)) },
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

import { startRun, agent, chatSlots, prewarmSession, saveChatSlotOnQuit, chatPromptFlags, freezeChatPrompt } from '../src/main/runs'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { promptSegments, recordSentPrompt, resetKvRegistry } from '../src/core/llm/kvcache'
import { slotKey } from '../src/core/llm/openai-client'
import { chatSlotFile } from '../src/main/chat-slots'

let srv: MockServer
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const newSession = (id: string): Session => ({ id, title: `Erfundener Chat ${id}`, cwd: h.dir, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null })
let started: RunOptions[] = []
let warmed: RunOptions[] = []
/** Stub: der Lauf bzw. das Vorwaermen legt den Verlauf des Chats auf den Cache-Platz (wie der echte Request). */
const occupy = (o: RunOptions): void => {
  recordSentPrompt(slotKey(o.model), `main:${o.sessionId}`, promptSegments(o.model.model, '', [{ role: 'user', content: `Erfundener Verlauf ${o.sessionId}` }]))
}
let warmResult: PrewarmResult = { ok: true, promptTokens: 1000, cachedTokens: 950 }

beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w48b-runs-'))
  srv = await startMockServer([])
})
afterAll(async () => {
  await srv.close()
  rmSync(h.dir, { recursive: true, force: true })
})
beforeEach(() => {
  vi.restoreAllMocks()
  resetEngineRegistry()
  resetKvRegistry()
  started = []
  warmed = []
  warmResult = { ok: true, promptTokens: 1000, cachedTokens: 950 }
  for (const e of [...chatSlots.entries()]) chatSlots.forget(e.sessionId)
  h.sessions.clear()
  for (const id of ['chat-a', 'chat-b', 'chat-c']) h.sessions.set(id, newSession(id))
  h.settings = { ...h.settings, model: { ...h.settings.model, baseUrl: `${srv.url}/v1` }, ui: { ...h.settings.ui, modelTitle: true }, agent: { ...h.settings.agent, directStyle: true, chatPromptFreeze: true, chatSlots: true, prewarm: true } }
  srv.engineRequests.length = 0
  srv.setEngine({ running: { running: [{ model: 'm', state: 'ready', cmd: 'llama-server -m /erfunden/m.gguf --parallel 1 --slot-save-path /erfunden/slots' }] }, slots: true })
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    started.push(o)
    occupy(o)
    onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
  })
  vi.spyOn(agent, 'prewarm').mockImplementation(async (o: RunOptions) => {
    warmed.push(o)
    occupy(o)
    return warmResult
  })
})

const run = async (sessionId: string): Promise<RunOptions> => {
  const k = started.length
  startRun({ sessionId, userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
  await until(() => started.length === k + 1)
  await new Promise((r) => setTimeout(r, 15)) // Laufende verbuchen
  return started[k]!
}
/** Slot-Aktionen am Server (save/restore + Dateiname). */
const actions = (): string[] => srv.engineRequests.filter((r) => r.action === 'save' || r.action === 'restore').map((r) => `${r.action}:${String(r.body?.filename)}`)

describe('Welle 48b Punkt 2: Prompt-Schalter je Chat festgehalten', () => {
  it('erster Auftrag haelt fest; Umschalten aendert den Prompt laufender Chats nicht, neue Chats bekommen den neuen Wert', async () => {
    const a1 = await run('chat-a')
    expect(a1.modelTitle).toBe(true)
    expect(a1.directStyle).toBe(true)
    expect(h.sessions.get('chat-a')!.promptFlags).toEqual({ modelTitle: true })
    // Benutzer schaltet beides um
    h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: false }, agent: { ...h.settings.agent, directStyle: false } }
    const a2 = await run('chat-a')
    expect([a2.modelTitle, a2.directStyle]).toEqual([true, false])
    // Vorwaermen nutzt denselben Prompt wie der naechste Auftrag
    await prewarmSession({ sessionId: 'chat-a', mode: 'auto', model: '' })
    expect([warmed.at(-1)!.modelTitle, warmed.at(-1)!.directStyle]).toEqual([true, false])
    // neuer Chat: neue Werte, und die werden fuer ihn festgehalten
    const c1 = await run('chat-c')
    expect([c1.modelTitle, c1.directStyle]).toEqual([false, false])
    expect(h.sessions.get('chat-c')!.promptFlags).toEqual({ modelTitle: false })
  })

  it('Einstellung chatPromptFreeze aus: Umschalten wirkt sofort, nichts wird festgehalten', async () => {
    h.settings = { ...h.settings, agent: { ...h.settings.agent, chatPromptFreeze: false } }
    const a1 = await run('chat-a')
    expect(a1.modelTitle).toBe(true)
    expect(h.sessions.get('chat-a')!.promptFlags).toBeUndefined()
    h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: false } }
    expect((await run('chat-a')).modelTitle).toBe(false)
  })

  it('Hilfsfunktionen: fehlende Sitzung = Einstellungen; bestehender Wert wird nie ueberschrieben', () => {
    expect(chatPromptFlags('gibt-es-nicht', h.settings)).toEqual({ modelTitle: true, directStyle: true })
    expect(chatPromptFlags(undefined, h.settings)).toEqual({ modelTitle: true, directStyle: true })
    h.sessions.set('chat-a', { ...newSession('chat-a'), promptFlags: { modelTitle: false, directStyle: true } })
    freezeChatPrompt('chat-a', h.settings)
    expect(h.sessions.get('chat-a')!.promptFlags).toEqual({ modelTitle: false, directStyle: true })
    expect(chatPromptFlags('chat-a', h.settings)).toEqual({ modelTitle: false, directStyle: true })
    expect(() => freezeChatPrompt('gibt-es-nicht', h.settings)).not.toThrow()
  })
})

describe('Welle 48b Punkt 3: Chat-Cache (chat-slots.ts) in runs.ts verdrahtet', () => {
  it('Auftraege A -> B -> A: A gesichert, B gesichert, A geladen; beim Beenden A gesichert', async () => {
    await run('chat-a')
    expect(actions()).toEqual([])
    await run('chat-b')
    expect(actions()).toEqual([`save:${chatSlotFile('chat-a')}`])
    await run('chat-a')
    expect(actions()).toEqual([`save:${chatSlotFile('chat-a')}`, `save:${chatSlotFile('chat-b')}`, `restore:${chatSlotFile('chat-a')}`])
    expect(chatSlots.has('chat-b', 'm')).toBe(true)
    expect(chatSlots.has('chat-a', 'm')).toBe(false) // Sicherung verbraucht
    const quit = saveChatSlotOnQuit(2000)
    expect(quit).not.toBeNull()
    await quit
    expect(actions().at(-1)).toBe(`save:${chatSlotFile('chat-a')}`)
    expect(chatSlots.has('chat-a', 'm')).toBe(true)
  })

  it('Einstellung chatSlots aus bzw. Server ohne --slot-save-path: keine Slot-Aktionen, beim Beenden nichts zu tun', async () => {
    h.settings = { ...h.settings, agent: { ...h.settings.agent, chatSlots: false } }
    await run('chat-a')
    await run('chat-b')
    await run('chat-a')
    expect(saveChatSlotOnQuit(2000)).toBeNull()
    h.settings = { ...h.settings, agent: { ...h.settings.agent, chatSlots: true } }
    srv.setEngine({ running: { running: [{ model: 'm', state: 'ready', cmd: 'llama-server -m /erfunden/m.gguf --parallel 1' }] }, slots: true })
    await run('chat-b')
    await run('chat-a')
    expect(saveChatSlotOnQuit(2000)).toBeNull()
    expect(actions()).toEqual([])
  })

  it('Vorwaermen beim Chatwechsel: sichert, laedt und prueft die Trefferquote (zu niedrig -> bis zum Neustart aus)', async () => {
    await run('chat-a') // Engine-Werte (--slot-save-path) lesen, A liegt auf dem Platz
    await prewarmSession({ sessionId: 'chat-b', mode: 'auto', model: '' })
    expect(actions().at(-1)).toBe(`save:${chatSlotFile('chat-a')}`)
    const hits = chatSlots.hits
    await prewarmSession({ sessionId: 'chat-a', mode: 'auto', model: '' })
    expect(actions().slice(-2)).toEqual([`save:${chatSlotFile('chat-b')}`, `restore:${chatSlotFile('chat-a')}`])
    expect(chatSlots.hits).toBe(hits + 1)
    // Wechsel zu B: Sicherung von B laden, aber das Vorwaermen zeigt kaum Treffer -> Funktion aus, keine weiteren Slot-Aktionen
    warmResult = { ok: true, promptTokens: 1000, cachedTokens: 10 }
    await prewarmSession({ sessionId: 'chat-b', mode: 'auto', model: '' })
    expect(actions().slice(-2)).toEqual([`save:${chatSlotFile('chat-a')}`, `restore:${chatSlotFile('chat-b')}`])
    expect(chatSlots.disabled).toBe(true)
    const n = actions().length
    await run('chat-a')
    expect(saveChatSlotOnQuit(2000)).toBeNull()
    expect(actions().length).toBe(n)
  })
})

describe('Welle 86: offene Werkzeug-Aufrufe vor dem Start nachtragen (Absturz mitten in einer Runde)', () => {
  it('endet der gespeicherte Verlauf mit Aufrufen ohne Ergebnis, stehen die Ergebnisse vor dem Start hinten im Chat und im Auftrag', async () => {
    const offen: Session['messages'] = [
      { role: 'user', content: 'Erfundene Aufgabe davor', createdAt: 1 },
      { role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'write_file', arguments: { path: 'a.txt', content: 'a' } }, { id: 'c2', name: 'read_file', arguments: { path: 'a.txt' } }] },
      { role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'write_file', ok: true, createdAt: 3 }
    ]
    h.sessions.set('chat-a', { ...newSession('chat-a'), messages: structuredClone(offen) })
    const a = await run('chat-a')
    expect(a.messages.slice(0, 3)).toEqual(offen) // davor ändert sich nichts
    expect(a.messages.slice(3).map((m) => [m.role, m.toolCallId, m.ok, m.content.includes('nicht mehr ausgeführt')])).toEqual([['tool', 'c2', false, true]])
    expect(h.sessions.get('chat-a')!.messages.slice(0, 4)).toEqual(a.messages) // gespeichert, nicht nur für diesen Auftrag
    // vollständiger Verlauf: nichts kommt dazu
    h.sessions.set('chat-b', { ...newSession('chat-b'), messages: structuredClone(a.messages) })
    expect((await run('chat-b')).messages).toEqual(a.messages)
  })
})
