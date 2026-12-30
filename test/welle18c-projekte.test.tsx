// Welle 18c: Projekte loeschen wirkt dauerhaft (auch nach einem Neustart, auch in der App) und gelerntes Wissen ist NIE projekt-
// oder chatabhaengig. Main-Logik gegen einen Temp-Datenordner, Store/Dialog gegen die Mock-API. Nur erfundene Testdaten -
// kein Agent liest echte Chats oder echtes Wissen (CLAUDE.md 5a).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))

// Renderer-API: Mock-API statt window.forge
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
// Main-Einstellungen ohne Electron: Datenordner = Testordner
vi.mock('../src/main/settings', () => ({
  dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
  writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) },
  loadSettings: () => { throw new Error('nicht im Test') }
}))

import { createSession, deleteProject, deleteSession, forgetProject, getSession, listProjects, listSessions, rememberProject, saveSession, setSessionMeta } from '../src/main/sessions'
import { setPathRulesProvider } from '../src/main/datadir'
import { MemoryStore } from '../src/core/memory/store'
import { leiste, type LeistenGruppe } from '../src/renderer/src/lib/leiste'
import { getState, setStateForTests, deleteProject as storeDeleteProject, projectChats } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { ProjectDeleteBox, KNOWLEDGE_STAYS } from '../src/renderer/src/components/ProjectDeleteDialog'
import { DEFAULT_SETTINGS, type SessionMeta } from '../src/core/types'

const zeilen = (g?: LeistenGruppe): string[] => (g?.chats ?? []).flatMap((c) => [c.item, ...c.zweige].map((i) => i.summary.id))

const noop = (): void => undefined
const onWin = process.platform === 'win32'

/** sha256 je Datei unter den genannten Eintraegen (Ordner rekursiv) - "Byte fuer Byte unveraendert". */
function snapshot(root: string, entries: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string): void => {
    const abs = join(root, rel)
    if (!existsSync(abs)) { out[rel] = '(fehlt)'; return }
    if (statSync(abs).isDirectory()) { for (const f of readdirSync(abs).sort()) walk(join(rel, f)); return }
    out[rel] = createHash('sha256').update(readFileSync(abs)).digest('hex')
  }
  for (const e of entries) walk(e)
  return out
}
/** Alles, was gelerntes Wissen ist (Datenordner): Gedaechtnis, Wissensquellen-Indizes, gelernte Dateien, globale FORGE.md, Skills. */
const KNOWLEDGE = ['memory', 'knowledge', 'learned-files.json', 'FORGE.md', 'skills']

