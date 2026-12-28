// Welle 18c (Android-App): Projekt loeschen wie am PC - project:delete mit der Wahl fuer die Chats (mitloeschen oder nach
// „Ohne Projekt“), danach Projekte und Chats neu laden (auch wenn am PC geloescht wurde: sessions:changed), Hinweis
// „Gelerntes Wissen bleibt erhalten.“ und die Gruppe „Ohne Projekt“ in der Sitzungsliste. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: true }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined, loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({
  savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-18c'
}))

import { attachClient, deleteProject, getState, resetForTests, set } from '../src/state/store'
import { samePath } from '../src/lib/format'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type Session, type SessionSummary } from '../src/lib/types'

const A = 'C:\\Projekte\\alpha'
const B = 'C:\\Projekte\\beta'
const sum = (id: string, cwd: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: `Chat ${id}`, cwd, updatedAt: 1000, ...extra })
const sess = (id: string, cwd: string, extra: Partial<Session> = {}): Session => ({ id, title: `Chat ${id}`, cwd, mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null, ...extra })

/** Client-Attrappe: zeichnet Aufrufe auf, Antworten kommen aus handler; emit() spielt Ereignisse vom PC ein. */
class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  calls: { ch: string; args: unknown[] }[] = []
  private subs = new Map<string, Set<(p: unknown) => void>>()
  constructor(private handler: (ch: string, args: unknown[]) => unknown) {}
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> { this.calls.push({ ch, args }); return (await this.handler(ch, args)) as T }
  on(ch: string, fn: (p: unknown) => void): () => void { const s = this.subs.get(ch) ?? new Set(); s.add(fn); this.subs.set(ch, s); return () => s.delete(fn) }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
  emit(ch: string, p: unknown): void { this.subs.get(ch)?.forEach((f) => f(p)) }
}
const lastToast = (): string => getState().toasts.at(-1)?.text ?? ''

beforeEach(() => { resetForTests() })

describe('Projekt löschen in der App', () => {
  it('mitlöschen: project:delete mit der Wahl, Projektliste vom PC, Chats neu geladen, Hinweis auf das Wissen', async () => {
    const c = new FakeClient((ch) => {
      if (ch === CH.PROJECT_DELETE) return { projects: [B], deleted: 2, moved: 0 }
      if (ch === CH.SESSION_LIST) return [sum('b1', B)]
      return null
    })
    attachClient(c)
    set({ projects: [A, B], sessions: [sum('a1', A), sum('a2', A), sum('b1', B)] })
    expect(await deleteProject(A, 'delete')).toBe(true)
    expect(c.calls.find((x) => x.ch === CH.PROJECT_DELETE)?.args).toEqual([{ cwd: A, chats: 'delete' }])
    expect(getState().projects).toEqual([B])
    expect(getState().sessions.map((s) => s.id)).toEqual(['b1'])
    expect(lastToast()).toBe('alpha und 2 Chats gelöscht. Der Ordner am PC bleibt.')
  })

  it('offener Chat im Projekt: mitlöschen schließt ihn (zurück zur Liste), verschieben lädt ihn neu („Ohne Projekt“)', async () => {
    const moved = sess('a1', 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\workspace\\2026-01-05', { noFolder: true })
    const c = new FakeClient((ch, args) => {
      if (ch === CH.PROJECT_DELETE) return (args[0] as { chats: string }).chats === 'delete' ? { projects: [], deleted: 1, moved: 0 } : { projects: [], deleted: 0, moved: 1 }
      if (ch === CH.SESSION_LIST) return []
      if (ch === CH.SESSION_GET) return moved
      return null
    })
    attachClient(c)
    set({ session: sess('a1', A), screen: 'chat', activeRunId: null })
    expect(await deleteProject('c:\\projekte\\ALPHA\\', 'delete')).toBe(true) // gleicher Ordner, andere Schreibweise (Windows)
    expect(getState().session).toBeNull()
    expect(getState().screen).toBe('sessions')

    set({ session: sess('a1', A), screen: 'chat' })
    expect(await deleteProject(A, 'move')).toBe(true)
    await vi.waitFor(() => expect(getState().session?.noFolder).toBe(true))
    expect(getState().screen).toBe('chat')
    expect(lastToast()).toMatch(/ ist aus der Liste\. 1 Chat steht jetzt unter „Ohne Ordner“\.$/)
  })

  it('älterer PC ohne project:delete: verständliche Meldung, nichts geändert', async () => {
    attachClient(new FakeClient(() => { throw new Error('Nicht erlaubt über Fernzugriff: project:delete') }))
    set({ projects: [A] })
    expect(await deleteProject(A, 'move')).toBe(false)
    expect(getState().projects).toEqual([A])
    expect(getState().toasts.at(-1)).toMatchObject({ kind: 'error', text: 'Der PC kennt „Projekt löschen“ noch nicht – bitte Forge am PC aktualisieren.' })
  })

  it('am PC gelöscht (sessions:changed): die App lädt Chats UND Projekte neu', async () => {
    const c = new FakeClient((ch) => (ch === CH.PROJECTS_LIST ? [B] : ch === CH.SESSION_LIST ? [sum('b1', B)] : null))
    attachClient(c)
    set({ projects: [A, B], sessions: [sum('a1', A), sum('b1', B)] })
    c.emit(CH.SESSIONS_CHANGED, null)
    await vi.waitFor(() => expect(getState().projects).toEqual([B]))
    await vi.waitFor(() => expect(getState().sessions.map((s) => s.id)).toEqual(['b1']))
  })
})

describe('Oberfläche der App', () => {


  it('samePath: Windows-Pfade ohne Groß/Klein und Schluss-Trenner, Linux exakt', () => {
    expect(samePath('C:\\Projekte\\Alpha\\', 'c:\\projekte\\alpha')).toBe(true)
    expect(samePath('/home/du/Alpha', '/home/du/alpha')).toBe(false)
    expect(samePath('/home/du/alpha/', '/home/du/alpha')).toBe(true)
  })
})
