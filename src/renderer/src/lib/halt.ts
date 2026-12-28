// Welle 74: Der Verlauf haengt am Eingabefeld. Eine Stelle kuemmert sich um das Scrollen des Chats:
//   - unten bleibt unten, aber nur, wenn der Benutzer unten ist
//   - waechst oder schrumpft das Eingabefeld, rueckt der Verlauf um genau so viel - auch wenn man hochgescrollt hat
//   - wird der Inhalt kuerzer (Schritt fertig, Gedanke zu Ende, Einzelheiten zu), rutscht nichts nach unten: der freie Platz bleibt als
//     Polster stehen und fuellt sich mit dem naechsten Text (VD-14)
//   - klappt der Benutzer etwas auf, bleibt die Stelle, die er angeklickt hat, stehen
// Gemessen wird mit ResizeObserver: der laeuft nach dem Setzen und vor dem Zeichnen, nichts muss zusaetzlich vermessen werden.

/** So nah am Ende gilt als „unten" (wie in der Vorlage). */
export const NAH = 60
const KLICK_MS = 400
const HAND_MS = 400
const HAND = ['pointerdown', 'pointermove', 'touchmove', 'keydown'] as const

/** Zitieren: solange Text markiert wird, die Leiste da steht oder die Blase offen ist, bleibt der Verlauf stehen, auch wenn unten eine Antwort
 *  waechst - sonst liefe die Stelle unter der Maus weg. Danach geht es unten weiter, wenn man unten war. */
let still = false
const alle = new Set<Halt>()
export function haltStill(an: boolean): void {
  if (still === an) return
  still = an
  if (!an) for (const h of alle) h.mit()
}

export class Halt {
  /** Benutzer ist unten: neuer Text zieht den Verlauf mit */
  unten = true
  private hoch = 0
  private oben = 0
  private inhaltHoch = 0
  private polster = 0
  private klickBis = 0
  private readonly ro: ResizeObserver | null
  private weichBis = 0
  /** So lange gilt ein Rollen als vom Benutzer (Mausrad, Finger, Taste, Rollbalken) */
  private handBis = 0

