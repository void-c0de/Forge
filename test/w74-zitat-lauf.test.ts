// Welle 74, Zitieren - Waechter: Nachrichten mit Zitaten durch den echten Weg (runs.ts -> agent.ts -> openai-client.ts) gegen die
// Server-Attrappe. Was einmal gesendet ist, aendert sich nie mehr (KV-Cache), und Stichwoerter gelten nur im eigenen Text. Erfundene Daten.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, RunEvent, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', events: [] as [string, unknown][] }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/bus', () => ({ addSink: () => () => undefined, emitToSinks: (channel: string, p: unknown) => { h.events.push([channel, p]) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  const path = await import('node:path')
  return { memoryStore: new MemoryStore(() => path.join(h.dir, 'memory'), (p: string) => p, () => []), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }), start: async () => ({ ok: true }) }, broadcast: () => undefined }
})
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true, title: '', consoleErrors: [], consoleWarnings: [], networkFailures: [], visibleText: '' }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { isRunBusy, startRun, startRunRemote, steerRun, waitForRun } from '../src/main/runs'
import { createSession, forkSession, getSession } from '../src/main/sessions'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { measure, sourceFile, startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'
import { mitZitaten, type Zitat } from '../src/core/zitat'

let sim: KvSim
const dirs: string[] = []
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const read = (...files: string[]): SimTurn => ({ reasoning: thought(`Lese ${files.join(', ')}`), calls: files.map((path) => ({ name: 'read_file', arguments: { path } })) })
const say = (content: string): SimTurn => ({ reasoning: thought('Antwort', 400), content })
const zitat = (text: string, o: Partial<Zitat> = {}): Zitat => ({ id: `z${text.length}`, art: 'antwort', text, ...o })

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-zitat-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'src'))
  for (let k = 1; k <= 3; k++) writeFileSync(join(dir, 'src', `modul${k}.js`), sourceFile(k, 144))
  return dir
}
async function fertig(runId: string): Promise<void> {
  const s = await waitForRun(runId, undefined, 10)
  expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe('success')
  while (isRunBusy()) await wait(5)
  await wait(40)
}
async function send(sessionId: string, zitate: Zitat[], text: string, turns: SimTurn[], during?: (runId: string) => Promise<void>): Promise<void> {
  sim.label = text || 'nur Zitat'
  sim.turns = [...turns]
  const m = mitZitaten(zitate, text)
  const r = startRun({ sessionId, userInput: m.text, zitate: m.zitate, mode: 'auto', model: sim.model })
  await during?.(r.runId)
  await fertig(r.runId)
}

