// Webseite des Projekts am Handy (Vertrag: src/core/handy-seite.ts). Der PC laesst die Seite laufen, hier kommen Bilder an und gehen Finger und
// Tastatur hinaus. Eine Frage nach dem naechsten Bild steht immer offen (der PC antwortet, sobald sich etwas aendert) - kein Nachfragen im Takt.
// Nur, solange die Vorschau zu sehen ist: im Hintergrund endet beides, danach geht es an derselben Adresse weiter.
import { getippt, nachtragen, type SeiteOffen, type SeitenFeld, type SeitenStand, type SeitenTat } from '../../../src/core/handy-seite'
import { CH } from './types'

type Ruf = <T>(ch: string, o: unknown) => Promise<T>
export interface Mass { breite: number; hoehe: number; dichte: number }
export interface SeitenHoerer {
  offen: (o: SeiteOffen) => void
  stand: (s: SeitenStand) => void
  /** Verbindung oder Seite weg; es geht von selbst weiter */
  pause: (grund: string) => void
  /** Der PC kennt die bedienbare Seite noch nicht */
  zuAlt: () => void
  /** Diese Tat ging mit dieser Nummer hinaus (das Bild danach nennt sie zurueck) */
  gesendet?: (nr: number, t: SeitenTat) => void
}
const NOCHMAL_MS = 2_500
const HIER = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i