  constructor(
    private readonly el: HTMLElement,
    private readonly inhalt: HTMLElement,
    private readonly fuss: HTMLElement,
    private readonly melde: (unten: boolean) => void
  ) {
    this.hoch = el.clientHeight
    this.inhaltHoch = inhalt.offsetHeight
    this.oben = el.scrollTop
    alle.add(this)
    this.ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.gemessen()) : null
    this.ro?.observe(el)
    this.ro?.observe(inhalt)
    el.addEventListener('scroll', this.scroll, { passive: true })
    el.addEventListener('wheel', this.rad, { passive: true })
    el.addEventListener('click', this.klick, true)
    for (const e of HAND) el.addEventListener(e, this.hand, { passive: true })
  }

  ende(): void {
    alle.delete(this)
    this.ro?.disconnect()
    this.el.removeEventListener('scroll', this.scroll)
    this.el.removeEventListener('wheel', this.rad)
    this.el.removeEventListener('click', this.klick, true)
    for (const e of HAND) this.el.removeEventListener(e, this.hand)
  }

  private readonly rad = (): void => { this.weichBis = 0; this.hand() }
  private readonly hand = (): void => { this.handBis = performance.now() + HAND_MS }
  private readonly klick = (e: Event): void => {
    if ((e.target as Element | null)?.closest?.('button, summary, [aria-expanded], [role="button"]')) this.klickBis = performance.now() + KLICK_MS
  }
  private abstand(): number { return this.el.scrollHeight - this.polster - this.el.scrollTop - this.el.clientHeight }
  private setze(unten: boolean): void { if (unten !== this.unten) { this.unten = unten; this.melde(unten) } }

  private readonly scroll = (): void => {
    if (this.hoch && this.el.clientHeight !== this.hoch) return // das Fenster aendert sich gerade - gemessen() rueckt nach
    // Der Inhalt ist gerade hoeher geworden (Seitenfenster geht auf, der Text bricht neu um) und niemand hat gerollt: gemessen() rueckt nach
    if (this.unten && performance.now() > this.handBis && this.inhalt.offsetHeight !== this.inhaltHoch) return
    const unten = this.abstand() < NAH
    if (performance.now() < this.weichBis && !unten) return // weicher Sprung ans Ende ist unterwegs
    this.oben = this.el.scrollTop
    this.setze(unten)
    // Polster aus dem Bild gescrollt: weg damit (niemand sieht es)
    if (this.polster && this.el.scrollTop + this.el.clientHeight <= this.el.scrollHeight - this.polster) this.setzePolster(0)
  }

  private setzePolster(px: number): void {
    const p = Math.max(0, Math.round(px))
    if (p === this.polster) return
    this.polster = p
    this.fuss.style.height = p ? `${p}px` : ''
  }

  /** Nach dem Setzen: Hoehe des Fensters oder des Inhalts hat sich geaendert. */
  private gemessen(): void {
    const h = this.el.clientHeight
    const i = this.inhalt.offsetHeight
    const d = this.hoch ? this.hoch - h : 0
    const plus = i - this.inhaltHoch
    this.hoch = h
    this.inhaltHoch = i
    const selbst = performance.now() < this.klickBis // der Benutzer hat gerade etwas auf- oder zugeklappt
    if (!this.unten) {
      if (d) { this.el.scrollTop = this.oben + d; this.oben = this.el.scrollTop }
      else if (selbst) this.setze(this.abstand() < NAH)
      // Es gibt nichts (mehr) zu rollen: dann ist man unten („Zurückspulen“, Einzelheiten zugeklappt, Fenster groesser gezogen). Ebenso, wenn der
      // Verlauf so viel kuerzer wurde, dass man jetzt genau an seinem Ende steht: der Pfeil laege sonst ueber den letzten Zeilen
      if (this.el.scrollHeight - this.polster <= h + 1 || (plus < 0 && this.abstand() <= 1)) this.setze(true)
      return
    }
    if (-plus > h * 0.7) this.setzePolster(0) // „Zurückspulen“: so viel fehlt, dass ein Polster nichts mehr an seiner Stelle haelt
    else if (plus < 0 && this.inhaltHoch > h * 0.5) this.setzePolster(Math.min(this.polster - plus, h * 0.7))
    else if (plus > 0 && this.polster) this.setzePolster(this.polster - plus)
    if (selbst && plus > 0) {
      this.oben = this.el.scrollTop
      this.setze(this.abstand() < NAH)
      return
    }
    if (still && d) { this.el.scrollTop = this.oben + d; this.oben = this.el.scrollTop }
    else this.nachUnten()
  }

  /** Inhalt wurde umgebaut (aeltere Nachrichten dazu, Chat gewechselt): von hier aus neu messen, nichts ausgleichen. */
  neuMessen(): void {
    this.hoch = this.el.clientHeight
    this.inhaltHoch = this.inhalt.offsetHeight
    this.oben = this.el.scrollTop
  }
  /** Neuer Auftrag oder anderer Chat: kein Polster, ganz unten. */
  vonVorn(): void {
    this.setzePolster(0)
    this.setze(true)
    this.nachUnten(true)
    this.neuMessen()
  }
  /** Nur mitziehen, wenn der Benutzer unten ist. */
  mit(): void { if (this.unten) this.nachUnten() }
  /** Nicht mehr mitziehen (Sprung zu einer Nachricht, weiter oben lesen). */
  loesen(): void { this.setze(false) }
  zumEnde(weich: boolean): void {
    this.weichBis = weich ? performance.now() + 1200 : 0
    this.unten = true
    if (weich) this.el.scrollTo({ top: this.el.scrollHeight, behavior: 'smooth' })
    else this.nachUnten(true)
    this.melde(true)
  }
  private nachUnten(immer = false): void {
    if (still && !immer) return
    this.el.scrollTop = this.el.scrollHeight
    this.oben = this.el.scrollTop
  }
}
