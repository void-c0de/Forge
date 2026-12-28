// Der Weg zum PC: alle bekannten Adressen und alles, was im Heimnetz mit der richtigen Kennung gefunden wird, gleichzeitig (mit
// kleinem Abstand) versuchen. Wer die sichere Anmeldung (src/core/remote-sicher.ts) besteht, gewinnt; die anderen werden
// geschlossen. Der Token geht nie an eine Adresse, die sich nicht zuerst selbst ausgewiesen hat - einzige Ausnahme: ein alter PC,
// und nur an die Adresse aus dem QR-Code, und nur, solange dieser PC noch nie die sichere Anmeldung konnte.
import { istPcId, istPrivateAdresse, istZufallswert, SICHER_VERSION, zielErlaubt, zielMerkbar, type NetzArt, type PcWege, type Vorstellung } from '../../../src/core/remote-sicher'
import { wsUrl, type OffeneVerbindung, type PairInfo, type Weg, type WsCtor, type WsLike } from './client'
import { beweis, beweisStimmt, sicherMoeglich, Siegel, zufall } from './sicher'

export const MAX_WEGE = 8
const OPEN = 1

/** Eigener Schliesscode: die Gegenseite schickte nach der Anmeldung Klartext oder Unlesbares. */
const BRUCH = 4010

export type Grund = 'keine_antwort' | 'falscher_pc' | 'token_passt_nicht' | 'nicht_ausgewiesen' | 'gesperrt' | 'pc_zu_alt'
export const GRUND_TEXT: Record<Grund, string> = {
  keine_antwort: 'keine Antwort', falscher_pc: 'ein anderer PC', token_passt_nicht: 'kennt diese Kopplung nicht mehr',
  nicht_ausgewiesen: 'antwortet, kann sich aber nicht ausweisen',
  gesperrt: 'nach zu vielen Fehlversuchen für 10 Minuten gesperrt', pc_zu_alt: 'Forge am PC ist zu alt – dort aktualisieren'
}
export interface Versuch { host: string; port: number; grund: Grund }

export class VersuchFehler extends Error { constructor(readonly grund: Grund) { super(GRUND_TEXT[grund]) } }
/** Kein Weg fuehrte zum PC. abgelehnt = er antwortet an einer bekannten Adresse, aber der Token wurde dort erneuert. Kann sich nur
 *  ein im Heimnetz gefundener PC nicht ausweisen, ist er vielleicht nachgemacht: dann wird weiter gesucht. */
export class WahlFehler extends Error {
  readonly abgelehnt: boolean
  constructor(readonly versucht: Versuch[]) {
    const ab = versucht.some((v) => v.grund === 'token_passt_nicht')
    const g = versucht.find((v) => v.grund === 'gesperrt' || v.grund === 'pc_zu_alt')
    const fremd = versucht.some((v) => v.grund === 'nicht_ausgewiesen')
    super(ab ? 'Der PC kennt diese Kopplung nicht mehr (neuer Schlüssel). Bitte einmal neu koppeln.' : g ? `PC: ${GRUND_TEXT[g.grund]}.`
      : fremd ? 'Ein PC mit diesem Namen antwortet, kann sich aber nicht ausweisen. Falls du am PC einen neuen Schlüssel erzeugt hast, einmal neu koppeln.' : 'PC nicht erreichbar.')
    this.abgelehnt = ab
  }
}

/**
 * Ein Socket, der bis zum Anschliessen nichts verliert und nach der sicheren Anmeldung alles ver- und entschluesselt. Sieht fuer
 * ForgeClient aus wie ein normaler WebSocket. Nach der Anmeldung zaehlt unverschluesselter Text nicht mehr.
 */
export class Leitung implements WsLike {
  onopen: WsLike['onopen'] = null
  onerror: WsLike['onerror'] = null
  private siegel: Siegel | null = null
  private angemeldet = false
  private puffer: string[] = []
  private rein: Promise<void> = Promise.resolve()
  private raus: Promise<void> = Promise.resolve()
  private hoerer: WsLike['onmessage'] = null
  private beiEnde: WsLike['onclose'] = null
  private ende: { code?: number; reason?: string } | null = null
  private tot = false