describe('Main: Projekt löschen (sessions.ts)', () => {
  let base: string
  let alpha: string, beta: string
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forge-18c-'))
    h.dir = join(base, 'daten')
    alpha = join(base, 'alpha')
    beta = join(base, 'beta')
    mkdirSync(alpha)
    mkdirSync(beta)
    setPathRulesProvider(() => [])
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('mitlöschen: Chats des Projekts weg, Projekt aus projects.json (jede Schreibweise) – Seitenleiste ohne Projekt, auch frisch gelesen', () => {
    const a1 = createSession(alpha, 'auto', 'm')
    const a2 = createSession(alpha, 'auto', 'm')
    setSessionMeta(a2.id, { pinned: true }) // angeheftet zaehlt mit
    const b1 = createSession(beta, 'auto', 'm')
    const n1 = createSession('', 'auto', 'm')
    rememberProject(alpha + (onWin ? '\\' : '/')) // zweite Schreibweise (Schluss-Trenner)
    expect(listProjects().length).toBe(3)

    const r = deleteProject(alpha, 'delete')
    expect(r).toEqual({ projects: [beta], deleted: 2, moved: 0 })
    // frisch von der Platte (= nach einem Neustart)
    const ids = listSessions().map((s) => s.id)
    expect(ids).not.toContain(a1.id)
    expect(ids).not.toContain(a2.id)
    expect(ids).toEqual(expect.arrayContaining([b1.id, n1.id]))
    expect(listProjects()).toEqual([beta])
    expect(existsSync(join(h.dir, 'sessions', a1.id + '.json'))).toBe(false)
    // die Seitenleiste leitet Projekte aus Liste UND Chats ab - beides ist weg
    const { gruppen } = leiste({ sessions: listSessions(), runs: [], projects: listProjects() })
    expect(gruppen.map((p) => p.cwd).sort()).toEqual(['', beta])
    expect(zeilen(gruppen.find((g) => !g.cwd))).toEqual([n1.id])
    // der Ordner auf der Festplatte bleibt
    expect(existsSync(alpha)).toBe(true)
  })

  it('verschieben: Chats werden „Ohne Projekt“ (Arbeitsordner des Anlagetags) – Verlauf, Titel, Tags, Anheften und Zeitpunkt bleiben', () => {
    const a1 = createSession(alpha, 'auto', 'm')
    const s = getSession(a1.id)
    s.title = 'Erfundener Chat'
    s.tags = ['erfunden']
    s.createdAt = new Date(2026, 0, 5, 10, 0).getTime()
    s.messages = [{ role: 'user', content: 'Erfundene Frage', createdAt: 1 }, { role: 'assistant', content: 'Erfundene Antwort', createdAt: 2 }]
    saveSession(s)
    setSessionMeta(a1.id, { pinned: true })
    const before = getSession(a1.id)

    const r = deleteProject(alpha, 'move')
    expect(r).toEqual({ projects: [], deleted: 0, moved: 1 })
    const after = getSession(a1.id)
    expect(after.noFolder).toBe(true)
    expect(after.cwd).toBe(join(h.dir, 'workspace', '2026-01-05'))
    expect(existsSync(after.cwd)).toBe(true)
    expect(after.messages).toEqual(before.messages)
    expect({ title: after.title, tags: after.tags, pinned: after.pinned, updatedAt: after.updatedAt, createdAt: after.createdAt })
      .toEqual({ title: before.title, tags: before.tags, pinned: before.pinned, updatedAt: before.updatedAt, createdAt: before.createdAt })
    // Seitenleiste: kein Projekt mehr, der Chat steht (wenn nicht angeheftet) unter "Chats"
    setSessionMeta(a1.id, { pinned: false })
    const { gruppen } = leiste({ sessions: listSessions(), runs: [], projects: listProjects() })
    expect(gruppen.map((g) => g.cwd)).toEqual([''])
    expect(zeilen(gruppen[0])).toEqual([a1.id])
  })

  it('läuft (oder wartet) ein Auftrag in einem Chat des Projekts, ändert sich nichts', () => {
    const a1 = createSession(alpha, 'auto', 'm')
    createSession(alpha, 'auto', 'm')
    expect(() => deleteProject(alpha, 'delete', { isBusy: (id) => id === a1.id })).toThrow(/läuft gerade ein Auftrag/)
    expect(listSessions().filter((s) => s.cwd === alpha)).toHaveLength(2)
    expect(listProjects()).toEqual([alpha])
  })

  it.skipIf(onWin || process.platform === 'darwin')('Linux: anderer Ordner mit anderer Groß-/Kleinschreibung bleibt unberührt', () => {
    const upper = join(base, 'Alpha')
    mkdirSync(upper)
    createSession(alpha, 'auto', 'm')
    const other = createSession(upper, 'auto', 'm')
    expect(deleteProject(alpha, 'delete').deleted).toBe(1)
    expect(listSessions().map((s) => s.id)).toEqual([other.id])
    expect(listProjects()).toEqual([upper])
  })

  it('Dual-Boot: Projekt und Chats im Pfadstil des anderen Systems werden über die Pfad-Zuordnung mit gelöscht', () => {
    const rule = { windows: 'C:\\Testdaten', linux: '/mnt/testdaten' }
    setPathRulesProvider(() => [rule])
    const foreign = onWin ? '/mnt/testdaten/projekt' : 'C:\\Testdaten\\projekt'
    const local = onWin ? 'C:\\Testdaten\\projekt' : '/mnt/testdaten/projekt'
    mkdirSync(join(h.dir, 'sessions'), { recursive: true })
    writeFileSync(join(h.dir, 'projects.json'), JSON.stringify([foreign, beta]))
    const now = Date.now()
    saveSession({ id: 'erfunden-fremd-1', title: 'Am anderen System angelegt', cwd: foreign, mode: 'auto', model: 'm', createdAt: now, updatedAt: now, messages: [], stats: null })
    expect(listSessions()[0].cwd).toBe(local) // beim Lesen abgebildet
    const r = deleteProject(local, 'delete')
    expect(r.deleted).toBe(1)
    expect(listSessions()).toEqual([])
    expect(JSON.parse(readFileSync(join(h.dir, 'projects.json'), 'utf8'))).toEqual([beta])
    setPathRulesProvider(() => [])
  })

  it('aus der Liste nehmen (alter Kanal project:remove) entfernt jede Schreibweise desselben Ordners', () => {
    rememberProject(alpha)
    rememberProject(alpha + (onWin ? '\\' : '/'))
    rememberProject(beta)
    expect(forgetProject(alpha)).toEqual([beta])
  })
})

