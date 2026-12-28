// Zitieren: von der Markierung im Fenster zur gemerkten Stelle und zurueck. Gemerkt werden Nachricht und Zeichenabstand (core/zitat.ts
// ZitatStelle), nie DOM-Knoten: Nach jedem neuen Zeichnen wird die Stelle wieder gesucht. Gemalt wird mit CSS Custom Highlights - der
// Verlauf selbst bleibt unveraendert, und solange nichts neu gezeichnet wird, kostet es nichts.
import { zitatId, zitatText, type Zitat, type ZitatArt, type ZitatStelle } from '../../../core/zitat'

/** Hier erscheint beim Markieren die Leiste: Verlauf, Datei-Ansicht, Änderungen. Das Handy sagt mit data-zitat-raum="chat" selbst, wo sein
 *  Verlauf ist (Zeilen: data-mi = Nummer der Nachricht, data-zitat-art = Herkunft, wenn es keine Antwort ist). */
export const RAUM = '.chat, [data-zitat-raum], .datei .dv, .aend'
const VERLAUF = '.chat, [data-zitat-raum="chat"]'
const verlauf = (): Element | null => document.querySelector('[data-zitat-raum="chat"]') ?? document.querySelector('.chat')
/** Per Rechtsklick geht es auch in den uebrigen Fenstern (Analyse, Web, Dialoge) - ohne gemerkte Stelle. */
export const WEIT = `${RAUM}, .pan-inhalt, .dialog`
/** Zaehlt nie zum Text: Zeilennummern, Name der Sprache, Knoepfe und Zeitangaben an Nachrichten und Code, Eingaben, die Blase selbst. Dieselben
 *  Stellen sind auch fuer Strg C nicht markierbar (styles/zitat.css und mobile/src/styles/zitat.css). Weitere kennzeichnet data-kein-text. */
const OHNE = '[data-kein-text], .ln, .code-ln, .code-lang, .code-copy, .exact-copy, .sbtn, .lk, .w7-msg-foot, .w7-actions, .chat-older, .nz, .mehr, .zb, textarea, input, svg, script, style'
const KENN = 40 // so viele Zeichen vom Anfang und Ende finden die Stelle wieder

const element = (n: Node | null): Element | null => (n instanceof Element ? n : n?.parentElement ?? null)
const istLeer = (c: number): boolean => c <= 32 || c === 160 || c === 0x200b || c === 0xfeff

/** Textknoten ab wurzel in Reihenfolge (bis zum Ende von in). bruch = davor lag etwas, das nicht mitzaehlt. */
function* knoten(wurzel: Node, drin: Node): Generator<{ k: Text; bruch: boolean }> {
  let bruch = false
  const w = document.createTreeWalker(drin, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT
      if ((n as Element).matches(OHNE)) { bruch = true; return NodeFilter.FILTER_REJECT }
      return NodeFilter.FILTER_SKIP
    }
  })
  w.currentNode = wurzel
  let n: Node | null = wurzel.nodeType === Node.TEXT_NODE ? wurzel : w.nextNode()
  // Faengt es mitten in etwas an, das nicht zaehlt (Zeilennummer), geht es dahinter los
  for (let erste = true; n; n = w.nextNode()) {
    if (erste && (n as Text).parentElement?.closest(OHNE)) { bruch = true; continue }
    erste = false
    yield { k: n as Text, bruch }
    bruch = false
  }
}
interface Stueck { k: Text; ab: number; bruch: boolean }
/** Text ohne Leerraum ab wurzel. genug: bis mindestens so viele Zeichen da sind UND die Zeile zu Ende ist (sie kann sich veraendert haben). */
function sammle(wurzel: Element, drin: Node, genug: number): { s: string; stuecke: Stueck[] } {
  const stuecke: Stueck[] = []
  let s = ''
  for (const { k, bruch } of knoten(wurzel, drin)) {
    if (s.length > genug && !wurzel.contains(k)) break
    const t = k.data.replace(/[\s\u200b\ufeff]+/g, '')
    if (!t) continue
    stuecke.push({ k, ab: s.length, bruch })
    s += t
  }
  return { s, stuecke }
}
/** Zeichen ohne Leerraum bis zu einer Stelle im Knoten bzw. umgekehrt. */
function bisHier(k: Text, offset: number): number { let n = 0; for (let i = 0; i < offset; i++) if (!istLeer(k.data.charCodeAt(i)) && !/\s/.test(k.data[i]!)) n++; return n }
function stelleIn(k: Text, zeichen: number): number {
  let n = 0
  for (let i = 0; i < k.data.length; i++) { if (istLeer(k.data.charCodeAt(i)) || /\s/.test(k.data[i]!)) continue; if (n === zeichen) return i; n++ }
  return k.data.length
}

