// Welle 74 "verbinden", Alltag: PC schlaeft ein, neue Adresse, Hintergrund, Netzwechsel, Neustart mitten im Auftrag. Netz und Uhr sind
// nachgestellt (Stunden in Sekunden), die Anmeldung ist die echte. Alle Daten erfunden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const speicher = new Map<string, string>()
vi.mock('@capacitor/preferences', () => ({ Preferences: {
  get: async ({ key }: { key: string }) => ({ value: speicher.get(key) ?? null }),
  set: async ({ key, value }: { key: string; value: string }) => { speicher.set(key, value) },
  remove: async ({ key }: { key: string }) => { speicher.delete(key) }
} }))
const wach: string[] = []
const melden: string[] = []
vi.mock('../src/lib/native', async (o) => ({ ...(await o() as object), setKeepAlive: async (a: boolean) => { const w = a ? 'an' : 'aus'; if (wach.at(-1) !== w && (a || wach.length)) wach.push(w) }, notify: async (t: string, b: string) => { melden.push(`${t}|${b}`) } }))
import { Anmeldung, type Siegel } from '../../src/main/remote-anmeldung'
import { SendeMerker } from '../../src/main/sende-merker'
import { Finder, type FindenApi, type FundRoh } from '../src/lib/finden'
import type { WsCtor } from '../src/lib/client'
import { CH } from '../src/lib/types'
import { appHinten, appVorn, detachClient, getState, go, koppelnMit, openSession, pairWith, resendFailed, resetForTests, resyncOnResume, send, verbindungsText } from '../src/state/store'
import { verbindungFuerTests } from '../src/state/verbindung'

