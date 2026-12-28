// Welle 25 (App): „verbunden seit“ im Store und der Name des Handys. Der Koppel-Bildschirm mit Holo-Logo und die Karte „Forge Pass“ sind mit
// Welle 74 entfallen (keine Dekoration); ihre Angaben stehen im Fenster „PC“ und unter „App-Update“. Nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { attachClient, getState, resetForTests } from '../src/state/store'
import { initialState } from '../src/state/reducer'

describe('Store: verbunden seit', () => {
  it('wird beim Verbinden gesetzt, bleibt bei erneutem „connected“ und fällt beim Trennen weg', () => {
    resetForTests()
    expect(initialState.connectedAt).toBeNull()
    let cb: ((s: string) => void) | null = null
    const fake = {
      state: 'connecting', lastError: null, hello: null, connect: () => undefined,
      onState: (f: (s: string) => void) => { cb = f; return () => undefined },
      onReady: () => () => undefined, on: () => () => undefined, call: async () => undefined, close: () => undefined, dispose: () => undefined
    }
    attachClient(fake as never, { pcName: 'TEST-PC' })
    expect(getState().connectedAt).toBeNull()
    cb!('connected')
    const at = getState().connectedAt
    expect(typeof at).toBe('number')
    cb!('connected')
    expect(getState().connectedAt).toBe(at)
    cb!('reconnecting')
    expect(getState().connectedAt).toBeNull()
  })
})
