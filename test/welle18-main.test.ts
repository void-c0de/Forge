// Welle 18 (Paket B), Hauptprozess ohne Electron: Archiv, Loeschen mit "Rueckgaengig" (Papierkorb, endgueltig nach 10 s +
// Puffer, beim Start und Beenden), Lauf-Bilanz je Chat (Status + Zeilen +/−, gekappt), Diff-Zaehler aus den Sicherungen,
// Zoom-Stufen und -Tasten, neue Einstellungen. Wissen (memory/, knowledge/, FORGE.md) bleibt dabei unberuehrt (Regel 5a:
// der Test legt nur erfundene Dateien an und prueft Vorhandensein und Inhalt, liest keine echten Daten).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from '@core/types'
import { DEFAULT_SETTINGS, SESSION_RUN_RECORDS_MAX, SettingsSchema, TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS, ZOOM_MAX, ZOOM_MIN } from '@core/types'
import { IPC } from '@core/ipc-channels'

const h = vi.hoisted(() => ({
  dir: '',
  handlers: new Map<string, (...a: unknown[]) => unknown>(),
  appOn: new Map<string, ((...a: unknown[]) => void)[]>(),
  runs: [] as { runId: string; sessionId: string; status: string }[],
  busy: new Set<string>(),
  broadcasts: [] as string[],
  diff: new Map<string, { added: number; removed: number }>(),
  filesListener: null as null | ((runId: string, sessionId: string) => void),
  settings: null as unknown,
  saved: [] as unknown[]
}))

vi.mock('electron', () => ({
  app: { on: (ev: string, fn: (...a: unknown[]) => void) => { h.appOn.set(ev, [...(h.appOn.get(ev) ?? []), fn]) } },
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { h.handlers.set(ch, fn) } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }
}))
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => h.settings,
  saveSettings: (s: unknown) => { h.saved.push(s); h.settings = s; return s }
}))
vi.mock('../src/main/runs', () => ({
  listRuns: () => h.runs,
  isSessionRunBusy: (id: string) => h.busy.has(id)
}))
vi.mock('../src/main/services', () => ({ broadcast: (ch: string) => { h.broadcasts.push(ch) } }))
vi.mock('../src/main/backups', async (orig) => {
  const real = await orig<typeof import('../src/main/backups')>()
  return {
    ...real,
    backupStore: () => ({ runDiffStat: (runId: string) => h.diff.get(runId) ?? null }),
    finishRunBackup: () => undefined,
    // merkt sich den Zuhoerer (session-extras) und meldet ihn zusaetzlich beim echten Modul an (BackupStore-Test)
    onRunFilesChanged: (cb: (runId: string, sessionId: string) => void) => { h.filesListener = cb; return real.onRunFilesChanged(cb) }
  }
})

import {
  createSession, getSession, listSessions, setSessionMeta, trashSession, restoreSession, purgeTrash, trashedSessionIds, recordRunOutcome,
  updateRunDiff, summaryExtras
} from '../src/main/sessions'
import { registerSessionExtrasIpc, onBusEvent } from '../src/main/session-extras'
import { BackupStore, onRunFilesChanged as listenRunFiles } from '../src/main/backups'
import { countLineChanges, addDiff } from '../src/core/diff/stats'
import { clampZoom, stepZoom, zoomKeyDir, zoomPercent } from '../src/core/ui-zoom'

let base: string
let cwd: string
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'forge-w18-'))
  h.dir = join(base, 'daten')
  cwd = join(base, 'projekt')
  await mkdir(cwd, { recursive: true })
  h.runs = []
  h.busy.clear()
  h.broadcasts = []
  h.diff.clear()
  h.settings = structuredClone(DEFAULT_SETTINGS)
  h.saved = []
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(base, { recursive: true, force: true })
})

/** Erfundenes Wissen im Datenordner: darf durch Archivieren/Loeschen nie veraendert werden. */
async function fakeKnowledge(): Promise<Record<string, string>> {
  const files: Record<string, string> = {
    'memory/a1b2c3d4.md': '---\ntitle: Erfundener Lernpunkt\n---\nNur Testdaten.\n',
    'memory/index.json': '{"points":["a1b2c3d4"]}\n',
    'knowledge/quelle-1/index.json': '{"chunks":3}\n',
    'FORGE.md': '# Globale Regeln (erfunden)\n## Gelernt (Forge)\n- Testeintrag\n',
    'learned-files.json': '{}\n'
  }
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(join(h.dir, rel, '..'), { recursive: true })
    await writeFile(join(h.dir, rel), text, 'utf8')
  }
  return files
}
async function expectKnowledgeUnchanged(files: Record<string, string>): Promise<void> {
  for (const [rel, text] of Object.entries(files)) expect(await readFile(join(h.dir, rel), 'utf8')).toBe(text)
}

