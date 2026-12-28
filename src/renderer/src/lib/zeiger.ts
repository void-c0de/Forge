// „Zeigen und ändern“ IN der Seite: findet zu einem Punkt das gemeinte Element, gibt ihm einen verstaendlichen Namen und meldet, wo die
// markierten Stellen gerade liegen. Laeuft in der echten Vorschau abgeschirmt (eigene Welt, preload/seite.ts): die Seite sieht davon nichts.
// Zeichnet selbst nichts - Rahmen, Notizfeld und Marken liegen in Forge ueber der Seite (components/vorschau/Ebene.tsx).
// Eingebettete Seiten (iframe) derselben Adresse gehoeren dazu: Stelle und Lage werden durch die Rahmen hindurch gerechnet; der Selektor
// nennt erst die Rahmen („iframe.karte >>> h1“). Eine Seite von woanders bleibt eine „Eingebettete Seite“, in die niemand hineinsieht.
// Der Kanal ist schmal: feste Fragen hinein, Zahlen und kurze Texte heraus; Forge prueft jede Antwort noch einmal (lib/bruecke.ts).
import { quellePruefen, type Rechteck, type Stelle, type StelleInfo } from '../../../core/vorschau-types'

/** Stelle samt ihrer Lage im sichtbaren Ausschnitt; tb = Breite des Textes (Marke rueckt an sein Ende). */
export interface Treffer extends Stelle { r: Rechteck; tb?: number }
export interface Lage { r: Rechteck; tb?: number; da: boolean }
export type Frage =
  | { k: 'treffer'; nr: number; x: number; y: number }
  | { k: 'bereich'; nr: number; r: Rechteck }
  | { k: 'auswahl'; nr: number }
  | { k: 'info'; nr: number; stelle: Stelle }
  | { k: 'folge'; liste: { id: string; stelle: Stelle }[] }
  | { k: 'rolle'; x: number; y: number; dx: number; dy: number }
  | { k: 'zeige'; stelle: Stelle }
  | { k: 'hin'; x: number; y: number }
export type Meldung =
  | { k: 'antwort'; nr: number; treffer?: Treffer | null; info?: StelleInfo }
  | { k: 'lage'; vw: number; vh: number; sx: number; sy: number; marken: Record<string, Lage> }
  | { k: 'bereit'; vw: number; vh: number }

const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'SMALL', 'MARK', 'SUB', 'SUP', 'BR', 'WBR', 'TIME', 'ABBR', 'CODE', 'KBD', 'Q', 'CITE', 'SPAN', 'FONT', 'BDI', 'DATA'])
const FEST = 'button,a[href],select,textarea,input,summary,[role="button"],[role="tab"],[role="link"],[role="switch"],[role="checkbox"],[role="menuitem"]'
const kurz = (t: string, n: number): string => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s }
const text = (e: Element): string => (e as HTMLElement).innerText ?? e.textContent ?? ''
const eigenerText = (e: Element): boolean => [...e.childNodes].some((c) => c.nodeType === 3 && !!c.nodeValue?.trim())

/** Das Element, das jemand meint, der hier hinzeigt: der ganze Knopf statt seines Symbols, der Absatz statt eines fetten Worts. */
export function gemeint(e: Element | null): Element | null {
  if (!e) return null
  const doc = e.ownerDocument
  const fest = e.closest(FEST)
  if (fest) return fest
  let x: Element = e
  const svg = x.closest('svg')
  if (svg) x = svg
  while (INLINE.has(x.tagName) && x.parentElement && x.parentElement !== doc.body && (eigenerText(x.parentElement) || INLINE.has(x.parentElement.tagName))) x = x.parentElement
  return x === doc.body || x === doc.documentElement ? null : x
}

