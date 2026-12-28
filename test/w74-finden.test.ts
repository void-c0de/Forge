// Welle 74 "verbinden": Ansage im Heimnetz (mDNS). Pakete lesen/schreiben, Antworten, Ausschalten. Erfundene Daten, kein echtes Netz
// ausser einem Test ueber 127.0.0.1.
import { createSocket } from 'node:dgram'
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { Ansage, antwortAuf, DIENST, eintraege, lesePaket, schreibePaket, type Eintrag } from '../src/main/finden'
import { RemoteServer, isPrivateAddress } from '../src/main/remote'
import { neuePcId, pcWege } from '../src/main/remote-anmeldung'

const W = { pcId: 'ab12cd34'.repeat(4), name: 'BEISPIEL-PC', port: 7420, adressen: ['192.168.178.40', '10.8.0.2'], namen: [] }
const frage = (name: string, typ: number, id = 0): Buffer => schreibePaket({ id, antwort: false, fragen: [{ name, typ, einzeln: false }] })
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

class FalscherSocket extends EventEmitter {
  raus: { d: Buffer; port: number; an: string; ueber: string }[] = []
  gruppen: string[] = []
  zu = false
  private ueber = ''
  bind(_o: unknown, f: () => void): void { setImmediate(f) }
  addMembership(_g: string, ip: string): void { this.gruppen.push(ip) }
  setMulticastInterface(ip: string): void { this.ueber = ip }
  setMulticastTTL(): void { /* egal */ }
  setMulticastLoopback(): void { /* egal */ }
  unref(): void { /* egal */ }
  send(d: Buffer, port: number, an: string, f: () => void): void { if (this.zu) throw new Error('zu'); this.raus.push({ d, port, an, ueber: this.ueber }); setImmediate(f) }
  close(): void { this.zu = true }
}
const ansage = (s: FalscherSocket, x: object = {}): Ansage => new Ansage({ istPrivat: isPrivateAddress, socket: () => s as never, zweiteMs: 20, pauseMs: 0, ...x })

