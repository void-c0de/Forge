// Fernzugriff: Ansage im Heimnetz (mDNS/DNS-SD, _forge._tcp), damit das Handy seinen PC findet, auch wenn der Router ihm eine
// andere Adresse gegeben hat. Ohne Electron, testbar. Kleine eigene Umsetzung (RFC 6762/6763), nur antworten und ansagen:
// - laeuft nur, solange der Fernzugriff eingeschaltet ist und wirklich lauscht; aus = kein Socket, kein Paket
// - nur auf privaten IPv4-Anschluessen, je Anschluss nur dessen eigene Adresse; Inhalt: Protokoll, Kennung, PC-Name - nie der Token
// - teilt sich Port 5353 mit anderen Programmen (reuseAddr); fehlt Port oder Netz, geht Forge ohne Ansage weiter (QR-Code bleibt)
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram'
import type { PcWege } from '../core/remote-sicher'

export const MDNS_ADRESSE = '224.0.0.251'
export const MDNS_PORT = 5353
export const DIENST = '_forge._tcp.local'
const DIENSTE = '_services._dns-sd._udp.local'
const T = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 } as const
const TTL_KURZ = 120
const TTL_LANG = 4500

export interface Frage { name: string; typ: number; einzeln: boolean }
export interface Eintrag { name: string; typ: number; ttl: number; daten: string | string[] | { port: number; ziel: string }; flush?: boolean }
export interface Paket { id: number; antwort: boolean; fragen: Frage[]; eintraege: Eintrag[] }

// ---- Pakete lesen und schreiben ----------------------------------------------------------------------------------------
function nameZu(name: string | string[]): Buffer {
  const teile = Array.isArray(name) ? name : name.split('.')
  const b: Buffer[] = []
  for (const t of teile) {
    const x = Buffer.from(t, 'utf8').subarray(0, 63)
    b.push(Buffer.from([x.length]), x)
  }
  b.push(Buffer.from([0]))
  return Buffer.concat(b)
}
/** Name ab off; folgt Verweisen (Kompression) nur rueckwaerts und begrenzt - ein kaputtes Paket kann nichts aufhaengen. */
function nameAus(buf: Buffer, off: number): { name: string; ende: number } {
  const teile: string[] = []
  let p = off
  let ende = -1
  let sprung = 0
  let laenge = 0
  for (;;) {
    if (p >= buf.length) throw new Error('abgeschnitten')
    const n = buf[p]
    if (n === 0) { if (ende < 0) ende = p + 1; break }
    if ((n & 0xc0) === 0xc0) {
      if (p + 1 >= buf.length) throw new Error('abgeschnitten')
      const ziel = ((n & 0x3f) << 8) | buf[p + 1]
      if (ende < 0) ende = p + 2
      if (ziel >= p || ++sprung > 20) throw new Error('Verweis im Kreis')
      p = ziel
      continue
    }
    if (n & 0xc0 || p + 1 + n > buf.length || (laenge += n + 1) > 255) throw new Error('ungültiger Name')
    teile.push(buf.toString('utf8', p + 1, p + 1 + n))
    p += 1 + n
  }
  return { name: teile.join('.'), ende }
}

/** Paket lesen; null = kaputt oder nicht fuer uns lesbar (nie eine Ausnahme). */
export function lesePaket(buf: Buffer): Paket | null {
  try {
    if (buf.length < 12) return null
    const antwort = (buf[2] & 0x80) !== 0
    const nF = buf.readUInt16BE(4)
    const nE = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10)
    if (nF > 100 || nE > 500) return null
    let p = 12
    const fragen: Frage[] = []
    for (let i = 0; i < nF; i++) {
      const n = nameAus(buf, p)
      const typ = buf.readUInt16BE(n.ende)
      const kl = buf.readUInt16BE(n.ende + 2)
      fragen.push({ name: n.name, typ, einzeln: (kl & 0x8000) !== 0 })
      p = n.ende + 4
    }
    const eintraege: Eintrag[] = []
    for (let i = 0; i < nE; i++) {
      const n = nameAus(buf, p)
      const typ = buf.readUInt16BE(n.ende)
      const ttl = buf.readUInt32BE(n.ende + 4)
      const len = buf.readUInt16BE(n.ende + 8)
      const d = n.ende + 10
      if (d + len > buf.length) return null
      const e = { name: n.name, typ, ttl }
      if (typ === T.PTR) eintraege.push({ ...e, daten: nameAus(buf, d).name })
      else if (typ === T.SRV) eintraege.push({ ...e, daten: { port: buf.readUInt16BE(d + 4), ziel: nameAus(buf, d + 6).name } })
      else if (typ === T.A && len === 4) eintraege.push({ ...e, daten: [...buf.subarray(d, d + 4)].join('.') })
      else if (typ === T.TXT) {
        const texte: string[] = []
        for (let q = d; q < d + len; q += 1 + buf[q]) texte.push(buf.toString('utf8', q + 1, Math.min(d + len, q + 1 + buf[q])))
        eintraege.push({ ...e, daten: texte })
      }
      p = d + len
    }
    return { id: buf.readUInt16BE(0), antwort, fragen, eintraege }
  } catch { return null }
}

