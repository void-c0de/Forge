// Welle 91 (Gegenprobe): Der Stand vor dem Auftrag entsteht neben der Modellanfrage - hier mit dem echten Speicher und einem Stand,
// der so lange braucht wie auf einem langsamen Ordner: Befehl, Stopp während des Wartens, zweiter Auftrag gleich danach.
// Nur erfundene Testdaten, kein Netz, kein Modell.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Mode, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', store: null as unknown, events: [] as unknown[] }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (_c: string, p: unknown) => { h.events.push(p) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.ui.modelTitle = false
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), ensureRunning: async () => undefined, onStatus: () => () => undefined }, broadcast: () => undefined }
})
// der echte Speicher (oder im Test ein gesteuerter), aber ohne Electron-Verdrahtung
vi.mock('../src/main/git-checkpoints', async () => {
  const echt = await vi.importActual<typeof import('../src/main/git-checkpoints')>('../src/main/git-checkpoints')
  return { GitCheckpointStore: echt.GitCheckpointStore, get gitCheckpoints() { return h.store } }
})
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { abortRun, isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession } from '../src/main/sessions'
import { GitCheckpointStore } from '../src/main/git-checkpoints'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

let hatGit = true
try { execFileSync('git', ['--version'], { stdio: 'ignore' }) } catch { hatGit = false }

let sim: KvSim
let root = ''
let n = 0
const call = (name: string, args: Record<string, unknown>): SimTurn => ({ reasoning: 'Ich sehe nach.', calls: [{ name, arguments: args }] })
const say = (content: string): SimTurn => ({ reasoning: 'Antwort.', content })
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Wartet, bis die Bedingung gilt (höchstens ms) - sagt, ob sie eintrat. */
async function bis(f: () => boolean, ms = 4000): Promise<boolean> {
  const ende = Date.now() + ms
  while (!f() && Date.now() < ende) await warte(3)
  return f()
}
const haupt = (): number => sim.reqs.filter((x) => x.kind === 'main').length
const fertig = async (runId: string): Promise<string> => {
  const s = await waitForRun(runId, undefined, 10)
  while (isRunBusy()) await warte(5)
  return s?.status ?? ''
}
const projekt = (): string => {
  const p = join(root, `p${++n}`)
  mkdirSync(join(p, 'src'), { recursive: true })
  writeFileSync(join(p, 'src', 'a.txt'), 'alt\n')
  return p
}
const start = (dir: string, text: string, turns: SimTurn[], mode: Mode = 'auto'): { runId: string; sessionId: string } => {
  sim.turns = [...turns]
  const s = createSession(dir, mode, 'sim')
  return { runId: startRun({ sessionId: s.id, userInput: text, mode, model: sim.model }).runId, sessionId: s.id }
}

beforeAll(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-gp-lauf-')))
  h.dir = join(root, 'daten')
  mkdirSync(h.dir)
  sim = await startKvSim()
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: 'sim', contextWindow: 200_000 }
  h.settings.server.autoStart = false
  h.settings.agent = { ...h.settings.agent, autoLearn: false, scout: false, prewarm: false, autoVerify: false }
})
afterAll(async () => {
  await sim.close()
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* Windows hält Ordner manchmal noch kurz */ }
})
beforeEach(() => { resetKvRegistry(); resetEngineRegistry(); h.events.length = 0; sim.reqs.length = 0; h.store = null })

/** Der echte Speicher, aber der Stand vor dem Auftrag braucht so lange wie auf einem langsamen Ordner. */
function langsam(ms: number): GitCheckpointStore {
  const st = new GitCheckpointStore(() => join(h.dir, 'git-checkpoints'), () => false, undefined, () => h.dir)
  const innen = st as unknown as { beginJetzt: (runId: string, cwd: string) => Promise<boolean> }
  const echt = innen.beginJetzt.bind(st)
  innen.beginJetzt = async (runId, cwd) => { await warte(ms); return echt(runId, cwd) }
  return st
}
const gitDrin = (dir: string): void => {
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'Anfang']]) execFileSync('git', a, { cwd: dir, stdio: 'ignore' })
}
const loesche = `node -e "require('fs').rmSync('src/a.txt');require('fs').writeFileSync('vom-befehl.txt','x')"`