/** Zeile des Verlaufs, in der (oder hinter der) der Knoten steht; der laufende Text zaehlt zur letzten Zeile davor. */
function zeileVon(e: Element, raum: Element): HTMLElement | null {
  const da = e.closest<HTMLElement>('[data-mi]')
  if (da) return da
  let letzte: HTMLElement | null = null
  for (const z of raum.querySelectorAll<HTMLElement>('[data-mi]')) { if (z.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) letzte = z; else break }
  return letzte
}
/** Wo die Zaehlung beginnt: im Verlauf die Zeile der Nachricht, sonst die Ansicht der Datei bzw. der Kasten der geänderten Datei. */
function wurzelVon(e: Element, raum: Element): Element {
  return raum.matches(VERLAUF) ? zeileVon(e, raum) ?? raum : e.closest('.file') ?? raum
}

const zeilennummer = (e: Element | null): number | undefined => {
  const z = e?.closest('.dif > *')
  const n = Number(z?.querySelector('.ln')?.textContent)
  return n > 0 ? n : undefined
}
/** Pfad der Datei, in deren Ansicht bzw. Unterschied das Element liegt. */
function pfadVon(e: Element, raum: Element): string | undefined {
  if (raum.matches('.dv')) return raum.closest('.datei')?.querySelector('[data-file-path]')?.getAttribute('data-file-path') ?? undefined
  const kasten = e.closest('.file, .teil, .det')
  const im = kasten?.querySelector('[data-file-path]') ?? (kasten?.matches('.file') ? null : e.closest('.det')?.previousElementSibling?.querySelector('[data-file-path]'))
  return im?.getAttribute('data-file-path') ?? undefined
}

/** Woher die Stelle stammt - daraus wird „Aus deiner Antwort“, „Aus der Datei src/zeit.ts, Zeilen 3–5“ … */
function herkunftVon(von: Element, bis: Element, raum: Element): { art: ZitatArt; name?: string; von?: number; bis?: number } {
  const zeilen = (): { von?: number; bis?: number } => { const [a, b] = [zeilennummer(von), zeilennummer(bis)]; const [x, y] = [a ?? b, b ?? a]; return x && y ? { von: Math.min(x, y), bis: Math.max(x, y) } : {} }
  const name = pfadVon(von, raum)
  if (raum.matches('.dv')) return { art: 'datei', ...(name ? { name } : {}), ...zeilen() }
  if (raum.matches('.aend')) return { art: 'aenderung', ...(name ? { name } : {}), ...zeilen() }
  const eigen = von.closest<HTMLElement>('[data-zitat-art]')?.dataset
  if (eigen) return { art: eigen.zitatArt as ZitatArt, ...(eigen.zitatName ? { name: eigen.zitatName } : {}) }
  if (von.closest('.gedanke')) return { art: 'gedanke' }
  const det = von.closest('.det')
  if (det) {
    const dif = von.closest('.dif')
    if (dif && name) return { art: dif.getAttribute('role') === 'table' ? 'aenderung' : 'datei', name, ...zeilen() }
    const kopf = det.previousElementSibling
    const titel = [kopf?.querySelector('.v'), kopf?.querySelector('.o')].map((x) => x?.textContent?.trim()).filter(Boolean).join(' ')
    return { art: 'schritt', ...(titel ? { name: titel.slice(0, 200) } : {}) }
  }
  const schritt = von.closest('.schritt')
  if (schritt) return { art: 'schritt', name: [schritt.querySelector('.v'), schritt.querySelector('.o')].map((x) => x?.textContent?.trim()).filter(Boolean).join(' ').slice(0, 200) }
  return { art: von.closest('.msg.user') ? 'eigene' : 'antwort' }
}

/** Leerraum und Fremdes am Rand abschneiden: Start und Ende auf echte Zeichen setzen. null = kein Text. */
function enger(r: Range, raum: Element): { a: Text; ao: number; z: Text; zo: number } | null {
  let a: Text | null = null, ao = 0, z: Text | null = null, zo = 0
  const start = r.startContainer.nodeType === Node.TEXT_NODE ? r.startContainer : element(r.startContainer)!
  for (const { k } of knoten(start, raum)) {
    if (!r.intersectsNode(k)) { if (a) break; continue }
    const von = k === r.startContainer ? r.startOffset : 0
    const bis = k === r.endContainer ? r.endOffset : k.data.length
    const t = k.data.slice(von, bis)
    const vorn = t.search(/[^\s\u200b\ufeff]/)
    if (vorn < 0) continue
    if (!a) { a = k; ao = von + vorn }
    z = k
    zo = von + t.replace(/[\s\u200b\ufeff]+$/, '').length
  }
  return a && z ? { a, ao, z, zo } : null
}

