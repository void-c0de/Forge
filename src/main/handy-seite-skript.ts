// Kleine Skripte fuer die Webseite am Handy (handy-seite.ts). Sie laufen in einer eigenen Welt: Die Seite sieht sie nicht und kann sie nicht
// aendern. Was sie zurueckgeben, ist trotzdem fremder Inhalt und wird im Hauptprozess geprueft (feldAus).
import { getippt, SEITE_TEXT_MAX } from '../core/handy-seite'
import { richteEin } from '../preload/seite-welt'

/**
 * Was die Seite vorfindet, wie in der Vorschau am PC (preload/seite-welt.ts): Drucken wuerde am PC ein Fenster oeffnen, prompt() gibt es in Electron
 * nicht - hier haelt es an, bis die Antwort vom Handy da ist. Dazu die Auswahlen, die eine Seite selbst aufklappt: Statt eines Fensters am PC
 * bekommt das Feld den Zeiger, dann zeigt das Handy seine eigene.
 */
const WELT = `(${richteEin.toString()})(function forgeFrage(t, v) { t = t.slice(0, 2000); v = v.slice(0, 2000); let antwort = null; debugger; return antwort }, () => undefined)
for (const K of [HTMLInputElement, HTMLSelectElement]) { const auf = K.prototype.showPicker; K.prototype.showPicker = function showPicker() { if (this.type === 'file') return auf.call(this); this.focus({ preventScroll: true }) } }
{ const klick = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function click() { return /^(date|time|datetime-local|month|week|color)$/.test(this.type) ? this.focus({ preventScroll: true }) : klick.call(this) } }`

/** Einrichten: Beruehrung statt Maus, keine Rollbalken, helle oder dunkle Fassung wie am Handy, Dateiwahl und Fragen an uns statt an den PC. */
export const AN = (dunkel: boolean): [string, object?][] => [
  ['Page.enable'], ['DOM.enable'], ['Debugger.enable', { maxScriptsCacheSize: 0 }],
  ['Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 }], ['Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }],
  ['Emulation.setScrollbarsHidden', { hidden: true }], ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dunkel ? 'dark' : 'light' }] }],
  ['Page.setInterceptFileChooserDialog', { enabled: true }], ['Page.addScriptToEvaluateOnNewDocument', { source: WELT }]
]

/** Element mit dem Zeiger, auch in Bausteinen mit eigenem Schatten und in eingebetteten Seiten derselben Adresse; dx, dy = deren Lage. nr faengt irgendwo an: nach einem Seitenwechsel gilt keine alte Nummer mehr. */
const KOPF = `const G = globalThis.__forge ??= { nr: Math.floor(Math.random() * 1e9), feld: null, ziel: null }
const innen = (e) => { if (e.shadowRoot) return e.shadowRoot; if (e.tagName === 'IFRAME') { try { return e.contentDocument } catch { return null } } return null }
const AUSWAHL = /^(date|time|datetime-local|month|week|color)$/
const TEXT = /^(text|search|email|url|tel|password|number|)$/
const artVon = (e) => { if (!e || e.disabled || e.readOnly) return null; if (e.tagName === 'SELECT') return 'auswahl'; if (e.tagName === 'TEXTAREA') return 'zeilen'; if (e.tagName === 'INPUT') return AUSWAHL.test(e.type) ? e.type : TEXT.test(e.type) ? 'text' : null; return e.isContentEditable ? 'zeilen' : null }
const zeiger = () => { let e = document.activeElement, dx = 0, dy = 0; for (let i = 0; i < 12 && e; i++) { const w = innen(e), n = w && w.activeElement; if (!n || n === w.body && !n.isContentEditable) break; if (e.tagName === 'IFRAME') { const r = e.getBoundingClientRect(); dx += r.left + e.clientLeft; dy += r.top + e.clientTop } e = n } return { e, dx, dy } }
const taste = (e, t) => e.dispatchEvent(new KeyboardEvent(t, { key: 'Unidentified', keyCode: 229, bubbles: true, composed: true })) // wie die Tastatur von Android
const lies = (e) => 'value' in e ? e.value : e.innerText
const melde = (e, ...was) => { for (const w of was) e.dispatchEvent(new Event(w, { bubbles: true, composed: true })) }
`
const mit = (rumpf: string): string => `(() => { ${KOPF}${rumpf} })()`