  constructor(private readonly ws: WsLike) {
    ws.binaryType = 'arraybuffer'
    ws.onopen = (e) => this.onopen?.(e)
    ws.onerror = (e) => this.onerror?.(e)
    ws.onmessage = (ev) => this.kommt(ev.data)
    ws.onclose = (ev) => { if (this.siegel) void this.rein.then(() => this.beende(ev ?? {})); else this.beende(ev ?? {}) }
  }
  get readyState(): number { return this.tot ? 3 : this.ws.readyState }
  /** Die Gegenseite hat mindestens eine lesbare verschluesselte Nachricht geschickt: sie kennt den Token wirklich. */
  get sicher(): boolean { return this.angemeldet }
  get onmessage(): WsLike['onmessage'] { return this.hoerer }
  set onmessage(f: WsLike['onmessage']) { this.hoerer = f; while (this.hoerer && this.puffer.length) this.hoerer({ data: this.puffer.shift()! }) }
  get onclose(): WsLike['onclose'] { return this.beiEnde }
  set onclose(f: WsLike['onclose']) { this.beiEnde = f; if (f && this.ende) f(this.ende) }

  private beende(ev: { code?: number; reason?: string }): void { if (this.ende) return; this.ende = ev; this.beiEnde?.(ev) }
  /** Ab hier nichts mehr annehmen und sofort als beendet melden (die Gegenseite koennte das Schliessen hinauszoegern). */
  private bruch(): void {
    if (this.tot) return
    this.tot = true
    this.puffer = []
    try { this.ws.close(BRUCH, 'Nachricht nicht lesbar') } catch { /* egal */ }
    this.beende({ code: BRUCH, reason: 'Nachricht nicht lesbar' })
  }
  private gib(text: string): void { if (this.hoerer && !this.puffer.length) this.hoerer({ data: text }); else this.puffer.push(text) }
  private kommt(d: unknown): void {
    if (this.tot) return
    const s = this.siegel
    if (typeof d === 'string') {
      // Nach der eigenen Anmeldung gibt es nur noch eine Nachricht im Klartext: die Ablehnung. Alles andere kommt nicht vom PC.
      if (!s || (!this.angemeldet && istAblehnung(d))) this.gib(d); else this.bruch()
      return
    }
    if (!s) { this.bruch(); return }
    const roh = ArrayBuffer.isView(d) ? (d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer) : d as ArrayBuffer
    this.rein = this.rein.then(async () => { const t = await s.auf(roh); if (this.tot) return; this.angemeldet = true; this.gib(t) }).catch(() => this.bruch())
  }
  /** Ab jetzt verschluesselt (die eigene Anmeldung geht noch als Text hinaus). Lag schon etwas im Klartext bereit, stammt es nicht vom PC. */
  versiegle(s: Siegel, letzteKlar: string): void {
    if (this.puffer.length) { this.bruch(); return }
    this.siegel = s
    this.ws.send(letzteKlar)
  }
  send(text: string | ArrayBuffer): void {
    const s = this.siegel
    if (!s) { this.ws.send(text); return }
    this.raus = this.raus.then(async () => { const b = await s.zu(text as string); if (this.readyState === OPEN) this.ws.send(b) }).catch(() => undefined)
  }
  close(code?: number, reason?: string): void { this.ws.close(code, reason) }
}
const istAblehnung = (d: string): boolean => { try { return (JSON.parse(d) as { t?: unknown } | null)?.t === 'denied' } catch { return false } }

export interface AnmeldeDaten extends Vorstellung { token: string; pcId?: string; Ws: WsCtor; fristMs?: number }
export interface Angemeldet extends OffeneVerbindung { weg: Weg; sicher: boolean }
/** Nur ein Versuch meldet sich gleichzeitig an: der PC ersetzt sonst die eine Verbindung desselben Handys durch die andere.
 *  Freigegeben wird nur nach einem Fehlschlag - wer es geschafft hat, haelt das Tor zu, bis die anderen beendet sind. */
type Tor = () => Promise<() => void>

