// Welle 74 "verbinden": Zustand und Funktionen fuer die Bildschirme (state/verbindung.ts) mit echtem Socket auf 127.0.0.1, einem
// kleinen Test-PC nach dem echten Protokoll und einer Test-Suche statt Android. Alle Daten erfunden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import type { AddressInfo } from 'node:net'

const speicher = new Map<string, string>()
vi.mock('@capacitor/preferences', () => ({ Preferences: {
  get: async ({ key }: { key: string }) => ({ value: speicher.get(key) ?? null }),
  set: async ({ key, value }: { key: string; value: string }) => { speicher.set(key, value) },
  remove: async ({ key }: { key: string }) => { speicher.delete(key) }
} }))

import { Anmeldung, type Siegel } from '../../src/main/remote-anmeldung'
import { Finder, pruefeFund, type FindenApi, type FundRoh } from '../src/lib/finden'
import { loescheChats, MAX_CHATS, merkbar } from '../src/lib/chatliste'
import type { WsCtor } from '../src/lib/client'
import { andereSuchen, appHinten, appVorn, getClient, getState, go, jetztSuchen, koppelnMit, koppelnStimmt, pairWith, resetForTests, trennen, verbindungStarten, verbindungsText, vergiss, wechsleZu } from '../src/state/store'
import { verbindungFuerTests } from '../src/state/verbindung'
import type { SessionSummary } from '../src/lib/types'

const PCID = '0123456789abcdef'.repeat(2)
const bis = async (f: () => boolean, ms = 4000): Promise<void> => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`Zeitlimit: ${JSON.stringify(getState().verbindung)}`); await new Promise((r) => setTimeout(r, 5)) } }

class TestSuche implements FindenApi {
  f = new Map<string, (x: unknown) => void>()
  an = false
  starts = 0
  art = 'wlan'
  async netz(): Promise<unknown> { return { art: this.art } }
  async start(): Promise<void> { this.an = true; this.starts++ }
  async stop(): Promise<void> { this.an = false }
  async addListener(e: string, f: (x: unknown) => void): Promise<{ remove: () => Promise<void> }> { this.f.set(e, f); return { remove: async () => undefined } }
  fund(host: string, port: number, o: Partial<FundRoh> & { id?: string } = {}): void { this.f.get('gefunden')?.({ dienst: `Forge ${o.id ?? PCID}`, host, port, txt: { v: '2', id: o.id ?? PCID, n: 'BEISPIEL-PC' }, ...o }) }
}
interface TestPc { port: number; token: string; zu: () => Promise<void>; verbunden: () => number; weg: () => void }
const offen: TestPc[] = []
async function testPc(token = 'token-a-erfunden', host = '127.0.0.1', id = PCID, name = 'BEISPIEL-PC'): Promise<TestPc> {
  const wss = new WebSocketServer({ port: 0, host })
  await new Promise((r) => wss.once('listening', r))
  const drin = new Set<NodeWs>()
  const pc: TestPc = { port: (wss.address() as AddressInfo).port, token, verbunden: () => drin.size, weg: () => wss.clients.forEach((c) => c.terminate()), zu: () => new Promise((r) => { wss.clients.forEach((c) => c.terminate()); wss.close(() => r()) }) }
  wss.on('connection', (ws) => {
    let a: Anmeldung | null = null
    let s: Siegel | null = null
    ws.on('close', () => drin.delete(ws))
    ws.on('message', (d: Buffer) => {
      const m = JSON.parse(s ? s.auf(d) : String(d)) as Record<string, unknown>
      if (s) {
        const werte: Record<string, unknown> = { 'session:list': [{ id: 's1', title: id === PCID ? 'Erfundener Chat' : 'Chat am Laptop', cwd: 'C:\\demo', updatedAt: 5, geheim: 'nicht merken' }], 'projects:list': ['C:\\demo'], 'remote:snapshot': { runs: [], permissions: [], live: {} } }
        ws.send(s.zu(JSON.stringify({ t: 'res', id: m.id, ok: true, value: werte[String(m.ch)] ?? null })))
      } else if ((a = a ?? Anmeldung.von(m, pc.token, id)) && m.t === 'hi') ws.send(JSON.stringify(a.frage()))
      else if (a?.stimmt(m, { device: String(m.device), deviceId: String(m.deviceId) })) {
        s = a.siegel(); drin.add(ws)
        ws.send(s.zu(JSON.stringify({ t: 'hello', v: 2, pc: name, clientId: 'c', wege: { pcId: id, name, port: pc.port, adressen: [host], namen: ['beispiel-pc.fritz.box'] } })))
      } else ws.close(4007)
    })
  })
  offen.push(pc)
  return pc
}
const v = () => getState().verbindung
let suche: TestSuche
beforeEach(async () => { await loescheChats(); speicher.clear(); resetForTests(); suche = new TestSuche(); verbindungFuerTests({ finder: new Finder(() => suche), Ws: NodeWs as unknown as WsCtor }) })
afterEach(async () => { resetForTests(); verbindungFuerTests(); for (const p of offen.splice(0)) await p.zu() })

