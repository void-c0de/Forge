// Welle 77: Einstellungen, Projektliste und Ordnerliste gehen nicht mehr stumm verloren, wenn ihre Datei beschaedigt ist oder gerade ein anderes
// Programm sie offen haelt (Virenscanner, Datensicherung). Mit dem echten settings.ts; jeder „Start“ laedt die Module neu.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { ohneFalsches } from '../src/main/sichere-datei'

const h = vi.hoisted(() => ({ dir: '', gesperrt: null as null | string, bis: 0 }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0', on: () => undefined, whenReady: async () => undefined }, powerMonitor: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined }
}))
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>()
  const zu = (p: unknown): void => { if (h.gesperrt && String(p).endsWith(h.gesperrt) && Date.now() < h.bis) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }) }
  return { ...fs, readFileSync: ((p: never, ...a: never[]) => { zu(p); return (fs.readFileSync as (...x: never[]) => unknown)(p, ...a) }) as typeof fs.readFileSync }
})
/** Datei fuer so viele Millisekunden sperren. */
const sperre = (name: string, ms: number): void => { h.gesperrt = name; h.bis = Date.now() + ms }

const alle: string[] = []
const daten = (): string => join(h.dir, 'Forge')
const datei = (n = 'settings.json'): string => join(daten(), n)
const roh = (n?: string): string => { h.gesperrt = null; return readFileSync(datei(n), 'utf8') }
const kaputte = (): string[] => readdirSync(daten()).filter((f) => f.includes('.kaputt-'))
async function start() {
  vi.resetModules()
  const [settings, sicher, sessions, ordner] = await Promise.all([import('../src/main/settings'), import('../src/main/sichere-datei'), import('../src/main/sessions'), import('../src/main/ordner')])
  return { ...settings, ...sicher, sessions, ordner }
}
beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w77-daten-')); alle.push(h.dir); h.gesperrt = null })
afterEach(() => { h.gesperrt = null; vi.useRealTimers() })
afterAll(() => { for (const d of alle) rmSync(d, { recursive: true, force: true }) })

async function eingerichtet(): Promise<void> {
  const f = await start()
  const s = f.loadSettings()
  f.saveSettings({ ...s, model: { ...s.model, baseUrl: 'http://127.0.0.1:9999/v1', model: 'mein-modell' } })
}

describe('Einstellungen', () => {
  it('beim Start kurz gesperrt: Forge wartet und nimmt die echten', async () => {
    await eingerichtet()
    const f = await start()
    sperre('settings.json', 300)
    expect(f.loadSettings().model).toMatchObject({ baseUrl: 'http://127.0.0.1:9999/v1', model: 'mein-modell' })
    expect(f.holeHinweise()).toEqual([])
  })
  it('laenger gesperrt: nichts wird ueberschrieben; sobald sie lesbar ist, gelten die echten', async () => {
    await eingerichtet()
    const vorher = roh()
    const f = await start()
    const wieder = vi.fn()
    f.onEinstellungenWiederDa(wieder)
    sperre('settings.json', f.GEDULD_MS + 700)
    const s = f.loadSettings()
    expect(s.model.model).not.toBe('mein-modell')
    expect(() => f.saveSettings({ ...s, ui: { ...s.ui, zoom: 1.2 } })).toThrow(/anderes Programm/)
    await vi.waitFor(() => expect(wieder).toHaveBeenCalledOnce(), { timeout: 4000 })
    expect(f.loadSettings().model.model).toBe('mein-modell')
    expect(roh()).toBe(vorher)
    f.saveSettings({ ...f.loadSettings(), ui: { ...f.loadSettings().ui, zoom: 1.2 } })
    expect(JSON.parse(roh())).toMatchObject({ model: { model: 'mein-modell' }, ui: { zoom: 1.2 } })
  }, 10_000)
  it('abgeschnitten (Stromausfall): die alte Datei bleibt daneben liegen, und es gibt einen Hinweis mit ihrem Ort', async () => {
    await eingerichtet()
    const kaputt = roh().slice(0, -5)
    writeFileSync(datei(), kaputt)
    const f = await start()
    const s = f.loadSettings()
    f.saveSettings({ ...s, ui: { ...s.ui, zoom: 1.2 } })
    expect(kaputte()).toHaveLength(1)
    expect(readFileSync(datei(kaputte()[0]!), 'utf8')).toBe(kaputt)
    expect(f.holeHinweise()).toEqual([expect.stringContaining(datei(kaputte()[0]!))])
    expect(f.holeHinweise()).toEqual([])
  })
  it('ein falscher Wert kostet nur diesen Wert', async () => {
    await eingerichtet()
    const j = JSON.parse(roh()) as { model: Record<string, unknown> }
    j.model['maxTokens'] = 'viel'
    writeFileSync(datei(), JSON.stringify(j))
    const f = await start()
    const s = f.loadSettings()
    expect(s.model).toMatchObject({ baseUrl: 'http://127.0.0.1:9999/v1', model: 'mein-modell', maxTokens: f.loadSettings().model.maxTokens })
    expect(typeof s.model.maxTokens).toBe('number')
    expect(f.holeHinweise()).toEqual([expect.stringContaining('model.maxTokens')])
    expect(kaputte()).toHaveLength(1)
    // Beim naechsten Start ist alles in Ordnung: kein zweiter Hinweis, keine zweite Kopie
    const g = await start()
    expect(g.loadSettings().model.model).toBe('mein-modell')
    expect(g.holeHinweise()).toEqual([])
    expect(kaputte()).toHaveLength(1)
  })
})

