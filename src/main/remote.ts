// Fernzugriff fuer die Android-App: WebSocket-Server (JSON-Protokoll REMOTE_PROTOCOL). Ohne Electron-Import (testbar).
// Sicherheit: Standard aus; Anmeldung mit gegenseitigem Beweis (core/remote-sicher.ts, danach verschluesselt), alte Apps mit
// dem Token in der ersten Nachricht (Vergleich in konstanter Zeit); 5 s Frist;
// nach 5 Fehlversuchen ist die Adresse 10 Minuten gesperrt; lanOnly laesst nur private Adressen zu (Heimnetz/VPN).
// Die App ruft nur freigegebene Kanaele auf (ALLOWED_CALLS) und bekommt nur freigegebene Ereignisse (FORWARD_EVENTS).
// Ein Geraet = eine Verbindung: meldet sich dasselbe Geraet neu an (deviceId, bei alten Apps Name + Adresse), wird die
// alte Verbindung mit Code 4008 geschlossen - sonst bekaeme das Handy jedes Ereignis doppelt.
import { createServer, type Server, type IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { networkInterfaces, hostname } from 'node:os'
import { WebSocketServer, type WebSocket } from 'ws'
import { IPC, SESSION_MUTATIONS } from '../core/ipc-channels'
import type { RemoteClientInfo, RemoteSettings, RemoteStatus, RunEvent } from '../core/types'
import { LaufPuffer } from '../core/lauf-puffer'
import { REMOTE_PROTOCOL } from '../core/types'
import type { Handler } from './bus'
import { Anmeldung, pcWege, type Siegel } from './remote-anmeldung'
import { istPrivateAdresse, WEGE_KANAL, type PcWege } from '../core/remote-sicher'
import type { KopplungsDienst } from './kopplung'

export const ALLOWED_CALLS: ReadonlySet<string> = new Set([
  IPC.SETTINGS_GET, IPC.SETTINGS_SET, IPC.MODELS_LIST, IPC.MODEL_PROBE, IPC.MODELS_INFO,
  IPC.SESSION_LIST, IPC.SESSION_GET, IPC.SESSION_CREATE, IPC.SESSION_DELETE, IPC.SESSION_RENAME, IPC.SESSION_RETITLE, IPC.SESSION_SET_META, IPC.SESSION_FORK,
  IPC.SESSION_TRASH, IPC.SESSION_RESTORE, // Welle 79: Loeschen mit „Rückgängig“ (endgueltig loeschen durfte die App schon)
  IPC.PROJECTS_LIST, IPC.APP_INFO, IPC.RUN_START, IPC.RUN_ABORT, IPC.RUN_LIST, IPC.PERMISSION_REPLY, IPC.CONTEXT_COMPRESS,
  IPC.FILE_READ, IPC.SERVER_STATUS, IPC.SERVER_START, IPC.SERVER_STOP, IPC.KEEP_AWAKE_GET, IPC.KEEP_AWAKE_SET, IPC.USAGE_STATS,
  IPC.MEMORY_LIST, IPC.MEMORY_DELETE, IPC.MEMORY_ADD, IPC.MEMORY_LEARNED_FILES, IPC.MEMORY_LEARN_DIR,
  IPC.KNOWLEDGE_LIST, IPC.KNOWLEDGE_SEARCH, IPC.KNOWLEDGE_REINDEX, IPC.KNOWLEDGE_UPDATE,
  IPC.SKILLS_LIST, IPC.SKILLS_READ, IPC.FILES_SUGGEST, IPC.RUN_CHANGES, IPC.RUN_UNDO, IPC.VERIFY_NOW, IPC.REMOTE_SNAPSHOT,
  // Nachtrag App: Pruefbefehl-Karte (verify:set aus der Ferne nur never:true, s. REMOTE_VERIFY_SET), git-Checkpoints (App fragt vorher nach),
  // Kontext vorwaermen, Projekt aus der Liste nehmen (loescht nichts). NICHT: datadir:*, app:relaunch, windata:*, project:pick.
  IPC.VERIFY_PROMPT, IPC.VERIFY_SET, IPC.VERIFY_REMEMBERED, IPC.RUN_GIT_COMMIT, IPC.RUN_GIT_UNDO, IPC.RUN_PREWARM, IPC.PROJECT_REMOVE,
  // Welle 14: Steuern waehrend des Laufs (Nachricht einspeisen, bricht nicht ab)
  IPC.RUN_STEER,
  // Welle 47: "Jetzt senden" - wartende Steuer-Nachricht sofort einspeisen (unterbricht nur die Modellantwort, nicht den Auftrag)
  IPC.RUN_STEER_NOW,
  // Welle 49: wartende Nachricht zurueckziehen/bearbeiten; Bearbeiten waehrend des Laufs (stoppt, kuerzt den Verlauf, Dateien nur auf Wunsch)
  IPC.RUN_STEER_CANCEL, IPC.RUN_STEER_EDIT, IPC.RUN_EDIT_MESSAGE,
  // Welle 18c: Projekt loeschen (Chats mitloeschen oder nach "Ohne Projekt"; Wissen bleibt) - meldet sessions:changed selbst
  IPC.PROJECT_DELETE,
  IPC.PROJECTS_INFO, IPC.FOLDERS_GET, // Welle 74: Projektnamen und Ordner (nur lesen)
  // Pruefung Welle 15: Lebenszeichen der App nach dem Aufwachen (antwortet sofort, ohne Handler; alte PCs antworten mit Fehler -
  // auch das zeigt der App, dass die Verbindung lebt)
  IPC.REMOTE_PING,
  // Welle 19: unabhaengiger Pruefer (Knopf unter der Fertig-Karte, Bericht, Antwort auf "mehrdeutig")
  IPC.PRUEFER_START, IPC.PRUEFER_STATE, IPC.PRUEFER_ANSWER, IPC.PRUEFER_STOP,
  // Welle 21: Rueckfragen mit Antwort-Auswahl (ask_user) aus der App beantworten
  IPC.ASK_REPLY, IPC.ASK_PENDING,
  // Welle 30 Punkt 2: "Prüfung pausieren und weiterarbeiten?" / "Vorziehen" aus der App
  IPC.RUN_GPU_YIELD,
  // Welle 72: Tippen/Scrollen in der App zaehlt als "Benutzer ist da"
  IPC.USER_ACTIVITY,
  // Welle 24: Auftraege, die beim letzten Beenden noch liefen (Karte "Weiter" auch in der App), und den Hinweis schliessen
  IPC.RUN_INTERRUPTED, IPC.RUN_INTERRUPTED_DISMISS,
  // Welle 54: Bilder aus der Android-App hochladen (speichert nur in <dataDir>/attachments, nie freie Host-Pfade)
  IPC.ATTACH_VISION, IPC.ATTACH_SAVE_IMAGE,
  // Welle 74: Hintergrund - starten, verschieben, zurueckholen, stoppen, Ausgabe ansehen (dieselben Auftraege und Befehle wie am PC)
  // Welle 74 (App neu gebaut): Bilder der Schritte (nur aus <Daten>/attachments, s. checkRemoteBild), Dateibaum und Unterschied je Datei
  // (nur lesen), Schritt abbrechen, Gedaechtnis bearbeiten und Vergessen zuruecknehmen, eigene Regeln, Ordner aus der Liste des PCs dazunehmen
  IPC.ATTACH_IMAGE_URL, IPC.TREE_LIST, IPC.RUN_FILE_DIFF, IPC.STEP_ABORT, IPC.MEMORY_UPDATE, IPC.MEMORY_RESTORE, IPC.RULES_GLOBAL_GET, IPC.FOLDERS_RECENT, IPC.FOLDERS_SET,
  // Regeln aendern (nur ueberall und in bekannten Projekten, nie ueber eine neuere Fassung hinweg)
  IPC.RULES_GLOBAL_SET, IPC.RULES_PROJECT_GET, IPC.RULES_PROJECT_SET,
  IPC.RUN_SANDBOX_APPLY, IPC.RUN_SANDBOX_DISCARD, IPC.REMOTE_SEITE, IPC.REMOTE_SEITE_AUF, IPC.REMOTE_SEITE_BILD, IPC.REMOTE_SEITE_TUN, IPC.REMOTE_SEITE_ZU, IPC.REMOTE_DATEI,
  IPC.BG_TASK_START, IPC.BG_TASK_LIST, IPC.BG_TASK_STOP, IPC.BG_TASK_DISMISS, IPC.BG_TASK_MOVE, IPC.BG_TASK_FRONT, IPC.BG_TASK_STEP, IPC.BG_TASK_OUTPUT
])

export const FORWARD_EVENTS: ReadonlySet<string> = new Set([
  IPC.RUN_EVENT, IPC.RUN_LIST_CHANGED, IPC.SERVER_STATUS_CHANGED, IPC.MEMORY_CHANGED, IPC.MEMORY_LEARN_PROGRESS,
  IPC.KNOWLEDGE_CHANGED, IPC.PERMISSION_RESOLVED, IPC.SESSIONS_CHANGED, IPC.TITLE_CHANGED,
  IPC.BG_TASKS_CHANGED, IPC.BG_TASK_OUTPUT_ADDED, // Welle 74: Hintergrund-Liste und Ausgabe des aufgeklappten Eintrags
  IPC.PRUEFER_CHANGED, // Welle 19: Stand/Frage/Vertrauensbericht des unabhaengigen Pruefers
  IPC.FOLDERS_CHANGED, // Welle 74: Projektname, Ordner oder Rechte geaendert
  IPC.ASK_RESOLVED, // Welle 21: Rueckfrage beantwortet (anderes Geraet) bzw. Lauf gestoppt
  IPC.SETTINGS_CHANGED // geschwaerzt wie settings:get (redactSettings in forward)
])

/** verify:set aus der App: Am PC schreibt der Kanal forge.json ohne eigene Freigabe, der Befehl laeuft spaeter bei jedem verify.
 *  Deshalb aus der Ferne nur "Nie fragen" (never: true, aeltere App) und der von Forge gemerkte: vergessen (forget) oder aendern (merken). Der
 *  gibt keine Rechte: Er laeuft nach Modus und Befehlsregeln wie jeder Befehl, den ein Auftrag vom Handy ausloest (core/verify/gemerkt.ts). */
export function checkRemoteVerifySet(arg: unknown): void {
  const { sessionId: _s, cwd: _c, ...o } = (arg ?? {}) as Record<string, unknown>
  const nur = (k: string): boolean => Object.keys(o).filter((x) => o[x] !== undefined).join() === k
  if (o['forget'] === true && nur('forget')) return
  if (typeof o['merken'] === 'string' && o['merken'].trim() && nur('merken')) return
  if (o['never'] !== true || (o['command'] !== undefined && o['command'] !== '')) throw new Error('Einen Prüfbefehl trägst du am PC ein. Aus der App geht nur Ändern und Vergessen des gemerkten.')
}

/** Bild eines Schritts aus der App: nur der Dateiname in <Daten>/attachments, nie ein freier Pfad. */
export function checkRemoteBild(arg: unknown): { file: string } {
  const file = (arg as { file?: unknown } | null)?.file
  if (typeof file !== 'string' || !file || /[\\/]|\.\./.test(file)) throw new Error('Nur Bilder aus Forge-Chats.')
  return { file }
}
/** Ordner aus der App: dazunehmen nur, was am PC schon einmal benutzt wurde (Liste folders:recent). Neue Ordner waehlt man am PC. */
export function checkRemoteOrdner(arg: unknown, bekannt: unknown): void {
  const a = (arg as { action?: { op?: unknown; folders?: { path?: unknown }[] } } | null)?.action
  if (a?.op === 'remove' || a?.op === 'access') return
  const liste = new Set((Array.isArray(bekannt) ? bekannt : []).map((x) => String((x as { path?: unknown })?.path ?? '')))
  if (a?.op !== 'add' || !Array.isArray(a.folders) || !a.folders.every((f) => typeof f?.path === 'string' && liste.has(f.path))) throw new Error('Diesen Ordner wählst du am PC.')
}

const AUTH_TIMEOUT_MS = 5_000
const PING_MS = 20_000
const MAX_FAILS = 5
const BLOCK_MS = 10 * 60_000
const MAX_MSG_BYTES = 16 * 1024 * 1024
// Vor der Anmeldung: wenige kleine Nachrichten, wenige Verbindungen - niemand ohne Token soll Speicher oder Rechenzeit belegen
const MAX_VORHER_BYTES = 8 * 1024
const MAX_VORHER_JE_ADRESSE = 4
const MAX_VORHER = 20
const KOPF_FRIST_MS = 5_000
/** So lange darf die Gegenseite fuer das hoefliche Ende brauchen, dann wird getrennt. */
const ENDE_FRIST_MS = 1_000
/** Schliesscode: Verbindung durch eine neuere desselben Geraets ersetzt (mobile/src/lib/client.ts CLOSE_REPLACED). */
export const CLOSE_REPLACED = 4008

export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || !expected) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Private/lokale Adresse? Regel und Tests: core/remote-sicher.ts (dieselbe Pruefung nutzt die App). */
export const isPrivateAddress = istPrivateAdresse

