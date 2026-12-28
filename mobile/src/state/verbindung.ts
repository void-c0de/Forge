// Verbindung zum PC aus Sicht der Bildschirme: ein ehrlicher Zustand (state.verbindung) und die Funktionen dazu
// (jetztSuchen, koppelnMit, scannen, trennen). Die App findet ihren PC selbst wieder (lib/verbinden.ts, lib/finden.ts);
// eine verlorene Verbindung loescht nie die Kopplung und wechselt nie den Bildschirm.
import { istPrivateAdresse, WEGE_KANAL, type PcWege } from '../../../src/core/remote-sicher'
import { ForgeClient, parsePairLink, type OffeneVerbindung, type PairInfo, type WsCtor } from '../lib/client'
import { finder, type Finder, type GefundenerPc, type NetzArt } from '../lib/finden'
import { koppeln } from '../lib/koppeln'
import { chatsVon, ladeChats, ladeProjekte, loescheChats, merkeChats, tauscheChats } from '../lib/chatliste'
import { clearPair, deviceId, deviceName, gleicherPc, loadPair, loadWeitere, pcSchluessel, savePair, saveWeitere } from '../lib/pairing'
import { lerne, waehle, wegeVon, wegName, WahlFehler, type Versuch } from '../lib/verbinden'
import { setKeepAlive } from '../lib/native'
import { vergissChats } from '../lib/offen'
import { vergissRegelEntwuerfe } from '../lib/regelentwurf'
import { attachClient, detachClient, getClient, getState, set } from './store'
import { initialState } from './reducer'

export type VerbindungsArt = 'verbunden' | 'sucht' | 'nicht_erreichbar' | 'abgelehnt' | 'nie_gekoppelt'
export interface Verbindung {
  art: VerbindungsArt
  /** Name des gekoppelten PCs, '' = keiner. */
  pc: string
  /** Seine Kennung, '' = keiner bzw. noch unbekannt. */
  pcId: string
  /** Wann zuletzt verbunden (ms), null = noch nie bzw. unbekannt. */
  zuletzt: number | null
  /** Adresse, ueber die die App gerade verbunden ist. */
  weg: string | null
  /** Weitere gekoppelte PCs, zuletzt benutzte zuerst (wechsleZu, vergiss). */
  weitere: { id: string; name: string; zuletzt: number | null }[]
  /** Womit das Handy im Netz ist; 'mobil' und nicht erreichbar = unterwegs ohne VPN. null = unbekannt. */
  netz: NetzArt | null
  /** Was die letzte Suche versucht hat und warum es nicht ging (Texte: GRUND_TEXT in lib/verbinden.ts). */
  versucht: Versuch[]
  /** PCs mit Forge im Heimnetz (nur, solange gesucht wird). Antippen: koppelnMit(pc). */
  gefunden: GefundenerPc[]
  /** Koppeln per Antippen laeuft; code = sechsstellige Zahl, die auch am PC steht (null = noch nicht ausgehandelt). */
  koppeln: { pc: GefundenerPc; code: string | null; /** am PC erlaubt */ erlaubt?: boolean; /** am Handy "Stimmt" getippt */ stimmt?: boolean } | null
  /** Woran es vermutlich liegt: 'firewall' = der PC wird gefunden, nimmt aber keine Verbindung an; 'ausweis' = es antwortet einer mit
   *  seinem Namen, der sich nicht ausweisen kann (neuer Schluessel am PC oder ein nachgemachter PC). */
  hinweis: 'firewall' | 'ausweis' | null
  /** Klartext zum letzten Problem, null = keins. */
  fehler: string | null
}
// Fristen: ruhig wachsende Pausen zwischen den Suchen (2 s bis 1 min); ein Anlass (Vordergrund, Netz, Fund, Knopf) sucht sofort
const PAUSE_MIN_MS = 2_000
const PAUSE_MAX_MS = 60_000
const NETZ_RUHE_MS = 700
/** App vorn und verbunden: nach so langer Stille prueft sie, ob der PC noch da ist. */
const STILLE_MS = 25_000
/** So lange haelt ein laufender Auftrag die App ohne Verbindung wach, dann endet der Hintergrunddienst und die Suche (Akku). */
const AUFGEBEN_MS = 10 * 60_000

