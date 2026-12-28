// Welle 21 (Main, runs.ts + Fernzugriff): Rueckfrage ask_user - der Lauf wartet ohne Zeitlimit, die Antwort (PC oder App) geht
// geprueft an den Agenten, andere Geraete schliessen ihre Karte (ask:resolved), Stopp beendet die offene Frage. Der Kanal ist
// fuer die App freigegeben. Kein echter Server, kein Modell; der Agent ist gestubbt. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AskAnswer, AskQuestion, RunOptions, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as { channel: string; payload: Record<string, unknown> }[],
  notified: [] as string[][],
  settings: null as unknown as Settings,
  cwd: '/tmp/erfunden-w21'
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
  appendMessages: () => undefined,
  saveSession: () => undefined
}))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: (...a: string[]) => { h.notified.push(a) } }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, replyAsk, pendingAskList, abortRun, agent } from '../src/main/runs'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

const QS: AskQuestion[] = [
  { header: 'Format', question: 'In welchem Format soll die erfundene Liste raus?', multiSelect: false, options: [{ label: 'CSV' }, { label: 'JSON' }] },
  { header: 'Extras', question: 'Was noch?', multiSelect: true, options: [{ label: 'Kopfzeile' }, { label: 'Summe' }, { label: 'Datum' }] }
]
const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const resolved = () => h.events.filter((e) => e.channel === IPC.ASK_RESOLVED).map((e) => e.payload)

beforeEach(() => {
  h.events.length = 0
  h.notified.length = 0
  vi.restoreAllMocks()
})

/** Gestubbter Agent: fragt einmal ueber RunOptions.askUser (wie die Bruecke im Kern) und meldet das Ergebnis. */
function stubAsk(got: (AskAnswer[] | null)[]): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    onEvent({ type: 'ask_user', runId: o.runId, askId: 'ask-1', questions: QS })
    const a = await o.askUser!({ askId: 'ask-1', questions: QS })
    got.push(a)
    onEvent({ type: 'done', runId: o.runId, status: a ? 'success' : 'aborted', finalMessage: 'x', verifyGreen: false })
  })
}

describe('Welle 21: Rueckfrage im Main-Prozess', () => {
  it('wartet ohne Zeitlimit, Antwort wird gegen die Fragen geprueft, andere Geraete schliessen ihre Karte', async () => {
    const got: (AskAnswer[] | null)[] = []
    stubAsk(got)
    const { runId } = startRun({ sessionId: 's-w21', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => pendingAskList().length === 1)
    expect(pendingAskList()[0]).toMatchObject({ runId, askId: 'ask-1', questions: QS })
    expect(h.notified.at(-1)?.[1]).toBe('Forge hat eine Frage')
    expect(h.notified.at(-1)?.[2]).toContain('Format: In welchem Format')
    await new Promise((r) => setTimeout(r, 50))
    expect(got).toHaveLength(0) // wartet weiter
    expect(replyAsk({ runId, askId: 'gibt-es-nicht', answers: [] })).toBe(false)
    // ungueltige Indizes fallen weg, Einzelauswahl nur ein Eintrag
    expect(replyAsk({ runId, askId: 'ask-1', answers: [{ selected: [1, 0, 7] }, { selected: [2, 0], other: ' mit Summe ' }] })).toBe(true)
    await until(() => got.length === 1)
    expect(got[0]).toEqual([{ selected: [0] }, { selected: [0, 2], other: 'mit Summe' }])
    expect(resolved()).toEqual([{ runId, askId: 'ask-1' }])
    expect(replyAsk({ runId, askId: 'ask-1', answers: [] })).toBe(false) // zweites Geraet zu spaet
    expect(pendingAskList()).toHaveLength(0)
  })

  it('Stopp waehrend der Frage beendet sie (null) und schliesst die Karten', async () => {
    const got: (AskAnswer[] | null)[] = []
    stubAsk(got)
    const { runId } = startRun({ sessionId: 's-w21', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => pendingAskList().length === 1)
    abortRun(runId)
    await until(() => got.length === 1)
    expect(got[0]).toBeNull()
    expect(resolved()).toContainEqual({ runId, askId: 'ask-1' })
    expect(pendingAskList()).toHaveLength(0)
  })

  it('Fernzugriff: Kanaele fuer die App freigegeben', () => {
    expect(ALLOWED_CALLS.has(IPC.ASK_REPLY)).toBe(true)
    expect(ALLOWED_CALLS.has(IPC.ASK_PENDING)).toBe(true)
    expect(FORWARD_EVENTS.has(IPC.ASK_RESOLVED)).toBe(true)
    expect(FORWARD_EVENTS.has(IPC.RUN_EVENT)).toBe(true) // ask_user kommt als Lauf-Ereignis
  })
})