it('ohneFalsches laesst nur weg, was nicht stimmt - auch in Listen und bei fehlenden Pflichtangaben', () => {
  const S = z.object({ a: z.number().default(1), l: z.array(z.object({ id: z.string(), n: z.number().optional() })).default([]), t: z.object({ x: z.string().default('x') }).strict().prefault({}) })
  expect(ohneFalsches(S, { a: 'viel', l: [{ id: 'eins' }, { n: 2 }, 'quatsch', { id: 'zwei', n: 'x' }], t: { x: 'y', fremd: 1 } })).toMatchObject({ wert: { a: 1, l: [{ id: 'eins' }, { id: 'zwei' }], t: { x: 'y' } } })
  expect(ohneFalsches(S, { a: 5, l: 'x' })).toEqual({ wert: { a: 5, l: [], t: { x: 'x' } }, weg: ['l'] })
})

describe('Projektliste', () => {
  it('beschaedigt: zur Seite gelegt und gemeldet statt stumm ersetzt', async () => {
    const f = await start()
    for (const p of ['/p/a', '/p/b', '/p/c']) f.sessions.rememberProject(p)
    const kaputt = roh('projects.json').slice(0, -3)
    writeFileSync(datei('projects.json'), kaputt)
    f.sessions.rememberProject('/p/d')
    expect(f.sessions.listProjects()).toEqual(['/p/d'])
    expect(readFileSync(datei(kaputte()[0]!), 'utf8')).toBe(kaputt)
    expect(f.holeHinweise()).toEqual([expect.stringContaining(datei(kaputte()[0]!))])
  })
  it('gesperrt: nichts geht verloren, die Aenderung wird nachgetragen', async () => {
    const f = await start()
    for (const p of ['/p/a', '/p/b']) f.sessions.rememberProject(p)
    sperre('projects.json', 1500)
    f.sessions.rememberProject('/p/d')
    expect(f.sessions.listProjects()).toEqual(['/p/d', '/p/b', '/p/a'])
    expect(f.sessions.forgetProject('/p/a')).toEqual(['/p/d', '/p/b'])
    await vi.waitFor(() => expect(JSON.parse(readFileSync(datei('projects.json'), 'utf8'))).toEqual(['/p/d', '/p/b']), { timeout: 5000, interval: 100 })
  }, 10_000)
})

it('Liste der weiteren Ordner: gesperrt heisst nicht speichern, statt sie zu leeren', async () => {
  const f = await start()
  const [app, ds, x] = ['app', 'ds', 'x'].map((n) => join(h.dir, n)) as [string, string, string]
  for (const d of [app, ds, x]) mkdirSync(d)
  f.ordner.projektSpeichern({ name: 'App', folders: [{ path: app, access: 'aendern' }, { path: ds, access: 'lesen' }] } as never)
  const vorher = roh('projekt-ordner.json')
  const g = await start()
  sperre('projekt-ordner.json', 60_000)
  expect(() => g.ordner.projektSpeichern({ path: app, name: 'App', folders: [{ path: app, access: 'aendern' }, { path: x, access: 'lesen' }] } as never)).toThrow(/anderes Programm/)
  expect(roh('projekt-ordner.json')).toBe(vorher)
})

it('ein Chat, der sich nicht lesen laesst: ein Hinweis je Start mit dem Ort der Datei', async () => {
  const f = await start()
  const app = join(h.dir, 'app'); mkdirSync(app)
  const s = f.sessions.createSession(app, 'auto', 'sim')
  const gut = f.sessions.createSession(app, 'auto', 'sim')
  const p = datei(`sessions/${s.id}.json`)
  expect(existsSync(p)).toBe(true)
  writeFileSync(p, readFileSync(p, 'utf8').slice(0, -10))
  const g = await start()
  expect(g.sessions.listSessions().map((x) => x.id)).toEqual([gut.id])
  expect(await g.sessions.kaputteChatsHinweis(10)).toContain(p)
  expect(await g.sessions.kaputteChatsHinweis(10)).toBeNull()
  // War sie nur kurz gesperrt, sagt niemand etwas
  const k = await start()
  sperre(`${gut.id}.json`, 60); writeFileSync(p, '{}')
  rmSync(p)
  expect(await k.sessions.kaputteChatsHinweis(120)).toBeNull()
})