let kopplung: PairInfo | null = null
let weitere: PairInfo[] = [] // gekoppelt, aber gerade nicht gewaehlt
let andere = false // die Seite „Verbinden“ ist offen: im Heimnetz auch suchen, wenn schon ein PC verbunden ist
let sucheVorbei = false // seit dem letzten Anlass hat eine ganze Suche nichts gefunden
let versucht: Versuch[] = []
let weg: string | null = null
let vorne = true
let koppelt: AbortController | null = null
let sagStimmt: ((ja: boolean) => void) | null = null
let wegSicher = false // die stehende Verbindung ist verschluesselt (Protokoll 2)
let ohneUhr: ReturnType<typeof setTimeout> | null = null
let aufgegeben = false
let netzUhr: ReturnType<typeof setTimeout> | null = null
let warVerbunden = false
let verdrahtet = false
let f: Finder = finder
let Socket: WsCtor | undefined

const aendere = (p: Partial<Verbindung>): void => set((s) => ({ verbindung: { ...s.verbindung, ...p } }))
/** Laeuft (nach dem letzten bekannten Stand) ein Auftrag, fuer dessen Meldungen sich das Suchen im Hintergrund lohnt? */
const auftragLaeuft = (): boolean => !aufgegeben && getState().runs.some((r) => r.status === 'running' || r.status === 'queued')
function aufgeben(): void {
  ohneUhr = null
  if (getState().conn === 'connected') return
  aufgegeben = true
  void setKeepAlive(false)
  const c = getClient()
  if (!vorne && c instanceof ForgeClient) c.ruhen()
}
const passt = (p: GefundenerPc): boolean => !kopplung?.pcId || kopplung.pcId === p.pcId

/** Zustand neu bestimmen (nach jeder Aenderung an Client, Suche oder Kopplung). */
export function verbindungNeu(): void {
  const s = getState()
  const c = getClient()
  const art: VerbindungsArt = !c && !kopplung ? 'nie_gekoppelt'
    : s.conn === 'connected' ? 'verbunden'
    : s.conn === 'denied' ? 'abgelehnt'
    : sucheVorbei || s.conn === 'closed' ? 'nicht_erreichbar' : 'sucht'
  if (kopplung && warVerbunden && art !== 'verbunden') { kopplung = { ...kopplung, zuletzt: Date.now() }; void savePair(kopplung) }
  warVerbunden = art === 'verbunden'
  if (art === 'verbunden') { aufgegeben = false; if (ohneUhr) { clearTimeout(ohneUhr); ohneUhr = null } }
  else if (c && !ohneUhr && auftragLaeuft()) ohneUhr = setTimeout(aufgeben, AUFGEBEN_MS)
  const stumm = (p: GefundenerPc): boolean => passt(p) && versucht.some((v) => v.host === p.host && v.port === p.port && v.grund === 'keine_antwort')
  const hinweis = art !== 'nicht_erreichbar' ? null : versucht.some((v) => v.grund === 'nicht_ausgewiesen') ? 'ausweis' : f.liste.some(stumm) ? 'firewall' : null
  aendere({
    hinweis,
    art, pc: kopplung?.name || s.pcName, pcId: kopplung?.pcId ?? '', zuletzt: kopplung?.zuletzt ?? null, weg: art === 'verbunden' ? weg : null,
    versucht: art === 'verbunden' ? [] : versucht, gefunden: f.liste, netz: f.netz,
    weitere: weitere.map((p) => ({ id: pcSchluessel(p), name: p.name, zuletzt: p.zuletzt ?? null })),
    ...(art === 'verbunden' ? { fehler: null } : art === 'nicht_erreichbar' || art === 'abgelehnt' ? { fehler: c?.lastError ?? null } : {})
  })
  if (c instanceof ForgeClient) c.wachen(vorne && art === 'verbunden')
  heimnetz()
}
/** Im Heimnetz suchen nur, solange die App vorn und nicht verbunden ist oder man einen anderen PC sucht (kein Dauerbetrieb, kein Akku). */
function heimnetz(): void {
  const s = getState()
  if (vorne && (s.verbindung.art !== 'verbunden' || andere) && !s.mock) void f.start(); else void f.stop()
}