describe.runIf(hatGit)('Welle 91 (Gegenprobe): langsamer Stand, echter Speicher, echter Weg runs.ts -> Agent', () => {
  for (const art of ['ohne Repository', 'mit Repository'] as const) {
    it(`${art}: ein Befehl löscht und legt an, während der Stand noch entsteht - Zurücksetzen bringt alles zurück`, async () => {
      const st = langsam(500)
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const r = start(dir, 'Führ den Befehl aus.', [call('run_command', { command: loesche }), say('Erledigt.')])
      expect(await bis(() => haupt() >= 1)).toBe(true)
      await warte(250) // die Antwort mit dem Befehl ist längst da, der Stand noch nicht
      expect(existsSync(join(dir, 'src', 'a.txt'))).toBe(true)
      expect(['success', 'incomplete']).toContain(await fertig(r.runId))
      expect(existsSync(join(dir, 'src', 'a.txt'))).toBe(false)
      const info = (await st.get(r.runId))!
      expect(info.files.map((f) => `${f.kind} ${f.path}`).sort()).toEqual(['created vom-befehl.txt', 'deleted src/a.txt'])
      await st.undo(r.runId)
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('alt\n') // mit Repository gilt autocrlf des Benutzers
      expect(existsSync(join(dir, 'vom-befehl.txt'))).toBe(false)
    })

    it(`${art}: Stopp während des Wartens, sofort ein zweiter Auftrag im selben Ordner - der erste hat nichts geändert, der zweite lässt sich zurücksetzen`, async () => {
      const st = langsam(600)
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const a = start(dir, 'Überschreib src/a.txt.', [call('write_file', { path: 'src/a.txt', content: 'vom ersten\n' }), say('Erledigt.')])
      expect(await bis(() => haupt() >= 1)).toBe(true)
      await warte(150)
      abortRun(a.runId)
      expect(await fertig(a.runId)).toBe('aborted')
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('alt\n') // mit Repository gilt autocrlf des Benutzers
      // der zweite beginnt, während Stand und Abschluss des ersten noch laufen
      sim.reqs.length = 0
      const b = start(dir, 'Überschreib src/a.txt.', [call('write_file', { path: 'src/a.txt', content: 'vom zweiten\n' }), call('write_file', { path: 'neu.txt', content: 'neu\n' }), say('Erledigt.')])
      expect(['success', 'incomplete']).toContain(await fertig(b.runId))
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8')).toBe('vom zweiten\n')
      const erster = await st.get(a.runId)
      expect(erster?.after).toBeTruthy()
      expect(erster?.files).toEqual([])
      const zweiter = (await st.get(b.runId))!
      expect(zweiter.files.map((f) => `${f.kind} ${f.path}`).sort()).toEqual(['created neu.txt', 'modified src/a.txt'])
      await st.undo(b.runId)
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('alt\n') // mit Repository gilt autocrlf des Benutzers
      expect(existsSync(join(dir, 'neu.txt'))).toBe(false)
    })

    it(`${art}: nur gelesen, der Auftrag endet vor dem Stand - der Abschluss wartet auf ihn, es bleibt kein halber Stand`, async () => {
      const st = langsam(500)
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const r = start(dir, 'Lies src/a.txt.', [call('read_file', { path: 'src/a.txt' }), say('Da steht alt.')])
      expect(['success', 'incomplete']).toContain(await fertig(r.runId))
      const info = await st.get(r.runId)
      expect(info?.after).toBeTruthy()
      expect(info?.files).toEqual([])
    })
  }
})
