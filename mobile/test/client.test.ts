import { describe, it, expect, afterEach } from 'vitest'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import type { AddressInfo } from 'node:net'
import { ForgeClient, parsePairLink, wsUrl, type WsCtor, type ConnState } from '../src/lib/client'

// Kleiner Testserver nach dem Protokoll aus src/main/remote.ts
function startServer(token = 'geheim'): Promise<{ wss: WebSocketServer; port: number; sockets: Set<NodeWs> }> {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    const sockets = new Set<NodeWs>()
    wss.on('connection', (ws) => {
      sockets.add(ws)
      ws.on('close', () => sockets.delete(ws))
      let authed = false
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw))
        if (m.t === 'auth') {
          if (m.token !== token) { ws.send(JSON.stringify({ t: 'denied', reason: 'Token falsch' })); ws.close(4001); return }
          authed = true
          ws.send(JSON.stringify({ t: 'hello', v: 1, pc: 'TEST-PC', clientId: 'c1' }))
          return
        }
        if (!authed || m.t !== 'call') return
        if (m.ch === 'echo') ws.send(JSON.stringify({ t: 'res', id: m.id, ok: true, value: m.args }))
        else if (m.ch === 'fail') ws.send(JSON.stringify({ t: 'res', id: m.id, ok: false, error: 'kaputt' }))
        else if (m.ch === 'emit') { ws.send(JSON.stringify({ t: 'ev', ch: 'run:event', payload: { type: 'token', runId: 'r', text: 'Hi', channel: 'content' } })); ws.send(JSON.stringify({ t: 'res', id: m.id, ok: true, value: null })) }
        // 'silent' -> keine Antwort (Timeout)
      })
    })
    wss.on('listening', () => resolve({ wss, port: (wss.address() as AddressInfo).port, sockets }))
  })
}

const until = async (fn: () => boolean, ms = 3000): Promise<void> => {
  const t = Date.now()
  while (!fn()) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await new Promise((r) => setTimeout(r, 10)) }
}

let cleanup: (() => void)[] = []
afterEach(() => { cleanup.forEach((f) => f()); cleanup = [] })

describe('parsePairLink', () => {
  it('liest einen gueltigen Link', () => {
    expect(parsePairLink('forge://pair?h=192.168.178.20&p=7420&t=abc_DEF-1&n=BEISPIEL')).toEqual({ host: '192.168.178.20', port: 7420, token: 'abc_DEF-1', name: 'BEISPIEL' })
  })
  it('lehnt Unsinn ab', () => {
    expect(parsePairLink('https://example.com')).toBeNull()
    expect(parsePairLink('forge://pair?h=1.2.3.4&p=99999&t=x')).toBeNull()
    expect(parsePairLink('forge://pair?p=7420&t=x')).toBeNull()
  })
  it('baut ws-URL (IPv6 in Klammern)', () => {
    expect(wsUrl({ host: '10.0.0.2', port: 7420 })).toBe('ws://10.0.0.2:7420')
    expect(wsUrl({ host: 'fd00::1', port: 7420 })).toBe('ws://[fd00::1]:7420')
  })
})