const sessionFile = (id: string): string => join(h.dir, 'sessions', `${id}.json`)

describe('Archiv (session:set-meta archived)', () => {
  it('markiert und holt zurueck, Sortierung (updatedAt) bleibt, Wissen unberuehrt', async () => {
    const know = await fakeKnowledge()
    const s = createSession(cwd, 'auto', 'm')
    const before = getSession(s.id).updatedAt
    expect(setSessionMeta(s.id, { archived: true }).archived).toBe(true)
    expect(listSessions().find((x) => x.id === s.id)?.archived).toBe(true)
    expect(getSession(s.id).updatedAt).toBe(before)
    const back = setSessionMeta(s.id, { archived: false })
    expect(back.archived).toBeUndefined()
    expect('archived' in getSession(s.id)).toBe(false)
    await expectKnowledgeUnchanged(know)
  })
})

describe('Papierkorb (Loeschen mit "Rückgängig")', () => {
  it('trash: sofort aus der Liste, getSession scheitert; restore bringt sie zurueck; nach purge geht Rueckgaengig nicht mehr', async () => {
    const know = await fakeKnowledge()
    const a = createSession(cwd, 'auto', 'm')
    const b = createSession(cwd, 'auto', 'm')
    trashSession(a.id)
    expect(existsSync(sessionFile(a.id))).toBe(false)
    expect(existsSync(join(h.dir, 'sessions', 'papierkorb', `${a.id}.json`))).toBe(true)
    expect(listSessions().map((x) => x.id)).toEqual([b.id])
    expect(() => getSession(a.id)).toThrow(/nicht gefunden/)
    expect(trashedSessionIds()).toEqual([a.id])
    const sum = restoreSession(a.id)
    expect(sum.id).toBe(a.id)
    expect(listSessions().map((x) => x.id).sort()).toEqual([a.id, b.id].sort())
    trashSession(a.id)
    expect(purgeTrash([a.id])).toEqual([a.id])
    expect(() => restoreSession(a.id)).toThrow(/endgültig gelöscht/)
    expect(listSessions().map((x) => x.id)).toEqual([b.id])
    await expectKnowledgeUnchanged(know)
  })

  it('purgeTrash ohne Angabe loescht alles im Papierkorb, nur dort; unbekannte IDs werden abgewiesen', () => {
    const a = createSession(cwd, 'auto', 'm')
    const b = createSession(cwd, 'auto', 'm')
    const c = createSession(cwd, 'auto', 'm')
    trashSession(a.id)
    trashSession(b.id)
    expect(purgeTrash().sort()).toEqual([a.id, b.id].sort())
    expect(trashedSessionIds()).toEqual([])
    expect(listSessions().map((x) => x.id)).toEqual([c.id])
    expect(() => trashSession('../../etc')).toThrow(/Ungueltige/)
    expect(() => trashSession('gibt-es-nicht')).toThrow(/nicht gefunden/)
  })
})

