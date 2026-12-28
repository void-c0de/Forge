// Welle 67: Steuerbefehl "/update" bzw. "Update bitte Forge" - der Auftrag prueft Updates und startet die Installation,
// ohne Modell und ohne GPU. Main (runs.ts), Agent gestubbt, echter Updater gegen nachgestelltes GitHub, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({
  settings: null as unknown as Settings,
  messages: [] as ChatMessage[],
  events: [] as RunEvent[],
  updater: null as unknown as { check(): Promise<unknown>; installiereUndMelde(): Promise<unknown> },
  dir: ''
}))
h.dir = mkdtempSync(join(tmpdir(), 'forge-w67-update-'))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (_ch: string, payload: unknown) => { h.events.push(payload as RunEvent) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [] } }
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => { h.settings = s; return s }, dataDir: () => h.dir }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/sessions', () => ({
  workspaceRoot: () => '/tmp/forge-erfunden-arbeitsordner', // Welle 74: Pfad-Prüfung der Ordner
  getSession: (id: string) => ({ id, title: 'Erfundene Unterhaltung', cwd: h.dir, mode: 'manual', model: 'm', createdAt: 1, updatedAt: 1, messages: h.messages, stats: null }),
  applyAutoTitle: () => null,
  appendMessages: (_id: string, msgs: ChatMessage[]) => { h.messages.push(...msgs) },
  saveSession: () => undefined,
  setMessageDelivery: () => undefined,
  applyModelTitle: () => null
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
// Welle 80: der ECHTE Updater gegen ein nachgestelltes GitHub - der alte Test tauschte ihn aus und uebersah, dass /update nie installierte
vi.mock('../src/main/updater-wire', () => ({ updater: { check: () => h.updater.check(), installiereUndMelde: () => h.updater.installiereUndMelde() } }))

import { startRun, updateCommandOf, listRuns } from '../src/main/runs'
import { Updater, type UpdaterDeps } from '../src/main/updater'
import { UNINSTALLER } from '../src/main/installation'

const until = async (cond: () => boolean, ms = 12000): Promise<void> => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Zeitueberschreitung im Test')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => {
  h.messages = []
  h.events = []
  vi.restoreAllMocks()
})
afterAll(() => rmSync(h.dir, { recursive: true, force: true }))

