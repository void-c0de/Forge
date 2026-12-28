// PCs im Heimnetz finden (mDNS, _forge._tcp) und Netzwechsel bemerken - ueber das eigene Plugin ForgeFinden (Android NsdManager).
// Gesucht wird nur, solange die App vorn und nicht verbunden ist. Im Browser gibt es das nicht: dann bleibt die Liste leer.
// Ein Fund ist nur ein Hinweis, wo man es versuchen kann - ob es der eigene PC ist, entscheidet erst die Anmeldung (verbinden.ts).
import { registerPlugin } from '@capacitor/core'
import { anzeigeName, istPcId, istPrivateAdresse, type NetzArt } from '../../../src/core/remote-sicher'
import { isNative } from './native'

export interface GefundenerPc { pcId: string; name: string; host: string; port: number }
export interface FundRoh { dienst: string; host?: string; port?: number; txt?: Record<string, unknown> }

export type { NetzArt }
const netzArt = (x: unknown): NetzArt | null => { const a = (x as { art?: unknown } | null)?.art; return a === 'wlan' || a === 'vpn' || a === 'mobil' || a === 'keins' ? a : null }

export interface FindenApi {
  netz?(): Promise<unknown>
  start(): Promise<unknown>
  stop(): Promise<unknown>
  addListener(e: 'gefunden' | 'weg' | 'netz' | 'fehler', f: (x: unknown) => void): Promise<{ remove: () => Promise<void> }>
}

/** Android loest zu einer IPv4-Adresse auf; Namen und oeffentliche Adressen aus einer Ansage gelten nicht. */
const privat = (h: string): boolean => /^[\d.]+$/.test(h) && istPrivateAdresse(h)

/** Nur vollstaendige Funde mit Kennung und privater IPv4-Adresse; der Name ist fremder Text. */
export function pruefeFund(x: FundRoh): GefundenerPc | null {
  const id = x.txt?.['id']
  const port = Number(x.port)
  if (!istPcId(id) || typeof x.host !== 'string' || !privat(x.host) || !Number.isInteger(port) || port < 1 || port > 65535) return null
  return { pcId: id, name: anzeigeName(x.txt?.['n'], 'PC'), host: x.host, port }
}

export class Finder {
  private funde = new Map<string, GefundenerPc>()
  private hoerer = new Set<(liste: GefundenerPc[], neu: GefundenerPc | null) => void>()
  private netzHoerer = new Set<() => void>()
  private an = false
  private bereit: Promise<void> | null = null
  /** Womit das Handy gerade verbunden ist. */
  netz: NetzArt | null = null
  constructor(private readonly api: () => FindenApi | null) {}

  get liste(): GefundenerPc[] { return [...new Map([...this.funde.values()].map((p) => [`${p.pcId}|${p.host}|${p.port}`, p])).values()] }
  get sucht(): boolean { return this.an }

  /** Plugin-Ereignisse einmal anmelden (Netzwechsel auch ohne laufende Suche). */
  private async verdrahte(): Promise<void> {
    const a = this.api()
    if (!a) return
    await a.addListener('gefunden', (x) => {
      const r = x as FundRoh
      const p = pruefeFund(r)
      if (!p) return
      this.funde.set(r.dienst, p)
      this.melde(p) // auch derselbe Fund noch einmal: der PC ist (wieder) da
    })
    await a.addListener('weg', (x) => { if (this.funde.delete(String((x as FundRoh)?.dienst))) this.melde(null) })
    await a.addListener('netz', (x) => { this.netz = netzArt(x); this.funde.clear(); this.melde(null); this.netzHoerer.forEach((f) => f()) })
    if (a.netz) { this.netz = netzArt(await a.netz().catch(() => null)); this.melde(null) }
  }
  bereite(): Promise<void> { return (this.bereit ??= this.verdrahte().catch(() => undefined)) }

  async start(): Promise<void> {
    if (this.an) return
    this.an = true
    if (this.funde.size) { this.funde.clear(); this.melde(null) } // eine neue Suche meldet alles, was noch da ist, noch einmal
    await this.bereite()
    if (this.an) try { await this.api()?.start() } catch { /* ohne Suche bleiben bekannte Adressen und QR-Code */ }
  }
  async stop(): Promise<void> {
    if (!this.an) return
    this.an = false
    try { await this.api()?.stop() } catch { /* egal */ }
  }
  /** Von vorn suchen ("Jetzt suchen"). */
  async neu(): Promise<void> { await this.stop(); await this.start() }

  on(f: (liste: GefundenerPc[], neu: GefundenerPc | null) => void): () => void { this.hoerer.add(f); return () => { this.hoerer.delete(f) } }
  onNetz(f: () => void): () => void { this.netzHoerer.add(f); return () => { this.netzHoerer.delete(f) } }
  private melde(neu: GefundenerPc | null): void { const l = this.liste; this.hoerer.forEach((f) => f(l, neu)) }
}

let plugin: FindenApi | null = null
export const finder = new Finder(() => (isNative() ? (plugin ??= registerPlugin<FindenApi>('ForgeFinden')) : null))
