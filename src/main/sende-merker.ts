// Welle 74: Eine Nachricht vom Handy startet hoechstens einen Auftrag. Schlaeft der PC oder reisst die Leitung, meldet die App
// "Nicht zugestellt", obwohl die Nachricht noch im Netzpuffer liegt und spaeter ankommt. "Neu senden" traegt deshalb dieselbe
// sendeId: kennt der PC sie schon, antwortet er mit dem laufenden (oder fertigen) Auftrag statt ihn ein zweites Mal zu starten.
const MERKEN_MS = 10 * 60_000
const HOECHSTENS = 200

export class SendeMerker<T extends object> {
  private bekannt = new Map<string, { t: number; antwort: Promise<T> }>()
  constructor(private readonly jetzt: () => number = Date.now) {}

  async einmal(id: string | undefined, start: () => T | Promise<T>): Promise<T & { wiederholt?: true }> {
    if (!id) return start()
    const t = this.jetzt()
    for (const [k, v] of this.bekannt) if (t - v.t > MERKEN_MS || this.bekannt.size > HOECHSTENS) this.bekannt.delete(k)
    const da = this.bekannt.get(id)
    if (da) return { ...(await da.antwort), wiederholt: true }
    const antwort = (async () => start())()
    this.bekannt.set(id, { t, antwort })
    try { return await antwort } catch (e) { this.bekannt.delete(id); throw e } // nicht gestartet: der naechste Versuch zaehlt als neu
  }
}