describe('Welle 67: Steuerbefehl /update', () => {
  it('updateCommandOf erkennt "/update", "Update bitte Forge" und "Forge aktualisieren" - kein normaler Text', () => {
    expect(updateCommandOf('/update')).toBe(true)
    expect(updateCommandOf('  /update ')).toBe(true)
    expect(updateCommandOf('Update bitte Forge')).toBe(true)
    expect(updateCommandOf('update bitte forge!')).toBe(true)
    expect(updateCommandOf('Forge aktualisieren')).toBe(true)
    expect(updateCommandOf('Forge updaten')).toBe(true)
    for (const t of ['update forge', 'update forge bitte', 'Forge bitte updaten!', 'kannst du forge mal updaten?', 'Aktualisiere Forge am PC', 'such nach einem Update für Forge', 'mach das Forge Update', 'Bitte Forge auf die neueste Version aktualisieren']) expect(updateCommandOf(t), t).toBe(true)
    for (const t of ['update die README von Forge', 'update bitte', 'aktualisiere die Pakete', 'Forge', 'baue in Forge ein Update-Fenster ein', 'warum gibt es für Forge kein Update?', 'geht das Update von Forge?', 'gibt es ein Update für Forge?', 'update forge.json', 'mach ein Update-Skript für Forge', 'update nicht forge']) expect(updateCommandOf(t), t).toBe(false)
    expect(updateCommandOf('Was macht der Updater?')).toBe(false)
    expect(updateCommandOf('/update jetzt bitte und erklaer mir was')).toBe(false)
  })

  /** Fest installiertes Forge (Windows) mit Build 114, auf GitHub liegt Build 115. */
  const aufbau = (o: { datei?: string; busy?: () => boolean; build?: number } = {}): { hilfe: Record<string, string>[]; quits: () => number; antwortBeimBeenden: () => string } => {
    const setup = Buffer.from('ERFUNDENES-SETUP-'.repeat(3000)), summe = createHash('sha256').update(setup).digest('hex')
    const exe = join(h.dir, 'Forge.exe')
    writeFileSync(exe, 'x'); writeFileSync(join(h.dir, UNINSTALLER), 'x')
    const manifest = { schemaVersion: 1, platform: 'windows', build: 115, sha: 'b'.repeat(40), date: '2026-12-28T00:00:00.000Z', file: 'Forge.exe', size: 5, sha256: 'c'.repeat(64), changes: ['Erfunden'], history: [], installer: { file: 'Forge-Setup.exe', size: setup.length, sha256: summe } }
    const api = 'https://api.github.com/repos/void-c0de/Forge/releases'
    const hilfe: Record<string, string>[] = []
    let quits = 0, beimBeenden = ''
    const deps: UpdaterDeps = {
      current: { version: '0.1.0', build: o.build ?? 114, sha: 'a'.repeat(40), commit: 'aaaaaaa', builtAt: '' }, platform: 'win32', packaged: true, env: { LOCALAPPDATA: h.dir }, execPath: exe,
      token: () => ({ value: 'github_pat_ERFUNDEN', encrypted: true }), autoCheck: () => true, isBusy: o.busy ?? (() => false), onStatus: () => undefined, tempDir: () => h.dir, dataDir: () => h.dir, waitPollMs: 5,
      spawnHelper: async (_c, _a, env) => { hilfe.push(env); return 0 }, relaunch: () => undefined,
      quit: () => { quits++; beimBeenden = String(h.messages.at(-1)?.content ?? '') },
      fetch: async (url) => {
        if (url === `${api}/tags/forge-windows`) return Response.json({ html_url: 'https://github.com/void-c0de/Forge/releases/tag/forge-windows', assets: [['manifest.json', 1, 500], ['Forge.exe', 2, 5], ['Forge-Setup.exe', 3, setup.length]].map(([name, id, size]) => ({ name, url: `${api}/assets/${id}`, size })) })
        if (url === `${api}/assets/1`) return Response.json(manifest)
        if (url === `${api}/assets/3`) return new Response(o.datei ?? setup)
        return new Response('{}', { status: 404 })
      }
    }
    h.updater = new Updater(deps)
    return { hilfe, quits: () => quits, antwortBeimBeenden: () => beimBeenden }
  }
  const antwort = async (): Promise<string> => { await until(() => h.messages.some((m) => m.role === 'assistant')); return String(h.messages.find((m) => m.role === 'assistant')!.content) }

  it('startRun("/update") installiert wirklich, ohne dass jemand die Einstellungen geoeffnet hat; die Antwort steht schon da, wenn Forge sich beendet', async () => {
    const b = aufbau()
    const { runId, title } = startRun({ sessionId: 's-w67', userInput: '/update', mode: 'manual', model: '' })
    expect(title).toBe('Erfundene Unterhaltung')
    expect(await antwort()).toBe('Update: Build 115 ist geladen. Forge startet jetzt neu und ist gleich wieder da.')
    await until(() => b.quits() === 1)
    expect(b.antwortBeimBeenden()).toContain('Forge startet jetzt neu')
    expect(b.hilfe).toHaveLength(1)
    expect(b.hilfe[0]).toMatchObject({ FORGE_UPD_DST: join(h.dir, 'Forge.exe'), FORGE_UPD_ARGS: expect.stringContaining('--updated') })
    expect(readFileSync(b.hilfe[0]!['FORGE_UPD_SRC']!, 'utf8')).toContain('ERFUNDENES-SETUP')
    expect(h.messages.find((m) => m.role === 'user')?.content).toBe('/update')
    const summary = listRuns().find((s) => s.runId === runId)
    expect([summary?.status, summary?.title]).toEqual(['success', 'Forge aktualisieren'])
    expect(h.events.find((e) => e.type === 'done')?.runId).toBe(runId)
  })
  it('kaputter Download: der Grund steht im Chat, Forge laeuft weiter', async () => {
    const b = aufbau({ datei: 'kaputt' })
    startRun({ sessionId: 's-w67', userInput: 'update forge bitte', mode: 'manual', model: '' })
    expect(await antwort()).toMatch(/^Update: Build 115 ließ sich nicht installieren\. Download unvollständig/)
    expect([b.quits(), b.hilfe.length]).toEqual([0, 0])
  })
  it('laeuft ein anderer Auftrag, sagt der Chat es und installiert danach von selbst', async () => {
    let busy = true
    const b = aufbau({ busy: () => busy })
    startRun({ sessionId: 's-w67', userInput: '/update', mode: 'manual', model: '' })
    expect(await antwort()).toContain('sobald der laufende Auftrag fertig ist')
    expect(b.quits()).toBe(0)
    busy = false
    await until(() => b.quits() === 1)
  })
  it('schon aktuell: nur eine Meldung', async () => {
    const b = aufbau({ build: 115 })
    startRun({ sessionId: 's-w67', userInput: '/update', mode: 'manual', model: '' })
    expect(await antwort()).toBe('Update: Forge ist aktuell (Build 115).')
    expect(b.quits()).toBe(0)
  })
})
