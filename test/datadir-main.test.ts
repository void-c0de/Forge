// Gemeinsame Daten Windows <-> Linux im Main-Prozess: Sitzungs-cwd, Projektliste, Gedaechtnis-Projekt, gelernte Dateien und
// Wissensquellen werden beim Lesen auf dieses System abgebildet; fehlende Quellen -> "nicht erreichbar" statt geloescht.
// Nur Temp-Ordner und erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/services', () => ({ broadcast: () => undefined, memoryStore: {} }))
vi.mock('../src/main/runs', () => ({ currentModelId: (m?: string) => m ?? '', ensureModelServer: async () => ({ ok: true }), isRunBusy: () => false }))
vi.mock('../src/main/settings', () => ({
  dataDir: () => {
    mkdirSync(h.dir, { recursive: true })
    return h.dir
  },
  writeJsonAtomic: (p: string, d: unknown) => {
    writeFileSync(p + '.tmp', JSON.stringify(d, null, 2), 'utf8')
    renameSync(p + '.tmp', p)
  },
  loadSettings: () => ({ knowledge: { provider: 'local', sources: [], maxResults: 6, chunkChars: 1200, maxFileKb: 512, autoSearch: true }, memory: { learnDir: '', learnOnStart: false, followUrls: false, maxUrlsPerFile: 10, registerAsKnowledge: false } }),
  saveSettings: (s: unknown) => s
}))

import { setPathRulesProvider } from '../src/main/datadir'
import { getSession, listProjects, listSessions, rememberProject, saveSession } from '../src/main/sessions'
import { learnedFiles } from '../src/main/learn'
import { KnowledgeManager } from '../src/main/knowledge'
import { MemoryStore } from '../src/core/memory/store'
import type { Session, Settings } from '../src/core/types'

// Auf Linux bilden wir Windows-Pfade ab, auf Windows umgekehrt - die Tests laufen auf beiden Systemen.
const onWin = process.platform === 'win32'
const RULE = { windows: 'C:\\Testdaten', linux: '/mnt/testdaten' }
const FOREIGN = onWin ? '/mnt/testdaten/projekt' : 'C:\\Testdaten\\projekt'
const LOCAL = onWin ? 'C:\\Testdaten\\projekt' : '/mnt/testdaten/projekt'

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-dd-main-'))
  setPathRulesProvider(() => [RULE])
})
afterEach(() => {
  setPathRulesProvider(null)
  rmSync(h.dir, { recursive: true, force: true })
})

function writeSession(s: Partial<Session> & { id: string }): void {
  mkdirSync(join(h.dir, 'sessions'), { recursive: true })
  const full: Session = { title: 'Test', cwd: '', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null, ...s }
  writeFileSync(join(h.dir, 'sessions', s.id + '.json'), JSON.stringify(full))
}

describe('Sitzungen und Projekte', () => {
  it('Sitzungs-cwd des anderen Systems wird abgebildet, Speichern im eigenen Stil, Rueckweg verlustfrei', () => {
    writeSession({ id: 'aaaa-0001', cwd: FOREIGN })
    expect(listSessions()[0]!.cwd).toBe(LOCAL)
    const s = getSession('aaaa-0001')
    expect(s.cwd).toBe(LOCAL)
    saveSession(s)
    const raw = JSON.parse(readFileSync(join(h.dir, 'sessions', 'aaaa-0001.json'), 'utf8')) as Session
    expect(raw.cwd).toBe(LOCAL)
  })
  it('Pfade ohne Regel bleiben unveraendert', () => {
    writeSession({ id: 'aaaa-0002', cwd: onWin ? '/opt/anders' : 'E:\\anders' })
    expect(getSession('aaaa-0002').cwd).toBe(onWin ? '/opt/anders' : 'E:\\anders')
  })
  it('"Kein Ordner"-Sitzung ohne Regel landet im Arbeitsordner dieses Datenordners', () => {
    writeSession({ id: 'aaaa-0003', noFolder: true, cwd: onWin ? '/home/x/.config/Forge/workspace/2026-10-13' : 'D:\\Fremd\\Forge\\workspace\\2026-10-13' })
    expect(getSession('aaaa-0003').cwd).toBe(join(h.dir, 'workspace', '2026-10-13'))
  })
  it('Projektliste abgebildet und ohne Doppelte', () => {
    writeFileSync(join(h.dir, 'projects.json'), JSON.stringify([FOREIGN, LOCAL, onWin ? 'D:\\x' : '/opt/x']))
    expect(listProjects()).toEqual([LOCAL, onWin ? 'D:\\x' : '/opt/x'])
    rememberProject(LOCAL)
    expect(JSON.parse(readFileSync(join(h.dir, 'projects.json'), 'utf8'))).toEqual([LOCAL, onWin ? 'D:\\x' : '/opt/x'])
  })
})

describe('Gedaechtnis und gelernte Dateien', () => {
  it('Projektfeld der Wissenspunkte wird abgebildet (Inhalt unveraendert)', () => {
    const dir = join(h.dir, 'memory')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, points: [{ id: 'abcd0001', title: 'Testpunkt', body: 'erfunden', tags: [], links: [], project: FOREIGN, createdAt: 1, updatedAt: 1, uses: 0 }] }))
    const store = new MemoryStore(() => dir, (p) => (p === FOREIGN ? LOCAL : p))
    expect(store.list()[0]!.project).toBe(LOCAL)
    expect(store.list()[0]!.body).toBe('erfunden')
    expect(new MemoryStore(() => dir).list()[0]!.project).toBe(FOREIGN) // ohne Abbildung wie bisher
  })
  it('learned-files.json: Schluessel abgebildet', () => {
    writeFileSync(join(h.dir, 'learned-files.json'), JSON.stringify({ files: { [FOREIGN + (onWin ? '/a.md' : '\\a.md')]: { hash: 'h', learnedAt: 1, points: 2 } } }))
    expect(Object.keys(learnedFiles().files)).toEqual([LOCAL + (onWin ? '\\a.md' : '/a.md')])
  })
})

describe('Wissensquellen', () => {
  it('fehlende Quelle: "nicht erreichbar", Index und Eintrag bleiben, kein Neuindizieren beim Start', async () => {
    const present = mkdtempSync(join(tmpdir(), 'forge-dd-quelle-'))
    writeFileSync(join(present, 'a.md'), '# Testdoku\nerfundener Inhalt')
    let settings = {
      knowledge: {
        provider: 'local', maxResults: 6, chunkChars: 1200, maxFileKb: 512, autoSearch: true,
        sources: [
          { id: 'q1', name: 'Da', path: present, enabled: true, exts: [] },
          { id: 'q2', name: 'Weg', path: FOREIGN, enabled: true, exts: [] }
        ]
      }
    } as unknown as Settings
    const km = new KnowledgeManager({ loadSettings: () => settings, saveSettings: (s) => (settings = s), indexDir: () => join(h.dir, 'knowledge'), onChanged: () => undefined })
    await km.reindexAll('q1')
    await km.indexMissing()
    const list = km.list()
    expect(list.find((s) => s.id === 'q1')!.unreachable).toBeUndefined()
    const gone = list.find((s) => s.id === 'q2')!
    expect(gone.unreachable).toBe(true)
    expect(gone.error).toMatch(/nicht erreichbar/)
    expect(settings.knowledge.sources).toHaveLength(2)
    expect((await km.search('Testdoku')).length).toBeGreaterThan(0)
    rmSync(present, { recursive: true, force: true })
  })
})
