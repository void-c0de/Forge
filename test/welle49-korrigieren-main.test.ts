// Welle 49 "Falsch gesendet? Korrigieren": wartende Steuer-Nachricht zurueckziehen/bearbeiten, Bearbeiten waehrend des Laufs
// (stoppt den Auftrag ohne Folgeauftrag, kuerzt den Verlauf, gibt den Text zurueck) und "Rückgängig senden". Der Agent ist gestubbt.
// Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { RunOptions, RunEvent, Settings, ChatMessage, Session } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  messages: {} as Record<string, ChatMessage[]>,
  cwd: process.platform === 'win32' ? 'C:/tmp/erfunden-w48' : '/tmp/erfunden-w48'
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
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => { h.settings = s; return s }, dataDir: () => h.cwd }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
const sessionOf = (id: string): Session => ({ id, title: 'Erfundene Unterhaltung', cwd: h.cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: (h.messages[id] ??= []), stats: null } as unknown as Session)
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => sessionOf(id),
  applyAutoTitle: () => null,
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

import { startRun, steerRun, steerCancel, steerEdit, steerNow, stopSessionRuns, agent, listRuns } from '../src/main/runs'
import { editRunMessage, type RewindDeps } from '../src/main/rewind'
import { ALLOWED_CALLS } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const ofRun = (runId: string, type: string) => h.events.filter((e) => e.runId === runId && e.type === type)
const statusOf = (runId: string) => listRuns().find((x) => x.runId === runId)?.status

/** Agent-Stub: speichert die Start-Nachricht (mit runId, wie der echte Agent), wartet auf gate bzw. Abbruch, nimmt dann die Steuer-Nachrichten. */
function stubAgent(o: { calls: RunOptions[]; taken: unknown[]; gates: Map<string, () => void> }): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (opts: RunOptions, onEvent: (e: RunEvent) => void) => {
    o.calls.push(opts)
    const list = (h.messages[opts.sessionId] ??= [])
    list.push({ role: 'user', content: opts.userInput, createdAt: Date.now(), runId: opts.runId })
    const how = await new Promise<'ok' | 'abort'>((r) => { o.gates.set(opts.runId, () => r('ok')); aborts.set(opts.runId, () => r('abort')) })
    if (how === 'abort') {
      list.push({ role: 'assistant', content: 'Erfundene halbe Antwort', createdAt: Date.now() })
      onEvent({ type: 'done', runId: opts.runId, status: 'aborted', finalMessage: '', verifyGreen: false })
      return
    }
    o.taken.push(...opts.steer!.take())
    onEvent({ type: 'done', runId: opts.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
  })
  vi.spyOn(agent, 'abort').mockImplementation((runId: string) => { aborts.get(runId)?.() })
  vi.spyOn(agent, 'interrupt').mockImplementation(() => true)
}
const aborts = new Map<string, () => void>()

/** Rewind-Abhaengigkeiten ueber dem erfundenen Verlauf; stop = der echte stopSessionRuns. */
function deps(truncated: { id: string; index: number }[]): RewindDeps & { stop(sid: string): Promise<boolean> } {
  return {
    getSession: sessionOf,
    truncate: (id, index) => { truncated.push({ id, index }); h.messages[id] = h.messages[id].slice(0, index); return sessionOf(id) },
    copy: () => { throw new Error('keine Kopie erwartet') },
    isBusy: () => false,
    backups: null,
    git: null,
    stop: (sid) => stopSessionRuns(sid, 3000, 5)
  }
}

beforeEach(() => {
  h.events.length = 0
  h.messages = {}
  aborts.clear()
  vi.restoreAllMocks()
})

