// Welle 74: Antwortet das Modell ohne „## Fertig“, stoesst Forge es unsichtbar an. Oft kommt darauf dieselbe Antwort noch einmal - dann ist
// der Lauf fertig, und die Wiederholung erscheint nirgends. Im Verlauf bleibt sie (nur angehaengt, der Server liest nichts neu ein). Rein.
const worteVon = (text: string): string[] => text.toLowerCase().replace(/^\s{0,3}#{1,6}\s*(fertig|erledigt)\b.*$/gim, ' ').match(/[\p{L}\p{N}]+/gu) ?? []

/** Sagt die neue Antwort nichts, was nicht schon in der alten steht? (Ueberschrift, Zeichensetzung und Auszeichnung zaehlen nicht.) */
export function nichtsNeues(neu: string, alt: string): boolean {
  const n = worteVon(neu).join(' ')
  return !!n && ` ${worteVon(alt).join(' ')} `.includes(` ${n} `)
}

/** Im Kern dieselbe Antwort: mehr als 80 % gleiche Woerter und dieselben Zahlen. */
export function imKernGleich(neu: string, alt: string): boolean {
  if (nichtsNeues(neu, alt)) return true
  const a = worteVon(neu), b = worteVon(alt)
  const zahlen = (l: string[]): string => l.filter((x) => /\d/.test(x)).join(' ')
  if (!a.length || zahlen(a) !== zahlen(b)) return false
  const rest = new Map<string, number>()
  for (const w of b) rest.set(w, (rest.get(w) ?? 0) + 1)
  let gleich = 0
  for (const w of a) { const k = rest.get(w) ?? 0; if (k > 0) { gleich++; rest.set(w, k - 1) } }
  return (2 * gleich) / (a.length + b.length) > 0.8
}

/** Der Strom nach einem Anstoss: solange er nur die alte Antwort nachspricht, kommt nichts auf den Schirm; weicht er ab, kommt alles auf einmal. */
export class Nachsprechen {
  private puffer = ''
  private frei = false
  private readonly alt: string
  constructor(alt: string) { this.alt = worteVon(alt).join(' ') }
  push(t: string): string {
    if (this.frei) return t
    this.puffer += t
    const n = worteVon(this.puffer).join(' ')
    if (this.alt.startsWith(n) || /^\s*#{1,6}\s*\w*$/.test(this.puffer)) return ''
    this.frei = true
    return this.puffer
  }
}
