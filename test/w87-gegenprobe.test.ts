// Welle 87, Gegenprobe der Schritte 6 und 7: „Neu generieren“, „Bearbeiten“ und Zurueckspulen direkt nach dem Zusammenfassen.
// Der Stand deckt den ganzen Verlauf ab, auch die letzten woertlich behaltenen Nachrichten. Faellt nur dieses Ende weg, muss der Stand
// weiter gelten - sonst liest das Modell den ganzen langen Chat neu ein (vor Welle 87 war der gespeicherte Chat selbst kurz).
// Echter Lauf-Manager gegen den Ein-Slot-Server (test/ein-platz.ts). Nur erfundene Testdaten, kein Modell.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { ChatMessage, Session, Settings } from '../src/core/types'

type Handler = (e: { sender: null; remote: true }, ...a: unknown[]) => unknown
const h = vi.hoisted(() => ({ settings: null as unknown as Settings, dir: '', handlers: new Map<string, unknown>(), changes: {} as Record<string, unknown> }))
vi.mock('electron', () => ({
  app: { getPath: () => h.dir, isPackaged: false, on: () => undefined, getAppMetrics: () => [], getVersion: () => '0' },
  BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: (ch: string, fn: unknown) => void h.handlers.set(ch, fn), on: () => undefined }, shell: {}, Notification: class {}, screen: {},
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
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), fallbackWindow: () => ({ contextWindow: 60_000, source: 'geschaetzt' }) }))
// Sicherungen je Lauf: hier erfunden (welche Dateien ein Lauf geaendert hat)
vi.mock('../src/main/backups', async (orig) => ({ ...(await orig<object>()), getRunChanges: (runId: string) => h.changes[runId] ?? { runId, sessionId: '', cwd: '', changes: [], canUndo: false, undone: false } }))

import { gpuSlot, isRunBusy, startRun, waitForRun } from '../src/main/runs'
import { createSession, flushSessions, getSession, saveSession, truncateSession } from '../src/main/sessions'
import { verlaufKuerzen } from '../src/main/kompression'
import { viewFor, messageKey, type CompressedView } from '../src/core/agent'
import { registerForkIpc } from '../src/main/fork'
import { fileViewStore, VIEWS_DIR } from '../src/main/compressed-views'
import { SUMMARY_PREFIX } from '../src/core/context/compressor'
import { IPC } from '../src/core/ipc-channels'

const MODEL = 'Qwen4-35B-A3B'
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const txt = (m: unknown): string => { const c = (m as { content?: unknown } | undefined)?.content; return typeof c === 'string' ? c : '' }
function art(body: Record<string, unknown>): string {
  const ms = body.messages as { role?: string }[]
  if (body.max_tokens === 1) return 'Wärmen'
  if (txt(ms.at(-1)).startsWith('[Harness] Zusammenfassung')) return 'Zusammenfassung'
  if (/Du fasst Verlaeufe/.test(txt(ms[0]))) return 'Zusammenfassung-fremd'
  return 'Haupt'
}
const antwort = (_b: Record<string, unknown>, kind: string): PlatzTurn => (kind.startsWith('Zusammenfassung') ? { content: 'Ziel: Lagerliste. Erledigte Schritte: Module angelegt.' } : { content: '## Fertig\n- beantwortet' })

