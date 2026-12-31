// Welle 91 „/komprimieren zeigt, was geschieht“: der Hauptprozess (kompression.ts - derselbe Weg fuer Befehl, Knopf, Befehlsliste und Handy).
// Er nennt Token vorher/nachher und die Zusammenfassung, speichert die Zeile NEBEN den Nachrichten (sie geht nie ans Modell, Titel und
// Reihenfolge bleiben) und laesst sich abbrechen. Gegen den Ein-Slot-Server (test/ein-platz.ts). Nur erfundene Testdaten, kein Modell.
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

import { gpuSlot, isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession, saveSession } from '../src/main/sessions'
import { KUERZEN_ABGEBROCHEN, kuerzenAbbrechen, verlaufKuerzen } from '../src/main/kompression'
import { kuerzungZeile } from '../src/core/kuerzung'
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
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w91k-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w91k-projekt-'))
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


describe('Welle 91: Ergebnis des Zusammenfassens für die Zeile im Chat', () => {
  it('nennt vorher/nachher und die Zusammenfassung; die Zeile ist gespeichert, aber keine Nachricht - Verlauf, Titel und Reihenfolge bleiben', async () => {
    const a = langerChat()
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    await ruhe()
    const nachrichten = bild(a)
    const { title, lastUserAt } = getSession(a)
    const anzahl = getSession(a).messages.length
    const r = await verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'zeile-1' })
    await ruhe()
    expect(r.before).toBeGreaterThan(r.after)
    expect(r.before - r.after).toBe(r.removedTokens)
    expect(r.text).toContain('Ziel: Lagerliste.') // was das Modell statt des alten Verlaufs bekommt
    expect(r.text).not.toContain(SUMMARY_PREFIX)
    const s = getSession(a)
    expect(bild(a)).toBe(nachrichten) // keine Nachricht dazu, keine verändert
    expect(s).toMatchObject({ title, lastUserAt })
    expect(s.kuerzungen).toEqual([{ id: 'zeile-1', method: 'summarize', at: expect.any(Number), endAt: expect.any(Number), nach: anzahl, stand: 'fertig', before: r.before, after: r.after, text: r.text }])
    expect(kuerzungZeile(s.kuerzungen![0]!).satz).toMatch(/^Verlauf zusammengefasst: [\d.]+ → [\d.]+ Token, \d+ % kürzer$/)
    // der nächste Auftrag: das Modell bekommt die Zusammenfassung, aber nichts von der Zeile
    const n = sim.recs.length
    await sende(a, 'Zweite erfundene Frage.')
    const koerper = JSON.stringify(haupt(seit(n)).body)
    expect(koerper).toContain(SUMMARY_PREFIX)
    expect(koerper).not.toMatch(/zeile-1|kuerzung|% kürzer|Verlauf zusammengefasst:/)
    expect(getSession(a).kuerzungen).toHaveLength(1) // bleibt stehen, auch nach dem nächsten Auftrag
  })

  it('„Alte Ausgaben entfernen“ bekommt dieselbe Zeile (ohne Text), ohne Modellaufruf', async () => {
    const a = langerChat()
    const s = getSession(a)
    const lang = 'Erfundene Werkzeug-Ausgabe. '.repeat(400)
    const zuege: ChatMessage[] = []
    for (let i = 0; i < 8; i++) zuege.push({ role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name: 'read_file', arguments: { path: `src/erfunden${i}.mjs` } }], createdAt: 200 + i * 2 }, { role: 'tool', content: lang, toolCallId: `c${i}`, toolName: 'read_file', ok: true, createdAt: 201 + i * 2 })
    saveSession({ ...s, messages: [...s.messages, ...zuege, { role: 'assistant', content: '## Fertig\n- gelesen', createdAt: 300 }] })
    const n = sim.recs.length
    const r = await verlaufKuerzen({ sessionId: a, method: 'drop_tool_outputs' })
    expect(seit(n)).toHaveLength(0)
    expect(r.text).toBeUndefined()
    const k = getSession(a).kuerzungen!.at(-1)!
    expect(k).toMatchObject({ method: 'drop_tool_outputs', stand: 'fertig', before: r.before, after: r.after })
    expect(kuerzungZeile(k).verb).toBe('Alte Ausgaben entfernt')
    expect(kuerzungZeile(k).ergebnis).toMatch(/Token, \d+ % kürzer$/)
  })

  it('nichts zu kürzen: ein klarer Satz mit Grund, kein Modellaufruf', async () => {
    const id = createSession(cwd, 'auto', MODEL).id
    saveSession({ ...getSession(id), messages: [{ role: 'user', content: 'Erfundene kurze Frage', createdAt: 1 }, { role: 'assistant', content: 'Erfundene kurze Antwort', createdAt: 2 }] })
    const n = sim.recs.length
    const r = await verlaufKuerzen({ sessionId: id, method: 'summarize' })
    expect(r.removedTokens).toBe(0)
    expect(seit(n).filter((x) => x.kind.startsWith('Zusammenfassung'))).toHaveLength(0)
    const k = getSession(id).kuerzungen![0]!
    expect(k.stand).toBe('nichts')
    expect(kuerzungZeile(k).satz).toBe('Nichts gekürzt: Der Verlauf ist noch kurz, es gab nichts zusammenzufassen')
    await ruhe()
  })

  it('Abbrechen beendet den Modellaufruf: der Verlauf bleibt, wie er war, keine Zeile wird gespeichert', async () => {
    const a = langerChat()
    await sende(a, 'Erfundene Frage vor dem Abbrechen.')
    await ruhe()
    const vorher = getSession(a).stats?.usedTokens
    dauer = { Zusammenfassung: 600 }
    const lauf = verlaufKuerzen({ sessionId: a, method: 'summarize', id: 'zeile-ab' })
    await wait(120)
    expect(kuerzenAbbrechen({ sessionId: a })).toBe(true)
    await expect(lauf).rejects.toThrow(KUERZEN_ABGEBROCHEN)
    dauer = {}
    expect(kuerzenAbbrechen({ sessionId: a })).toBe(false) // läuft keines mehr
    expect(getSession(a).kuerzungen).toBeUndefined()
    expect(getSession(a).stats?.usedTokens).toBe(vorher)
    await ruhe()
    expect(gpuSlot.holder()).toBeFalsy() // der Platz ist wieder frei
  })

  it('läuft ein Auftrag, sagt die Meldung warum - nichts wird begonnen', async () => {
    const a = langerChat()
    dauer = { Haupt: 400 }
    const { runId } = startRun({ sessionId: a, userInput: 'Erfundene lange Frage.', mode: 'auto', model: MODEL })
    await wait(60)
    await expect(verlaufKuerzen({ sessionId: a, method: 'summarize' })).rejects.toThrow(/Während ein Auftrag läuft/)
    dauer = {}
    await waitForRun(runId, undefined, 5)
    expect(getSession(a).kuerzungen).toBeUndefined()
  })

  it('Zurückspulen: eine Zeile, deren Stelle es nicht mehr gibt, fällt weg', async () => {
    const { replaceMessages } = await import('../src/main/sessions')
    const a = langerChat()
    await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    expect(getSession(a).kuerzungen).toHaveLength(1)
    replaceMessages(a, getSession(a).messages.slice(0, 10), null)
    expect(getSession(a).kuerzungen).toBeUndefined()
  })
})
