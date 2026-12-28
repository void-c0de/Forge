// Vorschau: Was die Seite aus dem Internet nachladen wollte (Stile, Schriften, Bilder …). Geholt wird davon nichts (CLAUDE.md Regel 5), aber
// ohne ein Wort dazu saehe eine fertige Seite nur kaputt aus. Gemeldet werden die Namen der Server, gesammelt je geladener Seite.
import type { WebContents } from 'electron'
import { istDieserPc } from '../core/vorschau-types'

/** So lange wird gesammelt: Eine Seite fragt meist nach mehreren Stellen auf einmal. */
export const NETZ_SAMMELN_MS = 300
const HOSTS_MAX = 50
/** Aendert am Aussehen nichts (Zaehler, Meldungen an den Betreiber); eine ganze Seite von draussen meldet schon „gesperrt“. */
const EGAL = /^(mainFrame|ping|cspReport)$/

export class FehltNetz {
  private hosts = new Set<string>()
  /** Es wird gerade gewechselt: Das hat die naechste Seite schon verlangt. Kommt sie nicht (gesperrter Link), bleibt es bei der alten. */
  private naechste: Set<string> | null = null
  /** zuletzt gemeldet; null = zu dieser Adresse noch nichts */
  private gemeldet: string[] | null = null
  private seite = ''
  private laedt = false
  private uhr: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly melde: (hosts: string[]) => void) {}

  /** Eine Anfrage wurde abgelehnt. */
  gesperrt(url: string, art: string): void {
    if (EGAL.test(art)) return
    let u: URL
    try { u = new URL(url) } catch { return }
    if (!/^https?:$/.test(u.protocol) || istDieserPc(u.hostname)) return
    for (const l of [this.hosts, this.naechste]) if (l && l.size < HOSTS_MAX) l.add(u.host)
    this.spaeter()
  }
  /** Die Seite geht woanders hin oder wird neu geladen. */
  beginnt(): void { this.naechste = new Set() }
  /** Die neue Seite ist da: von vorn sammeln. Beim Neuladen bleibt die Zeile stehen, bis klar ist, was die Seite jetzt will. */
  kam(url: string): void {
    this.ende()
    this.hosts = this.naechste ?? new Set()
    this.naechste = null
    this.laedt = true
    const seite = url.replace(/#.*$/s, '')
    if (seite !== this.seite) this.gemeldet = null
    this.seite = seite
    if (this.hosts.size) this.spaeter()
  }
  geladen(): void { this.naechste = null; this.laedt = false; this.spaeter() }
  ende(): void { clearTimeout(this.uhr); this.uhr = undefined }

  private spaeter(): void {
    this.uhr ??= setTimeout(() => {
      this.uhr = undefined
      const jetzt = [...this.hosts].sort()
      const nichtsNeues = this.gemeldet !== null && jetzt.every((h) => this.gemeldet!.includes(h))
      if (nichtsNeues && (this.laedt || jetzt.length === this.gemeldet!.length)) return
      this.gemeldet = jetzt
      this.melde(jetzt)
    }, NETZ_SAMMELN_MS)
  }
}

const seiten = new Map<number, FehltNetz>()
/** Diese Seite beobachten, bis es sie nicht mehr gibt. melde bekommt alle Server, die fehlen; leer = nichts (mehr). */
export function beobachteNetz(wc: WebContents, melde: (hosts: string[]) => void): void {
  const n = new FehltNetz(melde)
  const id = wc.id
  seiten.set(id, n)
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) n.beginnt() })
  wc.on('did-navigate', (_e, url) => n.kam(url))
  wc.on('did-fail-load', (_e, code, _t, url, haupt) => { if (haupt && code !== -3) n.kam(url) }) // -3 = abgebrochen, die alte Seite bleibt
  wc.on('did-stop-loading', () => n.geladen())
  wc.once('destroyed', () => { n.ende(); seiten.delete(id) })
}
/** Abgelehnte Anfrage einer Seite (preview-guard.ts); Fenster, die niemand beobachtet, zaehlen nicht. */
export const netzGesperrt = (id: number | undefined, url: string, art: string): void => { if (id !== undefined) seiten.get(id)?.gesperrt(url, art) }