let sim: Platz
let cwd = ''
beforeAll(async () => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w87g-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w87g-projekt-'))
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'erfunden', type: 'module' }))
  sim = await startPlatz({ model: MODEL, script: antwort, classify: art })
  h.settings.server = { ...h.settings.server, autoStart: false }
  h.settings.ui.modelTitle = false
  h.settings.agent = { ...h.settings.agent, gitCheckpoints: false, lsp: false, browserCheck: false }
  // kleines Fenster: der lange erfundene Chat liegt ueber der Schwelle, die Automatik fasst ihn beim ersten Auftrag zusammen
  h.settings.model = { ...h.settings.model, baseUrl: sim.url, model: MODEL, contextWindow: 60_000 }
  registerForkIpc()
  for (let i = 0; i < 200 && !h.handlers.has(IPC.SESSION_FORK); i++) await wait(10)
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
const nachrichten = (r: PlatzRec): { role: string }[] => r.body.messages as { role: string }[]
const stand = (id: string): unknown => fileViewStore(() => join(h.dir, VIEWS_DIR)).load(id)
/** Abzweigen, wie es die Handy-App ueber den Fernzugriff tut (derselbe Handler wie am PC). */
const zweige = async (sessionId: string, messageIndex: number): Promise<Session> =>
  ((await (h.handlers.get(IPC.SESSION_FORK) as Handler)({ sender: null, remote: true }, { sessionId, messageIndex })) as { session: Session }).session
function langerChat(paare = 40): string {
  const id = createSession(cwd, 'auto', MODEL).id
  const messages: ChatMessage[] = []
  for (let i = 0; i < paare; i++) messages.push({ role: 'user', content: `Erfundene Frage ${i} zur Lagerliste`, createdAt: i * 2 + 1 }, { role: 'assistant', content: `Erfundene Antwort ${i} zur Lagerliste. `.repeat(120), createdAt: i * 2 + 2 })
  saveSession({ ...getSession(id), title: 'Lagerliste erweitern', messages })
  return id
}

