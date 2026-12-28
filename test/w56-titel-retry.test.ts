// Welle 56: Der Modell-Titel darf NACHGELIEFERET werden, solange der Chat-Titel aussagekraeftig fehlt (Platzhalter/„Hallo“).
// Vorher (Welle 42) galt der Titel-Handschlag nur im ERSTEN Lauf eines Chats: Sendet „Hallo“ oder kommt der Regel-Titel
// zu spaet, blieb der schwache Titel fuer immer stehen. Seit Welle 74 entscheidet applyModelTitle (core/title.ts), ob ein Titel noch zaehlt
// lehnt schwache Modell-Titel ab, damit der Nachschlag offen bleibt, bis ein guter Titel kommt.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunEvent, RunOptions, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', channels: [] as string[], settings: null as unknown as Settings }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (channel: string) => { h.channels.push(channel) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: false } }
  return {
    loadSettings: () => h.settings,
    saveSettings: (s: Settings) => s,
    dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
    writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) }
  }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: async () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }) }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { startRun, agent, waitForRun } from '../src/main/runs'
import { createSession, getSession, listSessions, renameSession, applyAutoTitle, applyModelTitle } from '../src/main/sessions'
import { DEFAULT_TITLE } from '../src/core/title'

const listTitle = (id: string): string | undefined => listSessions().find((x) => x.id === id)?.title

beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w56-'))
  h.channels.length = 0
  h.settings = { ...h.settings, ui: { ...h.settings.ui, modelTitle: true } }
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(h.dir, { recursive: true, force: true })
})

async function run(sessionId: string, userInput: string): Promise<void> {
  const r = startRun({ sessionId, userInput, mode: 'auto', model: 'm' })
  await waitForRun(r.runId, undefined, 10)
}

/** Agent-Stub wie in Welle 42: Nutzer- und Assistenz-Nachricht ausgeben, optional ein model_title, dann done. */
function stubAgent(title?: string): void {
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    onEvent({ type: 'message', runId: o.runId, message: { role: 'user', content: `${o.userInput}\n\n[Harness] Erkannte Stichwörter: keine`, createdAt: Date.now(), runId: o.runId } })
    if (title !== undefined) onEvent({ type: 'model_title', runId: o.runId, title })
    onEvent({ type: 'message', runId: o.runId, message: { role: 'assistant', content: 'Erfundene Antwort', createdAt: Date.now() } })
    onEvent({ type: 'done', runId: o.runId, status: 'success', finalMessage: 'Erfundene Antwort', verifyGreen: false })
  })
}

describe('W56/74: wann nimmt ein Chat einen Titel vom Modell an', () => {
  it('ohne Titel und mit vorläufigem Titel (eigene Worte): ja, genau einmal', () => {
    const s = createSession('', 'auto', 'm')
    expect(getSession(s.id)!.title).toBe(DEFAULT_TITLE)
    expect(applyAutoTitle(s.id, 'Hallo')).toBeNull()
    expect(applyAutoTitle(s.id, 'Wie funktioniert der Fernzugriff')).toBe('Wie Fernzugriff funktioniert')
    expect(getSession(s.id)!.titleSource).toBe('words')
    expect(applyModelTitle(s.id, 'Fernzugriff einrichten')).toBe('Fernzugriff einrichten')
    expect(getSession(s.id)!.titleSource).toBe('model')
    expect(applyModelTitle(s.id, 'Etwas ganz anderes bauen')).toBeNull()
  })
  it('umbenannter Chat: nie', () => {
    const a = createSession('', 'auto', 'm')
    renameSession(a.id, 'Mein Name')
    expect(applyModelTitle(a.id, 'Summe in beispiel.js prüfen')).toBeNull()
    expect(getSession(a.id)!.title).toBe('Mein Name')
  })
  it('ein nichtssagender Modell-Titel („Hallo“, „Hilfe beim Projekt“) zählt nicht - der nächste Anlauf bleibt offen', () => {
    const s = createSession('', 'auto', 'm')
    for (const t of ['Hallo', 'Hilfe beim Projekt', 'Benutzeranfrage', 'Code-Änderungen', 'Neuer Chat']) expect(applyModelTitle(s.id, t)).toBeNull()
    expect(getSession(s.id)!.titleSource).toBeUndefined()
    expect(applyModelTitle(s.id, 'Summe in beispiel.js prüfen')).toBe('Summe in beispiel.js prüfen')
  })
})

describe('W56: Harness - der Nachschlag laeuft auch spaeter (runs.ts)', () => {
  it('Erster Lauf „Hallo“, zweiter Lauf mit gutem Modell-Titel: der Chat-Titel wechselt', async () => {
    stubAgent()
    const s = createSession('', 'auto', 'm')
    await run(s.id, 'Hallo')
    expect(listTitle(s.id)).toBe(DEFAULT_TITLE)
    stubAgent('Fernzugriff fuer die Android-App')
    await run(s.id, 'Und wie verbinde ich mich?')
    expect(listTitle(s.id)).toBe('Fernzugriff fuer die Android-App')
  })
  it('Nach einem guten Titel aendert ein spaeterer Modell-Titel nichts mehr', async () => {
    stubAgent('Updater erklären lassen')
    const s = createSession('', 'auto', 'm')
    await run(s.id, 'Was macht der Updater?')
    expect(listTitle(s.id)).toBe('Updater erklären lassen')
    stubAgent('Völlig anderer Titel')
    await run(s.id, 'Noch eine Frage')
    expect(listTitle(s.id)).toBe('Updater erklären lassen')
  })
})
