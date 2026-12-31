// Welle 87 (Fahrplan Schritt 6): „Verlauf zusammenfassen“ kuerzt nur noch, was das Modell bekommt - der sichtbare Chat bleibt stehen.
// Echter Ablauf (kompression.ts, derselbe Weg fuer PC und Handy-App) gegen den Ein-Slot-Server (test/ein-platz.ts), der zaehlt, was neu
// eingelesen wird. Nur erfundene Testdaten, kein Modell.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { ChatMessage, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => h.dir, isPackaged: false, on: () => undefined, getAppMetrics: () => [], getVersion: () => '0' },
  BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined, on: () => undefined }, shell: {}, Notification: class {}, screen: {},
  powerSaveBlocker: { isStarted: () => false }, powerMonitor: { on: () => undefined }, safeStorage: { isEncryptionAvailable: () => false }
}))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => h.settings, saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, defaultDataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', async () => {
  const { MemoryStore } = await import('../src/core/memory/store')
  return { broadcast: () => undefined, memoryStore: new MemoryStore(() => join(h.dir, 'memory')), usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }
})
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), fallbackWindow: () => ({ contextWindow: 100_000, source: 'geschaetzt' }) }))

import { gpuSlot, isRunBusy, prewarmSession, startRun, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession, saveSession } from '../src/main/sessions'
import { verlaufKuerzen } from '../src/main/kompression'
import { SUMMARY_PREFIX } from '../src/core/context/compressor'

const MODEL = 'Qwen4-35B-A3B'
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const txt = (m: unknown): string => { const c = (m as { content?: unknown } | undefined)?.content; return typeof c === 'string' ? c : '' }
const FERTIG: PlatzTurn = { content: '## Fertig\n- beantwortet' }
function art(body: Record<string, unknown>): string {
  const ms = body.messages as { role?: string }[]
  const last = txt(ms.at(-1))
  if (body.max_tokens === 1) return 'Wärmen'
  if (last.startsWith('[Harness] Zusammenfassung')) return 'Zusammenfassung'
  if (/Du fasst Verlaeufe/.test(txt(ms[0]))) return 'Zusammenfassung-fremd'
  return 'Haupt'
}
const antwort = (_b: Record<string, unknown>, kind: string): PlatzTurn => (kind.startsWith('Zusammenfassung') ? { content: 'Ziel: Lagerliste. Erledigte Schritte: Module angelegt.' } : FERTIG)

let sim: Platz
let dauer: Record<string, number> = {}
let cwd = ''
beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w87-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w87-projekt-'))
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden', type: 'module' }))
  sim = await startPlatz({ model: MODEL, script: antwort, classify: art, genMs: (k) => dauer[k] ?? 1 })
  h.settings.server = { ...h.settings.server, autoStart: false }
  h.settings.ui.modelTitle = false // hier zaehlt jede Anfrage; die Titel-Nachfrage prueft w74-titel-lauf
  h.settings.agent = { ...h.settings.agent, gitCheckpoints: false, lsp: false, browserCheck: false }
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: MODEL }
})
afterAll(async () => {
  await ruhe()
  flushSessions({ forget: true })
  await sim.close()
  rmSync(h.dir, { recursive: true, force: true })
  rmSync(cwd, { recursive: true, force: true })
})
async function ruhe(): Promise<void> {
  for (let i = 0, calm = 0; i < 600 && calm < 4; i++) {
    calm = !isRunBusy() && !gpuSlot.holder() && !gpuSlot.waiting() ? calm + 1 : 0
    await wait(15)
  }
}
async function sende(sid: string, text: string): Promise<void> {
  const { runId } = startRun({ sessionId: sid, userInput: text, mode: 'auto', model: MODEL })
  await waitForRun(runId, undefined, 5)
}
const seit = (n: number): PlatzRec[] => sim.recs.slice(n)
const arten = (l: PlatzRec[]): string[] => l.map((r) => r.kind)
const haupt = (l: PlatzRec[]): PlatzRec => l.find((r) => r.kind === 'Haupt')!
/** Langer erfundener Chat (deutlich groesser als Systemprompt und Werkzeuge zusammen), mit eigenem Titel. */
function langerChat(titel = 'Lagerliste erweitern'): string {
  const id = createSession(cwd, 'auto', MODEL).id
  const messages: ChatMessage[] = []
  for (let i = 0; i < 40; i++) messages.push({ role: 'user', content: `Erfundene Frage ${i} zur Lagerliste`, createdAt: i * 2 + 1 }, { role: 'assistant', content: `Erfundene Antwort ${i} zur Lagerliste. `.repeat(120), createdAt: i * 2 + 2 })
  saveSession({ ...getSession(id), title: titel, titleSource: 'model', titleState: { n: 1, at: 2 }, messages })
  return id
}
/** Abdruck des gespeicherten Verlaufs: Anzahl und Pruefsumme ueber alle Nachrichten. */
const bild = (id: string): string => { const m = getSession(id).messages; return `${m.length} Nachrichten ${createHash('sha1').update(JSON.stringify(m)).digest('hex').slice(0, 12)}` }