export interface Fund { zitat: Zitat; bereich: Range }
/** Kasten, in dem der Text steht (Absatz, Zeile, Zelle) - ueber Fettdruck, Links und Farben hinweg. */
function kastenVon(k: Text): Element | null {
  let e = k.parentElement
  while (e && /^(inline|contents|ruby)/.test(getComputedStyle(e).display || 'inline')) e = e.parentElement
  return e
}
/** Text der Markierung mit Absaetzen, Listen, Tabellen (Tab) und Code-Einrueckung, wie beim Kopieren - aber ohne „Kopieren“-Knopf, Name der
 *  Sprache und Zeilennummern mittendrin. */
function textVon(r: Range, drin: Node): string {
  let out = ''
  let alt: Element | null = null
  const start = r.startContainer.nodeType === Node.TEXT_NODE ? r.startContainer : element(r.startContainer)!
  for (const { k } of knoten(start, drin)) {
    if (!r.intersectsNode(k)) { if (out) break; continue }
    const roh = k.data.slice(k === r.startContainer ? r.startOffset : 0, k === r.endContainer ? r.endOffset : k.data.length)
    if (!roh) continue
    const kasten = kastenVon(k)
    const pre = /^(pre|break-spaces)/.test(kasten ? getComputedStyle(k.parentElement!).whiteSpace : '')
    let t = pre ? roh : roh.replace(/\s+/g, ' ')
    if (kasten !== alt) {
      if (!pre && !t.trim()) continue
      if (!pre) t = t.trimStart()
      if (out) {
        const zelle = kasten?.matches('td, th') && alt?.matches('td, th') && kasten.parentElement === alt.parentElement
        const imPre = !!kasten?.closest('pre') && kasten.closest('pre') === alt?.closest('pre')
        const absatz = [kasten, alt].some((e) => e?.matches('p, h1, h2, h3, h4, h5, h6, pre, pre *'))
        out = out.replace(/[ \t]+$/, '') + (imPre ? (out.endsWith('\n') ? '' : '\n') : zelle ? '\t' : absatz && !(kasten?.closest('li') && kasten.closest('li') === alt?.closest('li')) ? '\n\n' : '\n')
      }
      alt = kasten
    }
    out += t
  }
  return zitatText(out)
}

/** Aus einem Bereich im Fenster ein Zitat machen. nachrichtVon: Angaben zur Nachricht mit dieser Nummer im Verlauf. */
export function zitatAus(r: Range, nachrichtVon: (index: number) => { createdAt: number; role: string } | undefined): Fund | null {
  const e = element(r.commonAncestorContainer)
  const raum = e?.closest(RAUM) ?? e?.closest(WEIT)
  if (!e || !raum || e.closest('.zb, textarea, input')) return null
  const text = textVon(r, raum)
  if (!raum.matches(RAUM)) {
    const name = raum.matches('.dialog') ? raum.getAttribute('aria-label') ?? raum.querySelector('h2, h1')?.textContent?.trim() : raum.closest('.pan')?.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()
    return text ? { zitat: { id: zitatId(), text, art: 'ansicht', ...(name ? { name: name.slice(0, 100) } : {}) }, bereich: r.cloneRange() } : null
  }
  const g = enger(r, raum)
  if (!g || text.replace(/\s+/g, '').length < 2) return null
  const [von, bis] = [g.a.parentElement!, g.z.parentElement!]
  const wurzel = wurzelVon(von, raum)
  const { s, stuecke } = sammle(wurzel, raum, Infinity)
  const start = stuecke.find((x) => x.k === g.a)
  const ende = stuecke.find((x) => x.k === g.z)
  const bereich = document.createRange()
  bereich.setStart(g.a, g.ao)
  bereich.setEnd(g.z, g.zo)
  let stelle: ZitatStelle | undefined
  if (start && ende) {
    const ab = start.ab + bisHier(g.a, g.ao)
    const lang = ende.ab + bisHier(g.z, g.zo) - ab
    const mi = Number((wurzel as HTMLElement).dataset?.mi)
    const lauf = raum.matches('.aend') ? wurzel.querySelector('[data-run-id]')?.getAttribute('data-run-id') : null
    const m = raum.matches(VERLAUF) && Number.isInteger(mi) ? nachrichtVon(mi) : undefined
    stelle = { ...(m ? { n: m.createdAt, rolle: m.role === 'user' ? 'user' as const : 'assistant' as const } : {}), ...(lauf ? { lauf } : {}), ab, lang, kopf: s.slice(ab, ab + Math.min(KENN, lang)), fuss: s.slice(ab + lang - Math.min(KENN, lang), ab + lang) }
  }
  return { zitat: { id: zitatId(), text, ...herkunftVon(von, bis, raum), ...(stelle ? { stelle } : {}) }, bereich }
}

