// Textfunktionen (erfundenes Beispiel)

/** Zahl der Wörter in einem Text. */
export function zaehleWoerter(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** Zeichen in umgekehrter Reihenfolge. */
export function umkehren(text: string): string {
  return [...text].reverse().join('')
}
