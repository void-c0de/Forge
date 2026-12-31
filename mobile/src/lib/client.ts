// WebSocket-Client fuer den Forge-Fernzugriff (Protokoll siehe src/main/remote.ts).
// - Anmeldung mit Token ({t:'auth'}), Antwort 'hello' oder 'denied'
// - call(ch, ...args) -> Promise mit Zeitlimit; Aufrufe ohne Verbindung warten bis zur Verbindung (oder Zeitlimit)
// - Ereignis-Abo je Kanal, automatischer Neuaufbau mit wachsender Wartezeit (Backoff)
// - Immer hoechstens EIN Socket: Nachrichten eines abgeloesten Sockets werden verworfen (sonst kaeme jedes Token doppelt),
//   retryNow() oeffnet keinen zweiten Socket, solange einer offen ist oder sich gerade oeffnet (Resume feuert
//   visibilitychange UND appStateChange). deviceId (fest je Installation) laesst den PC eine alte Verbindung desselben
//   Geraets ersetzen (src/main/remote.ts, Schliesscode 4008).
// - Pruefung Welle 15: Nach dem Aufwachen haelt das Handy eine tote Verbindung oft fuer lebendig (kein FIN, NAT/WLAN
//   gewechselt). retryNow() schickt deshalb bei bestehender Verbindung ein Lebenszeichen (remote:ping) mit kurzer Frist -
//   kommt keine Antwort, wird der Socket sofort ersetzt (statt 20 s auf Zeitlimits zu warten).

// - Welle 74: Mit "waehlen" (verbinden.ts) sucht sich der Client den Weg zum PC selbst: alle bekannten und im Heimnetz gefundenen
//   Adressen, sichere Anmeldung, der erste gewinnt. Ohne "waehlen" (feste url + token) laeuft der alte Weg wie bisher.
import { istPcId, zielMerkbar } from '../../../src/core/remote-sicher'

export type ConnState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'denied' | 'closed'

/** Ein Weg zum PC. gut = wann er zuletzt geklappt hat. */
export interface Weg { host: string; port: number; gut?: number }
/** Kopplung: Token und fester PC (pcId), dazu die bekannten Wege. host/port = Adresse aus dem QR-Code bzw. die letzte gute.
 *  Ohne pcId stammt die Kopplung von einem alten PC oder aus der Zeit vor dem Update (lernt die Kennung beim ersten Verbinden). */
export interface PairInfo { host: string; port: number; token: string; name: string; pcId?: string; wege?: Weg[]; zuletzt?: number }

export interface HelloInfo { v: number; pc: string; clientId: string }
/** Offene, angemeldete Verbindung (verbinden.ts). */
export interface OffeneVerbindung { ws: WsLike; hello: Record<string, unknown> }

/** Gemeinsame Schnittstelle fuer echten Client und Mock-Modus. */
export interface RemoteClient {
  readonly state: ConnState
  readonly hello: HelloInfo | null
  readonly lastError: string | null
  connect(): void
  close(): void
  call<T = unknown>(ch: string, ...args: unknown[]): Promise<T>
  on(ch: string, fn: (payload: unknown) => void): () => void
  onState(fn: (s: ConnState) => void): () => void
  /** Wird nach jeder erfolgreichen Anmeldung aufgerufen (auch nach Reconnect). */
  onReady(fn: (h: HelloInfo, reconnect: boolean) => void): () => void
}

export type WsLike = {
  readyState: number
  binaryType?: string
  send(data: string | ArrayBuffer): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
}
export type WsCtor = new (url: string) => WsLike

export interface ClientOptions {
  /** Fester Weg (alter Ablauf, Tests). Entfaellt mit waehlen. */
  url?: string
  token?: string
  device: string
  /** Weg suchen und anmelden; wirft mit abgelehnt = true, wenn der PC da ist, aber der Token nicht mehr passt. */
  waehlen?: (signal: AbortSignal) => Promise<OffeneVerbindung>
  /** Feste Kennung dieser Installation: der PC ersetzt damit eine alte Verbindung desselben Geraets. */
  deviceId?: string
  WebSocketImpl?: WsCtor
  callTimeoutMs?: number
  /** Wartezeiten fuer Reconnect (ms): min * 2^n bis max. */
  backoffMinMs?: number
  backoffMaxMs?: number
  /** So lange darf ein Socket "sich oeffnen", bevor retryNow() ihn als haengend ersetzt (ms). */
  connectStaleMs?: number
  /** Pruefung Welle 15: Frist fuer das Lebenszeichen beim Zurueckkehren in die App (ms); ohne Antwort wird neu verbunden. */
  resumePingMs?: number
  /** Darf gerade gesucht werden? false = Hintergrund ohne Auftrag: kein Versuch, bis ein Anlass (Vordergrund, Netz) kommt. */
  darfSuchen?: () => boolean
  /** App vorn und verbunden (wachen()): so lange darf es still sein, dann ein Lebenszeichen (ms). 0 = aus. */
  stilleMs?: number
}

