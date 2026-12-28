// Fernzugriff: Koppeln per Antippen (Ablauf und Texte: core/remote-sicher.ts). Ohne Electron, testbar.
// Handy und PC handeln einen Schluessel aus und zeigen dieselbe sechsstellige Zahl; erst nach "Erlauben" am PC geht der Token
// verschluesselt an das Handy. Nur private Adressen, eine Anfrage gleichzeitig, 2 Minuten gueltig, wenige je Minute (je Adresse gezaehlt).
// Es gibt bewusst kein "immer erlauben": jede Kopplung braucht einen Menschen am PC.
import { createCipheriv, createECDH, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { anzeigeName, codeAusHash, codeText, festlegungsText, istZufallswert, koppelProtokoll, koppelZweck, KOPPEL_FRIST_MS, type KoppelNein, type KoppelTeile, type PcWege } from '../core/remote-sicher'
import type { KopplungsFrage } from '../core/types'
import { gleich, zufallswert } from './remote-anmeldung'

/** Verbindung zum Handy, von remote.ts uebergeben (nach der ersten Nachricht {t:'koppeln'}). */
export interface KoppelLeitung { adresse: string; sende(o: unknown): void; schliesse(): void }
export interface KopplungDeps {
  token: () => string
  wege: () => PcWege
  /** Dialog am PC zeigen (null = weg damit). */
  frage: (f: KopplungsFrage | null) => void
  istPrivat: (adresse: string) => boolean
  log?: (m: string) => void
  jetzt?: () => number
  fristMs?: number
  /** Ruhe nach jeder Anfrage, deren Dialog am PC zu sehen war (Tests: 0). */
  ruheMs?: number
  /** Eine Adresse wird gebremst (zu viele Versuche): am PC im Bereich Fernzugriff zeigen. */
  onViele?: (adresse: string) => void
}

// Je Adresse zaehlen: ein Stoerer sperrt nur sich selbst. Die Grenze fuer alle zusammen begrenzt das Raten der Zahl.
const JE_ADRESSE = 3
const BESETZT_JE_ADRESSE = 10
const JE_MINUTE = 15
const MINUTE = 60_000
/** Nach jeder Frage am PC so lange keine neue: ein zweiter Klick auf "Erlauben" darf keine untergeschobene Anfrage treffen. */
const RUHE_MS = 5_000
const SCHRITT_MS = 10_000 // so lange darf das Handy fuer den zweiten Schritt brauchen
const PAUSE_NACH_NEIN_MS = 60_000

const sha = (t: string): Buffer => createHash('sha256').update(t).digest()

interface Laufend { id: string; leitung: KoppelLeitung; teile: Omit<KoppelTeile, 'kApp' | 'nApp'>; festlegung: string; ecdh: ReturnType<typeof createECDH>; schluessel?: Buffer; protokoll?: string; frage?: KopplungsFrage; uhr: NodeJS.Timeout }

export class KopplungsDienst {
  private laufend: Laufend | null = null
  private starts: { t: number; adresse: string }[] = []
  private besetzt: { t: number; adresse: string }[] = []
  private pause = new Map<string, number>()
  private gemeldet = new Map<string, number>()
  private ruheBis = 0
  constructor(private readonly deps: KopplungDeps) {}

  private jetzt(): number { return this.deps.jetzt?.() ?? Date.now() }
  offen(): KopplungsFrage | null { return this.laufend?.frage ?? null }

  /** Erste Nachricht {t:'koppeln'}. Liefert die Empfaenger fuer weitere Nachrichten und das Ende der Leitung. */
  beginne(leitung: KoppelLeitung, msg: Record<string, unknown>): { nachricht: (m: Record<string, unknown>) => void; zu: () => void } {
    const nichts = { nachricht: () => undefined, zu: () => undefined }
    const nein = (grund: KoppelNein): typeof nichts => { leitung.sende({ t: 'nein', grund }); leitung.schliesse(); return nichts }
    const t = this.jetzt()
    if (!this.deps.token()) return nein('aus')
    if (!this.deps.istPrivat(leitung.adresse)) return nein('aus')
    const frisch = (x: { t: number }): boolean => t - x.t < MINUTE
    this.starts = this.starts.filter(frisch)
    this.besetzt = this.besetzt.filter(frisch)
    for (const m of [this.pause, this.gemeldet]) for (const [a, bis] of m) if (bis <= t) m.delete(a)
    const von = (l: { adresse: string }[]): number => l.filter((x) => x.adresse === leitung.adresse).length
    const zuviel = (): typeof nichts => {
      if (!this.gemeldet.has(leitung.adresse)) { this.gemeldet.set(leitung.adresse, t + MINUTE); this.deps.log?.(`[remote] viele Koppel-Versuche: ${leitung.adresse}`); this.deps.onViele?.(leitung.adresse) }
      return nein('zuviel')
    }
    if (this.pause.has(leitung.adresse)) return nein('zuviel') // eben abgelehnt
    if (von(this.starts) >= JE_ADRESSE || von(this.besetzt) >= BESETZT_JE_ADRESSE) return zuviel()
    if (this.laufend || t < this.ruheBis) { this.besetzt.push({ t, adresse: leitung.adresse }); return nein('besetzt') }
    if (this.starts.length >= JE_MINUTE) return zuviel()
    if (!istZufallswert(msg['c'])) return nein('fehler')
    this.starts.push({ t, adresse: leitung.adresse })
    const ecdh = createECDH('prime256v1')
    const id = randomUUID()
    const deviceId = typeof msg['deviceId'] === 'string' ? msg['deviceId'].slice(0, 80) : undefined
    const l: Laufend = {
      id, leitung, ecdh, festlegung: msg['c'],
      teile: { pcId: this.deps.wege().pcId, kPc: ecdh.generateKeys().toString('base64url'), nPc: zufallswert(), device: (typeof msg['device'] === 'string' ? msg['device'] : '').slice(0, 60), ...(deviceId ? { deviceId } : {}) },
      uhr: setTimeout(() => this.beende(id, 'fehler'), SCHRITT_MS)
    }
    this.laufend = l
    leitung.sende({ t: 'koppeln', pcId: l.teile.pcId, k: l.teile.kPc, n: l.teile.nPc })
    return { nachricht: (m) => this.zweiter(l, m), zu: () => { if (this.laufend === l) this.raeume() } }
  }

  private zweiter(l: Laufend, m: Record<string, unknown>): void {
    if (this.laufend !== l) return
    const k = m['k']
    const n = m['n']
    if (l.frage || m['t'] !== 'koppeln2' || typeof k !== 'string' || !istZufallswert(n) || !gleich(l.festlegung, sha(festlegungsText(k, n)).toString('base64url'))) { this.beende(l.id, 'fehler'); return }
    const teile: KoppelTeile = { ...l.teile, kApp: k, nApp: n }
    let geheim: Buffer
    try { geheim = l.ecdh.computeSecret(Buffer.from(k, 'base64url')) } catch { this.beende(l.id, 'fehler'); return } // kein Punkt auf der Kurve
    l.protokoll = koppelProtokoll(teile)
    l.schluessel = Buffer.from(hkdfSync('sha256', geheim, sha(l.protokoll), koppelZweck, 32))
    clearTimeout(l.uhr)
    const frist = this.deps.fristMs ?? KOPPEL_FRIST_MS
    l.uhr = setTimeout(() => this.beende(l.id, 'zeit'), frist)
    l.frage = { id: l.id, geraet: anzeigeName(l.teile.device, 'Ein Handy'), adresse: l.leitung.adresse, code: codeAusHash(sha(codeText(teile))), bis: this.jetzt() + frist }
    this.deps.log?.(`[remote] Koppel-Anfrage: ${l.frage.geraet} (${l.leitung.adresse})`)
    this.deps.frage(l.frage)
  }

  /** Antwort des Benutzers am PC. false = die Anfrage gibt es nicht mehr (abgelaufen, Handy weg). */
  antworte(id: string, erlauben: boolean): boolean {
    const l = this.laufend
    if (!l || l.id !== id || !l.frage || !l.schluessel || !l.protokoll) return false
    const token = this.deps.token()
    if (!erlauben || !token) {
      this.pause.set(l.leitung.adresse, this.jetzt() + PAUSE_NACH_NEIN_MS)
      this.beende(id, erlauben ? 'aus' : 'nein')
      return !erlauben
    }
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', l.schluessel, iv)
    c.setAAD(Buffer.from(l.protokoll))
    const daten = Buffer.concat([c.update(JSON.stringify({ token, ...this.deps.wege() }), 'utf8'), c.final(), c.getAuthTag()])
    l.leitung.sende({ t: 'gekoppelt', iv: iv.toString('base64url'), daten: daten.toString('base64url') })
    this.deps.log?.(`[remote] gekoppelt: ${l.frage.geraet} (${l.leitung.adresse})`)
    this.raeume()
    l.leitung.schliesse()
    return true
  }

  /** Fernzugriff aus oder neuer Token: eine offene Anfrage verfaellt. */
  stop(): void { if (this.laufend) this.beende(this.laufend.id, 'aus') }

  private beende(id: string, grund: KoppelNein): void {
    const l = this.laufend
    if (!l || l.id !== id) return
    this.raeume()
    l.leitung.sende({ t: 'nein', grund })
    l.leitung.schliesse()
  }
  private raeume(): void {
    const l = this.laufend
    if (!l) return
    clearTimeout(l.uhr)
    this.laufend = null
    if (l.frage) { this.ruheBis = this.jetzt() + (this.deps.ruheMs ?? RUHE_MS); this.deps.frage(null) }
  }
}