export function schreibePaket(o: { id?: number; antwort: boolean; fragen?: Frage[]; eintraege?: Eintrag[]; weitere?: Eintrag[] }): Buffer {
  const kopf = Buffer.alloc(12)
  kopf.writeUInt16BE(o.id ?? 0, 0)
  kopf.writeUInt16BE(o.antwort ? 0x8400 : 0, 2)
  kopf.writeUInt16BE(o.fragen?.length ?? 0, 4)
  kopf.writeUInt16BE(o.eintraege?.length ?? 0, 6)
  kopf.writeUInt16BE(o.weitere?.length ?? 0, 10)
  const b: Buffer[] = [kopf]
  for (const f of o.fragen ?? []) {
    const x = Buffer.alloc(4)
    x.writeUInt16BE(f.typ, 0)
    x.writeUInt16BE(f.einzeln ? 0x8001 : 1, 2)
    b.push(nameZu(f.name), x)
  }
  for (const e of [...(o.eintraege ?? []), ...(o.weitere ?? [])]) {
    let d: Buffer
    if (e.typ === T.SRV) {
      const s = e.daten as { port: number; ziel: string }
      const x = Buffer.alloc(6)
      x.writeUInt16BE(s.port, 4)
      d = Buffer.concat([x, nameZu(s.ziel)])
    } else if (e.typ === T.TXT) d = Buffer.concat((e.daten as string[]).map((t) => { const x = Buffer.from(t, 'utf8').subarray(0, 255); return Buffer.concat([Buffer.from([x.length]), x]) }))
    else if (e.typ === T.A) d = Buffer.from((e.daten as string).split('.').map(Number))
    else d = nameZu(e.daten as string)
    const x = Buffer.alloc(10)
    x.writeUInt16BE(e.typ, 0)
    x.writeUInt16BE(e.flush ? 0x8001 : 1, 2)
    x.writeUInt32BE(e.ttl, 4)
    x.writeUInt16BE(d.length, 8)
    b.push(nameZu(e.name), x, d)
  }
  return Buffer.concat(b)
}

// ---- Was dieser PC ansagt ----------------------------------------------------------------------------------------------
/** Namen eindeutig je PC (Stueck der Kennung): zwei gleich benannte PCs stoeren sich nicht, und kein fremder Eintrag wird beruehrt. */
export function eintraege(w: PcWege, ip: string, ttl0 = false): { ptr: Eintrag; srv: Eintrag; txt: Eintrag; a: Eintrag; liste: Eintrag } {
  const kurz = w.pcId.slice(0, 8)
  const pc = w.name.replace(/[.\p{Cc}]/gu, ' ').trim().slice(0, 40) || 'PC'
  const instanz = `Forge ${pc} ${kurz}`.replace(/\s+/g, ' ')
  const voll = `${instanz}.${DIENST}`
  const ziel = `forge-${kurz}.local`
  const ttl = (n: number): number => (ttl0 ? 0 : n)
  return {
    ptr: { name: DIENST, typ: T.PTR, ttl: ttl(TTL_LANG), daten: voll },
    srv: { name: voll, typ: T.SRV, ttl: ttl(TTL_KURZ), daten: { port: w.port, ziel }, flush: true },
    txt: { name: voll, typ: T.TXT, ttl: ttl(TTL_LANG), daten: ['v=2', `id=${w.pcId}`, `n=${pc}`], flush: true },
    a: { name: ziel, typ: T.A, ttl: ttl(TTL_KURZ), daten: ip, flush: true },
    liste: { name: DIENSTE, typ: T.PTR, ttl: ttl(TTL_LANG), daten: DIENST }
  }
}