/** Seite einer Notiz, wie der PC sie nennt („localhost:5173/preise“, „index.html“), als Adresse für diesen Chat; null = gerade nicht zu erreichen. */
export function notizSeite(seite: string, seiten: readonly string[]): string | null {
  if (seiten.includes(seite)) return seite
  const lies = (a: string): URL | null => { try { return new URL(/^https?:\/\//i.test(a) ? a : `http://${a}`) } catch { return null } }
  const n = lies(seite)
  const u = seiten.filter((s) => /^https?:\/\//i.test(s)).map(lies).find((x) => n && x && x.port === n.port && (x.hostname === n.hostname || (HIER.test(x.hostname) && HIER.test(n.hostname))))
  return n && u ? `${u.origin}${n.pathname}${n.search}${n.hash}` : null
}
type Text = Extract<SeitenTat, { a: 'text' }>

export class SeitenVerbindung {
  private id = ''
  private an = false
  private lauf = 0
  private nr = 0
  private warteschlange: SeitenTat[] = []
  private texte: { nr: number; t: Text }[] = [] // geschickt; ob sie schon im Feld stehen, sagt dessen tat
  private unterwegs = false
  private adresse: string | undefined
  constructor(private readonly ruf: Ruf, private readonly sessionId: string, private readonly mass: () => Mass, private readonly dunkel: () => boolean, private readonly h: SeitenHoerer, private readonly klartext: (e: unknown) => string, private readonly istZuAlt: (e: unknown) => boolean) {}

  /** Oeffnen bzw. nach dem Hintergrund weitermachen. */
  start(adresse = this.adresse): void {
    this.adresse = adresse
    this.an = true
    void this.schleife(++this.lauf)
  }
  stop(): void {
    this.an = false
    this.lauf++
    this.leeren()
    const id = this.id
    this.id = ''
    if (id) void this.ruf(CH.REMOTE_SEITE_ZU, { id }).catch(() => undefined)
  }
  private async schleife(lauf: number): Promise<void> {
    const gilt = (): boolean => this.an && this.lauf === lauf
    while (gilt()) {
      try {
        const o = await this.ruf<SeiteOffen>(CH.REMOTE_SEITE_AUF, { sessionId: this.sessionId, ...this.mass(), dunkel: this.dunkel(), ...(this.adresse ? { adresse: this.adresse } : {}) })
        if (!gilt()) { if (o.id) void this.ruf(CH.REMOTE_SEITE_ZU, { id: o.id }).catch(() => undefined); return }
        this.id = o.id
        this.leeren()
        this.h.offen(o)
        if (!o.id) return // keine Seite bzw. ein Grund, der im Bild steht
        for (let nach = -1; gilt();) {
          const s = await this.ruf<SeitenStand>(CH.REMOTE_SEITE_BILD, { id: o.id, nach })
          if (!gilt()) return
          nach = s.nr
          if (s.adresse) this.adresse = s.adresse
          this.h.stand(s)
        }
      } catch (e) {
        if (!gilt()) return
        if (this.istZuAlt(e)) { this.an = false; this.h.zuAlt(); return }
        this.id = ''
        this.h.pause(this.klartext(e))
        await new Promise((ok) => setTimeout(ok, NOCHMAL_MS))
      }
    }
  }

  private leeren(): void { this.warteschlange = []; this.texte = [] }

  /** Etwas auf der Seite tun. Kommt die Leitung nicht nach, zaehlt bei Fingerweg und Text nur das Neueste. */
  tu(...taten: SeitenTat[]): void {
    if (!this.id) return
    // Neu laden geht an allem Wartenden vorbei: Haengt die Seite, kaeme es sonst nie an
    if (taten.some((t) => t.a === 'neu')) { this.leeren(); void this.ruf(CH.REMOTE_SEITE_TUN, { id: this.id, nr: this.nr++, taten: [{ a: 'neu' }] }).catch(() => undefined); return }
    for (const t of taten) {
      const l = this.warteschlange[this.warteschlange.length - 1]
      if (l?.a === 'text' && t.a === 'text') { if (l.nr === t.nr) this.warteschlange[this.warteschlange.length - 1] = { ...t, ...(l.vor === undefined ? {} : { vor: l.vor }) }; else this.warteschlange.push(t) }
      else if (l && l.a === t.a && (t.a === 'zug' || t.a === 'groesse')) this.warteschlange[this.warteschlange.length - 1] = t
      else this.warteschlange.push(t)
    }
    void this.schicke()
  }
  private async schicke(): Promise<void> {
    if (this.unterwegs || !this.warteschlange.length) return
    this.unterwegs = true
    try {
      while (this.warteschlange.length && this.id) {
        const taten = this.warteschlange.splice(0, 60)
        const nr = this.nr
        this.nr += taten.length
        taten.forEach((t, i) => { this.h.gesendet?.(nr + i, t); if (t.a === 'text') this.texte.push({ nr: nr + i, t }) })
        this.texte.splice(0, this.texte.length - 200)
        await this.ruf(CH.REMOTE_SEITE_TUN, { id: this.id, nr, taten }).catch(() => this.leeren()) // die Schleife merkt es und oeffnet neu
      }
    } finally { this.unterwegs = false }
  }
  /** Getippt, aber in diesem Stand des Feldes noch nicht enthalten. */
  private fehlt(f: SeitenFeld): Text[] { const bis = f.tat ?? Infinity; return [...this.texte.filter((x) => x.nr > bis).map((x) => x.t), ...this.warteschlange.filter((t) => t.a === 'text')] }
  /** Der Zeiger ist in dieses Feld gesprungen: was darin steht, dazu das inzwischen Getippte, das noch unterwegs ist (der PC schreibt es hierher). */
  anfang(f: SeitenFeld): string { return this.fehlt(f).reduce((s, t) => (t.vor === undefined || t.nr === f.nr ? s : nachtragen(s, getippt(t.vor, t.wert))), f.wert) }
  /** Alles Getippte ist auf der Seite angekommen: steht dort etwas anderes, hat sie es selbst geaendert. */
  allesDa(f: SeitenFeld): boolean { return !this.fehlt(f).length }
  /** Antwort auf eine Frage der Seite: geht an allem Wartenden vorbei, denn die Seite steht so lange still. */
  async antworte(t: Extract<SeitenTat, { a: 'antwort' | 'dateien' }>): Promise<void> { if (this.id) await this.ruf(CH.REMOTE_SEITE_TUN, { id: this.id, nr: this.nr++, taten: [t] }) }
}

/**
 * Der Finger zieht, das naechste Bild ist aber noch unterwegs: So lange verschiebt sich das vorhandene mit dem Finger. Das stimmt nur, wenn die
 * Seite selbst rollt - rollt sie nicht (Karussell, Schieber, Karte), bleibt das Bild stehen. Rein gerechnet; sicht = gezeigter Rollstand.
 */
const KNAPP = 12 // so viel verschluckt Chromium hoechstens, bis aus Beruehren Rollen wird
export class Nachlauf {
  sicht = 0
  folgt = false
  private y = 0
  private max = 0
  private rolltSonst = true
  private g: { f0: number; x0: number; s0: number; f: number; senkrecht: boolean | null; schlupf: number; los: boolean; wege: [number, number][] } | null = null

  ab(x: number, f: number): void { this.g = { f0: f, x0: x, s0: this.y, f, senkrecht: null, schlupf: KNAPP * 0.7, los: false, wege: [] } }
  /** true = sicht hat sich geaendert */
  zug(x: number, f: number): boolean {
    const g = this.g
    if (!g || g.los) return false
    g.f = f
    if (g.senkrecht === null && Math.hypot(x - g.x0, f - g.f0) > KNAPP) { g.senkrecht = Math.abs(f - g.f0) > Math.abs(x - g.x0); this.folgt = g.senkrecht && this.rolltSonst }
    if (!this.folgt) return false
    const vor = this.sicht
    this.sicht = this.soll(g)
    return this.sicht !== vor
  }
  private soll(g: NonNullable<typeof this.g>, f = g.f): number {
    const d = g.f0 - f
    return Math.max(0, Math.min(Math.max(this.max, g.s0), g.s0 + Math.sign(d) * Math.max(0, Math.abs(d) - g.schlupf)))
  }
  gesendet(nr: number, f: number): void { this.g?.wege.push([nr, f]) }
  auf(): void { if (this.g) this.g.los = true }
  /** Neues Bild mit Rollstand y, entstanden nach der Tat nr. Danach steht in sicht, was zu zeigen ist. */
  bild(y: number, nr: number): void {
    const g = this.g
    const bewegt = Math.abs(y - (g?.s0 ?? y))
    this.y = y
    if (!g || !g.senkrecht) { this.folgt = false; this.sicht = y; return }
    let weg = 0
    for (const [n, f] of g.wege) if (n <= nr) weg = Math.abs(g.f0 - f)
    if (bewegt > 1.5) {
      this.rolltSonst = true
      if (!g.los) this.folgt = true
      g.schlupf = Math.min(g.schlupf, Math.max(0, weg - bewegt))
    } else if (weg > 32 && this.soll(g) !== g.s0) { this.folgt = false; this.rolltSonst = false }
    if (!this.folgt) { this.sicht = y; return }
    if (!g.los) { this.sicht = this.soll(g); return }
    // losgelassen: stehen bleiben, bis die Bilder nachgekommen sind; dann zeigt jedes Bild seinen eigenen Stand (Schwung)
    const richtung = Math.sign(g.f0 - g.f)
    if ((y - this.sicht) * richtung >= 0) { this.folgt = false; this.sicht = y }
  }
  /** So weit laesst sich die Seite rollen (der PC misst es beim Auflegen des Fingers). */
  grenze(max: number): void { this.max = max }
  /** Kurz nach dem Loslassen kam kein Bild mehr: nichts vorhersagen, und beim naechsten Mal erst abwarten. */
  ruhe(): void { if (this.g && !this.g.los) return; if (this.folgt && this.g && this.y === this.g.s0) this.rolltSonst = false; this.folgt = false; this.g = null; this.sicht = this.y }
  neueSeite(): void { this.g = null; this.folgt = false; this.y = this.sicht = 0; this.max = 0; this.rolltSonst = true }
}
