// Welle 83, Hauptprozess: geloeschte Chats 30 Tage lang aufheben. Aufgeraeumt wird nur, was wirklich abgelaufen ist; Zurueckholen bringt Chat, Bilder,
// Titel, angefangenen Text und Projekt zurueck; geht etwas schief, ist nie ein Chat verloren. Nur erfundene Daten im Temp-Ordner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({
  dir: '', settings: null as unknown, handlers: new Map<string, (...a: unknown[]) => unknown>(), quit: [] as (() => void)[],
  /** Dateien, die sich gerade nicht umbenennen, kopieren bzw. loeschen lassen */
  sperre: { rename: null as RegExp | null, copy: null as RegExp | null, unlink: null as RegExp | null }
}))
vi.mock('electron', () => ({
  app: { on: (ev: string, fn: () => void) => { if (ev === 'will-quit') h.quit.push(fn) }, getPath: () => '/tmp' },
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { h.handlers.set(ch, fn) } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }
}))
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>()
  const nein = (code: string): never => { throw Object.assign(new Error(code), { code }) }
  return {
    ...fs,
    renameSync: (a: string, b: string) => (h.sperre.rename?.test(String(a)) ? nein('EXDEV') : fs.renameSync(a, b)),
    copyFileSync: (a: string, b: string) => { if (h.sperre.copy?.test(String(a))) { fs.writeFileSync(b, '{"halb'); nein('ENOSPC') } fs.copyFileSync(a, b) },
    unlinkSync: (a: string) => (h.sperre.unlink?.test(String(a)) ? nein('EBUSY') : fs.unlinkSync(a))
  }
})
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => h.settings, saveSettings: (s: unknown) => { h.settings = s; return s }
}))
vi.mock('../src/main/runs', () => ({ listRuns: () => [], isSessionRunBusy: () => false }))
vi.mock('../src/main/services', () => ({ broadcast: () => undefined }))

import { DEFAULT_SETTINGS, SettingsSchema, TRASH_KEEP_MS, TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS, type TrashedChat } from '../src/core/types'
import { IPC } from '../src/core/ipc-channels'
import { ALLOWED_CALLS } from '../src/main/remote'
import { storeImageBytes } from '../src/main/images'
import { speichereEntwurf, ladeEntwuerfe } from '../src/main/entwuerfe'
import { BgTaskManager } from '../src/main/bg-tasks'
import { collectBackupFiles } from '../src/main/data-backup'
import { loescheChat, registerSessionExtrasIpc } from '../src/main/session-extras'
import {
  cleanupSessionImages, createSession, deleteProject, forgetProject, getSession, listProjects, listSessions, onChatWeg, projektImPapierkorb, purgeTrash, raeumePapierkorb, rememberProject, restoreSession, saveSession,
  sessionExists, setSessionMeta, trashedChats, trashedSessionIds, trashSession
} from '../src/main/sessions'

const TAG = 86_400_000
const T0 = 1_800_000_000_000
let base = '', projekt = ''
const datei = (id: string, korb = false): string => join(h.dir, 'sessions', ...(korb ? ['papierkorb'] : []), `${id}.json`)
const zettel = (id: string): string => join(h.dir, 'sessions', 'papierkorb', `${id}.zettel.json`)
const chat = (titel: string, cwd = projekt, x: Record<string, unknown> = {}): string => {
  const s = createSession(cwd, 'auto', 'm')
  saveSession({ ...getSession(s.id), title: titel, titleManual: true, messages: [{ role: 'user', content: `Erfundene Frage: ${titel}`, createdAt: 1 }], ...x })
  return s.id
}
const png = (n: number): Buffer => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 0, n, 0, 0, 0, n, 8, 6, 0, 0, 0]), Buffer.alloc(40, n)])
const aufheben = (an: boolean): void => { h.settings = { ...structuredClone(DEFAULT_SETTINGS), ui: { ...structuredClone(DEFAULT_SETTINGS.ui), keepDeletedChats: an } } }
const ruf = <T>(ch: string, ...a: unknown[]): T => h.handlers.get(ch)!({}, ...a) as T