describe('Pakete', () => {
  it('Ansage hin und zurueck: Dienst, Port, Kennung, Name, Adresse - nie der Token', () => {
    const e = eintraege(W, '192.168.178.40')
    const buf = schreibePaket({ antwort: true, eintraege: [e.ptr, e.srv, e.txt, e.a] })
    const p = lesePaket(buf)!
    expect(p.antwort).toBe(true)
    expect(p.eintraege.map((x) => x.typ)).toEqual([12, 33, 16, 1])
    expect(p.eintraege[0]).toMatchObject({ name: DIENST, daten: e.srv.name })
    expect(p.eintraege[1].daten).toEqual({ port: 7420, ziel: e.a.name })
    expect(p.eintraege[2].daten).toEqual(['v=2', `id=${W.pcId}`, 'n=BEISPIEL-PC'])
    expect(p.eintraege[3].daten).toBe('192.168.178.40')
    expect(buf.toString('latin1')).not.toMatch(/token/i)
  })
  it('komprimierte Namen (so fragen andere Geraete) werden gelesen', () => {
    // _forge._tcp.local, danach dieselbe Endung als Verweis
    const a = frage(DIENST, 12)
    const kopf = Buffer.from(a)
    kopf.writeUInt16BE(2, 4)
    const zweite = Buffer.concat([Buffer.from([4]), Buffer.from('mehr'), Buffer.from([0xc0, 12]), Buffer.from([0, 33, 0, 1])])
    expect(lesePaket(Buffer.concat([kopf, zweite]))!.fragen.map((f) => f.name)).toEqual([DIENST, `mehr.${DIENST}`])
  })
  it('kaputte Pakete: nie eine Ausnahme, nie eine Endlosschleife', () => {
    expect(lesePaket(Buffer.alloc(0))).toBeNull()
    expect(lesePaket(Buffer.alloc(5))).toBeNull()
    const kreis = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), Buffer.from([0xc0, 12, 0, 12, 0, 1])])
    expect(lesePaket(kreis)).toBeNull()
    const gut = schreibePaket({ antwort: true, eintraege: Object.values(eintraege(W, '10.0.0.1')) })
    let z = 7
    for (let i = 0; i < 3000; i++) {
      const b = Buffer.from(gut.subarray(0, (z = (z * 1103515245 + 12345) & 0x7fffffff) % (gut.length + 1)))
      if (b.length) b[z % b.length] = z & 0xff
      expect(() => lesePaket(b)).not.toThrow()
    }
  })
  it('antwortet nur auf eigene Dienste; Bekanntes wird nicht wiederholt', () => {
    const f = (name: string, typ: number, bekannt: Eintrag[] = []) => antwortAuf(lesePaket(schreibePaket({ antwort: false, fragen: [{ name, typ, einzeln: false }], eintraege: bekannt }))!, W, '192.168.178.40')
    expect(f('_googlecast._tcp.local', 12)).toBeNull()
    expect(f('drucker.local', 1)).toBeNull()
    const a = f('_FORGE._tcp.local', 12)!
    expect(a.eintraege.map((x) => x.typ)).toEqual([12])
    expect(a.weitere.map((x) => x.typ)).toEqual([33, 16, 1])
    expect(f('_services._dns-sd._udp.local', 12)!.eintraege[0].daten).toBe(DIENST)
    const e = eintraege(W, '192.168.178.40')
    expect(f(e.srv.name, 33)!.eintraege[0].daten).toEqual({ port: 7420, ziel: e.a.name })
    expect(f(e.a.name, 1)!.eintraege[0].daten).toBe('192.168.178.40')
    expect(f(DIENST, 12, [e.ptr])).toBeNull()
    expect(antwortAuf(lesePaket(schreibePaket({ antwort: true, eintraege: [e.ptr] }))!, W, '10.0.0.1')).toBeNull()
  })
})