describe('ForgeClient', () => {
  it('meldet sich an, ruft auf und empfaengt Ereignisse', async () => {
    const { wss, port } = await startServer()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor })
    cleanup.push(() => { c.close(); wss.close() })
    const states: ConnState[] = []
    c.onState((s) => states.push(s))
    const ready = new Promise((r) => c.onReady(r))
    c.connect()
    // Aufruf vor dem Verbinden wartet, bis die Verbindung steht
    const early = c.call('echo', 1, 'zwei')
    await ready
    expect(c.hello?.pc).toBe('TEST-PC')
    expect(await early).toEqual([1, 'zwei'])
    await expect(c.call('fail')).rejects.toThrow('kaputt')
    const got: unknown[] = []
    c.on('run:event', (p) => got.push(p))
    await c.call('emit')
    await until(() => got.length === 1)
    expect(got[0]).toMatchObject({ type: 'token', text: 'Hi' })
    expect(states).toContain('connected')
  })

  it('Zeitlimit bei fehlender Antwort', async () => {
    const { wss, port } = await startServer()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, callTimeoutMs: 300 })
    cleanup.push(() => { c.close(); wss.close() })
    c.connect()
    await until(() => c.state === 'connected')
    await expect(c.call('silent')).rejects.toMatchObject({ zuSpaet: true, message: 'Der PC antwortet gerade nicht. Versuch es gleich noch einmal.' })
  })

  it('falsches Token -> denied, kein Reconnect', async () => {
    const { wss, port } = await startServer()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'falsch', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, backoffMinMs: 20 })
    cleanup.push(() => { c.close(); wss.close() })
    c.connect()
    await until(() => c.state === 'denied')
    expect(c.lastError).toContain('Token falsch')
    await new Promise((r) => setTimeout(r, 150))
    expect(c.state).toBe('denied')
  })

  it('verbindet nach Abbruch automatisch neu und meldet reconnect', async () => {
    const { wss, port, sockets } = await startServer()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, backoffMinMs: 30, backoffMaxMs: 100 })
    cleanup.push(() => { c.close(); wss.close() })
    const readies: boolean[] = []
    c.onReady((_h, re) => readies.push(re))
    c.connect()
    await until(() => readies.length === 1)
    sockets.forEach((s) => s.terminate())
    await until(() => c.state === 'reconnecting')
    await until(() => readies.length === 2)
    expect(readies).toEqual([false, true])
    expect(await c.call('echo', 'ok')).toEqual(['ok'])
  })

  it('echter Socket: haengender Socket wird bei Resume ersetzt, ohne Absturz; am PC bleibt genau eine Verbindung', async () => {
    const { wss, port, sockets } = await startServer()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, connectStaleMs: 0 })
    cleanup.push(() => { c.close(); wss.close() })
    c.connect()
    c.retryNow() // erster Socket oeffnet sich noch -> gilt sofort als haengend (stale 0) und wird abgeloest
    await until(() => c.state === 'connected')
    await until(() => sockets.size === 1)
    expect(await c.call('echo', 'eins')).toEqual(['eins'])
  })

  it('PC zunaechst nicht erreichbar -> Backoff bis er da ist', async () => {
    // freien Port holen, Server erst spaeter starten
    const tmp = await startServer()
    const port = tmp.port
    await new Promise((r) => tmp.wss.close(r))
    const c = new ForgeClient({ url: `ws://127.0.0.1:${port}`, token: 'geheim', device: 'Test', WebSocketImpl: NodeWs as unknown as WsCtor, backoffMinMs: 30, backoffMaxMs: 60 })
    c.connect()
    await until(() => c.state === 'reconnecting')
    const wss = new WebSocketServer({ port, host: '127.0.0.1' })
    wss.on('connection', (ws) => ws.on('message', () => ws.send(JSON.stringify({ t: 'hello', v: 1, pc: 'SPAET', clientId: 'x' }))))
    cleanup.push(() => { c.close(); wss.close() })
    await until(() => c.state === 'connected', 4000)
    expect(c.hello?.pc).toBe('SPAET')
  })
})

// ---------------------------------------------------------------------------
// Doppel-Socket (Welle 13a): Resume feuert visibilitychange UND appStateChange -> nie zwei Sockets, jedes Token einmal.
// Fake-WebSocket ohne Netz: der Test steuert open/message/close selbst.
// ---------------------------------------------------------------------------
class FakeWs {
  static all: FakeWs[] = []
  readyState = 0
  sent: Record<string, unknown>[] = []
  closedWith: number | null = null
  onopen: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  constructor(public url: string) { FakeWs.all.push(this) }
  send(data: string): void { this.sent.push(JSON.parse(data)) }
  close(code?: number): void { this.closedWith = code ?? 1000; this.readyState = 3 }
  // --- vom Test gesteuert ("Server") ---
  serverOpen(): void { this.readyState = 1; this.onopen?.({}) }
  serverSend(o: unknown): void { this.onmessage?.({ data: JSON.stringify(o) }) }
  serverDrop(code = 1006): void { this.readyState = 3; this.onclose?.({ code }) }
}
const fakeCtor = FakeWs as unknown as WsCtor
const tok = (text: string) => ({ t: 'ev', ch: 'run:event', payload: { type: 'token', runId: 'r', text, channel: 'content' } })

function fakeClient(over: Partial<{ connectStaleMs: number; deviceId: string }> = {}): { c: ForgeClient; got: string[] } {
  FakeWs.all = []
  const c = new ForgeClient({ url: 'ws://fake', token: 'geheim', device: 'Testhandy', WebSocketImpl: fakeCtor, backoffMinMs: 60_000, backoffMaxMs: 60_000, ...over })
  const got: string[] = []
  c.on('run:event', (p) => got.push((p as { text: string }).text))
  cleanup.push(() => c.close())
  return { c, got }
}
function hello(ws: FakeWs): void { ws.serverOpen(); ws.serverSend({ t: 'hello', v: 1, pc: 'FAKE-PC', clientId: `c${FakeWs.all.indexOf(ws)}` }) }

