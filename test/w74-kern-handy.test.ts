// Welle 74: (1) „Neue Ordner wählt man am PC“ gilt fuer jeden Weg vom Handy: Dateibaum, neuer Chat, Hintergrund-Auftrag, Vorwaermen, Ordnerliste.
// (2) Kanaele hoeren nur auf das Forge-Fenster, nie auf eine fremde Seite im selben Programm. Nur erfundene Daten in Temp-Ordnern.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', settings: null as unknown }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const { writeFileAtomicSync } = await import('../src/core/fs-atomic')
  return { loadSettings: () => structuredClone(h.settings ?? DEFAULT_SETTINGS), saveSettings: (s: unknown) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => writeFileAtomicSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/services', () => ({ broadcast: () => undefined }))
import { ipcMain } from 'electron'
import { captureHandlers, eigenesFenster, handlers, istFremderAbsender } from '../src/main/bus'
import { IPC } from '../src/core/ipc-channels'
import { nurBekannteVomHandy, ordnerAendern, ordnerBekannt, projektInfo, projektSpeichern, resetOrdnerCache, zuletztBenutzt } from '../src/main/ordner'
import { registerOrdnerIpc } from '../src/main/ordner-ipc'
import { createSession } from '../src/main/sessions'
import { checkRemoteOrdner } from '../src/main/remote'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w74-handy-')))
const p = (...x: string[]): string => join(root, ...x)
const handy = { sender: null, remote: true } as const
beforeAll(() => { captureHandlers(ipcMain as never); registerOrdnerIpc() })
beforeEach(() => {
  h.dir = p('daten')
  h.settings = null
  rmSync(h.dir, { recursive: true, force: true })
  for (const d of ['daten/sessions', 'app/src', 'ds', 'privat', 'app-2']) mkdirSync(p(d), { recursive: true })
  writeFileSync(p('privat/brief.txt'), 'x\n')
  resetOrdnerCache()
  projektSpeichern({ name: 'app', folders: [{ path: p('app'), access: 'aendern' }, { path: p('ds'), access: 'lesen' }] })
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('Handy: nur Ordner, die Forge schon kennt', () => {
  it('Dateibaum: der eines Chats oder Projekts, nie ein frei genannter Ordner; am PC geht beides', async () => {
    const ruf = async (e: unknown, scope: unknown): Promise<unknown> => handlers.get(IPC.TREE_LIST)!(e as never, { scope, folder: 0, dir: '' })
    const frei = { folders: [{ path: p('privat'), access: 'lesen' }] }
    await expect(ruf(handy, frei)).rejects.toThrow('am PC')
    await expect(ruf(handy, { project: p('privat') })).rejects.toThrow('kennt Forge nicht')
    expect(JSON.stringify(await ruf(handy, { project: p('app') }))).toContain('src')
    expect(JSON.stringify(await ruf({ sender: null }, frei))).toContain('brief.txt')
  })
  it('ein fremder Pfad kommt nicht ueber den Umweg eines unbekannten Projekts in die Liste „zuletzt benutzt“', async () => {
    const a = { where: { project: p('privat') }, action: { op: 'access' as const, path: p('app'), access: 'lesen' as const } }
    checkRemoteOrdner(a, await zuletztBenutzt())
    expect(() => ordnerAendern(a.where, a.action)).toThrow('kennt Forge nicht')
    expect(() => projektSpeichern({ path: p('privat'), name: 'x', folders: [{ path: p('privat'), access: 'aendern' }] })).toThrow('kennt Forge nicht')
    expect((await zuletztBenutzt()).map((x) => x.path)).not.toContain(p('privat'))
    // eine Gruppe links, die nur aus Chats besteht, ist trotzdem ein Projekt
    createSession(p('app-2'), 'auto', 'm', { autoProject: false })
    ordnerAendern({ project: p('app') }, { op: 'access', path: p('ds'), access: 'aendern' })
    expect(projektInfo(p('app')).folders[1]!.access).toBe('aendern')
  })
  it('neuer Chat, Hintergrund-Auftrag und Vorwaermen: Projekt, weiterer Ordner, Ordner eines Chats - sonst „am PC“', () => {
    createSession(p('app-2'), 'auto', 'm')
    for (const x of [p('app'), p('app/src'), p('ds'), p('app-2'), '', undefined]) expect(() => nurBekannteVomHandy(handy, x), String(x)).not.toThrow()
    for (const x of [p('privat'), p('app-3'), p('app/../privat'), root, '/']) expect(() => nurBekannteVomHandy(handy, x), x).toThrow('am PC')
    expect(ordnerBekannt('app')).toBe(false) // kein ganzer Pfad
    expect(() => nurBekannteVomHandy({ sender: {} }, p('privat'))).not.toThrow() // am PC waehlt der Benutzer selbst
  })
})

describe('Kanaele: nur das Forge-Fenster ruft', () => {
  const ich = { getType: () => 'window' }, gast = { getType: () => 'webview' }, bild = { getType: () => 'offscreen' }
  it('Vorschau-Seite, unsichtbare Fenster und eingebettete Rahmen werden abgewiesen', () => {
    expect(istFremderAbsender({ sender: gast })).toBe(true)
    eigenesFenster(ich)
    expect(istFremderAbsender({ sender: ich, senderFrame: { parent: null } })).toBe(false)
    expect(istFremderAbsender({ sender: ich, senderFrame: null })).toBe(false) // Rahmen beim Schliessen schon weg
    expect(istFremderAbsender({ sender: ich, senderFrame: { parent: {} } })).toBe(true)
    expect(istFremderAbsender({ sender: bild })).toBe(true)
    expect(istFremderAbsender(handy)).toBe(false) // Fernzugriff prueft selbst (ALLOWED_CALLS)
  })
  it('der Handler laeuft dann gar nicht erst', () => {
    const ruf = new Map<string, (...a: unknown[]) => unknown>()
    const ipc = { handle: (ch: string, f: (...a: never[]) => unknown) => { ruf.set(ch, f as never) } }
    captureHandlers(ipc)
    let n = 0
    ipc.handle(IPC.RUN_START, (() => { n++; return 'an' }) as never)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(() => ruf.get(IPC.RUN_START)!({ sender: gast }, {})).toThrow('Nicht erlaubt')
    expect(n).toBe(0)
    expect(ruf.get(IPC.RUN_START)!({ sender: ich }, {})).toBe('an')
  })
})
