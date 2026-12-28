// Welle 74, Teil "Ordner": Projekte mit mehreren Ordnern speichern (alte Projekte ohne Umstellung), Ordner aendern, Rueckgaengig,
// Sicherungen in weiteren Ordnern, Dateibaum und Datei-Ansicht. Nur erfundene Daten in einem Wegwerf-Ordner.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', settings: null as unknown }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  return { loadSettings: () => structuredClone(h.settings ?? DEFAULT_SETTINGS), saveSettings: (s: unknown) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
import { createSession, getSession, listProjects, saveSession } from '../src/main/sessions'
import { chatOrdner, ordnerAendern, ordnerPruefen, projektInfo, projektSpeichern, projektVergessen, resetOrdnerCache, satzFuer, zuletztBenutzt } from '../src/main/ordner'
import { BackupStore } from '../src/main/backups'
import { BaumWaechter, TREE_PAGE, dateiAnsicht, treeList, treeSearch } from '../src/main/dateibaum'
import { suggestInFolders } from '../src/main/fork'
import type { TreeChange } from '../src/core/ordner-types'

const roots: string[] = []
let root = ''
const p = (...x: string[]): string => join(root, ...x)
const datei = (rel: string, text = 'x\n'): void => { mkdirSync(join(p(rel), '..'), { recursive: true }); writeFileSync(p(rel), text) }
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w74-daten-')))
  roots.push(root)
  h.dir = p('daten')
  for (const d of ['daten', 'app/src', 'ds', 'server']) mkdirSync(p(d), { recursive: true })
  h.settings = null
  resetOrdnerCache()
})
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }) })