describe('ForgeClient: ein Socket, kein doppelter Text', () => {
  it('zwei Resume-Ereignisse nach Verbindungsabbruch -> genau ein neuer Socket, jedes Token einmal', () => {
    const { c, got } = fakeClient()
    c.connect()
    expect(FakeWs.all.length).toBe(1)
    hello(FakeWs.all[0])
    expect(c.state).toBe('connected')
    FakeWs.all[0].serverSend(tok('A'))
    // Handy schlaeft, Verbindung bricht ab -> Backoff-Timer (60 s) wartet
    FakeWs.all[0].serverDrop()
    expect(c.state).toBe('reconnecting')
    // Aufwachen: visibilitychange + appStateChange
    c.retryNow()
    c.retryNow()
    expect(FakeWs.all.length).toBe(2)
    // noch einmal, waehrend der neue Socket schon offen ist, aber die Anmeldung laeuft
    FakeWs.all[1].serverOpen()
    c.retryNow()
    expect(FakeWs.all.length).toBe(2)
    FakeWs.all[1].serverSend({ t: 'hello', v: 1, pc: 'FAKE-PC', clientId: 'c1' })
    c.retryNow() // verbunden -> nichts
    expect(FakeWs.all.length).toBe(2)
    FakeWs.all[1].serverSend(tok('B'))
    FakeWs.all[1].serverSend(tok('C'))
    expect(got).toEqual(['A', 'B', 'C'])
    // Anmeldung genau einmal je Socket
    expect(FakeWs.all[1].sent.filter((m) => m.t === 'auth').length).toBe(1)
  })

  it('abgeloester Socket liefert noch -> wird ignoriert (kein doppelter Text, kein Zustandswechsel)', () => {
    const { c, got } = fakeClient({ connectStaleMs: 0 })
    c.connect()
    const first = FakeWs.all[0]
    // Handler des alten Sockets merken: ein echter Socket kann nach dem Abloesen noch Ereignisse aus der Warteschlange liefern
    const oldOpen = first.onopen!
    const oldMsg = first.onmessage!
    const oldClose = first.onclose!
    const late = (o: unknown): void => oldMsg({ data: JSON.stringify(o) })
    // erster Socket haengt beim Oeffnen -> Resume ersetzt ihn (stale = 0 ms)
    c.retryNow()
    expect(FakeWs.all.length).toBe(2)
    expect(first.closedWith).toBe(1000)
    const second = FakeWs.all[1]
    hello(second)
    // der alte Socket kommt doch noch durch und liefert dieselben Tokens
    expect(first.onmessage).toBeNull()
    oldOpen({})
    late({ t: 'hello', v: 1, pc: 'ALT', clientId: 'alt' })
    late(tok('X'))
    second.serverSend(tok('X'))
    expect(got).toEqual(['X'])
    expect(c.hello?.pc).toBe('FAKE-PC')
    // spaetes close des alten Sockets stoert die neue Verbindung nicht
    oldClose({ code: 1006 })
    expect(c.state).toBe('connected')
    expect(first.sent.length).toBe(0) // alter Socket hat sich nie angemeldet
  })

  it('ein Socket, der sich noch oeffnet, wird bei Resume nicht verdoppelt', () => {
    const { c } = fakeClient()
    c.connect()
    c.retryNow()
    c.retryNow()
    expect(FakeWs.all.length).toBe(1)
    expect(c.state).toBe('connecting')
  })

  it('deviceId geht mit der Anmeldung mit; vom PC ersetzt (4008) -> kein automatischer Neuaufbau, Resume verbindet wieder', () => {
    const { c } = fakeClient({ deviceId: 'geraet-erfunden-1234' })
    c.connect()
    const ws = FakeWs.all[0]
    hello(ws)
    expect(ws.sent[0]).toMatchObject({ t: 'auth', token: 'geheim', device: 'Testhandy', deviceId: 'geraet-erfunden-1234' })
    ws.serverDrop(4008)
    expect(c.state).toBe('closed')
    expect(c.lastError).toMatch(/neuere Verbindung/)
    expect(FakeWs.all.length).toBe(1)
    c.retryNow()
    expect(FakeWs.all.length).toBe(2)
  })
})