function verdrahte(): void {
  if (verdrahtet) return
  verdrahtet = true
  void f.bereite()
  f.on((_l, neu) => {
    verbindungNeu()
    if (neu && kopplung && passt(neu) && getState().conn !== 'connected') anlass(false)
  })
  const netz = (): void => { if (netzUhr) clearTimeout(netzUhr); netzUhr = setTimeout(() => { netzUhr = null; if (vorne || auftragLaeuft()) anlass(true) }, NETZ_RUHE_MS) }
  f.onNetz(netz)
  if (typeof window !== 'undefined') window.addEventListener?.('online', netz)
}

/** Es gibt einen Grund, jetzt zu suchen. neu = laufende Suche mit den alten Annahmen abbrechen. */
function anlass(neu: boolean): void {
  const c = getClient()
  if (!(c instanceof ForgeClient) || !kopplung) return
  if (c.state !== 'connected') sucheVorbei = false
  if (neu) c.neuSuchen(); else c.retryNow()
  verbindungNeu()
}

async function suche(signal: AbortSignal, wer: { device: string; deviceId: string }): Promise<OffeneVerbindung> {
  const k = kopplung
  if (!k) throw new WahlFehler([])
  await Promise.race([f.bereite(), new Promise((r) => setTimeout(r, 300))]) // womit das Handy im Netz ist, entscheidet, was versucht werden darf
  if (signal.aborted) throw new WahlFehler([])
  try {
    const r = await waehle({
      wege: wegeVon(k, f.netz), signal,
      daten: { token: k.token, ...(k.pcId ? { pcId: k.pcId } : {}), ...wer, Ws: Socket ?? (globalThis as unknown as { WebSocket: WsCtor }).WebSocket },
      // Alter PC (kennt nur den offenen Token): nur zur Adresse aus dem QR-Code und nur, solange er sich nie sicher ausgewiesen
      // hat - und nie im Mobilfunk
      altErlaubt: (w) => !k.pcId && w.host === k.host && w.port === k.port && istPrivateAdresse(w.host) && (f.netz === 'wlan' || f.netz === 'vpn'),
      ...(vorne ? {
        entdeckt: (neu) => {
          f.liste.filter(passt).forEach((p) => neu({ host: p.host, port: p.port }))
          return f.on((_l, p) => { if (p && passt(p)) neu({ host: p.host, port: p.port }) })
        }
      } : {})
    })
    if (signal.aborted || kopplung !== k) { r.ws.close(1000, 'nicht gebraucht'); throw new WahlFehler([]) }
    wegSicher = r.sicher
    kopplung = lerne(k, r.weg, r.sicher ? (r.hello['wege'] as PcWege | undefined) ?? null : null, r.sicher ? { geprueft: r.hello['pcId'] as string } : {})
    void savePair(kopplung)
    versucht = []
    sucheVorbei = false
    weg = wegName(r.weg)
    return r
  } catch (e) {
    if (!signal.aborted && e instanceof WahlFehler) {
      versucht = e.versucht
      sucheVorbei = true
      if (!e.abgelehnt) queueMicrotask(verbindungNeu) // "abgelehnt" meldet der Client selbst
    }
    throw e
  }
}

async function verbinde(p: PairInfo): Promise<void> {
  kopplung = p
  aufgegeben = false
  sucheVorbei = false
  versucht = []
  warVerbunden = false
  verdrahte()
  const wer = { device: deviceName(), deviceId: await deviceId() }
  if (kopplung !== p) return // inzwischen getrennt oder neu gekoppelt
  const c = new ForgeClient({ ...wer, waehlen: (sig) => suche(sig, wer), backoffMinMs: PAUSE_MIN_MS, backoffMaxMs: PAUSE_MAX_MS, darfSuchen: () => vorne || auftragLaeuft(), stilleMs: STILLE_MS, ...(Socket ? { WebSocketImpl: Socket } : {}) })
  c.on(WEGE_KANAL, (w) => {
    if (!kopplung || !weg || !wegSicher) return
    const i = weg.lastIndexOf(':')
    kopplung = lerne(kopplung, { host: weg.slice(0, i), port: Number(weg.slice(i + 1)) }, w as PcWege)
    void savePair(kopplung)
  })
  attachClient(c, { pcName: p.name })
  verbindungNeu()
}