/** Welle 91: Kanal „Verlauf zusammenfassen“ (src/core/ipc-channels.ts CONTEXT_COMPRESS) und wie lange das Handy auf seine Antwort wartet. */
const LANGER_AUFRUF = 'context:compress'
const LANGER_AUFRUF_MS = 20 * 60_000
interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

const CONNECTING = 0
const OPEN = 1
/** Schliesscode des PCs: diese Verbindung wurde durch eine neuere desselben Geraets ersetzt (src/main/remote.ts). */
export const CLOSE_REPLACED = 4008
/** Kanal fuer das Lebenszeichen (src/core/ipc-channels.ts REMOTE_PING). Alte PCs antworten mit "nicht erlaubt" - auch gut. */
export const PING_CHANNEL = 'remote:ping'


/** forge://pair?h=<ip>&p=<port>&t=<token>&n=<pcname> lesen. Gibt null zurueck, wenn der Link ungueltig ist
 *  oder zu einer oeffentlichen Adresse fuehrt (nur Heimnetz und VPN). */
export function parsePairLink(link: string): PairInfo | null {
  const s = link.trim()
  const m = /^forge:\/\/pair\?(.*)$/i.exec(s)
  if (!m) return null
  const q = new URLSearchParams(m[1])
  const host = q.get('h')?.trim() ?? ''
  const port = Number(q.get('p') ?? '7420')
  const token = q.get('t')?.trim() ?? ''
  if (!zielMerkbar(host) || !token || !Number.isInteger(port) || port < 1 || port > 65535) return null
  const pcId = q.get('i')?.trim()
  return { host, port, token, name: q.get('n')?.trim() || host, ...(istPcId(pcId) ? { pcId } : {}) }
}

export function wsUrl(p: Pick<PairInfo, 'host' | 'port'>): string {
  const h = p.host.includes(':') && !p.host.startsWith('[') ? `[${p.host}]` : p.host
  return `ws://${h}:${p.port}`
}

export class ForgeClient implements RemoteClient {
  state: ConnState = 'idle'
  hello: HelloInfo | null = null
  lastError: string | null = null

