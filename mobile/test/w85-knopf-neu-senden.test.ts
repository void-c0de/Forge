// Welle 85, Gegenprobe: „Weitermachen“ und „Anders versuchen“ sind Befehle (Feld fortsetzen), der sichtbare Text allein bewirkt nichts.
// Kommt so ein Knopfdruck nicht am PC an und der Benutzer tippt „Noch einmal senden“, muss das Feld wieder mitgehen. Der PC ist eine Attrappe.
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-1' }))
import type { ConnState, HelloInfo, RemoteClient } from '../src/lib/client'
import { CH } from '../src/lib/types'
import { attachClient, continueRun, getState, resendFailed, resetForTests, retryDifferent, send, set } from '../src/state/store'

const starts: Record<string, unknown>[] = []
let kaputt = 0
class Pc implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  on(): () => void { return () => undefined }
  onState(): () => void { return () => undefined }
  onReady(): () => void { return () => undefined }
  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    if (ch === CH.RUN_START) {
      starts.push((args[0] ?? {}) as Record<string, unknown>)
      if (kaputt-- > 0) throw new Error('Verbindung weg')
      return { runId: `lauf-${starts.length}` } as T
    }
    return [] as T
  }
}
const chat = { id: 'chat-1', title: 'Einkaufsliste', cwd: '/erfunden/liste', mode: 'auto' as const, model: '', createdAt: 1, updatedAt: 1, messages: [], stats: null }

beforeEach(() => {
  resetForTests(); starts.length = 0; kaputt = 0
  attachClient(new Pc(), { pcName: 'BEISPIEL-PC' })
  set({ conn: 'connected', session: chat as never })
})

describe('Knöpfe am Handy senden den Befehl, nicht nur das Wort', () => {
  it('Weitermachen und Anders versuchen tragen das Feld; ein getipptes „weiter“ trägt es nicht', async () => {
    await continueRun('chat-1')
    expect(starts[0]).toMatchObject({ userInput: 'weiter', fortsetzen: 'weiter' })
    set({ activeRunId: null })
    await retryDifferent('chat-1')
    expect(starts[1]).toMatchObject({ fortsetzen: 'anders' })
    set({ activeRunId: null })
    await send('weiter')
    expect(starts[2]).toMatchObject({ userInput: 'weiter' })
    expect(starts[2]).not.toHaveProperty('fortsetzen')
  })
  for (const [name, knopf, feld] of [['Weitermachen', continueRun, 'weiter'], ['Anders versuchen', retryDifferent, 'anders']] as const) {
    it(`${name} kam nicht an: „Noch einmal senden“ schickt den Befehl wieder mit`, async () => {
      kaputt = 1
      await knopf('chat-1')
      expect(starts[0]).toMatchObject({ fortsetzen: feld })
      const m = getState().session!.messages.find((x) => x.role === 'user' && x.delivery === 'failed')
      expect(m).toBeTruthy()
      await resendFailed(m!.createdAt)
      expect(starts).toHaveLength(2)
      expect(starts[1]).toMatchObject({ userInput: starts[0]!.userInput, fortsetzen: feld })
    })
  }
})
