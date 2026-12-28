// Hilfen fuer die Tests zu "verbinden": echter PC-Server, nachgemachter und alter PC auf 127.0.0.1. Alle Daten erfunden.
import { afterEach, expect } from 'vitest'
import { WebSocketServer, WebSocket as NodeWs } from 'ws'
import type { AddressInfo } from 'node:net'
import { RemoteServer, isPrivateAddress } from '../src/main/remote'
import { KopplungsDienst } from '../src/main/kopplung'
import { neuePcId } from '../src/main/remote-anmeldung'
import { IPC } from '../src/core/ipc-channels'
import type { Handler } from '../src/main/bus'
import type { KopplungsFrage } from '../src/core/types'
import type { WsCtor } from '../mobile/src/lib/client'
import { WahlFehler, type AnmeldeDaten, type Versuch } from '../mobile/src/lib/verbinden'

export const TOKEN = 'erfundener-token-abcdefghijklmnop'
export const Ws = NodeWs as unknown as WsCtor
export const aufraeumen: (() => unknown)[] = []
afterEach(async () => { for (const f of aufraeumen.splice(0).reverse()) await f() })
export const bis = async (f: () => boolean, ms = 3000): Promise<void> => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await new Promise((r) => setTimeout(r, 5)) } }

export async function pc(o: { token?: string; pcId?: string; port?: number; mitKopplung?: boolean; fristMs?: number } = {}) {
  const settings = { remote: { enabled: true, port: o.port ?? 0, token: o.token ?? TOKEN, lanOnly: true, pcId: o.pcId ?? neuePcId() } }
  const handlers = new Map<string, Handler>()
  handlers.set(IPC.SESSION_LIST, (async () => [{ id: 's1', title: 'Erfundener Chat' }]) as Handler)
  handlers.set(IPC.RUN_LIST, (async () => []) as Handler)
  const fragen: (KopplungsFrage | null)[] = []
  let srv: RemoteServer | undefined
  const dienst = new KopplungsDienst({ token: () => settings.remote.token, wege: () => srv!.wege(), istPrivat: isPrivateAddress, frage: (f) => fragen.push(f), fristMs: o.fristMs, ruheMs: 0 })
  srv = new RemoteServer({ getSettings: () => settings as never, handlers, broadcast: () => undefined, pendingPermissions: () => [], ...(o.mitKopplung === false ? {} : { kopplung: dienst }) })
  const st = await srv.apply()
  aufraeumen.push(() => srv!.stop())
  return { srv: srv!, settings, fragen, dienst, port: st.port, pcId: settings.remote.pcId }
}
/** Nachgemachter PC: schneidet alles mit, was das Handy schickt, und antwortet nach Vorgabe. */
export async function falscher(antworte: (m: Record<string, unknown>, ws: NodeWs) => void, host = '127.0.0.1') {
  const wss = new WebSocketServer({ port: 0, host })
  await new Promise((r) => wss.once('listening', r))
  aufraeumen.push(() => { wss.clients.forEach((c) => c.terminate()); wss.close() })
  const gehoert: string[] = []
  wss.on('connection', (ws) => ws.on('message', (d) => { gehoert.push(String(d)); let m: Record<string, unknown> = {}; try { m = JSON.parse(String(d)) } catch { /* verschluesselt */ } antworte(m, ws) }))
  return { port: (wss.address() as AddressInfo).port, gehoert }
}
/** Alter PC (Protokoll 1), wie er vor dem Update antwortet. */
export const alterPc = (token = TOKEN) => falscher((m, ws) => {
  if (m.t === 'auth' && m.token === token) ws.send(JSON.stringify({ t: 'hello', v: 1, pc: 'ALT-PC', clientId: 'c1' }))
  else { ws.send(JSON.stringify({ t: 'denied', reason: 'Token falsch' })); ws.close(4007) }
})
export const daten = (o: Partial<AnmeldeDaten> = {}): AnmeldeDaten => ({ token: TOKEN, device: 'Testhandy', deviceId: 'geraet-erfunden-1', Ws, fristMs: 1500, ...o })
export const grund = async (p: Promise<unknown>): Promise<Versuch[]> => { try { await p } catch (e) { expect(e).toBeInstanceOf(WahlFehler); return (e as WahlFehler).versucht } throw new Error('haette scheitern muessen') }