  private ws: WsLike | null = null
  private nextId = 1
  private pending = new Map<string, Pending>()
  private waiting: { go: () => void; fail: (e: Error) => void }[] = []
  private subs = new Map<string, Set<(p: unknown) => void>>()
  private stateSubs = new Set<(s: ConnState) => void>()
  private readySubs = new Set<(h: HelloInfo, re: boolean) => void>()
  private attempt = 0
  private everConnected = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private openedAt = 0
  private wanted = false
  /** Laufendes Lebenszeichen (hoechstens eins je Socket). */
  private probe: { id: string; ws: WsLike; timer: ReturnType<typeof setTimeout> } | null = null
  /** Laufende Suche nach dem PC (hoechstens eine). */
  private wahl: AbortController | null = null
  private readonly Ws: WsCtor
  private readonly timeoutMs: number
  private readonly bMin: number
  private readonly bMax: number
  private readonly staleMs: number
  private readonly pingMs: number
  private zuletztGehoert = 0
  private wache: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly opts: ClientOptions) {
    const g = globalThis as unknown as { WebSocket?: WsCtor }
    const impl = opts.WebSocketImpl ?? g.WebSocket
    if (!impl) throw new Error('WebSocket ist in dieser Umgebung nicht verfügbar.')
    this.Ws = impl
    this.timeoutMs = opts.callTimeoutMs ?? 20_000
    this.bMin = opts.backoffMinMs ?? 800
    this.bMax = opts.backoffMaxMs ?? 15_000
    this.staleMs = opts.connectStaleMs ?? 10_000
    this.pingMs = opts.resumePingMs ?? 4_000
  }

  connect(): void {
    this.wanted = true
    if (this.ws || this.wahl) return
    this.open()
  }

  close(): void {
    this.wanted = false
    this.wachen(false)
    this.clearProbe()
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    this.failAll(new Error('Verbindung getrennt.'))
    this.drop(1000, 'bye')
    this.setState('closed')
  }

  /**
   * Sofort neu verbinden (z. B. wenn die App wieder in den Vordergrund kommt). Nur ohne offenen oder sich oeffnenden
   * Socket: ein Resume meldet sich zweimal (visibilitychange + appStateChange) - zwei Sockets liefern jedes Token doppelt.
   * Ein Socket, der laenger als connectStaleMs "sich oeffnet", gilt als haengend und wird ersetzt.
   * Pruefung Welle 15: Ist die Verbindung "verbunden", wird sie mit einem Lebenszeichen geprueft (Frist resumePingMs) und
   * ohne Antwort ersetzt - nach dem Aufwachen ist sie oft tot, ohne dass das Handy es merkt.
   */
  retryNow(): void {
    if (!this.wanted) return
    if (this.state === 'connected') {
      const cur = this.ws
      if (cur && cur.readyState === OPEN) this.probeAlive(cur)
      return
    }
    if (this.wahl) return // sucht schon
    const ws = this.ws
    if (ws && (ws.readyState === OPEN || (ws.readyState === CONNECTING && Date.now() - this.openedAt < this.staleMs))) return
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    this.attempt = 0
    this.open()
  }

  /** Netz gewechselt oder "Jetzt suchen": stehende Verbindung pruefen, eine laufende Suche mit den alten Wegen neu beginnen. */
  neuSuchen(): void {
    if (this.wahl) { this.wahl.abort(); this.wahl = null }
    this.retryNow()
  }

  /**
   * App vorn und verbunden: eine still gewordene Leitung pruefen. Schlaeft der PC ein oder gibt der Router ihm eine neue Adresse,
   * kommt kein Abbruch an - das Handy hielte die Verbindung sonst viele Minuten fuer lebendig. Im Hintergrund aus.
   */
  wachen(an: boolean): void {
    const ms = this.opts.stilleMs ?? 0
    if (an && this.wache) return
    if (this.wache) { clearTimeout(this.wache); this.wache = null }
    if (!an || !ms || !this.wanted) return
    this.wache = setTimeout(() => {
      this.wache = null
      const ws = this.ws
      if (this.state === 'connected' && ws?.readyState === OPEN && Date.now() - this.zuletztGehoert >= ms) this.probeAlive(ws)
      this.wachen(true)
    }, Math.max(1000, ms - Math.max(0, Date.now() - this.zuletztGehoert)))
  }

  /** App im Hintergrund ohne laufenden Auftrag: nicht weiter suchen (Akku). retryNow()/neuSuchen() macht weiter. */
  ruhen(): void {
    if (!this.wanted || this.state === 'connected') return
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.wahl) { this.wahl.abort(); this.wahl = null }
  }

  call<T = unknown>(ch: string, ...args: unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const started = Date.now()
      const send = (): void => {
        const ws = this.ws
        if (!ws || ws.readyState !== OPEN || this.state !== 'connected') { reject(new Error('Nicht verbunden.')); return }
        const id = String(this.nextId++)
        // Welle 91: Das Zusammenfassen antwortet erst, wenn das Modell fertig ist - bei langem Verlauf nach Minuten. Dieser eine Aufruf wartet
        // so lange; sonst stünde am Handy „ging nicht“, während der PC weiterarbeitet. Reißt die Verbindung ab, endet er wie jeder andere.
        const frist = ch === LANGER_AUFRUF ? Math.max(this.timeoutMs, LANGER_AUFRUF_MS) : this.timeoutMs
        const left = Math.max(1000, frist - (Date.now() - started))
        const timer = setTimeout(() => {
          this.pending.delete(id)
          if (this.ws === ws && this.state === 'connected') this.probeAlive(ws) // PC schlaeft oder hat eine neue Adresse
          console.warn(`[client] ${ch}: keine Antwort`)
          reject(Object.assign(new Error('Der PC antwortet gerade nicht. Versuch es gleich noch einmal.'), { zuSpaet: true }))
        }, left)
        this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
        ws.send(JSON.stringify({ t: 'call', id, ch, args }))
      }
      if (this.state === 'connected') { send(); return }
      if (!this.wanted || this.state === 'denied' || this.state === 'closed') { reject(new Error('Nicht verbunden.')); return }
      // Warten, bis die Verbindung (wieder) steht.
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== entry)
        reject(new Error('Keine Verbindung zum PC.'))
      }, this.timeoutMs)
      const entry = { go: () => { clearTimeout(timer); send() }, fail: (e: Error) => { clearTimeout(timer); reject(e) } }
      this.waiting.push(entry)
    })
  }

  on(ch: string, fn: (payload: unknown) => void): () => void {
    let set = this.subs.get(ch)
    if (!set) { set = new Set(); this.subs.set(ch, set) }
    set.add(fn)
    return () => { set!.delete(fn) }
  }

  onState(fn: (s: ConnState) => void): () => void {
    this.stateSubs.add(fn)
    return () => { this.stateSubs.delete(fn) }
  }

  onReady(fn: (h: HelloInfo, reconnect: boolean) => void): () => void {
    this.readySubs.add(fn)
    return () => { this.readySubs.delete(fn) }
  }

  // ---------------------------------------------------------------------------
  private setState(s: ConnState): void {
    if (this.state === s) return
    this.state = s
    this.stateSubs.forEach((f) => f(s))
  }

  /**
   * Pruefung Welle 15: Lebenszeichen ueber den (angeblich) offenen Socket. Antwortet der PC nicht innerhalb von pingMs, ist die
   * Verbindung tot (Handy hat geschlafen) -> sofort ersetzen. Laeuft schon eins fuer diesen Socket (doppeltes Resume): nichts.
   */
  private probeAlive(ws: WsLike): void {
    if (this.probe?.ws === ws) return
    this.clearProbe()
    const id = `ping-${this.nextId++}`
    const timer = setTimeout(() => {
      if (this.probe?.id !== id) return
      this.probe = null
      if (this.ws !== ws || !this.wanted) return
      this.lastError = 'Der PC antwortet nicht mehr – verbinde neu …'
      this.attempt = 0
      this.open()
    }, this.pingMs)
    this.probe = { id, ws, timer }
    try {
      ws.send(JSON.stringify({ t: 'call', id, ch: PING_CHANNEL, args: [] }))
    } catch {
      this.clearProbe()
      this.attempt = 0
      this.open()
    }
  }

  private clearProbe(): void {
    if (this.probe) clearTimeout(this.probe.timer)
    this.probe = null
  }

  /** Aktuellen Socket abloesen: Handler weg (er liefert nichts mehr), schliessen, laufende Aufrufe scheitern. */
  private drop(code: number, reason: string): void {
    const ws = this.ws
    this.ws = null
    if (this.wahl) { this.wahl.abort(); this.wahl = null }
    if (this.probe?.ws === ws) this.clearProbe()
    if (!ws) return
    ws.onopen = null
    ws.onmessage = null
    ws.onerror = () => undefined // Fehler beim Schliessen eines sich oeffnenden Sockets schlucken (ws in Node wirft sonst)
    ws.onclose = null
    try { ws.close(code, reason) } catch { /* egal */ }
    for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('Verbindung unterbrochen.')); this.pending.delete(id) }
  }

  private open(): void {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    // Nie zwei Sockets gleichzeitig: einen vorhandenen (haengenden/schliessenden) zuerst abloesen.
    this.drop(1000, 'ersetzt')
    this.setState(this.everConnected || this.attempt > 0 ? 'reconnecting' : 'connecting')
    if (this.opts.waehlen) { this.suche(this.opts.waehlen); return }
    let ws: WsLike
    try {
      ws = new this.Ws(this.opts.url ?? '')
    } catch (e) {
      this.lastError = (e as Error).message
      this.scheduleRetry()
      return
    }
    ws.onopen = () => {
      if (this.ws !== ws) return
      ws.send(JSON.stringify({ t: 'auth', token: this.opts.token, device: this.opts.device, ...(this.opts.deviceId ? { deviceId: this.opts.deviceId } : {}) }))
    }
    this.uebernimm(ws)
  }

  private suche(waehlen: NonNullable<ClientOptions['waehlen']>): void {
    const wahl = new AbortController()
    this.wahl = wahl
    waehlen(wahl.signal).then(({ ws, hello }) => {
      if (this.wahl !== wahl || !this.wanted) { try { ws.close(1000, 'zu spät') } catch { /* egal */ } return }
      this.wahl = null
      this.uebernimm(ws, hello)
    }, (e: Error & { abgelehnt?: boolean }) => {
      if (this.wahl !== wahl) return
      this.wahl = null
      this.lastError = e.message
      if (e.abgelehnt) { this.setState('denied'); this.failAll(e); return } // kein Dauerversuch; Anlaesse (Vordergrund, Netz, Knopf) suchen erneut
      this.scheduleRetry()
    })
  }

  /** Diesen Socket benutzen. hello gesetzt = er ist schon angemeldet (verbinden.ts). */
  private uebernimm(ws: WsLike, hello?: Record<string, unknown>): void {
    this.ws = ws
    this.openedAt = this.zuletztGehoert = Date.now()
    let authed = false
    ws.onmessage = (ev) => {
      // Abgeloester Socket (alter Socket nach Resume): nichts mehr annehmen, sonst doppelter Text.
      if (this.ws !== ws) return
      this.zuletztGehoert = Date.now()
      let msg: Record<string, unknown>
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)) } catch { return }
      nimm(msg)
    }
    const nimm = (msg: Record<string, unknown>): void => {
      switch (msg.t) {
        case 'hello': {
          authed = true
          const re = this.everConnected
          this.everConnected = true
          this.attempt = 0
          this.lastError = null
          this.hello = { v: Number(msg.v), pc: String(msg.pc ?? ''), clientId: String(msg.clientId ?? '') }
          this.setState('connected')
          const w = this.waiting
          this.waiting = []
          w.forEach((x) => x.go())
          this.readySubs.forEach((f) => f(this.hello!, re))
          break
        }
        case 'denied':
          this.lastError = String(msg.reason ?? 'Zugriff verweigert.')
          this.wanted = false
          this.setState('denied')
          this.failAll(new Error(this.lastError))
          break
        case 'res': {
          // Antwort auf das Lebenszeichen (ok oder "nicht erlaubt" bei alten PCs): die Verbindung lebt
          if (this.probe && this.probe.ws === ws && String(msg.id) === this.probe.id) { this.clearProbe(); return }
          const p = this.pending.get(String(msg.id))
          if (!p) return
          this.pending.delete(String(msg.id))
          clearTimeout(p.timer)
          if (msg.ok) p.resolve(msg.value)
          else p.reject(new Error(String(msg.error ?? 'Unbekannter Fehler')))
          break
        }
        case 'ev': {
          const set = this.subs.get(String(msg.ch))
          set?.forEach((f) => { try { f(msg.payload) } catch (e) { console.warn('[forge-remote]', e) } })
          const all = this.subs.get('*')
          all?.forEach((f) => { try { f({ ch: msg.ch, payload: msg.payload }) } catch { /* egal */ } })
          break
        }
      }
    }
    ws.onerror = () => { if (this.ws === ws) this.lastError = authed ? 'Verbindung unterbrochen.' : 'PC nicht erreichbar.' }
    ws.onclose = (ev) => {
      if (this.ws !== ws) return
      this.ws = null
      if (this.probe?.ws === ws) this.clearProbe()
      // Laufende Aufrufe scheitern; wartende bleiben bis zum Zeitlimit in der Schlange.
      for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('Verbindung unterbrochen.')); this.pending.delete(id) }
      if (this.state === 'denied') return
      if (ev?.reason && !authed) this.lastError = ev.reason
      if (ev?.code === CLOSE_REPLACED) {
        // Der PC hat diese Verbindung durch eine neuere desselben Geraets ersetzt: nicht selbst zurueckschlagen
        // (sonst Ping-Pong); "Neu verbinden" bzw. das naechste Resume (retryNow) verbindet wieder.
        this.lastError = 'Eine neuere Verbindung dieses Geräts hat übernommen.'
        this.setState('closed')
        return
      }
      if (this.wanted) this.scheduleRetry()
      else this.setState('closed')
    }
    if (hello) nimm(hello)
  }

  private scheduleRetry(): void {
    if (!this.wanted) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.setState('reconnecting')
    if (this.opts.darfSuchen?.() === false) return
    const delay = Math.min(this.bMax, this.bMin * 2 ** this.attempt)
    this.attempt++
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (this.wanted && this.opts.darfSuchen?.() !== false) this.open() }, delay)
  }

  private failAll(e: Error): void {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(e) }
    this.pending.clear()
    const w = this.waiting
    this.waiting = []
    w.forEach((x) => x.fail(e))
  }
}