describe('Feste Regel: gelerntes Wissen ist nie projekt- oder chatabhängig', () => {
  let base: string
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forge-18c-wissen-'))
    h.dir = join(base, 'daten')
    setPathRulesProvider(() => [])
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('Chat löschen, Projekt löschen (beide Wege), aus der Liste nehmen, Anheften/Archivieren: Wissen bleibt Byte für Byte, Verknüpfungen auch', () => {
    const proj = (n: string): string => { const p = join(base, n); mkdirSync(p); return p }
    const alpha = proj('alpha'), beta = proj('beta'), gamma = proj('gamma')
    // erfundenes Wissen: Gedaechtnis-Punkte (zwei mit Projekt-Verknuepfung), Wissensquellen-Index, gelernte Dateien, globale Regeln, Skill
    const memory = new MemoryStore(() => join(h.dir, 'memory'))
    memory.remember({ title: 'Erfunden: Kisten zittern ohne Sub-Stepping', body: 'Festen Zeitschritt in Teilschritte zerlegen.', tags: ['physik'], project: alpha })
    memory.remember({ title: 'Erfunden: Release-Build vor dem Messen', body: 'Debug verfälscht die Zeiten.', tags: ['build'], project: beta })
    memory.remember({ title: 'Erfunden: allgemeine Regel', body: 'Immer zuerst den Test lesen.', tags: ['regel'], project: null })
    mkdirSync(join(h.dir, 'knowledge', 'k-erfunden'), { recursive: true })
    writeFileSync(join(h.dir, 'knowledge', 'k-erfunden', 'index.json'), JSON.stringify({ files: 2, chunks: [{ file: 'doku.md', text: 'Erfundener Abschnitt' }] }))
    writeFileSync(join(h.dir, 'learned-files.json'), JSON.stringify({ [join(alpha, 'notizen.md')]: { hash: 'erfunden', learnedAt: 1, points: 1 } }))
    writeFileSync(join(h.dir, 'FORGE.md'), '# Globale Regeln (erfunden)\n- Immer Tests laufen lassen.\n')
    mkdirSync(join(h.dir, 'skills', 'erfunden'), { recursive: true })
    writeFileSync(join(h.dir, 'skills', 'erfunden', 'SKILL.md'), '# Erfundener Skill\n')
    // FORGE.md-Lerneintraege im Projektordner selbst
    const projectRules = '# Projekt alpha (erfunden)\n\n## Gelernt\n- Erfundene gelernte Regel\n'
    writeFileSync(join(alpha, 'FORGE.md'), projectRules)
    const chats = [alpha, alpha, beta, beta, gamma, gamma].map((p) => createSession(p, 'auto', 'm'))
    const n1 = createSession('', 'auto', 'm')
    const before = snapshot(h.dir, KNOWLEDGE)
    expect(Object.keys(before).filter((k) => k.startsWith('memory')).length).toBeGreaterThanOrEqual(4) // index.json + 3 Punkte

    deleteSession(chats[4].id) // Chat loeschen
    expect(deleteProject(alpha, 'delete').deleted).toBe(2) // Projekt loeschen, Chats mit
    expect(deleteProject(beta, 'move').moved).toBe(2) // Projekt loeschen, Chats nach "Ohne Projekt"
    forgetProject(gamma) // nur aus der Liste
    setSessionMeta(chats[5].id, { pinned: true, archived: true } as SessionMeta) // Anheften/Archivieren (Metadaten)
    setSessionMeta(n1.id, { tags: ['erfunden'] })
    deleteSession(n1.id)

    expect(snapshot(h.dir, KNOWLEDGE)).toEqual(before)
    expect(readFileSync(join(alpha, 'FORGE.md'), 'utf8')).toBe(projectRules)
    // frisch gelesen: alle Punkte da, die Projekt-Verknuepfung ebenfalls (hoechstens Verknuepfungen duerften wegfallen)
    const points = new MemoryStore(() => join(h.dir, 'memory')).list()
    expect(points.map((p) => p.title).sort()).toEqual(['Erfunden: Kisten zittern ohne Sub-Stepping', 'Erfunden: Release-Build vor dem Messen', 'Erfunden: allgemeine Regel'].sort())
    expect(points.find((p) => p.title.includes('Sub-Stepping'))?.project).toBe(alpha)
  })
})

