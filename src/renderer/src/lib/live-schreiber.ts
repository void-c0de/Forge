// Welle 74: schreibt laufenden Text in die Seite. Je Bild wird nur angefasst, was neu ist:
//   - gewoehnliche Buchstaben haengen sich an den letzten Textknoten (kein Parsen, kein Neuaufbau)
//   - kommt ein Formatzeichen oder ein Zeilenende, wird NUR der offene Block neu gelesen und mit dem Vorhandenen abgeglichen: was
//     gleich bleibt, bleibt als Knoten stehen (nichts flackert, eine Markierung mit der Maus ueberlebt)
//   - ist ein Block fertig (Absatz, Liste, Tabelle, Code), bekommt er einmal seine endgueltige Form und wird nie wieder angefasst
//   - offener Code haengt Zeilen an, ohne jemals neu gelesen zu werden
// Vom Wort, das gerade entsteht, ist der Rest schon unsichtbar gesetzt: es springt nicht in die naechste Zeile, wenn es waechst.
import { renderMarkdown, renderMarkdownLiveTail, fertigeBloecke, highlight } from './markdown'
import { encodeRaw, visibleControls } from './exact'

export interface Schreiber {
  /** Text bis zur Stelle bis zeigen (text = alles, was schon da ist). true = bitte gleich noch einmal, es ist noch etwas offen. */
  zeige(text: string, bis: number): boolean
  /** von vorn beginnen */
  leer(): void
}

