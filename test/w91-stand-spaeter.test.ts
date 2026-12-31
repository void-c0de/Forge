// Welle 91: Der Stand vor dem Auftrag hält die Modellanfrage nicht mehr auf. Der echte Weg runs.ts -> agent.ts gegen die
// Server-Attrappe: Die Anfrage geht sofort hinaus, der Stand entsteht daneben, und erst der erste Schritt, der etwas ändern kann
// (Schreib-Werkzeug, Befehl, Hook), wartet darauf. Lesen wartet nicht. Nur erfundene Testdaten, kein Netz, kein Modell.
//
// Messung (15.000 erfundene Dateien, Zeit bis zur Modellanfrage): FORGE_MESSEN=1 npx vitest run test/w91-stand-spaeter.test.ts
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitRunInfo, KeinStandGrund, Mode, RunEvent, Settings } from '../src/core/types'

interface Speicher {
  begin(runId: string, cwd: string): Promise<boolean>
  finish(runId: string, o: { green: boolean; task: string }): void
  get(runId: string): Promise<GitRunInfo | undefined>
  ohne(runId: string): KeinStandGrund | undefined
  undo(runId: string): Promise<GitRunInfo>
}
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
import { createSession, getSession } from '../src/main/sessions'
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
const toolOut = (sessionId: string, name: string): string[] => getSession(sessionId).messages.filter((m) => m.role === 'tool' && m.toolName === name).map((m) => m.content)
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

/** Speicher, dessen Stand erst fertig ist, wenn der Test es sagt - zeigt ohne Zeitmessung, wer worauf wartet. */
function gesteuert(): Speicher & { los: () => void; begonnen: string[]; beendet: string[] } {
  let los: () => void = () => undefined
  const tor = new Promise<void>((r) => { los = r })
  const begonnen: string[] = []
  const beendet: string[] = []
  return {
    los, begonnen, beendet,
    begin: async (runId) => { begonnen.push(runId); await tor; return true },
    finish: (runId) => { beendet.push(runId) },
    get: async () => undefined,
    ohne: () => undefined,
    undo: async () => { throw new Error('nicht im Test') }
  }
}