const ART: [string, string][] = [
  ['h1,h2,h3,h4,h5,h6,[role="heading"]', 'Überschrift'], ['input[type="checkbox"],[role="checkbox"]', 'Häkchen'], ['[role="switch"]', 'Schalter'],
  ['input[type="radio"]', 'Auswahlpunkt'], ['input[type="range"]', 'Regler'], ['button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"]', 'Knopf'],
  ['[role="tab"]', 'Reiter'], ['a[href],[role="link"]', 'Link'], ['input,textarea', 'Eingabefeld'], ['select', 'Auswahlliste'], ['label', 'Beschriftung'],
  ['img,picture', 'Bild'], ['canvas', 'Zeichenfläche'], ['video', 'Video'], ['audio', 'Ton'], ['iframe', 'Eingebettete Seite'], ['nav,[role="navigation"]', 'Navigation'],
  ['header', 'Kopfbereich'], ['footer', 'Fußbereich'], ['main', 'Hauptbereich'], ['aside', 'Randspalte'], ['form', 'Formular'], ['table', 'Tabelle'], ['tr', 'Tabellenzeile'],
  ['td,th', 'Tabellenzelle'], ['ul,ol', 'Liste'], ['li', 'Listenpunkt'], ['p', 'Absatz'], ['blockquote', 'Zitat'], ['pre,code', 'Code'], ['figure', 'Abbildung'],
  ['figcaption', 'Bildunterschrift'], ['dialog', 'Fenster'], ['progress,meter', 'Balken'], ['hr', 'Trennlinie'], ['summary', 'Aufklapper'], ['details', 'Aufklappbereich'],
  ['article', 'Beitrag'], ['section', 'Abschnitt']
]
const BENANNT = new Set(['Knopf', 'Link', 'Reiter', 'Beschriftung', 'Schalter', 'Aufklapper'])

/** Verstaendlicher Name: „Überschrift“, „Knopf „Speichern““ - nie ein Selektor. */
export function nameVon(e: Element): string {
  let art = ART.find(([q]) => e.matches(q))?.[1] ?? ''
  if (!art && e.tagName.toLowerCase() === 'svg') { const b = e.getBoundingClientRect(); art = b.width <= 40 && b.height <= 40 ? 'Symbol' : 'Grafik' }
  if (!art) art = eigenerText(e) ? 'Text' : e.children.length ? 'Kasten' : 'Fläche'
  const label = e.getAttribute('aria-label') || e.getAttribute('alt') || e.getAttribute('title') || (art === 'Eingabefeld' ? e.getAttribute('placeholder') : '') || ''
  // „Stundenverlauf“ sagt mehr als „Kasten „Stundenverlauf““
  if (label.trim()) return /^(Kasten|Fläche|Text|Grafik|Abschnitt|Beitrag|Liste|Navigation)$/.test(art) ? kurz(label, 40) : `${art} „${kurz(label, 28)}“`
  const t = text(e).trim()
  // Eine Überschrift allein auf der Seite braucht keinen Zusatz, mehrere schon
  const mehrere = art === 'Überschrift' && e.ownerDocument.querySelectorAll(e.tagName).length > 1
  if (t && (BENANNT.has(art) || mehrere || (art === 'Text' && t.length <= 24))) return `${art} „${kurz(t, 28)}“`
  return art
}

const css = (s: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, (c) => `\\${c}`))
/** Von Werkzeugen erzeugte Namen (css-1x2y3, _btn_a8f3d) und Zustaende taugen nicht zum Wiederfinden. */
const stabil = (c: string): boolean => /^[a-zA-Z][\w-]*$/.test(c) && c.length < 40 && !/^(css|sc|jsx|svelte|jss|emotion)-/.test(c) && !/[_-][a-zA-Z0-9]*\d[a-zA-Z0-9]*$/.test(c) && !/^(is-|has-)?(active|hover|focus|selected|open|visible|hidden|loading|disabled)$/.test(c)

/** Kuerzester eindeutiger Selektor aus id, Klassen und Position. */
export function selektorVon(e: Element): string {
  const doc = e.ownerDocument
  const eindeutig = (s: string): boolean => { try { const l = doc.querySelectorAll(s); return l.length === 1 && l[0] === e } catch { return false } }
  const teile: string[] = []
  for (let x: Element | null = e; x && x !== doc.documentElement; x = x.parentElement) {
    const tag = x.tagName.toLowerCase()
    if (x.id && /^[a-zA-Z][\w-]*$/.test(x.id) && !/\d{3,}/.test(x.id) && doc.querySelectorAll(`#${css(x.id)}`).length === 1) {
      const s = [`#${css(x.id)}`, ...teile].join(' > ')
      if (eindeutig(s)) return s
    }
    const kl = [...x.classList].filter(stabil).slice(0, 2).map((c) => `.${css(c)}`).join('')
    let teil = tag + kl
    const p: Element | null = x.parentElement
    if (p) {
      const gleiche = [...p.children].filter((g) => g.matches(teil))
      if (gleiche.length > 1) teil = `${tag}${kl}:nth-of-type(${[...p.children].filter((g) => g.tagName === x!.tagName).indexOf(x) + 1})`
    }
    teile.unshift(teil)
    const s = teile.join(' > ')
    if (eindeutig(s)) return s
    if (teile.length > 12) break
  }
  return teile.join(' > ')
}

