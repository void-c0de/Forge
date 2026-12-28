// Fernzugriff: sichere Anmeldung auf der PC-Seite (Ablauf und Texte: core/remote-sicher.ts). Ohne Electron, testbar.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { hostname } from 'node:os'
import { beweisText, istZufallswert, sitzungsSalz, sitzungsZweck, zaehlerNonce, type PcWege, type Richtung, type Rolle, type Vorstellung } from '../core/remote-sicher'

export const zufallswert = (): string => randomBytes(32).toString('base64url')
/** Feste, zufaellige Kennung dieses PCs (kein Bezug zu Geraetedaten). Im gemeinsamen Datenordner gilt sie fuer Windows und Linux. */
export const neuePcId = (): string => randomBytes(16).toString('hex')

export function beweis(token: string, rolle: Rolle, pcId: string, a: string, b: string, wer?: Vorstellung): string {
  return createHmac('sha256', token).update(beweisText(rolle, pcId, a, b, wer)).digest('base64url')
}
export function gleich(x: unknown, y: string): boolean {
  if (typeof x !== 'string') return false
  const a = Buffer.from(x)
  const b = Buffer.from(y)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Verschluesselung einer angemeldeten Verbindung. "schreibt" = Richtung, in die diese Seite sendet. */
export class Siegel {
  private readonly kRaus: Buffer
  private readonly kRein: Buffer
  private raus = 0
  private rein = 0
  constructor(token: string, a: string, b: string, schreibt: Richtung = 'pc-app') {
    const k = (r: Richtung): Buffer => Buffer.from(hkdfSync('sha256', token, sitzungsSalz(a, b), sitzungsZweck(r), 32))
    this.kRaus = k(schreibt)
    this.kRein = k(schreibt === 'pc-app' ? 'app-pc' : 'pc-app')
  }
  zu(text: string): Buffer {
    const c = createCipheriv('aes-256-gcm', this.kRaus, zaehlerNonce(this.raus++))
    return Buffer.concat([c.update(text, 'utf8'), c.final(), c.getAuthTag()])
  }
  /** Wirft, wenn die Nachricht nicht von der Gegenseite stammt, wiederholt wurde oder veraendert ist. */
  auf(daten: Buffer): string {
    if (daten.length < 16) throw new Error('zu kurz')
    const d = createDecipheriv('aes-256-gcm', this.kRein, zaehlerNonce(this.rein))
    d.setAuthTag(daten.subarray(daten.length - 16))
    const s = Buffer.concat([d.update(daten.subarray(0, daten.length - 16)), d.final()]).toString('utf8')
    this.rein++
    return s
  }
}

/** Eine laufende Anmeldung nach Protokoll 2: Frage an die App und Pruefung ihrer Antwort. */
export class Anmeldung {
  readonly b = zufallswert()
  constructor(readonly token: string, private readonly pcId: string, readonly a: string) {}
  static von(msg: Record<string, unknown>, token: string, pcId: string): Anmeldung | null {
    return msg['t'] === 'hi' && token && istZufallswert(msg['a']) ? new Anmeldung(token, pcId, msg['a']) : null
  }
  frage(): Record<string, unknown> {
    return { t: 'challenge', v: 2, pcId: this.pcId, b: this.b, proof: beweis(this.token, 'pc', this.pcId, this.a, this.b) }
  }
  stimmt(msg: Record<string, unknown>, wer: Vorstellung): boolean {
    return msg['t'] === 'auth' && gleich(msg['proof'], beweis(this.token, 'app', this.pcId, this.a, this.b, wer))
  }
  siegel(): Siegel { return new Siegel(this.token, this.a, this.b) }
}

/** Alle Wege zu diesem PC: Adressen im Heimnetz/VPN und die Namen, die FRITZ!Box bzw. das Heimnetz dafuer kennt. */
export function pcWege(pcId: string, port: number, adressen: string[], name = hostname()): PcWege {
  const kurz = name.split('.')[0].toLowerCase()
  const ok = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(kurz)
  return { pcId, name, port, adressen: adressen.slice(0, 5), namen: ok ? [`${kurz}.fritz.box`, `${kurz}.local`] : [] } // nie der blosse Name: den fragte das Handy unterwegs bei fremden Namensservern an
}