describe('Projekte mit mehreren Ordnern', () => {
  it('alte Projekte (nur projects.json) sind Projekte mit einem Ordner - ohne dass etwas umgeschrieben wird', () => {
    writeFileSync(p('daten/projects.json'), JSON.stringify([p('app'), p('ds')]))
    expect(projektInfo(p('app'))).toEqual({ path: p('app'), name: 'app', folders: [{ name: 'app', path: p('app'), access: 'aendern', main: true }] })
    expect(existsSync(p('daten/projekt-ordner.json'))).toBe(false)
  })
  it('anlegen mit Name und neuem Ordner, verwalten, vergessen - projects.json bleibt eine Liste von Pfaden', () => {
    const neu = projektSpeichern({ name: 'Wetter', folders: [{ path: p('neu-app'), access: 'lesen', create: true }, { path: p('ds'), access: 'lesen' }] })
    expect(existsSync(p('neu-app'))).toBe(true)
    expect(neu.folders.map((f) => f.access)).toEqual(['aendern', 'lesen'])
    expect(listProjects()).toEqual([p('neu-app')])
    projektSpeichern({ path: p('neu-app'), name: 'Wetter 2', folders: [{ path: p('neu-app'), access: 'aendern' }, { path: p('ds'), access: 'aendern' }] })
    expect(projektInfo(p('neu-app'))).toMatchObject({ name: 'Wetter 2', folders: [{ name: 'neu-app' }, { name: 'ds', access: 'aendern' }] })
    projektVergessen(p('neu-app'))
    expect(projektInfo(p('neu-app')).folders).toHaveLength(1)
  })
  it('lehnt ab: Datenordner, ganze Laufwerke, fehlende Ordner, doppelter Hauptordner, leerer Name', () => {
    expect(() => projektSpeichern({ name: 'x', folders: [{ path: h.dir, access: 'aendern' }] })).toThrow(/Datenordner/)
    expect(() => projektSpeichern({ name: 'x', folders: [{ path: '/', access: 'aendern' }] })).toThrow(/Laufwerk/)
    expect(() => projektSpeichern({ name: 'x', folders: [{ path: p('fehlt'), access: 'aendern' }] })).toThrow(/gibt es nicht/)
    expect(() => projektSpeichern({ name: ' ', folders: [{ path: p('app'), access: 'aendern' }] })).toThrow(/Namen/)
    projektSpeichern({ name: 'a', folders: [{ path: p('app'), access: 'aendern' }] })
    expect(() => projektSpeichern({ name: 'b', folders: [{ path: p('app'), access: 'aendern' }] })).toThrow(/schon der Hauptordner/)
    symlinkSync(h.dir, p('harmlos'))
    expect(ordnerPruefen([p('harmlos'), p('ds'), 'ds'])).toMatchObject([{ ok: false }, { ok: true, name: 'ds' }, { ok: false }])
  })
  it('Chat im Projekt hat dessen Ordner; hinzufuegen, Recht, herausnehmen und Rueckgaengig; der Arbeitsordner bleibt', () => {
    const s = createSession(p('app'), 'auto', 'm')
    const a = ordnerAendern({ sessionId: s.id }, { op: 'add', folders: [{ path: p('ds') }, { path: p('app') }] })
    expect(a.added).toEqual([p('ds')])
    expect(chatOrdner(getSession(s.id))).toMatchObject({ project: p('app'), folders: [{ name: 'app', main: true }, { name: 'ds', access: 'lesen' }] })
    ordnerAendern({ sessionId: s.id }, { op: 'access', path: p('ds'), access: 'aendern' })
    expect(projektInfo(p('app')).folders[1]!.access).toBe('aendern')
    const weg = ordnerAendern({ project: p('app') }, { op: 'remove', path: p('ds') })
    expect(chatOrdner(getSession(s.id)).folders).toHaveLength(1)
    ordnerAendern({ project: p('app') }, { op: 'set', folders: weg.before })
    expect(chatOrdner(getSession(s.id)).folders[1]).toMatchObject({ name: 'ds', access: 'aendern' })
    expect(() => ordnerAendern({ project: p('app') }, { op: 'remove', path: p('app') })).toThrow(/Hauptordner/)
  })
  it('neuer Hauptordner: neue Chats bauen dort, der begonnene Chat bleibt beim Projekt und in seinem Ordner', () => {
    const s = createSession(p('app'), 'auto', 'm')
    saveSession({ ...getSession(s.id), messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    ordnerAendern({ project: p('app') }, { op: 'add', folders: [{ path: p('server') }] })
    ordnerAendern({ project: p('app') }, { op: 'main', path: p('server') })
    expect(listProjects()).toEqual([p('server')])
    const c = chatOrdner(getSession(s.id))
    expect(c.project).toBe(p('server'))
    expect(c.folders.map((f) => [f.name, f.access, !!f.main])).toEqual([['app', 'aendern', true], ['server', 'aendern', false]])
  })
  it('Chat ohne Projekt: eigene Ordner; der erste richtige Ordner darf geaendert werden, das Projekt der Nachbarn bleibt unberuehrt', () => {
    const s = createSession('', 'auto', 'm')
    ordnerAendern({ sessionId: s.id }, { op: 'add', folders: [{ path: p('app') }, { path: p('ds') }] })
    expect(chatOrdner(getSession(s.id))).toMatchObject({ project: null, folders: [{ main: true }, { name: 'app', access: 'aendern' }, { name: 'ds', access: 'lesen' }] })
    const l = createSession(p('app'), 'auto', 'm', { loose: true, folders: [{ path: p('ds'), access: 'lesen' }] })
    expect(chatOrdner(getSession(l.id))).toMatchObject({ project: null, folders: [{ path: p('app') }, { path: p('ds') }] })
    expect(listProjects()).toEqual([])
  })
  it('zuletzt benutzt: ohne Doppelte, ohne Gesperrte, ohne Verschwundene', async () => {
    projektSpeichern({ name: 'a', folders: [{ path: p('app'), access: 'aendern' }, { path: p('ds'), access: 'lesen' }] })
    createSession(p('server'), 'auto', 'm')
    rmSync(p('ds'), { recursive: true })
    expect((await zuletztBenutzt()).map((x) => x.name).sort()).toEqual(['app', 'server'])
  })
})

describe('Sicherungen in weiteren Ordnern', () => {
  it('sichert, zeigt und setzt zurueck - nur solange der Ordner dazugehoert und geaendert werden darf', () => {
    const s = createSession(p('app'), 'auto', 'm')
    ordnerAendern({ sessionId: s.id }, { op: 'add', folders: [{ path: p('ds'), access: 'aendern' }] })
    datei('ds/a.css', 'alt\n')
    const b = new BackupStore(() => p('backups'), () => ({ sessionId: s.id, cwd: p('app') }), undefined, (id, cwd) => satzFuer(id, cwd))
    b.before('r1', p('ds/a.css'))
    b.before('r1', p('ds/neu.css'))
    b.before('r1', p('server/x.ts')) // gehoert nicht dazu
    datei('ds/a.css', 'neu\n'); datei('ds/neu.css'); datei('server/x.ts')
    expect(b.getRunChanges('r1').changes.map((c) => c.path)).toEqual(['ds/a.css', 'ds/neu.css'])
    ordnerAendern({ sessionId: s.id }, { op: 'access', path: p('ds'), access: 'lesen' })
    expect(() => b.undo('r1')).toThrow(/nichts ändern|aus dem Projekt/)
    expect(readFileSync(p('ds/a.css'), 'utf8')).toBe('neu\n')
    ordnerAendern({ sessionId: s.id }, { op: 'access', path: p('ds'), access: 'aendern' })
    expect(b.undo('r1').undone).toBe(true)
    expect(readFileSync(p('ds/a.css'), 'utf8')).toBe('alt\n')
    expect(existsSync(p('ds/neu.css'))).toBe(false)
  })
})

describe('Dateibaum und Datei-Ansicht', () => {
  const satz = (): ReturnType<typeof satzFuer> => satzFuer(null, p('app'), { chat: { cwd: p('app'), project: '', folders: [{ path: p('ds'), access: 'lesen' }] } })
  it('liest eine Ebene, laesst Ignoriertes und Verknuepfungen weg, Ordner zuerst', async () => {
    datei('app/.gitignore', 'geheim\n*.log\n'); datei('app/b.ts'); datei('app/a10.ts'); datei('app/a2.ts'); datei('app/x.log'); datei('app/geheim/y'); datei('app/node_modules/z/i.js'); datei('app/src/.gitignore', 'nur-hier.txt\n'); datei('app/src/nur-hier.txt'); datei('app/src/k.ts')
    symlinkSync(p('server'), p('app/link'))
    expect((await treeList(satz(), { folder: 0, dir: '' })).entries.map((e) => e.name)).toEqual(['src', '.gitignore', 'a2.ts', 'a10.ts', 'b.ts'])
    expect((await treeList(satz(), { folder: 0, dir: 'src' })).entries.map((e) => e.name)).toEqual(['.gitignore', 'k.ts'])
    await expect(treeList(satz(), { folder: 0, dir: '../ds' })).rejects.toThrow()
    expect(await treeList(satz(), { folder: 1, dir: 'fehlt' })).toMatchObject({ missing: true })
  })
  it('grosser Ordner: seitenweise und schnell', async () => {
    mkdirSync(p('app/viele'))
    for (let i = 0; i < 10_000; i++) writeFileSync(p(`app/viele/d${i}.txt`), '')
    const t = Date.now()
    const a = await treeList(satz(), { folder: 0, dir: 'viele' })
    expect(a.entries).toHaveLength(TREE_PAGE)
    expect(a.total).toBe(10_000)
    expect((await treeList(satz(), { folder: 0, dir: 'viele', offset: 9_500 })).entries).toHaveLength(500)
    expect(Date.now() - t).toBeLessThan(3000)
    const s = await treeSearch(satz(), 'viele/d')
    expect(s.more).toBe(true)
  })
  it('sucht in allen Ordnern; @-Vorschlaege aus weiteren Ordnern tragen den Namen', async () => {
    datei('app/src/farbe.ts'); datei('ds/farben.css'); datei('ds/tief/unten/x.css')
    expect((await treeSearch(satz(), 'FARB')).hits).toEqual([{ folder: 1, path: 'farben.css' }, { folder: 0, path: 'src/farbe.ts' }])
    expect((await treeSearch(satz(), 'tief/')).hits).toEqual([{ folder: 1, path: 'tief/unten/x.css' }])
    expect(suggestInFolders(satz().list(), 'farb').map((x) => x.path)).toEqual(['src/farbe.ts', 'ds/farben.css'])
  })
  it('Ansicht: Text, Bild, Binaer, gross, weg, draussen', async () => {
    datei('app/a.ts', 'eins\r\nzwei\r\n'); datei('ds/t.css', 'x'); writeFileSync(p('app/b.bin'), Buffer.from([1, 0, 2])); writeFileSync(p('app/c.png'), Buffer.from('89504e47', 'hex')); datei('app/gross.txt', 'zeile\n'.repeat(400_000))
    expect(await dateiAnsicht(satz(), 'a.ts')).toMatchObject({ kind: 'text', text: 'eins\nzwei\n', language: 'typescript', path: 'a.ts' })
    expect(await dateiAnsicht(satz(), 'ds/t.css')).toMatchObject({ kind: 'text', path: 'ds/t.css' })
    expect(await dateiAnsicht(satz(), 'b.bin')).toMatchObject({ kind: 'binaer' })
    expect((await dateiAnsicht(satz(), 'c.png')).dataUrl).toMatch(/^data:image\/png;base64,/)
    const g = await dateiAnsicht(satz(), 'gross.txt')
    expect(g.cut).toBe(true)
    expect(g.text!.endsWith('zeile\n')).toBe(true)
    expect(await dateiAnsicht(satz(), 'weg.ts')).toMatchObject({ kind: 'weg' })
    expect(await dateiAnsicht(satz(), '../server/x')).toMatchObject({ kind: 'nein' })
  })
  it('Waechter: meldet nur sichtbare Ordner und die offene Datei, gebuendelt, und hoert auf', async () => {
    datei('app/src/a.ts')
    const got: TreeChange[] = []
    const w = new BaumWaechter((e) => got.push(e), false, 40)
    w.set(satz(), { dirs: [{ folder: 0, dir: '' }], file: 'src/a.ts' })
    expect(w.size).toBe(2)
    await new Promise((r) => setTimeout(r, 30))
    datei('app/neu1.ts'); datei('app/neu2.ts'); datei('app/src/b.ts')
    datei('app/src/a.ts', 'neu')
    await vi.waitFor(() => expect(got.some((e) => e.file)).toBe(true), 2000)
    expect(got.flatMap((e) => e.dirs).every((d) => d.dir === '')).toBe(true)
    expect(got.length).toBeLessThan(4)
    w.stop()
    expect(w.size).toBe(0)
  })
})