// ---- eingebettete Seiten ----
export const RAHMEN = ' >>> '
/** Seite in einem Rahmen, wenn sie zur selben Adresse gehoert; sonst null. */
function innen(e: Element | null): Document | null {
  if (e?.tagName !== 'IFRAME' && e?.tagName !== 'FRAME') return null
  try { const d = (e as HTMLIFrameElement).contentDocument; return d?.documentElement ? d : null } catch { return null }
}
/** Rahmen, in denen dieses Dokument steckt, von aussen nach innen; null = es haengt nicht mehr (Rahmen neu geladen). */
function rahmenUm(d: Document, oben: Document): Element[] | null {
  const out: Element[] = []
  for (let x = d; x !== oben;) {
    let r: Element | null = null
    try { r = x.defaultView?.frameElement ?? null } catch { return null }
    if (!r || out.length > 8) return null
    out.unshift(r)
    x = r.ownerDocument
  }
  return out
}
/** Wo der Inhalt eines Rahmens in dessen Umgebung beginnt, und sein Massstab (CSS-Verkleinerung). */
function fenster(r: Element): { x: number; y: number; f: number } {
  const b = r.getBoundingClientRect()
  const h = r as HTMLElement
  const f = h.offsetWidth ? b.width / h.offsetWidth || 1 : 1
  const st = r.ownerDocument.defaultView?.getComputedStyle(r)
  const p = (v: string | undefined): number => parseFloat(v ?? '') || 0
  return { x: b.left + (h.clientLeft + p(st?.paddingLeft)) * f, y: b.top + (h.clientTop + p(st?.paddingTop)) * f, f }
}
/** Element unter einem Punkt der obersten Seite, durch Rahmen hindurch, samt Punkt in seinem Dokument. */
function amPunkt(doc: Document, x: number, y: number): { e: Element | null; x: number; y: number } {
  let e = doc.elementFromPoint(x, y)
  for (let d = innen(e), n = 0; d && n < 8; d = innen(e), n++) {
    const w = fenster(e!)
    x = (x - w.x) / w.f; y = (y - w.y) / w.f
    const i = d.elementFromPoint(x, y)
    // leere Flaeche der eingebetteten Seite: gemeint ist der Rahmen selbst
    if (!i || i === d.documentElement || (i === d.body && !gemeint(i))) return { e, x, y }
    e = i
  }
  return { e, x, y }
}
/** Lage in der obersten Seite. */
function lageOben(b: Rechteck, d: Document, oben: Document): { r: Rechteck; f: number } | null {
  const um = rahmenUm(d, oben)
  if (!um) return null
  let r = b
  let f = 1
  for (const x of um.reverse()) { const w = fenster(x); r = { x: w.x + r.x * w.f, y: w.y + r.y * w.f, w: r.w * w.f, h: r.h * w.f }; f *= w.f }
  return { r, f }
}

const vonBox = (b: { left: number; top: number; width: number; height: number }): Rechteck => ({ x: b.left, y: b.top, w: b.width, h: b.height })
const plus = (r: Rechteck, dx: number, dy: number): Rechteck => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h })

const WICHTIG = ['font-size', 'font-weight', 'font-family', 'line-height', 'color', 'background-color', 'background-image', 'text-align', 'width', 'height', 'margin', 'padding', 'border', 'border-radius', 'box-shadow', 'display', 'flex-direction', 'justify-content', 'align-items', 'gap', 'grid-template-columns', 'position', 'opacity', 'transform']
const LEER = /^(none|normal|auto|static|start|0px|0px none .*|rgba\(0, 0, 0, 0\)|1|row)$/