describe('Zustand fuer die Bildschirme', () => {
  it('nie gekoppelt: sucht PCs im Heimnetz und zeigt sie; unbrauchbare Funde nicht', async () => {
    await verbindungStarten()
    expect(v().art).toBe('nie_gekoppelt')
    expect(getState().screen).toBe('pair')
    await bis(() => suche.an)
    suche.fund('192.168.178.40', 7420)
    suche.fund('203.0.113.9', 7420, { id: 'b'.repeat(32) }) // oeffentliche Adresse
    suche.fund('192.168.178.41', 7420, { id: 'keine-kennung' })
    expect(v().gefunden).toEqual([{ pcId: PCID, name: 'BEISPIEL-PC', host: '192.168.178.40', port: 7420 }])
    suche.f.get('weg')?.({ dienst: `Forge ${PCID}` })
    expect(v().gefunden).toEqual([])
    expect(pruefeFund({ dienst: 'x', host: '10.0.0.2', port: 1, txt: { id: PCID, n: '\u202eböse\n' } })?.name).toBe('böse')
  })

  it('alte Kopplung (nur Adresse + Token) nach dem Update: verbindet ohne Scannen, lernt Kennung und Wege, merkt Chats', async () => {
    const pc = await testPc()
    speicher.set('forge.pair', JSON.stringify({ host: '127.0.0.1', port: pc.port, token: pc.token, name: 'PC' }))
    await verbindungStarten()
    expect(getState().screen).toBe('sessions') // gekoppelt: nie der Koppel-Bildschirm
    expect(v().art).toBe('sucht')
    await bis(() => v().art === 'verbunden')
    expect(v()).toMatchObject({ pc: 'BEISPIEL-PC', weg: `127.0.0.1:${pc.port}`, versucht: [], fehler: null })
    await bis(() => !suche.an) // verbunden: keine Suche im Heimnetz mehr
    const k = JSON.parse(speicher.get('forge.pair')!)
    expect(k.pcId).toBe(PCID)
    expect(k.wege.map((w: { host: string }) => w.host)).toContain('beispiel-pc.fritz.box')
    await bis(() => speicher.has('forge.chatliste'))
    expect(JSON.parse(speicher.get('forge.chatliste')!)).toEqual([{ id: 's1', title: 'Erfundener Chat', cwd: 'C:\\demo', updatedAt: 5, lastUserAt: 5, zustand: 'ruhig' }])
  })

  it('PC weg: Zustand ehrlich, Chat und Kopplung bleiben; neue Adresse im Heimnetz -> von selbst wieder verbunden', async () => {
    const pc = await testPc()
    await pairWith({ host: '127.0.0.1', port: pc.port, token: pc.token, name: 'PC', pcId: PCID })
    await bis(() => v().art === 'verbunden')
    go('chat')
    await pc.zu(); offen.length = 0
    await bis(() => v().art === 'sucht')
    expect(v().zuletzt).toBeGreaterThan(Date.now() - 5000)
    await bis(() => suche.an)
    expect(getState().screen).toBe('chat')
    expect(speicher.has('forge.pair')).toBe(true)
    const neu = await testPc(pc.token, '127.0.0.2')
    suche.fund('127.0.0.2', neu.port)
    await bis(() => v().art === 'verbunden')
    expect(v().weg).toBe(`127.0.0.2:${neu.port}`)
    expect(getState().screen).toBe('chat')
  })

  it('nicht erreichbar -> "Jetzt suchen"; am Start steht die gemerkte Chat-Liste', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      speicher.set('forge.pair', JSON.stringify({ host: '127.0.0.1', port: 9, token: 't', name: 'BEISPIEL-PC', pcId: PCID, zuletzt: Date.now() - 86_400_000 }))
      speicher.set('forge.chatliste', JSON.stringify([{ id: 's1', title: 'Von gestern', cwd: '/demo', updatedAt: 1, zustand: 'ruhig' }]))
      await verbindungStarten()
      expect(getState().sessions.map((s) => s.title)).toEqual(['Von gestern'])
      expect(getState().sessionsGemerkt).toBe(true)
      for (let i = 0; i < 40 && v().art === 'sucht'; i++) { await vi.advanceTimersByTimeAsync(300); await new Promise((r) => setImmediate(r)) }
      expect(v().art).toBe('nicht_erreichbar')
      expect(v().versucht).toEqual([{ host: '127.0.0.1', port: 9, grund: 'keine_antwort' }])
      expect(verbindungsText(v())).toMatch(/^BEISPIEL-PC ist gerade nicht erreichbar\. Zuletzt verbunden gestern um /)
      suche.f.get('netz')?.({ art: 'mobil' }) // unterwegs ohne VPN: sagt, was fehlt
      expect(verbindungsText(v())).toMatch(/VPN \(WireGuard\) einschalten/)
      const n = suche.starts
      jetztSuchen()
      expect(v().art).toBe('sucht')
      await vi.advanceTimersByTimeAsync(1)
      expect(suche.starts).toBe(n + 1)
    } finally { vi.useRealTimers() }
  })

  it('Token am PC erneuert: abgelehnt, Kopplung bleibt bis zum neuen Koppeln', async () => {
    const pc = await testPc('neuer-token')
    await pairWith({ host: '127.0.0.1', port: pc.port, token: 'alter-token', name: 'PC', pcId: PCID })
    await bis(() => v().art === 'abgelehnt', 9000)
    expect(v().fehler).toMatch(/neu koppeln/)
    expect(speicher.has('forge.pair')).toBe(true)
    await pairWith({ host: '127.0.0.1', port: pc.port, token: 'neuer-token', name: 'PC', pcId: PCID })
    await bis(() => v().art === 'verbunden')
  }, 12_000)

  it('Hintergrund ohne Auftrag: keine Suche, kein Versuch; vorn geht es sofort weiter', async () => {
    const pc = await testPc()
    await pairWith({ host: '127.0.0.1', port: pc.port, token: pc.token, name: 'PC', pcId: PCID })
    await bis(() => v().art === 'verbunden')
    pc.weg()
    await bis(() => v().art === 'sucht')
    appHinten()
    await bis(() => !suche.an)
    await new Promise((r) => setTimeout(r, 2300)) // laenger als die erste Pause
    expect(pc.verbunden()).toBe(0)
    appVorn()
    await bis(() => v().art === 'verbunden')
  }, 10_000)

  it('trennen(): Kopplung und gemerkte Chats weg, App-Update bleibt', async () => {
    const pc = await testPc()
    await pairWith({ host: '127.0.0.1', port: pc.port, token: pc.token, name: 'PC', pcId: PCID })
    await bis(() => v().art === 'verbunden' && speicher.has('forge.chatliste'))
    await trennen()
    expect(v().art).toBe('nie_gekoppelt')
    expect(getClient()).toBeNull()
    expect(speicher.has('forge.pair') || speicher.has('forge.chatliste')).toBe(false)
    expect(getState().sessions).toEqual([])
    await bis(() => pc.verbunden() === 0)
  })

  it('gemerkte Chats: hoechstens 50, nur Titel, Projekt, Zustand und die Zeit zum Einordnen', () => {
    const viele = Array.from({ length: 80 }, (_x, i) => ({ id: `s${i}`, title: `T${i}`, cwd: '/p', updatedAt: i, project: '/p', messages: ['geheim'], tags: ['x'] })) as unknown as SessionSummary[]
    const m = merkbar(viele, [{ runId: 'r', sessionId: 's79', status: 'running' } as never])
    expect(m).toHaveLength(MAX_CHATS)
    expect(m[0]).toEqual({ id: 's79', title: 'T79', cwd: '/p', project: '/p', updatedAt: 79, lastUserAt: 79, zustand: 'laeuft' })
    expect(JSON.stringify(m)).not.toContain('geheim')
  })
})

