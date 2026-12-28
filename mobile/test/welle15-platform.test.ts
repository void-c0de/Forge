// Pruefung Welle 15 (Android-App), offene Punkte:
// (a) Nach dem Aufwachen haelt das Handy eine tote Verbindung fuer lebendig -> beim Zurueckkehren Lebenszeichen (remote:ping) mit
//     kurzer Frist, ohne Antwort wird der Socket ersetzt (statt 20 s auf Zeitlimits zu warten); doppeltes Resume = ein Ping.
// (b) Neuverbinden: Tokens zwischen REMOTE_SNAPSHOT und SESSION_GET gingen verloren (Live-Text wurde nach SESSION_GET mit dem
//     alten Snapshot ueberschrieben); ein inzwischen beendeter Lauf galt wieder als laufend.
// Dazu Welle 15 Punkt 8: Hinweis, wenn der PC ein anderes Modell nehmen musste. Fake-WebSocket/Fake-Client, nur erfundene Daten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../src/lib/pairing', () => ({
  savePair: async () => undefined, clearPair: async () => undefined, deviceName: () => 'Testhandy', deviceId: async () => 'geraet-erfunden-1'
}))

import { ForgeClient, PING_CHANNEL, type WsCtor, type RemoteClient, type ConnState, type HelloInfo } from '../src/lib/client'
import { attachClient, getState, resetForTests, set } from '../src/state/store'
import { reduceEvent, initialState } from '../src/state/reducer'
import { CH, type RemoteSnapshot, type RunEvent, type Session } from '../src/lib/types'

// ---------------------------------------------------------------------------
// (a) Lebenszeichen beim Zurueckkehren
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
  serverOpen(): void { this.readyState = 1; this.onopen?.({}) }
  serverSend(o: unknown): void { this.onmessage?.({ data: JSON.stringify(o) }) }
  pings(): Record<string, unknown>[] { return this.sent.filter((m) => m.t === 'call' && m.ch === PING_CHANNEL) }
}
const clients: ForgeClient[] = []
afterEach(() => { clients.splice(0).forEach((c) => c.close()); vi.useRealTimers() })

function connected(over: { resumePingMs?: number } = {}): { c: ForgeClient; ws: FakeWs; readies: boolean[] } {
  FakeWs.all = []
  const c = new ForgeClient({ url: 'ws://fake', token: 'geheim', device: 'Testhandy', WebSocketImpl: FakeWs as unknown as WsCtor, backoffMinMs: 60_000, backoffMaxMs: 60_000, resumePingMs: 1000, ...over })
  clients.push(c)
  const readies: boolean[] = []
  c.onReady((_h, re) => readies.push(re))
  c.connect()
  const ws = FakeWs.all[0]
  ws.serverOpen()
  ws.serverSend({ t: 'hello', v: 1, pc: 'FAKE-PC', clientId: 'c0' })
  expect(c.state).toBe('connected')
  return { c, ws, readies }
}