/** Stelle, an der weitergeschrieben wird (Zeichen aus der Klasse „Satzzeichen", kommt in Texten nicht vor). */
const MARKE = '\u2038'
/** Zeichen, die das Aussehen des offenen Blocks aendern koennen - alles andere wird nur angehaengt. */
const FORMAT = /[*_`~[\]()<>!|\\#\n:&@/$^]/
/** Zeilenanfang, der noch alles werden kann (Aufzaehlung, Ueberschrift, Zaun, Tabelle, Linie …): kurz zurueckhalten statt flackern. */
const UNKLAR = /^[ \t]*(?:[-*+]|\d{1,9}[.)]?|#{1,6}|>|`{1,}[^\n`]*|~{1,}[^\n~]*|=+|[-_*]{2,}|[-*+][ \t]+\[[ xX]?\]?|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:[-*+]|\d{1,9}[.)]?|`{1,2}|#{1,6}))?[ \t]*$/
/** Trennzeile einer Tabelle: |---|:--:| */
const TRENNZEILE = /^[ \t]*\|[ \t:|-]*-[ \t:|-]*$/
const ZAUN = /^([ \t]{0,3})(`{3,}|~{3,})[^\n`]*\n/

/** Welche Formatierungen sind am Ende noch offen? Rueckgabe: schliessende Zeichen (innen zuerst). Nur der letzte Absatz bzw. Punkt. */
export function offeneZeichen(block: string): string {
  const absatz = block.slice(Math.max(block.lastIndexOf('\n\n') + 2, 0))
  const zeilen = absatz.split('\n')
  // Bei Listen, Ueberschriften und Tabellen gilt nur die letzte Zeile mit eigenem Anfang
  let ab = 0
  zeilen.forEach((z, i) => { if (/^[ \t]*(?:[-*+]|\d{1,9}[.)]|#{1,6}|>|\|)/.test(z)) ab = i })
  const s = zeilen.slice(ab).join('\n').replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/, '')
  const stapel: string[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\\') { i++; continue }
    if (c === '`') {
      let n = 1
      while (s[i + n] === '`') n++
      const zu = '`'.repeat(n)
      let j = i + n
      for (;;) { j = s.indexOf(zu, j); if (j < 0 || (s[j + n] !== '`' && s[j - 1] !== '`')) break; j++ }
      if (j < 0) { stapel.push(zu); break } // offener Code: danach zaehlt nichts mehr
      i = j + n - 1
      continue
    }
    if (c !== '*' && c !== '_' && c !== '~') continue
    let n = 1
    while (s[i + n] === c && n < 3) n++
    const vor = s[i - 1] ?? ' '
    const nach = s[i + n] ?? ' '
    if (c === '~' && n !== 2) { i += n - 1; continue }
    if (c === '_' && /\w/.test(vor) && /\w/.test(nach)) { i += n - 1; continue }
    const z = c.repeat(n)
    const auf = stapel.lastIndexOf(z)
    if (auf >= 0 && !/\s/.test(vor)) stapel.splice(auf)
    else if (!/\s/.test(nach) && !(/\w/.test(vor) && c !== '*')) stapel.push(z)
    i += n - 1
  }
  return stapel.reverse().join('')
}

/** Angefangene Zeichen am Ende weglassen, die gleich zu etwas anderem werden („**", „[Text](http…"). */
export function ohneAngefangenes(s: string): string {
  let t = s
  const link = /!?\[([^\]\n]{0,300})\]\([^)\n]{0,600}$/.exec(t)
  if (link && !imCode(t.slice(0, link.index))) t = t.slice(0, link.index) + link[1]
  else {
    const auf = /!?\[([^\]\n]{0,300})\]?$/.exec(t)
    if (auf && !imCode(t.slice(0, auf.index))) t = t.slice(0, auf.index) + auf[1]
  }
  return t.replace(/(?:\*{1,3}|~{1,2}|_{1,3}|`+|\\|&\w{0,8}|<[\w/!]{0,20}|:\w{0,20})$/, (m) => (/^[_:&]/.test(m) && /\w$/.test(t.slice(0, -m.length)) && m[0] !== '&' ? m : ''))
}
const imCode = (s: string): boolean => (s.slice(s.lastIndexOf('\n') + 1).match(/`/g)?.length ?? 0) % 2 === 1

/** Vorhandene Knoten an neue angleichen; gleiche bleiben stehen, wachsender Text wird nur verlaengert. Rueckgabe: Knoten mit der Marke. */
function gleiche(ziel: Node, neu: Node, abIndex = 0): Text | null {
  let marke: Text | null = null
  let i = abIndex
  for (let n = neu.firstChild; n; i++) {
    const next = n.nextSibling
    const alt = ziel.childNodes[i] as Node | undefined
    if (n.nodeType === 3) {
      let d = (n as Text).data
      const hat = d.includes(MARKE)
      if (hat) d = d.replace(MARKE, '')
      let t: Text
      if (alt?.nodeType === 3) {
        t = alt as Text
        if (t.data !== d) { if (d.startsWith(t.data)) t.appendData(d.slice(t.data.length)); else t.data = d }
      } else {
        t = document.createTextNode(d)
        if (alt) ziel.replaceChild(t, alt); else ziel.appendChild(t)
      }
      if (hat) marke = t
    } else if (alt && alt.nodeType === 1 && n.nodeType === 1 && (alt as Element).tagName === (n as Element).tagName) {
      attribute(alt as Element, n as Element)
      marke = gleiche(alt, n) ?? marke
    } else {
      const frei = finde(n)
      if (alt) ziel.replaceChild(n, alt); else ziel.appendChild(n)
      marke = frei ?? marke
    }
    n = next
  }
  while (ziel.childNodes.length > i) ziel.lastChild!.remove()
  return marke
}
function attribute(alt: Element, neu: Element): void {
  for (const a of [...neu.attributes]) { const v = a.value.includes(MARKE) ? a.value.replace(MARKE, '') : a.value; if (alt.getAttribute(a.name) !== v) alt.setAttribute(a.name, v) }
  if (alt.attributes.length > neu.attributes.length) for (const a of [...alt.attributes]) if (!neu.hasAttribute(a.name)) alt.removeAttribute(a.name)
}
/** Marke in einem neuen Knoten suchen und entfernen. */
function finde(n: Node): Text | null {
  if (n.nodeType === 3) {
    const t = n as Text
    if (!t.data.includes(MARKE)) return null
    t.data = t.data.replace(MARKE, '')
    return t
  }
  if (n.nodeType === 1) for (const a of [...(n as Element).attributes]) if (a.value.includes(MARKE)) a.value = a.value.replace(MARKE, '')
  for (let k = n.lastChild; k; k = k.previousSibling) { const f = finde(k); if (f) return f }
  return null
}
function ausHtml(html: string): DocumentFragment {
  const t = document.createElement('template')
  t.innerHTML = html
  return t.content
}

/** Schreibstelle: feiner Strich in der Signalfarbe und dahinter unsichtbar der Rest des Worts. */
class Stelle {
  private readonly strich = document.createElement('span')
  private readonly rest = document.createElement('span')
  constructor(private readonly mitStrich: boolean) {
    this.strich.className = 'cur'
    this.strich.setAttribute('aria-hidden', 'true')
    this.rest.className = 'cur-rest'
    this.rest.setAttribute('aria-hidden', 'true')
    this.rest.appendChild(document.createTextNode(''))
  }
  weg(): void { this.strich.remove(); this.rest.remove() }
  nach(t: Node | null, wortRest: string): void {
    if (!t?.parentNode) { this.weg(); return }
    if (this.mitStrich && this.strich.previousSibling !== t) t.parentNode.insertBefore(this.strich, t.nextSibling)
    const r = this.rest.firstChild as Text
    if (r.data !== wortRest) r.data = wortRest
    if (!wortRest) { if (this.rest.parentNode) this.rest.remove(); return }
    const nach = this.mitStrich ? this.strich : t
    if (this.rest.previousSibling !== nach) nach.parentNode!.insertBefore(this.rest, nach.nextSibling)
  }
}
/** Was vom gerade entstehenden Wort schon bekannt, aber noch nicht zu sehen ist. */
const wortRest = (text: string, bis: number): string => {
  if (bis <= 0 || bis >= text.length || /\s/.test(text[bis - 1]!)) return ''
  return /^[^\s`*_~[\]()|<>\\]{1,40}/.exec(text.slice(bis, bis + 40))?.[0] ?? ''
}

/** Offener Code-Block: Zeilen haengen sich an, Zeilennummern wachsen mit. Die laufenden Zeilen sind je ein eigener Kasten (der Browser ordnet
 *  und malt dann nur die eine Zeile neu, an der geschrieben wird), alle 20 Zeilen werden sie zu einem gefaerbten Stueck. */
class CodeBlock {
  readonly wurzel: HTMLElement
  private readonly nummern: Text
  private readonly code: HTMLElement
  private stueck: HTMLElement
  schreib: Text
  private zeilen = 1
  private inStueck = 0
  private stueckAb = 0
  text = ''
  constructor(private readonly sprache: string) {
    const d = document.createElement('div')
    d.className = `code-block${sprache ? ' mit-sprache' : ''}`
    if (sprache) { const l = d.appendChild(document.createElement('span')); l.className = 'code-lang'; l.textContent = sprache }
    const b = d.appendChild(document.createElement('button'))
    b.type = 'button'
    b.className = 'code-copy'
    b.title = 'Code kopieren (ohne Zeilennummern)'
    b.setAttribute('aria-label', 'Code kopieren')
    b.textContent = 'Kopieren'
    const pre = d.appendChild(document.createElement('pre'))
    const g = document.createElement('span')
    g.className = 'code-ln'
    g.setAttribute('aria-hidden', 'true')
    this.nummern = g.appendChild(document.createTextNode('1'))
    this.code = document.createElement('code')
    this.code.className = 'hljs'
    pre.append(g, this.code)
    g.hidden = true
    this.wurzel = d
    this.stueck = this.neuesStueck()
    this.schreib = this.neueZeile()
    // „Kopieren" nimmt den bisherigen Stand (Klick-Behandlung liest data-raw)
    b.addEventListener('pointerdown', () => { d.dataset.raw = encodeRaw(this.text) })
  }
  private neuesStueck(): HTMLElement {
    const s = this.code.appendChild(document.createElement('span'))
    s.className = 'code-stueck'
    return s
  }
  private neueZeile(): Text {
    const z = this.stueck.appendChild(document.createElement('span'))
    z.className = 'code-stueck'
    return z.appendChild(document.createTextNode(''))
  }
  dazu(t: string): void {
    const vorher = this.text.length
    this.text += t
    let p = 0
    while (p < t.length) {
      const nl = t.indexOf('\n', p)
      const bis = nl < 0 ? t.length : nl + 1
      this.schreib.appendData(visibleControls(t.slice(p, bis)))
      p = bis
      if (nl < 0) break
      this.zeilen++
      if (++this.inStueck >= 20) this.faerben(vorher + bis)
      else this.schreib = this.neueZeile()
    }
    const n = this.text.endsWith('\n') ? this.zeilen - 1 : this.zeilen
    if (n >= 2) {
      const g = this.nummern.parentElement!
      if (g.hidden) { g.hidden = false; this.wurzel.classList.add('numbered') }
      let hat = this.nummern.data.length ? this.letzteNummer : 0
      if (hat < n) { let s = ''; while (hat < n) s += `\n${++hat}`; this.nummern.appendData(s); this.letzteNummer = n }
    }
  }
  private letzteNummer = 1
  /** Ein Stueck ist voll: einmal einfaerben (nur dieses), danach bleibt es stehen. Der fertige Block wird am Ende im Ganzen gelesen. */
  private faerben(bis: number): void {
    const quelle = visibleControls(this.text.slice(this.stueckAb, bis))
    const html = this.sprache ? highlight(quelle, this.sprache) : ''
    if (html.includes('<')) this.stueck.innerHTML = html
    else this.stueck.textContent = quelle
    this.stueckAb = bis
    this.stueck = this.neuesStueck()
    this.schreib = this.neueZeile()
    this.inStueck = 0
  }
}

/** Antwort des Modells (Markdown). wurzel = leeres Element, das nur dieser Schreiber fuellt. */
export class MarkdownSchreiber implements Schreiber {
  private ab = 0 // hier beginnt der offene Block (Stelle im Text)
  private festeKnoten = 0
  private bis = 0
  private cursor: Text | null = null
  private code: { block: CodeBlock; ab: number; zu: RegExp } | null = null
  private readonly stelle: Stelle
  private zeilenAnfang = 0
  private versteckt = false // im offenen Block fehlt gerade ein angefangenes Zeichen: nicht einfach anhaengen
  private pauseBis = 0 // grosser offener Block (lange Liste/Tabelle): seltener neu lesen, damit es leicht bleibt
  constructor(private readonly wurzel: HTMLElement, mitStrich = true) { this.stelle = new Stelle(mitStrich) }

  leer(): void {
    this.wurzel.textContent = ''
    this.ab = this.festeKnoten = this.bis = this.zeilenAnfang = 0
    this.cursor = null
    this.code = null
    this.versteckt = false
    this.pauseBis = 0
  }

  zeige(text: string, ende: number): boolean {
    if (ende < this.bis) this.leer()
    let bis = ende
    for (let runde = 0; runde < 200; runde++) { // mehrere Bloecke in einem Schwung (Oeffnen eines laufenden Chats)
      if (this.code) { if (this.codeWeiter(text, bis)) continue; break }
      const halt = this.halteZurueck(text, bis)
      if (halt <= this.bis) { if (halt < bis) this.stelle.nach(this.cursor, ''); return false }
      const zaun = this.zaunAb(text, halt)
      if (zaun !== null) { this.oeffneCode(text, zaun); continue }
      bis = halt
      if (!this.textWeiter(text, bis)) return true
      break
    }
    this.stelle.nach(this.code ? this.code.block.schreib : this.cursor, wortRest(text, this.bis))
    return false
  }

  /** Ist die letzte, unfertige Zeile noch nicht zu deuten? Dann nur bis davor zeigen. */
  private halteZurueck(text: string, bis: number): number {
    const nl = text.lastIndexOf('\n', bis - 1)
    const start = Math.max(nl + 1, this.ab)
    const zeile = text.slice(start, bis)
    const davor = (): number => { let h = start; while (h > this.ab && text[h - 1] === '\n') h--; return h > this.ab ? this.halteZurueck(text, h) : h }
    if (UNKLAR.test(zeile)) return davor()
    // Tabelle: Kopfzeile erst zeigen, wenn die Trennzeile darunter fertig ist
    if (/^[ \t]*\|/.test(zeile)) {
      const vor = text.slice(this.ab, start).split('\n')
      if (!vor.some((z) => TRENNZEILE.test(z))) return davor()
    } else if (nl >= this.ab && /^[ \t]*\|/.test(text.slice(text.lastIndexOf('\n', nl - 1) + 1, nl)) && /^[ \t|:-]*$/.test(zeile)) return davor()
    return bis
  }

  /** Beginnt im offenen Teil (am Zeilenanfang) ein Code-Zaun, dessen erste Zeile fertig ist? Rueckgabe: Stelle. */
  private zaunAb(text: string, bis: number): number | null {
    let p = Math.max(this.ab, this.zeilenAnfang)
    while (p < bis) {
      if (ZAUN.test(text.slice(p, Math.min(bis, p + 200)))) return p
      const nl = text.indexOf('\n', p)
      if (nl < 0 || nl >= bis) { this.zeilenAnfang = p; return null }
      p = nl + 1
    }
    this.zeilenAnfang = p
    return null
  }

  private oeffneCode(text: string, ab: number): void {
    // Text davor ist damit fertig. Zaeune in Listenpunkten (eingerueckt um mehr als 3 Zeichen) liest der Abgleich mit.
    this.festigen(text.slice(this.ab, ab), ab)
    const m = ZAUN.exec(text.slice(ab, ab + 400)) ?? ZAUN.exec(text.slice(ab))!
    const sprache = m[0].trim().replace(/^[`~]+/, '').trim().split(/\s+/)[0] ?? ''
    const block = new CodeBlock(sprache)
    this.wurzel.appendChild(block.wurzel)
    this.bis = ab + m[0].length
    this.code = { block, ab: this.bis, zu: new RegExp(`^[ \\t]{0,3}${m[2]![0]!}{${m[2]!.length},}[ \\t]*$`) }
    this.cursor = null
  }

  /** true = der Block ist zu Ende, danach geht es mit Text weiter. */
  private codeWeiter(text: string, bis: number): boolean {
    const c = this.code!
    while (this.bis < bis) {
      const zAnf = text.lastIndexOf('\n', this.bis - 1) + 1
      const nl = text.indexOf('\n', this.bis)
      const zEnde = nl < 0 || nl >= bis ? bis : nl
      const zeile = text.slice(zAnf, zEnde)
      if (/^[ \t]{0,3}[`~]/.test(zeile)) {
        if (nl >= 0 && nl < bis) {
          if (c.zu.test(zeile)) { this.festigen(text.slice(this.ab, nl + 1), nl + 1); this.code = null; return true }
        } else if (/^[ \t]{0,3}[`~]+[ \t]*$/.test(zeile)) return false // koennte das Ende sein: abwarten
      } else if (nl < 0 || nl >= bis) { if (/^[ \t]{0,3}$/.test(zeile) && zeile) return false }
      const neu = text.slice(this.bis, nl >= 0 && nl < bis ? nl + 1 : bis)
      c.block.dazu(neu)
      this.bis += neu.length
    }
    return false
  }

  private textWeiter(text: string, bis: number): boolean {
    if (bis <= this.bis) return true
    const neu = text.slice(this.bis, bis)
    if (this.cursor && !this.versteckt && !FORMAT.test(neu)) {
      this.cursor.appendData(neu)
      this.bis = bis
      return true
    }
    const t0 = performance.now()
    if (t0 < this.pauseBis) return false
    this.bis = bis
    // Fertige Bloecke abtrennen (nur an Zeilenenden noetig)
    if (neu.includes('\n')) {
      const offen = text.slice(this.ab, bis)
      const n = fertigeBloecke(offen)
      if (n > 0) { this.festigen(offen.slice(0, n), this.ab + n); this.bis = bis }
    }
    const roh = text.slice(this.ab, bis)
    if (!roh.trim()) return true
    const s = ohneAngefangenes(roh)
    this.versteckt = s.length !== roh.length
    // Direkt nach der Trennzeile einer Tabelle ist noch keine Schreibstelle da (sie wuerde die Tabelle zerstoeren)
    const trenn = TRENNZEILE.test(s.slice(s.lastIndexOf('\n') + 1))
    const html = renderMarkdownLiveTail(trenn ? s : s + MARKE + offeneZeichen(s))
    this.stelle.weg()
    this.cursor = gleiche(this.wurzel, ausHtml(html), this.festeKnoten)
    const kosten = performance.now() - t0
    this.pauseBis = kosten > 3 && roh.length > 2000 ? t0 + kosten * 8 : 0
    return true
  }

  /** Dieser Quelltext ist fertig: endgueltige Form (Pfade anklickbar, Code gefaerbt), danach nie wieder angefasst. */
  private festigen(quelle: string, ab: number): void {
    this.stelle.weg()
    gleiche(this.wurzel, ausHtml(quelle.trim() ? renderMarkdown(quelle) : ''), this.festeKnoten)
    this.festeKnoten = this.wurzel.childNodes.length
    this.ab = this.bis = ab
    this.zeilenAnfang = Math.max(this.zeilenAnfang, ab)
    this.cursor = null
  }
}

