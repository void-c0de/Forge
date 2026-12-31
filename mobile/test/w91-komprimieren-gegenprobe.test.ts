// Handy, Welle 91, Gegenprobe zu „/komprimieren zeigt, was geschieht“: Das Zusammenfassen dauert mit einem echten Modell und langem Verlauf
// leicht eine Minute und mehr. Ein gewöhnlicher Aufruf an den PC gibt nach 20 Sekunden auf - dann stand am Handy „Zusammenfassen ging nicht“,
// obwohl der PC weiterarbeitete und fertig wurde. Jetzt wartet genau dieser Aufruf lange genug. Nur erfundene Daten, kleiner Testserver.
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import type { AddressInfo } from 'node:net'
import { ForgeClient, type WsCtor } from '../src/lib/client'
import { CH } from '../src/lib/types'

/** Antwortet auf das Zusammenfassen erst nach spaetMs, auf „still“ nie (Protokoll aus src/main/remote.ts). */
function startServer(spaetMs: number): Promise<{ wss: WebSocketServer; port: number }> {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    wss.on('connection', (ws) => {
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as { t: string; id?: string; ch?: string }
        if (m.t === 'auth') { ws.send(JSON.stringify({ t: 'hello', v: 1, pc: 'TEST-PC', clientId: 'c1' })); return }
        if (m.t === 'call' && m.ch === CH.CONTEXT_COMPRESS) setTimeout(() => ws.send(JSON.stringify({ t: 'res', id: m.id, ok: true, value: { removedTokens: 35_800, before: 42_000, after: 6_200 } })), spaetMs)
      })
    })
    wss.on('listening', () => resolve({ wss, port: (wss.address() as AddressInfo).port }))
  })
}
const until = async (fn: () => boolean, ms = 3000): Promise<void> => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await new Promise((r) => setTimeout(r, 10)) } }
let cleanup: (() => void)[] = []
afterEach(() => { cleanup.forEach((f) => f()); cleanup = [] })

describe('Welle 91 Gegenprobe (Handy): das Zusammenfassen darf länger dauern als ein gewöhnlicher Aufruf', () => {
  it('die Antwort kommt nach dem üblichen Zeitlimit (hier 1 Sekunde) und zählt trotzdem; andere Aufrufe geben weiter nach dem Limit auf', async () => {
    const { wss, port } = await startServer(1500)
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, callTimeoutMs: 150 })
    cleanup.push(() => { c.close(); wss.close() })
    c.connect()
    await until(() => c.state === 'connected')
    const still = c.call('still').then(() => 'kam an', (e: { zuSpaet?: boolean }) => (e.zuSpaet ? 'zu spät' : 'anderer Fehler'))
    await expect(c.call(CH.CONTEXT_COMPRESS, { sessionId: 's-erfunden', method: 'summarize', id: 'k-erfunden' })).resolves.toMatchObject({ before: 42_000, after: 6_200 })
    expect(await still).toBe('zu spät')
  })
})
