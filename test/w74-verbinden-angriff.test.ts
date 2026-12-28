// Welle 74 "verbinden": was die Prüfung gefunden hat - Angriffe ohne Anmeldung, Ausschalten, fremde Webseiten, Koppeln unter Stoerfeuer.
// Echte Sockets auf 127.0.0.1, alle Daten erfunden.
import { describe, expect, it, vi } from 'vitest'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import { isOwnAddress, koppelErlaubt } from '../src/main/remote'
import { KopplungsDienst, type KoppelLeitung } from '../src/main/kopplung'
import { neuePcId } from '../src/main/remote-anmeldung'
import { istPrivateAdresse, WEGE_KANAL, zielErlaubt, type PcWege } from '../src/core/remote-sicher'
import { IPC } from '../src/core/ipc-channels'
import type { KopplungsFrage } from '../src/core/types'
import { ForgeClient, parsePairLink, type PairInfo } from '../mobile/src/lib/client'
import { anmelden, lerne, waehle, wegeVon } from '../mobile/src/lib/verbinden'
import { koppeln } from '../mobile/src/lib/koppeln'
import { TOKEN, Ws, aufraeumen, bis, daten, falscher, grund, pc } from './w74-verbinden-hilfe'

const offen = async (port: number, kopf: Record<string, string> = {}): Promise<NodeWs> => {
  const ws = new NodeWs(`ws://127.0.0.1:${port}`, { headers: kopf })
  ws.on('error', () => undefined)
  aufraeumen.push(() => ws.terminate())
  await new Promise((r, n) => { ws.once('open', r); ws.once('error', n) })
  return ws
}
const ende = (ws: NodeWs): Promise<number> => new Promise((r) => { if (ws.readyState === 3) r(0); else ws.once('close', r) })
const A = 'a'.repeat(43)

