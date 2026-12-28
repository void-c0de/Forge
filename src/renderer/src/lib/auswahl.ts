// Welle 74: Eine Markierung mit der Maus ueberlebt den Wechsel vom laufenden Text zur fertigen Nachricht. Gemerkt werden die Stellen im
// Text (nicht die Knoten), danach wird an derselben Stelle neu markiert - nur, wenn dort wirklich derselbe Text steht.
export interface GemerkteAuswahl { von: number; bis: number; text: string; rueckwaerts: boolean }

const sichtbar = (n: Node): boolean => !(n.parentElement?.closest('.cur, .cur-rest'))
function texte(root: Node): Text[] {
  const out: Text[] = []
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) if (sichtbar(n)) out.push(n as Text)
  return out
}
function stelle(root: Node, node: Node, off: number): number {
  const r = document.createRange()
  r.setStart(root, 0)
  r.setEnd(node, off)
  let n = 0
  for (const t of texte(root)) {
    if (t === node) return n + off
    if (r.comparePoint(t, 0) > 0) return n
    n += t.data.length
  }
  return n
}
/** Markierung innerhalb von root merken (null = keine oder sie reicht hinaus). */
export function merkeAuswahl(root: HTMLElement): GemerkteAuswahl | null {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.anchorNode || !s.focusNode || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return null
  const a = stelle(root, s.anchorNode, s.anchorOffset)
  const b = stelle(root, s.focusNode, s.focusOffset)
  return a === b ? null : { von: Math.min(a, b), bis: Math.max(a, b), text: s.toString(), rueckwaerts: a > b }
}
/** Dieselbe Stelle in root wieder markieren. */
export function stelleAuswahlHer(root: HTMLElement, g: GemerkteAuswahl): boolean {
  const alle = texte(root)
  const punkt = (pos: number): [Text, number] | null => {
    let n = 0
    for (const t of alle) { if (pos <= n + t.data.length) return [t, pos - n]; n += t.data.length }
    return null
  }
  const v = punkt(g.von)
  const b = punkt(g.bis)
  const s = window.getSelection()
  if (!v || !b || !s) return false
  const [x, y] = g.rueckwaerts ? [b, v] : [v, b]
  s.setBaseAndExtent(x[0], x[1], y[0], y[1])
  if (s.toString().replace(/\s+/g, '') === g.text.replace(/\s+/g, '')) return true
  s.removeAllRanges()
  return false
}