/** Unformatierter Text (Gedanken, Ausgaben, Code beim Schreiben): nur anhaengen, in Stuecken zu hoechstens 40 Zeilen. Von sehr langen Texten
 *  (Ausgabe eines Befehls) bleiben die letzten STUECKE_MAX Stuecke in der Seite. */
const STUECKE_MAX = 25
export class KlarSchreiber implements Schreiber {
  private bis = 0
  private ziel: Text | null = null
  private zeilen = 0
  private readonly stelle: Stelle
  constructor(private readonly wurzel: HTMLElement, mitStrich = false) { this.stelle = new Stelle(mitStrich) }
  leer(): void { this.wurzel.textContent = ''; this.bis = 0; this.ziel = null; this.zeilen = 0 }
  zeige(text: string, bis: number): boolean {
    // Zeilenende erst zeigen, wenn danach etwas kommt (sonst stuende der Schreibstrich auf einer leeren Zeile)
    while (bis > 0 && text[bis - 1] === '\n') bis--
    if (bis < this.bis) this.leer()
    let p = this.bis
    while (p < bis) {
      if (!this.ziel) {
        this.ziel = this.wurzel.appendChild(document.createElement('div')).appendChild(document.createTextNode(''))
        if (this.wurzel.childElementCount > STUECKE_MAX) this.wurzel.firstElementChild!.remove()
      }
      // An Zeilenenden teilen: das \n selbst faellt weg, der neue Block bricht um
      const nl = text.indexOf('\n', p)
      const ende = nl < 0 || nl >= bis ? bis : nl
      if (this.zeilen >= 40 && nl >= 0 && nl < bis) {
        if (ende > p) this.ziel.appendData(visibleControls(text.slice(p, ende)))
        this.stelle.weg()
        this.ziel = null
        this.zeilen = 0
        p = nl + 1
        continue
      }
      const mit = nl >= 0 && nl < bis ? nl + 1 : bis
      this.ziel.appendData(visibleControls(text.slice(p, mit)))
      if (mit > ende) this.zeilen++
      p = mit
    }
    this.bis = bis
    this.stelle.nach(this.ziel, wortRest(text, bis))
    return false
  }
}
