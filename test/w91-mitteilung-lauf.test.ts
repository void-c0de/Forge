// Welle 91: der echte Weg runs.ts -> agent.ts gegen die Server-Attrappe - runs.ts meldet den Satz zwischen den Schritten als
// Zwischenstand und den ersten Satz der Schlussantwort bei „fertig“. Nur erfundene Texte und Dateien.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as [string, unknown][], notes: [] as unknown[][], onEvent: null as null | ((ch: string, p: unknown) => void) }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.events.push([channel, p]); h.onEvent?.(channel, p) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.ui.modelTitle = false // ohne Titel-Nachfrage: hier zaehlen nur die Mitteilungen
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), ensureRunning: async () => undefined, onStatus: () => () => undefined }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: (...a: unknown[]) => { h.notes.push(a) } }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))


import { isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, getSession } from '../src/main/sessions'
import { titelAnzeige } from '../src/core/title'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { startKvSim, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
let root = ''
let app = ''
let n = 0
beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w91-mitteilung-')))
  h.dir = join(root, 'daten')
  mkdirSync(h.dir)
  sim = await startKvSim()
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: 'sim', contextWindow: 200_000 }
  h.settings.server.autoStart = false
  h.settings.agent = { ...h.settings.agent, autoLearn: false, scout: false, prewarm: false }
})
afterAll(async () => { await sim.close(); rmSync(root, { recursive: true, force: true }) })
beforeEach(() => {
  resetKvRegistry(); resetEngineRegistry()
  h.events.length = 0; h.notes.length = 0
  app = join(root, `p${++n}`)
  mkdirSync(join(app, 'src'), { recursive: true })
  writeFileSync(join(app, 'src/a.ts'), 'export const a = 1\n')
})

async function lauf(sessionId: string, text: string, turns: SimTurn[]): Promise<string> {
  sim.turns = [...turns]
  const { runId } = startRun({ sessionId, userInput: text, mode: 'auto', model: sim.model })
  const s = await waitForRun(runId, undefined, 10)
  while (isRunBusy()) await new Promise((r) => setTimeout(r, 5))
  return s?.status ?? ''
}
const lies: SimTurn['calls'] = [{ name: 'read_file', arguments: { path: 'src/a.ts' } }]

describe('runs.ts meldet Zwischenstände', () => {
  it('Text mit Werkzeug-Aufruf wird Zwischenstand; ohne Text nichts; die Schlussantwort kommt nur über „fertig“ mit ihrem ersten Satz', async () => {
    const s = createSession(app, 'auto', 'sim')
    const status = await lauf(s.id, 'Sieh dir die Datei an.', [
      { reasoning: 'Erst lesen.', content: 'Ich lese zuerst die **Datei** mit dem Wert.', calls: lies },
      { reasoning: 'Noch einmal, still.', calls: lies },
      { reasoning: 'Genug.', content: 'Der Wert steht auf eins. Mehr war nicht zu tun.' }
    ])
    expect(status).toBe('success')
    const chat = titelAnzeige(getSession(s.id).title).slice(0, 60)
    expect(chat.length).toBeGreaterThan(0)
    // runs.ts reicht den rohen Text weiter (notify.ts bereitet ihn auf) und nennt den Chat
    expect(h.notes).toEqual([
      ['zwischen', chat, 'Ich lese zuerst die **Datei** mit dem Wert.', s.id],
      ['done', `Fertig: ${chat}`, 'Der Wert steht auf eins.', s.id]
    ])
  })
  it('ein Auftrag ohne Zwischentext meldet nur „fertig“', async () => {
    const s = createSession(app, 'auto', 'sim')
    await lauf(s.id, 'Sieh dir die Datei an.', [{ reasoning: 'Lesen.', calls: lies }, { reasoning: 'Fertig.', content: 'Gelesen.' }])
    expect(h.notes.map((x) => x[0])).toEqual(['done'])
    expect(h.notes[0]![1]).toBe('Forge: Auftrag fertig') // „Gelesen.“ ist kein Satz: es bleibt beim Chat-Titel
  })
  it('Gegenprobe: ein Schritt mit leerem Text (nur Leerzeichen) und Werkzeug-Aufruf meldet nichts', async () => {
    const s = createSession(app, 'auto', 'sim')
    await lauf(s.id, 'Sieh dir die Datei an.', [
      { reasoning: 'Erst lesen.', content: 'Ich lese die Datei mit dem Wert.', calls: lies },
      { reasoning: 'Still.', content: '   ', calls: lies },
      { reasoning: 'Genug.', content: 'Der Wert steht auf eins. Mehr war nicht zu tun.' }
    ])
    expect(h.notes.filter((x) => x[0] === 'zwischen').map((x) => x[2])).toEqual(['Ich lese die Datei mit dem Wert.'])
    expect(h.notes.every((x) => x[3] === s.id)).toBe(true)
  })
  it('Gegenprobe: endet ein Lauf ohne „done“, nimmt runs.ts den Zwischenstand trotzdem weg', () => {
    const quelle = readFileSync(join(__dirname, '..', 'src/main/runs.ts'), 'utf8')
    expect(quelle).toMatch(/if \(summary\.status === 'running'\) \{[^}]*notifyRunEvent\('ruhe', '', '', q\.sessionId\)/)
  })
})