/** Antwort auf ein Paket; null = geht uns nichts an. */
export function antwortAuf(p: Paket, w: PcWege, ip: string): { eintraege: Eintrag[]; weitere: Eintrag[] } | null {
  if (p.antwort) return null
  const e = eintraege(w, ip)
  const raus = new Set<Eintrag>()
  for (const f of p.fragen) {
    const n = f.name.toLowerCase()
    for (const x of Object.values(e)) if (x.name.toLowerCase() === n && (f.typ === x.typ || f.typ === T.ANY)) raus.add(x)
  }
  // schon bekannt (die Frage nennt unseren Eintrag mit noch langer Laufzeit): nicht wiederholen
  if (p.eintraege.some((x) => x.typ === T.PTR && x.name.toLowerCase() === DIENST && x.daten === e.ptr.daten && x.ttl > TTL_LANG / 2)) raus.delete(e.ptr)
  if (!raus.size) return null
  const weitere = raus.has(e.ptr) ? [e.srv, e.txt, e.a] : raus.has(e.srv) ? [e.a] : []
  return { eintraege: [...raus], weitere: weitere.filter((x) => !raus.has(x)) }
}

// ---- Dienst ------------------------------------------------------------------------------------------------------------
type Steckdose = Pick<Socket, 'on' | 'bind' | 'send' | 'close' | 'addMembership' | 'setMulticastInterface' | 'setMulticastTTL' | 'setMulticastLoopback' | 'unref'>
export interface AnsageDeps {
  istPrivat: (a: string) => boolean
  log?: (m: string) => void
  /** Status geaendert (Einstellungen zeigen, ob die Ansage laeuft). */
  onStatus?: () => void
  /** Tests: eigener Socket, anderer Port. */
  socket?: () => Steckdose
  port?: number
  /** Abstand der zweiten Ansage und Pause bis zur naechsten gleichen Antwort (ms). */
  zweiteMs?: number
  pauseMs?: number
}

export class Ansage {
  private s: Steckdose | null = null
  private w: PcWege | null = null
  private dabei = new Set<string>()
  private fehler: string | undefined
  private zweite: NodeJS.Timeout | null = null
  private kette: Promise<void> = Promise.resolve()
  private zuletzt = 0
  constructor(private readonly deps: AnsageDeps) {}

  status(): { an: boolean; fehler?: string } { return { an: !!this.s && this.dabei.size > 0 && !this.fehler, ...(this.fehler ? { fehler: this.fehler } : {}) } }

  /** Ansagen bzw. mit neuen Angaben erneut ansagen (Start, Aufwachen, Netz geaendert). */
  an(w: PcWege): void {
    this.w = w
    if (!this.s) this.oeffne()
    else this.los()
  }

  private oeffne(): void {
    this.fehler = undefined
    this.dabei.clear()
    let s: Steckdose
    try {
      s = this.deps.socket?.() ?? createSocket({ type: 'udp4', reuseAddr: true })
      this.s = s
      s.on('error', (e: Error) => this.kaputt(s, e))
      s.on('message', (d: Buffer, r: RemoteInfo) => { if (this.s === s) this.nachricht(d, r) })
      s.bind({ port: this.deps.port ?? MDNS_PORT, exclusive: false }, () => {
        if (this.s !== s) return
        try { s.setMulticastTTL(255); s.setMulticastLoopback(true); s.unref() } catch { /* geht auch ohne */ }
        this.los()
      })
    } catch (e) { this.kaputt(null, e as Error) }
  }

  /** Port belegt, kein Netz, Netz weg: aufraeumen, merken, beim naechsten an() neu versuchen. Forge laeuft weiter. */
  private kaputt(s: Steckdose | null, e: Error): void {
    if (s && this.s !== s) return
    this.s = null
    try { s?.close() } catch { /* schon zu */ }
    this.fehler = 'Dieser PC kann sich im Heimnetz gerade nicht ansagen. Verbinden über den QR-Code geht trotzdem.'
    this.deps.log?.(`[finden] ${e.message}`)
    this.deps.onStatus?.()
  }

