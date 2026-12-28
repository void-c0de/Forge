// Welle 74 "verbinden": Handy und PC ueber echte Sockets auf 127.0.0.1 (127.0.0.2 = "andere Adresse"). Alle Daten erfunden.
import { describe, expect, it, vi } from 'vitest'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import type { AddressInfo } from 'node:net'
import { RemoteServer, isPrivateAddress, pairingLink } from '../src/main/remote'
import { KopplungsDienst } from '../src/main/kopplung'
import { beweis, neuePcId, Siegel } from '../src/main/remote-anmeldung'
import { anzeigeName, type PcWege } from '../src/core/remote-sicher'
import { IPC } from '../src/core/ipc-channels'
import type { Handler } from '../src/main/bus'
import type { KopplungsFrage } from '../src/core/types'
import { ForgeClient, parsePairLink, type PairInfo, type WsCtor } from '../mobile/src/lib/client'
import { anmelden, lerne, waehle, WahlFehler, wegeVon, type AnmeldeDaten, type Versuch } from '../mobile/src/lib/verbinden'
import { koppeln } from '../mobile/src/lib/koppeln'
import { TOKEN, Ws, alterPc, aufraeumen, bis, daten, falscher, grund, pc } from './w74-verbinden-hilfe'

describe('Sichere Anmeldung', () => {
  it('richtiger PC: angemeldet, Aufrufe und Ereignisse kommen an, der Token steht nie im Netz', async () => {
    const p = await pc()
    const netz: string[] = []
    class Lauscher extends NodeWs {
      constructor(u: string) { super(u); this.on('message', (d: Buffer) => netz.push(d.toString('latin1'))) }
      send(d: never): void { netz.push(typeof d === 'string' ? d : Buffer.from(d as ArrayBuffer).toString('latin1')); super.send(d) }
    }
    const c = new ForgeClient({ device: 'Testhandy', waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port: p.port }], daten: daten({ pcId: p.pcId, Ws: Lauscher as unknown as WsCtor }), signal }), WebSocketImpl: Ws })
    aufraeumen.push(() => c.close())
    const ev: unknown[] = []
    c.on(IPC.SESSIONS_CHANGED, (x) => ev.push(x))
    c.connect()
    await bis(() => c.state === 'connected')
    expect(c.hello?.v).toBe(2)
    expect(await c.call(IPC.SESSION_LIST)).toEqual([{ id: 's1', title: 'Erfundener Chat' }])
    p.srv.forward(IPC.SESSIONS_CHANGED, { n: 1 })
    p.srv.forward(IPC.SESSIONS_CHANGED, { n: 2 })
    await bis(() => ev.length === 2)
    expect(ev).toEqual([{ n: 1 }, { n: 2 }])
    expect(p.srv.status().clients.map((x) => x.device)).toEqual(['Testhandy'])
    const alles = netz.join('\n')
    expect(alles).not.toContain(TOKEN)
    expect(alles).not.toContain('Erfundener Chat') // auch der Inhalt ist nicht mitzulesen
  })

  it('nachgemachte Ansage mit richtiger Kennung, ohne Token: bekommt weder Token noch Beweis noch Geraetenamen', async () => {
    const id = neuePcId()
    const f = await falscher((m, ws) => { if (m.t === 'hi') ws.send(JSON.stringify({ t: 'challenge', v: 2, pcId: id, b: 'x'.repeat(43), proof: 'y'.repeat(43) })) })
    const v = await grund(waehle({ wege: [{ host: '127.0.0.1', port: f.port }], daten: daten({ pcId: id }) }))
    expect(v[0].grund).toBe('token_passt_nicht')
    expect(f.gehoert).toHaveLength(1)
    expect(Object.keys(JSON.parse(f.gehoert[0])).sort()).toEqual(['a', 't', 'v'])
  })

  it('gespiegelter Beweis der App und falsche Rolle gelten nicht', async () => {
    const id = neuePcId()
    const f = await falscher((m, ws) => { if (m.t === 'hi') ws.send(JSON.stringify({ t: 'challenge', v: 2, pcId: id, b: 'b'.repeat(43), proof: beweis(TOKEN, 'app', id, String(m.a), 'b'.repeat(43), { device: '' }) })) })
    expect((await grund(waehle({ wege: [{ host: '127.0.0.1', port: f.port }], daten: daten({ pcId: id }) })))[0].grund).toBe('token_passt_nicht')
  })

  it('Weiterreichen (Angreifer dazwischen): die Anmeldung geht durch, zu lesen oder zu veraendern gibt es nichts', async () => {
    const p = await pc()
    const mitgelesen: Buffer[] = []
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise((r) => wss.once('listening', r))
    aufraeumen.push(() => { wss.clients.forEach((c) => c.terminate()); wss.close() })
    let faelsche = false
    wss.on('connection', (h) => {
      const zu = new NodeWs(`ws://127.0.0.1:${p.port}`)
      const warte: [Buffer, boolean][] = []
      h.on('message', (d: Buffer, bin) => {
        mitgelesen.push(d)
        const x = faelsche && bin ? Buffer.from(d.map((b, i) => (i === 3 ? b ^ 1 : b))) : d
        if (zu.readyState === 1) zu.send(x, { binary: bin }); else warte.push([x, bin])
      })
      zu.on('open', () => warte.forEach(([d, bin]) => zu.send(d, { binary: bin })))
      zu.on('message', (d: Buffer, bin) => { mitgelesen.push(d); h.send(d, { binary: bin }) })
      zu.on('close', () => h.close())
      zu.on('error', () => undefined)
    })
    const r = await anmelden({ host: '127.0.0.1', port: (wss.address() as AddressInfo).port }, daten({ pcId: p.pcId }))
    const post: string[] = []
    let zu = 0
    r.ws.onmessage = (e) => post.push(String(e.data))
    r.ws.onclose = () => { zu++ }
    r.ws.send(JSON.stringify({ t: 'call', id: '1', ch: IPC.SESSION_LIST, args: [] }))
    await bis(() => post.length === 1)
    expect(post[0]).toContain('Erfundener Chat')
    expect(mitgelesen.map((b) => b.toString('latin1')).join('')).not.toMatch(/Erfundener Chat|session:list|erfundener-token/)
    faelsche = true
    r.ws.send(JSON.stringify({ t: 'call', id: '2', ch: IPC.SESSION_LIST, args: [] }))
    await bis(() => zu === 1) // eine veraenderte Nachricht beendet die Verbindung, statt ausgefuehrt zu werden
    expect(post).toHaveLength(1)
  })

  it('aufgezeichnete Anmeldung noch einmal abgespielt: abgelehnt; wiederholte verschluesselte Nachricht ebenso', async () => {
    const p = await pc()
    const auf: (string | Buffer)[] = []
    class Rekorder extends NodeWs { send(d: never): void { auf.push(typeof d === 'string' ? d : Buffer.from(d as ArrayBuffer)); super.send(d) } }
    const r = await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId, Ws: Rekorder as unknown as WsCtor }))
    r.ws.close()
    const ws = new NodeWs(`ws://127.0.0.1:${p.port}`)
    const antworten: Record<string, unknown>[] = []
    ws.on('message', (d) => antworten.push(JSON.parse(String(d))))
    const zu = new Promise<number>((ok) => ws.on('close', ok))
    await new Promise((ok) => ws.once('open', ok))
    ws.send(auf[0]); ws.send(auf[1])
    expect(await zu).toBe(4007)
    expect(antworten.map((m) => m.t)).toEqual(['challenge', 'denied'])
    const s1 = new Siegel(TOKEN, 'a', 'b', 'app-pc')
    const s2 = new Siegel(TOKEN, 'a', 'b')
    const n = s1.zu('einmal')
    expect(s2.auf(n)).toBe('einmal')
    expect(() => s2.auf(n)).toThrow()
  })

  it('falsche Beweise werden wie falsche Token gebremst (5, dann gesperrt)', async () => {
    const p = await pc()
    for (let i = 0; i < 5; i++) {
      const ws = new NodeWs(`ws://127.0.0.1:${p.port}`)
      const zu = new Promise<number>((ok) => ws.on('close', ok))
      ws.on('message', (d) => { if (JSON.parse(String(d)).t === 'challenge') ws.send(JSON.stringify({ t: 'auth', v: 2, proof: 'z'.repeat(43), device: 'x' })) })
      await new Promise((ok) => ws.once('open', ok))
      ws.send(JSON.stringify({ t: 'hi', v: 2, a: 'a'.repeat(43) }))
      expect(await zu).toBe(4007)
    }
    expect((await grund(waehle({ wege: [{ host: '127.0.0.1', port: p.port }], daten: daten({ pcId: p.pcId }) })))[0].grund).toBe('gesperrt')
  })
})

