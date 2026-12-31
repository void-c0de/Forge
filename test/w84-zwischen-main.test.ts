// Welle 84 „Zwischendurch antworten“: der Hauptprozess (runs.ts). Was die Oberflaechen zum Zeichnen der wartenden Blase bekommen, wer den Agenten
// anstoesst, der Folgeauftrag und der gespeicherte Stand eines Wunsches. Der Agent ist gestubbt, der Chat echt. Nur erfundene Daten.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, RunOptions, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ events: [] as RunEvent[], settings: null as unknown as Settings, dir: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined, isStarted: () => false } }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (ch: string, p: unknown) => { if (ch === 'run:event') h.events.push(p as RunEvent) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  h.settings = structuredClone(DEFAULT_SETTINGS)
  return { loadSettings: () => structuredClone(h.settings), saveSettings: (s: Settings) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: (paths: string[]) => paths.map((p) => ({ path: p, name: p.split('/').pop(), content: 'erfunden', truncated: false, chars: 8, ...(p.endsWith('.png') ? { image: { name: 'bild.png', file: 'erfunden.png', mime: 'image/png', tokens: 1 } } : {}) })) }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', resolveModelId: async (_d: unknown, w: string) => ({ id: w }), modelFallbackText: () => '' }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))
vi.mock('../src/main/browser-check', () => ({ runElectronBrowserCheck: async () => ({ ok: true }) }))
vi.mock('../src/main/updater-wire', () => ({ updater: {} }))

import { agent, isRunBusy, laufendStand, startRun, steerCancel, steerEdit, steerNow, steerRun, steerStand } from '../src/main/runs'
import { createSession, flushSessions, getSession } from '../src/main/sessions'
import { sessionToMarkdown } from '../src/main/fork'
import { planFromMessages } from '../src/core/prompts/plan'
import { SettingsSchema } from '../src/core/types'
import { schnittVon } from '../src/core/prompts/schnitt'
import { HARNESS_INTERRUPTED_NOTE } from '../src/core/types'
import { suchen, kennung } from '../src/renderer/src/components/einstellungen/felder'
import { reduceEvent, initialState } from '../mobile/src/state/reducer'

h.dir = mkdtempSync(join(tmpdir(), 'forge-w82-main-'))
afterAll(() => rmSync(h.dir, { recursive: true, force: true }))
const bis = async (f: () => boolean): Promise<void> => { for (let i = 0; !f(); i++) { if (i > 1500) throw new Error('Zeitüberschreitung im Test'); await new Promise((r) => setTimeout(r, 5)) } }
type Weiter = { opts: RunOptions; sag: (e: RunEvent) => void; ende: () => void }
let laeufe: Weiter[] = []
let gerufen: string[] = []
let gebrochen: string[] = []
beforeEach(() => {
  vi.restoreAllMocks()
  h.events.length = 0
  h.settings.agent.zwischenantwort = true
  h.settings.server.autoStart = false
  laeufe = []; gerufen = []; gebrochen = []
  vi.spyOn(agent, 'startRun').mockImplementation(async (opts, onEvent) => {
    await new Promise<void>((r) => laeufe.push({ opts, sag: onEvent, ende: () => { onEvent({ type: 'done', runId: opts.runId, status: 'success', finalMessage: '', verifyGreen: false }); r() } }))
  })
  vi.spyOn(agent, 'zwischenruf').mockImplementation((id) => { gerufen.push(id) })
  vi.spyOn(agent, 'interrupt').mockImplementation((id) => { gebrochen.push(id); return true })
})
const starte = async (): Promise<{ id: string; runId: string; lauf: Weiter }> => {
  const { id } = createSession(h.dir, 'auto', 'm')
  const { runId } = startRun({ sessionId: id, userInput: 'Baue die Exportseite um.', mode: 'auto', model: 'm' })
  const n = laeufe.length
  await bis(() => laeufe.length > n)
  return { id, runId, lauf: laeufe.at(-1)! }
}
const steer = (runId: string): RunEvent[] => h.events.filter((e) => e.type === 'steer' && e.runId === runId)