describe('Ansage', () => {
  it('sagt zweimal an, je Anschluss mit dessen eigener Adresse; antwortet auf Fragen; meldet sich ab; danach Ruhe', async () => {
    const s = new FalscherSocket()
    const a = ansage(s)
    a.an({ ...W, adressen: ['192.168.178.40', '10.8.0.2', '203.0.113.5'] })
    await warte(80)
    expect(s.gruppen).toEqual(['192.168.178.40', '10.8.0.2']) // oeffentliche Adresse nie
    expect(s.raus).toHaveLength(4)
    for (const r of s.raus) expect(lesePaket(r.d)!.eintraege.at(-1)!.daten).toBe(r.ueber)
    expect(a.status()).toEqual({ an: true })
    s.raus.length = 0
    s.emit('message', frage(DIENST, 12), { address: '192.168.178.31', port: 5353 })
    s.emit('message', frage(DIENST, 12), { address: '203.0.113.9', port: 5353 }) // von aussen: keine Antwort
    s.emit('message', Buffer.from('kaputt'), { address: '192.168.178.31', port: 5353 })
    s.emit('message', frage('_ipp._tcp.local', 12), { address: '192.168.178.31', port: 5353 })
    await warte(20)
    expect(s.raus.map((r) => [r.an, r.ueber])).toEqual([['224.0.0.251', '192.168.178.40'], ['224.0.0.251', '10.8.0.2']])
    s.raus.length = 0
    s.emit('message', frage(DIENST, 12, 77), { address: '192.168.178.31', port: 40001 }) // einfache Abfrage: direkte Antwort
    expect(s.raus).toHaveLength(1)
    expect(s.raus[0]).toMatchObject({ an: '192.168.178.31', port: 40001 })
    expect(lesePaket(s.raus[0].d)).toMatchObject({ id: 77, fragen: [{ name: DIENST }] })
    s.raus.length = 0
    a.aus()
    await warte(30)
    expect(s.raus).toHaveLength(2)
    expect(lesePaket(s.raus[0].d)!.eintraege.every((e) => e.ttl === 0)).toBe(true)
    expect(s.zu).toBe(true)
    s.emit('message', frage(DIENST, 12), { address: '192.168.178.31', port: 5353 })
    await warte(40)
    expect(s.raus).toHaveLength(2)
    expect(a.status()).toEqual({ an: false })
  })
  it('Port belegt oder kein Netz: kein Absturz, verstaendlicher Hinweis, naechster Anlass versucht es erneut', async () => {
    let n = 0
    const gut = new FalscherSocket()
    const boese = new FalscherSocket()
    boese.bind = () => { setImmediate(() => boese.emit('error', Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }))) }
    const a = new Ansage({ istPrivat: isPrivateAddress, socket: () => (n++ ? gut : boese) as never, zweiteMs: 5 })
    a.an(W)
    await warte(20)
    expect(a.status()).toMatchObject({ an: false })
    expect(a.status().fehler).toMatch(/QR-Code/)
    a.an(W)
    await warte(20)
    expect(a.status()).toEqual({ an: true })
    a.aus()
    const wirft = new Ansage({ istPrivat: isPrivateAddress, socket: () => { throw new Error('nichts da') } })
    expect(() => { wirft.an(W); wirft.aus() }).not.toThrow()
  })
  it('echter Socket auf 127.0.0.1: Frage per UDP, Antwort kommt', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000)
    const a = new Ansage({ istPrivat: isPrivateAddress, port, zweiteMs: 5 })
    a.an({ ...W, adressen: ['127.0.0.1'] })
    await warte(50)
    const s = createSocket('udp4')
    const antwort = new Promise<Buffer>((r) => s.once('message', r))
    s.send(frage(DIENST, 12, 5), port, '127.0.0.1')
    const p = lesePaket(await antwort)!
    expect(p.eintraege.find((e) => e.typ === 16)!.daten).toContain(`id=${W.pcId}`)
    s.close()
    a.aus()
  })
  it('Fernzugriff aus = still: keine Ansage; an nur, wenn wirklich gelauscht wird; Stoppen meldet ab', async () => {
    const rufe: string[] = []
    const settings = { remote: { enabled: false, port: 0, token: 'erfunden-abc', lanOnly: true, pcId: neuePcId() } }
    const srv = new RemoteServer({ getSettings: () => settings as never, handlers: new Map(), broadcast: () => undefined, pendingPermissions: () => [], ansage: { an: (w) => rufe.push(`an ${w.pcId === settings.remote.pcId} ${w.port > 0}`), aus: () => rufe.push('aus'), status: () => ({ an: false }) } })
    await srv.apply()
    srv.netzPruefen(true) // Aufwachen bei ausgeschaltetem Fernzugriff
    expect(rufe.filter((r) => r !== 'aus')).toEqual([])
    settings.remote.enabled = true
    await srv.apply()
    expect(rufe.at(-1)).toBe('an true true')
    srv.netzPruefen()
    expect(rufe.filter((r) => r.startsWith('an'))).toHaveLength(1) // nichts geaendert -> nichts gesendet
    srv.netzPruefen(true)
    expect(rufe.filter((r) => r.startsWith('an'))).toHaveLength(2)
    settings.remote.enabled = false
    await srv.apply()
    expect(rufe.at(-1)).toBe('aus')
  })
  it('Namen fuer das Handy: nur FRITZ!Box und .local (nie der blosse Name); unbrauchbarer Rechnername -> keine', () => {
    expect(pcWege('x', 7420, ['192.168.1.2'], 'Beispiel-PC').namen).toEqual(['beispiel-pc.fritz.box', 'beispiel-pc.local'])
    expect(pcWege('x', 7420, [], 'Mein PC!').namen).toEqual([])
  })
})