const js = (o: unknown): string => JSON.stringify(o).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
/** Die Tat galt einem anderen Feld als dem, in dem der Zeiger jetzt steht. */
const fremd = (nr?: number): string => (nr === undefined ? 'false' : `G.feld !== e || G.nr !== ${nr}`)

/** Vor einer Taste: danach sagt G.taste Bescheid, wenn die Seite sie verarbeitet hat (sie springt dabei gern ins naechste Feld). */
export const HORCHE = mit(`const { e } = zeiger()
G.taste = new Promise((ok) => { setTimeout(ok, 250); for (const w of new Set([window, e ? e.ownerDocument.defaultView : window])) w.addEventListener('keyup', () => setTimeout(ok), { once: true, capture: true }) })
return true`)
export const GEHOERT = mit('return G.taste')

/** Welches Feld hat den Zeiger? false = keins. */
export const SCHAU = mit(`const { e, dy } = zeiger(), art = artVon(e)
if (!art) { G.feld = null; return false }
if (G.feld !== e) { G.feld = e; G.nr++ }
const r = e.getBoundingClientRect(), geheim = e.type === 'password'
const name = e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.getAttribute('placeholder') || ''
return { art, nr: G.nr, name: name.replace(/\\s+/g, ' ').trim().slice(0, 80), oben: r.top + dy, hoehe: r.height, geheim, wert: geheim ? '' : lies(e).slice(0, ${SEITE_TEXT_MAX}),
  tastatur: e.inputMode || (e.type === 'number' ? 'decimal' : e.type),
  ...(art === 'auswahl' ? { mehrere: e.multiple, punkte: [...e.options].slice(0, 1000).map((o) => ({ t: o.text, an: o.selected, aus: o.disabled })) } : {}) }`)

/** Liegt unter dem Finger eine Auswahlliste oder ein Datumsfeld? Dann nimmt die App ihre eigene Auswahl. Dazu: wie weit die Seite rollen kann und ihr Hintergrund. */
export const FINDE = (x: number, y: number): string => mit(`let e = document.elementFromPoint(${x}, ${y}), dx = 0, dy = 0
for (let i = 0; i < 12 && e; i++) { const w = innen(e); if (!w) break; if (e.tagName === 'IFRAME') { const r = e.getBoundingClientRect(); dx += r.left + e.clientLeft; dy += r.top + e.clientTop } const n = w.elementFromPoint(${x} - dx, ${y} - dy); if (!n || n === e) break; e = n }
const l = e && e.closest('select,input,label'), k = l && l.tagName === 'LABEL' ? l.control : l, art = artVon(k)
G.ziel = k && (art === 'auswahl' || AUSWAHL.test(art || '')) ? k : null
const r = document.scrollingElement || document.documentElement
const g = [document.body, document.documentElement].map((x) => x ? getComputedStyle(x).backgroundColor : '').find((c) => c && !/, 0\\)$|transparent/.test(c))
return [!!G.ziel, Math.max(0, r.scrollHeight - r.clientHeight), g || 'rgb(255, 255, 255)']`)
export const WAEHLE = mit(`if (G.ziel) G.ziel.focus({ preventScroll: true }); return true`)

/**
 * Feld auf diesen Inhalt bringen: Auswahlen direkt, Text so, dass die Seite echtes Tippen sieht - das Geaenderte wird markiert, danach fuegt
 * der Hauptprozess das Neue ein (neu) bzw. drueckt die Loeschtaste (weg). Steht der Zeiger nicht mehr im Feld nr, kommt nur dazu, was seit
 * vor getippt wurde (nachtragen in core/handy-seite.ts, hier noch einmal: das Skript kann nichts einbinden). ganz = nicht Zeichen fuer Zeichen.
 */