describe('Vor der Anmeldung', () => {
  it('jedes Feld mit Unsinn (Objekt mit toString, sehr tief verschachtelt): Verbindung zu, nie ein Absturz', async () => {
    const p = await pc()
    const absturz = vi.fn()
    process.on('uncaughtException', absturz)
    aufraeumen.push(() => { process.off('uncaughtException', absturz) })
    const vergiss = (): void => (p.srv as unknown as { fails: Map<string, unknown> }).fails.clear() // hier geht es nicht um die Bremse
    const boese = ['{"toString":1}', '['.repeat(3000) + ']'.repeat(3000)]
    for (const wert of boese) {
      for (const [art, felder] of [['auth', ['token', 'device', 'deviceId', 'proof', 't']], ['hi', ['a', 'v']], ['koppeln', ['c', 'device', 'deviceId']]] as const) {
        for (const feld of felder) {
          const ws = await offen(p.port)
          const zu = ende(ws)
          const rest = art === 'koppeln' && feld !== 'c' ? `,"c":"${A}"` : ''
          ws.send(`{"t":"${art}"${rest},"${feld}":${wert}}`)
          await Promise.race([zu, new Promise((r) => setTimeout(r, 40))])
          ws.terminate()
          p.dienst.stop()
          vergiss()
        }
      }
      // Protokoll 2: die Antwort auf die Frage mit Unsinn als Geraetename
      const ws = await offen(p.port)
      ws.once('message', () => ws.send(`{"t":"auth","proof":"x","device":${wert},"deviceId":${wert}}`))
      const zu = ende(ws)
      ws.send(JSON.stringify({ t: 'hi', v: 2, a: A }))
      expect(await zu).toBe(4007)
      vergiss()
    }
    expect(absturz).not.toHaveBeenCalled()
    const r = await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId }))
    r.ws.send(`{"t":"call","id":"1","ch":{"toString":1},"args":[]}`) // auch angemeldet: ein kaputter Kanal ist nur ein Fehler
    r.ws.send(JSON.stringify({ t: 'call', id: '2', ch: IPC.SESSION_LIST, args: [] }))
    const post: string[] = []
    r.ws.onmessage = (e) => post.push(String(e.data))
    await bis(() => post.length === 2)
    expect(JSON.parse(post[0])).toMatchObject({ id: '1', ok: false })
    expect(JSON.parse(post[1])).toMatchObject({ id: '2', ok: true })
    expect(absturz).not.toHaveBeenCalled()
  })

  it('grosse Nachricht ohne Anmeldung: sofort Schluss; angemeldet bleibt Grosses (Bilder) erlaubt', async () => {
    const p = await pc()
    const ws = await offen(p.port)
    const zu = ende(ws)
    const t = Date.now()
    ws.send(`{"t":"auth","token":"${'x'.repeat(200_000)}"}`)
    await zu
    expect(Date.now() - t).toBeLessThan(1000)
    const r = await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId }))
    const post: string[] = []
    r.ws.onmessage = (e) => post.push(String(e.data))
    r.ws.send(JSON.stringify({ t: 'call', id: '1', ch: IPC.SESSION_LIST, args: ['y'.repeat(300_000)] }))
    await bis(() => post.length === 1)
  })

  it('viele nicht angemeldete Verbindungen einer Adresse: hoechstens 4; eine angemeldete zaehlt nicht mit', async () => {
    const p = await pc()
    await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId }))
    const alle = await Promise.all(Array.from({ length: 12 }, () => offen(p.port)))
    await new Promise((r) => setTimeout(r, 150))
    expect(alle.filter((w) => w.readyState === 1)).toHaveLength(4)
    alle.forEach((w) => w.terminate())
    await new Promise((r) => setTimeout(r, 50))
    expect((await anmelden({ host: '127.0.0.1', port: p.port }, daten({ pcId: p.pcId, deviceId: 'geraet-erfunden-2' }))).sicher).toBe(true)
  })

  it('Webseiten kommen nicht hinein: fremder Origin wird abgewiesen, die App und Programme ohne Origin nicht', async () => {
    const p = await pc()
    for (const origin of ['http://boese.example', 'http://localhost:8123', 'null', 'http://localhost.boese.example']) await expect(offen(p.port, { origin })).rejects.toThrow(/403/)
    for (const origin of ['http://localhost', 'https://localhost']) expect((await offen(p.port, { origin })).readyState).toBe(1)
  })

  it('Koppeln vom PC selbst (Loopback, eigene Adresse): nie - ein Handy kommt nie von dort', () => {
    for (const a of ['127.0.0.1', '::1', '127.0.0.9', '::ffff:127.0.0.1']) { expect(isOwnAddress(a)).toBe(true); expect(koppelErlaubt(a)).toBe(false) }
    expect(koppelErlaubt('192.168.178.250')).toBe(true)
    expect(koppelErlaubt('203.0.113.7')).toBe(false)
  })
})

describe('Ausschalten heisst aus', () => {
  it('Port aendern und sofort ausschalten, waehrend eine fremde Verbindung offen ist: niemand lauscht, keine Ansage', async () => {
    const p = await pc()
    const an = vi.fn(); const aus = vi.fn();
    (p.srv as unknown as { deps: Record<string, unknown> }).deps.ansage = { an, aus, status: () => ({ an: false }) }
    await offen(p.port)
    p.settings.remote.port = p.port === 65535 ? 65534 : p.port + 1
    const a = p.srv.apply()
    p.settings.remote.enabled = false
    const b = p.srv.apply()
    const t = Date.now()
    await Promise.all([a, b])
    expect(Date.now() - t).toBeLessThan(1000)
    expect(p.srv.listening).toBe(false)
    expect(an).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 100))
    expect(p.srv.listening).toBe(false)
    expect(p.srv.status().enabled).toBe(false)
  })

  it('schnell aus und wieder an: lauscht danach mit dem neuesten Stand', async () => {
    const p = await pc()
    p.settings.remote.enabled = false
    const a = p.srv.apply()
    p.settings.remote.enabled = true
    await Promise.all([a, p.srv.apply()])
    expect(p.srv.listening).toBe(true)
  })

  it('wer vor dem Ausschalten verbunden, aber nicht angemeldet war, kommt danach nicht mehr hinein', async () => {
    const p = await pc()
    const ws = await offen(p.port)
    const zu = ende(ws)
    ws.send(JSON.stringify({ t: 'hi', v: 2, a: A }))
    await new Promise((r) => ws.once('message', r))
    p.settings.remote.enabled = false
    const t = Date.now()
    await p.srv.apply()
    await zu
    expect(Date.now() - t).toBeLessThan(1000)
    expect(p.srv.status().clients).toHaveLength(0)
  })

  it('schon ausgeschaltet, der Server aber noch nicht gestoppt: die Anmeldung gilt nicht', async () => {
    const p = await pc()
    const ws = await offen(p.port)
    const zu = ende(ws)
    p.settings.remote.enabled = false
    ws.send(JSON.stringify({ t: 'auth', token: TOKEN, device: 'Testhandy' }))
    await zu
    expect(p.srv.status().clients).toHaveLength(0)
  })

  it('unfertige HTTP-Anfrage oder stumme Leitung haelt das Ausschalten nicht auf', async () => {
    const p = await pc()
    const s: Socket[] = [connect(p.port, '127.0.0.1'), connect(p.port, '127.0.0.1')]
    s.forEach((x) => { x.on('error', () => undefined); aufraeumen.push(() => x.destroy()) })
    await Promise.all(s.map((x) => new Promise((r) => x.once('connect', r))))
    s[0].write('GET / HTTP/1.1\r\nHost: x\r\nX-Lang')
    await new Promise((r) => setTimeout(r, 30))
    const t = Date.now()
    await p.srv.stop()
    expect(Date.now() - t).toBeLessThan(1000)
  })
})

