// Welle 74, Teil „Liste“: Aendert der Benutzer am PC etwas an der Chat-Liste (umbenennen, anheften, verschieben, archivieren, anlegen,
// loeschen), erfaehrt es das verbundene Handy sofort. Geprueft am echten Huellwerk von ipcMain.handle (main/bus.ts).
import { afterEach, describe, expect, it } from 'vitest'
import { addSink, captureHandlers, handlers } from '../src/main/bus'
import { IPC } from '../src/core/ipc-channels'

const kanaele: string[] = []
const weg = addSink((ch) => kanaele.push(ch))
afterEach(() => { kanaele.length = 0 })
/** wie ipcMain: merkt sich, was fuer Aufrufe aus dem Fenster angemeldet wird */
const fenster = new Map<string, (...a: unknown[]) => unknown>()
const ipc = { handle: (ch: string, fn: (...a: never[]) => unknown) => { fenster.set(ch, fn as never) } }
captureHandlers(ipc)
const tun = [IPC.SESSION_CREATE, IPC.SESSION_DELETE, IPC.SESSION_RENAME, IPC.SESSION_SET_META, IPC.SESSION_FORK, IPC.PROJECT_REMOVE]

describe('Handy erfaehrt, was am PC an der Liste geaendert wird', () => {
  it('genau eine Meldung je Aenderung, erst wenn sie fertig ist; Antwort und Argumente bleiben', async () => {
    for (const ch of tun) {
      ipc.handle(ch, (async (_e: unknown, a: string) => { await Promise.resolve(); kanaele.push('fertig'); return `ok ${a}` }) as never)
      expect(await fenster.get(ch)!({}, 'x')).toBe('ok x')
      expect(kanaele.splice(0)).toEqual(['fertig', IPC.SESSIONS_CHANGED])
    }
  })
  it('gescheitert oder nur gelesen: keine Meldung', async () => {
    ipc.handle(IPC.SESSION_RENAME, (() => { throw new Error('gibt es nicht') }) as never)
    await expect((async () => fenster.get(IPC.SESSION_RENAME)!({}))()).rejects.toThrow('gibt es nicht')
    ipc.handle(IPC.SESSION_LIST, (() => []) as never)
    await fenster.get(IPC.SESSION_LIST)!({})
    expect(kanaele).toEqual([])
  })
  it('kommt der Aufruf vom Handy, meldet ihn der Fernzugriff selbst an alle (hier nicht noch einmal)', async () => {
    ipc.handle(IPC.SESSION_SET_META, (() => 1) as never)
    expect(await handlers.get(IPC.SESSION_SET_META)!({ sender: null, remote: true })).toBe(1)
    expect(kanaele).toEqual([])
    weg()
  })
})