beforeAll(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w91-spaeter-')))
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

describe('Welle 91: die Modellanfrage wartet nicht auf den Stand', () => {
  it('die Anfrage geht hinaus, während der Stand noch entsteht; Lesen läuft, Schreiben wartet auf den Stand', async () => {
    const st = gesteuert()
    h.store = st
    const dir = projekt()
    const r = start(dir, 'Lies src/a.txt und schreib dann neu.txt.', [call('read_file', { path: 'src/a.txt' }), call('write_file', { path: 'neu.txt', content: 'neu\n' }), say('Erledigt.')])
    // 1. Anfrage: der Stand ist noch nicht fertig
    expect(await bis(() => haupt() >= 1)).toBe(true)
    expect(st.begonnen).toEqual([r.runId])
    // 2. Anfrage: read_file ist gelaufen, ohne auf den Stand zu warten
    expect(await bis(() => haupt() >= 2)).toBe(true)
    // write_file wartet: keine Datei, keine dritte Anfrage
    await warte(150)
    expect(existsSync(join(dir, 'neu.txt'))).toBe(false)
    expect(haupt()).toBe(2)
    st.los()
    expect(['success', 'incomplete']).toContain(await fertig(r.runId))
    expect(readFileSync(join(dir, 'neu.txt'), 'utf8')).toBe('neu\n')
    expect(toolOut(r.sessionId, 'read_file')[0]).toContain('alt')
    expect(st.beendet).toContain(r.runId)
  })

  it('ein Befehl wartet auf den Stand, auch einer, der nur etwas anzeigt', async () => {
    const st = gesteuert()
    h.store = st
    const dir = projekt()
    const befehl = `node -e "require('fs').writeFileSync('vom-befehl.txt','x')"`
    const r = start(dir, 'Führ den Befehl aus.', [call('run_command', { command: befehl }), say('Erledigt.')])
    expect(await bis(() => haupt() >= 1)).toBe(true)
    await warte(200)
    expect(existsSync(join(dir, 'vom-befehl.txt'))).toBe(false)
    expect(haupt()).toBe(1)
    st.los()
    expect(['success', 'incomplete']).toContain(await fertig(r.runId))
    expect(existsSync(join(dir, 'vom-befehl.txt'))).toBe(true)
  })

  it('Stopp, während ein Schreib-Werkzeug auf den Stand wartet: nichts wird geschrieben, der Auftrag endet sofort', async () => {
    const st = gesteuert()
    h.store = st
    const dir = projekt()
    const r = start(dir, 'Schreib neu.txt.', [call('write_file', { path: 'neu.txt', content: 'neu\n' }), say('Erledigt.')])
    expect(await bis(() => haupt() >= 1)).toBe(true)
    await warte(100)
    const t0 = Date.now()
    abortRun(r.runId)
    expect(await fertig(r.runId)).toBe('aborted')
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(existsSync(join(dir, 'neu.txt'))).toBe(false)
    st.los()
    expect(st.beendet).toContain(r.runId) // der Abschluss ist bestellt (der Speicher hängt ihn hinter den Stand)
  })

  it('Plan-Modus: es wird gar kein Stand begonnen', async () => {
    const st = gesteuert()
    h.store = st
    const r = start(projekt(), 'Mach einen Plan.', [say('1. Erst lesen.')], 'plan')
    await fertig(r.runId)
    expect(st.begonnen).toEqual([])
    expect(haupt()).toBeGreaterThanOrEqual(1)
  })
})

describe.runIf(hatGit)('Welle 91: Stand neben der Anfrage - mit dem echten Speicher', () => {
  const speicher = (): GitCheckpointStore => new GitCheckpointStore(() => join(h.dir, 'git-checkpoints'), () => false, undefined, () => h.dir)
  const gitDrin = (dir: string): void => {
    for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'Anfang']]) execFileSync('git', a, { cwd: dir, stdio: 'ignore' })
  }

  for (const art of ['ohne Repository', 'mit Repository'] as const) {
    it(`${art}: Der Stand liegt vor der ersten Änderung - Zurücksetzen holt Überschriebenes zurück und löscht neu Angelegtes`, async () => {
      const st = speicher()
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const r = start(dir, 'Überschreib src/a.txt und leg neu.txt an.', [call('write_file', { path: 'src/a.txt', content: 'vom Auftrag\n' }), call('write_file', { path: 'neu.txt', content: 'neu\n' }), say('Erledigt.')])
      expect(['success', 'incomplete']).toContain(await fertig(r.runId))
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8')).toBe('vom Auftrag\n')
      const info = (await st.get(r.runId))!
      expect(info.files.map((f) => `${f.kind} ${f.path}`).sort()).toEqual(['created neu.txt', 'modified src/a.txt'])
      await st.undo(r.runId)
      expect(readFileSync(join(dir, 'src', 'a.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('alt\n') // mit Repository gilt autocrlf des Benutzers
      expect(existsSync(join(dir, 'neu.txt'))).toBe(false)
    })

    it(`${art}: sehr kurzer Auftrag ohne Werkzeug - der Stand wird trotzdem abgeschlossen, ohne Änderungen`, async () => {
      const st = speicher()
      h.store = st
      const r = (() => { const dir = projekt(); if (art === 'mit Repository') gitDrin(dir); return start(dir, 'Hallo', [say('Hallo!')]) })()
      expect(['success', 'incomplete']).toContain(await fertig(r.runId))
      const info = (await st.get(r.runId))!
      expect(info.after).toBeTruthy()
      expect(info.files).toEqual([])
    })

    it(`${art}: zwei Aufträge nacheinander im selben Ordner - jeder hat seinen eigenen Stand`, async () => {
      const st = speicher()
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const a = start(dir, 'Leg eins.txt an.', [call('write_file', { path: 'eins.txt', content: '1\n' }), say('Erledigt.')])
      expect(['success', 'incomplete']).toContain(await fertig(a.runId))
      // der zweite beginnt sofort, noch während der erste abgeschlossen wird
      const b = start(dir, 'Leg zwei.txt an.', [call('write_file', { path: 'zwei.txt', content: '2\n' }), say('Erledigt.')])
      expect(['success', 'incomplete']).toContain(await fertig(b.runId))
      expect((await st.get(a.runId))!.files.map((f) => f.path)).toEqual(['eins.txt'])
      expect((await st.get(b.runId))!.files.map((f) => f.path)).toEqual(['zwei.txt'])
      await st.undo(b.runId)
      expect(existsSync(join(dir, 'zwei.txt'))).toBe(false)
      expect(existsSync(join(dir, 'eins.txt'))).toBe(true)
    })

    it(`${art}: Stopp vor der ersten Antwort: der Auftrag endet, der Stand wird abgeschlossen (nichts geändert)`, async () => {
      const st = speicher()
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const r = start(dir, 'Schreib neu.txt.', [{ reasoning: 'Moment.', calls: [{ name: 'write_file', arguments: { path: 'neu.txt', content: 'x' } }], slowMs: 400 }, say('Erledigt.')])
      expect(await bis(() => haupt() >= 1)).toBe(true)
      abortRun(r.runId)
      expect(await fertig(r.runId)).toBe('aborted')
      expect(existsSync(join(dir, 'neu.txt'))).toBe(false)
      const info = await st.get(r.runId)
      expect(info?.after).toBeTruthy()
      expect(info?.files).toEqual([])
      expect(info?.suggestion).toBeUndefined()
    })

    it(`${art}: Fehler des Servers: der Auftrag endet mit Fehler, der Stand wird abgeschlossen`, async () => {
      const st = speicher()
      h.store = st
      const dir = projekt()
      if (art === 'mit Repository') gitDrin(dir)
      const r = start(dir, 'Hallo', Array.from({ length: 8 }, () => ({ status: 400 })))
      expect(await fertig(r.runId)).toBe('error')
      const info = await st.get(r.runId)
      expect(info?.after).toBeTruthy()
      expect(info?.files).toEqual([])
      expect(info?.suggestion).toBeUndefined()
    })
  }
})

// Messung, nicht Teil der normalen Reihe: 15.000 erfundene Dateien, Zeit vom Absenden bis zur ersten Modellanfrage.
describe.runIf(hatGit && process.env.FORGE_MESSEN === '1')('Messung: Zeit bis zur Modellanfrage, Ordner ohne Repository mit 15.000 Dateien', () => {
  it('erster und weitere Aufträge, danach derselbe Ordner über der Grenze', async () => {
    const dir = join(root, 'gross')
    for (let o = 0; o < 150; o++) {
      mkdirSync(join(dir, `ordner-${o}`), { recursive: true })
      for (let d = 0; d < 100; d++) writeFileSync(join(dir, `ordner-${o}`, `datei-${d}.txt`), `Erfundener Inhalt ${o}/${d}\n`.repeat(20))
    }
    h.store = new GitCheckpointStore(() => join(h.dir, 'git-checkpoints'), () => false, undefined, () => h.dir)
    const klein = projekt()
    if (process.env.FORGE_MESSEN_OHNE) h.store = null
    const reihe = ['Vergleich: Ordner mit einer Datei', 'Vergleich: Ordner mit einer Datei, zweiter Auftrag', 'erster Auftrag (Ablage leer)', 'zweiter Auftrag (Ablage gefüllt)', 'dritter Auftrag',
      '21.000 Dateien (über der Grenze), erster Auftrag', '21.000 Dateien, zweiter Auftrag (Frist läuft)', '21.000 Dateien, dritter Auftrag (Frist läuft)']
    for (const welcher of reihe) {
      if (welcher === reihe[5]) for (let o = 150; o < 210; o++) {
        mkdirSync(join(dir, `ordner-${o}`), { recursive: true })
        for (let d = 0; d < 100; d++) writeFileSync(join(dir, `ordner-${o}`, `datei-${d}.txt`), `Erfundener Inhalt ${o}/${d}\n`.repeat(20))
      }
      const wo = welcher.startsWith('Vergleich') ? klein : dir
      const vorher = haupt()
      const t0 = Date.now()
      const r = start(wo, 'Leg neu.txt an.', [call('write_file', { path: 'neu.txt', content: `neu ${t0}\n` }), say('Erledigt.')])
      await bis(() => haupt() > vorher, 60_000)
      const anfrage = Date.now() - t0
      await fertig(r.runId)
      const gesamt = Date.now() - t0
      const info = await (h.store as GitCheckpointStore | null)?.get(r.runId)
      process.stderr.write(`\n[Messung] ${welcher}: Modellanfrage nach ${anfrage} ms, Auftrag fertig nach ${gesamt} ms, Stand: ${info ? `${info.files.length} Datei(en) geändert` : `keiner (${(h.store as GitCheckpointStore | null)?.ohne(r.runId) ?? '-'})`}\n`)
    }
  }, 180_000)
})
