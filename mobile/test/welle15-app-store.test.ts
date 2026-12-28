// Welle 15 (Android-App): Store-Anbindung des Updaters - Token vom PC (nur ueber die angemeldete Verbindung, Ereignis
// update:tokenPush), Token eintippen/entfernen, Entkoppeln behaelt den Update-Zustand. Preferences und natives Plugin sind
// Attrappen (kein Netz, kein echter Token). Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ token: '', auto: true, saved: [] as string[], requests: 0 }))
vi.mock('../src/lib/update-native', () => ({
  capacitorUpdateNative: () => ({
    available: false,
    request: async () => { h.requests++; throw new Error('kein Netz im Test') },
    download: async () => { throw new Error('nein') },
    cancel: async () => undefined, discard: async () => undefined, cleanup: async () => ({ kept: false }),
    canInstall: async () => false, openInstallSettings: async () => undefined, install: async () => { throw new Error('nein') }
  }),
  loadUpdatePrefs: async () => ({ token: h.token, autoCheck: h.auto }),
  saveUpdateToken: async (t: string) => { h.token = t; h.saved.push(t) },
  saveUpdateAuto: async (on: boolean) => { h.auto = on },
  loadPendingApk: async () => null,
  savePendingApk: async () => undefined
}))
vi.mock('../src/lib/pairing', () => ({
  savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-1'
}))

import { applyUpdateStatus, openUpdateSheet, attachClient, getState, go, initUpdates, receiveTokenFromPc, resetForTests, resetUpdatesForTests, setUpdateToken, setUpdateAuto, unpair, showUpdatesCard } from '../src/state/store'
import type { RemoteClient, ConnState, HelloInfo } from '../src/lib/client'
import { CH } from '../src/lib/types'

const TOKEN = 'github_pat_ERFUNDEN_vom_pc_321'

/** Minimaler Client: Ereignisse wie vom PC ausloesen. */
class FakeClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  private subs = new Map<string, Set<(p: unknown) => void>>()
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  async call<T>(): Promise<T> { throw new Error('nicht im Test') }
  on(ch: string, fn: (p: unknown) => void): () => void { const s = this.subs.get(ch) ?? new Set(); s.add(fn); this.subs.set(ch, s); return () => s.delete(fn) }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
  emit(ch: string, p: unknown): void { this.subs.get(ch)?.forEach((f) => f(p)) }
}

const toasts = (): string[] => getState().toasts.map((t) => t.text)

beforeEach(() => {
  resetForTests()
  resetUpdatesForTests()
  h.token = ''
  h.auto = true
  h.saved = []
  h.requests = 0
})

describe('Token vom PC (update:tokenPush)', () => {
  it('kommt ueber die angemeldete Verbindung an, wird gespeichert und gemeldet - ohne GitHub im Browser', async () => {
    const c = new FakeClient()
    attachClient(c, { pcName: 'BEISPIEL-PC' })
    c.emit(CH.UPDATE_TOKEN_PUSH, { token: TOKEN, pc: 'BEISPIEL-PC' })
    await vi.waitFor(() => expect(h.saved).toEqual([TOKEN]))
    await vi.waitFor(() => expect(getState().update?.token.set).toBe(true))
    expect(toasts().some((t) => t.includes('Update-Token vom PC „BEISPIEL-PC“ übernommen'))).toBe(true)
    expect(h.requests).toBe(0) // im Browser kein natives Plugin -> keine Anfrage
    expect(JSON.stringify(getState())).not.toContain(TOKEN) // der Wert steht nie im Zustand der Oberflaeche
  })

  it('ungueltige Tokens werden abgelehnt und nicht gespeichert', async () => {
    expect(await receiveTokenFromPc({ token: 'github_pat_mit leerzeichen' })).toBe(false)
    expect(await receiveTokenFromPc({ token: 42 })).toBe(false)
    expect(await receiveTokenFromPc(null)).toBe(false)
    expect(await receiveTokenFromPc({ token: '   ' })).toBe(false)
    expect(h.saved).toEqual([])
    expect(toasts().some((t) => t.startsWith('Update-Token vom PC ungültig'))).toBe(true)
  })
})

describe('Token und Schalter in der App', () => {
  it('eintippen, entfernen, Schalter; ungueltig -> Meldung', async () => {
    await initUpdates()
    expect(getState().update?.token.set).toBe(false)
    expect(await setUpdateToken('github_pat_​kaputt')).toBe(false)
    expect(h.saved).toEqual([])
    expect(await setUpdateToken(`  ${TOKEN}  `)).toBe(true)
    expect(h.saved).toEqual([TOKEN])
    expect(getState().update?.token.set).toBe(true)
    expect(await setUpdateToken('')).toBe(true)
    expect(getState().update?.token.set).toBe(false)
    expect(toasts()).toContain('Update-Token entfernt. Nur nötig, solange Forge auf GitHub nicht öffentlich ist.')
    openUpdateSheet(true)
    applyUpdateStatus({ ...getState().update!, available: null })
    expect(getState().updateSheet).toBe(false)
    await setUpdateAuto(false)
    expect(h.auto).toBe(false)
    expect(getState().update?.autoCheck).toBe(false)
  })

  it('Entkoppeln behaelt den Update-Zustand; Warnknopf springt zu den Einstellungen', async () => {
    h.token = TOKEN
    await initUpdates()
    attachClient(new FakeClient(), { pcName: 'BEISPIEL-PC' })
    await unpair()
    expect(getState().update?.token.set).toBe(true)
    expect(getState().screen).toBe('pair')
    go('sessions')
    showUpdatesCard()
    expect(getState().screen).toBe('set')
    expect(getState().focusUpdates).toBe(1)
  })
})
