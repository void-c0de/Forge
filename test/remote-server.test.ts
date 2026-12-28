// Fernzugriff: RemoteServer ohne Electron mit erfundenen Handlern und echtem ws-Client pruefen.
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { RemoteServer, isPrivateAddress, redactSettings, tokenMatches, pairingLink, ALLOWED_CALLS, FORWARD_EVENTS, checkRemoteVerifySet, sameDevice, CLOSE_REPLACED } from '../src/main/remote'
import { IPC } from '../src/core/ipc-channels'
import type { Handler } from '../src/main/bus'

const TOKEN = 'test-token-erfunden-1234567890'

function makeServer(over: Partial<{ lanOnly: boolean }> = {}) {
  const settings = { remote: { enabled: true, port: 0, token: TOKEN, lanOnly: over.lanOnly ?? true }, model: { apiKey: 'geheim', model: 'demo' } }
  const handlers = new Map<string, Handler>()
  handlers.set(IPC.SESSION_LIST, (async () => [{ id: 's1', title: 'Demo' }]) as Handler)
  handlers.set(IPC.SETTINGS_GET, (async () => settings) as Handler)
  handlers.set(IPC.RUN_LIST, (async () => []) as Handler)
  const broadcasts: string[] = []
  const srv = new RemoteServer({
    getSettings: () => settings as never,
    handlers,
    broadcast: (ch) => { broadcasts.push(ch) },
    pendingPermissions: () => []
  })
  return { srv, settings, broadcasts, handlers }
}

let current: RemoteServer | null = null
afterEach(async () => { await current?.stop(); current = null })

