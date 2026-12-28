// Sync-Fix PC/App (Main, runs.ts): App und PC arbeiten am selben Auftrag - ein Auftrag aus der App bei laufendem Auftrag desselben
// Chats wird eingespeist statt eines zweiten Auftrags; Stopp startet keinen Folgeauftrag; wartende Auftraege melden ihr Ende.
// Kein echter Server, kein Modell; der Agent ist gestubbt. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { RunOptions, RunEvent, Settings, ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  saved: [] as Settings[],
  messages: [] as ChatMessage[],
  cwd: '/tmp/erfunden-sync'
}))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({
  emitToSinks: (channel: string, payload: unknown) => {
    if (channel === 'run:event') h.events.push(payload as Record<string, unknown>)
  }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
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

import { startRun, startRunRemote, steerRun, abortRun, agent, listRuns } from '../src/main/runs'
import { RemoteServer } from '../src/main/remote'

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

/** Agent-Stub (agent.abort ist gestubbt und merkt die ID): laeuft, bis er abgebrochen wird (wie ein echter Lauf: Abbruch -> done/aborted). */
function stubAgent(calls: RunOptions[]): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    calls.push(o)
    await new Promise<void>((r) => {
      const t = setInterval(() => { if (aborted.has(o.runId)) { clearInterval(t); r() } }, 5)
    })
    onEvent({ type: 'done', runId: o.runId, status: 'aborted', finalMessage: '', verifyGreen: false })
  })
}
const aborted = new Set<string>()

describe('Sync-Fix PC/App: ein Chat = ein Auftrag, Stopp stoppt wirklich', () => {
  it('Auftrag aus der App, waehrend am PC in DIESEM Chat schon einer laeuft: wird eingespeist, kein zweiter Auftrag', async () => {
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'abort').mockImplementation((id: string) => { aborted.add(id) })
    stubAgent(calls)
    const pc = startRun({ sessionId: 's-sync', userInput: 'Erfundene Aufgabe vom PC', mode: 'auto', model: '' })
    await until(() => calls.length === 1)
    const app = startRunRemote({ sessionId: 's-sync', userInput: 'Erfundene Ergänzung vom Handy', mode: 'auto', model: '' })
    expect(app).toMatchObject({ runId: pc.runId, steered: true })
    expect(listRuns().filter((r) => r.sessionId === 's-sync' && (r.status === 'running' || r.status === 'queued'))).toHaveLength(1)
    expect(ofRun(pc.runId, 'steer')).toMatchObject([{ state: 'pending', text: 'Erfundene Ergänzung vom Handy' }])
    // anderer Chat: normal eingereiht (eigener Auftrag)
    const other = startRunRemote({ sessionId: 's-anderer', userInput: 'Erfundene andere Aufgabe', mode: 'auto', model: '' })
    expect(other.runId).not.toBe(pc.runId)
    expect((other as { steered?: boolean }).steered).toBeUndefined()
    abortRun(other.runId)
    abortRun(pc.runId)
    await until(() => listRuns().find((x) => x.runId === pc.runId)?.status === 'aborted')
  })

  it('Stopp mit noch nicht eingespeister Nachricht: KEIN Folgeauftrag danach (PC lief vorher einfach weiter)', async () => {
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'abort').mockImplementation((id: string) => { aborted.add(id) })
    stubAgent(calls)
    const { runId } = startRun({ sessionId: 's-stopp', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => calls.length === 1)
    expect(steerRun({ runId, text: 'Erfundene Ergänzung' }).ok).toBe(true)
    expect(abortRun(runId)).toMatchObject({ ok: true })
    expect(steerRun({ runId, text: 'nach dem Stopp' })).toMatchObject({ ok: false }) // die Oberflaeche reiht sie fuer danach ein
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'aborted')
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(1)
    expect(listRuns().some((r) => r.sessionId === 's-stopp' && (r.status === 'running' || r.status === 'queued'))).toBe(false)
    expect(ofRun(runId, 'steer').map((e) => e.state)).toEqual(['pending', 'dropped'])
    expect(ofRun(runId, 'done')).toMatchObject([{ status: 'aborted' }])
  })

  it('Stopp eines wartenden Auftrags meldet das Laufende (done/aborted); Stopp eines beendeten/unbekannten meldet ok:false', async () => {
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'abort').mockImplementation((id: string) => { aborted.add(id) })
    stubAgent(calls)
    const first = startRun({ sessionId: 's-q1', userInput: 'Erfundene Aufgabe 1', mode: 'auto', model: '' })
    await until(() => calls.length === 1)
    const waiting = startRun({ sessionId: 's-q2', userInput: 'Erfundene Aufgabe 2', mode: 'auto', model: '' })
    expect(listRuns().find((r) => r.runId === waiting.runId)?.status).toBe('queued')
    expect(abortRun(waiting.runId)).toEqual({ ok: true, status: 'aborted' })
    expect(ofRun(waiting.runId, 'done')).toMatchObject([{ status: 'aborted' }])
    expect(abortRun('gibt-es-nicht')).toEqual({ ok: false })
    abortRun(first.runId)
    await until(() => listRuns().find((x) => x.runId === first.runId)?.status === 'aborted')
    expect(abortRun(first.runId)).toEqual({ ok: false, status: 'aborted' })
  })
})

describe('Sync-Fix PC/App: Fernzugriff reicht das Ergebnis von run:abort/run:start durch', () => {
  it('RemoteServer ruft die Handler mit remote:true auf (ipc.ts waehlt damit startRunRemote)', async () => {
    const seen: unknown[] = []
    const handlers = new Map<string, (e: { sender: null; remote: true }, ...a: unknown[]) => unknown>([
      ['run:start', (e) => { seen.push(e); return { runId: 'r-erfunden', title: 'T', steered: true } }]
    ])
    const srv = new RemoteServer({ getSettings: () => ({ remote: { enabled: false, token: '', port: 0, lanOnly: true } }) as never, handlers, broadcast: () => undefined, pendingPermissions: () => [] })
    const sent: string[] = []
    const ws = { readyState: 1, OPEN: 1, send: (d: string) => sent.push(d) }
    await (srv as unknown as { onCall: (c: unknown, m: unknown) => Promise<void> }).onCall({ ws }, { t: 'call', id: 1, ch: 'run:start', args: [{}] })
    expect(seen).toEqual([{ sender: null, remote: true }])
    expect(JSON.parse(sent[0])).toMatchObject({ ok: true, value: { runId: 'r-erfunden', steered: true } })
  })
})
