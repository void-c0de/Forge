// Chats & Projekte: Titel aus dem ersten Prompt sofort, Neues immer oben, Ordner -> Projekt (auch Unterordner,
// Windows ohne Gross/Klein), Rechtsklick-Menue fuer Chats und Projekte. Nur erfundene Testdaten (CLAUDE.md 5a).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => { throw new Error('nicht im Test') }
}))

import { applyAutoTitle, adoptFolder, createSession, deleteProject, getSession, listProjects, listSessions, renameSession, setSessionMeta } from '../src/main/sessions'
import { setPathRulesProvider } from '../src/main/datadir'
import { autoTitle, titleForSend } from '../src/core/title'
import { chatPlace, insideProject, projectRootFor } from '../src/core/project-root'
import { chatPlace as appChatPlace, projectRootFor as appProjectRootFor } from '../mobile/src/lib/project-root'
import { groupAppSessions } from '../mobile/src/lib/sessions'
import { leiste, type LeistenGruppe } from '../src/renderer/src/lib/leiste'
import { getState, setStateForTests, refreshSessions, moveChats, renameProject } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import SessionItem, { contextMenuHandlers, isContextMenuKey } from '../src/renderer/src/components/SessionItem'
import Sidebar from '../src/renderer/src/components/Sidebar'
import { DEFAULT_SETTINGS, type SessionSummary } from '../src/core/types'
import { readFileSync } from 'node:fs'

const ids = (g?: LeistenGruppe): string[] => (g?.chats ?? []).flatMap((c) => [c.item, ...c.zweige].map((i) => i.summary.id))

const NOW = 1_900_000_000_000
const S = (id: string, cwd: string, ago: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: id, cwd, updatedAt: NOW - ago, createdAt: NOW - ago, ...extra })
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ')

describe('1. Titel aus dem ersten Prompt', () => {
  it('Sätze ohne Inhalt („Ich habe ein Problem“) werden übersprungen, der Auftrag wird zum Titel', () => {
    expect(autoTitle('Hallo Forge, ich habe ein Problem. Mein Snake-Spiel stürzt ab, wenn die Schlange die Wand berührt.')).toBe('Snake-Spiel stürzt ab')
    expect(autoTitle('Ich brauche Hilfe. Die Webseite lädt nicht.')).toBe('Webseite lädt nicht')
    expect(autoTitle('Ich hab da mal eine Frage. Wie funktioniert async/await in Rust?')).toBe('Wie async/await in Rust funktioniert')
    expect(autoTitle('Folgendes: der Login klappt nicht mehr seit dem Update')).toBe('Login klappt nicht mehr')
    expect(autoTitle('Ich habe ein Problem: der Export bricht ab')).toBe('Export bricht ab')
    // nur Füllsatz -> kein Titel (zu lesen ist „Neuer Chat“)
    expect(autoTitle('Ich habe eine Frage.')).toBe('Neue Unterhaltung')
  })
  it('„Kannst du mir helfen, …“ und Ordner-Angaben verschwinden', () => {
    expect(autoTitle('Kannst du mir bitte helfen, ein Tetris zu bauen?')).toBe('Tetris bauen')
    expect(autoTitle('Erstelle im Ordner Projekte/beispiel-1 ein Snake Spiel in Python')).toBe('Snake Spiel in Python erstellen')
    // Dateipfade ohne „Ordner“ bleiben (Bug in a.ts)
    expect(autoTitle('Fix den Bug in src/parser.ts, wo die Zahl fehlt')).toBe('Bug in parser.ts beheben')
  })
  it('sofort beim Senden (titleForSend) – und ein umbenannter Titel wird nie überschrieben', () => {
    expect(titleForSend({ title: 'Neue Unterhaltung', messages: [] }, 'Ich brauche Hilfe. Die Webseite lädt nicht.')).toBe('Webseite lädt nicht')
    expect(titleForSend({ title: 'Mein Name', titleManual: true, messages: [] }, 'Baue ein Spiel')).toBeNull()
  })
})