/** Einen Weg gehen: verbinden, PC pruefen, anmelden. gefunden = nur durch eine Ansage im Heimnetz bekannt (kann nachgemacht sein). */
export async function anmelden(weg: Weg, d: AnmeldeDaten, o: { alt?: boolean; gefunden?: boolean; tor?: Tor; signal?: AbortSignal } = {}): Promise<Angemeldet> {
  if (!sicherMoeglich()) { if (o.alt) return altAnmelden(weg, d, o); throw new VersuchFehler('pc_zu_alt') }
  const g = gespraech(weg, d, o.signal)
  const abgelehnt: Grund = o.gefunden ? 'nicht_ausgewiesen' : 'token_passt_nicht'
  let frei: (() => void) | undefined
  try {
    await g.offen
    const a = zufall()
    g.l.send(JSON.stringify({ t: 'hi', v: SICHER_VERSION, a }))
    const m = await g.lies()
    if (m.t === 'denied') { g.zu(); if (o.alt) return await altAnmelden(weg, d, o); throw new VersuchFehler('pc_zu_alt') }
    if (m.t !== 'challenge' || typeof m.pcId !== 'string' || !istZufallswert(m.b) || m.b === a) throw new VersuchFehler('falscher_pc')
    if (d.pcId && m.pcId !== d.pcId) throw new VersuchFehler('falscher_pc')
    // Erst muss der PC zeigen, dass er den Token kennt. Kann er das nicht, erfaehrt er von uns nichts.
    if (!(await beweisStimmt(m.proof, d.token, 'pc', m.pcId, a, m.b))) throw new VersuchFehler(d.pcId || o.alt ? abgelehnt : 'falscher_pc')
    const wer = { device: d.device.slice(0, 60), deviceId: d.deviceId ?? '' }
    const [siegel, proof] = await Promise.all([Siegel.neu(d.token, a, m.b), beweis(d.token, 'app', m.pcId, a, m.b, wer)])
    frei = await g.vorEnde(o.tor?.() ?? Promise.resolve(() => undefined))
    g.l.versiegle(siegel, JSON.stringify({ t: 'auth', v: SICHER_VERSION, proof, ...wer }))
    const h = await g.lies()
    if (h.t === 'denied') throw new VersuchFehler(abgelehnt)
    if (h.t !== 'hello' || !g.l.sicher) throw new VersuchFehler('nicht_ausgewiesen')
    return { ws: g.nimm(), hello: { ...h, pcId: m.pcId }, weg, sicher: true }
  } catch (e) { g.zu(); frei?.(); throw e instanceof VersuchFehler ? e : new VersuchFehler('keine_antwort') }
}

/** Alter PC: Token offen in der ersten Nachricht - nur zur Adresse aus dem QR-Code. */
async function altAnmelden(weg: Weg, d: AnmeldeDaten, o: { tor?: Tor; signal?: AbortSignal }): Promise<Angemeldet> {
  const g = gespraech(weg, d, o.signal)
  let frei: (() => void) | undefined
  try {
    await g.offen
    frei = await g.vorEnde(o.tor?.() ?? Promise.resolve(() => undefined))
    g.l.send(JSON.stringify({ t: 'auth', token: d.token, device: d.device, ...(d.deviceId ? { deviceId: d.deviceId } : {}) }))
    const h = await g.lies()
    if (h.t !== 'hello') throw new VersuchFehler(h.t === 'denied' ? 'token_passt_nicht' : 'falscher_pc')
    return { ws: g.nimm(), hello: h, weg, sicher: false }
  } catch (e) { g.zu(); frei?.(); throw e instanceof VersuchFehler ? e : new VersuchFehler('keine_antwort') }
}

