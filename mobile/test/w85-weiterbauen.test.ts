// Welle 85, Handy: Knopf „Weiterbauen“ - neuer Chat am Ort der Arbeit, der Eintrag hängt an genau einer Nachricht (Feld gedaechtnisEintrag);
// Schalter „In jedem Chat zeigen“ über MEMORY_UPDATE. Der PC ist eine Attrappe, alle Daten erfunden.
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/lib/pairing', () => ({ savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-1' }))
import type { ConnState, HelloInfo, RemoteClient } from '../src/lib/client'
import { CH, type MemoryPoint } from '../src/lib/types'
import { attachClient, getState, resetForTests, send, set } from '../src/state/store'
import { punktAendern } from '../src/state/taten'
import { weiterbauVon } from '../src/state/weiterbau'
import { weiterbauen } from '../src/ui/gehen'

const anrufe: { ch: string; a: Record<string, unknown> }[] = []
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
    const a = (args[0] ?? {}) as Record<string, unknown>
    anrufe.push({ ch, a })
    if (ch === CH.SESSION_CREATE) return { id: 'chat-neu', title: 'Neue Unterhaltung', cwd: a.cwd || '/erfunden/workspace/2026-12-26', mode: a.mode, model: '', createdAt: 1, updatedAt: 1, messages: [], stats: null, ...(a.cwd ? {} : { noFolder: true }) } as T
    if (ch === CH.RUN_START) return { runId: 'lauf-1' } as T
    if (ch === CH.MEMORY_UPDATE) return { ...STAND, ...a } as T
    if (ch === CH.SETTINGS_GET) return { agent: { defaultMode: 'auto' } } as T
    return [] as T
  }
}
const STAND: MemoryPoint = { id: 'bbbbbb02', title: 'Café-Webseite bauen', body: '', tags: [], links: [], project: null, createdAt: 1, updatedAt: 2, uses: 0, art: 'stand', stand: { auto: true, ohneOrdner: true, ort: '/erfunden/workspace/2026-12-26/cafe', dateien: ['index.html'], ergebnisse: [] } }
const von = (ch: string): Record<string, unknown>[] => anrufe.filter((x) => x.ch === ch).map((x) => x.a)

beforeEach(() => { resetForTests(); anrufe.length = 0; attachClient(new Pc(), { pcName: 'BEISPIEL-PC' }); set({ conn: 'connected' }) })

describe('Weiterbauen am Handy', () => {
  it('Eintrag ohne Ordner: Chat ohne Ordner, der PC bekommt nur die Kennung; der Anhang hängt an genau einer Nachricht', async () => {
    await weiterbauen(STAND)
    expect(von(CH.SESSION_CREATE)).toEqual([{ cwd: '', mode: 'auto', gedaechtnisEintrag: 'bbbbbb02' }])
    expect(JSON.stringify(von(CH.SESSION_CREATE))).not.toContain('workspace') // nie ein Pfad vom Handy
    expect(weiterbauVon('chat-neu')).toEqual({ id: 'bbbbbb02', titel: 'Café-Webseite bauen' })
    expect(await send('Bau das Kontaktformular fertig')).toBe(true)
    expect(von(CH.RUN_START)[0]).toMatchObject({ sessionId: 'chat-neu', userInput: 'Bau das Kontaktformular fertig', gedaechtnisEintrag: 'bbbbbb02' })
    expect(getState().session!.messages[0]!.attachments).toEqual(['Gedächtnis: Café-Webseite bauen'])
    expect(weiterbauVon('chat-neu')).toBeUndefined()
    set({ activeRunId: null })
    await send('Und die Farben heller')
    expect(von(CH.RUN_START)[1]).not.toHaveProperty('gedaechtnisEintrag')
  })
  it('Eintrag eines Projekts: Chat in diesem Ordner', async () => {
    await weiterbauen({ id: 'bbbbbb01', title: 'Wetter-Verlauf', project: '/erfunden/wetter' })
    expect(von(CH.SESSION_CREATE)[0]).toMatchObject({ cwd: '/erfunden/wetter', gedaechtnisEintrag: 'bbbbbb01' })
  })
  it('ohne Verbindung passiert nichts', async () => {
    set({ conn: 'offline' as ConnState })
    await weiterbauen(STAND)
    expect(von(CH.SESSION_CREATE)).toEqual([])
  })
  it('„In jedem Chat zeigen“ schickt art an den PC; ein Arbeitsstand bleibt hier, was er ist', async () => {
    const notiz: MemoryPoint = { ...STAND, id: 'aaaaaa09', title: 'Kommentare auf Deutsch', art: undefined, stand: undefined }
    set({ memory: [notiz] })
    expect(await punktAendern('aaaaaa09', { art: 'benutzer' })).toBe(true)
    expect(von(CH.MEMORY_UPDATE)).toEqual([{ id: 'aaaaaa09', art: 'benutzer' }])
    expect(getState().memory[0]!.art).toBe('benutzer')
    await punktAendern('aaaaaa09', { art: null })
    expect(getState().memory[0]!.art).toBeUndefined()
  })
})
