// Kleine Textfunktionen (erfundenes Beispiel)

/** Zahl der Wörter; mehrere Leerzeichen, Tabs und Zeilenumbrüche trennen wie eines. */
export function woerter(s) {
  return s.split(/\s+/).filter(Boolean).length
}