/** Frage-Antwort ueber einen neuen Socket mit Frist und Abbruch. */
export function gespraech(weg: Pick<Weg, 'host' | 'port'>, d: Pick<AnmeldeDaten, 'Ws' | 'fristMs'>, signal?: AbortSignal): {
  l: Leitung; offen: Promise<void>; lies: () => Promise<Record<string, unknown>>; vorEnde: <T>(p: Promise<T>) => Promise<T>; nimm: () => Leitung; zu: () => void
} {
  if (!zielMerkbar(weg.host)) throw new VersuchFehler('keine_antwort') // nie zu einer oeffentlichen Adresse
  const l = new Leitung(new d.Ws(wsUrl(weg)))
  let abbruch: (e: Error) => void = () => undefined
  const stopp = new Promise<never>((_r, n) => { abbruch = n })
  stopp.catch(() => undefined)
  const uhr = setTimeout(() => abbruch(new VersuchFehler('keine_antwort')), d.fristMs ?? 6000)
  const ab = (): void => abbruch(new VersuchFehler('keine_antwort'))
  if (signal?.aborted) ab()
  signal?.addEventListener('abort', ab)
  const fertig = (): void => { clearTimeout(uhr); signal?.removeEventListener('abort', ab) }
  l.onerror = () => undefined
  l.onclose = (ev) => abbruch(new VersuchFehler(ev?.code === 4004 ? 'gesperrt' : ev?.code === BRUCH ? 'nicht_ausgewiesen' : 'keine_antwort'))
  const vorEnde = <T,>(p: Promise<T>): Promise<T> => Promise.race([p, stopp])
  return {
    l, vorEnde,
    offen: vorEnde(new Promise<void>((r) => { l.onopen = () => r(); if (l.readyState === OPEN) r() })),
    lies: () => vorEnde(new Promise((r, n) => {
      l.onmessage = (ev) => { l.onmessage = null; try { r(JSON.parse(String(ev.data))) } catch { n(new VersuchFehler('falscher_pc')) } }
    })),
    nimm: () => { fertig(); l.onclose = null; return l },
    zu: () => { fertig(); l.onclose = null; l.onmessage = null; try { l.close(1000, 'Ende') } catch { /* egal */ } }
  }
}

export interface WahlOptionen {
  wege: Weg[]
  daten: AnmeldeDaten
  signal?: AbortSignal
  /** Im Heimnetz gefundene PCs: meldet schon bekannte sofort und neue, solange gesucht wird. Rueckgabe = abmelden. */
  entdeckt?: (neu: (w: Weg) => void) => () => void
  /** So lange mindestens auf Funde im Heimnetz warten, bevor "nicht erreichbar" gilt. */
  suchzeitMs?: number
  /** Vorsprung des letzten guten Weges, danach Abstand zwischen den anderen. */
  vorsprungMs?: number
  abstandMs?: number
  altErlaubt?: (w: Weg) => boolean
}
export const wegName = (w: Pick<Weg, 'host' | 'port'>): string => `${w.host}:${w.port}`

/** Den schnellsten Weg finden, der die Anmeldung besteht. Wirft WahlFehler mit allem, was versucht wurde. */
export function waehle(o: WahlOptionen): Promise<Angemeldet> {
  return new Promise((ok, nein) => {
    const alle = new AbortController()
    const versucht: Versuch[] = []
    // Bekannt ist nur eine Adresse, die der PC selbst verschluesselt genannt hat. Auf einen Namen (.local) kann im Heimnetz jeder antworten.
    const bekannt = new Set(o.wege.filter((w) => istPrivateAdresse(w.host)).map(wegName))
    const gesehen = new Set<string>()
    const offen = new Set<string>()
    const nochmal = new Set<string>()
    const uhren = new Set<ReturnType<typeof setTimeout>>()
    const rest = o.wege.filter((w) => zielMerkbar(w.host))
    let laufend = 0
    let fertig = false
    let suchtNoch = !!o.entdeckt
    let abmelden: () => void = () => undefined
    let vorher: Promise<void> = Promise.resolve()
    const tor: Tor = () => { const warte = vorher; let auf: () => void = () => undefined; vorher = new Promise((r) => { auf = r }); return warte.then(() => auf) }
    const schluss = (): void => { fertig = true; abmelden(); uhren.forEach(clearTimeout); o.signal?.removeEventListener('abort', aus); alle.abort() }
    const aus = (): void => { if (!fertig) { schluss(); nein(new WahlFehler(versucht)) } }
    const spaeter = (f: () => void, ms: number): void => { const u = setTimeout(() => { uhren.delete(u); if (!fertig) f() }, ms); uhren.add(u) }
    const pruefe = (): void => { if (!fertig && !laufend && !rest.length && !suchtNoch) { schluss(); nein(new WahlFehler(versucht)) } }
    const geh = (w: Weg, fund = false): void => {
      const name = wegName(w)
      if (fertig || !zielMerkbar(w.host)) return
      if (offen.has(name)) { if (fund) nochmal.add(name); return }
      if (gesehen.has(name) && !fund) return // ein Fund heisst: der PC ist (wieder) da, auch wenn die Adresse eben noch stumm war
      gesehen.add(name)
      offen.add(name)
      laufend++
      anmelden(w, o.daten, { alt: o.altErlaubt?.(w) ?? false, gefunden: !bekannt.has(name), tor, signal: alle.signal }).then((x) => {
        laufend--
        if (fertig) { try { x.ws.close(1000, 'nicht gebraucht') } catch { /* egal */ } return }
        schluss()
        ok(x)
      }, (e: VersuchFehler) => {
        laufend--
        offen.delete(name)
        if (fertig) return
        const alt = versucht.findIndex((v) => wegName(v) === name)
        if (alt >= 0) versucht.splice(alt, 1)
        versucht.push({ host: w.host, port: w.port, grund: e.grund ?? 'keine_antwort' })
        if (nochmal.delete(name)) { geh(w, true); return }
        naechste()
        pruefe()
      })
    }
    let reihe = false
    const naechste = (): void => {
      if (reihe) return
      reihe = true
      const weiter = (): void => { const w = rest.shift(); if (w) { geh(w); if (rest.length) spaeter(weiter, o.abstandMs ?? 120) } pruefe() }
      weiter()
    }
    if (o.signal?.aborted) { aus(); return }
    o.signal?.addEventListener('abort', aus)
    const erster = rest.shift()
    if (erster) geh(erster)
    spaeter(naechste, erster ? o.vorsprungMs ?? 400 : 0)
    if (o.entdeckt) {
      spaeter(() => { suchtNoch = false; pruefe() }, o.suchzeitMs ?? 5000)
      const ab = o.entdeckt((w) => geh(w, true))
      if (fertig) ab(); else abmelden = ab
    }
  })
}

