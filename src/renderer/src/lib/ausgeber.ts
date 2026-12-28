// Welle 74: gibt den Text des Modells gleichmaessig heraus. Tokens kommen ruckweise (Netz, Buendelung, Server), das Auge will ein
// ruhiges Fliessen: Das Tempo folgt der gemessenen Ankunft, ein kleiner Vorrat gleicht Stoesse aus, ein Rueckstand baut sich weich
// ab (nach rund 200 ms ist das meiste davon weg). Reine Rechnung ohne DOM und ohne Uhr.

/** So viel Zeit steckt als Vorrat im Puffer: laenger als der Abstand zweier Buendel, kurz genug, um nicht aufzufallen. */
export const VORRAT_MS = 45
/** Zeitkonstante, mit der ein Rueckstand abgebaut wird. */
export const ABBAU_MS = 110
const RATE_MS = 450
const TRAEGE_MS = 50
const MIN_JE_MS = 0.03 // nie langsamer als 30 Zeichen/s, solange etwas wartet

export class Ausgeber {
  /** Ankunft in Zeichen je ms (geglaettet) */
  private rate = 0
  private tempo = 0
  private rest = 0
  private neu = 0
  private seitAnkunft = 0
  private ersteMs = 0

  /** Es sind n Zeichen angekommen. */
  kam(n: number): void { this.neu += n }

  /** Wie viele Zeichen in diesem Bild erscheinen. warten = Zeichen im Puffer, dt = Zeit seit dem letzten Bild (ms),
   *  seit = Zeit seit dem letzten Aufruf (laenger als dt, wenn der Takt zwischendurch stand) - fuer das Ankunftstempo. */
  schritt(warten: number, dt: number, seit = dt): number {
    // Ankunftsrate: am Anfang schnell lernen (Mittel seit Beginn), danach traege
    this.ersteMs += seit
    const moment = this.neu / seit
    this.seitAnkunft = this.neu ? 0 : this.seitAnkunft + seit
    this.rate += (moment - this.rate) * Math.min(1, seit / Math.min(RATE_MS, Math.max(60, this.ersteMs)))
    this.neu = 0
    if (warten <= 0) { this.rest = 0; this.tempo = Math.min(this.tempo, this.rate); return 0 }
    // Kommt laenger nichts nach (Denkpause, Ende), ist der Vorrat kein Vorrat mehr, sondern Rest
    const vorrat = this.seitAnkunft > 120 ? 0 : this.rate * VORRAT_MS
    const ziel = Math.max(MIN_JE_MS, this.rate + (warten - vorrat) / ABBAU_MS)
    this.tempo += (ziel - this.tempo) * Math.min(1, dt / TRAEGE_MS)
    if (this.tempo < MIN_JE_MS) this.tempo = MIN_JE_MS
    this.rest += this.tempo * dt
    const n = Math.min(warten, Math.floor(this.rest))
    this.rest = n >= warten ? 0 : this.rest - n
    return n
  }

  zurueck(): void { this.rate = this.tempo = this.rest = this.neu = this.seitAnkunft = this.ersteMs = 0 }
}

/** Endet der Schnitt mitten in einem Zeichen aus zwei Haelften (Emoji), eines weiter. */
export function ganzesZeichen(text: string, bis: number): number {
  if (bis <= 0 || bis >= text.length) return Math.max(0, Math.min(bis, text.length))
  const c = text.charCodeAt(bis - 1)
  return c >= 0xd800 && c <= 0xdbff ? bis + 1 : bis
}