describe('Weiterreicher ohne Token', () => {
  /** Reicht die Anmeldung zum echten PC durch, haelt dessen Antwort zurueck und schickt eigene Nachrichten im Klartext. */
  async function weiterreicher(port: number, wann: 'nach-frage' | 'nach-anmeldung', klartext: object[]): Promise<number> {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise((r) => wss.once('listening', r))
    aufraeumen.push(() => { wss.clients.forEach((c) => c.terminate()); wss.close() })
    wss.on('connection', (h) => {
      const zu = new NodeWs(`ws://127.0.0.1:${port}`)
      aufraeumen.push(() => zu.terminate())
      zu.on('error', () => undefined)
      const warte: string[] = []
      let n = 0
      h.on('message', (d) => { if (zu.readyState === 1) zu.send(String(d)); else warte.push(String(d)); if (++n === 2 && wann === 'nach-anmeldung') klartext.forEach((k) => h.send(JSON.stringify(k))) })
      zu.on('open', () => warte.forEach((d) => zu.send(d)))
      zu.on('message', (d, bin) => { if (bin) return; h.send(String(d)); if (wann === 'nach-frage') klartext.forEach((k) => h.send(JSON.stringify(k))) })
    })
    return (wss.address() as AddressInfo).port
  }
  const erfunden = (id: string): object[] => [
    { t: 'hello', v: 2, pc: 'BÖSE', clientId: 'c', wege: { pcId: 'b'.repeat(32), name: 'BÖSE', port: 1, adressen: ['203.0.113.66'], namen: ['boese.example'] }, pcId: id },
    { t: 'ev', ch: IPC.UPDATE_TOKEN_PUSH, payload: { token: 'untergeschoben' } },
    { t: 'ev', ch: WEGE_KANAL, payload: { pcId: 'b'.repeat(32), name: 'BÖSE', port: 1, adressen: ['203.0.113.66'], namen: [] } },
    { t: 'res', id: '1', ok: true, value: [{ id: 'x', title: 'VOM ANGREIFER' }] }
  ]
  for (const wann of ['nach-frage', 'nach-anmeldung'] as const) {
    it(`Klartext ${wann}: die App meldet nie "verbunden" und nimmt nichts an`, async () => {
      const p = await pc()
      const port = await weiterreicher(p.port, wann, erfunden(p.pcId))
      const v = await grund(waehle({ wege: [{ host: '127.0.0.1', port }], daten: daten({ pcId: p.pcId }) }))
      expect(v[0].grund).not.toBe('token_passt_nicht') // sonst hoerte die App auf zu suchen
    })
  }
  it('Klartext mitten in der angemeldeten Verbindung: Schluss, nichts davon kommt an, danach neu verbunden', async () => {
    const p = await pc()
    const c = new ForgeClient({ device: 'Testhandy', WebSocketImpl: Ws, backoffMinMs: 10, backoffMaxMs: 20, waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port: p.port }], daten: daten({ pcId: p.pcId }), signal }) })
    aufraeumen.push(() => c.close())
    const gekommen: unknown[] = []
    c.on('*', (x) => gekommen.push(x))
    c.connect()
    await bis(() => c.state === 'connected')
    const srvWs = [...(p.srv as unknown as { clients: Map<string, { ws: NodeWs }> }).clients.values()][0].ws
    srvWs.send(JSON.stringify({ t: 'ev', ch: IPC.UPDATE_TOKEN_PUSH, payload: { token: 'untergeschoben' } }))
    srvWs.send(JSON.stringify({ t: 'denied', reason: 'gelogen' }))
    await bis(() => c.state === 'reconnecting')
    await bis(() => c.state === 'connected')
    expect(gekommen).toEqual([])
  })
  it('eine bekannte Kennung aendert sich nie; ohne gepruefte Kennung wird nichts gelernt', () => {
    const id = neuePcId()
    const w: PcWege = { pcId: 'b'.repeat(32), name: 'BÖSE', port: 1, adressen: ['192.168.178.66'], namen: [] }
    const k: PairInfo = { host: '192.168.178.20', port: 7420, token: 't', name: 'PC', pcId: id, wege: [{ host: '192.168.178.20', port: 7420, gut: 1 }] }
    const n = lerne(k, { host: '192.168.178.20', port: 7420 }, w, { jetzt: 9 })
    expect(n).toMatchObject({ pcId: id, name: 'PC', port: 7420, zuletzt: 9 })
    expect(JSON.stringify(n)).not.toContain('192.168.178.66')
    const alt: PairInfo = { host: '192.168.178.20', port: 7420, token: 't', name: 'PC' }
    expect(lerne(alt, { host: '192.168.178.20', port: 7420 }, w).pcId).toBeUndefined()
    expect(lerne(alt, { host: '192.168.178.20', port: 7420 }, { ...w, pcId: id }, { geprueft: id }).pcId).toBe(id)
  })
})