// ---- Kopplung: Wege merken ----
/** Bekannte Wege, der letzte gute zuerst; nur, was im jetzigen Netz angewaehlt werden darf (Namen nie im Mobilfunk). */
export function wegeVon(p: PairInfo, netz: NetzArt | null = null): Weg[] {
  const liste = [...(p.wege ?? [])]
  if (!liste.some((w) => w.host === p.host)) liste.push({ host: p.host, port: p.port })
  const gut = liste.reduce<Weg | null>((b, w) => (w.gut && (!b || w.gut > (b.gut ?? 0)) ? w : b), null)
  return (gut ? [gut, ...liste.filter((w) => w !== gut)] : liste).filter((w) => zielErlaubt(w.host, netz)).slice(0, MAX_WEGE)
}
/** Nach der Anmeldung (oder bei neuen Adressen) dazulernen: benutzter Weg, alles vom PC, dann fruehere gute Wege; hoechstens 8.
 *  geprueft = Kennung, mit der sich der PC eben ausgewiesen hat. Eine bekannte Kennung aendert sich nie; passt die Nachricht nicht
 *  dazu, wird nichts daraus gelernt. */
export function lerne(p: PairInfo, benutzt: Weg, w: PcWege | null, o: { jetzt?: number; geprueft?: string } = {}): PairInfo {
  const jetzt = o.jetzt ?? Date.now()
  const id = p.pcId ?? o.geprueft
  if (!w || !istPcId(id) || w.pcId !== id || (o.geprueft !== undefined && o.geprueft !== id)) return { ...p, zuletzt: jetzt }
  const port = Number.isInteger(w.port) && w.port > 0 && w.port < 65536 ? w.port : benutzt.port
  const ziele = (x: unknown): string[] => (Array.isArray(x) ? x.filter((h): h is string => typeof h === 'string' && zielMerkbar(h)) : [])
  const alt = [...(p.wege ?? [])].filter((x) => x.gut && zielMerkbar(x.host)).sort((a, b) => (b.gut ?? 0) - (a.gut ?? 0))
  const gutVon = (h: string): number | undefined => alt.find((x) => x.host === h)?.gut
  const alle: Weg[] = [{ host: benutzt.host, port: benutzt.port, gut: jetzt }, ...[...ziele(w.adressen), ...ziele(w.namen)].map((host) => ({ host, port, ...(gutVon(host) ? { gut: gutVon(host) } : {}) })), ...alt]
  const wege = alle.filter((x, i) => alle.findIndex((y) => y.host === x.host) === i).slice(0, MAX_WEGE)
  return { ...p, host: benutzt.host, port: benutzt.port, name: (typeof w.name === 'string' && w.name ? w.name : p.name).slice(0, 60), pcId: id, wege, zuletzt: jetzt }
}
