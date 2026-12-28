// Welle 26b (Android-App): der automatische Titel kommt sofort beim Senden - aus der Antwort von run:start und per
// sessions:changed - in die Session-Liste UND den Chat-Kopf (nicht mehr text.slice(0, 60)). Seit Welle 74 steht er als gewoehnlicher Text da (keine Wisch-Animation mehr).
// Preferences/Kopplung sind Attrappen, kein Netz. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({ available: false }),
  loadUpdatePrefs: async () => ({ token: '', autoCheck: false }),
  saveUpdateToken: async () => undefined, saveUpdateAuto: async () => undefined,
  loadPendingApk: async () => null, savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-26b' }))

import { attachClient, getState, refreshSessions, resetForTests, send, set } from '../src/state/store'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH, type Session, type SessionSummary } from '../src/lib/types'
import { syncOpenTitle, withSessionTitle } from '../src/lib/sessions'
import Titel from '../src/components/Titel'

const NEW = 'Wie funktioniert der Planer'
let list: SessionSummary[] = []

class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  private subs = new Map<string, Set<(p: unknown) => void>>()
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(ch: string): Promise<T> {
    if (ch === CH.SESSION_LIST) return list as T
    if (ch === CH.RUN_START) {
      list = withSessionTitle(list, 's1', NEW) // der PC speichert sofort und meldet sessions:changed
      queueMicrotask(() => this.emit(CH.SESSIONS_CHANGED, null))
      return { runId: 'r1', title: NEW } as T
    }
    if (ch === CH.RUN_LIST) return [] as T
    throw new Error('nicht im Test: ' + ch)
  }
  on(ch: string, fn: (p: unknown) => void): () => void { const s = this.subs.get(ch) ?? new Set(); s.add(fn); this.subs.set(ch, s); return () => s.delete(fn) }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
  emit(ch: string, p: unknown): void { this.subs.get(ch)?.forEach((f) => f(p)) }
}

const session = (): Session => ({ id: 's1', title: 'Neue Unterhaltung', cwd: '/erfunden/projekt', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [], stats: null })

beforeEach(() => {
  resetForTests()
  list = [{ id: 's1', title: 'Neue Unterhaltung', cwd: '/erfunden/projekt', updatedAt: 1 }, { id: 's2', title: 'Anderer Chat', cwd: '/erfunden/b', updatedAt: 0 }]
})

describe('Welle 26b: App übernimmt den neuen Titel', () => {
  it('nach dem Senden: Liste und Chat-Kopf zeigen den Titel vom PC (kein slice(0, 60))', async () => {
    attachClient(new FakeClient())
    set({ session: session(), sessions: list })
    await send('Wie funktioniert der Planer? Bitte ausführlich, mit Beispielen und so weiter und so fort.')
    expect(getState().session?.title).toBe(NEW)
    expect(getState().sessions.find((s) => s.id === 's1')?.title).toBe(NEW)
    expect(getState().sessions.find((s) => s.id === 's2')?.title).toBe('Anderer Chat')
  })
  it('sessions:changed (z. B. am PC gesendet): Liste neu, offener Chat-Kopf zieht nach', async () => {
    attachClient(new FakeClient())
    set({ session: session(), sessions: list })
    list = withSessionTitle(list, 's1', 'Am PC betitelt')
    await refreshSessions()
    expect(getState().sessions[0].title).toBe('Am PC betitelt')
    expect(getState().session?.title).toBe('Am PC betitelt')
  })
  it('syncOpenTitle: andere Sitzung/leerer Titel ändern nichts', () => {
    const s = session()
    expect(syncOpenTitle(s, [{ id: 'x', title: 'Y', cwd: '', updatedAt: 0 }])).toBe(s)
    expect(syncOpenTitle(s, [{ id: 's1', title: '', cwd: '', updatedAt: 0 }])).toBe(s)
    expect(syncOpenTitle(null, list)).toBeNull()
  })
  it('der Titel ist immer sichtbarer Text: keine Deckkraft, kein Weichzeichner, nichts vor Bildschirmlesern versteckt', () => {
    for (const title of ['Neue Unterhaltung', NEW]) {
      const html = renderToStaticMarkup(createElement(Titel, { title, className: 's-title' }))
      expect(html.replace(/<[^>]+>/g, '')).toBe(title)
      expect(html).toContain('class="title-text s-title"')
      expect(html).not.toMatch(/opacity|filter|clip-path|aria-hidden/)
    }
  })
})
