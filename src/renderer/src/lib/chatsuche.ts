// Suche im offenen Chat (Strg F). Gesucht wird im ganzen Verlauf (nicht nur im angezeigten Ausschnitt), markiert mit der CSS Custom Highlight
// API: am Verlauf selbst wird nichts umgebaut, er bleibt markier- und kopierbar.
import type { ChatMessage } from '../../../core/types'
import { lesbar } from '../../../core/zitat'
import { isHarnessMessage, isLocalNotice, ohneVermerk, splitUserContent } from '../../../core/prompts/harness-display'

export interface Fund { index: number; createdAt: number; /** der wievielte Treffer in dieser Nachricht (0-basiert) */ nr: number }

/** Sichtbarer Text einer Nachricht (ohne Hinweise an das Modell, ohne Werkzeug-Ausgaben). */
function sichtbar(m: ChatMessage): string {
  if (m.role === 'assistant') return ohneVermerk(m.content)
  if (m.role !== 'user' || isHarnessMessage(m) || isLocalNotice(m)) return ''
  return lesbar(splitUserContent(m.content).text, m.zitate)
}
export function stellen(text: string, wort: string): number[] {
  const t = text.toLocaleLowerCase('de-DE')
  const w = wort.trim().toLocaleLowerCase('de-DE')
  const out: number[] = []
  if (!w) return out
  for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) out.push(i)
  return out
}
/** Alle Fundstellen, aelteste zuerst. */
export function suche(messages: readonly ChatMessage[], wort: string): Fund[] {
  const out: Fund[] = []
  messages.forEach((m, index) => { stellen(sichtbar(m), wort).forEach((_, nr) => out.push({ index, createdAt: m.createdAt, nr })) })
  return out
}

/** Fundstellen im gezeichneten Text eines Elements als Bereiche (auch ueber fett/Code hinweg innerhalb eines Absatzes). */
export function bereiche(el: Element, wort: string): Range[] {
  const w = wort.trim()
  if (!w) return []
  const knoten: { n: Text; von: number }[] = []
  let text = ''
  let block: Element | null = null
  const gang = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = gang.nextNode() as Text | null; n; n = gang.nextNode() as Text | null) {
    const b = n.parentElement?.closest('p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, div') ?? null
    if (b !== block) { text += '\n'; block = b } // nicht ueber Absatzgrenzen hinweg finden
    knoten.push({ n, von: text.length })
    text += n.data
  }
  const wo = (pos: number, ende: boolean): { n: Text; o: number } | null => {
    for (let i = knoten.length - 1; i >= 0; i--) { const k = knoten[i]!; if (ende ? k.von < pos : k.von <= pos) return { n: k.n, o: Math.min(k.n.data.length, pos - k.von) } }
    return null
  }
  return stellen(text, w).flatMap((i) => {
    const a = wo(i, false)
    const b = wo(i + w.length, true)
    if (!a || !b) return []
    const r = document.createRange()
    r.setStart(a.n, a.o)
    r.setEnd(b.n, b.o)
    return [r]
  })
}

interface Reg { set(n: string, h: unknown): void; delete(n: string): void }
export const marken = (): Reg | null => (typeof CSS !== 'undefined' && (CSS as unknown as { highlights?: Reg }).highlights) || null
/** alle = blass, hier = der angesprungene Treffer. */
export function markiere(alle: Range[], hier: Range | null): void {
  const reg = marken()
  const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!reg || !H) return
  if (alle.length) reg.set('chatsuche', new H(...alle)); else reg.delete('chatsuche')
  if (hier) { const h = new H(hier) as { priority?: number }; h.priority = 1; reg.set('chatsuche-hier', h) } else reg.delete('chatsuche-hier')
}