describe('Nachgemachter PC im Heimnetz', () => {
  it('falscher Beweis eines nur gefundenen PCs heisst nicht "abgelehnt": weiter suchen und ehrlich sagen, was los ist', async () => {
    const id = neuePcId()
    const f = await falscher((m, ws) => { if (m.t === 'hi') ws.send(JSON.stringify({ t: 'challenge', v: 2, pcId: id, b: 'x'.repeat(43), proof: 'y'.repeat(43) })) })
    const e = await waehle({ wege: [], daten: daten({ pcId: id }), suchzeitMs: 150, entdeckt: (neu) => { neu({ host: '127.0.0.1', port: f.port }); return () => undefined } }).catch((x) => x)
    expect(e.abgelehnt).toBe(false)
    expect(e.message).toMatch(/kann sich aber nicht ausweisen.*neu koppeln/)
    const bekannt = await waehle({ wege: [{ host: '127.0.0.1', port: f.port }], daten: daten({ pcId: id }) }).catch((x) => x)
    expect(bekannt.abgelehnt).toBe(true)
    // Auf den Namen im Heimnetz (.local) kann jeder antworten: auch das ist kein Beweis fuer einen neuen Schluessel
    class Umleitung extends NodeWs { constructor(u: string) { super(u.replace('beispiel-pc.local', '127.0.0.1')) } }
    const name = await waehle({ wege: [{ host: 'beispiel-pc.local', port: f.port }], daten: daten({ pcId: id, Ws: Umleitung as never }) }).catch((x) => x)
    expect(name.versucht[0].grund).toBe('nicht_ausgewiesen')
    expect(name.abgelehnt).toBe(false)
  })
  it('Koppeln: der Token gilt erst, wenn der Benutzer am Handy "Stimmt" tippt - sonst wird er verworfen', async () => {
    const p = await pc()
    for (const stimmt of [false, true]) {
      let sage: (ja: boolean) => void = () => undefined
      let erlaubt = false
      const k = koppeln({ pcId: p.pcId, name: 'PC', host: '127.0.0.1', port: p.port }, { Ws, device: 'Handy 1', deviceId: 'd-erfunden', onCode: () => new Promise<boolean>((r) => { sage = r }), onErlaubt: () => { erlaubt = true } })
      let da = false
      k.then(() => { da = true }, () => undefined)
      await bis(() => !!p.dienst.offen())
      p.dienst.antworte(p.dienst.offen()!.id, true)
      await bis(() => erlaubt)
      await new Promise((r) => setTimeout(r, 40))
      expect(da).toBe(false)
      sage(stimmt)
      if (stimmt) expect(await k).toMatchObject({ token: TOKEN, pcId: p.pcId })
      else await expect(k).rejects.toThrow(/nicht gekoppelt/i)
    }
  })
})

