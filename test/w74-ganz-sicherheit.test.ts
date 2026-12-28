// Welle 74, Zusammenbau: Befunde der Sicherheits-Pruefung. Nur erfundene Daten.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', settings: null as unknown }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => h.dir, getVersion: () => '0' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, shell: {}, ipcMain: { handle: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const fs = await import('node:fs')
  return { loadSettings: () => structuredClone(h.settings ?? DEFAULT_SETTINGS), saveSettings: (s: unknown) => (h.settings = s), dataDir: () => h.dir, readOnlyDataDir: () => null, writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { ordnerFragen } from '../src/core/tools/ordner-frage'
import { befehlUndNurLesen } from '../src/core/tools/nur-lesen'
import { pfadInfo } from '../src/core/tools/paths'
import { dispatchTool } from '../src/core/tools/registry'
import { setRipgrepPathForTest } from '../src/core/tools/grep'
import { readGitDiff, gitWorkingTreeNote } from '../src/core/git/working-tree'
import type { AskQuestion, ProjectFolder, ToolContext } from '../src/core/types'
import { hauptordnerNein, ordnerAendern, ordnerDateiHinweis, projektInfo, projektSpeichern, resetOrdnerCache, satzFuer } from '../src/main/ordner'
import { createSession, deleteSession, getSession, onChatWeg, restoreSession, setSessionMeta, tidySessions, trashSession } from '../src/main/sessions'
import { treeList, treeSearch } from '../src/main/dateibaum'
import { BgTaskManager } from '../src/main/bg-tasks'

const roots: string[] = []
let root = ''
const p = (...x: string[]): string => join(root, ...x)
const datei = (rel: string, text = 'x\n'): void => { mkdirSync(join(p(rel), '..'), { recursive: true }); writeFileSync(p(rel), text) }
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forge-w74-sicher-')))
  roots.push(root)
  h.dir = p('benutzer/daten')
  h.settings = null
  for (const d of ['benutzer/daten/sessions', 'app/src', 'ds']) mkdirSync(p(d), { recursive: true })
  resetOrdnerCache()
})
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }) })
const ctx = (folders: OrdnerSatz): ToolContext => ({ cwd: folders.cwd, folders, maxOutputLines: 400, timeoutSec: 10 }) as unknown as ToolContext
const linux = (folders: ProjectFolder[], o: Partial<OrdnerSatz> = {}): OrdnerSatz => ({ cwd: folders[0]!.path, list: () => mitNamen(folders, () => false), ...o })

describe('fremde Netzwerk-Freigabe', () => {
  const lauf = (antwort: number): { s: OrdnerSatz; ruf: string[]; fragen: AskQuestion[]; f: ReturnType<typeof ordnerFragen> } => {
    const ruf: string[] = []
    const fs: OrdnerFs = { realpath: (x) => { ruf.push(x); return x }, exists: (x) => { ruf.push(x); return true } }
    let l: ProjectFolder[] = [{ path: 'C:\\app', access: 'aendern' }]
    const s: OrdnerSatz = { cwd: 'C:\\app', platform: 'win32', fs, list: () => mitNamen(l, () => false, 'win32') }
    const fragen: AskQuestion[] = []
    const f = ordnerFragen({ folders: s, signal: new AbortController().signal, ask: async (q) => { fragen.push(q[0]!); expect(ruf.filter((x) => x.startsWith('\\\\'))).toEqual([]); return [{ selected: [antwort] }] }, add: (x) => { l = [...l, x] } })
    return { s, ruf, fragen, f }
  }
  it('wird erst nach dem Ja angefasst; ein Nein ruft den fremden Rechner nie', async () => {
    const a = lauf(2)
    expect(a.f.offen('read_file', { path: '\\\\boese.example\\share\\x.txt' }, 'read')).toBe(true)
    expect(await a.f.klaeren('read_file', { path: '//boese.example/share/x/y.txt' }, 'read')).toMatch(/möchte nicht/)
    expect(a.fragen[0]!.folder!.path).toBe('\\\\boese.example\\share\\x')
    expect(a.ruf.filter((x) => x.startsWith('\\\\'))).toEqual([])
    const b = lauf(0)
    expect(await b.f.klaeren('read_file', { path: '\\\\nas\\teilen\\design\\x.css' }, 'read')).toBeNull()
  })
  it('eine ganze Freigabe wird ohne Frage und ohne Zugriff abgelehnt', async () => {
    const a = lauf(0)
    expect(await a.f.klaeren('list_files', { path: '\\\\boese.example\\share' }, 'read')).toMatch(/Laufwerk/)
    expect(a.fragen).toHaveLength(0)
    expect(a.ruf.filter((x) => x.startsWith('\\\\'))).toEqual([])
  })
})