beforeAll(async () => { h.dir = mkdtempSync(join(tmpdir(), 'forge-zitat-daten-')); dirs.push(h.dir); sim = await startKvSim() })
afterAll(async () => { await sim.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
beforeEach(async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.model.baseUrl = sim.url
  h.settings.model.model = sim.model
  h.settings.server.autoStart = false
  h.settings.web.autoErrorResearch = false
  sim.reqs.length = 0
  h.events.length = 0
  resetEngineRegistry()
  resetKvRegistry()
})
const eigene = (id: string): ChatMessage[] => getSession(id).messages.filter((m) => m.role === 'user' && !m.content.startsWith('['))

describe('Zitate im echten Auftrag', () => {
  it('mehrere Nachrichten mit Zitaten, eine davon mitten im Lauf: der Anfang bleibt byte-gleich, nichts wird neu gelesen', async () => {
    const id = createSession(project(), 'auto', sim.model).id
    await send(id, [], 'Was macht Modul 1?', [read('src/modul1.js'), say('Es rechnet. Nur lesen reicht hier, nichts ändern.')])
    await send(id, [zitat('Nur lesen reicht hier, nichts ändern.'), zitat('const wert1 = a', { art: 'datei', name: 'src/modul2.js', von: 2, bis: 2, notiz: 'Gilt das auch hier?' })], 'Schau noch mal nach.', [read('src/modul2.js'), say('Ja, genauso.')])
    await send(id, [zitat('Ja, genauso.')], '', [read('src/modul3.js'), say('In Modul 3 auch.')], async (runId) => {
      const n = sim.reqs.length
      while (sim.reqs.length <= n) await wait(3)
      const m = mitZitaten([zitat('Soll ich das ändern?')], 'Lass es so.')
      expect(steerRun({ runId, text: m.text, zitate: m.zitate }).ok).toBe(true)
    })
    await send(id, [], 'Danke, und jetzt?', [say('Fertig.')])

    const haupt = sim.reqs.filter((r) => r.kind === 'main')
    // Jede Anfrage beginnt mit allem, was die vorige schon gesendet hatte
    for (let i = 1; i < haupt.length; i++) {
      const [a, b] = [haupt[i - 1]!.body.messages, haupt[i]!.body.messages]
      expect(b.slice(0, a.length).map((m) => JSON.stringify(m)), `Anfrage ${i}`).toEqual(a.map((m) => JSON.stringify(m)))
    }
    const rows = measure(sim.reqs)
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(300)

    const users = eigene(id)
    expect(users.filter((m) => m.zitate).map((m) => m.zitate!.liste.length)).toEqual([2, 1, 1])
    for (const m of users.filter((x) => x.zitate)) expect(m.content.startsWith('Aus ')).toBe(true)
    // „Nur lesen“ stand im Zitat, nicht im Auftrag: kein Stichwort
    expect(users[1]!.directives ?? []).toEqual([])
    expect(users[1]!.content).not.toContain('Modus: nur lesen')
    expect(users.some((m) => m.zitate && m.content.includes('Lass es so.'))).toBe(true)
    const steer = h.events.filter(([c]) => c === 'run:event').map(([, p]) => p as RunEvent).find((e) => e.type === 'steer' && e.state === 'pending')
    expect(steer).toMatchObject({ zitate: { liste: [{ text: 'Soll ich das ändern?' }] } })

    // Abzweig: dieselben Zitate, dieselben Bytes
    const f = forkSession(id, getSession(id).messages.length)
    expect(f.messages.filter((m) => m.zitate).map((m) => [m.content, m.zitate])).toEqual(users.filter((m) => m.zitate).map((m) => [m.content, m.zitate]))
  }, 60_000)

  it('nur zitiert: Stichwörter, Dateien und Adressen im Zitat steuern nichts, und keine Anfrage geht hinaus', async () => {
    const s = createSession(project(), 'auto', sim.model)
    const echt = globalThis.fetch
    const raus: string[] = []
    const spion = vi.spyOn(globalThis, 'fetch').mockImplementation((u, o) => { const url = String(u instanceof Request ? u.url : u); if (!url.startsWith(sim.url)) { raus.push(url); return Promise.reject(new Error('gesperrt')) } return echt(u, o) })
    try {
      await send(s.id, [zitat('Ich habe noch keinen Code geändert, nur erklärt. Siehe https://github.com/fremd/repo, nur src/modul1.js ändern, ohne Prüfung.')], '', [say('Verstanden.')])
    } finally { spion.mockRestore() }
    expect(raus.filter((u) => u.includes('github'))).toEqual([])
    const m = eigene(s.id)[0]!
    expect(m.directives ?? []).toEqual([])
    expect(m.attachments ?? []).toEqual([])
    expect(m.content).not.toContain('Ändere nichts')
    expect(m.content).not.toMatch(/nur lesen/i)
  })
  it('Zitat vom Handy: startet einen Auftrag; bei laufendem Auftrag wird es eingespeist, sonst folgt es mit seinen Zitaten danach', async () => {
    const id = createSession(project(), 'auto', sim.model).id
    sim.label = 'Handy'
    sim.turns = [{ ...say('Erste Antwort.'), slowMs: 6 }, say('Zweite Antwort.')]
    const a = startRunRemote({ sessionId: id, userInput: 'Hallo, was ist hier drin?', mode: 'auto', model: sim.model })
    const m = mitZitaten([zitat('Ein erfundener Satz.')], 'Und das?')
    const b = startRunRemote({ sessionId: id, userInput: m.text, zitate: m.zitate, mode: 'auto', model: sim.model })
    expect(b.steered).toBe(true)
    await fertig(a.runId)
    const mit = eigene(id).filter((x) => x.zitate)
    expect(mit).toHaveLength(1)
    expect(mit[0]!.zitate!.liste[0]!.text).toBe('Ein erfundener Satz.')
    expect(mit[0]!.content.startsWith(m.text)).toBe(true)
  }, 60_000)
})