  private ips(): string[] { return (this.w?.adressen ?? []).filter((a) => this.deps.istPrivat(a) && /^\d+\.\d+\.\d+\.\d+$/.test(a)) }

  private los(): void {
    const s = this.s
    if (!s) return
    for (const ip of this.ips()) {
      // Nach Netzwechsel/Aufwachen kann die Mitgliedschaft weg sein: jedes Mal neu anmelden, "schon dabei" ist kein Fehler
      try { s.addMembership(MDNS_ADRESSE, ip); this.dabei.add(ip) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') this.dabei.add(ip); else this.dabei.delete(ip) }
    }
    this.fehler = undefined
    this.rufe()
    if (this.zweite) clearTimeout(this.zweite)
    this.zweite = setTimeout(() => { this.zweite = null; this.rufe() }, this.deps.zweiteMs ?? 1000)
    this.zweite.unref?.()
    this.deps.onStatus?.()
  }

  private rufe(ende = false): void {
    const w = this.w
    if (!w) return
    for (const ip of this.ips()) {
      const e = eintraege(w, ip, ende)
      this.sende(schreibePaket({ antwort: true, eintraege: [e.ptr, e.srv, e.txt, e.a] }), ip)
    }
  }

  /** Ueber genau einen Anschluss senden. Nacheinander, weil der Socket nur einen aktuellen Anschluss kennt. */
  private sende(p: Buffer, ip: string): void {
    const s = this.s
    if (!s) return
    this.kette = this.kette.then(() => new Promise<void>((r) => {
      try { s.setMulticastInterface(ip); s.send(p, this.deps.port ?? MDNS_PORT, MDNS_ADRESSE, () => r()) } catch { r() }
    }))
  }

  private nachricht(d: Buffer, r: RemoteInfo): void {
    const w = this.w
    if (!w || !this.deps.istPrivat(r.address)) return
    const p = lesePaket(d)
    if (!p || p.antwort || !p.fragen.length) return
    const ips = this.ips()
    // Einfache Abfrage (Absender nicht Port 5353): direkt und einzeln beantworten, sonst wie ueblich an alle im Netz
    const eigene = beste(ips, r.address)
    if (!eigene) return
    const einfach = r.port !== (this.deps.port ?? MDNS_PORT)
    const a = antwortAuf(p, w, eigene)
    if (!a) return
    if (einfach) {
      const kurz = (e: Eintrag): Eintrag => ({ ...e, ttl: Math.min(e.ttl, 10), flush: false })
      try { this.s?.send(schreibePaket({ id: p.id, antwort: true, fragen: p.fragen, eintraege: a.eintraege.map(kurz), weitere: a.weitere.map(kurz) }), r.port, r.address, () => undefined) } catch { /* egal */ }
      return
    }
    const t = Date.now()
    if (t - this.zuletzt < (this.deps.pauseMs ?? 250)) return // viele Fragen auf einmal: eine Antwort an alle reicht
    this.zuletzt = t
    for (const ip of ips) {
      const x = antwortAuf(p, w, ip)
      if (x) this.sende(schreibePaket({ antwort: true, eintraege: x.eintraege, weitere: x.weitere }), ip)
    }
  }

  /** Abmelden (Laufzeit 0) und Socket schliessen. Danach geht nichts mehr hinaus. */
  aus(): void {
    if (this.zweite) clearTimeout(this.zweite)
    this.zweite = null
    this.fehler = undefined
    const s = this.s
    if (!s) { this.w = null; return }
    this.rufe(true)
    this.w = null
    this.dabei.clear()
    const zu = (): void => { try { s.close() } catch { /* schon zu */ } }
    const letzte = this.kette
    this.s = null
    const frist = setTimeout(zu, 500)
    frist.unref?.()
    void letzte.then(() => { clearTimeout(frist); zu() })
  }
}

/** Eigene Adresse im selben Netz wie der Fragende (kleinster Abstand), sonst die erste. */
function beste(ips: string[], fremd: string): string | null {
  const z = (a: string): number => a.split('.').reduce((n, x) => n * 256 + Number(x), 0)
  const f = z(fremd)
  return ips.map((ip) => ({ ip, d: Math.abs(z(ip) - f) })).sort((a, b) => a.d - b.d)[0]?.ip ?? null
}
