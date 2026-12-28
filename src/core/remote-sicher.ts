// Fernzugriff: gemeinsame Regeln fuer die sichere Anmeldung und das Koppeln per Antippen (PC: src/main/remote-anmeldung.ts,
// kopplung.ts; App: mobile/src/lib/{sicher,verbinden,koppeln}.ts). Hier steht nur Text und Rechnen ohne Bibliothek - beide
// Seiten muessen Zeichen fuer Zeichen dasselbe rechnen. Kein Node-, Electron- oder Browser-Import.
//
// Anmeldung (Protokoll 2), der Token geht dabei nie ueber das Netz:
//   App -> PC  {t:'hi', v:2, a}                       a = 32 Zufallsbytes der App
//   PC  -> App {t:'challenge', v:2, pcId, b, proof}   b = 32 Zufallsbytes des PCs, proof = HMAC(Token, beweisText('pc', ...))
//   App -> PC  {t:'auth', v:2, proof, device, deviceId}   erst wenn der Beweis des PCs stimmt
//   PC  -> App {t:'hello', ...}  ab hier ist jede Nachricht verschluesselt (AES-256-GCM, Schluessel je Richtung aus Token, a, b)
// Damit bekommt ein Geraet, das die Ansage des PCs nachmacht und die Nachrichten nur weiterreicht, ebenfalls nichts Lesbares.
// Alte App am neuen PC: {t:'auth', token} geht weiter. Neue App am alten PC: der alte Weg nur zur Adresse aus dem QR-Code.

export const SICHER_VERSION = 2
const KENNUNG = 'forge-remote-2'
const KOPPELN = 'forge-koppeln-1'

export type Rolle = 'pc' | 'app'
export type Richtung = 'app-pc' | 'pc-app'

export interface Vorstellung { device: string; deviceId?: string }

/** Woruber der Beweis (HMAC-SHA256 mit dem Token) gerechnet wird. Der Name steht am Ende: er darf jedes Zeichen enthalten. */
export function beweisText(rolle: Rolle, pcId: string, a: string, b: string, wer?: Vorstellung): string {
  return [KENNUNG, rolle, pcId, a, b, ...(rolle === 'app' ? [wer?.deviceId ?? '', wer?.device ?? ''] : [])].join('|')
}
/** Salz und Zweck fuer die Sitzungsschluessel (HKDF-SHA256 aus dem Token). */
export const sitzungsSalz = (a: string, b: string): string => `${a}|${b}`
export const sitzungsZweck = (r: Richtung): string => `${KENNUNG}|${r}`

/** 12 Byte Zaehler-Nonce fuer AES-GCM: jede Richtung zaehlt selbst, eine wiederholte oder vertauschte Nachricht faellt auf. */
export function zaehlerNonce(n: number): Uint8Array {
  const u = new Uint8Array(12)
  const v = new DataView(u.buffer)
  v.setUint32(4, Math.floor(n / 2 ** 32))
  v.setUint32(8, n >>> 0)
  return u
}