beforeEach(() => {
  vi.useFakeTimers({ now: T0 })
  base = mkdtempSync(join(tmpdir(), 'forge-w83-'))
  h.dir = join(base, 'daten')
  projekt = join(base, 'kassenbuch')
  mkdirSync(projekt, { recursive: true })
  h.handlers.clear(); h.quit = []
  Object.assign(h.sperre, { rename: null, copy: null, unlink: null })
  aufheben(true)
})
afterEach(() => { Object.assign(h.sperre, { rename: null, copy: null, unlink: null }); vi.useRealTimers(); rmSync(base, { recursive: true, force: true }) })

describe('Aufheben und Aufräumen', () => {
  it('die Einstellung ist von Anfang an an, auch für bestehende Einstellungen ohne diesen Wert', () => {
    expect(DEFAULT_SETTINGS.ui.keepDeletedChats).toBe(true)
    const { keepDeletedChats: _weg, ...ui } = DEFAULT_SETTINGS.ui
    expect(SettingsSchema.parse({ ...DEFAULT_SETTINGS, ui }).ui.keepDeletedChats).toBe(true)
  })
  it('Start und Beenden räumen nur weg, was älter als 30 Tage ist', () => {
    const alt = chat('Alt'), neu = chat('Neu')
    trashSession(alt, { now: T0 - TRASH_KEEP_MS - 1 })
    trashSession(neu, { now: T0 - TRASH_KEEP_MS + TAG })
    registerSessionExtrasIpc()
    expect(trashedSessionIds()).toEqual([neu])
    expect(existsSync(zettel(alt))).toBe(false)
    for (const f of h.quit) f()
    expect(trashedSessionIds()).toEqual([neu])
  })
  it('läuft Forge durch, wird auch zwischendurch aufgeräumt', () => {
    registerSessionExtrasIpc()
    const a = chat('Alt')
    ruf(IPC.SESSION_TRASH, a)
    vi.advanceTimersByTime(TRASH_KEEP_MS - TAG)
    expect(trashedSessionIds()).toEqual([a])
    vi.advanceTimersByTime(TAG + 6 * 3_600_000)
    expect(trashedSessionIds()).toEqual([])
  })
  it('löschen über das Fenster: Frist 30 Tage, steht in der Liste mit Titel, Ort und Zeit; neueste zuerst', () => {
    rememberProject(projekt)
    registerSessionExtrasIpc()
    const a = chat('Farben für Diagramme'), b = chat('Export als PDF')
    expect(ruf(IPC.SESSION_TRASH, a)).toEqual({ id: a, purgeAt: T0 + TRASH_KEEP_MS })
    vi.setSystemTime(T0 + 5000)
    ruf(IPC.SESSION_TRASH, b)
    vi.advanceTimersByTime(TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS + 1000)
    expect(ruf<TrashedChat[]>(IPC.SESSION_TRASH_LIST)).toEqual([
      { id: b, title: 'Export als PDF', project: projekt, deletedAt: T0 + 5000, purgeAt: T0 + 5000 + TRASH_KEEP_MS },
      { id: a, title: 'Farben für Diagramme', project: projekt, deletedAt: T0, purgeAt: T0 + TRASH_KEEP_MS }
    ])
    expect(listSessions()).toEqual([])
  })
  it('ein leerer Chat ohne angefangenen Text verschwindet nach der Rückgängig-Frist, mit Text bleibt er', () => {
    registerSessionExtrasIpc()
    const leer = createSession(projekt, 'auto', 'm').id, getippt = createSession(projekt, 'auto', 'm').id
    speichereEntwurf(h.dir, getippt, { text: 'angefangen' })
    ruf(IPC.SESSION_TRASH, leer); ruf(IPC.SESSION_TRASH, getippt)
    expect(ruf<TrashedChat[]>(IPC.SESSION_TRASH_LIST).map((c) => c.id)).toEqual([getippt])
    vi.advanceTimersByTime(TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS + 10)
    expect(trashedSessionIds()).toEqual([getippt])
  })
  it('session:delete (ältere Handy-App) hebt ebenso auf; Liste und endgültiges Löschen gibt es nur am PC', () => {
    const a = chat('Vom Handy gelöscht')
    loescheChat(a)
    expect(trashedChats().map((c) => c.title)).toEqual(['Vom Handy gelöscht'])
    aufheben(false)
    const b = chat('Sofort weg')
    loescheChat(b)
    expect(trashedSessionIds()).toEqual([a])
    for (const k of [IPC.SESSION_TRASH_LIST, IPC.SESSION_PURGE]) expect(ALLOWED_CALLS.has(k), k).toBe(false)
  })
})

