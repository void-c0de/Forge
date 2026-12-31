// Welle 14 (Main, runs.ts): Steuern waehrend des Laufs (annehmen, an den Agenten geben, nicht eingespeiste Nachrichten als
// Folgeauftrag), "Umsetzen" (Plan aus der Unterhaltung), Laufmodus in der Laufliste, "Immer erlauben" speichert eine Freigabe
// pro Projekt. Kein echter Server, kein Modell; der Agent ist gestubbt. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { RunOptions, RunEvent, Settings, ChatMessage } from '../src/core/types'

const h = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  settings: null as unknown as Settings,
  saved: [] as Settings[],
  messages: [] as ChatMessage[],
  cwd: process.platform === 'win32' ? 'C:/tmp/erfunden-w14' : '/tmp/erfunden-w14'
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

import { freigabeSatz } from '../src/core/freigabe-art'
import { startRun, steerRun, abortRun, replyPermission, agent, listRuns, shutdownRuns } from '../src/main/runs'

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
  h.saved.length = 0
  h.messages = []
  vi.restoreAllMocks()
})

describe('Welle 14: Steuern waehrend des Laufs (Main)', () => {
  it('Abbruch (z. B. am Handy) mit wartender Nachricht: KEIN Folgeauftrag, der Lauf bleibt gestoppt', async () => {
    let gate: ((status: 'success' | 'aborted') => void) | null = null
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      const status = await new Promise<'success' | 'aborted'>((r) => { gate = r })
      onEvent({ type: 'done', runId: o.runId, status, finalMessage: '', verifyGreen: false } as RunEvent)
    })
    vi.spyOn(agent, 'abort').mockImplementation(() => { gate?.('aborted') })
    const { runId } = startRun({ sessionId: 's-w14-abbruch', userInput: 'Erfundene Aufgabe', mode: 'auto', model: 'm' })
    await until(() => gate !== null)
    steerRun({ runId, text: 'Erfundene Ergänzung' })
    abortRun(runId)
    await until(() => ofRun(runId, 'done').length === 1)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(1)
    expect(ofRun(runId, 'steer').filter((e) => e.state === 'deferred')).toHaveLength(0)
  })

  it('Nachricht fuer den laufenden Auftrag: pending-Ereignis, der Agent entnimmt sie (mit Anhang), kein Folgeauftrag', async () => {
    let gate: (() => void) | null = null
    const taken: unknown[] = []
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      await new Promise<void>((r) => { gate = r })
      expect(o.steer!.pending()).toBe(true)
      taken.push(...o.steer!.take())
      expect(o.steer!.pending()).toBe(false)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => gate !== null)
    expect(steerRun({ runId: 'gibt-es-nicht', text: 'x' })).toMatchObject({ ok: false })
    expect(steerRun({ runId, text: '   ' })).toMatchObject({ ok: false })
    const r = steerRun({ runId, text: ' Nimm bitte Tabs. ', attachments: ['/tmp/erfunden-w14/notiz.md'] })
    expect(r.ok).toBe(true)
    expect(ofRun(runId, 'steer')).toEqual([{ type: 'steer', runId, id: r.id, text: 'Nimm bitte Tabs.', state: 'pending' }])
    gate!()
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'success')
    expect(taken).toEqual([{ id: r.id, text: 'Nimm bitte Tabs.', attachments: [{ path: '/tmp/erfunden-w14/notiz.md', name: 'notiz.md', content: 'erfunden', truncated: false, chars: 8 }] }])
    await new Promise((res) => setTimeout(res, 30))
    expect(calls).toHaveLength(1) // eingespeist -> kein Folgeauftrag
    expect(steerRun({ runId, text: 'zu spät' })).toMatchObject({ ok: false })
  })

  it('Lauf endet, bevor die Nachricht eingespeist wurde -> "deferred" und Folgeauftrag in derselben Unterhaltung', async () => {
    let gate: (() => void) | null = null
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      if (calls.length === 1) await new Promise<void>((r) => { gate = r })
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '## Fertig', verifyGreen: true })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'manual', model: 'm' })
    await until(() => gate !== null)
    steerRun({ runId, text: 'Erste Ergänzung' })
    steerRun({ runId, text: 'Zweite Ergänzung' })
    gate!()
    await until(() => calls.length === 2)
    expect(ofRun(runId, 'steer').filter((e) => e.state === 'deferred').map((e) => e.text)).toEqual(['Erste Ergänzung', 'Zweite Ergänzung'])
    expect(calls[1].userInput).toBe('Erste Ergänzung\n\nZweite Ergänzung')
    expect(calls[1].sessionId).toBe('s-w14')
    expect(calls[1].mode).toBe('manual')
  })
})