describe('Welle 49: wartende Nachricht zurueckziehen / bearbeiten (Main)', () => {
  it('Zurückziehen: Nachricht wird nicht eingespeist, alle Geraete bekommen cancelled, kein Folgeauftrag', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const { runId } = startRun({ sessionId: 's-w48a', userInput: 'Erfundene Aufgabe A', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    const a = steerRun({ runId, text: 'Falsch getippt' })
    const b = steerRun({ runId, text: 'Bleibt drin' })
    expect(steerCancel({ runId, id: a.id! })).toEqual({ ok: true })
    expect(ofRun(runId, 'steer').filter((e) => e.state === 'cancelled')).toEqual([{ type: 'steer', runId, id: a.id, text: 'Falsch getippt', state: 'cancelled' }])
    expect(steerCancel({ runId, id: a.id! }).ok).toBe(false) // schon weg
    expect(steerNow({ runId, id: a.id! }).ok).toBe(false)
    t.gates.get(runId)!()
    await until(() => statusOf(runId) === 'success')
    expect(t.taken).toEqual([{ id: b.id, text: 'Bleibt drin' }])
    await new Promise((r) => setTimeout(r, 30))
    expect(t.calls).toHaveLength(1)
  })

  it('Bearbeiten: eingespeist wird der neue Text (Anhaenge bleiben), Ereignis pending mit derselben id', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const { runId } = startRun({ sessionId: 's-w48b', userInput: 'Erfundene Aufgabe B', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    const a = steerRun({ runId, text: 'Nimm Datei x.ts', attachments: ['/tmp/erfunden/notiz.md'] })
    expect(steerEdit({ runId, id: a.id!, text: '  Nimm Datei y.ts  ' })).toEqual({ ok: true })
    expect(ofRun(runId, 'steer').at(-1)).toEqual({ type: 'steer', runId, id: a.id, text: 'Nimm Datei y.ts', state: 'pending' })
    expect(steerEdit({ runId, id: 'gibt-es-nicht', text: 'x' }).ok).toBe(false)
    t.gates.get(runId)!()
    await until(() => statusOf(runId) === 'success')
    expect(t.taken).toHaveLength(1)
    expect(t.taken[0]).toMatchObject({ id: a.id, text: 'Nimm Datei y.ts', attachments: [{ name: 'notiz.md' }] })
  })

  it('nach dem Einspeisen: Zurückziehen und Bearbeiten liefern ok false mit Hinweis "angekommen"', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const { runId } = startRun({ sessionId: 's-w48c', userInput: 'Erfundene Aufgabe C', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    const a = steerRun({ runId, text: 'Erfundener Hinweis' })
    t.gates.get(runId)!()
    await until(() => statusOf(runId) === 'success')
    const c = steerCancel({ runId, id: a.id! })
    const e = steerEdit({ runId, id: a.id!, text: 'zu spät' })
    expect(c.ok).toBe(false)
    expect(e.ok).toBe(false)
    expect(c.error).toMatch(/angekommen/)
    expect(t.taken).toEqual([{ id: a.id, text: 'Erfundener Hinweis' }])
  })
})

describe('Welle 49: Bearbeiten waehrend des Laufs / Rückgängig senden (Main)', () => {
  it('stoppt den Lauf (kein Folgeauftrag aus wartenden Nachrichten), kuerzt den Verlauf vor die Nachricht, gibt den Text zurueck', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const sid = 's-w48d'
    h.messages[sid] = [
      { role: 'user', content: 'Erfundene frühere Aufgabe', createdAt: 1, runId: 'alt' },
      { role: 'assistant', content: '## Fertig', createdAt: 2 }
    ]
    const { runId } = startRun({ sessionId: sid, userInput: 'Lösche alle Dateien (falsch gesendet)', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    steerRun({ runId, text: 'Noch wartend' }) // darf nach dem Stopp KEINEN Folgeauftrag starten
    const truncated: { id: string; index: number }[] = []
    const r = await editRunMessage(deps(truncated), sid, { messageIndex: 2, text: 'Lösche alle Dateien (falsch gesendet)', runId }, { files: false, keepCopy: false })
    expect(agent.abort).toHaveBeenCalledWith(runId)
    expect(statusOf(runId)).toBe('aborted')
    expect(truncated).toEqual([{ id: sid, index: 2 }])
    expect(r.text).toBe('Lösche alle Dateien (falsch gesendet)')
    expect(r.session.messages.map((m) => m.content)).toEqual(['Erfundene frühere Aufgabe', '## Fertig']) // Praefix bleibt (KV-Cache)
    expect(r.notStored).toBeUndefined()
    expect(ofRun(runId, 'steer').map((e) => e.state)).toEqual(['pending', 'dropped'])
    await new Promise((res) => setTimeout(res, 40))
    expect(t.calls).toHaveLength(1) // kein Folgeauftrag
    expect(t.taken).toEqual([])
  })

  it('eingespeiste Nachricht bearbeiten: gekuerzt wird ab ihr, die Start-Nachricht bleibt; nie vor den Auftrag zurueck', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const sid = 's-w48e'
    h.messages[sid] = [{ role: 'user', content: 'Gleicher Text', createdAt: 1 }, { role: 'assistant', content: 'alt', createdAt: 2 }]
    const { runId } = startRun({ sessionId: sid, userInput: 'Erfundene Aufgabe E', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    const injected: ChatMessage = { role: 'user', content: 'Falscher Hinweis\n\n[Harness] Nachricht während des Laufs – erfunden', createdAt: 77 }
    h.messages[sid].push({ role: 'assistant', content: 'Zwischenstand', createdAt: 5 }, injected)
    const truncated: { id: string; index: number }[] = []
    const r = await editRunMessage(deps(truncated), sid, { messageIndex: 4, createdAt: 77, text: 'Falscher Hinweis', runId }, { files: false, keepCopy: false })
    expect(truncated).toEqual([{ id: sid, index: 4 }])
    expect(r.text).toBe('Falscher Hinweis')
    // Text einer AELTEREN Nachricht (vor dem Auftrag) -> nicht dorthin, sondern an den Auftragsanfang
    const t2 = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t2)
    const run2 = startRun({ sessionId: sid, userInput: 'Erfundene Aufgabe F', mode: 'auto', model: '' }).runId
    await until(() => t2.gates.has(run2))
    const r2 = await editRunMessage(deps(truncated), sid, { messageIndex: 0, text: 'Gleicher Text', runId: run2 }, { files: false, keepCopy: false })
    expect(truncated.at(-1)).toEqual({ id: sid, index: 4 }) // Start-Nachricht von run2 stand an Position 4
    expect(r2.session.messages[0].content).toBe('Gleicher Text')
  })

  it('Rückgängig senden: wartender Auftrag (noch nicht gespeichert) faellt aus der Warteschlange, nichts gekuerzt', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const first = startRun({ sessionId: 's-w48-x', userInput: 'Erfundene laufende Aufgabe', mode: 'auto', model: '' }).runId
    await until(() => t.gates.has(first))
    const sid = 's-w48f'
    h.messages[sid] = [{ role: 'user', content: 'Davor', createdAt: 1 }]
    const { runId } = startRun({ sessionId: sid, userInput: 'Ups, falscher Chat', mode: 'auto', model: '' })
    expect(statusOf(runId)).toBe('queued')
    const truncated: { id: string; index: number }[] = []
    const r = await editRunMessage(deps(truncated), sid, { messageIndex: 0, runId }, { files: false, keepCopy: false })
    expect(r.notStored).toBe(true)
    expect(truncated).toEqual([])
    expect(r.session.messages.map((m) => m.content)).toEqual(['Davor'])
    expect(statusOf(runId)).toBe('aborted')
    expect(ofRun(runId, 'done').map((d) => d.status)).toEqual(['aborted'])
    t.gates.get(first)!()
    await until(() => statusOf(first) === 'success')
    await new Promise((res) => setTimeout(res, 30))
    expect(t.calls.map((c) => c.runId)).toEqual([first]) // der zurueckgenommene Auftrag lief nie
  })

  it('Rückgängig senden: laufender Auftrag -> gestoppt, Start-Nachricht und alles danach entfernt', async () => {
    const t = { calls: [] as RunOptions[], taken: [] as unknown[], gates: new Map<string, () => void>() }
    stubAgent(t)
    const sid = 's-w48g'
    h.messages[sid] = [{ role: 'user', content: 'Ups, falscher Chat', createdAt: 1, runId: 'alt' }, { role: 'assistant', content: 'alt', createdAt: 2 }]
    const { runId } = startRun({ sessionId: sid, userInput: 'Ups, falscher Chat', mode: 'auto', model: '' })
    await until(() => t.gates.has(runId))
    const truncated: { id: string; index: number }[] = []
    const r = await editRunMessage(deps(truncated), sid, { messageIndex: 0, runId }, { files: false, keepCopy: false })
    expect(truncated).toEqual([{ id: sid, index: 2 }]) // die gleichlautende aeltere Nachricht bleibt
    expect(r.text).toBe('Ups, falscher Chat')
    expect(statusOf(runId)).toBe('aborted')
  })

  it('Fernzugriff: die neuen Kanaele sind fuer die App freigegeben', () => {
    expect([IPC.RUN_STEER_CANCEL, IPC.RUN_STEER_EDIT, IPC.RUN_EDIT_MESSAGE]).toEqual(['run:steer-cancel', 'run:steer-edit', 'run:edit-message'])
    for (const ch of [IPC.RUN_STEER_CANCEL, IPC.RUN_STEER_EDIT, IPC.RUN_EDIT_MESSAGE]) expect(ALLOWED_CALLS.has(ch)).toBe(true)
  })
})
