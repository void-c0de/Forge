// Neue Unterhaltung wie Claude Desktop: "Neu" = Entwurf ohne Sitzung, erstes Senden legt die Sitzung im gewaehlten Ordner an,
// "Kein Ordner" = neutraler Arbeitsordner, Projekt-Reihenfolge per Ziehen, Chip-Leiste ueber dem Eingabefeld.
// Nur erfundene Testdaten: Store gegen die Mock-API, Main-Sitzungen gegen einen Temp-Ordner.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))

// Renderer-API: Mock-API statt window.forge (Ordner-Dialog liefert einen erfundenen Pfad)
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  api.projects.pick = async () => 'C:\\Test\\gewaehlt'
  return { getApi: () => api, isMock: () => true }
})
// Main-Einstellungen ohne Electron: Datenordner = Testordner
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => { throw new Error('nicht im Test') }
}))

import { getState, setStateForTests, newSession, send, setDraftCwd, pickProject, setPinnedProjects, abortRun } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { moveProject } from '../src/renderer/src/lib/history'
import { leiste } from '../src/renderer/src/lib/leiste'
import Projektleiste from '../src/renderer/src/components/ordner/Projektleiste'
import { createSession, listSessions, listProjects } from '../src/main/sessions'
import { SettingsSchema, DEFAULT_SETTINGS, type SessionSummary } from '../src/core/types'

const api = getApi()

async function stopRuns(): Promise<void> {
  for (const r of await api.runs.list()) if (r.status === 'running' || r.status === 'queued') await api.runs.abort(r.runId)
  if (getState().activeRunId) await abortRun()
  setStateForTests({ activeRunId: null })
}

describe('Neue Unterhaltung: Entwurf statt sofortiger Sitzung', () => {
  beforeEach(async () => {
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, activeRunId: null, projects: await api.projects.list(), sessions: await api.sessions.list() })
  })
  afterEach(stopRuns)

  it('"Neu" legt keine Sitzung an und gehoert zu keinem Projekt; mit Ordner entsteht er in dessen Projekt', async () => {
    const before = (await api.sessions.list()).length
    setStateForTests({ session: (await api.sessions.get((await api.sessions.list())[0].id)), draftCwd: 'C:\\Alt' })
    await newSession()
    expect(getState().session).toBeNull()
    expect(getState().draftCwd).toBeNull()
    await newSession(getState().projects[0])
    expect(getState().draftCwd).toBe(getState().projects[0])
    expect((await api.sessions.list()).length).toBe(before)
  })

  it('erstes Senden legt die Sitzung im gewaehlten Ordner an', async () => {
    const cwd = 'C:\\Users\\demo\\Projekte\\forge'
    await newSession(cwd)
    expect(getState().draftCwd).toBe(cwd)
    expect(getState().session).toBeNull()
    await send('Baue eine Funktion add()')
    const s = getState().session
    expect(s).not.toBeNull()
    expect(s!.cwd).toBe(cwd)
    expect(s!.noFolder).toBeUndefined()
    expect(getState().draftCwd).toBeNull()
    expect(getState().sessions.some((x) => x.id === s!.id)).toBe(true)
    expect(getState().projects[0]).toBe(cwd) // zuletzt benutzt zuerst
    expect(s!.messages[0]).toMatchObject({ role: 'user', content: 'Baue eine Funktion add()' })
  })

  it('"Kein Ordner": Sitzung im neutralen Arbeitsordner, Projektliste unveraendert', async () => {
    const projectsBefore = await api.projects.list()
    await newSession(null)
    await send('Kurze Frage')
    const s = getState().session!
    expect(s.noFolder).toBe(true)
    expect(s.cwd).toMatch(/Forge\\workspace\\\d{4}-\d{2}-\d{2}$/)
    expect(await api.projects.list()).toEqual(projectsBefore)
    expect(getState().sessions.find((x) => x.id === s.id)?.noFolder).toBe(true)
  })

  it('Ordner waehlen geht nur im Entwurf; Ordner-Dialog setzt den Entwurfsordner', async () => {
    await newSession()
    setDraftCwd('C:\\Test\\a')
    expect(getState().draftCwd).toBe('C:\\Test\\a')
    setDraftCwd(await pickProject())
    expect(getState().draftCwd).toBe('C:\\Test\\gewaehlt')
    setStateForTests({ session: await api.sessions.get((await api.sessions.list())[0].id), draftCwd: null })
    setDraftCwd('C:\\Test\\b')
    expect(getState().draftCwd).toBeNull() // cwd einer bestehenden Sitzung ist fest
  })

  it('angeheftete Projekte werden in ihrer Reihenfolge gespeichert', async () => {
    await setPinnedProjects(['C:\\b', 'C:\\a'])
    expect(getState().settings.ui.pinnedProjects).toEqual(['C:\\b', 'C:\\a'])
    expect((await api.settings.get()).ui.pinnedProjects).toEqual(['C:\\b', 'C:\\a'])
  })
})