describe('Koppeln per Antippen: zweimal bestaetigen', () => {
  /** Nachgemachter PC: hat Kennung und Namen aus der Ansage abgeschrieben und "erlaubt" sofort mit eigenem Token. */
  async function nachgemacht(): Promise<number> {
    const { createCipheriv, createECDH, createHash, hkdfSync, randomBytes } = await import('node:crypto')
    const { koppelProtokoll, koppelZweck } = await import('../../src/core/remote-sicher')
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise((r) => wss.once('listening', r))
    offen.push({ zu: () => new Promise((r) => { wss.clients.forEach((c) => c.terminate()); wss.close(() => r()) }) } as TestPc)
    wss.on('connection', (ws) => {
      const e = createECDH('prime256v1'); const kPc = e.generateKeys().toString('base64url'); const nPc = 'n'.repeat(43)
      let erste: Record<string, string> = {}
      ws.on('message', (d) => {
        const m = JSON.parse(String(d)) as Record<string, string>
        if (m.t === 'koppeln') { erste = m; ws.send(JSON.stringify({ t: 'koppeln', pcId: PCID, k: kPc, n: nPc })); return }
        const prot = koppelProtokoll({ pcId: PCID, kApp: m.k, nApp: m.n, kPc, nPc, device: erste.device, deviceId: erste.deviceId })
        const key = Buffer.from(hkdfSync('sha256', e.computeSecret(Buffer.from(m.k, 'base64url')), createHash('sha256').update(prot).digest(), koppelZweck, 32))
        const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(prot))
        const daten = Buffer.concat([c.update(JSON.stringify({ token: 'token-des-angreifers', pcId: PCID, name: 'BEISPIEL-PC', port: 1, adressen: [], namen: [] })), c.final(), c.getAuthTag()])
        ws.send(JSON.stringify({ t: 'gekoppelt', iv: iv.toString('base64url'), daten: daten.toString('base64url') })); ws.close()
      })
    })
    return (wss.address() as AddressInfo).port
  }
  it('nachgemachter PC "erlaubt" sofort: ohne "Stimmt" am Handy bleibt die alte Kopplung unveraendert', async () => {
    const pc = await testPc()
    await pairWith({ host: '127.0.0.1', port: pc.port, token: pc.token, name: 'PC', pcId: PCID })
    await bis(() => v().art === 'verbunden')
    const vorher = JSON.parse(speicher.get('forge.pair')!)
    const fertig = koppelnMit({ pcId: PCID, name: 'BEISPIEL-PC', host: '127.0.0.1', port: await nachgemacht() })
    await bis(() => !!v().koppeln?.erlaubt)
    await new Promise((r) => setTimeout(r, 60))
    expect(v().koppeln?.code).toMatch(/^\d{6}$/)
    expect(JSON.parse(speicher.get('forge.pair')!).token).toBe(vorher.token)
    koppelnStimmt(false)
    expect(await fertig).toBe(false)
    expect(v()).toMatchObject({ art: 'verbunden', koppeln: null })
    expect(v().fehler).toMatch(/nicht dieselbe Zahl/)
    expect(JSON.parse(speicher.get('forge.pair')!).token).toBe(vorher.token)
  })
  it('mit "Stimmt" wird gekoppelt', async () => {
    const fertig = koppelnMit({ pcId: PCID, name: 'BEISPIEL-PC', host: '127.0.0.1', port: await nachgemacht() })
    await bis(() => !!v().koppeln?.code)
    koppelnStimmt(true)
    expect(await fertig).toBe(true)
    expect(JSON.parse(speicher.get('forge.pair')!).token).toBe('token-des-angreifers') // (hier spielt der Test-PC den echten)
  })
})