export function zuB64u(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function ausB64u(s: string): Uint8Array<ArrayBuffer> {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('Ungültige Zeichen.')
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}
/** Zufallswert der Gegenseite: 32 Bytes als base64url (43 Zeichen). */
export const istZufallswert = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(x)
export const istPcId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{32}$/.test(x)

// ---- Koppeln per Antippen ----
//   App -> PC  {t:'koppeln', v:1, c, device, deviceId}   c = Festlegung (Hash) auf Schluessel + Zufallswert der App
//   PC  -> App {t:'koppeln', pcId, k, n}                  k = oeffentlicher Schluessel (P-256), n = Zufallswert des PCs
//   App -> PC  {t:'koppeln2', k, n}                       jetzt erst zeigt die App, worauf sie sich festgelegt hat
//   beide zeigen dieselbe sechsstellige Zahl; am PC "Erlauben" -> {t:'gekoppelt', iv, daten} (AES-GCM, Schluessel aus ECDH)
//   sonst {t:'nein', grund}. Am Handy bestaetigt der Benutzer dieselbe Zahl, sonst wird der Token verworfen - so koppelt auch ein
//   nachgemachter PC nichts, der die Ansage abgeschrieben hat und sofort "erlaubt".
// Durch die Festlegung kann niemand dazwischen seinen Schluessel so lange aendern, bis die Zahlen zufaellig gleich sind.
export const KOPPEL_FRIST_MS = 2 * 60_000
export type KoppelNein = 'nein' | 'zeit' | 'besetzt' | 'zuviel' | 'aus' | 'fehler'

export interface KoppelTeile { pcId: string; kApp: string; nApp: string; kPc: string; nPc: string; device: string; deviceId?: string }

export const festlegungsText = (kApp: string, nApp: string): string => `${KOPPELN}|festlegung|${kApp}|${nApp}`
export const koppelProtokoll = (t: KoppelTeile): string => [KOPPELN, t.pcId, t.kApp, t.nApp, t.kPc, t.nPc, t.deviceId ?? '', t.device].join('|')
export const codeText = (t: KoppelTeile): string => `${KOPPELN}|code|${koppelProtokoll(t)}`
export const koppelZweck = `${KOPPELN}|token`

/** Sechsstellige Zahl aus dem Hash beider Schluessel und Zufallswerte. */
export function codeAusHash(h: Uint8Array): string {
  let n = 0
  for (let i = 0; i < 6; i++) n = n * 256 + h[i]
  return String(n % 1_000_000).padStart(6, '0')
}
/** 482913 -> "482 913" */
export const codeLesbar = (c: string): string => `${c.slice(0, 3)} ${c.slice(3)}`

/** Fremder Geraete-/PC-Name fuer die Anzeige: nur Text, keine Steuer- oder Richtungszeichen, kurz. */
export function anzeigeName(x: unknown, ersatz: string, max = 40): string {
  const s = (typeof x === 'string' ? x : '').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return ersatz
  const z = [...s]
  return z.length > max ? `${z.slice(0, max - 1).join('').trimEnd()}…` : s
}

/** Wo dieser PC erreichbar ist (nach jeder Anmeldung an die App, nur ueber die verschluesselte Verbindung). */
export interface PcWege { pcId: string; name: string; port: number; adressen: string[]; namen: string[] }
/** Ereignis an die App: die Adressen haben sich geaendert, waehrend sie verbunden ist. */
export const WEGE_KANAL = 'remote:wege'

// ---- Nur private Ziele (Regel 5) - eine Pruefung fuer PC und App ----
/** Private/lokale Adresse? (Heimnetz, FRITZ!Box-VPN, CGNAT, Loopback, IPv6 ULA/link-local, IPv4-mapped) */
export function istPrivateAdresse(addr: string | undefined): boolean {
  if (!addr) return false
  let a = addr.toLowerCase().replace(/%.*$/, '')
  if (a.startsWith('::ffff:')) a = a.slice(7)
  if (a === '::1') return true
  if (/^(fc|fd)[0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a)) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a)
  if (!m || m.slice(1).some((x) => Number(x) > 255)) return false
  const [x, y] = [Number(m[1]), Number(m[2])]
  return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127)
}
/** Womit das Handy gerade im Netz ist (null = unbekannt). */
export type NetzArt = 'wlan' | 'vpn' | 'mobil' | 'keins'
/** Name, den nur das Heimnetz bzw. die FRITZ!Box kennt. */
export const istHeimName = (h: string): boolean => h.length <= 253 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.fritz\.box|\.local)$/i.test(h)
/** Darf die App dieses Ziel anwaehlen? Private Adressen immer; Namen nur im WLAN oder VPN - im Mobilfunk ginge die Frage nach
 *  dem Namen an fremde Namensserver (fritz.box gibt es auch im Internet). */
export function zielErlaubt(host: string, netz: NetzArt | null): boolean {
  return istPrivateAdresse(host) || (istHeimName(host) && (netz === 'wlan' || netz === 'vpn'))
}
/** Darf die App sich dieses Ziel merken? (unabhaengig vom Netz, in dem sie gerade ist) */
export const zielMerkbar = (host: string): boolean => istPrivateAdresse(host) || istHeimName(host)
