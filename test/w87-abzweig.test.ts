// Welle 87 (Fahrplan Schritt 7): Ein Abzweig uebernimmt den zusammengefassten Stand der Quelle - der lange Chat wird nicht neu eingelesen
// und nicht noch einmal zusammengefasst. Zweigt man vor dem Verlaufsende ab, nennt der erste Auftrag einmal die spaeter geaenderten Dateien.
// Echter Lauf-Manager gegen den Ein-Slot-Server (test/ein-platz.ts); ausgeloest wie von der Handy-App (Handler mit remote: true).
// Nur erfundene Testdaten, kein Modell.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPlatz, type Platz, type PlatzRec, type PlatzTurn } from './ein-platz'
import type { ChatMessage, RunChanges, Session, Settings } from '../src/core/types'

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
import { createSession, flushSessions, forkSession, getSession, saveSession } from '../src/main/sessions'
import { registerForkIpc, spaeterGeaendert } from '../src/main/fork'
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
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w87b-daten-'))
  cwd = mkdtempSync(join(tmpdir(), 'forge-w87b-projekt-'))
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

describe('Welle 87: Abzweig eines zusammengefassten Chats', () => {
  it('w87: Abzweig am Ende - 0 geaenderte Prompt-Segmente vor der neuen Nachricht, 0 Zusammenfassungs-Anfragen, fast nichts neu eingelesen', async () => {
    const a = langerChat()
    let n = sim.recs.length
    await sende(a, 'Erste erfundene Frage nach dem langen Verlauf.')
    expect(arten(seit(n))).toContain('Zusammenfassung') // die Automatik hat den Chat zusammengefasst
    await ruhe()
    n = sim.recs.length
    await sende(a, 'Zweite erfundene Frage.')
    const quelle = haupt(seit(n))
    expect(quelle.fresh).toBeLessThan(1024)
    await ruhe()
    const f = await zweige(a, getSession(a).messages.length)
    expect(f.messages).toHaveLength(getSession(a).messages.length)
    expect(stand(f.id)).toEqual(stand(a))
    n = sim.recs.length
    await sende(f.id, 'Erfundene Frage im Abzweig.')
    expect(arten(seit(n))).toEqual(['Haupt'])
    const zweig = haupt(seit(n))
    expect(zweig.fresh).toBeLessThan(1024)
    // alles, was die Quelle zuletzt gesendet hat, steht unveraendert vorn; danach nur ihre Antwort und die neue Nachricht
    const vorn = nachrichten(quelle)
    expect(nachrichten(zweig).slice(0, vorn.length)).toEqual(vorn)
    expect(nachrichten(zweig).slice(vorn.length).map((m) => m.role)).toEqual(['assistant', 'user'])
    expect(JSON.stringify(zweig.body.tools)).toBe(JSON.stringify(quelle.body.tools))
    expect(JSON.stringify(vorn)).toContain(SUMMARY_PREFIX)
    // die Quelle selbst ist unberuehrt und laeuft danach weiter (ihr Stand gilt noch)
    await ruhe()
    n = sim.recs.length
    await sende(a, 'Dritte erfundene Frage in der Quelle.')
    expect(arten(seit(n))).toEqual(['Haupt'])
    expect(JSON.stringify(nachrichten(haupt(seit(n))))).toContain(SUMMARY_PREFIX)
  })

  it('w87: Abzweig vor dem abgedeckten Teil - der Stand wird nicht kopiert, es fehlt keine Nachricht', async () => {
    const a = langerChat()
    await sende(a, 'Erfundene Frage.')
    await ruhe()
    expect(stand(a)).toBeTruthy()
    const f = await zweige(a, 10)
    expect(stand(f.id)).toBeUndefined()
    expect(f.messages).toEqual(getSession(a).messages.slice(0, 10))
    const n = sim.recs.length
    await sende(f.id, 'Erfundene Frage im kurzen Abzweig.')
    const gesendet = JSON.stringify(nachrichten(haupt(seit(n))))
    expect(gesendet).not.toContain(SUMMARY_PREFIX)
    for (let i = 0; i < 5; i++) expect(gesendet).toContain(`Erfundene Frage ${i} zur Lagerliste`)
    // direkt ueber die Funktion (Zurueckspulen mit Kopie) gilt dasselbe
    expect(stand(forkSession(a, 3).id)).toBeUndefined()
    expect(stand(forkSession(a, getSession(a).messages.length, 'Kopie').id)).toEqual(stand(a))
  })

  it('w87: spaeterGeaendert nennt die Dateien der Auftraege hinter der Abzweig-Stelle (auch des angeschnittenen), ohne Rueckgaengig-Gemachtes', () => {
    const lauf = (runId: string, pfade: string[], undone = false): RunChanges => ({ runId, sessionId: 's', cwd: '/erfunden', changes: pfade.map((path) => ({ path, kind: 'modified' as const, backedUp: true })), canUndo: false, undone })
    const liste: Record<string, RunChanges> = { r1: lauf('r1', ['src/a.mjs']), r2: lauf('r2', ['src/b.mjs', 'src/c.mjs']), r3: lauf('r3', ['src/d.mjs'], true), r4: lauf('r4', ['src/b.mjs']) }
    const m: ChatMessage[] = [
      { role: 'user', content: 'eins', createdAt: 1, runId: 'r1' }, { role: 'assistant', content: 'ok', createdAt: 2 },
      { role: 'user', content: 'zwei', createdAt: 3, runId: 'r2' }, { role: 'assistant', content: 'ok', createdAt: 4 },
      { role: 'user', content: 'drei', createdAt: 5, runId: 'r3' }, { role: 'assistant', content: 'ok', createdAt: 6 },
      { role: 'user', content: 'vier', createdAt: 7, runId: 'r4' }, { role: 'assistant', content: 'ok', createdAt: 8 }
    ]
    const von = (i: number): string[] => spaeterGeaendert(m, i, (id) => liste[id]!)
    expect(von(8)).toEqual([])
    expect(von(2)).toEqual(['src/b.mjs', 'src/c.mjs'])
    expect(von(3)).toEqual(['src/b.mjs', 'src/c.mjs']) // mitten in Auftrag r2: er zaehlt mit
    expect(von(0)).toEqual(['src/a.mjs', 'src/b.mjs', 'src/c.mjs'])
    expect(von(6)).toEqual(['src/b.mjs'])
  })

  it('w87: Abzweig vor dem Verlaufsende - der erste Auftrag nennt die spaeter geaenderten Dateien genau einmal, hinten angehaengt', async () => {
    const a = langerChat(4)
    const s = getSession(a)
    saveSession({ ...s, messages: [...s.messages, { role: 'user', content: 'Erfundener Auftrag: Preise anpassen', createdAt: 100, runId: 'lauf-erfunden-1' }, { role: 'assistant', content: '## Fertig\n- Preise angepasst', createdAt: 101 }] })
    h.changes['lauf-erfunden-1'] = { runId: 'lauf-erfunden-1', sessionId: a, cwd, changes: [{ path: 'src/preise.mjs', kind: 'modified', backedUp: true }, { path: 'src/lager.mjs', kind: 'created', backedUp: true }], canUndo: true, undone: false }
    // am Ende abgezweigt: nichts zu nennen
    expect((await zweige(a, 10)).abzweigDateien).toBeUndefined()
    const f = await zweige(a, 8)
    expect(getSession(f.id).abzweigDateien).toEqual(['src/preise.mjs', 'src/lager.mjs'])
    let n = sim.recs.length
    await sende(f.id, 'Erfundene Frage im Abzweig.')
    const erste = nachrichten(haupt(seit(n)))
    const satz = 'Dieser Chat ist ein Abzweig. Im ursprünglichen Chat hat Forge nach dieser Stelle noch diese Dateien geändert, ihr Inhalt kann vom Verlauf oben abweichen: src/preise.mjs, src/lager.mjs'
    expect(txt(erste.at(-1))).toContain(satz)
    expect(txt(erste.at(-1)).startsWith('[Harness]')).toBe(true)
    expect(JSON.stringify(erste.slice(0, -1))).not.toContain('Dieser Chat ist ein Abzweig')
    expect(getSession(f.id).abzweigDateien).toBeUndefined()
    await ruhe()
    n = sim.recs.length
    await sende(f.id, 'Zweite erfundene Frage im Abzweig.')
    const zweite = haupt(seit(n))
    expect(JSON.stringify(nachrichten(zweite)).split(satz)).toHaveLength(2) // steht weiter genau einmal im Verlauf
    expect(zweite.fresh).toBeLessThan(1024)
  })
})