describe('Welle 87 Gegenprobe: der Stand gilt weiter, wenn nur das woertlich behaltene Ende wegfaellt', () => {
  it('w87: „Neu generieren“ direkt nach dem Knopf „Zusammenfassen“ - keine neue Zusammenfassung, fast nichts neu eingelesen, vorn alles gleich', async () => {
    h.settings.model = { ...h.settings.model, contextWindow: 200_000 } // unter der Schwelle: nur der Knopf fasst zusammen
    const a = langerChat()
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    await ruhe()
    let n = sim.recs.length
    await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    const waermen = seit(n).find((r) => r.kind === 'Wärmen')!
    const lang = getSession(a).messages
    expect(lang).toHaveLength(82)
    // „Neu generieren“ / „Bearbeiten“ der letzten Nachricht: Abzweig vor der letzten eigenen Nachricht (MessageActions forkAndSend)
    const f = await zweige(a, 80)
    expect(f.messages).toEqual(lang.slice(0, 80))
    n = sim.recs.length
    await sende(f.id, 'Erste erfundene Frage, anders gestellt.')
    expect(arten(seit(n))).toEqual(['Haupt'])
    const zweig = haupt(seit(n))
    expect(zweig.fresh).toBeLessThan(1024)
    expect(JSON.stringify(nachrichten(zweig))).toContain(SUMMARY_PREFIX)
    // gesendet wird ein Anfang dessen, was nach dem Knopf schon gesendet war: nur die zwei weggefallenen Nachrichten fehlen
    const vorn = nachrichten(waermen).slice(0, -2)
    expect(nachrichten(zweig).slice(0, vorn.length)).toEqual(vorn)
    expect(nachrichten(zweig)).toHaveLength(vorn.length + 1)
    // die Quelle ist unberuehrt
    expect(getSession(a).messages).toEqual(lang)
  })

  it('w87: Zurueckspulen vor die letzte Nachricht nach dem Knopf - der Stand gilt weiter, keine Nachricht fehlt oder steht doppelt', async () => {
    h.settings.model = { ...h.settings.model, contextWindow: 200_000 }
    const a = langerChat()
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    await ruhe()
    await verlaufKuerzen({ sessionId: a, method: 'summarize' })
    await ruhe()
    truncateSession(a, 80)
    const n = sim.recs.length
    await sende(a, 'Erfundene Frage nach dem Zurückspulen.')
    expect(arten(seit(n))).toEqual(['Haupt'])
    const r = haupt(seit(n))
    expect(r.fresh).toBeLessThan(1024)
    const gesendet = JSON.stringify(nachrichten(r))
    expect(gesendet).toContain(SUMMARY_PREFIX)
    expect(gesendet).not.toContain('Erste erfundene Frage nach dem langen Verlauf.') // zurueckgespult: nicht mehr im Verlauf
    expect(gesendet.split('Erfundene Frage 39 zur Lagerliste')).toHaveLength(2) // woertlich behalten, genau einmal
    // danach haengt der Chat wieder nur hinten an
    await ruhe()
    const m = sim.recs.length
    await sende(a, 'Noch eine erfundene Frage.')
    expect(haupt(seit(m)).fresh).toBeLessThan(1024)
  })

  it('w87: Automatik hat im letzten Auftrag zusammengefasst, dann „Bearbeiten“ dieser Nachricht - jede Nachricht davor steht genau einmal im Verlauf oder in der Zusammenfassung', async () => {
    h.settings.model = { ...h.settings.model, contextWindow: 60_000 }
    const a = langerChat()
    let n = sim.recs.length
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    expect(arten(seit(n))).toContain('Zusammenfassung')
    await ruhe()
    const f = await zweige(a, 80)
    n = sim.recs.length
    await sende(f.id, 'Erste erfundene Frage, anders gestellt.')
    const r = haupt(seit(n))
    const gesendet = JSON.stringify(nachrichten(r))
    expect(gesendet).not.toContain('Erste erfundene Frage nach dem langen Verlauf.')
    expect(gesendet.split('Erste erfundene Frage, anders gestellt.')).toHaveLength(2)
    for (let i = 0; i < 40; i++) expect(gesendet.split(`Erfundene Frage ${i} zur Lagerliste`).length).toBeLessThanOrEqual(2)
    expect(arten(seit(n))).toEqual(['Haupt']) // nicht noch einmal zusammengefasst
    expect(r.fresh).toBeLessThan(1024)
    expect(gesendet).toContain(SUMMARY_PREFIX)
  })

  it('w87: viewFor - nur ein woertlich behaltenes Ende darf fehlen; alles andere macht den Stand ungueltig', () => {
    const m = (i: number, role: 'user' | 'assistant' = i % 2 ? 'assistant' : 'user'): ChatMessage => ({ role, content: `erfunden ${i}`, createdAt: i })
    const alle = [0, 1, 2, 3, 4, 5].map((i) => m(i))
    const summe: ChatMessage = { role: 'user', content: `${SUMMARY_PREFIX}\nerfunden`, createdAt: 99 }
    const view: CompressedView = { covered: alle.map(messageKey), replacement: [summe, alle[4]!, alle[5]!] }
    expect(viewFor(view, alle)).toBe(view)
    expect(viewFor(view, [...alle, m(6)])).toBe(view)
    expect(viewFor(view, alle.slice(0, 5))).toEqual({ covered: view.covered.slice(0, 5), replacement: [summe, alle[4]] })
    expect(viewFor(view, alle.slice(0, 4))).toEqual({ covered: view.covered.slice(0, 4), replacement: [summe] })
    // neue Nachricht an der Stelle der weggefallenen: der Rest des Stands gilt
    expect(viewFor(view, [...alle.slice(0, 4), m(7)])).toEqual({ covered: view.covered.slice(0, 4), replacement: [summe] })
    // in den zusammengefassten Teil hinein: kein Stand
    expect(viewFor(view, alle.slice(0, 3))).toBeUndefined()
    expect(viewFor(view, [])).toBeUndefined()
    // vorn geaendert: kein Stand
    expect(viewFor(view, [m(0), { ...m(1), content: 'anders' }, ...alle.slice(2)])).toBeUndefined()
    // das Ende steht nicht woertlich im Stand (z. B. gekuerzte Werkzeug-Ausgabe): kein Stand
    expect(viewFor({ covered: view.covered, replacement: [summe, alle[4]!, { ...alle[5]!, content: '[Ausgabe entfernt]' }] }, alle.slice(0, 5))).toBeUndefined()
    expect(viewFor(undefined, alle)).toBeUndefined()
  })
})
