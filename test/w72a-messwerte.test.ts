// Welle 72: Vorlagen, die altes Nachdenken wegwerfen (Punkt 5), Kompression selten und tief (Punkt 6) und die Messwerte je Anfrage samt
// Grund, die mit der Sitzung gespeichert werden (Punkt 7). Echter Weg runs.ts -> agent.ts -> Client gegen kv-sim.ts; nur erfundene Daten.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, RunTelemetry, Session, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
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

import { abortRun, isRunBusy, startRun, steerRun, THINKING_DROPS_TEXT, waitForRun } from '../src/main/runs'
import { createSession, forkSession, getSession, getSessionForUi, recordRunOutcome } from '../src/main/sessions'
import { onBusEvent } from '../src/main/session-extras'
import { addSink } from '../src/main/bus'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { promptSegments, recordSentPrompt, describeRequest, resetKvRegistry, REASON_NEW_CHAT, REASON_ONLY_NEW } from '../src/core/llm/kvcache'
import { SESSION_REQUEST_RUNS_MAX } from '../src/core/types'
import { measure, sourceFile, startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
const dirs: string[] = []
const events: RunEvent[] = []
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const read = (...files: string[]): SimTurn => ({ reasoning: thought(`Lese ${files.join(', ')}`), calls: files.map((path) => ({ name: 'read_file', arguments: { path } })) })
const done: SimTurn = { reasoning: thought('Abschluss', 400), content: '## Fertig\n- Ergebnis: erledigt' }
const edit = (k: number): SimTurn => ({ reasoning: thought('Aendern'), calls: [{ name: 'edit_file', arguments: { path: `src/modul${k}.js`, old_text: `export function rechne${k}_0(a, b) {`, new_content: `export function neu${k}(a) { return a }\nexport function rechne${k}_0(a, b) {` } }] })
const verify: SimTurn = { reasoning: thought('Pruefen', 300), calls: [{ name: 'verify', arguments: {} }] }

function project(n: number, lines: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-w72a-m-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'src'))
  for (let k = 1; k <= n; k++) writeFileSync(join(dir, 'src', `modul${k}.js`), sourceFile(k, lines))
  writeFileSync(join(dir, 'pruef.js'), "console.log('1 passed')\n")
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node pruef.js' } }))
  return dir
}
async function send(sessionId: string, text: string, turns: SimTurn[], status: 'success' | 'aborted' | 'error' = 'success', during?: (runId: string) => Promise<void> | void): Promise<string> {
  sim.turns = [...turns]
  const r = startRun({ sessionId, userInput: text, mode: 'auto', model: sim.model })
  await during?.(r.runId)
  const s = await waitForRun(r.runId, undefined, 10)
  expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe(status)
  while (isRunBusy()) await wait(5)
  await wait(40)
  return r.runId
}
/** Die Attrappe unter neuem Modellnamen: Selbsttest-Ergebnisse gelten je Server und Modell. */
function template(thinking: 'keep' | 'ask' | 'drop', name: string): void {
  sim.template = { thinking, effortEarly: true }
  sim.model = name
  h.settings.model.model = name
}
const stored = (id: string): Session => JSON.parse(readFileSync(join(h.dir, 'sessions', `${id}.json`), 'utf8')) as Session

beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w72a-m-daten-'))
  dirs.push(h.dir)
  sim = await startKvSim()
  addSink((c, p) => { if (c === 'run:event') events.push(p as RunEvent) })
  addSink(onBusEvent)
})
afterAll(async () => {
  await sim.close()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
beforeEach(async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.settings.model.baseUrl = sim.url
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  h.settings.server.autoStart = false
  h.settings.web.autoErrorResearch = false
  template('keep', 'm')
  sim.nCtx = 98304
  sim.reqs.length = 0
  events.length = 0
  resetEngineRegistry()
  resetKvRegistry()
})

describe('Chat-Vorlage wirft altes Nachdenken weg', () => {
  const notices = (): number => events.filter((e) => e.type === 'error' && !e.fatal && e.message === THINKING_DROPS_TEXT).length

  it('hilft preserve_thinking, schickt Forge es in jeder Anfrage mit: nichts doppelt gelesen, kein Hinweis', async () => {
    template('ask', 'erfunden-fragt')
    const s = createSession(project(4, 120), 'auto', sim.model)
    await send(s.id, 'Modul 1 ergänzen.', [read('src/modul1.js'), edit(1), verify, done])
    await send(s.id, 'Modul 2 genauso.', [read('src/modul2.js'), edit(2), verify, done])
    expect(sim.reqs.every((r) => r.body.chat_template_kwargs?.preserve_thinking === true)).toBe(true)
    expect(Math.max(...measure(sim.reqs).map((r) => r.reread))).toBeLessThan(600)
    expect(notices()).toBe(0)
    expect(getSession(s.id).thinkingWire).toBe('preserve')
  }, 30_000)

  it('hilft es nicht: Steuern mitten im Lauf und Kritiker lesen trotzdem fast nichts neu, der Hinweis steht einmal im Chat', async () => {
    template('drop', 'erfunden-wirft-weg')
    h.settings.agent.criticSkipGreen = false // Kritiker auch bei sauberem Gruen (sonst entfaellt er)
    const s = createSession(project(6, 120), 'auto', sim.model)
    await send(s.id, 'Module 1 bis 4 ergänzen.', [
      read('src/modul1.js'), read('src/modul2.js'), read('src/modul3.js'), { ...edit(1), slowMs: 3 }, verify, done
    ], 'success', async (runId) => {
      while (sim.reqs.length < 4) await wait(2)
      expect(steerRun({ runId, text: 'Modul 4 bitte auslassen.' }).ok).toBe(true)
    })
    const rows = measure(sim.reqs)
    expect(sim.reqs.some((r) => r.kind === 'nebenbei' && r.prompt.includes('Kritiker-Runde'))).toBe(true)
    expect(sim.reqs.at(-1)!.prompt).toContain('Modul 4 bitte auslassen.')
    expect(Math.max(...rows.map((r) => r.reread)), JSON.stringify(rows)).toBeLessThan(800)
    expect(notices()).toBe(1)
    await send(s.id, 'Danke. Was fehlt?', [done])
    expect(notices()).toBe(1)
    const rec = getSession(s.id).runRecords![events.filter((e) => e.type === 'done').at(-1)!.runId]!.telemetry!.requests!
    expect(rec[0]!.reason).toMatch(/Vorlage .*alten Denktext/)
    expect(rec[0]!.rereadTokens).toBeGreaterThan(0)
  }, 30_000)
})

describe('Kompression selten und tief', () => {
  it('Fenster 65.535 / Schwelle 80 %: 31 Runden mit je zwei 180-Zeilen-Dateien -> höchstens 3 Kompressionen, jede auf etwa die Hälfte', async () => {
    sim.nCtx = 65535
    Object.assign(h.settings.agent, { compressThresholdPct: 80, readBudget: 0 })
    const s = createSession(project(60, 180), 'auto', sim.model)
    const run = await send(s.id, 'Lies alle Module und sag mir, was sie tun.', [...Array.from({ length: 30 }, (_, i) => read(`src/modul${2 * i + 1}.js`, `src/modul${2 * i + 2}.js`)), done])
    const packed = events.filter((e): e is Extract<RunEvent, { type: 'compressed' }> => e.type === 'compressed')
    expect(packed.length).toBeGreaterThanOrEqual(1)
    expect(packed.length).toBeLessThanOrEqual(3)
    for (const c of packed) expect(c.removedTokens).toBeGreaterThan(24_000) // Schwelle 52,4k -> Ziel ~23,6k in EINEM Schritt
    const main = sim.reqs.filter((r) => r.kind === 'main')
    expect(main.length).toBe(31)
    expect(new Set(main.map((r) => JSON.stringify([r.body.tools, r.body.messages[0]]))).size).toBe(1)
    // Der Auftrag und jede gelesene Datei bleiben genannt - gekuerzt ist nur der Inhalt
    const last = main.at(-1)!.prompt
    expect(last).toContain('Lies alle Module und sag mir, was sie tun.')
    for (let k = 1; k <= 60; k++) expect(last, `modul${k}`).toContain(`src/modul${k}.js`)
    // und die Messwerte nennen genau so viele Kompressionen wie es gab
    const rec = getSession(s.id).runRecords![run]!.telemetry!.requests!
    expect(rec.filter((r) => /^Kompression/.test(r.reason)).length).toBe(packed.length)
    expect(rec.filter((r) => r.rereadTokens > 0 && !/^Kompression/.test(r.reason))).toEqual([])
  }, 60_000)
})

describe('Messwerte je Anfrage', () => {
  const telemetry = (id: string, runId: string): RunTelemetry => stored(id).runRecords![runId]!.telemetry!

  it('stehen nach Erfolg, Stopp und Fehler in der Sitzungsdatei; Summe passt je Anfrage', async () => {
    const s = createSession(project(4, 120), 'auto', sim.model)
    const good = await send(s.id, 'Modul 1 ergänzen.', [read('src/modul1.js'), edit(1), verify, done])
    const stop = await send(s.id, 'Modul 2 genauso.', [read('src/modul2.js'), { reasoning: thought('lang', 6000), slowMs: 20 }], 'aborted', async (runId) => {
      const n = sim.reqs.length
      while (sim.reqs.length < n + 2) await wait(3)
      await wait(60)
      abortRun(runId)
    })
    const bad = await send(s.id, 'Modul 3 genauso.', [read('src/modul3.js'), { status: 400 }, { status: 400 }, { status: 400 }], 'error')
    for (const [run, status] of [[good, 'success'], [stop, 'aborted'], [bad, 'error']] as const) {
      expect(stored(s.id).runRecords![run]!.status).toBe(status)
      const list = telemetry(s.id, run).requests!
      expect(list.length, status).toBeGreaterThanOrEqual(2)
      for (const r of list) {
        expect(Math.abs(r.cachedTokens + r.newTokens + r.rereadTokens - r.promptTokens), JSON.stringify(r)).toBeLessThanOrEqual(2)
        expect(r.reason).toMatch(/[.!?]$/)
        expect(r.round).toBeGreaterThanOrEqual(1)
      }
    }
    expect(telemetry(s.id, good).requests![0]).toMatchObject({ round: 1, rereadTokens: 0 })
    expect(telemetry(s.id, stop).requests!.at(-1)!.reason).toMatch(/^Anfrage abgebrochen\. /)
    // dieselben Werte bekam das Fenster schon mit dem Laufende
    const doneEvent = events.find((e) => e.type === 'done' && e.runId === good) as Extract<RunEvent, { type: 'done' }>
    expect(telemetry(s.id, good)).toEqual(JSON.parse(JSON.stringify(doneEvent.telemetry)))
  }, 30_000)

  it('nur die jüngsten Läufe behalten die Einzelliste; Fenster und App bekommen den Prompt-Anfang nicht, ein Abzweig schon', async () => {
    const s = createSession(project(2, 40), 'auto', sim.model)
    await send(s.id, 'Hallo.', [done])
    const t: RunTelemetry = { totalMs: 1, rounds: 1, toolCalls: 0, requests: [{ round: 1, promptTokens: 10, cachedTokens: 0, newTokens: 10, rereadTokens: 0, reason: 'erfunden.' }] } as unknown as RunTelemetry
    for (let i = 0; i < SESSION_REQUEST_RUNS_MAX + 3; i++) recordRunOutcome(s.id, `erfunden-${i}`, { status: 'success', endedAt: Date.now() + 1000 + i, telemetry: structuredClone(t) })
    const recs = Object.values(stored(s.id).runRecords!)
    expect(recs.filter((r) => r.telemetry?.requests).length).toBe(SESSION_REQUEST_RUNS_MAX)
    expect(recs.filter((r) => r.telemetry && !r.telemetry.requests).length).toBe(4)
    expect(getSession(s.id).promptStart?.system).toBeTruthy()
    expect('promptStart' in getSessionForUi(s.id)).toBe(false)
    expect(forkSession(s.id, getSession(s.id).messages.length - 1).promptStart).toEqual(getSession(s.id).promptStart)
  }, 30_000)

  it('Gründe nennen die genaue Ursache', () => {
    const tool = (name: string, d = ''): object => ({ type: 'function', function: { name, description: `${d} ${'erfunden '.repeat(200)}`, parameters: {} } })
    const talk = [{ role: 'user', content: 'Frage '.repeat(1500) }, { role: 'assistant', content: 'Antwort '.repeat(1500) }]
    const segs = (system: string, tools: object[], extra: object[] = []): ReturnType<typeof promptSegments> => promptSegments('m', '', [{ role: 'system', content: system }, ...talk, ...extra], tools)
    const sys = `Zeile eins\nPrüfbefehl: a\n${'Regel. '.repeat(900)}`
    const before = segs(sys, [tool('read_file'), tool('verify')])
    const own = recordSentPrompt('http://x', 'chat', before)
    const base = { tag: 'chat', mainTag: 'chat', prevOwn: own, prevSlot: own, historyCount: 3, timings: null }
    const why = (cur: typeof before, over: object = {}): string => describeRequest({ ...base, cur, ...over }).reason
    expect(why(segs(sys, [tool('read_file'), tool('verify')], [{ role: 'user', content: 'neu' }]))).toBe(REASON_ONLY_NEW)
    expect(why(segs(sys, [tool('read_file'), tool('verify'), tool('notes')]))).toMatch(/Tool-Liste geändert \(neu notes\)/)
    expect(why(segs(sys.replace('Prüfbefehl: a', 'Prüfbefehl: b'), [tool('read_file'), tool('verify')]))).toMatch(/Systemprompt geändert \(Zeile 2: „Prüfbefehl: a“ → „Prüfbefehl: b“\)/)
    expect(why(before, { hint: 'compressed' })).toMatch(/^Kompression: /)
    expect(describeRequest({ tag: 'chat', mainTag: 'chat', cur: before, timings: null }).reason).toBe(REASON_NEW_CHAT)
    // Anderer Chat bzw. Nebenaufruf lag dazwischen auf dem einzigen Platz
    const other = recordSentPrompt('http://x', 'anderer', promptSegments('m', '', [{ role: 'system', content: 'ganz anders '.repeat(400) }]), 'Titel')
    const swapped = describeRequest({ ...base, prevSlot: other, cur: before })
    expect(swapped.reason).toMatch(/Titel|anderer/)
    expect(swapped.rereadTokens).toBeGreaterThan(1000)
    expect(why(before, { modelCold: 'Modell war entladen – es wird neu geladen' })).toMatch(/^Modell war entladen/)
    expect(why(before, { timings: { cacheTokens: 0, promptEvalTokens: 6000, promptEvalMs: 900 }, firstTokenMs: 30_000 })).toMatch(/^Modell neu geladen/)
    expect(why(promptSegments('m', '', [{ role: 'user', content: 'Titel?' }]), { tag: 'Titel', prevOwn: own })).toMatch(/^Nebenaufruf „Titel“/)
  })
})