describe('Projektleiste ueber dem Eingabefeld', () => {
  const render = (): string => renderToStaticMarkup(<Projektleiste />)
  it('Entwurf ohne Ordner: „Ohne Projekt“, Ordner waehlen', () => {
    setStateForTests({ session: null, draftCwd: null })
    const html = render()
    expect(html).toContain('Ohne Projekt')
    expect(html).toContain('Ordner wählen')
    expect(html).toContain('aria-label="Ordner hinzufügen"')
    expect(html).toContain('aria-haspopup="menu"')
  })
  it('Entwurf mit Ordner zeigt den Ordnernamen', () => {
    setStateForTests({ session: null, draftCwd: 'C:\\Projekte\\rechner' })
    expect(render()).toContain('C:\\Projekte\\rechner')
  })
  it('laufender Chat: keine Leiste, das Projekt steht im Kopf', () => {
    setStateForTests({ session: { id: 's', title: 't', cwd: 'C:\\Projekte\\spiel', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null }, draftCwd: null })
    expect(render()).toBe('')
  })
})

describe('Seitenleiste: Reihenfolge der Projekte und Chats ohne Ordner', () => {
  const NOW = 1_800_000_000_000
  const S = (id: string, cwd: string, ago: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: id, cwd, updatedAt: NOW - ago, ...extra })
  const sessions = [S('a', 'C:\\p\\alpha', 5000), S('b', 'C:\\p\\beta', 1000), S('g', 'C:\\p\\gamma', 3000), S('n', 'C:\\ws\\2026-10-09', 10, { noFolder: true })]

  it('zuletzt benutzt zuerst; Chats ohne Projekt sind ein Block wie jeder andere, nicht fest unten', () => {
    const l = leiste({ sessions, runs: [] })
    expect(l.gruppen.map((g) => g.name)).toEqual(['Ohne Projekt', 'beta', 'gamma', 'alpha'])
    expect(l.gruppen[0]!.chats.map((c) => c.item.summary.id)).toEqual(['n'])
  })
  it('angeheftete Projekte zuerst, in ihrer Reihenfolge (Gross/klein egal), danach alle nach ihrem neuesten Chat', () => {
    const l = leiste({ sessions, runs: [], projects: ['C:\\p\\delta'], angeheftet: ['c:\\p\\alpha', 'C:\\P\\Delta'] })
    expect(l.gruppen.map((g) => [g.name, g.angeheftet])).toEqual([['alpha', true], ['delta', true], ['Ohne Projekt', false], ['beta', false], ['gamma', false]])
  })
  it('Ziehen heftet an: vor / hinter ein angeheftetes, sonst hinter alle angehefteten', () => {
    const pins = ['A', 'B', 'C', 'D']
    expect(moveProject(pins, 'D', 'B')).toEqual(['A', 'D', 'B', 'C'])
    expect(moveProject(pins, 'A', 'C', true)).toEqual(['B', 'C', 'A', 'D'])
    expect(moveProject(pins, 'B', 'B')).toEqual(pins)
    expect(moveProject(pins, 'neu', 'B')).toEqual(['A', 'neu', 'B', 'C', 'D'])
    expect(moveProject(pins, 'neu', 'nicht angeheftet')).toEqual([...pins, 'neu'])
    expect(moveProject([], 'neu', 'irgendwo')).toEqual(['neu'])
  })
  it('SettingsSchema: nichts angeheftet als Standard; die alte feste Reihenfolge faellt beim Update weg', () => {
    const ui = SettingsSchema.parse({ ui: { sidebarCollapsed: true, projectOrder: ['C:\\alt'] } }).ui
    expect(ui.pinnedProjects).toEqual([])
    expect(ui).not.toHaveProperty('projectOrder')
  })
})

describe('Main: SESSION_CREATE mit leerem Ordner', () => {
  let base: string
  beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'forge-draft-')); h.dir = join(base, 'daten') })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('legt workspace/<Datum> an, markiert noFolder und nimmt den Ordner nicht in die Projektliste', () => {
    const s = createSession('', 'auto', 'Qwen3.8-27B-lokal')
    expect(s.noFolder).toBe(true)
    expect(s.cwd.startsWith(join(h.dir, 'workspace'))).toBe(true)
    expect(s.cwd).toMatch(/\d{4}-\d{2}-\d{2}$/)
    expect(existsSync(s.cwd)).toBe(true)
    expect(listProjects()).toEqual([])
    expect(listSessions()[0]).toMatchObject({ id: s.id, noFolder: true })
  })
  it('mit Ordner wie bisher: Projekt wird gemerkt, kein noFolder', () => {
    const proj = join(base, 'projekt')
    mkdirSync(proj)
    const s = createSession(proj, 'auto', 'm')
    expect(s.noFolder).toBeUndefined()
    expect(listProjects()).toEqual([proj])
  })
})