describe('Hauptprozess: Ordner -> Projekt, Titel', () => {
  let base: string
  let test1: string, test2: string
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forge-qol-'))
    h.dir = join(base, 'daten')
    test1 = join(base, 'Projekte', 'beispiel-1')
    test2 = join(base, 'Projekte', 'beispiel-2')
    mkdirSync(join(test1, 'src'), { recursive: true })
    mkdirSync(test2, { recursive: true })
    setPathRulesProvider(() => [])
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('Titel kommt sofort beim Senden in die Liste; umbenannt bleibt', () => {
    const s = createSession(test1, 'auto', 'm')
    expect(applyAutoTitle(s.id, 'Bitte baue ein Tetris in Python')).toBe('Tetris in Python bauen')
    expect(listSessions().find((x) => x.id === s.id)?.title).toBe('Tetris in Python bauen')
    const r = createSession(test1, 'auto', 'm')
    renameSession(r.id, 'Mein eigener Titel')
    expect(applyAutoTitle(r.id, 'Baue ein Spiel')).toBeNull()
    expect(getSession(r.id).title).toBe('Mein eigener Titel')
  })

  it('Unterordner eines Projekts: Chat gehört zum Projekt, kein neues Projekt', () => {
    createSession(test1, 'auto', 'm')
    const sub = createSession(join(test1, 'src'), 'auto', 'm')
    expect(listProjects()).toEqual([test1])
    expect(getSession(sub.id).project).toBe(test1)
    const { gruppen } = leiste({ sessions: listSessions(), runs: [], projects: listProjects() })
    expect(gruppen.map((p) => p.cwd)).toEqual([test1])
    expect(ids(gruppen[0])).toHaveLength(2)
  })

  it('neuer Ordner ohne Projekt: neues Projekt ganz oben', () => {
    createSession(test1, 'auto', 'm')
    createSession(test2, 'auto', 'm')
    expect(listProjects()[0]).toBe(test2)
    expect(leiste({ sessions: listSessions(), runs: [], projects: listProjects() }).gruppen.map((p) => p.cwd)).toEqual([test2, test1])
  })

  it('Einstellung aus: Ordner ohne Projekt bleibt lose unter „Chats“, bekanntes Projekt zählt weiter', () => {
    createSession(test1, 'auto', 'm')
    const loose = createSession(test2, 'auto', 'm', { autoProject: false })
    const inside = createSession(join(test1, 'src'), 'auto', 'm', { autoProject: false })
    expect(listProjects()).toEqual([test1])
    expect(getSession(loose.id).project).toBe('')
    expect(getSession(inside.id).project).toBe(test1)
    const { gruppen } = leiste({ sessions: listSessions(), runs: [], projects: listProjects() })
    expect(ids(gruppen.find((g) => !g.cwd))).toEqual([loose.id])
  })

  it('„Ordner öffnen“ eines Unterordners macht ihn nicht zum eigenen Projekt', () => {
    createSession(test1, 'auto', 'm')
    expect(adoptFolder(join(test1, 'src'))).toBe(test1)
    expect(adoptFolder(test2)).toBe(test2)
    expect(listProjects()).toEqual([test2, test1])
  })

  it('In Projekt verschieben (nur Zuordnung, cwd bleibt) und Projekt löschen nimmt zugeordnete Chats mit', () => {
    createSession(test1, 'auto', 'm')
    const b = createSession(test2, 'auto', 'm')
    const sum = setSessionMeta(b.id, { project: test1 })
    expect(sum.project).toBe(test1)
    expect(getSession(b.id).cwd).toBe(test2)
    expect(setSessionMeta(b.id, { project: null }).project).toBeUndefined()
    setSessionMeta(b.id, { project: test1 })
    const sub = createSession(join(test1, 'src'), 'auto', 'm')
    const r = deleteProject(test1, 'move')
    expect(r.moved).toBe(3)
    expect(getSession(b.id).cwd).toBe(test2) // Arbeitsordner bleibt, steht jetzt lose
    expect(getSession(b.id).project).toBe('')
    expect(getSession(sub.id).project).toBe('')
  })
})