describe('wartende Nachricht', () => {
  it('meldet sich mit allem, was die Blase zeigt, und stößt den Agenten an, ohne etwas abzubrechen', async () => {
    const { runId, lauf } = await starte()
    expect(lauf.opts.zwischenantwort).toBe(true)
    const r = steerRun({ runId, text: 'Kannst du den Knopf grün machen?', attachments: ['/erfunden/notiz.md', '/erfunden/bild.png'] })
    const bild = { name: 'bild.png', file: 'erfunden.png', mime: 'image/png', tokens: 1 }
    const blase = { zwischen: true, at: expect.any(Number), attachments: ['notiz.md'], images: [bild] }
    expect(steer(runId)).toEqual([{ type: 'steer', runId, id: r.id, text: 'Kannst du den Knopf grün machen?', state: 'pending', ...blase }])
    expect(gerufen).toEqual([runId])
    expect(gebrochen).toEqual([])
    // App beim Verbinden und Fenster nach dem Neuladen
    expect(steerStand()[runId]).toEqual([{ id: r.id, text: 'Kannst du den Knopf grün machen?', ...blase }])
    expect(laufendStand().steer![runId]).toHaveLength(1)
    // Aendern und Zurueckziehen gehen, bis der Agent sie nimmt
    expect(steerEdit({ runId, id: r.id!, text: 'Mach den Knopf blau.' }).ok).toBe(true)
    expect(steer(runId).at(-1)).toMatchObject({ state: 'pending', id: r.id, text: 'Mach den Knopf blau.', zwischen: true, attachments: ['notiz.md'] })
    expect(steerNow({ runId, id: r.id! }).ok).toBe(true)
    expect(gebrochen).toEqual([runId])
    expect(steerCancel({ runId, id: r.id! }).ok).toBe(true)
    expect(steer(runId).at(-1)).toEqual({ type: 'steer', runId, id: r.id, text: 'Mach den Knopf blau.', state: 'cancelled', zwischen: true })
    expect(steerStand()[runId]).toBeUndefined()
    lauf.ende()
    await bis(() => !isRunBusy())
  })
  it('bleibt sie bis zum Ende liegen, folgt sofort ein Auftrag damit - er nennt ihre Kennungen', async () => {
    const { runId, lauf } = await starte()
    const a = steerRun({ runId, text: 'Erstens.' }), b = steerRun({ runId, text: 'Zweitens.' })
    lauf.ende()
    await bis(() => laeufe.length === 2)
    expect(steer(runId).filter((e) => e.type === 'steer' && e.state === 'deferred')).toEqual([a, b].map((x, i) => ({ type: 'steer', runId, id: x.id, text: i ? 'Zweitens.' : 'Erstens.', state: 'deferred', zwischen: true })))
    expect(laeufe[1]!.opts).toMatchObject({ userInput: 'Erstens.\n\nZweitens.', steerId: `${a.id} ${b.id}` })
    laeufe[1]!.ende()
    await bis(() => !isRunBusy())
  })
  it('ausgeschaltet: genau wie bisher; umgestellt wird erst der nächste Auftrag', async () => {
    h.settings.agent.zwischenantwort = false
    const { runId, lauf } = await starte()
    h.settings.agent.zwischenantwort = true
    expect(lauf.opts.zwischenantwort).toBe(false)
    const r = steerRun({ runId, text: 'Hinweis' })
    expect(steer(runId)).toEqual([{ type: 'steer', runId, id: r.id, text: 'Hinweis', state: 'pending' }])
    expect(gerufen).toEqual([])
    lauf.opts.steer!.take()
    lauf.ende()
    await bis(() => !isRunBusy())
  })
})