describe('Lauf-Bilanz je Chat (Status-Punkt, Diff-Zaehler)', () => {
  it('summiert Zeilen, merkt den juengsten Lauf, aendert updatedAt nicht', () => {
    const s = createSession(cwd, 'auto', 'm')
    const before = getSession(s.id).updatedAt
    recordRunOutcome(s.id, 'r1', { status: 'success', endedAt: 1000, added: 10, removed: 2 })
    const sum = recordRunOutcome(s.id, 'r2', { status: 'incomplete', endedAt: 2000, added: 5, removed: 7 })
    expect(sum?.diff).toEqual({ added: 15, removed: 9 })
    expect(sum?.lastRun).toEqual({ status: 'incomplete', endedAt: 2000 })
    const listed = listSessions().find((x) => x.id === s.id)!
    expect(listed.diff).toEqual({ added: 15, removed: 9 })
    expect(listed.lastRun?.status).toBe('incomplete')
    expect(getSession(s.id).updatedAt).toBe(before)
    // kaputte Werte zaehlen 0, Sitzung weg -> null
    expect(summaryExtras({ runRecords: { x: { status: 'success', endedAt: 1, added: -3, removed: Number.NaN } } }).diff).toBeUndefined()
    expect(recordRunOutcome('gibt-es-nicht', 'r', { status: 'success', endedAt: 1 })).toBeNull()
  })

  it(`kappt auf ${SESSION_RUN_RECORDS_MAX} Laeufe, die Summe bleibt ueber diffCarry gleich`, () => {
    const s = createSession(cwd, 'auto', 'm')
    for (let i = 0; i < SESSION_RUN_RECORDS_MAX + 5; i++) recordRunOutcome(s.id, `r${i}`, { status: 'success', endedAt: 1000 + i, added: 1, removed: 2 })
    const raw = JSON.parse(readFileSync(sessionFile(s.id), 'utf8')) as Session
    expect(Object.keys(raw.runRecords!)).toHaveLength(SESSION_RUN_RECORDS_MAX)
    expect(raw.runRecords!['r0']).toBeUndefined() // die aeltesten sind weg
    expect(raw.diffCarry).toEqual({ added: 5, removed: 10 })
    expect(listSessions()[0].diff).toEqual({ added: SESSION_RUN_RECORDS_MAX + 5, removed: 2 * (SESSION_RUN_RECORDS_MAX + 5) })
  })

  it('updateRunDiff aendert nur gemerkte Laeufe (Rueckgaengig -> 0)', () => {
    const s = createSession(cwd, 'auto', 'm')
    recordRunOutcome(s.id, 'r1', { status: 'success', endedAt: 5, added: 4, removed: 1 })
    expect(updateRunDiff(s.id, 'r1', { added: 0, removed: 0 })).toBe(true)
    expect(updateRunDiff(s.id, 'r1', { added: 0, removed: 0 })).toBe(false) // unveraendert
    expect(updateRunDiff(s.id, 'unbekannt', { added: 3, removed: 3 })).toBe(false)
    expect(listSessions()[0].diff).toBeUndefined()
    expect(listSessions()[0].lastRun).toEqual({ status: 'success', endedAt: 5 })
  })
})

describe('session-extras: IPC, Laufende, Zeitgeber', () => {
  it('nur fuer „Rückgängig“ (leere Chats bzw. Einstellung aus): trash plant das endgueltige Loeschen nach 10 s + Puffer; restore stoppt es; Laeufe sperren das Loeschen', async () => {
    vi.useFakeTimers()
    h.handlers.clear()
    h.appOn.clear()
    const know = await fakeKnowledge()
    const a = createSession(cwd, 'auto', 'm')
    const b = createSession(cwd, 'auto', 'm')
    trashSession(b.id, { kurz: true }) // liegt von "vorher" im Papierkorb, nur fuer „Rückgängig“ -> beim Start endgueltig weg (30 Tage: test/w83-papierkorb.test.ts)
    registerSessionExtrasIpc()
    expect(trashedSessionIds()).toEqual([])
    const trash = h.handlers.get(IPC.SESSION_TRASH)!
    const restore = h.handlers.get(IPC.SESSION_RESTORE)!
    expect(restore).toBeTypeOf('function')
    expect(h.handlers.has(IPC.WINDOW_SET_ZOOM)).toBe(true)

    h.busy.add(a.id)
    expect(() => trash({}, a.id)).toThrow(/^Hier läuft noch ein Auftrag\.$/)
    h.busy.clear()
    const r = trash({}, a.id) as { id: string; purgeAt: number }
    expect(r.id).toBe(a.id)
    expect(h.broadcasts).toContain(IPC.SESSIONS_CHANGED)
    vi.advanceTimersByTime(TRASH_UNDO_MS)
    expect(restore({}, a.id)).toMatchObject({ id: a.id }) // innerhalb der Frist: zurueck
    vi.advanceTimersByTime(TRASH_PURGE_GRACE_MS + 10)
    expect(existsSync(sessionFile(a.id))).toBe(true) // Zeitgeber war gestoppt

    trash({}, a.id)
    vi.advanceTimersByTime(TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS + 10)
    expect(trashedSessionIds()).toEqual([])
    expect(() => restore({}, a.id)).toThrow(/endgültig gelöscht/)
    await expectKnowledgeUnchanged(know)

    // Beenden: was noch im Papierkorb liegt, wird endgueltig geloescht
    const c = createSession(cwd, 'auto', 'm')
    trash({}, c.id)
    for (const fn of h.appOn.get('will-quit') ?? []) fn()
    expect(trashedSessionIds()).toEqual([])
  })

  it('Laufende (done / fataler Fehler) merkt Status und Zeilen; Rueckgaengig rechnet nach', () => {
    const s = createSession(cwd, 'auto', 'm')
    h.runs = [{ runId: 'r1', sessionId: s.id, status: 'success' }, { runId: 'r2', sessionId: s.id, status: 'error' }]
    h.diff.set('r1', { added: 12, removed: 3 })
    onBusEvent(IPC.RUN_EVENT, { type: 'token', runId: 'r1', text: 'x', channel: 'content' }) // nichts
    onBusEvent(IPC.RUN_LIST_CHANGED, [])
    expect(listSessions()[0].diff).toBeUndefined()
    onBusEvent(IPC.RUN_EVENT, { type: 'done', runId: 'r1', status: 'success', finalMessage: '', verifyGreen: true })
    expect(listSessions()[0].diff).toEqual({ added: 12, removed: 3 })
    onBusEvent(IPC.RUN_EVENT, { type: 'error', runId: 'r2', message: 'kaputt (erfunden)', fatal: true })
    expect(listSessions()[0].lastRun?.status).toBe('error')
    onBusEvent(IPC.RUN_EVENT, { type: 'error', runId: 'r1', message: 'nur Hinweis', fatal: false })
    expect(listSessions()[0].lastRun?.status).toBe('error')
    // Rueckgaengig des Laufs r1 -> 0 Zeilen
    h.diff.set('r1', { added: 0, removed: 0 })
    h.broadcasts = []
    h.filesListener?.('r1', s.id)
    expect(listSessions()[0].diff).toBeUndefined()
    expect(h.broadcasts).toContain(IPC.SESSIONS_CHANGED)
  })
})