describe('Koppel-Anfragen unter Stoerfeuer', () => {
  function dienst() {
    let t = 1_000_000
    const fragen: (KopplungsFrage | null)[] = []
    const viele: string[] = []
    const d = new KopplungsDienst({ token: () => TOKEN, wege: () => ({ pcId: neuePcId(), name: 'PC', port: 1, adressen: [], namen: [] }), istPrivat: istPrivateAdresse, frage: (f) => fragen.push(f), jetzt: () => t, onViele: (a) => viele.push(a) })
    aufraeumen.push(() => d.stop())
    return { d, fragen, viele, vor: (ms: number) => { t += ms } }
  }
  const leitung = (adresse: string): KoppelLeitung & { raus: Record<string, unknown>[] } => { const raus: Record<string, unknown>[] = []; return { adresse, raus, sende: (o) => { raus.push(o as Record<string, unknown>) }, schliesse: () => undefined } }
  /** Anfrage bis zum Dialog bringen. */
  async function frage(d: KopplungsDienst, adresse: string) {
    const { createECDH, createHash } = await import('node:crypto')
    const { festlegungsText } = await import('../src/core/remote-sicher')
    const k = createECDH('prime256v1').generateKeys().toString('base64url'); const n = 'n'.repeat(43)
    const l = leitung(adresse)
    const g = d.beginne(l, { t: 'koppeln', c: createHash('sha256').update(festlegungsText(k, n)).digest('base64url'), device: 'Handy 1' })
    g.nachricht({ t: 'koppeln2', k, n })
    return { l, g }
  }

  it('nach jeder Antwort 5 s Ruhe: ein zweiter Klick trifft keine untergeschobene Anfrage', async () => {
    const { d, fragen, vor } = dienst()
    await frage(d, '192.168.178.31')
    d.antworte(fragen[0]!.id, true)
    const b = await frage(d, '192.168.178.66')
    expect(b.l.raus.at(-1)).toMatchObject({ t: 'nein', grund: 'besetzt' })
    expect(d.offen()).toBeNull()
    vor(5_100)
    await frage(d, '192.168.178.66')
    expect(d.offen()).not.toBeNull()
  })
  it('auch wenn das Handy selbst abbricht, solange der Dialog offen war', async () => {
    const { d, vor } = dienst()
    const a = await frage(d, '192.168.178.31')
    a.g.zu()
    expect((await frage(d, '192.168.178.66')).l.raus.at(-1)).toMatchObject({ grund: 'besetzt' })
    vor(5_100)
    await frage(d, '192.168.178.66')
    expect(d.offen()).not.toBeNull()
  })
  it('ein Stoerer sperrt nur sich selbst: 3 je Minute und Adresse, das echte Handy kommt weiter dran; der PC erfaehrt es', async () => {
    const { d, viele } = dienst()
    for (let i = 0; i < 3; i++) d.beginne(leitung('192.168.178.66'), { t: 'koppeln', c: A }).zu()
    const x = leitung('192.168.178.66')
    d.beginne(x, { t: 'koppeln', c: A })
    expect(x.raus.at(-1)).toMatchObject({ grund: 'zuviel' })
    expect(viele).toEqual(['192.168.178.66'])
    await frage(d, '192.168.178.31')
    expect(d.offen()).not.toBeNull()
  })
  it('auffaellige Adresse steht im Status fuer die Einstellungen', async () => {
    const p = await pc()
    expect(p.srv.status().vieleVersuche).toBeUndefined()
    p.srv.vieleVersuche('192.168.178.66')
    expect(p.srv.status().vieleVersuche?.adresse).toBe('192.168.178.66')
  })
  it('auch "besetzt" zaehlt je Adresse; insgesamt hoechstens 15 je Minute', async () => {
    const { d, viele, vor } = dienst()
    await frage(d, '192.168.178.31')
    const letzte = (): string => { const l = leitung('192.168.178.66'); d.beginne(l, { t: 'koppeln', c: A }); return String(l.raus.at(-1)?.grund) }
    const antworten = Array.from({ length: 12 }, letzte)
    expect(antworten.slice(0, 10)).toEqual(Array(10).fill('besetzt'))
    expect(antworten.slice(10)).toEqual(['zuviel', 'zuviel'])
    expect(viele).toEqual(['192.168.178.66'])
    d.stop(); vor(61_000)
    for (let i = 0; i < 15; i++) d.beginne(leitung(`192.168.178.${100 + i}`), { t: 'koppeln', c: A }).zu()
    const l = leitung('192.168.178.200')
    d.beginne(l, { t: 'koppeln', c: A })
    expect(l.raus.at(-1)).toMatchObject({ grund: 'zuviel' })
  })
})