/** Gehoert die Adresse diesem PC selbst (Loopback oder eine seiner Netzwerkkarten)? */
export function isOwnAddress(addr: string): boolean {
  const a = addr.toLowerCase().replace(/%.*$/, '').replace(/^::ffff:/, '')
  if (a === '::1' || a.startsWith('127.')) return true
  return Object.values(networkInterfaces()).some((l) => l?.some((n) => n.address.toLowerCase() === a))
}
/** Koppeln per Antippen: nur aus dem Heimnetz/VPN und nie vom PC selbst - ein Handy kommt nie von dort, eine Webseite im Browser schon. */
export const koppelErlaubt = (addr: string): boolean => isPrivateAddress(addr) && !isOwnAddress(addr)

/** Webseiten duerfen sich nicht verbinden. Die App meldet sich als http://localhost (Capacitor, androidScheme 'http'), Programme ohne Angabe. */
export const herkunftErlaubt = (origin: string | undefined): boolean => origin === undefined || origin === 'http://localhost' || origin === 'https://localhost'

/** Fremdes Feld als Text: alles andere (Objekt, Liste, Zahl) gilt als nicht angegeben - String(x) koennte werfen. */
const text = (x: unknown, ersatz = ''): string => (typeof x === 'string' ? x : ersatz)