describe('Diff-Zaehler aus den Sicherungen (BackupStore.runDiffStat)', () => {
  it('zaehlt geaenderte und neue Dateien, ueberspringt Binaerdateien; Rueckgaengig = 0 und meldet sich', async () => {
    const root = join(base, 'daten', 'backups')
    await writeFile(join(cwd, 'a.txt'), 'eins\nzwei\ndrei\n')
    await writeFile(join(cwd, 'bild.bin'), Buffer.from([0, 1, 2, 3]))
    const runs = new Map([['r1', { sessionId: 's-erfunden', cwd }]])
    const store = new BackupStore(() => root, (id) => runs.get(id) ?? null)
    const seen: string[] = []
    const off = listenRunFiles((runId, sessionId) => seen.push(`${runId}:${sessionId}`))
    store.before('r1', join(cwd, 'a.txt'))
    store.before('r1', join(cwd, 'neu.txt'))
    store.before('r1', join(cwd, 'bild.bin'))
    await writeFile(join(cwd, 'a.txt'), 'eins\nZWEI\ndrei\nvier\n')
    await writeFile(join(cwd, 'neu.txt'), 'a\nb\n')
    await writeFile(join(cwd, 'bild.bin'), Buffer.from([0, 9, 9, 9, 9]))
    store.finish('r1')
    expect(store.runDiffStat('r1')).toEqual({ added: 4, removed: 1 }) // a.txt +2 −1, neu.txt +2, Binaerdatei zaehlt nicht
    expect(store.runDiffStat('unbekannt')).toBeNull()
    store.undo('r1')
    expect(store.runDiffStat('r1')).toEqual({ added: 0, removed: 0 })
    expect(seen).toEqual(['r1:s-erfunden'])
    off()
  })

  it('countLineChanges und addDiff', () => {
    expect(countLineChanges('a\nb\n', 'a\nb\n')).toEqual({ added: 0, removed: 0 })
    expect(countLineChanges('', 'x\ny\n')).toEqual({ added: 2, removed: 0 })
    expect(countLineChanges('x\ny\nz', '')).toEqual({ added: 0, removed: 3 })
    expect(countLineChanges('a\nb\nc\n', 'a\nB\nc\nd\n')).toEqual({ added: 2, removed: 1 })
    expect(countLineChanges('a\r\nb\r\n', 'a\nb\n')).toEqual({ added: 0, removed: 0 })
    expect(addDiff({ added: 1, removed: 2 }, null)).toEqual({ added: 1, removed: 2 })
  })
})

