// Welle 26b (Hauptprozess): der automatische Titel steht SOFORT nach startRun in der Sitzungsliste und wird gemeldet
// (SESSIONS_CHANGED an Fenster und App) - nicht erst, wenn der Agent die Benutzer-Nachricht ausgibt (nach GPU-Slot,
// Serverstart, Modell-Laden). Echte sessions.ts in einem Temp-Ordner, Agent gestubbt (wartet), kein Modell.
// Nur erfundene Testdaten.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunOptions, RunEvent, Settings } from '../src/core/types'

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

import { startRun, agent, abortRun } from '../src/main/runs'
import { createSession, getSession, listSessions, renameSession, saveSession } from '../src/main/sessions'
import { DEFAULT_TITLE, titleForSend, withSessionTitle } from '../src/core/title'

// Agent steht noch vor der ersten Nachricht (z. B. Modell laedt) - bis zum Abbruch
let release: (() => void) | null = null
beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w26b-'))
  h.channels.length = 0
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, onEvent: (e: RunEvent) => void) => {
    await new Promise<void>((r) => { release = r })
    onEvent({ type: 'done', runId: o.runId, status: 'aborted', finalMessage: '', verifyGreen: false })
  })
})
afterEach(async () => {
  release?.()
  release = null
  await new Promise((r) => setTimeout(r, 20))
  await rm(h.dir, { recursive: true, force: true })
})

const listTitle = (id: string): string | undefined => listSessions().find((x) => x.id === id)?.title

describe('Welle 26b: Titel sofort beim Senden', () => {
  it('nach startRun steht der Titel sofort in der Liste, SESSIONS_CHANGED geht raus, Rückgabe enthält ihn', () => {
    const s = createSession('', 'auto', 'm')
    const r = startRun({ sessionId: s.id, userInput: 'Ich will ein Tool, mit dem ich PDF-Dateien analysieren kann', mode: 'auto', model: 'm' })
    // synchron, bevor der Agent irgendetwas ausgibt
    expect(listTitle(s.id)).toBe('Tool: PDF-Dateien analysieren')
    expect(h.channels).toContain('sessions:changed')
    expect(r.title).toBe('Tool: PDF-Dateien analysieren')
    abortRun(r.runId)
  })
  it('umbenannter Titel bleibt (auch „Neue Unterhaltung“ als eigener Name); die Liste wird trotzdem gemeldet, der Chat rückt ja nach oben', () => {
    const s = createSession('', 'auto', 'm')
    renameSession(s.id, 'Mein eigener Titel')
    const r = startRun({ sessionId: s.id, userInput: 'Wie funktioniert der Planer?', mode: 'auto', model: 'm' })
    expect(listTitle(s.id)).toBe('Mein eigener Titel')
    expect(h.channels).toContain('sessions:changed')
    const b = createSession('', 'auto', 'm')
    renameSession(b.id, DEFAULT_TITLE)
    startRun({ sessionId: b.id, userInput: 'Wie funktioniert der Updater?', mode: 'auto', model: 'm' })
    expect(listTitle(b.id)).toBe(DEFAULT_TITLE)
    expect(listSessions().find((x) => x.id === b.id)?.titleManual).toBe(true)
    abortRun(r.runId)
  })
  it('leerer bzw. nur Anhang/Emoji: Titel bleibt „Neue Unterhaltung“', () => {
    const s = createSession('', 'auto', 'm')
    startRun({ sessionId: s.id, userInput: '🙂', mode: 'auto', model: 'm' })
    expect(listTitle(s.id)).toBe(DEFAULT_TITLE)
  })
  it('alte Sitzung mit Nachrichten und Standardtitel bekommt beim Laden den Titel nachgetragen (updatedAt bleibt)', () => {
    const s = createSession('', 'auto', 'm')
    const old = getSession(s.id)
    old.messages = [
      { role: 'user', content: '[Harness] Kontext für diesen Lauf:\nerfunden', createdAt: 1 },
      { role: 'user', content: 'Wie funktioniert der Planer?\n\n[Harness] Erkannte Stichwörter: keine', createdAt: 2 },
      { role: 'assistant', content: 'Erfundene Antwort', createdAt: 3 }
    ]
    delete (old as { titleManual?: boolean }).titleManual
    saveSession(old)
    const before = getSession(s.id).updatedAt
    expect(listTitle(s.id)).toBe('Wie Planer funktioniert')
    expect(getSession(s.id).title).toBe('Wie Planer funktioniert')
    expect(getSession(s.id).updatedAt).toBe(before)
  })
  it('alte Sitzung beim Senden: die erste eigene Nachricht zählt, nicht die neue', () => {
    expect(titleForSend({ title: DEFAULT_TITLE, messages: [{ role: 'user', content: 'Wie funktioniert der Planer?' }] }, 'weiter')).toBe('Wie Planer funktioniert')
    expect(titleForSend({ title: '', messages: [] }, 'Wie funktioniert der Updater?')).toBe('Wie Updater funktioniert')
    expect(titleForSend({ title: 'Schon da', messages: [] }, 'Wie funktioniert der Updater?')).toBeNull()
    expect(titleForSend({ title: DEFAULT_TITLE, titleManual: true, messages: [] }, 'Wie funktioniert der Updater?')).toBeNull()
    expect(titleForSend({ title: DEFAULT_TITLE, messages: [] }, '   ')).toBeNull()
  })
  it('withSessionTitle ändert nur den passenden Eintrag', () => {
    const list = [{ id: 'a', title: DEFAULT_TITLE }, { id: 'b', title: 'B' }]
    const next = withSessionTitle(list, 'a', 'Neu')
    expect(next).toEqual([{ id: 'a', title: 'Neu' }, { id: 'b', title: 'B' }])
    expect(next[1]).toBe(list[1])
    expect(withSessionTitle(list, 'x', 'Neu')).toBe(list)
  })
})