describe('Einstellung aus', () => {
  it('neu Gelöschtes ist nach der Rückgängig-Frist weg, früher Aufgehobenes bleibt bis zum Ende seiner Frist', () => {
    registerSessionExtrasIpc()
    const alt = chat('Früher gelöscht')
    ruf(IPC.SESSION_TRASH, alt)
    aufheben(false)
    const neu = chat('Jetzt gelöscht')
    ruf(IPC.SESSION_TRASH, neu)
    expect(ruf<TrashedChat[]>(IPC.SESSION_TRASH_LIST).map((c) => c.id)).toEqual([alt]) // der neue ist nur für „Rückgängig“ da
    expect(ruf<{ id: string }>(IPC.SESSION_RESTORE, neu).id).toBe(neu)
    ruf(IPC.SESSION_TRASH, neu)
    vi.advanceTimersByTime(TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS + 10)
    expect(trashedSessionIds()).toEqual([alt])
    const kurz = chat('Kurz vor dem Beenden')
    ruf(IPC.SESSION_TRASH, kurz)
    for (const f of h.quit) f()
    expect(trashedSessionIds()).toEqual([alt])
  })
  it('„Jetzt löschen“ löscht die vorhandenen endgültig', () => {
    registerSessionExtrasIpc()
    const a = chat('Eins'), b = chat('Zwei')
    ruf(IPC.SESSION_TRASH, a); ruf(IPC.SESSION_TRASH, b)
    expect(ruf<string[]>(IPC.SESSION_PURGE, [a, b]).sort()).toEqual([a, b].sort())
    expect(readdirSync(join(h.dir, 'sessions', 'papierkorb'))).toEqual([])
    expect(() => ruf(IPC.SESSION_RESTORE, a)).toThrow(/endgültig gelöscht/)
    expect(() => ruf(IPC.SESSION_PURGE, ['../../weg'])).toThrow()
  })
})