describe('Wunsch', () => {
  it('der Stand steht an seiner Antwort, auch auf der Platte; Kopie, Suche und Export bekommen nur den sauberen Text', async () => {
    const { id, runId, lauf } = await starte()
    lauf.sag({ type: 'message', runId, message: { role: 'user', content: 'Baue die Exportseite um.', createdAt: 1, runId } })
    lauf.sag({ type: 'message', runId, message: { role: 'user', content: 'Mach den Knopf grün.\n\n[Harness] Nachricht während des Laufs – erfunden', createdAt: 2, steerId: 's1' } })
    lauf.sag({ type: 'message', runId, message: { role: 'assistant', content: 'Mache ich gleich.\n', createdAt: 3, titleTag: { at: 18, text: 'Kommt dazu: grüner Knopf\n' }, zwischen: { runId, auf: ['s1'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }] } } })
    lauf.sag({ type: 'wunsch', runId, id: 'w1', text: 'grüner Knopf', stand: 'erledigt' })
    lauf.ende()
    await bis(() => !isRunBusy())
    expect(h.events.filter((e) => e.type === 'wunsch')).toHaveLength(1)
    expect(getSession(id).messages[2]!.zwischen!.wuensche![0]!.stand).toBe('erledigt')
    flushSessions({ forget: true })
    expect(getSession(id).messages[2]!.zwischen!.wuensche).toEqual([{ id: 'w1', text: 'grüner Knopf', stand: 'erledigt' }])
    const ordner = readdirSync(join(h.dir, 'sessions')).filter((f) => f.startsWith(id))
    expect(ordner.map((f) => readFileSync(join(h.dir, 'sessions', f), 'utf8')).join('')).toContain('"stand":"erledigt"')
    const md = sessionToMarkdown(getSession(id))
    expect(md).toContain('Mache ich gleich.')
    expect(md).toContain('*Erledigt: grüner Knopf*')
    expect(md).not.toMatch(/Kommt dazu|Harness/)
  })
  it('am Handy: dieselben Angaben; ein PC ohne sie zeigt wie bisher die Zeile über dem Eingabefeld', () => {
    const session = { id: 's', title: 'Erfunden', messages: [{ role: 'assistant', content: 'Ja.', createdAt: 1, zwischen: { runId: 'r1', auf: ['x'], wuensche: [{ id: 'w1', text: 'grüner Knopf', stand: 'offen' }] } }] }
    const s = { ...initialState, activeRunId: 'r1', session: session as never }
    const n = reduceEvent(s, { type: 'wunsch', runId: 'r1', id: 'w1', text: 'grüner Knopf', stand: 'erledigt' })
    expect(n.patch.session!.messages[0]!.zwischen!.wuensche![0]!.stand).toBe('erledigt')
    expect(reduceEvent(s, { type: 'steer', runId: 'r1', id: 'x', text: 'Hallo', state: 'pending', zwischen: true, at: 5 }).patch.steering).toEqual({ r1: [{ id: 'x', text: 'Hallo', zwischen: true, at: 5 }] })
    expect(reduceEvent(s, { type: 'steer', runId: 'r1', id: 'x', text: 'Hallo', state: 'pending' }).patch.steering).toEqual({ r1: [{ id: 'x', text: 'Hallo' }] })
    expect(reduceEvent(s, { type: 'steer', runId: 'r1', id: 'x', text: 'Hallo', state: 'deferred', zwischen: true }).effects.toast).toBeUndefined()
    expect(reduceEvent(s, { type: 'steer', runId: 'r1', id: 'x', text: 'Hallo', state: 'deferred' }).effects.toast).toBeDefined()
  })
})

describe('Drumherum', () => {
  it('nur beim Nachdenken selbst unterbrochen: keine Zeile „Unterbrochen“; mitten im Satz und bei „Jetzt senden“ schon', () => {
    const still = { runId: 'r', auf: [], still: true as const }
    expect(schnittVon({ role: 'assistant', content: HARNESS_INTERRUPTED_NOTE, zwischen: still })).toBeUndefined()
    expect(schnittVon({ role: 'assistant', content: `Ein halber Satz${HARNESS_INTERRUPTED_NOTE}`, zwischen: still })).toBe('nachricht')
    expect(schnittVon({ role: 'assistant', content: HARNESS_INTERRUPTED_NOTE })).toBe('nachricht')
  })
  it('„Umsetzen“ nimmt den Plan, nicht die kurze Antwort dahinter', () => {
    const plan = '1. Tabelle bauen\n2. Export schreiben'
    const v = [{ role: 'user', content: 'Plane das.' }, { role: 'assistant', content: plan }, { role: 'user', content: 'Wie lange dauert das?', steerId: 's' }, { role: 'assistant', content: 'Etwa zehn Minuten.', zwischen: { auf: ['s'] } }]
    expect(planFromMessages(v)).toBe(plan)
    expect(planFromMessages([...v.slice(0, 3), { role: 'assistant', content: '1. Tabelle\n2. Export\n3. Knopf', zwischen: {} }])).toContain('3. Knopf')
  })
  it('Schalter: Standard an, unter Verhalten, über die Suche zu finden', () => {
    expect(SettingsSchema.parse({}).agent.zwischenantwort).toBe(true)
    for (const q of ['zwischendurch', 'dazwischen', 'zwischenfrage']) expect(suchen(q).find((o) => kennung(o.feld) === 'agent.zwischenantwort')?.seite.id, q).toBe('verhalten')
  })
})