function connect(port: number): Promise<{ ws: WebSocket; next: () => Promise<Record<string, unknown>>; closed: Promise<number> }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`)
  const queue: Record<string, unknown>[] = []
  const waiters: ((m: Record<string, unknown>) => void)[] = []
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); const w = waiters.shift(); if (w) w(m); else queue.push(m) })
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)))
  const next = (): Promise<Record<string, unknown>> => queue.length ? Promise.resolve(queue.shift()!) : new Promise((r) => waiters.push(r))
  return new Promise((resolve, reject) => { ws.once('open', () => resolve({ ws, next, closed })); ws.once('error', reject) })
}

async function started(over: Partial<{ lanOnly: boolean }> = {}) {
  const s = makeServer(over)
  current = s.srv
  const st = await s.srv.apply()
  expect(st.listening).toBe(true)
  return { ...s, port: st.port }
}

describe('RemoteServer', () => {
  it('falsches Token -> denied und Verbindung zu', async () => {
    const { port } = await started()
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: 'falsch', device: 'Test' }))
    const m = await c.next()
    expect(m.t).toBe('denied')
    expect(await c.closed).toBe(4007)
  })

  it('richtiges Token -> hello, erlaubter Aufruf ok, gesperrter Kanal abgelehnt, Ereignisse kommen an', async () => {
    const { srv, port } = await started()
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy' }))
    const hello = await c.next()
    expect(hello.t).toBe('hello')
    expect(typeof hello.clientId).toBe('string')
    expect(srv.status().clients.map((x) => x.device)).toEqual(['Testhandy'])

    c.ws.send(JSON.stringify({ t: 'call', id: 1, ch: IPC.SESSION_LIST, args: [] }))
    expect(await c.next()).toEqual({ t: 'res', id: 1, ok: true, value: [{ id: 's1', title: 'Demo' }] })

    c.ws.send(JSON.stringify({ t: 'call', id: 2, ch: 'window:close', args: [] }))
    const denied = await c.next()
    expect(denied.ok).toBe(false)
    expect(String(denied.error)).toMatch(/Nicht erlaubt/)

    c.ws.send(JSON.stringify({ t: 'call', id: 3, ch: IPC.SETTINGS_GET, args: [] }))
    const set = (await c.next()).value as { remote: { token: string }; model: { apiKey: string } }
    expect(set.remote.token).toBe('')
    expect(set.model.apiKey).toBe('')

    srv.forward(IPC.RUN_EVENT, { type: 'token', runId: 'r1', channel: 'content', text: 'Hallo' })
    expect(await c.next()).toEqual({ t: 'ev', ch: IPC.RUN_EVENT, payload: { type: 'token', runId: 'r1', channel: 'content', text: 'Hallo' } })

    c.ws.send(JSON.stringify({ t: 'call', id: 4, ch: IPC.REMOTE_SNAPSHOT, args: [] }))
    const snap = (await c.next()).value as { live: Record<string, { content: string }> }
    expect(snap.live['r1']?.content).toBe('Hallo')
    c.ws.close()
  })

  it('Etappen-Fix: Snapshot enthaelt den aktuellen Etappen-/Notizblock-Stand laufender Auftraege, nach dem Ende nicht mehr', async () => {
    const { srv, port } = await started()
    const task = (i: number, status: 'open' | 'running' | 'done') => ({ id: `t${i}`, title: `Etappe ${i}`, files: [`src/d${i}.ts`], status })
    // Ereignisse ohne verbundenes Geraet (Handy schlief) - der Stand wird trotzdem gefuehrt
    srv.forward(IPC.RUN_EVENT, { type: 'tasks', runId: 'r1', tasks: [task(1, 'running'), task(2, 'open')] })
    srv.forward(IPC.RUN_EVENT, { type: 'tasks', runId: 'r1', tasks: [task(1, 'done'), task(2, 'running')] })
    srv.forward(IPC.RUN_EVENT, { type: 'notes', runId: 'r1', text: '- [x] erfunden' })
    srv.forward(IPC.RUN_EVENT, { type: 'tasks', runId: 'r2', tasks: [task(1, 'running')], todo: true })
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy' }))
    expect((await c.next()).t).toBe('hello')
    c.ws.send(JSON.stringify({ t: 'call', id: 1, ch: IPC.REMOTE_SNAPSHOT, args: [] }))
    const snap = (await c.next()).value as { stages: Record<string, { tasks: { status: string }[]; todo?: boolean }>; notes: Record<string, string> }
    expect(snap.stages['r1'].tasks.map((t) => t.status)).toEqual(['done', 'running'])
    expect(snap.stages['r2'].todo).toBe(true)
    expect(snap.notes['r1']).toBe('- [x] erfunden')
    srv.forward(IPC.RUN_EVENT, { type: 'done', runId: 'r1', status: 'success', finalMessage: '', verifyGreen: true })
    srv.forward(IPC.RUN_EVENT, { type: 'error', runId: 'r2', message: 'erfunden', fatal: true })
    await c.next(); await c.next()
    c.ws.send(JSON.stringify({ t: 'call', id: 2, ch: IPC.REMOTE_SNAPSHOT, args: [] }))
    const after = (await c.next()).value as { stages: Record<string, unknown>; notes: Record<string, string> }
    expect(after.stages).toEqual({})
    expect(after.notes).toEqual({})
    c.ws.close()
  })

  it('kick trennt das Geraet', async () => {
    const { srv, port } = await started()
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'X' }))
    const hello = await c.next()
    srv.kick(String(hello.clientId))
    expect(await c.closed).toBe(4002)
  })

  it('lanOnly laesst Loopback zu; aus = ebenfalls erreichbar', async () => {
    const { port } = await started({ lanOnly: false })
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN }))
    expect((await c.next()).t).toBe('hello')
    c.ws.close()
  })

  it('dasselbe Geraet meldet sich neu an -> alte Verbindung wird ersetzt (4008), Ereignisse nur einmal', async () => {
    const { srv, port } = await started()
    const alt = await connect(port)
    alt.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-1' }))
    expect((await alt.next()).t).toBe('hello')
    const anderes = await connect(port)
    anderes.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-2' }))
    expect((await anderes.next()).t).toBe('hello')
    const neu = await connect(port)
    neu.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-1' }))
    const hello = await neu.next()
    expect(hello.t).toBe('hello')
    expect(await alt.closed).toBe(CLOSE_REPLACED)
    // anderes Geraet (gleicher Name, andere Kennung) bleibt verbunden
    const ids = srv.status().clients.map((c) => c.id)
    expect(ids.length).toBe(2)
    expect(ids).toContain(String(hello.clientId))
    srv.forward(IPC.RUN_EVENT, { type: 'token', runId: 'r9', channel: 'content', text: 'einmal' })
    expect((await neu.next()).payload).toMatchObject({ text: 'einmal' })
    expect((await anderes.next()).payload).toMatchObject({ text: 'einmal' })
    neu.ws.close()
    anderes.ws.close()
  })

  it('ersetzte Verbindung fuehrt keine Aufrufe mehr aus (nur die neue)', async () => {
    const { port, handlers } = await started()
    let n = 0
    handlers.set(IPC.SESSION_LIST, (async () => { n++; return [] }) as Handler)
    const alt = await connect(port)
    alt.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-7' }))
    expect((await alt.next()).t).toBe('hello')
    // Alter Socket bekommt das Schliessen (4008) noch nicht mit und sendet weiter - wie ein Handy, das gerade aufwacht
    alt.ws.pause()
    try {
      const neu = await connect(port)
      neu.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-7' }))
      expect((await neu.next()).t).toBe('hello')
      alt.ws.send(JSON.stringify({ t: 'call', id: 'alt-1', ch: IPC.SESSION_LIST, args: [] }))
      neu.ws.send(JSON.stringify({ t: 'call', id: 'neu-1', ch: IPC.SESSION_LIST, args: [] }))
      expect(await neu.next()).toMatchObject({ t: 'res', id: 'neu-1', ok: true })
      await new Promise((r) => setTimeout(r, 80))
      expect(n).toBe(1)
      alt.ws.resume()
      expect(await alt.closed).toBe(CLOSE_REPLACED)
      neu.ws.close()
    } finally {
      alt.ws.terminate() // sonst wartet srv.stop() bei einem Fehlschlag auf den pausierten Socket
    }
  })

  it('gleiche Kennung, anderes Handy-Modell (Speicher per Sicherung kopiert) -> beide bleiben verbunden', async () => {
    const { srv, port } = await started()
    const a = await connect(port)
    a.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Pixel 7', deviceId: 'geraet-erfunden-kopie' }))
    expect((await a.next()).t).toBe('hello')
    const b = await connect(port)
    b.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Galaxy S24', deviceId: 'geraet-erfunden-kopie' }))
    expect((await b.next()).t).toBe('hello')
    expect(srv.status().clients.length).toBe(2)
    a.ws.close()
    b.ws.close()
  })

  it('alte App ohne Kennung: gleicher Name + gleiche Adresse ersetzt', async () => {
    const { srv, port } = await started()
    const alt = await connect(port)
    alt.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Altes Handy' }))
    expect((await alt.next()).t).toBe('hello')
    const neu = await connect(port)
    neu.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Altes Handy' }))
    expect((await neu.next()).t).toBe('hello')
    expect(await alt.closed).toBe(CLOSE_REPLACED)
    expect(srv.status().clients.map((c) => c.device)).toEqual(['Altes Handy'])
    neu.ws.close()
  })

  it('aus -> kein Lauschen', async () => {
    const s = makeServer()
    current = s.srv
    s.settings.remote.enabled = false
    expect((await s.srv.apply()).listening).toBe(false)
  })
})

describe('Hilfsfunktionen', () => {
  it('isPrivateAddress', () => {
    for (const a of ['192.168.178.20', '10.0.0.1', '172.16.5.4', '172.31.0.1', '127.0.0.1', '::1', '::ffff:192.168.1.2', 'fd00::1', 'fe80::1%eth0', '100.64.0.1', '169.254.1.1']) expect(isPrivateAddress(a), a).toBe(true)
    for (const a of ['8.8.8.8', '172.32.0.1', '2001:db8::1', '100.128.0.1', '', undefined, 'abc']) expect(isPrivateAddress(a as string), String(a)).toBe(false)
  })
  it('tokenMatches / redactSettings / pairingLink', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true)
    expect(tokenMatches('abd', 'abc')).toBe(false)
    expect(tokenMatches(5, 'abc')).toBe(false)
    expect(tokenMatches('', '')).toBe(false)
    const orig = { remote: { token: 't' }, model: { apiKey: 'k' } }
    expect(redactSettings(orig)).toEqual({ remote: { token: '' }, model: { apiKey: '' } })
    expect(orig.remote.token).toBe('t')
    expect(pairingLink('192.168.1.2', 7420, 'tok', 'PC')).toBe('forge://pair?h=192.168.1.2&p=7420&t=tok&n=PC')
  })
  it('Freigabeliste: neue App-Kanaele frei, gefaehrliche gesperrt', () => {
    for (const ch of [IPC.VERIFY_PROMPT, IPC.VERIFY_SET, IPC.RUN_GIT_COMMIT, IPC.RUN_GIT_UNDO, IPC.RUN_PREWARM, IPC.PROJECT_REMOVE, IPC.PROJECT_DELETE]) expect(ALLOWED_CALLS.has(ch), ch).toBe(true)
    for (const ch of [IPC.PROJECT_PICK, 'app:relaunch', 'datadir:set', 'windata:mount']) expect(ALLOWED_CALLS.has(ch), ch).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.SETTINGS_CHANGED)).toBe(true)
  })
  it('sameDevice: Kennung hat Vorrang, ohne Kennung Name + Adresse', () => {
    const base = { device: 'Pixel', address: '192.168.178.30' }
    expect(sameDevice({ ...base, deviceId: 'a' }, { ...base, deviceId: 'a' })).toBe(true)
    expect(sameDevice({ ...base, deviceId: 'a' }, { ...base, deviceId: 'b' })).toBe(false)
    expect(sameDevice({ ...base, deviceId: 'a' }, base)).toBe(false)
    // Adresse darf wechseln (WLAN -> VPN), der Name nicht (kopierte Kennung auf anderem Handy)
    expect(sameDevice({ ...base, deviceId: 'a' }, { ...base, deviceId: 'a', address: '10.0.0.5' })).toBe(true)
    expect(sameDevice({ ...base, deviceId: 'a' }, { ...base, deviceId: 'a', device: 'Galaxy' })).toBe(false)
    expect(sameDevice(base, { ...base })).toBe(true)
    expect(sameDevice(base, { ...base, address: '192.168.178.31' })).toBe(false)
    expect(sameDevice(base, { ...base, device: 'Galaxy' })).toBe(false)
  })
  it('verify:set aus der Ferne nur "Nie fragen"', () => {
    expect(() => checkRemoteVerifySet({ sessionId: 's', never: true })).not.toThrow()
    expect(() => checkRemoteVerifySet({ sessionId: 's', command: 'rm -rf x' })).toThrow()
    expect(() => checkRemoteVerifySet({ sessionId: 's', never: true, command: 'npm test' })).toThrow()
    expect(() => checkRemoteVerifySet(undefined)).toThrow()
    // Welle 74: der von Forge gemerkte laesst sich vergessen und aendern (gibt keine Rechte), forge.json schreibt die App nie
    expect(() => checkRemoteVerifySet({ sessionId: 's', forget: true })).not.toThrow()
    expect(() => checkRemoteVerifySet({ cwd: '/p', merken: 'npm test' })).not.toThrow()
    for (const o of [{ sessionId: 's', merken: ' ' }, { sessionId: 's', merken: 'npm test', command: 'npm test' }, { sessionId: 's', forget: true, command: 'x' }, { sessionId: 's', merken: 1 }, { sessionId: 's', remember: 'npm test' }]) expect(() => checkRemoteVerifySet(o)).toThrow()
  })
})

describe('Welle 15 (App): pushToDevice - Nachricht an genau ein Geraet', () => {
  it('nur an das angemeldete Geraet, nicht an andere; unbekannt/getrennt -> Fehler; oeffentliche Adresse -> nicht gesendet', async () => {
    const logs: string[] = []
    const { srv, port } = await started()
    ;(srv as unknown as { deps: { log?: (m: string) => void } }).deps.log = (m) => logs.push(m)
    const a = await connect(port)
    a.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Handy A', deviceId: 'geraet-a-erfunden' }))
    const helloA = await a.next()
    const b = await connect(port)
    b.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Handy B', deviceId: 'geraet-b-erfunden' }))
    await b.next()
    const payload = { token: 'github_pat_ERFUNDEN_push_1', pc: 'TEST-PC' }
    expect(srv.pushToDevice(String(helloA.clientId), IPC.UPDATE_TOKEN_PUSH, payload)).toEqual({ device: 'Handy A' })
    expect(await a.next()).toEqual({ t: 'ev', ch: IPC.UPDATE_TOKEN_PUSH, payload })
    // B bekommt nichts: das naechste Ereignis an B ist ein normales forward
    srv.forward(IPC.SESSIONS_CHANGED, null)
    expect(await b.next()).toEqual({ t: 'ev', ch: IPC.SESSIONS_CHANGED, payload: null })
    expect(logs.join('\n')).not.toContain('github_pat_')
    expect(() => srv.pushToDevice('gibt-es-nicht', IPC.UPDATE_TOKEN_PUSH, payload)).toThrow(/nicht mehr verbunden/)
    // Verbindung ueber eine oeffentliche Adresse (lanOnly aus): nicht senden (ws:// waere unverschluesselt)
    const clients = (srv as unknown as { clients: Map<string, { address: string }> }).clients
    clients.get(String(helloA.clientId))!.address = '203.0.113.7'
    expect(() => srv.pushToDevice(String(helloA.clientId), IPC.UPDATE_TOKEN_PUSH, payload)).toThrow(/nicht über Heimnetz\/VPN/)
    a.ws.close(); b.ws.close()
  })

  it('weder aus der App aufrufbar noch per forward weitergeleitet', async () => {
    expect(ALLOWED_CALLS.has(IPC.UPDATE_SEND_TOKEN)).toBe(false)
    expect(FORWARD_EVENTS.has(IPC.UPDATE_TOKEN_PUSH)).toBe(false)
    const { srv, port } = await started()
    const c = await connect(port)
    c.ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy' }))
    await c.next()
    c.ws.send(JSON.stringify({ t: 'call', id: 9, ch: IPC.UPDATE_SEND_TOKEN, args: [{ clientId: 'x' }] }))
    expect(String((await c.next()).error)).toMatch(/Nicht erlaubt/)
    srv.forward(IPC.UPDATE_TOKEN_PUSH, { token: 'github_pat_ERFUNDEN_forward' })
    srv.forward(IPC.SESSIONS_CHANGED, null)
    expect((await c.next()).ch).toBe(IPC.SESSIONS_CHANGED)
    c.ws.close()
  })
})