describe('(a) Resume: tote Verbindung wird erkannt und ersetzt', () => {
  it('kein Antwort auf das Lebenszeichen -> Socket ersetzt, neu angemeldet ("Wieder verbunden"), alte Aufrufe scheitern sofort', async () => {
    vi.useFakeTimers()
    const { c, ws, readies } = connected()
    const pending = c.call('session:get', 's1') // haengt auf der toten Verbindung
    const failed = pending.then(() => 'ok', (e: Error) => e.message)
    // Aufwachen: visibilitychange + appStateChange -> genau EIN Lebenszeichen
    c.retryNow()
    c.retryNow()
    expect(ws.pings()).toHaveLength(1)
    expect(FakeWs.all).toHaveLength(1)
    vi.advanceTimersByTime(999)
    expect(FakeWs.all).toHaveLength(1) // Frist laeuft noch
    vi.advanceTimersByTime(2)
    expect(FakeWs.all).toHaveLength(2) // ersetzt
    expect(ws.closedWith).toBe(1000)
    expect(c.state).toBe('reconnecting')
    expect(await failed).toBe('Verbindung unterbrochen.') // nicht erst nach 20 s
    const neu = FakeWs.all[1]
    neu.serverOpen()
    expect(neu.sent[0]).toMatchObject({ t: 'auth', token: 'geheim' })
    neu.serverSend({ t: 'hello', v: 1, pc: 'FAKE-PC', clientId: 'c1' })
    expect(c.state).toBe('connected')
    expect(readies).toEqual([false, true])
  })

  it('Antwort kommt (auch "nicht erlaubt" eines alten PCs) -> Verbindung bleibt, kein neuer Socket', () => {
    vi.useFakeTimers()
    const { c, ws } = connected()
    c.retryNow()
    const id = ws.pings()[0].id
    ws.serverSend({ t: 'res', id, ok: false, error: 'Nicht erlaubt über Fernzugriff: remote:ping' })
    vi.advanceTimersByTime(5000)
    expect(FakeWs.all).toHaveLength(1)
    expect(c.state).toBe('connected')
    // naechstes Resume prueft erneut
    c.retryNow()
    expect(ws.pings()).toHaveLength(2)
    ws.serverSend({ t: 'res', id: ws.pings()[1].id, ok: true, value: { t: 1 } })
    vi.advanceTimersByTime(5000)
    expect(FakeWs.all).toHaveLength(1)
  })

  it('Verbindung bricht waehrend des Lebenszeichens selbst ab -> normaler Neuaufbau, kein zweiter Socket durch die Frist', () => {
    vi.useFakeTimers()
    const { c, ws } = connected()
    c.retryNow()
    ws.readyState = 3
    ws.onclose?.({ code: 1006 })
    expect(c.state).toBe('reconnecting')
    vi.advanceTimersByTime(1500) // Frist des alten Lebenszeichens: wirkungslos (Backoff-Timer 60 s laeuft)
    expect(FakeWs.all).toHaveLength(1)
    c.retryNow() // Resume ohne Socket -> genau ein neuer
    expect(FakeWs.all).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// (b) Neuverbinden ohne Tokenverlust
// ---------------------------------------------------------------------------
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r }); return { promise, resolve } }

/** Client, dessen Antworten der Test einzeln freigibt; Ereignisse wie vom PC. */
class ScriptClient implements RemoteClient {
  state: ConnState = 'connected'
  hello: HelloInfo | null = { v: 1, pc: 'BEISPIEL-PC', clientId: 'c1' }
  lastError: string | null = null
  calls = new Map<string, Deferred<unknown>[]>()
  private subs = new Map<string, Set<(p: unknown) => void>>()
  private ready = new Set<(h: HelloInfo, re: boolean) => void>()
  connect(): void { /* nichts */ }
  close(): void { /* nichts */ }
  call<T>(ch: string): Promise<T> {
    const d = deferred<unknown>()
    const list = this.calls.get(ch) ?? []
    list.push(d)
    this.calls.set(ch, list)
    return d.promise as Promise<T>
  }
  answer(ch: string, v: unknown): void { const d = this.calls.get(ch)?.shift(); if (!d) throw new Error(`kein offener Aufruf ${ch}`); d.resolve(v) }
  on(ch: string, fn: (p: unknown) => void): () => void { const s = this.subs.get(ch) ?? new Set(); s.add(fn); this.subs.set(ch, s); return () => s.delete(fn) }
  onState(): () => void { return () => undefined }
  onReady(fn: (h: HelloInfo, re: boolean) => void): () => void { this.ready.add(fn); return () => this.ready.delete(fn) }
  emit(ch: string, p: unknown): void { this.subs.get(ch)?.forEach((f) => f(p)) }
  becomeReady(re: boolean): void { this.ready.forEach((f) => f(this.hello!, re)) }
}
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve() }
const session = (msgs: Session['messages'] = []): Session => ({ id: 's1', title: 'Erfundene Unterhaltung', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: msgs, stats: null })
const tok = (text: string, runId = 'r1'): RunEvent => ({ type: 'token', runId, text, channel: 'content' })
const running = [{ runId: 'r1', sessionId: 's1', title: 't', status: 'running' as const, startedAt: 1, verifyGreen: false }]