const ID = '0123456789abcdef'.repeat(2)
const HEIM = '192.168.178.20'
class Suche implements FindenApi {
  f = new Map<string, (x: unknown) => void>(); an = false; art = 'wlan'
  async netz(): Promise<unknown> { return { art: this.art } }
  async start(): Promise<void> { this.an = true }
  async stop(): Promise<void> { this.an = false }
  async addListener(e: string, f: (x: unknown) => void): Promise<{ remove: () => Promise<void> }> { this.f.set(e, f); return { remove: async () => undefined } }
  fund(host: string, o: Partial<FundRoh> = {}): void { if (this.an) this.f.get('gefunden')?.({ dienst: 'Forge X', host, port: 7420, txt: { id: ID, n: 'BEISPIEL-PC' }, ...o }) }
  netzwechsel(art: string): void { this.art = art; this.f.get('netz')?.({ art }) }
}
interface Anruf { ch: string; args: unknown[] }
interface Pc { hosts: Set<string>; stumm: boolean; stand: Record<string, unknown>; leitungen: Sock[]; anrufe: Anruf[]; token: string; antworte?: (a: Anruf) => unknown }
let pc: Pc
let versuche: { t: number; host: string }[] = []
class Sock {
  readyState = 0; binaryType = ''
  onopen: ((e: unknown) => void) | null = null; onclose: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onmessage: ((e: unknown) => void) | null = null
  host: string; a: Anmeldung | null = null; s: Siegel | null = null; drin = false; tot = false
  constructor(url: string) {
    this.host = new URL(url.replace('ws:', 'http:')).hostname
    versuche.push({ t: Date.now(), host: this.host })
    setTimeout(() => { if (this.readyState === 0 && pc.hosts.has(this.host) && !pc.stumm) { this.readyState = 1; this.onopen?.({}) } }, 20) // sonst antwortet niemand
  }
  gib(o: unknown): void { const t = JSON.stringify(o); const d = this.s && this.drin ? this.s.zu(t) : t; setTimeout(() => { if (this.readyState === 1 && !this.tot) this.onmessage?.({ data: d }) }, 5) }
  send(d: string | ArrayBuffer): void {
    if (this.readyState !== 1 || this.tot || pc.stumm) return // PC schlaeft: niemand liest
    const m = JSON.parse(this.drin ? this.s!.auf(Buffer.from(d as ArrayBuffer)) : String(d)) as Record<string, unknown>
    if (this.drin) {
      const an = { ch: String(m.ch), args: (m.args ?? []) as unknown[] }
      pc.anrufe.push(an)
      Promise.resolve(pc.antworte?.(an) ?? pc.stand[an.ch] ?? null).then((value) => this.gib({ t: 'res', id: m.id, ok: true, value }))
      return
    }
    if (m.t === 'hi') { this.a = Anmeldung.von(m, pc.token, ID)!; this.gib(this.a.frage()); return }
    if (this.a?.stimmt(m, { device: String(m.device), deviceId: String(m.deviceId) })) {
      this.s = this.a.siegel(); this.drin = true; pc.leitungen.push(this)
      this.gib({ t: 'hello', v: 2, pc: 'BEISPIEL-PC', clientId: 'c', wege: { pcId: ID, name: 'BEISPIEL-PC', port: 7420, adressen: [...pc.hosts], namen: ['beispiel-pc.fritz.box', 'beispiel-pc.local'] } })
    }
  }
  ereignis(ch: string, payload: unknown): void { this.gib({ t: 'ev', ch, payload }) }
  close(code?: number): void { if (this.readyState < 3) { this.readyState = 3; setTimeout(() => this.onclose?.({ code }), 1) } }
}
let suche: Suche
// WebCrypto rechnet in echter Zeit neben der nachgestellten Uhr: nach jedem Schritt warten, bis nichts mehr rechnet (sonst wackelt der Test unter Last)
let rechnet = 0
const subtle = globalThis.crypto.subtle as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
for (const k of ['encrypt', 'decrypt', 'sign', 'verify', 'importKey', 'deriveKey', 'deriveBits', 'digest', 'generateKey', 'exportKey']) {
  const echt = subtle[k].bind(globalThis.crypto.subtle)
  subtle[k] = (...a) => { rechnet++; return echt(...a).finally(() => { rechnet-- }) }
}
const luft = async (): Promise<void> => { for (let ruhig = 0; ruhig < 4;) { await new Promise((r) => setImmediate(r)); ruhig = rechnet ? 0 : ruhig + 1 } }
async function lauf(ms: number, schritt = 50): Promise<void> { for (let t = 0; t < ms; t += schritt) { await vi.advanceTimersByTimeAsync(schritt); await luft() } }
const art = (): string => getState().verbindung.art
/** Wartet auf einen Zustand; liefert, wie lange es (nach der nachgestellten Uhr) dauerte. */
async function bisArt(was: string, max = 90_000, schritt = 50): Promise<number> { const t0 = Date.now(); while (art() !== was) { if (Date.now() - t0 > max) throw new Error(`nie ${was}, sondern ${art()}`); await lauf(schritt, schritt) } return Date.now() - t0 }
const letzter = (): Sock => pc.leitungen.at(-1)!
const zahl = (ch: string): number => pc.anrufe.filter((x) => x.ch === ch).length
const LAUF = { runId: 'r', sessionId: 's1', title: 'Erfundener Auftrag', status: 'running', startedAt: 1, verifyGreen: false }
const laeuft = (o: object = {}): void => { pc.stand[CH.REMOTE_SNAPSHOT] = { runs: [{ ...LAUF, ...o }], permissions: [], asks: [], live: {} }; pc.stand[CH.RUN_LIST] = [{ ...LAUF, ...o }] }
const chat = (o: object = {}): object => ({ id: 's1', title: 'Erfundener Chat', cwd: '/d', messages: [], mode: 'normal', model: 'm', ...o })

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'setInterval', 'clearInterval'] })
  speicher.clear(); versuche = []
  pc = { hosts: new Set([HEIM]), stumm: false, token: 'tok-erfunden', leitungen: [], anrufe: [], stand: { [CH.REMOTE_SNAPSHOT]: { runs: [], permissions: [], asks: [], live: {} }, [CH.SESSION_LIST]: [{ id: 's1', title: 'Erfundener Chat', cwd: '/d', updatedAt: 5 }], [CH.PROJECTS_LIST]: [], [CH.SESSION_GET]: chat() } }
  resetForTests(); suche = new Suche(); verbindungFuerTests({ finder: new Finder(() => suche), Ws: Sock as unknown as WsCtor })
  const p = pairWith({ host: HEIM, port: 7420, token: 'tok-erfunden', name: 'PC', pcId: ID }); await luft(); await p
  await bisArt('verbunden'); await lauf(500)
  wach.length = 0; melden.length = 0
})
afterEach(() => { resetForTests(); verbindungFuerTests(); vi.useRealTimers() })

describe('Tote Leitung, App vorn', () => {
  it('PC schlaeft ein: nach spaetestens 30 s gemerkt, ohne dass jemand etwas antippt', async () => {
    pc.stumm = true
    await lauf(30_500, 500)
    expect(art()).not.toBe('verbunden')
  })
  it('Router gibt dem PC eine neue Adresse: von selbst gemerkt, gesucht und verbunden', async () => {
    letzter().tot = true; pc.hosts = new Set(['192.168.178.77'])
    await lauf(30_500, 500)
    expect(suche.an).toBe(true)
    suche.fund('192.168.178.77')
    await bisArt('verbunden', 15_000)
    expect(getState().verbindung.weg).toBe('192.168.178.77:7420')
  })
  it('Aufruf ohne Antwort: gleich danach wird die Leitung geprueft; im Hintergrund laeuft keine Wache', async () => {
    appHinten()
    const n = zahl('remote:ping')
    await lauf(120_000, 1000)
    expect(zahl('remote:ping')).toBe(n)
    appVorn(); await lauf(200)
    expect(zahl('remote:ping')).toBeGreaterThan(n)
  })
  it('PC antwortet: die Wache stoert nicht, es bleibt dieselbe Verbindung', async () => {
    await lauf(2 * 60_000, 250)
    expect(pc.leitungen).toHaveLength(1)
    expect(zahl('remote:ping')).toBeGreaterThan(2)
    expect(zahl('remote:ping')).toBeLessThanOrEqual(5)
    expect(art()).toBe('verbunden')
  })
})

