// Welle 88 (Schritt 1 des Fahrplans, Teile b und c): Die Zähler eines Laufs landen als reine Zahlen in <Datenordner>/werkzeug-zahlen.json -
// einmal je Laufende, nie in der Chat-Datei. Der Lauf-Eintrag trägt vier kurze Kennungen (Server-Stand, Denkstufe, Forge-Build, Commit).
// Echter Weg runs.ts -> agent.ts -> session-extras.ts gegen kv-sim.ts; Datenordner und Projekt sind Temp-Ordner mit erfundenen Daten.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, Session, Settings } from '../src/core/types'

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

import { isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, recordRunOutcome } from '../src/main/sessions'
import { onBusEvent } from '../src/main/session-extras'
import { addSink } from '../src/main/bus'
import { resetEngineRegistry } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { leereZahlen, type WerkzeugZahlen } from '../src/core/werkzeug-zahlen'
import { leseZahlen, merkeLaufStand, nimmLaufStand, verbucheZahlen, ZAHLEN_DATEI } from '../src/main/werkzeug-zahlen'
import { startKvSim, thought, type KvSim, type SimTurn } from './kv-sim'

let sim: KvSim
const dirs: string[] = []
const events: RunEvent[] = []
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const GEHEIM = 'ERFUNDENES_GEHEIMWORT_0815'
const stored = (id: string): Session => JSON.parse(readFileSync(join(h.dir, 'sessions', `${id}.json`), 'utf8')) as Session
const temp = (name: string): string => { const d = mkdtempSync(join(tmpdir(), name)); dirs.push(d); return d }

async function send(sessionId: string, text: string, turns: SimTurn[]): Promise<string> {
  sim.turns = [...turns]
  const r = startRun({ sessionId, userInput: text, mode: 'auto', model: sim.model })
  const s = await waitForRun(r.runId, undefined, 10)
  expect(s?.status, `${s?.endReason ?? ''} ${s?.endMessage ?? ''}`).toBe('success')
  while (isRunBusy()) await wait(5)
  await wait(40)
  return r.runId
}

beforeAll(async () => {
  h.dir = temp('forge-w88-daten-')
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
  h.settings.ui.modelTitle = false
  h.settings.server.autoStart = false
  h.settings.web.autoErrorResearch = false
  sim.template = { thinking: 'keep', effortEarly: true }
  sim.model = 'erfunden-w88'
  h.settings.model.model = sim.model
  sim.nCtx = 98304
  sim.reqs.length = 0
  events.length = 0
  resetEngineRegistry()
  resetKvRegistry()
})

