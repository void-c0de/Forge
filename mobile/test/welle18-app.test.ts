// Welle 18 (Android-App): Sitzungen anheften und archivieren - Gruppierung (Angeheftet, Projekte, Archiv ganz unten),
// Archivieren ueber session:set-meta (auch zurueck), Hinweis bei einem PC ohne Archiv, Fehler -> Liste neu laden.
// Fake-Client ohne Netz, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: true }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined, loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({
  savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-18'
}))

import { groupAppSessions, matchesSession } from '../src/lib/sessions'
import { uiStand } from '../src/state/ui'
import { attachClient, getState, resetForTests, set, toggleArchive, togglePin } from '../src/state/store'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type SessionSummary } from '../src/lib/types'

const S = (id: string, cwd: string, updatedAt: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: 'Chat ' + id, cwd, updatedAt, ...extra })

/** Client-Attrappe: zeichnet Aufrufe auf und antwortet wie ein PC (mit oder ohne Archiv). */
class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  calls: { ch: string; args: unknown[] }[] = []
  pcKnowsArchive = true
  fail = false
  list: SessionSummary[] = []
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    this.calls.push({ ch, args })
    if (this.fail) throw new Error('Verbindung weg (erfunden)')
    if (ch === CH.SESSION_LIST) return this.list as T
    if (ch === CH.SESSION_SET_META) {
      const o = args[0] as { sessionId: string; meta: { archived?: boolean; pinned?: boolean } }
      const s = this.list.find((x) => x.id === o.sessionId)!
      if (o.meta.pinned !== undefined) s.pinned = o.meta.pinned
      if (o.meta.archived !== undefined && this.pcKnowsArchive) { if (o.meta.archived) s.archived = true; else delete s.archived }
      return { ...s } as T
    }
    return null as T
  }
  on(): () => void { return () => undefined }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
}

describe('Gruppierung der Sitzungsliste', () => {
  it('Projekte nach ihrem neuesten Chat, Angeheftete oben in ihrem Projekt, Archiv getrennt (archiviert gewinnt vor angeheftet)', () => {
    const list = [S('a', '/p/eins', 5), S('b', '/p/eins', 9, { pinned: true }), S('c', '/p/zwei', 7, { archived: true }), S('d', '/p/zwei', 8, { archived: true, pinned: true }), S('e', '/p/zwei', 6)]
    const { groups, archived } = groupAppSessions(list, '')
    expect(groups.map((g) => g.key)).toEqual(['/p/eins', '/p/zwei'])
    expect(groups.flatMap((g) => g.items.map((s) => s.id))).toEqual(['b', 'a', 'e'])
    expect(archived.map((s) => s.id)).toEqual(['d', 'c'])
  })

  it('Suche gilt auch im Archiv (Titel oder Projektpfad)', () => {
    const list = [S('a', '/p/eins', 5, { title: 'Parser' }), S('c', '/p/zwei', 7, { archived: true, title: 'Alter Parser' })]
    const r = groupAppSessions(list, 'parser')
    expect(r.groups.flatMap((g) => g.items.map((s) => s.id))).toEqual(['a'])
    expect(r.archived.map((s) => s.id)).toEqual(['c'])
    expect(groupAppSessions(list, 'zwei').archived.map((s) => s.id)).toEqual(['c'])
    expect(matchesSession(S('x', '/q', 1, { title: '' }), 'q')).toBe(true)
  })

  it('Chats ohne Projektordner (18c) stehen gemeinsam unter "Ohne Projekt", nur echte Projekte sind loeschbar', () => {
    const list = [S('a', '/daten/workspace/2026-01-02', 5, { noFolder: true }), S('b', '/daten/workspace/2026-01-03', 6, { noFolder: true }), S('c', '/p/eins', 4)]
    const { groups } = groupAppSessions(list, '')
    expect(groups.map((g) => [g.title, g.project === true])).toEqual([['Ohne Projekt', false], ['eins', true]])
    expect(groups[0].items.map((s) => s.id)).toEqual(['b', 'a'])
  })
})

describe('Archivieren in der App', () => {
  let c: FakeClient
  beforeEach(() => {
    resetForTests()
    c = new FakeClient()
    c.list = [S('a', '/p/eins', 5), S('b', '/p/eins', 4, { pinned: true })]
    attachClient(c, { pcName: 'BEISPIEL-PC' })
    set({ sessions: c.list.map((s) => ({ ...s })) })
  })

  it('archivieren und zurueckholen ueber session:set-meta, mit Hinweis', async () => {
    await toggleArchive(getState().sessions[0])
    expect(c.calls.at(-1)).toEqual({ ch: CH.SESSION_SET_META, args: [{ sessionId: 'a', meta: { archived: true } }] })
    expect(getState().sessions.find((s) => s.id === 'a')?.archived).toBe(true)
    expect(uiStand().meldung).toMatchObject({ text: 'Archiviert', knopf: 'Rückgängig' })
    await toggleArchive(getState().sessions.find((s) => s.id === 'a')!)
    expect(c.calls.at(-1)?.args[0]).toEqual({ sessionId: 'a', meta: { archived: false } })
    expect(getState().sessions.find((s) => s.id === 'a')?.archived).toBe(false)
    expect(uiStand().meldung?.text).toBe('Aus dem Archiv geholt')
    await togglePin(getState().sessions[0])
    expect(c.calls.at(-1)?.args[0]).toEqual({ sessionId: 'a', meta: { pinned: true } })
  })

  it('PC ohne Archiv: deutlicher Hinweis und Liste neu laden; Fehler: Hinweis und Liste neu laden', async () => {
    c.pcKnowsArchive = false
    await toggleArchive(getState().sessions[0])
    expect(getState().toasts.at(-1)?.text).toContain('kennt das Archiv noch nicht')
    await new Promise((r) => setTimeout(r, 0))
    expect(c.calls.some((x) => x.ch === CH.SESSION_LIST)).toBe(true)
    expect(getState().sessions.find((s) => s.id === 'a')?.archived).toBeUndefined()
    c.fail = true
    await toggleArchive(getState().sessions[0])
    expect(getState().toasts.at(-1)?.kind).toBe('error')
  })

})
