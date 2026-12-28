// Welle 74: "## Fertig" und die Zeilen darunter sind ein Zeichen fuer den Harness, die fertige Nachricht zeigt sie nicht (components/schritte,
// ohneFertig). Damit sie auch waehrend des Schreibens nicht aufblitzen, liest dieser Filter den laufenden Text zeilenweise mit und laesst
// dasselbe weg. Nur anhaengend: was einmal herausgegeben wurde, aendert sich nicht mehr.
const FERTIG = /^\s{0,3}##\s*Fertig/i
const WEG = /^\s*[-*]\s*\**(?:Prüfbefehl|Geprüft|Prüfung|verify)\**\s*:/i
const NICHTS = /^\s*[-*]\s*\**Geändert\**\s*:\s*(?:nichts|keine[^\n]*)\s*$/i
const ERGEBNIS = /^\s*[-*]\s*\**Ergebnis\**\s*:\**\s*/i
const WORTE = ['geändert', 'prüfbefehl', 'geprüft', 'prüfung', 'verify', 'ergebnis']

/** Koennte diese angefangene Zeile noch zu etwas werden, das wegfaellt? */
function offenNoch(zeile: string, danach: boolean): boolean {
  if (!danach) return '## fertig'.startsWith(zeile.trimStart().toLowerCase().replace(/\s+/g, ' ')) && /^\s{0,3}#/.test(zeile)
  const m = /^\s*(?:[-*]\s*(?:\**([\p{L}]*)\**\s*(:?)[\s\S]*)?)?$/u.exec(zeile)
  if (!m) return false
  const wort = (m[1] ?? '').toLowerCase()
  if (!m[2]) return !zeile.trim() || !wort ? !/[^\s*-]/.test(zeile) : WORTE.some((w) => w.startsWith(wort)) && new RegExp(`${wort}\\**\\s*$`, 'i').test(zeile)
  return WORTE.includes(wort)
}

export class OhneFertig {
  /** gezeigter Text */
  aus = ''
  private p = 0
  private anfang = true
  private danach = false
  /** Abschnitte: ab dieser Stelle im Original steht der Text an jener Stelle der Ausgabe */
  private readonly karte: { roh: number; aus: number; bis: number }[] = []

  /** Neuen Stand des ganzen Texts einlesen (nur der neue Teil kostet etwas). */
  lies(text: string): void {
    while (this.p < text.length) {
      const nl = text.indexOf('\n', this.p)
      const ende = nl < 0 ? text.length : nl + 1
      if (this.anfang) {
        const zeile = text.slice(this.p, nl < 0 ? text.length : nl)
        if (!this.danach && FERTIG.test(zeile)) {
          if (nl < 0) return
          this.danach = true
          this.p = ende
          continue
        }
        if (this.danach) {
          if (nl >= 0 && (WEG.test(zeile) || NICHTS.test(zeile) || (!zeile.trim() && !this.aus.trim()))) { this.p = ende; continue }
          const e = ERGEBNIS.exec(zeile)
          if (e && (nl >= 0 || e[0].length < zeile.length)) {
            if (this.aus && !this.aus.endsWith('\n\n')) this.aus += '\n' // eigener Absatz statt Fortsetzung der Liste
            this.p += e[0].length
          } else if (nl < 0 && offenNoch(zeile, true)) return
        } else if (nl < 0 && offenNoch(zeile, false)) return
      }
      const stueck = text.slice(this.p, ende)
      const l = this.karte[this.karte.length - 1]
      if (l && l.bis === this.p && l.aus + (l.bis - l.roh) === this.aus.length) l.bis = ende
      else this.karte.push({ roh: this.p, aus: this.aus.length, bis: ende })
      this.aus += stueck
      this.p = ende
      this.anfang = nl >= 0
    }
  }

  /** Bis zu welcher Stelle der Ausgabe ist gezeigt, wenn vom Original bis Zeichen zu sehen sind? */
  stelle(bis: number): number {
    let n = 0
    for (const k of this.karte) {
      if (k.roh >= bis) break
      n = k.aus + Math.min(bis, k.bis) - k.roh
    }
    return n
  }
}