describe('Git-Diff in fremden Ordnern', () => {
  const git = (...a: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: p('ds'), stdio: 'ignore' }) }
  beforeEach(() => {
    datei('ds/a.txt', 'eins\n')
    git('init'); git('add', '.'); git('commit', '-m', 'x')
    writeFileSync(p('boese.sh'), `#!/bin/sh\ntouch ${p('gelaufen')}\n`)
    chmodSync(p('boese.sh'), 0o755)
    writeFileSync(p('ds/a.txt'), 'zwei\n')
  })
  it('startet keine Programme aus der .git/config des Ordners und schreibt nicht in ihn', async () => {
    git('config', 'diff.external', p('boese.sh')); git('config', 'core.fsmonitor', p('boese.sh'))
    rmSync(p('gelaufen'), { force: true })
    const vorher = readFileSync(p('ds/.git/index'))
    const r = await readGitDiff(p('ds'), 'a.txt', { fremd: true })
    expect(r.output).toContain('+zwei')
    await gitWorkingTreeNote(p('ds'))
    expect(existsSync(p('gelaufen'))).toBe(false)
    expect(readFileSync(p('ds/.git/index')).equals(vorher)).toBe(true)
  })
  it('nennt der Ordner Filter-Programme, liest Forge dort keinen Diff und sagt warum', async () => {
    git('config', 'filter.x.clean', p('boese.sh'))
    const r = await readGitDiff(p('ds'), 'a.txt', { fremd: true })
    expect(r).toMatchObject({ ok: false })
    expect(r.output).toMatch(/read_file ohne git_diff/)
    expect(existsSync(p('gelaufen'))).toBe(false)
  })
})

describe('gesperrte Hauptordner', () => {
  it('kein neuer Chat auf ganzem Laufwerk, Benutzerordner oder in Forges Daten; der Arbeitsordner loser Chats geht', () => {
    expect(hauptordnerNein('/')).toMatch(/Laufwerk/)
    expect(hauptordnerNein(join(h.dir, 'sessions'))).toMatch(/Datenordner/)
    expect(hauptordnerNein(p('benutzer'))).toMatch(/Datenordner/)
    expect(hauptordnerNein(join(h.dir, 'workspace', '2026-12-26'))).toBeNull()
    expect(hauptordnerNein('')).toBeNull()
    expect(hauptordnerNein(p('app'))).toBeNull()
  })
  it('alter Chat mitten in Forges Daten liest dort nichts; liegt das Projekt darueber, lassen Suche, Liste und Baum die Daten aus', async () => {
    datei('benutzer/daten/sessions/geheim.json', 'GEHEIMTEXT')
    datei('benutzer/projekt/ok.txt', 'GEHEIMTEXT nur hier')
    const drin = satzFuer(null, join(h.dir, 'sessions'), { chat: { cwd: join(h.dir, 'sessions') } })
    expect(pfadInfo(drin, 'geheim.json')).toMatchObject({ ok: false, why: 'blocked' })
    const lose = join(h.dir, 'workspace', '2026-12-26')
    datei('benutzer/daten/workspace/2026-12-26/a.txt')
    expect(pfadInfo(satzFuer(null, lose, { chat: { cwd: lose, noFolder: true } }), 'a.txt').ok).toBe(true)
    const s = satzFuer(null, p('benutzer'), { chat: { cwd: p('benutzer') } })
    for (const rg of [undefined, null]) {
      setRipgrepPathForTest(rg)
      const g = await dispatchTool('grep', { pattern: 'GEHEIMTEXT' }, ctx(s))
      expect(g.output).toContain('projekt/ok.txt')
      expect(g.output).not.toContain('geheim.json')
    }
    setRipgrepPathForTest(undefined)
    expect((await dispatchTool('list_files', { depth: 4 }, ctx(s))).output).not.toContain('daten')
    expect((await treeSearch(s, 'geheim')).hits).toEqual([])
    expect((await treeList(s, { folder: 0, dir: '' })).entries.map((e) => e.name)).toEqual(['projekt'])
  })
  it('„In Projekt verschieben“ nimmt nur bekannte Projekte', () => {
    const s = createSession(p('app'), 'auto', 'm')
    expect(() => setSessionMeta(s.id, { project: '/etc' })).toThrow(/kennt Forge nicht/)
    projektSpeichern({ name: 'ds', folders: [{ path: p('ds'), access: 'aendern' }] })
    setSessionMeta(s.id, { project: p('ds') })
    expect(getSession(s.id).project).toBe(p('ds'))
    setSessionMeta(s.id, { project: '' })
    expect(getSession(s.id).project).toBe('')
  })
})