describe('Hintergrund', () => {
  it('ohne Auftrag: kein einziger Versuch, auch wenn die Leitung erst dort reisst oder das Netz wechselt; vorn geht es sofort', async () => {
    appHinten(); await lauf(1000)
    pc.hosts.clear(); letzter().close(1006); const n = versuche.length
    await lauf(3600_000, 5000)
    suche.netzwechsel('mobil')
    await lauf(3600_000, 5000)
    expect(versuche.length - n).toBe(0)
    pc.hosts.add(HEIM); appVorn()
    expect(await bisArt('verbunden', 5000)).toBeLessThan(1000)
  })
  it('Auftrag endet, waehrend die Leitung weg ist: Dienst aus und genau eine Meldung mit dem echten Ergebnis', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200)
    expect(wach).toEqual(['an'])
    appHinten(); letzter().close(1006)
    laeuft({ status: 'success' })
    await lauf(100); await bisArt('verbunden'); await lauf(1000)
    expect(wach).toEqual(['an', 'aus'])
    expect(melden).toEqual(['Auftrag fertig|Erfundener Auftrag'])
    void resyncOnResume(); await lauf(300)
    expect(melden).toHaveLength(1)
  })
  it('das Ende kam als Ereignis an: der Schnappschuss danach meldet es nicht noch einmal', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200); appHinten()
    letzter().ereignis(CH.RUN_EVENT, { type: 'done', runId: 'r', status: 'success' }); await lauf(100)
    laeuft({ status: 'success' }); void resyncOnResume(); await lauf(300)
    expect(melden.filter((m) => m.startsWith('Auftrag fertig'))).toHaveLength(1)
  })
  it('Freigabe und Frage aus der Luecke werden gemeldet, schon bekannte nicht noch einmal', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200); appHinten(); letzter().close(1006)
    pc.stand[CH.REMOTE_SNAPSHOT] = { runs: [LAUF], permissions: [{ runId: 'r', call: { id: 'c1', name: 'bash', arguments: { command: 'npm test' } } }], asks: [{ runId: 'r', askId: 'a1', questions: [{ header: 'Farbe', question: 'Rot oder blau?', options: [] }] }], live: {} }
    await lauf(100); await bisArt('verbunden'); await lauf(500)
    letzter().close(1006); await lauf(100); await bisArt('verbunden'); await lauf(500)
    expect(melden.map((m) => m.split('|')[0])).toEqual(['Darf Forge das?', 'Forge hat eine Frage'])
    expect(wach).toEqual(['an'])
  })
  it('PC aus mitten im Auftrag: nach 10 min hoeren Dienst und Suche auf (Akku); vorn geht es weiter', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200); appHinten()
    pc.hosts.clear(); letzter().close(1006)
    await lauf(9 * 60_000, 1000); expect(wach).toEqual(['an'])
    await lauf(3 * 60_000, 1000); expect(wach).toEqual(['an', 'aus'])
    const n = versuche.length
    await lauf(2 * 3600_000, 5000)
    expect(versuche.length).toBe(n)
    pc.hosts.add(HEIM); appVorn(); await bisArt('verbunden', 5000); await lauf(500)
    expect(wach).toEqual(['an', 'aus', 'an']) // der Auftrag laeuft ja noch
  })
  it('entkoppelt mitten im Auftrag: der Dienst hoert auf', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200)
    detachClient()
    expect(wach).toEqual(['an', 'aus'])
  })
  it('App kommt vor, waehrend im Hintergrund eine alte Suche haengt: der Fund zaehlt sofort', async () => {
    laeuft(); letzter().ereignis(CH.RUN_LIST_CHANGED, [LAUF]); await lauf(200); appHinten()
    pc.hosts = new Set(['192.168.178.77']); letzter().close(1006); await lauf(90_000, 500)
    const n = versuche.length; while (versuche.length === n) await lauf(100, 100)
    await lauf(1500, 100)
    appVorn(); appVorn(); void resyncOnResume(); await lauf(500, 100); suche.fund('192.168.178.77')
    expect(await bisArt('verbunden', 10_000)).toBeLessThan(1000)
  })
})