describe('Zurückholen', () => {
  it('bringt Verlauf, Titel, Projekt, Bilder und den angefangenen Text zurück', () => {
    rememberProject(projekt)
    const bild = storeImageBytes(h.dir, png(3), 'skizze.png', null)
    const a = chat('Mit Bild', projekt, { pinned: true, messages: [{ role: 'user', content: 'Sieh dir das an', createdAt: 1, images: [bild] }] })
    listSessions()
    speichereEntwurf(h.dir, a, { text: 'noch nicht gesendet' })
    const vorher = getSession(a)
    trashSession(a)
    raeumePapierkorb({ kurze: true, now: T0 + 20 * TAG }) // Neustarts dazwischen
    cleanupSessionImages()
    ladeEntwuerfe(h.dir, sessionExists, (id) => trashedSessionIds().includes(id))
    const s = restoreSession(a)
    expect(s).toMatchObject({ id: a, title: 'Mit Bild', pinned: true, cwd: projekt })
    expect(getSession(a)).toEqual(vorher)
    expect(existsSync(join(h.dir, 'attachments', bild.file))).toBe(true)
    expect(ladeEntwuerfe(h.dir, sessionExists)[a]?.text).toBe('noch nicht gesendet')
    expect(existsSync(zettel(a))).toBe(false)
    expect(listProjects()).toEqual([projekt])
  })
  it('Bilder: die Verweise stehen auf dem Zettel, gelesen wird ein gelöschter Chat nur ohne ihn; erst endgültig gelöscht sind sie weg', () => {
    const bild = storeImageBytes(h.dir, png(4), 'a.png', null), lose = storeImageBytes(h.dir, png(5), 'b.png', null)
    const a = chat('Mit Bild', projekt, { messages: [{ role: 'user', content: 'x', createdAt: 1, images: [bild] }] })
    trashSession(a)
    expect(JSON.parse(readFileSync(zettel(a), 'utf8'))).toMatchObject({ images: [bild.file], title: 'Mit Bild' })
    expect(cleanupSessionImages()).toEqual([lose.file])
    rmSync(zettel(a))
    expect(cleanupSessionImages()).toEqual([])
    purgeTrash([a])
    expect(existsSync(join(h.dir, 'attachments', bild.file))).toBe(false)
  })
  it('das Projekt wurde samt Chats gelöscht: alle zurückholbar, sie landen unter „Ohne Projekt“; gibt es das Projekt wieder, dort', () => {
    rememberProject(projekt)
    const vorher = chat('Vorher einzeln gelöscht'), a = chat('Eins'), b = chat('Zwei')
    trashSession(vorher)
    expect(deleteProject(projekt, 'delete', { aufheben: true })).toEqual({ projects: [], deleted: 2, moved: 0, kept: true })
    expect(trashedChats().map((c) => c.project)).toEqual(['', '', ''])
    const s = restoreSession(a)
    expect(s.noFolder).toBe(true)
    expect(s.cwd.startsWith(join(h.dir, 'workspace'))).toBe(true)
    expect(restoreSession(vorher).noFolder).toBe(true)
    expect(listProjects()).toEqual([])
    rememberProject(projekt)
    expect(trashedChats().map((c) => c.project)).toEqual([projekt])
    expect(restoreSession(b)).toMatchObject({ cwd: projekt })
    expect(getSession(b).noFolder).toBeUndefined()
  })
  it('ohne „aufheben“ löscht das Projekt seine Chats wie bisher sofort', () => {
    rememberProject(projekt)
    chat('Eins')
    expect(deleteProject(projekt, 'delete')).toEqual({ projects: [], deleted: 1, moved: 0 })
    expect(trashedSessionIds()).toEqual([])
  })
  it('nur aus der Liste gerutscht (nicht gelöscht): das Projekt kommt mit dem Chat zurück', () => {
    const a = chat('Einziger Chat')
    writeFileSync(join(h.dir, 'projects.json'), '[]')
    trashSession(a)
    expect(trashedChats()[0]!.project).toBe(projekt)
    expect(restoreSession(a).cwd).toBe(projekt)
  })
  it('in ein Projekt verschobener Chat aus einem anderen Ordner: Arbeitsordner bleibt, er steht lose da', () => {
    const wo = join(base, 'anderswo')
    mkdirSync(wo)
    rememberProject(projekt)
    const a = chat('Verschoben', wo)
    setSessionMeta(a, { project: projekt })
    trashSession(a)
    forgetProject(projekt)
    expect(restoreSession(a)).toMatchObject({ cwd: wo, project: '' })
  })
  it('das Projekt hat inzwischen einen anderen Hauptordner: der Chat kommt dorthin', () => {
    const neu = join(base, 'kassenbuch-neu')
    rememberProject(projekt)
    const a = chat('Vor dem Umzug')
    trashSession(a)
    projektImPapierkorb(projekt, neu)
    forgetProject(projekt)
    rememberProject(neu)
    expect(trashedChats()[0]!.project).toBe(neu)
    expect(restoreSession(a)).toMatchObject({ project: neu, cwd: projekt })
  })
  it('Aufträge im Hintergrund stehen nach einem Neustart nicht verwaist da und kommen mit dem Chat zurück', () => {
    const p = join(h.dir, 'hintergrund.json')
    mkdirSync(h.dir, { recursive: true })
    writeFileSync(p, JSON.stringify({ tasks: [{ id: 't1', sessionId: 'korb', title: 'Erfunden', prompt: 'x', status: 'done', startedAt: 1, finishedAt: 2 }, { id: 't2', sessionId: 'weg', title: 'Erfunden', prompt: 'x', status: 'done', startedAt: 1, finishedAt: 2 }] }))
    const m = new BgTaskManager({ broadcast: () => undefined, datei: () => p, gibtEs: () => false, imPapierkorb: (id: string) => id === 'korb' })
    expect(m.list()).toEqual([])
    m.chat('korb', 'zurueck')
    expect(m.list().map((t) => t.id)).toEqual(['t1'])
  })
})