/** IPv4-Adressen dieses PCs im Heimnetz (ohne Loopback/virtuelle Docker/WSL-Netze zuerst sortiert). */
export function lanAddresses(): string[] {
  const out: { ip: string; score: number }[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family !== 'IPv4' || n.internal || !isPrivateAddress(n.address)) continue
      const virtual = /vethernet|wsl|docker|virtual|vmware|vbox|hyper-v|loopback/i.test(name)
      out.push({ ip: n.address, score: (n.address.startsWith('192.168.') ? 0 : 1) + (virtual ? 10 : 0) })
    }
  }
  return out.sort((a, b) => a.score - b.score).map((o) => o.ip)
}

export function pairingLink(host: string, port: number, token: string, name = hostname(), pcId = ''): string {
  // i = Kennung: die App weiss damit, dass dieser PC die sichere Anmeldung kann (alte Apps lesen das Feld nicht)
  const q = new URLSearchParams({ h: host, p: String(port), t: token, n: name, ...(pcId ? { i: pcId } : {}) })
  return `forge://pair?${q.toString()}`
}

/** Was die App von Einstellungen sehen darf: ohne Fernzugriffs-Token und API-Schluessel. */
export function redactSettings<T>(s: T): T {
  if (!s || typeof s !== 'object') return s
  const o = structuredClone(s) as Record<string, unknown>
  if (o['remote'] && typeof o['remote'] === 'object') (o['remote'] as Record<string, unknown>)['token'] = ''
  if (o['model'] && typeof o['model'] === 'object') (o['model'] as Record<string, unknown>)['apiKey'] = ''
  return o as T
}