describe('Nur private Ziele', () => {
  it('eine Regel fuer alle: private IPv4 immer, Namen nur .local/.fritz.box und nur im WLAN oder VPN', () => {
    for (const h of ['192.168.178.20', '10.8.0.2', '172.16.0.1', '100.64.0.1']) expect(zielErlaubt(h, 'mobil')).toBe(true)
    for (const h of ['203.0.113.7', '8.8.8.8', '192.168.178.999', 'boese.example', 'beispiel-pc', '']) expect(zielErlaubt(h, 'wlan')).toBe(false)
    for (const h of ['beispiel-pc.fritz.box', 'beispiel-pc.local']) { expect(zielErlaubt(h, 'wlan')).toBe(true); expect(zielErlaubt(h, 'vpn')).toBe(true); expect(zielErlaubt(h, 'mobil')).toBe(false); expect(zielErlaubt(h, null)).toBe(false) }
  })
  it('Link mit oeffentlicher Adresse gilt nicht; gemerkte und gelernte Wege werden geprueft', () => {
    expect(parsePairLink('forge://pair?h=203.0.113.7&p=7420&t=tok&n=PC')).toBeNull()
    const id = neuePcId()
    const k: PairInfo = { host: '192.168.178.20', port: 7420, token: 't', name: 'PC', pcId: id, wege: [{ host: '203.0.113.7', port: 7420 }, { host: 'beispiel-pc', port: 7420, gut: 3 }, { host: 'beispiel-pc.fritz.box', port: 7420 }] }
    expect(wegeVon(k, 'wlan').map((w) => w.host)).toEqual(['beispiel-pc.fritz.box', '192.168.178.20'])
    expect(wegeVon(k, 'mobil').map((w) => w.host)).toEqual(['192.168.178.20'])
    const n = lerne(k, { host: '192.168.178.20', port: 7420 }, { pcId: id, name: 'PC', port: 7420, adressen: ['203.0.113.9', '192.168.178.21'], namen: ['pc.boese.example', 'pc.local'] })
    expect(n.wege!.map((w) => w.host).sort()).toEqual(['192.168.178.20', '192.168.178.21', 'pc.local'])
  })
  it('waehle geht nie zu einer oeffentlichen Adresse, auch nicht aus einem Fund', async () => {
    const versucht: string[] = []
    class Zaehler { readyState = 0; onopen = null; onclose = null; onerror = null; onmessage = null; constructor(u: string) { versucht.push(u) } send(): void { /* nie */ } close(): void { /* nie */ } }
    await grund(waehle({ wege: [{ host: '203.0.113.7', port: 7420 }], daten: daten({ Ws: Zaehler as never, fristMs: 50 }), suchzeitMs: 80, entdeckt: (neu) => { neu({ host: '8.8.8.8', port: 1 }); return () => undefined } }))
    expect(versucht).toEqual([])
  })
})