describe('Welle 87: Zusammenfassen laesst den sichtbaren Chat stehen', () => {
  it('w87: 0 Nachrichten entfernt, Titel gleich, der naechste Auftrag sendet hoechstens die Haelfte und liest nach dem Nachwaermen fast nichts neu', async () => {
    const a = langerChat()
    let n = sim.recs.length
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    const vorher = haupt(seit(n)).total
    await ruhe()
    const nachrichten = bild(a)
    const { title, titleSource, titleState, lastUserAt } = getSession(a)
    n = sim.recs.length
    // Handy-App und PC senden genau das (mobile/src/state/taten.ts verkleinern, renderer store.ts compress)
    const r = await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    // die Zusammenfassung setzt den Chat fort (liest nur die Anweisung), danach einmal nachwaermen
    expect(arten(seit(n))).toEqual(['Zusammenfassung', 'Wärmen'])
    expect(seit(n)[0]!.fresh).toBeLessThan(1024)
    // keine Nachricht fehlt, keine ist veraendert
    expect(bild(a)).toBe(nachrichten)
    expect(getSession(a)).toMatchObject({ title, titleSource, titleState, lastUserAt })
    expect(r.removedTokens).toBeGreaterThan(0)
    expect(r.stats.usedTokens).toBeLessThan(vorher * 0.5)
    n = sim.recs.length
    await sende(a, 'Zweite erfundene Frage.')
    const danach = haupt(seit(n))
    expect(danach.total).toBeLessThanOrEqual(vorher * 0.5)
    expect(danach.fresh).toBeLessThan(1024)
    expect(JSON.stringify(danach.body.messages)).toContain(SUMMARY_PREFIX)
    // auch der uebernaechste Auftrag haengt nur hinten an
    await ruhe()
    n = sim.recs.length
    await sende(a, 'Dritte erfundene Frage.')
    expect(haupt(seit(n)).fresh).toBeLessThan(1024)
    expect(getSession(a).messages.length).toBe(80 + 6)
  })

  it('w87: „Alte Ausgaben entfernen“ aendert den gespeicherten Chat ebenfalls nicht', async () => {
    const a = langerChat()
    const s = getSession(a)
    const lang = 'Erfundene Werkzeug-Ausgabe. '.repeat(400)
    const zuege: ChatMessage[] = []
    for (let i = 0; i < 8; i++) zuege.push({ role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name: 'read_file', arguments: { path: `src/erfunden${i}.mjs` } }], createdAt: 200 + i * 2 }, { role: 'tool', content: lang, toolCallId: `c${i}`, createdAt: 201 + i * 2 })
    saveSession({ ...s, messages: [...s.messages, ...zuege, { role: 'assistant', content: '## Fertig\n- gelesen', createdAt: 300 }] })
    const nachrichten = bild(a)
    const r = await verlaufKuerzen({ sessionId: a, method: 'drop_tool_outputs' })
    expect(r.removedTokens).toBeGreaterThan(0)
    expect(bild(a)).toBe(nachrichten)
    const n = sim.recs.length
    await sende(a, 'Erfundene Frage nach dem Entfernen.')
    const voll = (haupt(seit(n)).body.messages as { role: string }[]).filter((m) => m.role === 'tool' && txt(m).includes(lang)).length
    expect(voll).toBeGreaterThan(0) // die letzten Runden bleiben woertlich
    expect(voll).toBeLessThan(8)
  })

  it('w87: ein Chat, der vor dem Update zusammengefasst wurde (Zusammenfassung steht im gespeicherten Verlauf), laeuft weiter und laesst sich erneut zusammenfassen', async () => {
    const a = langerChat('Alter Chat')
    const s = getSession(a)
    saveSession({ ...s, messages: [{ role: 'user', content: `${SUMMARY_PREFIX}\nEs ging um die erfundene Lagerliste.`, createdAt: 1 }, ...s.messages.slice(-30)] })
    let n = sim.recs.length
    await sende(a, 'Erfundene Frage im alten Chat.')
    expect(JSON.stringify(haupt(seit(n)).body.messages)).toContain('Es ging um die erfundene Lagerliste.')
    await ruhe()
    const nachrichten = bild(a)
    await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    expect(bild(a)).toBe(nachrichten)
    expect(getSession(a).title).toBe('Alter Chat')
    n = sim.recs.length
    await sende(a, 'Noch eine erfundene Frage.')
    expect(haupt(seit(n)).fresh).toBeLessThan(1024)
  })

  it('w87: kommt waehrend des Zusammenfassens eine Nachricht dazu, bleibt sie erhalten und geht ans Modell', async () => {
    const a = langerChat()
    await sende(a, 'Erfundene Frage vor dem Zusammenfassen.')
    await ruhe()
    dauer = { Zusammenfassung: 250 }
    const lauf = verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await wait(80) // das Modell fasst gerade zusammen
    dauer = {}
    const s = getSession(a)
    saveSession({ ...s, messages: [...s.messages, { role: 'user', content: 'Erfundene Nachricht von unterwegs', createdAt: 5000 }, { role: 'assistant', content: 'Erfundene Antwort von unterwegs', createdAt: 5001 }] })
    await lauf
    await ruhe()
    expect(getSession(a).messages.at(-2)!.content).toBe('Erfundene Nachricht von unterwegs')
    expect(getSession(a).messages).toHaveLength(80 + 2 + 2)
    const n = sim.recs.length
    await sende(a, 'Erfundene Frage danach.')
    const gesendet = JSON.stringify(haupt(seit(n)).body.messages)
    expect(gesendet).toContain('Erfundene Nachricht von unterwegs')
    expect(gesendet).toContain(SUMMARY_PREFIX)
  })

  it('w87: „/komprimieren <Text>“ haengt den Wunsch woertlich an die Anweisung (hoechstens 300 Zeichen); ohne Text bleibt die Anweisung wie bisher', async () => {
    const a = langerChat()
    await sende(a, 'Erfundene Frage.')
    await ruhe()
    let n = sim.recs.length
    await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    const ohne = txt((seit(n)[0]!.body.messages as unknown[]).at(-1))
    expect(ohne).not.toContain('Achte besonders auf')
    const b = langerChat()
    await sende(b, 'Erfundene Frage.')
    await ruhe()
    n = sim.recs.length
    await verlaufKuerzen({ sessionId: b, method: 'summarize', fokus: `  die Preise im Lager ${'x'.repeat(400)}` })
    await ruhe()
    const mit = txt((seit(n)[0]!.body.messages as unknown[]).at(-1))
    expect(mit.startsWith(ohne)).toBe(true)
    expect(mit.slice(ohne.length)).toBe(` Achte besonders auf: die Preise im Lager ${'x'.repeat(300 - 'die Preise im Lager '.length)}`)
  })
})