export interface RemoteDeps {
  getSettings: () => { remote: RemoteSettings } & Record<string, unknown>
  /** Aktuelle Einstellungen als Ganzes (fuer settings:set aus der App: Token/API-Schluessel bleiben unveraendert). */
  handlers: Map<string, Handler>
  /** An Desktop-Fenster + alle Geraete senden (services.broadcast). */
  broadcast: (channel: string, payload: unknown) => void
  /** Offene Freigabe-Anfragen (fuer den Zustand beim Verbinden). */
  pendingPermissions: () => { runId: string; call: unknown; preview?: unknown }[]
  /** Welle 21: offene Rueckfragen (ask_user) fuer den Zustand beim Verbinden. Fehlt = keine. */
  /** Welle 74: Nachrichten, die in laufenden Auftraegen noch warten (Schnappschuss fuer die App). */
  pendingSteers?: () => Record<string, { id: string; text: string }[]>
  pendingAsks?: () => { runId: string; askId: string; questions: unknown }[]
  onStatus?: (s: RemoteStatus) => void
  log?: (msg: string) => void
  /** Koppeln per Antippen (kopplung.ts). Fehlt = nur QR-Code/Link. */
  kopplung?: KopplungsDienst
  /** Ansage im Heimnetz (finden.ts): beim Lauschen an, beim Stoppen aus, bei neuen Adressen erneut. */
  ansage?: { an: (w: PcWege) => void; aus: () => void; status: () => RemoteStatus['finden'] }
}

interface Client { id: string; ws: WebSocket; device: string; deviceId?: string; address: string; connectedAt: number; alive: boolean; siegel?: Siegel }

/**
 * Gleiches Geraet? Mit Kennung (neue App) ueber Kennung + Name (die Adresse darf wechseln, z. B. WLAN -> VPN; der Name
 * schuetzt davor, dass ein per Android-Sicherung auf ein anderes Handy kopierter Speicher dieselbe Kennung mitbringt und
 * sich beide Handys gegenseitig abmelden), sonst (alte App ohne Kennung) Name + Adresse.
 */
export function sameDevice(a: { device: string; deviceId?: string; address: string }, b: { device: string; deviceId?: string; address: string }): boolean {
  if (a.deviceId || b.deviceId) return !!a.deviceId && a.deviceId === b.deviceId && a.device === b.device
  return a.device === b.device && a.address === b.address
}
export class RemoteServer {
  private http: Server | null = null
  private wss: WebSocketServer | null = null
  private clients = new Map<string, Client>()
  private fails = new Map<string, { n: number; until: number }>()
  /** Text, Schritt, Etappen und Notizblock je laufendem Auftrag fuer den Snapshot (Neuverbinden/App-Resume). */
  private puffer = new LaufPuffer()
  private ping: NodeJS.Timeout | null = null
  private error: string | undefined
  private port = 0
  /** Alle offenen Netzwerkverbindungen (auch halbe Anfragen), damit das Ausschalten sofort gilt. */
  private leitungen = new Set<Socket>()
  /** Verbindungen vor der Anmeldung -> Adresse. */
  private vorher = new Map<WebSocket, string>()

  constructor(private deps: RemoteDeps) {}

  get listening(): boolean { return this.http?.listening === true }