describe('Projekt-Regel (core/project-root.ts)', () => {
  it('Windows ohne Gross/Klein, beliebige Trenner, Unterordner, innerstes Projekt gewinnt', () => {
    const projects = ['c:\\users\\demo\\projekte\\beispiel-1', 'C:\\Users\\Demo\\Projekte']
    expect(projectRootFor('C:\\Users\\DEMO\\Projekte\\Beispiel-1\\src', projects)).toBe('c:\\users\\demo\\projekte\\beispiel-1')
    expect(projectRootFor('C:/Users/demo/Projekte/beispiel-1', projects)).toBe('c:\\users\\demo\\projekte\\beispiel-1')
    expect(projectRootFor('C:\\Users\\demo\\Projekte\\beispiel-2', projects)).toBe('C:\\Users\\Demo\\Projekte')
    expect(projectRootFor('C:\\Users\\demo\\Projekte\\beispiel-10', ['C:\\Users\\demo\\Projekte\\beispiel-1'])).toBeNull() // kein reiner Praefix
    expect(insideProject('/home/a/Proj/x', '/home/a/proj')).toBe(false) // Linux: exakt
    expect(chatPlace({ cwd: 'C:\\x', noFolder: true }, [])).toEqual({ kind: 'chats' })
    expect(chatPlace({ cwd: 'C:\\x', project: '' }, ['C:\\x'])).toEqual({ kind: 'chats' })
    expect(chatPlace({ cwd: 'C:\\x', project: 'C:\\y' }, [])).toEqual({ kind: 'project', cwd: 'C:\\y' })
  })
  it('App-Kopie ist identisch', () => {
    const pc = readFileSync(join(__dirname, '../src/core/project-root.ts'), 'utf8')
    const app = readFileSync(join(__dirname, '../mobile/src/lib/project-root.ts'), 'utf8')
    expect(app).toBe(pc)
    expect(appProjectRootFor('C:\\A\\B', ['c:\\a'])).toBe('c:\\a')
    expect(appChatPlace({ cwd: '/x', project: '' }, [])).toEqual({ kind: 'chats' })
  })
})

describe('2. Neues immer oben', () => {
  it('PC: Chats und Projekte neueste zuerst, angehefteter Chat oben in seinem Projekt', () => {
    const list = [S('alt', 'C:\\p\\alpha', 9000), S('neu', 'C:\\p\\alpha', 10), S('pin', 'C:\\p\\beta', 99999, { pinned: true }), S('b', 'C:\\p\\beta', 5000), S('neuprojekt', 'C:\\p\\gamma', 1)]
    const { gruppen } = leiste({ sessions: list, runs: [], projects: ['C:\\p\\gamma', 'C:\\p\\alpha', 'C:\\p\\beta'] })
    expect(gruppen.map((p) => p.name)).toEqual(['gamma', 'alpha', 'beta'])
    expect(ids(gruppen[1])).toEqual(['neu', 'alt'])
    expect(ids(gruppen[2])).toEqual(['pin', 'b'])
  })
  it('PC: gerade angelegtes, noch leeres Projekt (vorn in der Liste) steht ganz oben; eigener Name', () => {
    const l = leiste({ sessions: [S('a', 'C:\\p\\alpha', 10)], runs: [], projects: ['C:\\p\\frisch', 'C:\\p\\alpha'], names: { 'c:\\p\\frisch': 'Mein Projekt' } })
    expect(l.gruppen.map((p) => p.name)).toEqual(['Mein Projekt', 'alpha'])
  })
  it('App: Gruppen nach neuestem Chat, Unterordner beim Projekt', () => {
    const list = [S('a', 'C:\\p\\alpha', 9000), S('sub', 'C:\\p\\beta\\src', 5), S('b', 'C:\\p\\beta', 8000), S('lose', 'C:\\p\\x', 1, { project: '' })]
    const { groups } = groupAppSessions(list, '', ['C:\\p\\alpha', 'C:\\p\\beta'])
    expect(groups.map((g) => g.title)).toEqual(['Ohne Projekt', 'beta', 'alpha'])
    expect(groups[1].items.map((s) => s.id)).toEqual(['sub', 'b'])
  })
})