describe('Chat ohne PC', () => {
  it('gemerkten Chat antippen: Titel bleibt, Text geht nicht verloren, der Chat laedt von selbst, sobald der PC da ist', async () => {
    pc.hosts.clear(); letzter().close(1006); await lauf(1000)
    go('chat'); await openSession('s1'); await lauf(30_000, 200)
    expect(getState()).toMatchObject({ screen: 'chat', session: null, wunschChat: 's1', sessionLoading: false })
    expect(getState().toasts.filter((t) => t.kind === 'error')).toEqual([])
    expect(await send('nicht verlieren')).toBe(false) // das Eingabefeld behaelt den Text
    pc.hosts.add(HEIM); await bisArt('verbunden'); await lauf(1000)
    expect(getState().session?.id).toBe('s1')
    expect(getState().wunschChat).toBeNull()
    expect(zahl(CH.RUN_START)).toBe(0)
  })
  it('"Nicht zugestellt" bleibt nach dem Wiederverbinden stehen; "Neu senden" startet nie einen zweiten Auftrag', async () => {
    go('chat'); await Promise.all([openSession('s1'), lauf(200)])
    const merker = new SendeMerker<{ runId: string }>()
    let starts = 0
    // Die Nachricht kommt an, die Antwort geht verloren
    let verschlucke = true
    pc.antworte = (a) => { if (a.ch !== CH.RUN_START) return undefined; const o = a.args[0] as { sendeId: string }; const r = merker.einmal(o.sendeId, () => { starts++; return { runId: 'r' } }); return verschlucke ? new Promise(() => undefined) : r }
    void send('Bitte einmal'); await lauf(25_000, 500)
    const m = getState().session!.messages.at(-1)!
    expect(m).toMatchObject({ content: 'Bitte einmal', delivery: 'failed' })
    letzter().close(1006); await lauf(100); await bisArt('verbunden'); await lauf(500)
    expect(getState().session!.messages.map((x) => x.content)).toEqual(['Bitte einmal']) // vorher war der Text nach dem Neuladen weg
    verschlucke = false
    laeuft({ status: 'success' }); pc.stand[CH.SESSION_GET] = chat({ messages: [{ role: 'user', content: 'Bitte einmal', createdAt: Date.now() }, { role: 'assistant', content: 'Erledigt.', createdAt: Date.now() }] })
    void resendFailed(m.createdAt!); await lauf(1000)
    expect(starts).toBe(1)
    expect(getState().session!.messages.map((x) => x.content)).toEqual(['Bitte einmal', 'Erledigt.'])
    expect(getState().activeRunId).toBeNull()
  })
})

describe('Ehrliche Hinweise', () => {
  it('PC wird gefunden, nimmt aber keine Verbindung an: Firewall, auch beim Antippen', async () => {
    pc.hosts.clear(); letzter().close(1006); await lauf(500); suche.fund(HEIM); await bisArt('nicht_erreichbar')
    expect(getState().verbindung.hinweis).toBe('firewall')
    expect(verbindungsText(getState().verbindung)).toMatch(/nimmt aber keine Verbindung an.*Firewall/)
    void koppelnMit({ pcId: ID, name: 'BEISPIEL-PC', host: HEIM, port: 7420 }); await lauf(9000, 100)
    expect(getState().verbindung.fehler).toMatch(/Firewall/)
  })
  it('nur ein gefundener PC, der sich nicht ausweisen kann: nicht "abgelehnt", es wird weiter gesucht', async () => {
    pc.hosts = new Set(['192.168.178.66']); pc.token = 'anderer-erfunden'; letzter().close(1006); await lauf(500); suche.fund('192.168.178.66')
    await bisArt('nicht_erreichbar')
    expect(getState().verbindung.hinweis).toBe('ausweis')
    expect(verbindungsText(getState().verbindung)).toMatch(/kann sich aber nicht ausweisen/)
    const n = versuche.length; await lauf(60_000, 500)
    expect(versuche.length).toBeGreaterThan(n)
  })
  it('im Mobilfunk werden Namen nie versucht, im WLAN schon', async () => {
    pc.hosts.clear(); letzter().close(1006); await bisArt('nicht_erreichbar')
    expect(versuche.map((x) => x.host)).toContain('beispiel-pc.fritz.box')
    versuche = []; suche.netzwechsel('mobil'); await lauf(30_000, 500)
    expect(versuche.length).toBeGreaterThan(0)
    expect(versuche.map((x) => x.host).filter((h) => !/^[\d.]+$/.test(h))).toEqual([])
  })
  it('PC wieder da, derselbe Fund noch einmal: sofort verbunden statt nach der naechsten Pause', async () => {
    pc.hosts.clear(); letzter().close(1006); await bisArt('nicht_erreichbar'); suche.fund(HEIM); await lauf(120_000, 500)
    pc.hosts.add(HEIM); suche.fund(HEIM)
    expect(await bisArt('verbunden', 20_000)).toBeLessThan(8_000)
  })
})