  status(): RemoteStatus {
    const r = this.deps.getSettings().remote
    const addresses = lanAddresses()
    return {
      enabled: r.enabled,
      listening: this.listening,
      port: this.listening ? this.port : r.port,
      addresses,
      clients: [...this.clients.values()].map((c): RemoteClientInfo => ({ id: c.id, device: c.device, address: c.address, connectedAt: c.connectedAt })),
      pairing: r.enabled && r.token && addresses[0] ? pairingLink(addresses[0], r.port, r.token, undefined, r.pcId) : '',
      ...(this.deps.ansage ? { finden: this.deps.ansage.status() } : {}),
      ...(this.viele ? { vieleVersuche: this.viele } : {}),
      ...(this.error ? { error: this.error } : {})
    }
  }
  private viele: RemoteStatus['vieleVersuche']
  /** Jemand versucht auffaellig oft zu koppeln: der Benutzer sieht es in den Einstellungen. */
  vieleVersuche(adresse: string): void { this.viele = { adresse, zeit: Date.now() }; this.changed() }

  wege(): PcWege {
    const r = this.deps.getSettings().remote
    return pcWege(r.pcId ?? '', this.listening ? this.port : r.port, lanAddresses())
  }
  private adressen = ''
  /** Netz geaendert oder PC aufgewacht: neu ansagen, verbundene Handys bekommen die neuen Adressen. erzwingen = auch ohne Aenderung ansagen. */
  netzPruefen(erzwingen = false): void {
    if (!this.listening) return
    const w = this.wege()
    const neu = w.adressen.join(' ')
    const anders = neu !== this.adressen
    this.adressen = neu
    if (!anders && !erzwingen) return
    if (this.ansagbar()) this.deps.ansage?.an(w)
    if (!anders) return
    for (const c of this.clients.values()) if (c.siegel) this.sendeAn(c, { t: 'ev', ch: WEGE_KANAL, payload: w })
    this.changed()
  }
  private ansagbar(): boolean { return !!this.deps.getSettings().remote.pcId }
  private changed(): void { this.deps.onStatus?.(this.status()) }

  /** Starten und Stoppen laufen streng nacheinander: sonst gewinnt ein alter Stand der Einstellungen (Fernzugriff lauscht, obwohl aus). */
  private kette: Promise<unknown> = Promise.resolve()
  private reihe<T>(f: () => Promise<T>): Promise<T> {
    const p = this.kette.then(f)
    this.kette = p.catch(() => undefined)
    return p
  }
  /** Soll laut Einstellungen gerade jetzt auf diesem Port gelauscht werden? */
  private gewollt(port: number): boolean {
    const r = this.deps.getSettings().remote
    return r.enabled && !!r.token && r.port === port
  }

  /** Einstellungen anwenden: starten, stoppen oder (Port geaendert) neu starten. */
  apply(): Promise<RemoteStatus> {
    return this.reihe(async () => {
      for (let i = 0; i < 5; i++) { // die Einstellungen koennen sich waehrend des Wartens geaendert haben
        const r = this.deps.getSettings().remote
        if (!r.enabled || !r.token) { await this.halt(); break }
        if (this.listening && this.port === r.port) break
        await this.halt()
        if (!this.gewollt(r.port)) continue
        await this.start(r.port)
        if (this.gewollt(r.port)) break
        await this.halt()
      }
      return this.status()
    })
  }

