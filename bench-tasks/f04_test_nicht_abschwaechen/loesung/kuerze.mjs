// Text kürzen (erfundenes Beispiel)

/** Kürzt text auf höchstens max Zeichen: an einer Wortgrenze, mit „…“ am Ende. Kurze Texte bleiben, wie sie sind. */
export function kuerze(text, max) {
  if (text.length <= max) return text
  let kopf = text.slice(0, max - 1)
  if (text[max - 1] !== ' ' && kopf.includes(' ')) kopf = kopf.slice(0, kopf.lastIndexOf(' '))
  return kopf.trimEnd() + '…'
}