/** HTML der Stelle ohne Skripte, eingebettete Daten und endlose Pfade. */
export function kurzesHtml(e: Element, max = 1500): string {
  const c = e.cloneNode(true) as Element
  c.querySelectorAll('script,style,noscript').forEach((x) => { x.textContent = '' })
  for (const x of [c, ...c.querySelectorAll('*')]) for (const a of [...x.attributes]) if (a.value.length > 120) x.setAttribute(a.name, `${a.value.slice(0, a.value.startsWith('data:') ? 24 : 80)}…`)
  const s = c.outerHTML.replace(/\n\s*\n+/g, '\n')
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/** Hoert auf Fragen und meldet Lagen. weltCode = Code in der Welt der Seite ausfuehren (Quellangaben der Rahmenwerke), wenn moeglich. */
export function starteZeiger(win: Window, sende: (m: Meldung) => void, weltCode?: (code: string) => Promise<unknown>): { frage: (f: Frage) => void; ende: () => void } {
  const doc = win.document
  let liste: { id: string; stelle: Stelle }[] = []
  let geplant = false
  let uhr: ReturnType<typeof setTimeout> | undefined
  let zuletzt = ''
  let schau: MutationObserver | null = null
  let groesse: ResizeObserver | null = null

  const stil = (e: Element): CSSStyleDeclaration => (e.ownerDocument.defaultView ?? win).getComputedStyle(e)
  const box = (e: Element): Rechteck | null => lageOben(vonBox(e.getBoundingClientRect()), e.ownerDocument, doc)?.r ?? null
  /** Selektor durch die Rahmen hindurch */
  const pfad = (e: Element): string => [...(rahmenUm(e.ownerDocument, doc) ?? []), e].map(selektorVon).join(RAHMEN)
  /** Dokument, in dem eine Stelle liegt; null = der Rahmen ist nicht (mehr) da */
  const ortVon = (s: Stelle): { d: Document; sel?: string } | null => {
    const teile = (s.sel ?? '').split(RAHMEN)
    let d = doc
    for (const t of teile.slice(0, -1)) {
      let i: Document | null = null
      try { i = innen(d.querySelector(t)) } catch { /* unbrauchbarer Selektor */ }
      if (!i) return null
      d = i
    }
    const sel = teile.at(-1)
    return { d, ...(sel ? { sel } : {}) }
  }
  const finde = (s: Stelle): Element | null => {
    if (!s.sel && !s.t) return null
    const o = ortVon(s)
    if (!o) return null
    let e: Element | null = null
    try { e = o.sel ? o.d.querySelector(o.sel) : null } catch { /* unbrauchbarer Selektor */ }
    if (e && (!s.tag || e.tagName === s.tag)) return e
    if (s.tag && s.t) for (const x of o.d.getElementsByTagName(s.tag)) if (kurz(text(x), 80) === s.t) return x
    return e
  }
  const textBreite = (e: Element): number | undefined => {
    if (stil(e).display !== 'block' || !e.textContent?.trim()) return undefined
    const g = e.ownerDocument.createRange()
    g.selectNodeContents(e)
    return (g.getBoundingClientRect().width * (lageOben({ x: 0, y: 0, w: 1, h: 1 }, e.ownerDocument, doc)?.f ?? 1)) || undefined
  }
  const lageVon = (s: Stelle): Lage => {
    const e = finde(s)
    const b = e && box(e)
    if (!e || !b) return { r: plus(s.doc, -win.scrollX, -win.scrollY), da: false }
    if (s.rel) return { r: { x: b.x + s.rel.x, y: b.y + s.rel.y, w: s.rel.w, h: s.rel.h }, da: true }
    if (!b.w && !b.h) return { r: { x: 0, y: 0, w: 0, h: 0 }, da: false } // ausgeblendet
    const tb = textBreite(e)
    return { r: b, da: true, ...(tb ? { tb } : {}) }
  }
  const melde = (): void => {
    geplant = false
    horche(liste.length > 0)
    const m: Meldung = { k: 'lage', vw: win.innerWidth, vh: win.innerHeight, sx: win.scrollX, sy: win.scrollY, marken: Object.fromEntries(liste.map((l) => [l.id, lageVon(l.stelle)])) }
    const s = JSON.stringify(m)
    if (s === zuletzt) return
    zuletzt = s
    sende(m)
  }
  const gleich = (): void => { if (!geplant && liste.length) { geplant = true; win.requestAnimationFrame(melde) } }
  // Aendert die Seite ihren Inhalt laufend, reicht ein Nachmessen je 150 ms
  const bald = (): void => { if (!uhr && liste.length) uhr = setTimeout(() => { uhr = undefined; melde() }, 150) }
  // Beobachtet werden die Seite und die Rahmen, in denen eine Stelle liegt; laedt ein Rahmen neu, kommt sein neues Dokument dazu
  let docs: Document[] = []
  const horche = (an: boolean): void => {
    const soll = an ? [...new Set([doc, ...liste.flatMap((l) => { const d = l.stelle.sel?.includes(RAHMEN) ? ortVon(l.stelle)?.d : null; return d ? [...(rahmenUm(d, doc) ?? []).map((r) => r.ownerDocument), d] : [] })])] : []
    if (soll.length === docs.length && soll.every((d) => docs.includes(d))) return
    schau?.disconnect(); groesse?.disconnect(); schau = groesse = null
    for (const d of docs) {
      d.removeEventListener('scroll', gleich, { capture: true })
      d.defaultView?.removeEventListener('resize', gleich)
      d.removeEventListener('load', bald, true)
      d.removeEventListener('transitionend', bald, true)
    }
    docs = soll
    if (!docs.length) return
    schau = new MutationObserver(bald)
    groesse = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(gleich)
    for (const d of docs) {
      schau.observe(d, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] })
      // nur die Seite selbst: ueber Rahmengrenzen hinweg meldet Chromium sonst einen (harmlosen) Fehler in der Konsole der Seite
      if (d === doc && d.documentElement) groesse?.observe(d.documentElement)
      d.addEventListener('scroll', gleich, { capture: true, passive: true })
      d.defaultView?.addEventListener('resize', gleich)
      d.addEventListener('load', bald, true)
      d.addEventListener('transitionend', bald, true)
    }
  }
  const treffer = (e: Element): Treffer | null => {
    const r = box(e)
    if (!r) return null
    const tb = textBreite(e)
    const t = kurz(text(e), 80)
    return { sel: pfad(e), n: nameVon(e), art: 'element', r, doc: plus(r, win.scrollX, win.scrollY), tag: e.tagName, ...(t ? { t } : {}), ...(tb ? { tb } : {}) }
  }
  /** Bereich: das kleinste Element, das ihn am besten deckt - die Notiz wandert dann mit ihm. */
  const bereich = (q: Rechteck): Treffer => {
    let best: Element | null = null
    let wert = 0
    for (let i = 1; i < 6; i++) for (let j = 1; j < 6; j++) {
      let e = gemeint(amPunkt(doc, q.x + (q.w * i) / 6, q.y + (q.h * j) / 6).e)
      for (let tiefe = 0; e && tiefe < 8 && e !== doc.body; tiefe++, e = e === e.ownerDocument.body ? e.ownerDocument.defaultView?.frameElement ?? null : e.parentElement) {
        if (e === e.ownerDocument.body) continue
        const b = box(e)
        if (!b) break
        const w = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x)
        const h = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y)
        if (w <= 0 || h <= 0) continue
        // gemeinsame Flaeche gemessen an beiden: ein riesiger Kasten zaehlt weniger als das passende Element
        const p = (w * h) / (b.w * b.h + q.w * q.h - w * h)
        if (p > wert) { wert = p; best = e }
      }
    }
    const grund = { art: 'bereich' as const, r: q, doc: plus(q, win.scrollX, win.scrollY) }
    const b = best && box(best)
    if (!best || !b) return { ...grund, n: 'Bereich' }
    const t = kurz(text(best), 80)
    return { ...grund, sel: pfad(best), n: `Bereich um ${nameVon(best)}`, rel: { x: q.x - b.x, y: q.y - b.y, w: q.w, h: q.h }, tag: best.tagName, ...(t ? { t } : {}) }
  }
  const auswahl = (d: Document = doc, tiefe = 0): Treffer | null => {
    const s = d.defaultView?.getSelection()
    const wort = s?.toString().trim()
    if (!s || s.isCollapsed || !wort || !s.rangeCount) {
      if (tiefe < 4) for (const f of [...d.querySelectorAll('iframe')].slice(0, 40)) { const i = innen(f); const t = i && auswahl(i, tiefe + 1); if (t) return t }
      return null
    }
    const g = s.getRangeAt(0)
    const e = gemeint(g.commonAncestorContainer.nodeType === 1 ? (g.commonAncestorContainer as Element) : g.commonAncestorContainer.parentElement)
    const r = lageOben(vonBox(g.getBoundingClientRect()), d, doc)?.r
    const b = e && box(e)
    if (!e || !b || !r?.w) return null
    return { art: 'text', sel: pfad(e), n: `Text „${kurz(wort, 40)}“`, r, doc: plus(r, win.scrollX, win.scrollY), rel: { x: r.x - b.x, y: r.y - b.y, w: r.w, h: r.h }, tag: e.tagName, t: kurz(text(e), 80) }
  }
  const info = async (s: Stelle): Promise<StelleInfo> => {
    const e = finde(s)
    if (!e) return {}
    const st = stil(e)
    const stile = Object.fromEntries(WICHTIG.map((k) => [k, st.getPropertyValue(k).trim()] as const).filter(([, v]) => v && !LEER.test(v) && !/^0px( 0px)*$/.test(v)).map(([k, v]) => [k, kurz(v, 80)]))
    const rahmen = e.ownerDocument === doc ? '' : e.ownerDocument.location?.href ?? ''
    const out: StelleInfo = { ...(rahmen && !rahmen.startsWith('about:') ? { rahmen: rahmen.slice(0, 1000) } : {}), text: kurz(text(e), 400), html: kurzesHtml(e), stile, ...(e.getAttribute('class') ? { klasse: kurz(e.getAttribute('class')!, 120) } : {}), ...(e.id ? { id: kurz(e.id, 80) } : {}) }
    const q = quelleAusAttribut(e) ?? (weltCode && s.sel ? await weltCode(`(${quelleInDerSeite.toString()})(${JSON.stringify(s.sel)})`).then(quellePruefen, () => undefined) : undefined)
    return q ? { ...out, quelle: q } : out
  }
  const frage = (f: Frage): void => {
    switch (f.k) {
      case 'treffer': { const e = gemeint(amPunkt(doc, f.x, f.y).e); sende({ k: 'antwort', nr: f.nr, treffer: e ? treffer(e) : null }); return }
      case 'bereich': sende({ k: 'antwort', nr: f.nr, treffer: bereich(f.r) }); return
      case 'auswahl': sende({ k: 'antwort', nr: f.nr, treffer: auswahl() }); return
      case 'info': void info(f.stelle).then((i) => sende({ k: 'antwort', nr: f.nr, info: i }), () => sende({ k: 'antwort', nr: f.nr, info: {} })); return
      case 'folge': liste = f.liste; zuletzt = ''; horche(liste.length > 0); melde(); return
      case 'rolle': {
        // das naechste rollbare Element unter der Maus, sonst die Seite selbst
        const wie = { left: f.dx, top: f.dy, behavior: 'instant' as ScrollBehavior }
        for (let e: Element | null = amPunkt(doc, f.x, f.y).e; e;) {
          const [d, v]: [Document, Window | null] = [e.ownerDocument, e.ownerDocument.defaultView]
          for (; e && e !== d.body && e !== d.documentElement; e = e.parentElement) {
            if (e.scrollHeight <= e.clientHeight + 1 || !/auto|scroll/.test(stil(e).overflowY)) continue
            const vor = e.scrollTop
            e.scrollBy(wie)
            if (e.scrollTop !== vor) return
          }
          if (d === doc || !v) break
          // eingebettete Seite: erst sie selbst, ist sie am Ende, die Seite darum
          const vor = v.scrollY
          v.scrollBy(wie)
          if (v.scrollY !== vor) return
          e = v.frameElement
        }
        win.scrollBy(wie); return
      }
      case 'zeige': finde(f.stelle)?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }) ?? win.scrollTo(0, Math.max(0, f.stelle.doc.y - win.innerHeight / 2)); melde(); return
      case 'hin': win.scrollTo(f.x, f.y); return
    }
  }
  return { frage, ende: () => { liste = []; clearTimeout(uhr); horche(false) } }
}