  private start(port: number, host = '::'): Promise<void> {
    this.error = undefined
    return new Promise((resolve) => {
      const http = createServer({ headersTimeout: KOPF_FRIST_MS, requestTimeout: KOPF_FRIST_MS, connectionsCheckingInterval: 2 * KOPF_FRIST_MS }, (_req, res) => {
        // Einfache Erkennung im Browser ("laeuft Forge?"); keine Daten ohne Token.
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Forge Fernzugriff – bitte die Forge-App verwenden.\n')
      })
      http.on('connection', (s) => { this.leitungen.add(s); s.once('close', () => this.leitungen.delete(s)) })
      const wss = new WebSocketServer({ server: http, maxPayload: MAX_MSG_BYTES, verifyClient: ({ req }: { req: IncomingMessage }, antworte: (ok: boolean, code?: number) => void) => { const ok = herkunftErlaubt(req.headers.origin); antworte(ok, ok ? undefined : 403) } })
      wss.on('connection', (ws, req) => this.onConnection(ws, req, wss))
      wss.on('error', () => undefined) // Fehler kommen ueber http 'error'
      http.once('error', (e: NodeJS.ErrnoException) => {
        if (host === '::' && (e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL')) {
          // IPv6 auf diesem PC abgeschaltet -> nur IPv4
          if (this.ping) clearInterval(this.ping)
          this.ping = null
          this.http = null
          this.wss = null
          wss.close()
          void this.start(port, '0.0.0.0').then(resolve)
          return
        }
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} ist belegt – anderen Port wählen.` : e.message
        this.http = null
        this.wss = null
        this.changed()
        resolve()
      })
      // '::' = IPv4 + IPv6 (Dual-Stack); Zugriff wird pro Verbindung geprueft (lanOnly + Token).
      http.listen(host === '::' ? { port, host, ipv6Only: false } : { port, host }, () => {
        // Inzwischen ausgeschaltet oder anderer Port: nichts ansagen, niemanden annehmen - apply() beendet den Server gleich
        if (!this.gewollt(port)) { resolve(); return }
        this.port = (http.address() as { port: number }).port
        this.deps.log?.(`[remote] lauscht auf Port ${this.port}`)
        this.adressen = ''
        this.netzPruefen(true)
        this.changed()
        resolve()
      })
      this.http = http
      this.wss = wss
      this.ping = setInterval(() => this.heartbeat(), PING_MS)
    })
  }

  stop(): Promise<void> { return this.reihe(() => this.halt()) }

  private async halt(): Promise<void> {
    if (this.ping) clearInterval(this.ping)
    this.ping = null
    this.deps.ansage?.aus()
    this.deps.kopplung?.stop()
    const http = this.http
    const wss = this.wss
    this.http = null
    this.wss = null
    this.clients.clear()
    this.vorher.clear()
    // Alle Verbindungen, auch nicht angemeldete und halbe Anfragen: niemand kann das Ausschalten aufhalten oder ueberdauern
    for (const ws of wss?.clients ?? []) ws.terminate()
    const zu = [wss && new Promise<void>((r) => wss.close(() => r())), http && new Promise<void>((r) => http.close(() => r()))]
    for (const s of this.leitungen) s.destroy()
    this.leitungen.clear()
    await Promise.all(zu)
    if (wss || http) this.changed()
  }

  /** Alle Geraete trennen (z. B. nach neuem Token). */
  disconnectAll(): void {
    this.deps.kopplung?.stop()
    for (const c of this.clients.values()) this.weg(c.ws, 4001, 'Token geändert')
  }

  kick(id: string): void {
    const c = this.clients.get(id)
    if (c) this.weg(c.ws, 4002, 'Vom PC getrennt')
  }

  /** Alte Verbindungen desselben Geraets schliessen (z. B. nach dem Aufwachen des Handys), damit nichts doppelt ankommt. */
  private replaceOld(fresh: Client): void {
    for (const c of [...this.clients.values()]) {
      if (c.id === fresh.id || !sameDevice(c, fresh)) continue
      this.clients.delete(c.id)
      this.deps.log?.(`[remote] alte Verbindung ersetzt: ${c.device} (${c.address})`)
      this.weg(c.ws, CLOSE_REPLACED, 'Durch neue Verbindung ersetzt')
    }
  }

  private heartbeat(): void {
    this.netzPruefen() // kein eigener Zeitgeber: neue Adresse vom Router faellt spaetestens beim naechsten Lebenszeichen auf
    for (const c of this.clients.values()) {
      if (!c.alive) { c.ws.terminate(); continue }
      c.alive = false
      try { c.ws.ping() } catch { /* gleich weg */ }
    }
  }

  /** Hoeflich schliessen (mit Grund), nach einer Sekunde trennen: ohne Anmeldung wartet der PC nicht auf die Gegenseite. */
  private weg(ws: WebSocket, code: number, grund: string): void {
    ws.close(code, grund)
    const uhr = setTimeout(() => ws.terminate(), ENDE_FRIST_MS)
    ws.once('close', () => clearTimeout(uhr))
  }

  private onConnection(ws: WebSocket, req: IncomingMessage, wss: WebSocketServer): void {
    ws.on('error', () => undefined)
    const address = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    const r = this.deps.getSettings().remote
    if (r.lanOnly && !isPrivateAddress(address)) {
      this.deps.log?.(`[remote] abgewiesen (nicht im Heimnetz/VPN): ${address}`)
      this.weg(ws, 4003, 'Nur Heimnetz/VPN')
      return
    }
    const f = this.fails.get(address)
    if (f && f.until > Date.now()) { this.weg(ws, 4004, 'Zu viele Fehlversuche – später erneut'); return }
    if (this.vorher.size >= MAX_VORHER || [...this.vorher.values()].filter((a) => a === address).length >= MAX_VORHER_JE_ADRESSE) { ws.terminate(); return }
    this.vorher.set(ws, address)

    let client: Client | null = null
    let frage: Anmeldung | null = null // Protokoll 2: die App hat {t:'hi'} geschickt und eine Frage bekommen
    let koppeln: ReturnType<KopplungsDienst['beginne']> | null = null
    let bytes = 0
    const zaehle = (d: Buffer): void => { if ((bytes += d.length) > MAX_VORHER_BYTES) ws.terminate() }
    req.socket.on('data', zaehle)
    const authTimer = setTimeout(() => { if (!client) ws.terminate() }, AUTH_TIMEOUT_MS)

    const nimm = (raw: Buffer): void => {
      let msg: Record<string, unknown>
      try { msg = JSON.parse(client?.siegel ? client.siegel.auf(raw) : String(raw)) } catch { this.weg(ws, 4006, 'Ungültige Nachricht'); return }
      if (!msg || typeof msg !== 'object') { this.weg(ws, 4006, 'Ungültige Nachricht'); return }
      if (client) {
        // Ersetzte Verbindung (replaceOld): schliesst gerade - keine Aufrufe mehr ausfuehren.
        if (msg['t'] === 'call' && this.clients.get(client.id) === client) void this.onCall(client, msg)
        return
      }
      const set = this.deps.getSettings().remote
      if (!set.enabled || this.wss !== wss) { ws.terminate(); return } // inzwischen ausgeschaltet
      if (koppeln) { koppeln.nachricht(msg); return }
      if (msg['t'] === 'hi' && !frage && (frage = Anmeldung.von(msg, set.token, set.pcId ?? ''))) { this.send(ws, frage.frage()); return }
      if (msg['t'] === 'koppeln' && !frage && this.deps.kopplung) {
        clearTimeout(authTimer) // hat eigene Fristen
        koppeln = this.deps.kopplung.beginne({ adresse: address, sende: (o) => this.send(ws, o), schliesse: () => this.weg(ws, 1000, 'Ende') }, msg)
        return
      }
      const rawId = text(msg['deviceId']).trim().slice(0, 80)
      const device = text(msg['device'], 'Gerät').slice(0, 60)
      const ok = frage ? frage.token === set.token && frage.stimmt(msg, { device, deviceId: rawId }) : msg['t'] === 'auth' && tokenMatches(msg['token'], set.token)
      if (!ok) {
        const cur = this.fails.get(address) ?? { n: 0, until: 0 }
        cur.n += 1
        if (cur.n >= MAX_FAILS) { cur.until = Date.now() + BLOCK_MS; cur.n = 0 }
        this.fails.set(address, cur)
        this.send(ws, { t: 'denied', reason: 'Token falsch – bitte neu koppeln (QR-Code in Forge → Einstellungen → System).' })
        this.weg(ws, 4007, 'Token falsch')
        return
      }
      clearTimeout(authTimer)
      req.socket.off('data', zaehle)
      this.vorher.delete(ws)
      this.fails.delete(address)
      client = { id: randomUUID(), ws, device, ...(rawId ? { deviceId: rawId } : {}), address, connectedAt: Date.now(), alive: true, ...(frage ? { siegel: frage.siegel() } : {}) }
      this.replaceOld(client)
      this.clients.set(client.id, client)
      // Die Adressen nur an die neue App (verschluesselt): damit findet sie den PC wieder, wenn der Router ihm eine andere gibt
      this.sendeAn(client, { t: 'hello', v: REMOTE_PROTOCOL, pc: hostname(), clientId: client.id, ...(client.siegel ? { wege: this.wege() } : {}) })
      this.deps.log?.(`[remote] verbunden: ${client.device} (${address})`)
      this.changed()
    }

    ws.on('pong', () => { if (client) client.alive = true })
    ws.on('message', (raw) => {
      if (ws.readyState !== ws.OPEN) return // schliesst schon (abgelehnt, ersetzt)
      // Was auch immer von aussen kommt: es darf nie den Hauptprozess anhalten
      try { nimm(raw as Buffer) } catch (e) { this.deps.log?.(`[remote] Nachricht verworfen: ${(e as Error)?.message ?? 'unbekannt'}`); ws.terminate() }
    })
    ws.on('close', () => {
      clearTimeout(authTimer)
      this.vorher.delete(ws)
      koppeln?.zu()
      if (client && this.clients.delete(client.id)) this.changed()
    })
  }

  private async onCall(c: Client, msg: Record<string, unknown>): Promise<void> {
    const id = msg['id']
    const ch = text(msg['ch'])
    const args = Array.isArray(msg['args']) ? (msg['args'] as unknown[]) : []
    try {
      if (!ALLOWED_CALLS.has(ch)) throw new Error(`Nicht erlaubt über Fernzugriff: ${ch}`)
      let value: unknown
      if (ch === IPC.REMOTE_PING) {
        value = { t: Date.now() }
      } else if (ch === IPC.REMOTE_SNAPSHOT) {
        // Pruefung Welle 15: Live-Puffer erst NACH dem Warten lesen und im selben Takt senden - jedes spaetere Token geht nach
        // dieser Antwort ueber den Socket (die App haengt es an den Puffer an, nichts geht verloren oder kommt doppelt)
        const base = await this.snapshotBase()
        // Etappen-Fix: ohne den aktuellen Etappenstand blieb die App nach verpassten 'tasks'-Ereignissen (Handy schlief,
        // Verbindung neu) auf dem alten Stand stehen (z. B. 2/6, waehrend der PC bei 5/6 war)
        value = { ...base, ...this.puffer.stand(), ...(this.deps.pendingSteers ? { steer: this.deps.pendingSteers() } : {}) }
      } else {
        const h = this.deps.handlers.get(ch)
        if (!h) throw new Error(`Unbekannter Kanal: ${ch}`)
        if (ch === IPC.SETTINGS_SET) args[0] = this.mergeSettings(args[0])
        if (ch === IPC.VERIFY_SET) checkRemoteVerifySet(args[0])
        if (ch === IPC.ATTACH_IMAGE_URL) args[0] = checkRemoteBild(args[0])
        if (ch === IPC.FOLDERS_SET) checkRemoteOrdner(args[0], await this.deps.handlers.get(IPC.FOLDERS_RECENT)?.({ sender: null, remote: true }))
        value = await h({ sender: null, remote: true }, ...args)
        if (ch === IPC.SETTINGS_GET || ch === IPC.SETTINGS_SET) value = redactSettings(value)
        if (SESSION_MUTATIONS.has(ch)) this.deps.broadcast(IPC.SESSIONS_CHANGED, null)
      }
      this.sendeAn(c, { t: 'res', id, ok: true, value: value ?? null })
    } catch (e) {
      this.sendeAn(c, { t: 'res', id, ok: false, error: (e as Error).message || String(e) })
    }
  }

  /** settings:set aus der App: Fernzugriff-Bereich und API-Schluessel bleiben, wie sie am PC sind. */
  private mergeSettings(next: unknown): unknown {
    const cur = this.deps.getSettings() as Record<string, unknown>
    if (!next || typeof next !== 'object') return cur
    const n = structuredClone(next) as Record<string, unknown>
    n['remote'] = cur['remote']
    // Welle 15: Update-Einstellungen des PCs gelten nur am PC (die App hat ihre eigene Pruefung)
    if (cur['updates'] !== undefined) n['updates'] = cur['updates']
    if (n['model'] && typeof n['model'] === 'object' && cur['model'] && typeof cur['model'] === 'object') {
      (n['model'] as Record<string, unknown>)['apiKey'] = (cur['model'] as Record<string, unknown>)['apiKey']
    }
    return n
  }

  private async snapshotBase(): Promise<{ runs: unknown; permissions: unknown; asks: unknown }> {
    const runs = this.deps.handlers.get(IPC.RUN_LIST)
    const list = await Promise.resolve(runs ? runs({ sender: null, remote: true }) : [])
    return { runs: list, permissions: this.deps.pendingPermissions(), asks: this.deps.pendingAsks?.() ?? [] }
  }

  /** Senke fuer bus.ts: Ereignis an alle angemeldeten Geraete; Live-Puffer fuer spaet verbundene Geraete fuehren. */
  forward(channel: string, payload: unknown): void {
    if (channel === IPC.RUN_EVENT && (payload as RunEvent)?.type === 'tool_text') return // Welle 74: Live-Code nur im Fenster
    if (channel === IPC.RUN_EVENT) this.puffer.nimm(payload as RunEvent)
    if (!FORWARD_EVENTS.has(channel) || !this.clients.size) return
    // Welle 33 B2: die volle Befehlsausgabe (bis 200 kB) bleibt am PC - die App zeigt die gekuerzte Fassung mit Log-Pfad
    const p = channel === IPC.RUN_EVENT && (payload as RunEvent)?.type === 'tool_result' && 'full' in (payload as object) ? { ...(payload as object), full: undefined } : payload
    const data = JSON.stringify({ t: 'ev', ch: channel, payload: channel === IPC.SETTINGS_CHANGED ? redactSettings(p) : p })
    for (const c of this.clients.values()) {
      if (c.ws.readyState === c.ws.OPEN) c.ws.send(c.siegel ? c.siegel.zu(data) : data)
    }
  }

  /**
   * Welle 15: Nachricht an GENAU ein angemeldetes Geraet - nicht an alle und nicht ueber forward/FORWARD_EVENTS. Fuer den
   * Update-Token, wenn der Benutzer am PC "An Handy senden" tippt (update:sendToken, nur lokales Fenster). Nur an Geraete mit
   * privater Adresse (Heimnetz/VPN): die Verbindung ist ws:// - ueber das Internet (lanOnly aus) ginge der Token offen.
   * Das Protokoll ergaenzt nur ein Ereignis (alte Apps ignorieren unbekannte Kanaele). Im Protokoll steht nie der Inhalt.
   */
  pushToDevice(id: string, channel: string, payload: unknown): { device: string } {
    const c = this.clients.get(id)
    if (!c || c.ws.readyState !== c.ws.OPEN) throw new Error('Dieses Gerät ist nicht mehr verbunden – die Forge-App öffnen (sie verbindet sich neu) und erneut senden.')
    if (!isPrivateAddress(c.address)) throw new Error(`Nicht gesendet: „${c.device}“ ist nicht über Heimnetz/VPN verbunden (${c.address}). Den Token nur im Heimnetz oder über das FRITZ!Box-VPN übertragen.`)
    this.sendeAn(c, { t: 'ev', ch: channel, payload })
    this.deps.log?.(`[remote] ${channel} an ${c.device} gesendet`)
    return { device: c.device }
  }

  private sendeAn(c: Client, o: unknown): void {
    if (c.ws.readyState !== c.ws.OPEN) return
    const s = JSON.stringify(o)
    c.ws.send(c.siegel ? c.siegel.zu(s) : s)
  }

  private send(ws: WebSocket, o: unknown): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o))
  }
}