export const SCHREIBE = (wert: string, nr?: number, vor?: string): string => mit(`let neu = ${js(wert)}; const { e } = zeiger(), art = artVon(e), fremd = ${fremd(nr)}
if (!art || art === 'auswahl') return null
if (fremd) { const d = ${vor === undefined ? 'null' : js(getippt(vor, wert))}; if (!d || AUSWAHL.test(art)) return null; const da = lies(e); neu = (d.weg && da.endsWith(d.weg) ? da.slice(0, -d.weg.length) : da) + d.neu }
if (AUSWAHL.test(art)) { Object.getOwnPropertyDescriptor(e.ownerDocument.defaultView.HTMLInputElement.prototype, 'value').set.call(e, neu); melde(e, 'input', 'change'); return null }
const alt = lies(e)
if (alt === neu) return null
G.schreibt = e
let a = 0, b = 0
while (a < alt.length && a < neu.length && alt[a] === neu[a]) a++
while (b < alt.length - a && b < neu.length - a && alt[alt.length - 1 - b] === neu[neu.length - 1 - b]) b++
if (neu.length - b > a || !('value' in e)) taste(e, 'keydown')
if ('value' in e) { try { e.setSelectionRange(a, alt.length - b); return { neu: neu.slice(a, neu.length - b), weg: a < alt.length - b } } catch { e.select(); return { neu, weg: !!alt, ganz: true } } }
const s = e.getRootNode().getSelection ? e.getRootNode().getSelection() : e.ownerDocument.getSelection()
s.selectAllChildren(e)
if (a === alt.length && a) { s.collapseToEnd(); return { neu: neu.slice(a), weg: false } }
return { neu, weg: !!alt, ganz: true }`)
/** Vor dem naechsten Zeichen: Ist die Seite inzwischen in ein anderes Feld gesprungen, kommt es dort ans Ende. false = kein Schreibfeld mehr. */
export const WEITER = mit(`const { e } = zeiger(), art = artVon(e)
if (!art || art === 'auswahl' || AUSWAHL.test(art)) return false
if (G.schreibt !== e) { G.schreibt = e; if ('value' in e) { try { e.setSelectionRange(e.value.length, e.value.length) } catch { /* E-Mail und Zahl kennen keine Markierung */ } } else { const s = e.ownerDocument.getSelection(); s.selectAllChildren(e); s.collapseToEnd() } }
taste(e, 'keydown')
return true`)
/** Nach jedem Zeichen, wie an einem Handy: viele Seiten springen erst jetzt weiter. */
export const LOS = mit(`if (G.schreibt) taste(G.schreibt, 'keyup'); return true`)

/** Punkte einer Auswahlliste waehlen. */
export const SETZE = (i: readonly number[], nr?: number): string => mit(`const { e } = zeiger(), w = ${JSON.stringify(i)}
if (!e || e.tagName !== 'SELECT' || ${fremd(nr)}) return false
if (e.multiple) [...e.options].forEach((o, k) => { o.selected = w.includes(k) }); else if (w.length) e.selectedIndex = w[0]
melde(e, 'input', 'change')
return true`)

/** Zu einer Stelle rollen (Kennung aus einer Notiz, „Rahmen >>> Stelle darin“ wie in lib/zeiger.ts) und ihre Lage auf der Seite sagen. */
export const ZEIGE = (sel: string): string => mit(`const rahmen = [], teile = ${JSON.stringify(sel.split(' >>> '))}
let e = null
try { for (const [i, t] of teile.entries()) { e = (i ? e.contentDocument : document).querySelector(t); if (!e) return null; if (i < teile.length - 1) rahmen.push(e) } } catch { return null }
e.scrollIntoView({ block: 'center', behavior: 'instant' })
const r = e.getBoundingClientRect()
let x = r.left + scrollX, y = r.top + scrollY
for (const f of rahmen) { const q = f.getBoundingClientRect(); x += q.left + f.clientLeft; y += q.top + f.clientTop }
return [x, y, r.width, r.height]`)