/** Quellangabe, die als Attribut im HTML steht (Vue-Inspektor, Astro, eigene Werkzeuge). */
export function quelleAusAttribut(e: Element): StelleInfo['quelle'] {
  const v = e.closest('[data-v-inspector]')?.getAttribute('data-v-inspector')
  const m = v ? /^(.+?):(\d+)(?::\d+)?$/.exec(v) : null
  if (m) return { datei: kurz(m[1]!, 300), zeile: Number(m[2]) }
  const a = e.closest('[data-astro-source-file]')
  if (a) return { datei: kurz(a.getAttribute('data-astro-source-file')!, 300), zeile: parseInt(a.getAttribute('data-astro-source-loc') ?? '', 10) || undefined }
  return undefined
}

/**
 * Laeuft in der Welt der Seite (nur lesend) und fragt React, Vue und Svelte nach der Quelldatei. Die Seite koennte hier luegen:
 * quellePruefen laesst nur kurze Texte und Zahlen durch, der Main-Prozess nur vorhandene Dateien des Projekts.
 * - React bis 18 nennt Datei und Zeile. Ab 19.1 steht nur die Stelle im ausgelieferten Skript da (gebaut), der Main-Prozess rechnet sie
 *   ueber dessen Zuordnung zurueck; 19.0 verraet nur den Namen des Bausteins.
 * - Vue nennt nur die Datei, zuerst die, in deren Vorlage die Stelle steht, danach die der aeusseren Bausteine (weitere).
 * - Svelte nennt beides, Svelte 4 zaehlt die Zeilen ab 0.
 */