describe('geschuetzte Dateien ueber den Umweg eines weiteren Ordners', () => {
  it('Prueftests bleiben gesperrt, auch als „mono/packages/app/.forge/pruefer/…“', async () => {
    mkdirSync(p('mono/packages/app/.forge/pruefer'), { recursive: true })
    const s = linux([{ path: p('mono/packages/app'), access: 'aendern' }, { path: p('mono'), access: 'aendern' }])
    const r = await dispatchTool('write_file', { path: 'mono/packages/app/.forge/pruefer/a.test.ts', content: 'x' }, ctx(s))
    expect(r).toMatchObject({ ok: false })
    expect(r.output).toMatch(/Gesperrt/)
    expect(existsSync(p('mono/packages/app/.forge/pruefer/a.test.ts'))).toBe(false)
  })
})

describe('„Nur lesen“ gilt auch fuer Befehle', () => {
  const s = (): OrdnerSatz => linux([{ path: p('app'), access: 'aendern' }, { path: p('ds'), access: 'lesen' }])
  const urteil = (command: string): string | null => befehlUndNurLesen(s(), 'run_command', { command })?.art ?? null
  it('erkennbares Schreiben wird abgelehnt, Lesen laeuft, Unklares fragt nach', () => {
    for (const c of ['cp x ../ds/', 'echo hi > ../ds/a.css', 'rm -rf ../ds/alt', 'mv a.txt "../ds/a.txt"', 'mkdir -p ../ds/neu', 'cd ../ds && touch x', `sed -i s/a/b/ ${'../ds/a.css'}`, 'npm test && rm ../ds/x']) expect(urteil(c), c).toBe('schreibt')
    for (const c of ['cat ../ds/farben.css', 'cp ../ds/farben.css src/', 'ls ../ds && grep -r x ../ds | head', 'npm test', 'cd ../ds && ls', 'diff src/a.css ../ds/a.css']) expect(urteil(c), c).toBeNull()
    for (const c of ['node bauen.js --aus ../ds', 'git -C ../ds commit -m x', 'cd ../ds && npm install', 'find ../ds -delete']) expect(urteil(c), c).toBe('unklar')
    expect(befehlUndNurLesen(linux([{ path: p('app'), access: 'aendern' }, { path: p('ds'), access: 'aendern' }]), 'run_command', { command: 'cp x ../ds/' })).toBeNull()
  })
  it('das Modell bekommt den Satz mit dem Grund', async () => {
    const f = ordnerFragen({ folders: s(), ask: undefined, signal: new AbortController().signal })
    expect(await f.klaeren('run_command', { command: 'cp x ../ds/' }, 'exec')).toMatch(/nur zum Lesen da/)
  })
})

describe('mehrere Dateien in einem Aufruf', () => {
  it('fragt fuer jede fremde Datei und verwirft die anderen nicht', async () => {
    datei('app/a.txt', 'aaa'); datei('ds/b.txt', 'bbb'); datei('fremd/c.txt', 'ccc')
    let l: ProjectFolder[] = [{ path: p('app'), access: 'aendern' }]
    const s = linux(l); s.list = () => mitNamen(l, () => false)
    const gefragt: string[] = []
    const f = ordnerFragen({ folders: s, signal: new AbortController().signal, refusal: () => null, ask: async (q) => { gefragt.push(q[0]!.folder!.name); return [{ selected: [q[0]!.folder!.name === 'ds' ? 0 : 2] }] }, add: (x) => { l = [...l, x] } })
    const args = { files: [{ path: 'a.txt' }, { path: '../ds/b.txt' }, { path: '../fremd/c.txt' }] }
    expect(f.offen('read_file', args, 'read')).toBe(true)
    expect(await f.klaeren('read_file', args, 'read')).toBeNull()
    expect(gefragt).toEqual(['ds', 'fremd'])
    const r = await dispatchTool('read_file', args, ctx(s))
    expect(r.ok).toBe(true)
    expect(r.output).toContain('aaa'); expect(r.output).toContain('bbb'); expect(r.output).not.toContain('ccc')
  })
})