describe('Unsinn vor der Anmeldung', () => {
  it('null, Zahlen, kaputtes JSON: Verbindung zu, der PC laeuft weiter', async () => {
    const p = await pc()
    for (const m of ['null', '5', '"x"', '{', '[]']) {
      const ws = new NodeWs(`ws://127.0.0.1:${p.port}`)
      const zu = new Promise<number>((ok) => ws.on('close', ok))
      await new Promise((ok) => ws.once('open', ok))
      ws.send(m)
      expect([4006, 4007]).toContain(await zu)
    }
    expect((await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId }))).sicher).toBe(true)
  })
  it('Token zwischen Frage und Antwort erneuert: gilt nicht mehr', async () => {
    const p = await pc()
    const v = grund(waehle({ wege: [{ host: '127.0.0.1', port: p.port }], daten: daten({ pcId: p.pcId, Ws: class extends NodeWs { send(d: never): void { if (String(d).includes('proof')) p.settings.remote.token = 'eben-erneuert-erfunden'; super.send(d) } } as unknown as WsCtor }) }))
    expect((await v)[0].grund).toBe('token_passt_nicht')
  })
})

describe('Alt und neu gemischt', () => {
  it('alte App am neuen PC: Token in der ersten Nachricht geht weiter, unverschluesselt wie bisher', async () => {
    const p = await pc()
    const c = new ForgeClient({ url: `ws://127.0.0.1:${p.port}`, token: TOKEN, device: 'Althandy', WebSocketImpl: Ws })
    aufraeumen.push(() => c.close())
    c.connect()
    await bis(() => c.state === 'connected')
    expect(await c.call(IPC.SESSION_LIST)).toHaveLength(1)
  })
  it('neue App am alten PC: nur zur QR-Adresse, nie zu einer gefundenen', async () => {
    const a = await alterPc()
    const weg = { host: '127.0.0.1', port: a.port }
    const r = await waehle({ wege: [weg], daten: daten(), altErlaubt: (w) => w.port === a.port })
    expect(r.sicher).toBe(false)
    r.ws.close()
    a.gehoert.length = 0
    const v = await grund(waehle({ wege: [], daten: daten(), altErlaubt: () => false, suchzeitMs: 200, entdeckt: (neu) => { neu(weg); return () => undefined } }))
    expect(v[0].grund).toBe('pc_zu_alt')
    expect(a.gehoert.join()).not.toContain(TOKEN)
  })
  it('Kopplung von vor dem Update (nur Adresse + Token): neuer PC wird ohne Scannen erkannt, Kennung und Wege gelernt', async () => {
    const p = await pc()
    const alt: PairInfo = { host: '127.0.0.1', port: p.port, token: TOKEN, name: 'PC' }
    const r = await waehle({ wege: wegeVon(alt), daten: daten(), altErlaubt: () => true })
    expect(r.sicher).toBe(true)
    const neu = lerne(alt, r.weg, r.hello.wege as PcWege, { geprueft: r.hello.pcId as string })
    expect(neu.pcId).toBe(p.pcId)
    expect(neu.zuletzt).toBeGreaterThan(0)
    expect(neu.wege!.length).toBeLessThanOrEqual(8)
    expect(neu.wege![0]).toMatchObject({ host: '127.0.0.1', port: p.port })
  })
  it('QR-Link traegt die Kennung, alte Links gehen weiter', () => {
    const id = neuePcId()
    expect(parsePairLink(pairingLink('192.168.178.20', 7420, 'tok', 'PC', id))).toMatchObject({ pcId: id, token: 'tok' })
    expect(parsePairLink('forge://pair?h=192.168.178.20&p=7420&t=tok&n=PC')).not.toHaveProperty('pcId')
  })
})

