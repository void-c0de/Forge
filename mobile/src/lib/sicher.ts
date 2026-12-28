// Sichere Anmeldung und Koppeln: Rechnen auf der App-Seite mit WebCrypto. Ablauf und Texte: src/core/remote-sicher.ts.
import {
  ausB64u, beweisText, codeAusHash, codeText, festlegungsText, koppelProtokoll, koppelZweck, sitzungsSalz, sitzungsZweck,
  zaehlerNonce, zuB64u, type KoppelTeile, type Richtung, type Rolle, type Vorstellung
} from '../../../src/core/remote-sicher'

const enc = new TextEncoder()
const krypto = (): Crypto | undefined => (globalThis as { crypto?: Crypto }).crypto
/** Kann diese WebView die sichere Anmeldung? (http://localhost gilt als sicher; sehr alte WebViews evtl. nicht.) */
export const sicherMoeglich = (): boolean => !!krypto()?.subtle
const subtle = (): SubtleCrypto => {
  const s = krypto()?.subtle
  if (!s) throw new Error('Die Android-WebView ist zu alt für die sichere Verbindung – bitte „Android System WebView“ aktualisieren.')
  return s
}
export function zufall(n = 32): string { const u = new Uint8Array(n); krypto()!.getRandomValues(u); return zuB64u(u) }

async function hmac(token: string, zweck: 'sign' | 'verify'): Promise<CryptoKey> {
  return subtle().importKey('raw', enc.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, [zweck])
}
export async function beweis(token: string, rolle: Rolle, pcId: string, a: string, b: string, wer?: Vorstellung): Promise<string> {
  return zuB64u(new Uint8Array(await subtle().sign('HMAC', await hmac(token, 'sign'), enc.encode(beweisText(rolle, pcId, a, b, wer)))))
}
/** Beweis des PCs pruefen (subtle.verify vergleicht in konstanter Zeit). */
export async function beweisStimmt(proof: unknown, token: string, rolle: Rolle, pcId: string, a: string, b: string): Promise<boolean> {
  if (typeof proof !== 'string') return false
  try { return await subtle().verify('HMAC', await hmac(token, 'verify'), ausB64u(proof), enc.encode(beweisText(rolle, pcId, a, b))) } catch { return false }
}

/** Verschluesselung einer angemeldeten Verbindung (Gegenstueck zu Siegel in src/main/remote-anmeldung.ts). */
export class Siegel {
  private raus = 0
  private rein = 0
  private constructor(private readonly kRaus: CryptoKey, private readonly kRein: CryptoKey) {}
  static async neu(token: string, a: string, b: string): Promise<Siegel> {
    const roh = await subtle().importKey('raw', enc.encode(token), 'HKDF', false, ['deriveKey'])
    const k = (r: Richtung, z: 'encrypt' | 'decrypt'): Promise<CryptoKey> => subtle().deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(sitzungsSalz(a, b)), info: enc.encode(sitzungsZweck(r)) }, roh, { name: 'AES-GCM', length: 256 }, false, [z])
    const [raus, rein] = await Promise.all([k('app-pc', 'encrypt'), k('pc-app', 'decrypt')])
    return new Siegel(raus, rein)
  }
  zu(text: string): Promise<ArrayBuffer> {
    return subtle().encrypt({ name: 'AES-GCM', iv: zaehlerNonce(this.raus++) as Uint8Array<ArrayBuffer> }, this.kRaus, enc.encode(text))
  }
  async auf(daten: ArrayBuffer): Promise<string> {
    return new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: zaehlerNonce(this.rein++) as Uint8Array<ArrayBuffer> }, this.kRein, daten))
  }
}

// ---- Koppeln per Antippen ----
const sha = async (t: string): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await subtle().digest('SHA-256', enc.encode(t)))

export interface KoppelSchluessel { k: string; n: string; c: string; geheim: CryptoKey }
export async function koppelSchluessel(): Promise<KoppelSchluessel> {
  const p = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as CryptoKeyPair
  const k = zuB64u(new Uint8Array(await subtle().exportKey('raw', p.publicKey)))
  const n = zufall()
  return { k, n, c: zuB64u(await sha(festlegungsText(k, n))), geheim: p.privateKey }
}
export const koppelCode = async (t: KoppelTeile): Promise<string> => codeAusHash(await sha(codeText(t)))
/** Token vom PC auspacken; wirft, wenn er nicht mit unserem Schluessel verpackt ist. */
export async function koppelAuspacken(s: KoppelSchluessel, t: KoppelTeile, iv: string, daten: string): Promise<Record<string, unknown>> {
  const pc = await subtle().importKey('raw', ausB64u(t.kPc), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const bits = await subtle().deriveBits({ name: 'ECDH', public: pc }, s.geheim, 256)
  const roh = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  const protokoll = koppelProtokoll(t)
  const key = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: await sha(protokoll), info: enc.encode(koppelZweck) }, roh, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
  const klar = await subtle().decrypt({ name: 'AES-GCM', iv: ausB64u(iv), additionalData: enc.encode(protokoll) }, key, ausB64u(daten))
  return JSON.parse(new TextDecoder().decode(klar)) as Record<string, unknown>
}