describe('Mehrere PCs', () => {
  const B = 'fedcba9876543210'.repeat(2)
  const beide = async (): Promise<[TestPc, TestPc]> => {
    const a = await testPc()
    const b = await testPc('token-b-erfunden', '127.0.0.1', B, 'LAPTOP')
    await pairWith({ host: '127.0.0.1', port: a.port, token: a.token, name: 'BEISPIEL-PC', pcId: PCID })
    await bis(() => v().art === 'verbunden' && speicher.has('forge.chatliste'))
    await pairWith({ host: '127.0.0.1', port: b.port, token: b.token, name: 'LAPTOP', pcId: B })
    await bis(() => v().art === 'verbunden' && getState().sessions[0]?.title === 'Chat am Laptop')
    return [a, b]
  }
  it('ein zweiter PC kommt dazu, der erste bleibt gekoppelt; wechseln geht ohne neues Koppeln', async () => {
    const [a, b] = await beide()
    await bis(() => a.verbunden() === 0)
    expect(v().pc).toBe('LAPTOP')
    expect(v().weitere).toMatchObject([{ id: PCID, name: 'BEISPIEL-PC' }])
    expect(v().weitere[0]!.zuletzt).toBeGreaterThan(0)
    expect(await wechsleZu(PCID)).toBe(true)
    expect(getState().session).toBeNull()
    await bis(() => v().art === 'verbunden' && getState().sessions[0]?.title === 'Erfundener Chat' && !getState().sessionsGemerkt)
    await bis(() => b.verbunden() === 0)
    expect(a.verbunden()).toBe(1)
    expect(v().weitere.map((x) => x.name)).toEqual(['LAPTOP'])
    expect(await wechsleZu('gibt-es-nicht')).toBe(false)
  })
  it('der andere PC ist aus: seine gemerkte Chat-Liste steht trotzdem da, nichts vom bisherigen', async () => {
    const [a] = await beide()
    await a.zu()
    offen.splice(offen.indexOf(a), 1)
    await wechsleZu(PCID)
    expect(getState().sessions.map((x) => x.title)).toEqual(['Erfundener Chat'])
    expect(getState().sessionsGemerkt).toBe(true)
  })
  it('Neustart: beide sind noch da, verbunden wird der zuletzt gewaehlte', async () => {
    await beide()
    resetForTests()
    verbindungFuerTests({ finder: new Finder(() => suche), Ws: NodeWs as unknown as WsCtor })
    await verbindungStarten()
    await bis(() => v().art === 'verbunden')
    expect(v().pc).toBe('LAPTOP')
    expect(v().weitere.map((x) => x.name)).toEqual(['BEISPIEL-PC'])
  })
  it('einzeln trennen: der andere bleibt; trennt man den gewaehlten, ist der naechste dran; am Ende ist nichts mehr gespeichert', async () => {
    await beide()
    expect(await trennen()).toBe('BEISPIEL-PC')
    await bis(() => v().art === 'verbunden' && getState().sessions[0]?.title === 'Erfundener Chat')
    expect(v().weitere).toEqual([])
    expect(await trennen()).toBeNull()
    expect([...speicher.keys()].filter((k) => k.startsWith('forge.pair') || k.startsWith('forge.chatliste'))).toEqual([])
  })
  it('nicht gewaehlten PC vergessen: Kopplung und Chat-Liste weg, die Verbindung bleibt', async () => {
    await beide()
    await vergiss(PCID)
    expect(v().weitere).toEqual([])
    expect(v().art).toBe('verbunden')
    expect([...speicher.keys()].some((k) => k.startsWith('forge.chatliste.'))).toBe(false)
  })
  it('„Anderen PC verbinden“: sucht auch bei bestehender Verbindung im Heimnetz, sonst nicht', async () => {
    const [, b] = await beide()
    await bis(() => !suche.an)
    andereSuchen(true)
    await bis(() => suche.an)
    suche.fund('192.168.178.90', 7420, { id: 'c'.repeat(32) })
    await bis(() => v().gefunden.length === 1)
    expect(b.verbunden()).toBe(1)
    andereSuchen(false)
    await bis(() => !suche.an)
  })
  it('derselbe PC neu gekoppelt: ersetzt seine Kopplung, kein zweiter Eintrag', async () => {
    const [a] = await beide()
    await wechsleZu(PCID)
    await pairWith({ host: '127.0.0.1', port: a.port, token: a.token, name: 'BEISPIEL-PC', pcId: PCID })
    await bis(() => v().art === 'verbunden')
    expect(v().weitere.map((x) => x.name)).toEqual(['LAPTOP'])
  })
})
