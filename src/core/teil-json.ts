// Welle 74: liest aus dem noch unfertigen JSON eines Werkzeug-Aufrufs den Text heraus, den das Modell gerade schreibt (Code in eine
// Datei, einen Befehl). Zeichen fuer Zeichen, ohne den bisherigen Text noch einmal zu lesen. Nur fuer die Anzeige.
const FELDER = new Set(['content', 'new_content', 'new_string', 'command', 'code', 'text', 'body'])

export class TeilJson {
  private inText = false
  private istWert = false
  private flucht = ''
  private wort = ''
  private schluessel = ''
  private nachDoppelpunkt = false
  private hatte = false

  /** Naechstes Stueck; Rueckgabe: neuer lesbarer Text (oft leer). */
  dazu(stueck: string): string {
    let aus = ''
    for (const c of stueck) {
      if (!this.inText) {
        if (c === '"') {
          this.inText = true
          this.istWert = this.nachDoppelpunkt
          this.wort = ''
          if (this.istWert && FELDER.has(this.schluessel)) { if (this.hatte) aus += '\n'; this.hatte = true }
        } else if (c === ':') this.nachDoppelpunkt = true
        else if (c === ',' || c === '{' || c === '[') this.nachDoppelpunkt = false
        continue
      }
      let z = c
      if (this.flucht) {
        this.flucht += c
        if (this.flucht[1] === 'u' && this.flucht.length < 6) continue
        z = entschluesselt(this.flucht)
        this.flucht = ''
      } else if (c === '\\') { this.flucht = '\\'; continue }
      else if (c === '"') {
        this.inText = false
        if (!this.istWert) this.schluessel = this.wort
        this.nachDoppelpunkt = false
        continue
      }
      if (!this.istWert) this.wort += z
      else if (FELDER.has(this.schluessel)) aus += z
    }
    return aus
  }
}
function entschluesselt(f: string): string {
  const c = f[1]
  if (c === 'n') return '\n'
  if (c === 't') return '\t'
  if (c === 'r') return ''
  if (c === 'b' || c === 'f') return ''
  if (c === 'u') { const n = parseInt(f.slice(2), 16); return Number.isFinite(n) ? String.fromCharCode(n) : '' }
  return c ?? ''
}
