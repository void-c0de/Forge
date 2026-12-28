// Seiten, die haengen: In einer Endlosschleife nimmt der Prozess der Seite nicht einmal mehr „Neu laden“ an - Chromium legt ihm die neue Seite
// hin und wartet. Hier wird darum gefragt, ob die Seite noch lebt (sie antwortet erst, wenn ihr Prozess dazu kommt), und wenn nicht, wird er
// beendet und die Seite neu geholt. Gefragt wird nur zu festen Anlaessen (Seite wechselt, ist geladen, bekam eine Antwort, reagiert nicht auf
// die Maus), nie im Takt. Ein langsamer Server oder eine offene Frage der Seite zaehlt nicht als haengen.
// Ohne Electron (test/w74-vorschau-haenger.test.ts).
import type { HaengerStand } from '../core/vorschau-types'

/** Seite soll wechseln: so lange darf der Prozess der alten schweigen. */
export const FRIST_MS = 2000
/** So lange nach dem Laden wird nachgesehen, und so lange darf die Antwort dann dauern. */
export const NACH_MS = 3000
/** Oefter wird bei einem Server, der nicht antwortet, nicht nachgesehen. */
const RUNDEN = 10
/** So viele Konsolenzeilen je Sekunde vertraegt Forge; die Seite selbst haelt sich an rund 200 (preload/seite-welt.ts). */
export const LAERM_MAX = 2000

export interface HaengerUmfeld {
  /** Antwortet, sobald der Prozess der Seite dazu kommt. */
  frage: () => Promise<unknown>
  /** Die Seite wartet auf den Benutzer (confirm, prompt), ist angehalten oder schon abgestuerzt: dann sagt Schweigen nichts. */
  ruht: () => boolean
  /** Prozess beenden; fertig, wenn er weg ist. */
  beende: () => Promise<void>
  lade: (url: string) => void
  melde: (stand: HaengerStand) => void
}
const schlaf = (ms: number): Promise<false> => new Promise((ok) => setTimeout(() => ok(false), ms))

export class Haenger {
  private fahrt: { url: string } | null = null
  /** Zaehlt die Seiten; eine Antwort der vorigen gilt nicht mehr. */
  private seite = 0
  private uhr: ReturnType<typeof setTimeout> | undefined
  private zeilen = 0
  private seit = 0
  haengt = false
  constructor(private readonly u: HaengerUmfeld) {}

  private frage(): Promise<true> { return this.u.frage().then((): true => true, (): true => true) }
  /** false = kein Lebenszeichen in dieser Zeit. */
  private async lebt(ms: number): Promise<boolean> { return this.u.ruht() || (await Promise.race([this.frage(), schlaf(ms)])) || this.u.ruht() }
  private setze(haengt: boolean): void { if (this.haengt !== haengt) { this.haengt = haengt; this.u.melde(haengt ? 'ja' : 'nein') } }

  /** Die Seite soll wechseln oder neu laden (did-start-navigation). */
  wechselt(url: string): void {
    const f = (this.fahrt = { url })
    clearTimeout(this.uhr)
    void (async () => {
      for (let i = 0; i < RUNDEN; i++) {
        // haengt sie schon laenger, lohnt kein Warten mehr
        const lebt = this.haengt ? await schlaf(0) : await this.lebt(FRIST_MS)
        if (this.fahrt !== f) return
        if (!lebt) { await this.weg('geholt'); this.u.lade(url); return }
        await schlaf(FRIST_MS)
        if (this.fahrt !== f) return
      }
    })()
  }
  /** Die neue Seite ist da (did-navigate). */
  da(): void { this.fahrt = null; this.seite++; this.setze(false); this.siehNach() }
  /** Der Wechsel ist geplatzt (did-fail-load), oder alles ist geladen (did-stop-loading). */
  geladen(): void { this.fahrt = null; this.siehNach() }
  siehNach(): void {
    clearTimeout(this.uhr)
    this.uhr = setTimeout(() => void this.lebt(NACH_MS).then((ja) => { if (!ja) this.stumm() }), NACH_MS)
  }
  /** Kein Lebenszeichen seit Sekunden. Kommt sie wieder zu sich, geht der Hinweis von selbst weg. */
  stumm(): void {
    if (this.haengt || this.fahrt || this.u.ruht()) return
    const s = this.seite
    this.setze(true)
    void this.frage().then(() => { if (s === this.seite) this.setze(false) })
  }
  /** Niemand sieht die Seite mehr: haengt sie, wird sie beendet statt weiterzurechnen. true = beendet */
  async beendeWennStumm(): Promise<boolean> {
    const s = this.seite
    if (!this.haengt && (await this.lebt(FRIST_MS))) return false
    if (s !== this.seite) return false
    await this.weg('beendet')
    return true
  }
  /** Eine Konsolenzeile kam an. Lange Texte zaehlen mehr. */
  zeile(laenge: number): void {
    const jetzt = Date.now()
    if (jetzt - this.seit >= 1000) { this.seit = jetzt; this.zeilen = 0 }
    this.zeilen += 1 + laenge / 2000
    if (this.zeilen > LAERM_MAX && this.seit !== Infinity) { this.seit = Infinity; void this.weg('laerm').then(() => { this.seit = 0 }) }
  }
  private async weg(stand: HaengerStand): Promise<void> {
    this.ende()
    this.haengt = false
    this.u.melde(stand)
    await this.u.beende()
  }
  /** Die Seite ist weg. */
  ende(): void { this.fahrt = null; this.seite++; clearTimeout(this.uhr) }
}