describe('Welle 88: werkzeug-zahlen.json und Lauf-Eintrag', () => {
  it('w88: echter Lauf - Zahlen stehen in der Datei, nicht im Chat; der Lauf-Eintrag nennt Denkstufe und Forge-Build', async () => {
    const proj = temp('forge-w88-proj-')
    writeFileSync(join(proj, 'notiz.txt'), `erste Zeile ${GEHEIM}\nzweite Zeile\n`)
    writeFileSync(join(proj, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node -e "0"' } }))
    const s = createSession(proj, 'auto', sim.model)
    const lies: SimTurn = { reasoning: thought('Lesen'), calls: [{ name: 'read_file', arguments: { path: 'notiz.txt' } }] }
    const schreib: SimTurn = { reasoning: thought('Schreiben'), calls: [{ name: 'write_file', arguments: { path: 'notiz.txt', content: 'ganz neu\n' } }] }
    const pruef: SimTurn = { reasoning: thought('Pruefen'), calls: [{ name: 'verify', arguments: {} }] }
    const fertig: SimTurn = { reasoning: thought('Abschluss'), content: 'Erledigt.' }
    const run1 = await send(s.id, 'Schreib die erfundene Notiz neu.', [lies, schreib, pruef, fertig])

    const datei = join(h.dir, ZAHLEN_DATEI)
    expect(existsSync(datei)).toBe(true)
    const roh = readFileSync(datei, 'utf8')
    const d1 = leseZahlen(h.dir)
    expect(d1.laeufe).toBe(1)
    expect(d1.letzter).toEqual(d1.summe)
    expect(d1.letzter.werkzeuge['read_file']).toMatchObject({ aufrufe: 1, fehler: 0 })
    expect(d1.letzter.werkzeuge['write_file']).toMatchObject({ aufrufe: 1, fehler: 0 })
    expect(d1.letzter.werkzeuge['verify']).toMatchObject({ aufrufe: 1 })
    expect(d1.letzter.neuGeschrieben).toEqual({ anzahl: 1, bytes: 9 })
    expect(d1.letzter.token.denken + d1.letzter.token.antwort + d1.letzter.token.argumente).toBeGreaterThan(0)
    // nur Zahlen: kein Inhalt, kein Pfad, kein Auftragstext, kein Modellname
    for (const wort of [GEHEIM, 'notiz', 'ganz neu', 'Schreib die', proj, sim.model, s.id, run1]) expect(roh).not.toContain(wort)
    const blaetter = (v: unknown): unknown[] => (v && typeof v === 'object' ? Object.values(v).flatMap(blaetter) : [v])
    expect(blaetter(JSON.parse(roh)).every((v) => typeof v === 'number')).toBe(true)

    // Chat-Datei: Messwerte ja, Zähler nein; dazu die kurzen Kennungen
    const rec = stored(s.id).runRecords![run1]!
    expect(rec.telemetry).toBeDefined()
    expect(JSON.stringify(stored(s.id))).not.toContain('"werkzeuge"')
    expect(rec.denkstufe).toBe(h.settings.model.reasoningEffort ?? 'medium')
    expect(rec.forgeBuild === undefined || /^\d+(\.\d+)?$/.test(rec.forgeBuild)).toBe(true) // im Test ohne Build-Konstanten: fehlt

    // zweiter Lauf: Summe wächst, „letzter“ ist nur der zweite
    await send(s.id, 'Lies sie noch einmal.', [lies, fertig])
    const d2 = leseZahlen(h.dir)
    expect(d2.laeufe).toBe(2)
    expect(d2.letzter.werkzeuge['write_file']).toBeUndefined()
    expect(d2.letzter.werkzeuge['read_file']!.aufrufe).toBe(1)
    expect(d2.summe.werkzeuge['read_file']!.aufrufe).toBe(2)
    expect(d2.summe.neuGeschrieben.anzahl).toBe(1)
    expect(d2.seit).toBe(d1.seit)
  }, 30_000)

  it('w88: Datei kaputt oder fehlt - neu anfangen, nie werfen; fremder Text in der Datei fällt weg', () => {
    const dir = temp('forge-w88-datei-')
    expect(leseZahlen(dir).laeufe).toBe(0)
    expect(verbucheZahlen(dir, undefined)).toBe(false)
    writeFileSync(join(dir, ZAHLEN_DATEI), '{ kaputt')
    const z: WerkzeugZahlen = { ...leereZahlen(), werkzeuge: { grep: { aufrufe: 2, fehler: 1, ms: 30, zeichen: 400 } }, kuerzungen: { zeile: 1, zeilen: 0, zeichen: 2, datei: 0 } }
    expect(verbucheZahlen(dir, z, 1000)).toBe(true)
    expect(leseZahlen(dir)).toEqual({ version: 1, laeufe: 1, seit: 1000, zuletzt: 1000, summe: z, letzter: z })
    writeFileSync(join(dir, ZAHLEN_DATEI), JSON.stringify({ version: 1, laeufe: 3, seit: 5, zuletzt: 9, summe: { werkzeuge: { grep: { aufrufe: 1 }, 'ein Satz als Name': { aufrufe: 1 } }, notiz: GEHEIM }, letzter: null }))
    expect(verbucheZahlen(dir, z, 2000)).toBe(true)
    const d = leseZahlen(dir)
    expect(d.laeufe).toBe(4)
    expect(d.summe.werkzeuge).toEqual({ grep: { aufrufe: 3, fehler: 1, ms: 30, zeichen: 400 } })
    expect(readFileSync(join(dir, ZAHLEN_DATEI), 'utf8')).not.toContain(GEHEIM)
    // nicht schreibbarer Ort: false statt Fehler
    expect(verbucheZahlen(join(dir, 'gibt', 'es', 'nicht'), z)).toBe(false)
  })

  it('w88: Lauf-Eintrag behält die vier Kennungen; der Stand wird genau einmal abgeholt', () => {
    const s = createSession(temp('forge-w88-proj2-'), 'auto', 'erfunden-w88')
    merkeLaufStand('r-x', { serverStand: 'b6123-abc', denkstufe: 'high', forgeBuild: '120.2', commit: 'dd6bfb4' })
    const stand = nimmLaufStand('r-x')
    expect(nimmLaufStand('r-x')).toEqual({}) // genau einmal abgeholt
    recordRunOutcome(s.id, 'r-x', { status: 'success', endedAt: 5, telemetry: { totalMs: 1, prefillMs: 0, thinkingMs: 0, outputMs: 0, toolsMs: 0, verifyMs: 0, rounds: 1, toolCalls: 0 }, ...stand })
    const rec = stored(s.id).runRecords!['r-x']!
    expect(rec).toMatchObject({ serverStand: 'b6123-abc', denkstufe: 'high', forgeBuild: '120.2', commit: 'dd6bfb4' })
    expect(rec.telemetry!.rounds).toBe(1)
  })
})