describe('Welle 14: Plan -> Umsetzen, Laufmodus', () => {
  it('fromPlan: letzte Antwort der Unterhaltung wird planText; Modus steht in der Laufliste', async () => {
    const plan = '## Plan\n1. a.txt lesen\n2. Zeile drei ergänzen'
    h.messages = [{ role: 'user', content: '/plan erfunden', createdAt: 1 }, { role: 'assistant', content: plan, createdAt: 2 }]
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const p = startRun({ sessionId: 's-w14', userInput: 'Plane etwas', mode: 'plan', model: '', keepSessionMode: true })
    const u = startRun({ sessionId: 's-w14', userInput: 'Setze die Schritte oben um.', mode: 'auto', model: '', fromPlan: true })
    await until(() => calls.length === 2)
    expect(listRuns().find((x) => x.runId === p.runId)?.mode).toBe('plan')
    expect(listRuns().find((x) => x.runId === u.runId)?.mode).toBe('auto')
    expect(calls[0].planText).toBeUndefined()
    expect(calls[1].planText).toBe(plan)
  })
})

describe('Welle 14: "Immer erlauben" pro Projekt', () => {
  it('Antwort mit rule speichert die Freigabe fuer das Projekt; danach gilt commandAllowed sofort; fremdes Muster wird abgelehnt', async () => {
    const results: unknown[] = [] // Welle 14 Teil 2: askPermission liefert boolean | PermissionDecision
    let opts: RunOptions | null = null
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      opts = o
      expect(o.commandAllowed!('npm test')).toBe(false)
      results.push(await o.askPermission!({ id: 'c1', name: 'run_command', arguments: { command: 'npm test' } }))
      results.push(await o.askPermission!({ id: 'c2', name: 'run_command', arguments: { command: 'npm run build' } }))
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'manual', model: '' })
    await until(() => opts !== null)
    await new Promise((r) => setTimeout(r, 10))
    replyPermission({ runId, callId: 'c1', allow: true, always: false, rule: 'npm test' })
    await until(() => results.length === 1)
    expect(results[0]).toBe(true)
    expect(h.saved.at(-1)!.agent.commandRules).toEqual([expect.objectContaining({ cwd: h.cwd, pattern: 'npm test' })])
    expect(opts!.commandAllowed!('npm test')).toBe(true)
    expect(opts!.commandAllowed!('npm run build')).toBe(false)
    // Muster passt nicht zum angefragten Befehl -> nicht gespeichert, Meldung; die Freigabe dieses Aufrufs gilt trotzdem
    const before = h.saved.length
    await new Promise((r) => setTimeout(r, 10))
    replyPermission({ runId, callId: 'c2', allow: true, always: false, rule: 'rm -rf *' })
    await until(() => results.length === 2)
    expect(h.saved.length).toBe(before)
    expect(ofRun(runId, 'error').some((e) => /passt nicht zum Befehl/.test(String(e.message)))).toBe(true)
  })
})

describe('Welle 77: „in diesem Auftrag immer“ gilt fuer alles derselben Art', () => {
  it('Dateiaenderungen sind eine Art, Befehle eine andere; das eine erlaubt nie das andere, und nur in diesem Auftrag', async () => {
    const gefragt = async (o: RunOptions, id: string, name: string, immer = false): Promise<unknown> => {
      const a = o.askPermission!({ id, name, arguments: {} }, immer ? { immer: true } : undefined)
      return Promise.race([a.then((x) => x), new Promise((r) => setTimeout(() => { replyPermission({ runId: o.runId, callId: id, allow: true, always: false }); r('gefragt') }, 40))])
    }
    const aus: Record<string, unknown> = {}
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      const erste = o.askPermission!({ id: 'e1', name: 'edit_file', arguments: { path: 'neu.css' } })
      replyPermission({ runId: o.runId, callId: 'e1', allow: true, always: true })
      await erste
      for (const n of ['write_file', 'multi_edit', 'edit_file', 'run_command', 'web_fetch']) aus[n] = await gefragt(o, `x-${n}`, n)
      aus.immer = await gefragt(o, 'x-immer', 'write_file', true) // z. B. forge.json: fragt trotzdem
      const befehl = o.askPermission!({ id: 'b1', name: 'run_command', arguments: { command: 'npm test' } })
      replyPermission({ runId: o.runId, callId: 'b1', allow: true, always: true })
      await befehl
      for (const n of ['run_background', 'verify', 'web_fetch']) aus[`dann ${n}`] = await gefragt(o, `y-${n}`, n)
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w77', userInput: 'Erfundene Aufgabe', mode: 'manual', model: '' })
    await until(() => ofRun(runId, 'done').length === 1)
    expect(aus).toEqual({ write_file: true, multi_edit: true, edit_file: true, run_command: 'gefragt', web_fetch: 'gefragt', immer: 'gefragt', 'dann run_background': true, 'dann verify': true, 'dann web_fetch': 'gefragt' })
    expect(freigabeSatz('edit_file')).toBe('Weitere Dateiänderungen in diesem Auftrag ohne Rückfrage')
    expect(freigabeSatz('run_background')).toBe('Weitere Befehle in diesem Auftrag ohne Rückfrage')
    expect(freigabeSatz('mcp')).toBe('Weitere Schritte dieser Art in diesem Auftrag ohne Rückfrage')
  })
})