describe('Oberfläche: Dialog „Projekt löschen“', () => {
  const box = (chatCount: number, chats: 'delete' | 'move' = 'move', busy = false, aufheben = true): string =>
    renderToStaticMarkup(<ProjectDeleteBox cwd={onWin ? 'C:\\Erfunden\\alpha' : '/home/erfunden/alpha'} chatCount={chatCount} chats={chats} aufheben={aufheben} busy={busy} onChats={noop} onConfirm={noop} onCancel={noop} />)
  /** Ist die Option (value) im HTML angewaehlt? */
  const on = (html: string, value: string): boolean => /\bchecked=""/.test(new RegExp(`<input[^>]*value="${value}"[^>]*>`).exec(html)?.[0] ?? '')

  it('fragt nach den Chats: „Nach Ohne Projekt verschieben“ (Standard) oder „Mitlöschen“, mit Hinweis „Gelerntes Wissen bleibt erhalten.“', () => {
    const html = box(3)
    expect(KNOWLEDGE_STAYS).toBe('Gelerntes Wissen bleibt erhalten.')
    expect(html).toContain('Projekt „alpha“ löschen?')
    expect(html).toContain('den 3 Chats dieses Projekts')
    expect(html).toContain('Nach „Ohne Projekt“ verschieben')
    expect(html).toContain('Mitlöschen')
    expect(html).toContain(KNOWLEDGE_STAYS)
    expect(html).toContain('Der Ordner auf der Festplatte bleibt unberührt')
    expect(on(html, 'move')).toBe(true)
    expect(on(html, 'delete')).toBe(false)
    // jedes Feld mit Hilfetext
    expect(html.match(/<label[^>]*title="[^"]+"/g)).toHaveLength(2)
    expect(on(box(1, 'delete'), 'delete')).toBe(true)
    expect(box(1)).toContain('dem Chat dieses Projekts')
  })

  it('Welle 83: „Mitlöschen“ sagt, was wirklich passiert - 30 Tage zurückzuholen oder endgültig weg', () => {
    const an = box(3), aus = box(3, 'move', false, false)
    expect(an).toContain('Noch 30 Tage lang holst du sie unter „Alle Befehle“ mit „Gelöschte Chats zurückholen“ zurück.')
    expect(an).not.toMatch(/endgültig|nicht zurücknehmen|nicht rückgängig/)
    expect(aus).toContain('Die Chats werden endgültig gelöscht, das lässt sich nicht zurücknehmen.')
    expect(aus).not.toContain('30 Tage')
  })

  it('ohne Chats keine Wahl, der Hinweis bleibt; beim Löschen gesperrt', () => {
    const html = box(0)
    expect(html).toContain('Dieses Projekt hat keine Chats.')
    expect(html).not.toContain('type="radio"')
    expect(html).toContain(KNOWLEDGE_STAYS)
    expect(box(2, 'move', true)).toContain('Löscht …')
  })

  // Projektmenü (Klick auf „Projekt löschen“ kommt an, außerhalb schließt): test/w74-bausteine.test.tsx, dort mit echtem DOM
})

describe('Store: Projekt löschen (Mock-API)', () => {
  const api = getApi()
  const P = (n: string): string => `C:\\Test18c\\${n}`
  beforeEach(async () => {
    vi.stubGlobal('document', { documentElement: { style: {} } }) // saveSettings setzt die Schriftgroesse
    setStateForTests({ settings: structuredClone(DEFAULT_SETTINGS), session: null, draftCwd: null, activeRunId: null, toasts: [], projects: await api.projects.list(), sessions: await api.sessions.list() })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('mitlöschen: offene Unterhaltung und Entwurf zu, Reihenfolge bereinigt, Seitenleiste ohne Projekt', async () => {
    const a1 = await api.sessions.create({ cwd: P('loeschen'), mode: 'auto' })
    await api.sessions.setMeta({ sessionId: a1.id, meta: { title: 'Erfunden' } }) // sonst waere der naechste derselbe leere neue Chat
    await api.sessions.create({ cwd: P('loeschen'), mode: 'auto' })
    const keep = await api.sessions.create({ cwd: P('bleibt'), mode: 'auto' })
    const st = structuredClone(DEFAULT_SETTINGS)
    st.ui.pinnedProjects = [P('loeschen'), P('bleibt')]
    await api.settings.set(st)
    setStateForTests({ settings: st, session: await api.sessions.get(a1.id), draftCwd: 'c:\\test18c\\LOESCHEN', sessions: await api.sessions.list(), projects: await api.projects.list() })
    expect(projectChats(getState().sessions, P('loeschen'))).toHaveLength(2)

    expect(await storeDeleteProject(P('loeschen'), 'delete')).toBe(true)
    const s = getState()
    expect(s.session).toBeNull()
    expect(s.draftCwd).toBeNull()
    expect(s.projects).not.toContain(P('loeschen'))
    expect(s.settings.ui.pinnedProjects).toEqual([P('bleibt')])
    expect(s.sessions.some((x) => x.cwd === P('loeschen'))).toBe(false)
    expect(s.sessions.some((x) => x.id === keep.id)).toBe(true)
    expect(leiste({ sessions: s.sessions, runs: [], projects: s.projects }).gruppen.map((p) => p.cwd)).not.toContain(P('loeschen'))
    expect(s.toasts.at(-1)?.text).toBe('Projekt „loeschen“ gelöscht (2 Chats gelöscht, noch 30 Tage zurückzuholen, Ordner bleibt). Gelerntes Wissen bleibt erhalten.')
  })

  it('verschieben: die offene Unterhaltung bleibt offen und steht jetzt unter „Chats“', async () => {
    const a1 = await api.sessions.create({ cwd: P('verschieben'), mode: 'auto' })
    setStateForTests({ session: await api.sessions.get(a1.id), sessions: await api.sessions.list(), projects: await api.projects.list() })
    expect(await storeDeleteProject(P('verschieben'), 'move')).toBe(true)
    const s = getState()
    expect(s.session?.id).toBe(a1.id)
    expect(s.session?.noFolder).toBe(true)
    expect(s.projects).not.toContain(P('verschieben'))
    const { gruppen } = leiste({ sessions: s.sessions, runs: [], projects: s.projects })
    expect(zeilen(gruppen.find((g) => !g.cwd))).toContain(a1.id)
    expect(gruppen.map((p) => p.cwd)).not.toContain(P('verschieben'))
    expect(s.toasts.at(-1)?.text).toContain('1 Chat nach „Ohne Projekt“ verschoben')
  })

  it('Fehler (z. B. Auftrag läuft): deutliche Meldung, nichts geändert', async () => {
    await api.sessions.create({ cwd: P('busy'), mode: 'auto' })
    setStateForTests({ sessions: await api.sessions.list(), projects: await api.projects.list() })
    const orig = api.projects.delete
    api.projects.delete = async () => { throw new Error('In diesem Projekt läuft gerade ein Auftrag (oder wartet).') }
    try {
      expect(await storeDeleteProject(P('busy'), 'delete')).toBe(false)
    } finally {
      api.projects.delete = orig
    }
    expect(getState().projects).toContain(P('busy'))
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'error', text: 'Projekt löschen fehlgeschlagen: In diesem Projekt läuft gerade ein Auftrag (oder wartet).' })
  })
})