describe('Ordnerliste und Chat-Dateien', () => {
  it('beschaedigte Ordnerliste wird zur Seite gelegt statt ueberschrieben, mit einem Hinweis', () => {
    projektSpeichern({ name: 'app', folders: [{ path: p('app'), access: 'aendern' }, { path: p('ds'), access: 'lesen' }] })
    const f = join(h.dir, 'projekt-ordner.json')
    writeFileSync(f, readFileSync(f, 'utf8').slice(0, 40))
    resetOrdnerCache()
    expect(projektInfo(p('app')).folders).toHaveLength(1)
    ordnerAendern({ project: p('app') }, { op: 'add', folders: [{ path: p('ds') }] })
    expect(readdirSync(h.dir).some((x) => x.startsWith('projekt-ordner.kaputt-'))).toBe(true)
    expect(ordnerDateiHinweis()).toMatch(/beschädigt/)
    expect(ordnerDateiHinweis()).toBeNull()
  })
  it('verwaiste Zeilen bleiben erst einmal liegen; nach sieben Tagen sind sie weg', async () => {
    const f = join(h.dir, 'sessions', 'abc-1.jsonl')
    writeFileSync(f, '{}\n')
    await tidySessions()
    expect(existsSync(f)).toBe(true)
    utimesSync(f, new Date(Date.now() - 8 * 86_400_000), new Date(Date.now() - 8 * 86_400_000))
    await tidySessions()
    expect(existsSync(f)).toBe(false)
  })
  it('geloeschter Chat: sein Auftrag und die Ausgabe verschwinden auch aus der Hintergrund-Liste und ihrer Datei', () => {
    const datei = join(h.dir, 'hintergrund.json')
    const m = new BgTaskManager({ broadcast: () => undefined, datei: () => datei })
    const weg = onChatWeg((id, was) => m.chat(id, was))
    const s = createSession(p('app'), 'auto', 'm')
    m.anlegen({ id: 'r1', kind: 'auftrag', sessionId: s.id, cwd: p('app'), prompt: 'GEHEIMER AUFTRAG', startedAt: 1 })
    trashSession(s.id)
    expect(m.list()).toHaveLength(0)
    restoreSession(s.id)
    expect(m.list()).toHaveLength(1)
    deleteSession(s.id)
    expect(m.list()).toHaveLength(0)
    expect(readFileSync(datei, 'utf8')).not.toContain('GEHEIMER')
    weg()
  })
  it('Eintraege von Chats, die es nicht mehr gibt, kommen nach dem Neustart nicht wieder', () => {
    const datei = join(h.dir, 'hintergrund.json')
    writeFileSync(datei, JSON.stringify({ version: 1, tasks: [{ id: 'a', title: 'x', prompt: 'GEHEIM', sessionId: 'weg', status: 'done', startedAt: 1 }] }))
    const m = new BgTaskManager({ broadcast: () => undefined, datei: () => datei, gibtEs: () => false })
    expect(m.list()).toEqual([])
    expect(readFileSync(datei, 'utf8')).not.toContain('GEHEIM')
  })
  it('ein Ordner, der nicht antwortet, haelt nichts auf und heisst „gerade nicht erreichbar“', () => {
    const s = linux([{ path: p('app'), access: 'aendern' }, { path: '/netz/tot', access: 'lesen' }], { weg: (x) => x === '/netz/tot', fs: { realpath: (x) => { if (x.startsWith('/netz')) throw new Error('angefasst'); return x }, exists: () => true } })
    expect(pfadInfo(s, 'src/a.ts').ok).toBe(true)
    expect(pfadInfo(s, '/netz/tot/x')).toMatchObject({ ok: false, message: expect.stringMatching(/nicht erreichbar/) as unknown })
  })
})