describe('(b) Neuverbinden: Tokens zwischen Snapshot und SESSION_GET gehen nicht verloren', () => {
  beforeEach(() => resetForTests())

  it('Snapshot-Stand sofort, spaetere Tokens haengen an, SESSION_GET ueberschreibt den Live-Text nicht', async () => {
    const c = new ScriptClient()
    attachClient(c, { pcName: 'BEISPIEL-PC' })
    // offene Sitzung mit laufendem Auftrag vor dem Abbruch (Live-Text bis "Hal")
    set({ session: session(), activeRunId: 'r1', liveContent: 'Hal', runs: running, screen: 'chat' })
    c.becomeReady(true)
    await flush()
    const snap: RemoteSnapshot = { runs: running, permissions: [], live: { r1: { content: 'Hallo W', reasoning: '', step: null } } }
    c.answer(CH.REMOTE_SNAPSHOT, snap)
    await flush()
    expect(getState().liveContent).toBe('Hallo W') // sofort der Stand des PCs
    c.emit(CH.RUN_EVENT, tok('el')) // waehrend SESSION_LIST/SESSION_GET noch laufen
    c.answer(CH.SESSION_LIST, [])
    c.answer(CH.PROJECTS_LIST, [])
    await flush()
    c.emit(CH.RUN_EVENT, tok('t'))
    expect(c.calls.get(CH.SESSION_GET)?.length).toBe(1)
    c.answer(CH.SESSION_GET, session([{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 2 }]))
    await flush()
    expect(getState().liveContent).toBe('Hallo Welt') // vorher: "Hallo W" (el und t verloren)
    expect(getState().activeRunId).toBe('r1')
    expect(getState().session?.messages).toHaveLength(1)
    c.emit(CH.RUN_EVENT, tok('!'))
    expect(getState().liveContent).toBe('Hallo Welt!')
  })

  it('Lauf endet zwischen Snapshot und SESSION_GET -> bleibt beendet (nicht wieder "laufend" mit altem Text)', async () => {
    const c = new ScriptClient()
    attachClient(c, { pcName: 'BEISPIEL-PC' })
    set({ session: session(), activeRunId: 'r1', liveContent: '', runs: running, screen: 'chat' })
    c.becomeReady(true)
    await flush()
    c.answer(CH.REMOTE_SNAPSHOT, { runs: running, permissions: [], live: { r1: { content: 'Fertig.', reasoning: '', step: null } } })
    await flush()
    c.emit(CH.RUN_EVENT, { type: 'message', runId: 'r1', message: { role: 'assistant', content: 'Fertig.', createdAt: 3 } } as RunEvent)
    c.emit(CH.RUN_EVENT, { type: 'done', runId: 'r1', status: 'success', finalMessage: 'Fertig.', verifyGreen: true } as RunEvent)
    c.answer(CH.SESSION_LIST, [])
    c.answer(CH.PROJECTS_LIST, [])
    await flush()
    // zwei SESSION_GET offen: Nachladen nach "done" und das Oeffnen der Sitzung nach dem Neuverbinden - beide beantworten
    const fresh = session([{ role: 'user', content: 'Erfundene Aufgabe', createdAt: 2 }, { role: 'assistant', content: 'Fertig.', createdAt: 3 }])
    expect(c.calls.get(CH.SESSION_GET)?.length).toBe(2)
    while (c.calls.get(CH.SESSION_GET)?.length) { c.answer(CH.SESSION_GET, fresh); await flush() }
    expect(getState().activeRunId).toBeNull()
    expect(getState().liveContent).toBe('')
    expect(getState().session?.messages.map((m) => m.content)).toEqual(['Erfundene Aufgabe', 'Fertig.'])
  })

  it('Auftrag lief beim Abbruch, ist laut Snapshot schon vorbei -> kein laufender Auftrag, kein alter Live-Text', async () => {
    const c = new ScriptClient()
    attachClient(c, { pcName: 'BEISPIEL-PC' })
    set({ session: session(), activeRunId: 'r1', liveContent: 'Alter Text', runs: running, screen: 'chat', waitSince: 5 })
    c.becomeReady(true)
    await flush()
    c.answer(CH.REMOTE_SNAPSHOT, { runs: [{ ...running[0], status: 'success' }], permissions: [], live: {} })
    await flush()
    expect(getState().activeRunId).toBeNull()
    expect(getState().liveContent).toBe('')
    expect(getState().waitSince).toBeNull()
  })
})

describe('Welle 15 Punkt 8: Modell-Hinweis in der App', () => {
  it('model_fallback: Hinweis als Toast, Modell der offenen Unterhaltung wird das genutzte', () => {
    const s = { ...initialState, session: session(), activeRunId: 'r1', runs: running, model: 'Qwen3.8-27B-lokal' }
    const r = reduceEvent(s, { type: 'model_fallback', runId: 'r1', wanted: 'Qwen3.8-27B-lokal', used: 'qwen-linux-erfunden', text: 'Modell „Qwen3.8-27B-lokal“ gibt es auf dem Modell-Server nicht – Forge nutzt „qwen-linux-erfunden“.' })
    expect(r.effects.toast).toEqual({ text: 'Modell „Qwen3.8-27B-lokal“ gibt es auf dem Modell-Server nicht – Forge nutzt „qwen-linux-erfunden“.', kind: 'info' })
    expect(r.patch.model).toBe('qwen-linux-erfunden')
    expect(r.patch.session?.model).toBe('qwen-linux-erfunden')
    const other = reduceEvent({ ...s, activeRunId: null, runs: [] }, { type: 'model_fallback', runId: 'r-anders', wanted: 'a', used: 'b', text: 'x' })
    expect(other.patch).toEqual({})
    expect(other.effects.toast?.text).toBe('x')
  })
})