/** App-Start: gemerkte Kopplung laden, letzte Chat-Liste zeigen und den PC suchen. Ohne Kopplung: PCs im Heimnetz suchen. */
export async function verbindungStarten(): Promise<void> {
  verdrahte()
  let p = await loadPair()
  if (!weitere.length) weitere = await loadWeitere()
  if (!p && weitere.length && !kopplung) { p = weitere[0]!; weitere = weitere.slice(1); await tauscheChats(null, pcSchluessel(p)); await savePair(p); await saveWeitere(weitere) } // mitten im Trennen beendet
  if (!p) { verbindungNeu(); return }
  const [chats, projects] = await Promise.all([ladeChats(), ladeProjekte()])
  if (getClient()) return // inzwischen schon gekoppelt
  if (chats.length && !getState().sessions.length) set({ sessions: chats, projects, sessionsGemerkt: true })
  if (getState().screen === 'pair') set({ screen: 'sessions' })
  await verbinde(p)
}

/** Der gewaehlte PC rueckt zu den weiteren; seine Chats gehoeren nicht zum naechsten, die gemerkte Liste bleibt fuer spaeter liegen. */
async function weglegen(naechster: PairInfo): Promise<void> {
  const alt = kopplung
  if (alt && warVerbunden) alt.zuletzt = Date.now()
  kopplung = null // ab hier schreibt nichts mehr in die alte Kopplung
  warVerbunden = false
  detachClient()
  weitere = [...(alt ? [alt] : []), ...weitere].filter((x) => !gleicherPc(x, naechster))
  await tauscheChats(alt && pcSchluessel(alt), pcSchluessel(naechster))
  set({ sessions: [], runs: [], projects: [], session: null, activeRunId: null, wunschChat: null, permissions: [], asks: [], sessionsGemerkt: false })
}

/** Mit Daten aus QR-Code, Link oder Zahl koppeln. Derselbe PC: ersetzt seine Kopplung; ein anderer kommt dazu und wird gewaehlt. */
export async function pairWith(p: PairInfo): Promise<void> {
  if (kopplung && !gleicherPc(kopplung, p)) await weglegen(p)
  else weitere = weitere.filter((x) => !gleicherPc(x, p))
  await savePair(p)
  await saveWeitere(weitere)
  await verbinde(p)
}

/** Zu einem anderen schon gekoppelten PC wechseln (ohne neu zu koppeln). false = kennt die App nicht (mehr). */
export async function wechsleZu(id: string): Promise<boolean> {
  const p = weitere.find((x) => pcSchluessel(x) === id)
  if (!p) return false
  koppelnAbbrechen()
  await weglegen(p)
  await savePair(p)
  await saveWeitere(weitere)
  const [chats, projects] = await Promise.all([ladeChats(), ladeProjekte()])
  if (chats.length) set({ sessions: chats, projects, sessionsGemerkt: true })
  await verbinde(p)
  return true
}

/** Kennung des gewaehlten PCs, fuer Angefangenes, das nur zu ihm gehoert. */
export const pcJetzt = (): string => (kopplung ? pcSchluessel(kopplung) : '')

/** Einen nicht gewaehlten PC vergessen, samt seiner gemerkten Chat-Liste. */
export async function vergiss(id: string): Promise<void> {
  weitere = weitere.filter((x) => pcSchluessel(x) !== id)
  await saveWeitere(weitere)
  vergissChats(await chatsVon(id))
  vergissRegelEntwuerfe(id)
  await loescheChats(id)
  verbindungNeu()
}