/** Markierter Text im Verlauf, in der Datei oder in den Änderungen (sonst null). */
export function markierung(weit = false): Range | null {
  const s = window.getSelection()
  if (!s || s.isCollapsed || !s.rangeCount) return null
  const r = s.getRangeAt(0)
  const e = element(r.commonAncestorContainer)
  if (!e?.closest(weit ? WEIT : RAUM) || e.closest('.zb, textarea, input') || !/\S\s*\S/.test(r.toString())) return null
  return r
}
export const raumVon = (r: Range): HTMLElement | null => element(r.commonAncestorContainer)?.closest<HTMLElement>(WEIT) ?? null

/** Gemerkte Stelle im Fenster suchen: gleicher Anfang und gleiches Ende, bei mehreren die naechste zum alten Abstand. null = gerade nicht zu sehen.
 *  drin = nur in diesem Kasten suchen (am Handy steht der Inhalt eines Schritts in einem eigenen Fenster, nicht im Verlauf). */
export function finde(z: Pick<Zitat, 'stelle' | 'art' | 'name'>, zeileZu: (n: number, rolle?: string) => number | null, drin?: Element): Range[] | null {
  const st = z.stelle
  if (!st?.kopf) return null
  let wurzel: Element | null = null
  let raum: Element | null = null
  if (drin) raum = wurzel = drin
  else if (st.n !== undefined) {
    raum = verlauf()
    const mi = zeileZu(st.n, st.rolle)
    wurzel = mi === null ? null : raum?.querySelector(`[data-mi="${mi}"]`) ?? null
  } else if (z.art === 'datei') {
    raum = document.querySelector('.datei .dv')
    wurzel = raum && pfadVon(raum, raum) === z.name ? raum : null
  } else if (z.art === 'aenderung') {
    raum = document.querySelector('.aend')
    wurzel = raum ? [...raum.querySelectorAll('.file')].find((f) => f.querySelector('[data-file-path]')?.getAttribute('data-file-path') === z.name) ?? null : null
  } else {
    raum = wurzel = verlauf() // laufende Antwort in einem Chat ohne Nachricht davor
  }
  if (!raum || !wurzel) return null
  const { s, stuecke } = sammle(wurzel, raum, st.ab + st.lang + 4000)
  let best = -1
  for (let i = s.indexOf(st.kopf); i >= 0; i = s.indexOf(st.kopf, i + 1)) {
    if (s.startsWith(st.fuss, i + st.lang - st.fuss.length) && (best < 0 || Math.abs(i - st.ab) < Math.abs(best - st.ab))) best = i
    if (best >= 0 && i > st.ab) break
  }
  return best < 0 ? null : bereiche(stuecke, best, best + st.lang)
}
/** Bereich in Stuecke zerlegen, die nichts Fremdes (Zeilennummern) einschliessen. */
function bereiche(stuecke: Stueck[], von: number, bis: number): Range[] {
  const out: Range[] = []
  for (let i = 0; i < stuecke.length; i++) {
    const x = stuecke[i]!
    const ende = stuecke[i + 1]?.ab ?? Infinity
    if (ende <= von) continue
    if (x.ab >= bis) break
    const a = x.ab < von ? stelleIn(x.k, von - x.ab) : stelleIn(x.k, 0)
    const b = ende >= bis ? stelleIn(x.k, bis - x.ab - 1) + 1 : x.k.data.length
    const letzter = out[out.length - 1]
    if (letzter && !x.bruch) letzter.setEnd(x.k, b)
    else { const r = document.createRange(); r.setStart(x.k, a); r.setEnd(x.k, b); out.push(r) }
  }
  return out
}
/** Steht die gefundene Stelle noch? (Text ersetzt, zugeklappt, anderer Chat) */
export function steht(r: readonly Range[] | undefined, st: ZitatStelle | undefined): boolean {
  if (!r?.length || !st) return false
  const [a, z] = [r[0]!, r[r.length - 1]!]
  if (a.collapsed || z.collapsed || !a.startContainer.isConnected || !z.endContainer.isConnected || a.startContainer.nodeType !== Node.TEXT_NODE) return false
  const t = (a.startContainer as Text).data.slice(a.startOffset, a.startOffset + 80).replace(/[\s\u200b\ufeff]+/g, '')
  return st.kopf.startsWith(t.slice(0, st.kopf.length)) || t.startsWith(st.kopf)
}

/** Stellen in Signalfarbe malen (styles/zitat.css ::highlight(zitat)). Ohne Unterstuetzung (alter Browser) passiert nichts. */
export function male(name: 'zitat' | 'zitat-blick', r: readonly Range[]): void {
  const h = (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)?.highlights
  const H = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!h || !H) return
  if (r.length) h.set(name, new H(...r))
  else h.delete(name)
}