export function quelleInDerSeite(sel: string): unknown {
  let doc: Document | null = document
  const teile = sel.split(' >>> ')
  for (const t of teile.slice(0, -1)) doc = (doc?.querySelector(t) as HTMLIFrameElement | null)?.contentDocument ?? null
  const start = doc?.querySelector(teile[teile.length - 1]!) ?? null
  for (let e = start as Element | null, n = 0; e && n < 12; e = e.parentElement, n++) {
    const x = e as unknown as Record<string, any>
    const nah = n > 0 ? { nah: true } : {}
    const sv = x['__svelte_meta']?.loc
    if (sv?.file) return { datei: String(sv.file), zeile: Number(sv.line) + (sv.char === undefined ? 0 : 1), ...nah }
    if (x['__vueParentComponent']) {
      const l: { f: string; n: string }[] = []
      const ctx = x['__vnode']?.ctx?.type // der Baustein, in dessen Vorlage die Stelle steht (auch bei einem slot)
      if (ctx?.__file && !/node_modules/.test(ctx.__file)) l.push({ f: String(ctx.__file), n: String(ctx.__name ?? '') })
      for (let c = x['__vueParentComponent'], m = 0; c && m < 20 && l.length < 6; c = c.parent, m++) if (c.type?.__file && !/node_modules/.test(c.type.__file) && !l.some((v) => v.f === c.type.__file)) l.push({ f: String(c.type.__file), n: String(c.type.__name ?? '') })
      if (l.length) return { datei: l[0]!.f, name: l[0]!.n, weitere: l.slice(1).map((v) => v.f), ...nah }
    }
    const key = Object.keys(x).find((k) => k.startsWith('__reactFiber$'))
    let name = ''
    for (let f = key ? x[key] : null, m = 0; f && m < 30; f = f.return, m++) {
      const w = m > 0 || n > 0 ? { nah: true } : {}
      if (f._debugSource?.fileName && !/node_modules/.test(f._debugSource.fileName)) return { datei: String(f._debugSource.fileName), zeile: Number(f._debugSource.lineNumber), ...w }
      for (const l of String(f._debugStack?.stack ?? '').split('\n').slice(1)) {
        const h = /((?:https?|webpack-internal|file):\/\/[^/]*\/[^\s?]+?\.[cm]?[jt]sx?)(?:\?[^\s:]*)?(?::(\d+):(\d+))?\)?$/.exec(l.trim())
        if (!h || /node_modules|\/@|\.vite\/|\/deps\//.test(h[1]!) || /^at (\S+\.)?(jsx|jsxs|jsxDEV|createElement|react_stack_bottom_frame) /.test(l.trim())) continue
        const datei = h[1]!.replace(/^[a-z-]+:\/\/[^/]*\//, '').replace(/^\([\w-]+\)\//, '').replace(/^(\.\/)+/, '')
        return { datei, ...(/^https?:/.test(h[1]!) && h[2] ? { gebaut: { url: h[1], zeile: Number(h[2]), spalte: Number(h[3]) } } : {}), ...w }
      }
      const t = f._debugOwner?.type?.displayName || f._debugOwner?.type?.name || f._debugOwner?.name
      if (!name && t) name = String(t)
    }
    if (name) return { datei: '', name, ...nah }
  }
  return null
}
export { quellePruefen }