describe('Nie Daten verlieren', () => {
  it('ohne Zettel (ältere Forge-Version, Platte war voll) oder mit kaputtem beginnt die Frist jetzt', () => {
    const a = chat('Ohne Zettel'), b = chat('Kaputter Zettel')
    trashSession(a, { now: T0 - 400 * TAG }); trashSession(b, { now: T0 - 400 * TAG })
    rmSync(zettel(a)); writeFileSync(zettel(b), '{"at": "gest')
    expect(raeumePapierkorb({ kurze: true })).toEqual([])
    expect(trashedChats().map((c) => [c.title, c.deletedAt])).toEqual(expect.arrayContaining([['Ohne Zettel', T0], ['Kaputter Zettel', T0]]))
    expect(raeumePapierkorb({ now: T0 + TRASH_KEEP_MS }).sort()).toEqual([a, b].sort())
  })
  it('Zettel ohne Chat (eine ältere Version hat ihn gelöscht) kommen weg', () => {
    const a = chat('Weg')
    trashSession(a)
    rmSync(datei(a, true))
    raeumePapierkorb()
    expect(existsSync(zettel(a))).toBe(false)
  })
  it('Zurückholen scheitert (Platte voll beim Kopieren): der Chat liegt unversehrt im Papierkorb, der zweite Versuch klappt', () => {
    const a = chat('Wichtig')
    trashSession(a)
    const inhalt = readFileSync(datei(a, true), 'utf8')
    h.sperre.rename = /papierkorb/; h.sperre.copy = /papierkorb/
    expect(() => restoreSession(a)).toThrow()
    expect(sessionExists(a)).toBe(false) // keine halbe Fassung in der Liste
    expect(readFileSync(datei(a, true), 'utf8')).toBe(inhalt)
    expect(trashedChats().map((c) => c.id)).toEqual([a])
    h.sperre.copy = null
    expect(restoreSession(a).title).toBe('Wichtig')
    expect(readFileSync(datei(a), 'utf8')).toBe(inhalt)
    expect(existsSync(datei(a, true))).toBe(false)
  })
  it('zweimal zurückgeholt (PC und Handy zugleich): das zweite Mal ändert nichts und meldet keinen Fehler', () => {
    const a = chat('Doppelt')
    trashSession(a)
    restoreSession(a)
    const vorher = readFileSync(datei(a), 'utf8')
    expect(restoreSession(a)).toMatchObject({ id: a, title: 'Doppelt' })
    expect(readFileSync(datei(a), 'utf8')).toBe(vorher)
    purgeTrash([a]) // „Endgültig löschen“ an einer Zeile, die schon wieder in der Liste steht
    expect(getSession(a).title).toBe('Doppelt')
  })
  it('Löschen scheitert (Datei gesperrt): der Chat bleibt in der Liste und steht nicht doppelt im Papierkorb', () => {
    const a = chat('Gesperrt')
    h.sperre.rename = new RegExp(`sessions.${a}\\.json$`); h.sperre.unlink = h.sperre.rename
    expect(() => trashSession(a)).toThrow()
    Object.assign(h.sperre, { rename: null, unlink: null })
    expect(listSessions().map((s) => s.id)).toEqual([a])
    expect(trashedSessionIds()).toEqual([])
    expect(existsSync(zettel(a))).toBe(false)
  })
  it('endgültig löschen scheitert: der Zettel bleibt, beim nächsten Mal klappt es', () => {
    const a = chat('Gesperrt')
    trashSession(a, { now: T0 - TRASH_KEEP_MS })
    h.sperre.unlink = new RegExp(`papierkorb.${a}\\.json$`)
    expect(raeumePapierkorb()).toEqual([])
    expect(existsSync(zettel(a))).toBe(true)
    h.sperre.unlink = null
    expect(raeumePapierkorb()).toEqual([a])
  })
  it('der Chat lebt wieder (aus einer Sicherung): er steht nicht im Papierkorb, und das Aufräumen fasst ihn nicht an', () => {
    const a = chat('Aus der Sicherung')
    copyFileSync(datei(a), join(base, 'sicherung.json'))
    speichereEntwurf(h.dir, a, { text: 'gerade getippt' })
    trashSession(a, { now: T0 - TRASH_KEEP_MS - 1 })
    copyFileSync(join(base, 'sicherung.json'), datei(a))
    const gemeldet: string[] = []
    const ab = onChatWeg((id, was) => { gemeldet.push(`${id}:${was}`) })
    expect(trashedChats()).toEqual([])
    expect(raeumePapierkorb()).toEqual([a])
    ab()
    expect(gemeldet).toEqual([]) // seine Server und Aufträge laufen weiter
    expect(getSession(a).title).toBe('Aus der Sicherung')
    expect(ladeEntwuerfe(h.dir, sessionExists)[a]?.text).toBe('gerade getippt')
  })
  it('die Datensicherung nimmt gelöschte Chats samt Zettel mit', () => {
    const a = chat('Gelöscht')
    trashSession(a)
    expect(collectBackupFiles(h.dir).map((f) => f.rel)).toEqual(expect.arrayContaining([`sessions/papierkorb/${a}.json`, `sessions/papierkorb/${a}.zettel.json`]))
  })
})