describe('Zoom (Strg +/−/0, Strg+Mausrad)', () => {
  it('Grenzen und Stufen wie im Browser', () => {
    expect(clampZoom(1)).toBe(1)
    expect(clampZoom(7)).toBe(ZOOM_MAX)
    expect(clampZoom(0.1)).toBe(ZOOM_MIN)
    expect(clampZoom('abc')).toBe(1)
    expect(clampZoom(Number.NaN)).toBe(1)
    expect(clampZoom(1.234)).toBe(1.23)
    expect(stepZoom(1, 1)).toBe(1.1)
    expect(stepZoom(1, -1)).toBe(0.9)
    expect(stepZoom(1.33, 1)).toBe(1.5) // Zwischenwert -> naechste Stufe
    expect(stepZoom(1.33, -1)).toBe(1.25)
    expect(stepZoom(2, 1)).toBe(2)
    expect(stepZoom(0.5, -1)).toBe(0.5)
    expect(stepZoom(1.75, 0)).toBe(1)
    expect(zoomPercent(1.1)).toBe('110 %')
  })

  it('Tasten: deutsch "+" und Ziffernblock, US "=", Minus, 0; nie mit AltGr; Strg+Umschalt+0 (deutsch "=") zoomt nicht', () => {
    expect(zoomKeyDir({ key: '+', code: 'BracketRight', ctrl: true })).toBe(1)
    expect(zoomKeyDir({ key: '+', code: 'NumpadAdd', ctrl: true })).toBe(1)
    expect(zoomKeyDir({ key: '=', code: 'Equal', ctrl: true })).toBe(1)
    expect(zoomKeyDir({ key: '=', code: 'Digit0', ctrl: true })).toBeNull()
    expect(zoomKeyDir({ key: '-', code: 'Slash', ctrl: true })).toBe(-1)
    expect(zoomKeyDir({ key: '-', code: 'NumpadSubtract', ctrl: true })).toBe(-1)
    expect(zoomKeyDir({ key: '0', code: 'Digit0', ctrl: true })).toBe(0)
    expect(zoomKeyDir({ key: '0', code: 'Numpad0', ctrl: true })).toBe(0)
    expect(zoomKeyDir({ key: '+', ctrl: true, alt: true })).toBeNull()
    expect(zoomKeyDir({ key: '+' })).toBeNull()
    expect(zoomKeyDir({ key: 'k', ctrl: true })).toBeNull()
  })

  it('window:setZoom setzt, begrenzt und speichert ui.zoom (einmal, ohne Geheimnisse an den Fernzugriff)', () => {
    h.handlers.clear()
    registerSessionExtrasIpc()
    const setZoom = h.handlers.get(IPC.WINDOW_SET_ZOOM)!
    expect(setZoom({ sender: {} }, 1.25)).toBe(1.25)
    expect((h.settings as typeof DEFAULT_SETTINGS).ui.zoom).toBe(1.25)
    expect(h.saved).toHaveLength(1)
    expect(setZoom({ sender: {} }, 1.25)).toBe(1.25)
    expect(h.saved).toHaveLength(1) // gleicher Wert -> nicht noch einmal schreiben
    expect(setZoom({ sender: {} }, 9)).toBe(ZOOM_MAX)
    expect(() => setZoom({ sender: {} }, 'viel')).toThrow()
  })
})

describe('Einstellungen (Welle 18)', () => {
  it('Standardwerte und Reparatur kaputter Eintraege', () => {
    expect(DEFAULT_SETTINGS.ui).toMatchObject({ zoom: 1, chatFontSize: 0, codeFontSize: 0, compact: false, shortcuts: {} })
    const p = SettingsSchema.parse({ ui: { zoom: 9, chatFontSize: 'gross', shortcuts: 'kaputt', compact: true } })
    expect(p.ui.zoom).toBe(1) // ausserhalb der Grenzen -> 100 %
    expect(p.ui.chatFontSize).toBe(0)
    expect(p.ui.shortcuts).toEqual({})
    expect(p.ui.compact).toBe(true)
    expect(SettingsSchema.parse({ ui: { shortcuts: { palette: 'Ctrl+P', compact: '' } } }).ui.shortcuts).toEqual({ palette: 'Ctrl+P', compact: '' })
  })
})