describe('4. Rechtsklick-Menü (Chats und Projekte)', () => {
  const api = getApi()
  beforeEach(async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } })
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, activeRunId: null, toasts: [], projects: await api.projects.list(), sessions: await api.sessions.list() })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('Rechtsklick und Shift+F10/Kontextmenü-Taste öffnen, andere Tasten nicht', () => {
    const opened: boolean[] = []
    const ev = (o: Partial<{ key: string; shiftKey: boolean }> = {}): { key: string; shiftKey: boolean; preventDefault: () => void; stopPropagation: () => void; target: unknown; currentTarget: unknown; prevented: boolean } => {
      const el = {}
      const e = { key: '', shiftKey: false, target: el, currentTarget: el, prevented: false, preventDefault: () => { e.prevented = true }, stopPropagation: () => undefined, ...o }
      return e
    }
    const hd = contextMenuHandlers((k) => opened.push(k))
    const right = ev()
    hd.onContextMenu(right)
    expect(right.prevented).toBe(true)
    expect(hd.onKeyDown(ev({ key: 'F10', shiftKey: true }))).toBe(true)
    expect(hd.onKeyDown(ev({ key: 'ContextMenu' }))).toBe(true)
    expect(hd.onKeyDown(ev({ key: 'F10' }))).toBe(false)
    expect(hd.onKeyDown(ev({ key: 'Escape' }))).toBe(false)
    expect(opened).toEqual([false, true, true])
    expect(isContextMenuKey({ key: 'Enter', shiftKey: true })).toBe(false)
  })

  it('Chat-Menü: Umbenennen, Verschieben, Anheften, Exportieren, Weiteres, Löschen', () => {
    const item = { summary: S('c1', 'C:\\p\\alpha', 5, { title: 'Erfunden' }), status: null, isFork: false }
    const t = text(renderToStaticMarkup(<SessionItem item={item} active={false} initialMode="menu" />))
    for (const w of ['Umbenennen', 'Verschieben nach', 'Oben anheften', 'Exportieren', 'Weiteres', 'Löschen']) expect(t).toContain(w)
    expect(renderToStaticMarkup(<SessionItem item={item} active={false} initialMode="rename" />)).toContain('aria-label="Name des Chats"')
  })

  it('Projekt-Menü: Neuer Chat hier, Im Explorer zeigen, Umbenennen, Projekt löschen', () => {
    const cwd = getState().projects[0]
    const t = text(renderToStaticMarkup(<Sidebar initialProjMenu={cwd} />))
    for (const w of ['Neuer Chat hier', 'Umbenennen', 'Im Explorer zeigen', 'Projekt löschen']) expect(t).toContain(w)
  })

  it('Aktionen: Projekt umbenennen (Anzeigename) und Chat verschieben wirken', async () => {
    const cwd = getState().projects[0]
    await renameProject(cwd, 'Erfundenes Projekt')
    expect(getState().settings.ui.projectNames).toEqual({ [cwd]: 'Erfundenes Projekt' })
    const c = await api.sessions.create({ cwd: 'C:\\Erfunden\\woanders', mode: 'auto' })
    await refreshSessions()
    await moveChats([c.id], cwd)
    const s = getState()
    expect(s.sessions.find((x) => x.id === c.id)?.project).toBe(cwd)
    const { gruppen } = leiste({ sessions: s.sessions, runs: [], projects: s.projects, names: s.settings.ui.projectNames })
    expect(ids(gruppen.find((p) => p.name === 'Erfundenes Projekt'))).toContain(c.id)
    await renameProject(cwd, '')
    expect(getState().settings.ui.projectNames).toEqual({})
  })

  it('refreshSessions zieht den Titel des offenen Chats nach (Titel kam vom anderen Gerät)', async () => {
    const c = await api.sessions.create({ cwd: '', mode: 'auto' })
    setStateForTests({ session: await api.sessions.get(c.id) })
    await api.sessions.setMeta({ sessionId: c.id, meta: { title: 'Vom Handy' } })
    await refreshSessions()
    expect(getState().session?.title).toBe('Vom Handy')
  })
})