// Pruefung Welle 14 - muss am Ende stehen (shutdownRuns schaltet das Starten fuer den Rest der Datei ab)
describe('Pruefung Welle 14 (Main)', () => {
  it('mehrzeiliger Befehl bekommt keine dauerhafte Freigabe (Meldung statt Regel)', async () => {
    let opts: RunOptions | null = null
    const results: unknown[] = [] // Welle 14 Teil 2: askPermission liefert boolean | PermissionDecision
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      opts = o
      results.push(await o.askPermission!({ id: 'm1', name: 'run_command', arguments: { command: 'npm test\nrm -rf erfunden' } }))
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'manual', model: '' })
    await until(() => opts !== null)
    await new Promise((r) => setTimeout(r, 10))
    const before = h.saved.length
    replyPermission({ runId, callId: 'm1', allow: true, always: false, rule: 'npm test rm -rf erfunden' })
    await until(() => results.length === 1)
    expect(h.saved.length).toBe(before)
    expect(ofRun(runId, 'error').some((e) => /nur für Befehle/.test(String(e.message)))).toBe(true)
  })

  it('zu langes Muster: Freigabe dieses Aufrufs gilt, Regel wird mit Meldung abgelehnt (Lauf wartet nie ewig)', async () => {
    let opts: RunOptions | null = null
    const results: unknown[] = [] // Welle 14 Teil 2: askPermission liefert boolean | PermissionDecision
    const long = `node -e "${'x'.repeat(600)}"`
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      opts = o
      results.push(await o.askPermission!({ id: 'l1', name: 'run_command', arguments: { command: long } }))
      onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'manual', model: '' })
    await until(() => opts !== null)
    await new Promise((r) => setTimeout(r, 10))
    const before = h.saved.length
    replyPermission({ runId, callId: 'l1', allow: true, always: false, rule: long })
    await until(() => results.length === 1)
    expect(results[0]).toBe(true)
    expect(h.saved.length).toBe(before)
    expect(ofRun(runId, 'error').some((e) => /zu lang/.test(String(e.message)))).toBe(true)
  })

  it('Beenden von Forge: keine Folgeauftraege aus Steuer-Nachrichten, wartende Auftraege starten nicht mehr', async () => {
    let gate: (() => void) | null = null
    const calls: RunOptions[] = []
    vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
      calls.push(o)
      if (calls.length === 1) await new Promise<void>((r) => { gate = r })
      onEvent({ type: 'done', runId: o.runId, status: 'aborted', finalMessage: '', verifyGreen: false })
    })
    const { runId } = startRun({ sessionId: 's-w14', userInput: 'Erfundene Aufgabe', mode: 'auto', model: '' })
    await until(() => gate !== null)
    steerRun({ runId, text: 'Erfundene Ergänzung' })
    const queued = startRun({ sessionId: 's-w14', userInput: 'Erfundener zweiter Auftrag', mode: 'auto', model: '' })
    shutdownRuns()
    gate!()
    await until(() => listRuns().find((x) => x.runId === runId)?.status === 'aborted')
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(1)
    expect(ofRun(runId, 'steer').filter((e) => e.state === 'deferred')).toHaveLength(0)
    expect(listRuns().find((x) => x.runId === queued.runId)?.status).toBe('queued')
  })
})