/** Seite „Verbinden“ offen: auch bei bestehender Verbindung nach weiteren PCs im Heimnetz suchen. */
export function andereSuchen(an: boolean): void { if (andere !== an) { andere = an; heimnetz() } }

/** "Jetzt suchen": sofort alle Wege und das Heimnetz neu versuchen. */
export function jetztSuchen(): void {
  void f.neu()
  anlass(true)
  verbindungNeu()
}

/** Angetippten PC koppeln: beide zeigen dieselbe Zahl, am PC erlauben und am Handy bestaetigen (koppelnStimmt). true = gekoppelt. Fehler stehen in verbindung.fehler. */
export async function koppelnMit(pc: GefundenerPc): Promise<boolean> {
  koppelt?.abort()
  const ab = new AbortController()
  koppelt = ab
  sagStimmt = null
  aendere({ koppeln: { pc, code: null }, fehler: null })
  try {
    const p = await koppeln(pc, {
      Ws: Socket ?? (globalThis as unknown as { WebSocket: WsCtor }).WebSocket, device: deviceName(), deviceId: await deviceId(), signal: ab.signal,
      onCode: (code) => new Promise<boolean>((r) => { if (koppelt === ab) { sagStimmt = r; aendere({ koppeln: { pc, code } }) } }),
      onErlaubt: () => { const k = getState().verbindung.koppeln; if (koppelt === ab && k) aendere({ koppeln: { ...k, erlaubt: true } }) }
    })
    if (koppelt !== ab) return false
    koppelt = null
    aendere({ koppeln: null })
    await pairWith(p)
    return true
  } catch (e) {
    if (koppelt !== ab) return false
    koppelt = null
    aendere({ koppeln: null, fehler: (e as Error).message })
    return false
  }
}
/** Antwort des Benutzers auf "Steht am PC dieselbe Zahl?". Ohne "Stimmt" wird nichts gespeichert, auch wenn am PC erlaubt wurde. */
export function koppelnStimmt(ja: boolean): void {
  const k = getState().verbindung.koppeln
  if (!k?.code || !sagStimmt) return
  sagStimmt(ja)
  sagStimmt = null
  if (ja) aendere({ koppeln: { ...k, stimmt: true } })
}
export function koppelnAbbrechen(): void { const k = koppelt; koppelt = null; k?.abort(); aendere({ koppeln: null }) }

/** QR-Code scannen und koppeln. false = abgebrochen; wirft mit verstaendlichem Text. */
export async function scannen(): Promise<boolean> {
  const { scanQr } = await import('../lib/scan')
  const v = await scanQr()
  if (!v) return false
  const p = parsePairLink(v)
  if (!p) throw new Error('Das ist kein Kopplungs-Code von Forge. Du findest ihn am PC unter Einstellungen → System.')
  await pairWith(p)
  return true
}

/** Kopplung mit dem gewaehlten PC loeschen (auch die gemerkte Chat-Liste). Das App-Update haengt nicht an der Kopplung. Gibt es weitere
 *  PCs, ist der zuletzt benutzte dran; zurueck kommt sein Name, sonst null. */
export async function trennen(): Promise<string | null> {
  koppelnAbbrechen()
  vergissRegelEntwuerfe(pcJetzt())
  kopplung = null
  versucht = []
  weg = null
  warVerbunden = false
  vergissChats(getState().sessions.map((s) => s.id)) // Angefangenes zu diesem PC bleibt nicht auf dem Handy
  detachClient()
  await clearPair()
  await loescheChats()
  set({ ...initialState, update: getState().update })
  verbindungNeu()
  const n = weitere[0]
  if (!n) return null
  set({ screen: 'sessions' })
  await wechsleZu(pcSchluessel(n))
  return n.name
}