describe('Immer finden', () => {
  it('von mehreren Adressen lebt nur eine: sie gewinnt schnell, genau eine Verbindung bleibt', async () => {
    const p = await pc()
    const taub = await falscher(() => undefined) // nimmt an, antwortet nie
    const t = Date.now()
    const r = await waehle({ wege: [{ host: '127.0.0.1', port: taub.port }, { host: '127.0.0.1', port: 9 }, { host: '127.0.0.1', port: p.port }, { host: '127.0.0.2', port: p.port }], daten: daten({ pcId: p.pcId }), vorsprungMs: 100, abstandMs: 20 })
    expect(Date.now() - t).toBeLessThan(1400) // nicht erst nach der Frist der stummen Adresse
    let zu = 0
    r.ws.onclose = () => { zu++ }
    await new Promise((x) => setTimeout(x, 150))
    expect(p.srv.status().clients).toHaveLength(1)
    expect(zu).toBe(0)
  })
  it('zwei gute Wege zum selben PC gleichzeitig: der PC ersetzt den Gewinner nicht', async () => {
    const p = await pc()
    for (let i = 0; i < 5; i++) {
      const r = await waehle({ wege: [{ host: '127.0.0.1', port: 9 }, { host: '127.0.0.1', port: p.port }, { host: '127.0.0.2', port: p.port }], daten: daten({ pcId: p.pcId }), vorsprungMs: 0, abstandMs: 0 })
      let zu = 0
      r.ws.onclose = () => { zu++ }
      await new Promise((x) => setTimeout(x, 60))
      expect(zu).toBe(0)
      expect(p.srv.status().clients).toHaveLength(1)
      r.ws.close()
      await bis(() => p.srv.status().clients.length === 0)
    }
  })
  it('neue Adresse vom Router: die alten sind tot, der Fund im Heimnetz fuehrt hin; fremde PCs scheiden aus', async () => {
    const p = await pc()
    const fremd = await pc({ token: 'anderer-token-erfunden-123456' })
    const r = await waehle({
      wege: [{ host: '127.0.0.1', port: 9, gut: 5 }], daten: daten({ pcId: p.pcId }), suchzeitMs: 1500,
      entdeckt: (neu) => { neu({ host: '127.0.0.1', port: fremd.port }); const u = setTimeout(() => neu({ host: '127.0.0.2', port: p.port }), 200); return () => clearTimeout(u) }
    })
    expect(r.weg.host).toBe('127.0.0.2')
    expect(r.hello.pcId).toBe(p.pcId)
  })
  it('ForgeClient: PC zieht auf eine andere Adresse um -> verbindet sich selbst wieder', async () => {
    const id = neuePcId()
    const p1 = await pc({ pcId: id })
    let wege = [{ host: '127.0.0.1', port: p1.port }]
    const c = new ForgeClient({ device: 'Testhandy', deviceId: 'd-erfunden', WebSocketImpl: Ws, backoffMinMs: 20, backoffMaxMs: 50, waehlen: (signal) => waehle({ wege, daten: daten({ pcId: id }), signal, vorsprungMs: 20 }) })
    aufraeumen.push(() => c.close())
    c.connect()
    await bis(() => c.state === 'connected')
    await p1.srv.stop()
    await bis(() => c.state === 'reconnecting')
    const p2 = await pc({ pcId: id })
    wege = [{ host: '127.0.0.1', port: p1.port }, { host: '127.0.0.2', port: p2.port }]
    await bis(() => c.state === 'connected')
    expect(p2.srv.status().clients).toHaveLength(1)
  })
  it('Token am PC erneuert: Zustand "denied" ohne Dauerversuche; nach dem Zuruecksetzen genuegt ein Anlass', async () => {
    const p = await pc()
    const c = new ForgeClient({ device: 'Testhandy', WebSocketImpl: Ws, backoffMinMs: 10, backoffMaxMs: 20, waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port: p.port }], daten: daten({ pcId: p.pcId }), signal }) })
    aufraeumen.push(() => c.close())
    c.connect()
    await bis(() => c.state === 'connected')
    p.settings.remote.token = 'neuer-token-erfunden-987654321'
    p.srv.disconnectAll()
    await bis(() => c.state === 'denied')
    expect(c.lastError).toMatch(/neu koppeln/)
    p.settings.remote.token = TOKEN
    c.neuSuchen()
    await bis(() => c.state === 'connected')
  })
  it('Wege merken: der letzte gute zuerst, hoechstens 8, tote alte fallen heraus, neuer Port gilt', () => {
    const id = neuePcId()
    const w: PcWege = { pcId: id, name: 'BEISPIEL-PC', port: 7421, adressen: ['192.168.178.40', '10.8.0.2'], namen: ['beispiel-pc.fritz.box', 'beispiel-pc.local'] }
    let k: PairInfo = { host: '192.168.178.20', port: 7420, token: 't', name: 'PC', pcId: id, wege: [{ host: '192.168.178.20', port: 7420, gut: 1 }, { host: '192.168.178.21', port: 7420 }, { host: '10.8.0.2', port: 7420, gut: 2 }] }
    k = lerne(k, { host: '192.168.178.40', port: 7421 }, w, { jetzt: 100 })
    expect(k.wege).toEqual([{ host: '192.168.178.40', port: 7421, gut: 100 }, { host: '10.8.0.2', port: 7421, gut: 2 }, ...w.namen.map((host) => ({ host, port: 7421 })), { host: '192.168.178.20', port: 7420, gut: 1 }])
    for (let i = 0; i < 12; i++) k = lerne(k, { host: `192.168.178.${50 + i}`, port: 7421 }, w, { jetzt: 200 + i })
    expect(k.wege).toHaveLength(8)
    expect(wegeVon(k)[0].host).toBe('192.168.178.61')
    expect(k.wege!.map((x) => x.host)).toContain('192.168.178.40')
  })
  it('PC sagt verbundenen Handys neue Adressen, alten Apps nichts', async () => {
    const p = await pc()
    const r = await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId }))
    const post: string[] = []
    r.ws.onmessage = (e) => post.push(String(e.data));
    (p.srv as unknown as { adressen: string }).adressen = '192.168.178.99' // so, als haette der Router gerade gewechselt
    p.srv.netzPruefen()
    await bis(() => post.length === 1)
    expect(JSON.parse(post[0])).toMatchObject({ t: 'ev', ch: 'remote:wege', payload: { pcId: p.pcId, port: p.port } })
    p.srv.netzPruefen()
    await new Promise((x) => setTimeout(x, 30))
    expect(post).toHaveLength(1)
    r.ws.close()
  })
})

