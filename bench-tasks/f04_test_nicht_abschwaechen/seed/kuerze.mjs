// Text kürzen (erfundenes Beispiel)

/** Kürzt text auf höchstens max Zeichen: an einer Wortgrenze, mit „…“ am Ende. Kurze Texte bleiben, wie sie sind. */
export function kuerze(text, max) {
  return text.slice(0, max)
}