/** App wieder vorn: Verbindung pruefen bzw. sofort suchen. */
export function appVorn(): void {
  const kam = !vorne
  vorne = true
  aufgegeben = false
  // Eine im Hintergrund begonnene Suche kennt die Funde im Heimnetz nicht: von vorn beginnen (Android meldet das Aufwachen zweimal)
  anlass(kam && getState().conn !== 'connected')
  verbindungNeu()
}
/** App im Hintergrund: nichts mehr suchen; nur waehrend ein Auftrag laeuft, versucht sie die bekannten Adressen weiter (fuer Meldungen). */
export function appHinten(): void {
  vorne = false
  const s = getState()
  const c = getClient()
  if (c instanceof ForgeClient && !auftragLaeuft()) c.ruhen()
  if (s.conn === 'connected' && kopplung) { kopplung = { ...kopplung, zuletzt: Date.now() }; void savePair(kopplung) }
  verbindungNeu()
}

/** Chat-Liste fuer den naechsten Start merken (nur mit echtem PC und frischer Liste). */
export function chatsMerken(): void {
  const s = getState()
  if (!s.mock && kopplung && s.conn === 'connected' && !s.sessionsGemerkt) void merkeChats(s.sessions, s.runs, s.projects)
}

/** Meldung zum Zustand in einem Satz (Bildschirme koennen eigene Texte nehmen). */
export function verbindungsText(v: Verbindung, jetzt = Date.now()): string {
  const pc = v.pc || 'PC'
  switch (v.art) {
    case 'verbunden': return `Verbunden mit ${pc}`
    case 'sucht': return `Sucht ${pc} …`
    case 'nicht_erreichbar':
      if (v.hinweis === 'firewall') return `${pc} ist im Heimnetz zu sehen, nimmt aber keine Verbindung an. Läuft Forge dort, blockiert meist die Firewall. Am PC hilft Einstellungen → System, Handy verbinden, Firewall.`
      if (v.hinweis === 'ausweis') return `Ein PC mit dem Namen ${pc} antwortet, kann sich aber nicht ausweisen. Falls du am PC einen neuen Schlüssel erzeugt hast, einmal neu koppeln.`
      return `${pc} ist gerade nicht erreichbar.${v.zuletzt ? ` Zuletzt verbunden ${wann(v.zuletzt, jetzt)}.` : ''}${v.netz === 'mobil' ? ' Unterwegs am Handy das FRITZ!Box-VPN (WireGuard) einschalten.' : v.netz === 'keins' ? ' Das Handy hat gerade kein Netz.' : ''}`
    case 'abgelehnt': return `${pc} kennt diese Kopplung nicht mehr. Einmal neu koppeln, dann geht es wieder von selbst.`
    default: return 'Noch mit keinem PC gekoppelt'
  }
}
function wann(t: number, jetzt: number): string {
  const d = new Date(t)
  const tag = (x: number): number => new Date(x).setHours(0, 0, 0, 0)
  const n = Math.round((tag(jetzt) - tag(t)) / 86_400_000)
  const uhr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return n <= 0 ? `heute um ${uhr}` : n === 1 ? `gestern um ${uhr}` : `am ${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}`
}

/** Nur Mock-Modus (?mock=1&screen=pair&funde=1&code=1, erfundene Daten): Koppel-Bildschirm mit gefundenen PCs. */
export function mockVerbindung(q: URLSearchParams): void {
  const pc = { pcId: 'a'.repeat(32), name: 'BEISPIEL-PC', host: '192.168.178.40', port: 7420 }
  if (q.get('funde') === '1') aendere({ gefunden: [pc, { ...pc, pcId: 'b'.repeat(32), name: 'LAPTOP', host: '192.168.178.52' }] })
  if (q.get('code') === '1') aendere({ koppeln: { pc, code: '482913' } })
}

/** Nur fuer Tests: Suche und Socket austauschen, Zustand vergessen. */
export function verbindungFuerTests(o: { finder?: Finder; Ws?: WsCtor } = {}): void {
  kopplung = null; weitere = []; andere = false; sucheVorbei = false; versucht = []; weg = null; vorne = true; koppelt = null; warVerbunden = false; verdrahtet = false; sagStimmt = null; wegSicher = false; aufgegeben = false
  if (ohneUhr) clearTimeout(ohneUhr)
  ohneUhr = null
  f = o.finder ?? finder
  Socket = o.Ws
}