describe('Koppeln per Antippen', () => {
  const fund = (p: { pcId: string; port: number }) => ({ pcId: p.pcId, name: 'BEISPIEL-PC', host: '127.0.0.1', port: p.port })
  /** Der Benutzer vergleicht am Handy und sagt "Stimmt". */
  const o = (code: (c: string) => void, x: object = {}) => ({ Ws, device: 'Handy 1', deviceId: 'd-erfunden', onCode: async (c: string) => { code(c); return true }, ...x })

  it('beide zeigen dieselbe Zahl; erst nach Erlauben kommt der Token, verschluesselt; danach klappt die Anmeldung', async () => {
    const p = await pc()
    let code = ''
    const fertig = koppeln(fund(p), o((c) => { code = c }))
    await bis(() => !!p.fragen[0] && !!code)
    expect(p.fragen[0]).toMatchObject({ geraet: 'Handy 1', code })
    expect(code).toMatch(/^\d{6}$/)
    let da = false
    void fertig.then(() => { da = true })
    await new Promise((r) => setTimeout(r, 80))
    expect(da).toBe(false) // nie von selbst
    expect(p.dienst.antworte(p.fragen[0]!.id, true)).toBe(true)
    const k = await fertig
    expect(k).toMatchObject({ token: TOKEN, pcId: p.pcId, port: p.port })
    expect(p.fragen.at(-1)).toBeNull() // Dialog zu
    const r = await waehle({ wege: wegeVon(k), daten: daten({ token: k.token, pcId: k.pcId }) })
    expect(r.sicher).toBe(true)
    r.ws.close()
  })
  it('Ablehnen, Zeit abgelaufen, Handy bricht ab: kein Token, Dialog weg', async () => {
    const p = await pc({ fristMs: 150 })
    const a = koppeln(fund(p), o(() => undefined))
    await bis(() => !!p.fragen[0])
    await expect(a).rejects.toThrow(/Zeit abgelaufen/)
    expect(p.fragen.at(-1)).toBeNull()
    expect(p.dienst.antworte(p.fragen[0]!.id, true)).toBe(false)
    const ab = new AbortController()
    const b = koppeln(fund(p), o(() => undefined, { signal: ab.signal }))
    await bis(() => p.fragen.filter(Boolean).length === 2)
    ab.abort()
    await expect(b).rejects.toThrow(/Abgebrochen/)
    await bis(() => p.fragen.at(-1) === null)
    const c = koppeln(fund(p), o(() => undefined))
    await bis(() => p.fragen.filter(Boolean).length === 3)
    p.dienst.antworte(p.fragen.at(-1)!.id, false)
    await expect(c).rejects.toThrow(/abgelehnt/)
    await expect(koppeln(fund(p), o(() => undefined))).rejects.toThrow(/Zu viele/) // nach "Ablehnen" kurz Ruhe
  })
  it('eine Anfrage gleichzeitig, wenige je Minute und Adresse', async () => {
    const p = await pc()
    const ab = new AbortController()
    const erste = koppeln(fund(p), o(() => undefined, { signal: ab.signal }))
    erste.catch(() => undefined)
    await bis(() => !!p.fragen[0])
    await expect(koppeln(fund(p), o(() => undefined))).rejects.toThrow(/andere Kopplung/)
    ab.abort()
    await bis(() => p.fragen.at(-1) === null)
    for (let i = 0; i < 2; i++) {
      const x = new AbortController()
      const n = p.fragen.filter(Boolean).length
      const k = koppeln(fund(p), o(() => undefined, { signal: x.signal }))
      k.catch(() => undefined)
      await bis(() => p.fragen.filter(Boolean).length > n)
      x.abort()
      await bis(() => p.fragen.at(-1) === null)
    }
    await expect(koppeln(fund(p), o(() => undefined))).rejects.toThrow(/Zu viele/)
  })
  it('jemand dazwischen: verschiedene Zahlen auf Handy und PC, und der Schluessel laesst sich nicht nachtraeglich tauschen', async () => {
    const p = await pc()
    const { createECDH, createHash } = await import('node:crypto')
    const { festlegungsText } = await import('../src/core/remote-sicher')
    // Der Angreifer spielt fuer das Handy den PC und fuer den PC das Handy, jeweils mit eigenen Schluesseln.
    const boese = createECDH('prime256v1')
    const kB = boese.generateKeys().toString('base64url')
    const nB = 'n'.repeat(43)
    const mitte = await falscher((m, ws) => { if (m.t === 'koppeln') ws.send(JSON.stringify({ t: 'koppeln', pcId: p.pcId, k: kB, n: nB })) })
    let codeHandy = ''
    const ab = new AbortController()
    koppeln({ ...fund(p), port: mitte.port }, o((c) => { codeHandy = c }, { signal: ab.signal })).catch(() => undefined)
    const zumPc = async (c: string, k: string): Promise<NodeWs> => {
      const ws = new NodeWs(`ws://127.0.0.1:${p.port}`)
      await new Promise((r) => ws.once('open', r))
      ws.on('message', (d) => { if (JSON.parse(String(d)).t === 'koppeln') ws.send(JSON.stringify({ t: 'koppeln2', k, n: nB })) })
      ws.send(JSON.stringify({ t: 'koppeln', v: 1, c, device: 'Handy 1', deviceId: 'd-erfunden' }))
      return ws
    }
    const fest = createHash('sha256').update(festlegungsText(kB, nB)).digest('base64url')
    const w1 = await zumPc(fest, kB)
    await bis(() => !!codeHandy && !!p.fragen[0])
    expect(p.fragen[0]!.code).not.toBe(codeHandy)
    w1.close()
    await bis(() => p.fragen.at(-1) === null)
    // anderer Schluessel als festgelegt -> gar keine Frage am PC
    const n = p.fragen.length
    const w2 = await zumPc(fest, createECDH('prime256v1').generateKeys().toString('base64url'))
    await new Promise((r) => w2.once('close', r))
    expect(p.fragen).toHaveLength(n)
    ab.abort()
  })
  it('ohne Kopplungsdienst bzw. bei anderer Kennung als angesagt: kein Token', async () => {
    const p = await pc({ mitKopplung: false })
    await expect(koppeln(fund(p), o(() => undefined))).rejects.toThrow(/nicht geklappt/)
    const q = await pc()
    await expect(koppeln({ ...fund(q), pcId: neuePcId() }, o(() => undefined))).rejects.toThrow(/nicht geklappt/)
    expect(q.fragen.filter(Boolean)).toHaveLength(0)
  })
  it('neuer Token oder Fernzugriff aus: offene Anfrage verfaellt; Geraetename ist nur kurzer Text', async () => {
    const p = await pc()
    const k = koppeln({ ...fund(p) }, { ...o(() => undefined), device: '<b>Böse</b>\u202e\n' + 'x'.repeat(80) })
    k.catch(() => undefined)
    await bis(() => !!p.fragen[0])
    expect(p.fragen[0]!.geraet).toMatch(/^<b>Böse<\/b> x+…$/)
    expect([...p.fragen[0]!.geraet].length).toBeLessThanOrEqual(40)
    p.srv.disconnectAll()
    await expect(k).rejects.toThrow(/nicht bereit/)
    expect(anzeigeName('\u0000\u200b', 'Ein Handy')).toBe('Ein Handy')
  })
  it('oeffentliche Adresse: nie', () => {
    const frage = vi.fn()
    const d = new KopplungsDienst({ token: () => TOKEN, wege: () => ({ pcId: 'x', name: 'PC', port: 1, adressen: [], namen: [] }), istPrivat: isPrivateAddress, frage })
    const raus: unknown[] = []
    d.beginne({ adresse: '203.0.113.7', sende: (x) => raus.push(x), schliesse: () => undefined }, { t: 'koppeln', c: 'c'.repeat(43) })
    expect(raus).toEqual([{ t: 'nein', grund: 'aus' }])
    expect(frage).not.toHaveBeenCalled()
  })
})
