// Welle 89 (Schritt 14, Ablauf „oben ändern, dann weiter unten“): erfundener, aber wirklichkeitsnaher Quelltext (TypeScript, Python, CSS, HTML)
// und Änderungen, wie ein Modell sie macht (eine Zeile anpassen, Block anpassen, einfügen, löschen, Block neu schreiben).
// Ausschließlich frei erfundene Testdaten (Regel 5a); alles hängt nur am übergebenen Zufall, also jedes Mal dieselbe Reihe.
export type Sprache = 'ts' | 'py' | 'css' | 'html'
export const SPRACHEN: Sprache[] = ['ts', 'py', 'css', 'html']
export type Zufall = () => number

/** Fester Zufall (mulberry32). */
export const zufall = (seed: number): Zufall => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const n = (r: Zufall, max: number): number => Math.floor(r() * max)
const aus = <T>(r: Zufall, a: readonly T[]): T => a[n(r, a.length)]!

const STAMM = ['liste', 'eintrag', 'zaehler', 'summe', 'puffer', 'kunde', 'preis', 'menge', 'rabatt', 'datum', 'pfad', 'text', 'ergebnis', 'fehler', 'index', 'knoten', 'filter', 'grenze', 'status', 'quelle', 'ziel', 'farbe', 'breite', 'titel', 'zeile', 'wert', 'name', 'konto', 'beleg', 'lager']
const TAT = ['lade', 'pruefe', 'berechne', 'sortiere', 'speichere', 'zeige', 'sammle', 'teile', 'finde', 'zaehle', 'schreibe', 'hole', 'setze', 'melde']
const gross = (s: string): string => s[0]!.toUpperCase() + s.slice(1)

/** Namen einer Datei: ein kleiner Vorrat, damit dieselben Bezeichner (wie in echtem Code) an vielen Stellen stehen. */
class Namen {
  vars: string[]
  fns: string[]
  frisch = 0
  constructor(readonly r: Zufall, readonly sprache: Sprache) {
    const py = sprache === 'py'
    this.vars = Array.from({ length: 14 }, () => { const a = aus(r, STAMM); const b = aus(r, STAMM); return r() < 0.5 ? a : py ? `${a}_${b}` : a + gross(b) })
    this.fns = Array.from({ length: 12 }, () => { const a = aus(r, TAT); const b = aus(r, STAMM); return py ? `${a}_${b}` : a + gross(b) })
  }
  v(): string { return aus(this.r, this.vars) }
  f(): string { return aus(this.r, this.fns) }
  /** ein Name, den es in der Datei noch nicht gibt (das Modell führt Neues ein) */
  neu(): string { const a = aus(this.r, STAMM); return this.sprache === 'py' ? `${a}_neu${++this.frisch}` : this.sprache === 'css' || this.sprache === 'html' ? `${a}-neu${++this.frisch}` : `${a}Neu${++this.frisch}` }
}

const CSS_EIG: [string, string[]][] = [
  ['margin', ['0', '0 auto', '4px 8px', '12px', '1rem']], ['padding', ['0', '8px', '4px 12px', '1rem 2rem']], ['color', ['#333', '#fff', 'var(--akzent)', 'inherit']],
  ['background', ['#fafafa', 'transparent', 'var(--flaeche)', '#1e1e1e']], ['display', ['flex', 'block', 'grid', 'none', 'inline-block']], ['font-size', ['12px', '14px', '1rem', '1.25rem']],
  ['border', ['none', '1px solid #ccc', '2px solid var(--akzent)']], ['border-radius', ['4px', '8px', '50%']], ['gap', ['4px', '8px', '16px']], ['width', ['100%', '240px', 'auto']],
  ['height', ['100%', '32px', 'auto']], ['font-weight', ['400', '600', 'bold']], ['opacity', ['0.6', '0.85', '1']], ['line-height', ['1.2', '1.5']], ['align-items', ['center', 'flex-start']], ['overflow', ['hidden', 'auto']]
]
const HTML_WORT = ['Übersicht', 'Bestellung', 'Lager', 'Kunden', 'Bericht', 'Einstellungen', 'Hilfe', 'Speichern', 'Abbrechen', 'Weiter', 'Zurück', 'Suche', 'Menge', 'Preis']

/** Eine Anweisung (ein bis mehrere Zeilen) in der Sprache, eingerückt mit ein. tiefe begrenzt die Verschachtelung. */
function anweisung(r: Zufall, N: Namen, ein: string, tiefe = 0): string[] {
  const s = N.sprache
  const w = r()
  if (s === 'ts') {
    if (w < 0.3) return [`${ein}const ${N.v()} = ${N.f()}(${N.v()})`]
    if (w < 0.45) return [`${ein}${N.v()}.push(${N.v()})`]
    if (w < 0.55) return [`${ein}let ${N.v()} = ${n(r, 100)}`]
    if (w < 0.65) return [`${ein}${N.v()} += ${N.v()} * ${1 + n(r, 9)}`]
    if (w < 0.72) return [`${ein}return ${N.v()}`]
    if (w < 0.78) return [`${ein}// ${aus(r, TAT)} ${N.v()}`]
    if (tiefe >= 2) return [`${ein}${N.f()}(${N.v()}, ${N.v()})`]
    const kopf = w < 0.9 ? `if (${N.v()} ${aus(r, ['>', '<', '===', '!=='])} ${n(r, 50)}) {` : `for (const ${N.v()} of ${N.v()}) {`
    return [`${ein}${kopf}`, ...rumpf(r, N, ein + '  ', 1 + n(r, 3), tiefe + 1), `${ein}}`]
  }
  if (s === 'py') {
    if (w < 0.3) return [`${ein}${N.v()} = ${N.f()}(${N.v()})`]
    if (w < 0.45) return [`${ein}${N.v()}.append(${N.v()})`]
    if (w < 0.55) return [`${ein}${N.v()} = ${n(r, 100)}`]
    if (w < 0.65) return [`${ein}${N.v()} += ${N.v()} * ${1 + n(r, 9)}`]
    if (w < 0.72) return [`${ein}return ${N.v()}`]
    if (w < 0.78) return [`${ein}# ${aus(r, TAT)} ${N.v()}`]
    if (tiefe >= 2) return [`${ein}${N.f()}(${N.v()}, ${N.v()})`]
    const kopf = w < 0.9 ? `if ${N.v()} ${aus(r, ['>', '<', '==', '!='])} ${n(r, 50)}:` : `for ${N.v()} in ${N.v()}:`
    return [`${ein}${kopf}`, ...rumpf(r, N, ein + '    ', 1 + n(r, 3), tiefe + 1)]
  }
  if (s === 'css') {
    const [eig, werte] = aus(r, CSS_EIG)
    return [`${ein}${eig}: ${aus(r, werte)};`]
  }
  if (w < 0.35) return [`${ein}<li class="${N.v()}">${aus(r, HTML_WORT)}</li>`]
  if (w < 0.55) return [`${ein}<p class="${N.v()}">${aus(r, HTML_WORT)} ${aus(r, HTML_WORT)}</p>`]
  if (w < 0.7) return [`${ein}<a href="/${N.v()}">${aus(r, HTML_WORT)}</a>`]
  if (w < 0.8) return [`${ein}<input type="text" name="${N.v()}" />`]
  if (tiefe >= 3) return [`${ein}<span>${aus(r, HTML_WORT)}</span>`]
  const tag = aus(r, ['div', 'section', 'ul', 'form'])
  return [`${ein}<${tag} class="${N.v()}">`, ...rumpf(r, N, ein + '  ', 1 + n(r, 4), tiefe + 1), `${ein}</${tag}>`]
}
function rumpf(r: Zufall, N: Namen, ein: string, anzahl: number, tiefe: number): string[] {
  const out: string[] = []
  for (let i = 0; i < anzahl; i++) out.push(...anweisung(r, N, ein, tiefe))
  return out
}

/** Ein Block der obersten Ebene (Funktion, Klasse, Regel, Abschnitt). */
function block(r: Zufall, N: Namen): string[] {
  const s = N.sprache
  const w = r()
  if (s === 'ts') {
    if (w < 0.55) return [`${r() < 0.6 ? 'export ' : ''}function ${N.f()}(${N.v()}: ${aus(r, ['string', 'number', 'string[]'])}): ${aus(r, ['void', 'number', 'string'])} {`, ...rumpf(r, N, '  ', 2 + n(r, 6), 0), '}']
    if (w < 0.7) return [`export interface ${gross(N.v())} {`, ...Array.from({ length: 2 + n(r, 4) }, () => `  ${N.v()}: ${aus(r, ['string', 'number', 'boolean', 'string[]'])}`), '}']
    if (w < 0.8) return [`const ${N.v().toUpperCase()} = ${n(r, 500)}`]
    const methoden: string[] = []
    for (let i = 0, m = 2 + n(r, 3); i < m; i++) methoden.push(`  ${N.f()}(${N.v()}: number): void {`, ...rumpf(r, N, '    ', 1 + n(r, 4), 1), '  }', ...(i < m - 1 ? [''] : []))
    return [`export class ${gross(N.v())} {`, ...methoden, '}']
  }
  if (s === 'py') {
    if (w < 0.65) return [`def ${N.f()}(${N.v()}, ${N.v()}):`, ...rumpf(r, N, '    ', 2 + n(r, 6), 0)]
    if (w < 0.75) return [`${N.v().toUpperCase()} = ${n(r, 500)}`]
    const methoden: string[] = []
    for (let i = 0, m = 2 + n(r, 3); i < m; i++) methoden.push(`    def ${N.f()}(self, ${N.v()}):`, ...rumpf(r, N, '        ', 1 + n(r, 4), 1), ...(i < m - 1 ? [''] : []))
    return [`class ${gross(N.v())}:`, ...methoden]
  }
  if (s === 'css') {
    const wahl = (): string => aus(r, [`.${N.v()}`, `.${N.v()} > .${N.v()}`, `#${N.v()}`, `.${N.v()}:hover`, `button.${N.v()}`, 'body', 'h2'])
    if (w < 0.85) return [`${wahl()} {`, ...rumpf(r, N, '  ', 1 + n(r, 5), 0), '}']
    return [`@media (max-width: ${aus(r, [480, 720, 960])}px) {`, `  ${wahl()} {`, ...rumpf(r, N, '    ', 1 + n(r, 3), 0), '  }', `  ${wahl()} {`, ...rumpf(r, N, '    ', 1 + n(r, 3), 0), '  }', '}']
  }
  const tag = aus(r, ['section', 'div', 'nav', 'form', 'ul'])
  return [`    <${tag} id="${N.v()}">`, ...(r() < 0.5 ? [`      <h2>${aus(r, HTML_WORT)}</h2>`] : []), ...rumpf(r, N, '      ', 2 + n(r, 5), 1), `    </${tag}>`]
}

/** Eine erfundene Quelldatei. */
export function quelltext(r: Zufall, sprache: Sprache): { lines: string[]; namen: Namen } {
  const N = new Namen(r, sprache)
  const out: string[] = []
  const bloecke = 7 + n(r, 10)
  if (sprache === 'ts') out.push(...Array.from({ length: 2 + n(r, 4) }, () => `import { ${N.f()} } from './${aus(r, STAMM)}'`), '')
  if (sprache === 'py') out.push(...Array.from({ length: 2 + n(r, 3) }, () => `import ${aus(r, STAMM)}`), '', '')
  if (sprache === 'css') out.push(':root {', '  --akzent: #2a6;', '  --flaeche: #f4f4f4;', '}', '')
  if (sprache === 'html') out.push('<!doctype html>', '<html lang="de">', '  <head>', '    <meta charset="utf-8" />', `    <title>${aus(r, HTML_WORT)}</title>`, '  </head>', '  <body>')
  for (let i = 0; i < bloecke; i++) {
    out.push(...block(r, N))
    if (i < bloecke - 1 && sprache !== 'html') out.push(...(sprache === 'py' ? ['', ''] : ['']))
  }
  if (sprache === 'html') out.push('  </body>', '</html>')
  return { lines: out, namen: N }
}

export interface Aenderung { start: number; end: number; neu: string[]; art: 'zeile' | 'block' | 'einfuegen' | 'loeschen' | 'neu' }
const einzug = (l: string): string => /^[ \t]*/.exec(l)![0]
const hatWort = (l: string): boolean => /[A-Za-z]{3}/.test(l)
/** Bilanz der Klammern einer Zeilenfolge (für Löschungen: ein Modell löscht ganze Anweisungen, keine halben Blöcke). */
const bilanz = (ls: string[]): number => { let b = 0; for (const l of ls) for (const c of l) { if ('{(['.includes(c)) b++; else if ('})]'.includes(c)) b-- } return b }
const oeffnet = (l: string, s: Sprache): boolean => (s === 'py' ? l.trimEnd().endsWith(':') : s === 'html' ? /<(div|section|ul|form|nav|head|body|html)\b[^>]*>\s*$/.test(l) : l.trimEnd().endsWith('{'))

/** Eine Zeile so ändern, wie ein Modell es tut: Zahl ändern, Namen tauschen, etwas anhängen. */
function passeAn(r: Zufall, N: Namen, l: string): string {
  const w = r()
  const css = N.sprache === 'css' ? /^(\s*)([a-z-]+): (.*);$/.exec(l) : null
  if (css) {
    // CSS: meist ein anderer Wert, manchmal eine andere Eigenschaft oder eine ganz andere Angabe
    const [eig, werte] = aus(r, CSS_EIG)
    if (w < 0.6) return `${css[1]}${css[2]}: ${aus(r, CSS_EIG.find((x) => x[0] === css[2])?.[1] ?? ['0', 'auto', 'inherit'])};`
    return w < 0.85 ? `${css[1]}${eig}: ${css[3]};` : `${css[1]}${eig}: ${aus(r, werte)};`
  }
  const zahl = /\d+/.exec(l)
  if (zahl && w < 0.4) return l.slice(0, zahl.index) + String(Number(zahl[0]) + 1 + n(r, 20)) + l.slice(zahl.index + zahl[0].length)
  const worte = [...l.matchAll(/[A-Za-z_][A-Za-z0-9_]{3,}/g)].filter((m) => !['const', 'return', 'export', 'function', 'import', 'from', 'class', 'self', 'void', 'string', 'number'].includes(m[0]))
  if (worte.length && (w < 0.8 || N.sprache === 'css')) {
    const m = aus(r, worte)
    return l.slice(0, m.index!) + (r() < 0.5 ? N.neu() : N.v()) + l.slice(m.index! + m[0].length)
  }
  if (N.sprache === 'css') return l // Zeile mit Auswahl ohne Namen („body {“): bleibt
  if (N.sprache === 'html') return l.replace(/>([^<]*)</, `>${aus(r, HTML_WORT)}<`)
  return N.sprache === 'py' ? `${l}  # ${aus(r, TAT)}` : `${l} // ${aus(r, TAT)}`
}

/**
 * Eine Änderung, wie ein Modell sie macht, irgendwo in den Zeilen von..bis (1-basiert, Nummern von lines). null = dort ging nichts Sinnvolles.
 * Der Bereich liegt ganz in von..bis; Einfügen: end = start - 1.
 */
export function aenderung(r: Zufall, N: Namen, lines: string[], von: number, bis: number): Aenderung | null {
  const s = N.sprache
  if (bis - von < 3) return null
  const w = r()
  const irgendwo = (): number => von + n(r, bis - von + 1)
  for (let versuch = 0; versuch < 12; versuch++) {
    const a = irgendwo()
    const l = lines[a - 1]!
    if (w < 0.34) {
      // eine Zeile anpassen
      if (!hatWort(l)) continue
      const neu = passeAn(r, N, l)
      if (neu === l) continue
      return { start: a, end: a, neu: [neu], art: 'zeile' }
    }
    if (w < 0.6) {
      // zusammenhängende Zeilen: einige anpassen, vielleicht eine dazu oder eine weg
      let e = Math.min(bis, a + 1 + n(r, 7))
      while (e > a && !lines[e - 1]!.trim()) e-- // new_content verliert einen Zeilenumbruch am Ende: der Bereich endet nie auf einer Leerzeile
      const alt = lines.slice(a - 1, e)
      const neu = [...alt]
      let geaendert = 0
      for (let k = 0, m = 1 + n(r, 2); k < m; k++) {
        const i = n(r, neu.length)
        if (!hatWort(neu[i]!)) continue
        const x = passeAn(r, N, neu[i]!)
        if (x !== neu[i]) { neu[i] = x; geaendert++ }
      }
      const mitWort = neu.map((_, i) => i).filter((i) => hatWort(neu[i]!))
      if (r() < 0.35 && mitWort.length) {
        const i = aus(r, mitWort)
        const ein = oeffnet(neu[i]!, s) ? einzug(neu[i]!) + (s === 'py' ? '    ' : '  ') : einzug(neu[i]!) || einzug(alt.find(hatWort) ?? '')
        neu.splice(i + 1, 0, ...anweisung(r, N, ein, 3)); geaendert++
      } else if (r() < 0.25 && neu.length > 2) {
        const i = n(r, neu.length)
        if (hatWort(neu[i]!) && bilanz([neu[i]!]) === 0 && !oeffnet(neu[i]!, s) && !/^\s*<\//.test(neu[i]!)) { neu.splice(i, 1); geaendert++ }
      }
      if (!geaendert || !neu[neu.length - 1]!.trim()) continue
      return { start: a, end: e, neu, art: 'block' }
    }
    if (w < 0.78) {
      // neue Zeilen einfügen (nach Zeile a): im Rumpf mit dessen Einrückung, oder ein neuer Block zwischen zwei Blöcken
      const danach = lines[a] ?? ''
      if (!l.trim() && (!danach.trim() || !einzug(danach)) && s !== 'html') {
        // vor die Leerzeile a (hinter das Ende des Blocks davor)
        const b = block(r, N)
        return { start: a, end: a - 1, neu: s === 'py' ? ['', '', ...b] : ['', ...b], art: 'einfuegen' }
      }
      if (!l.trim()) continue
      const ein = oeffnet(l, s) ? einzug(l) + (s === 'py' ? '    ' : '  ') : einzug(l)
      if (!ein && s !== 'css') continue // oberste Ebene: dort stehen Blöcke, keine losen Anweisungen
      if (s === 'css' && !ein && !oeffnet(l, s)) continue
      // Ausrutscher (etwa jede 25. Einfügung): das Modell rückt eine Stufe zu weit oder zu wenig ein
      const stufe = s === 'py' ? '    ' : '  '
      const schief = r() < 0.04 ? (r() < 0.5 || ein.length < stufe.length ? ein + stufe : ein.slice(stufe.length)) : ein
      const neu: string[] = []
      for (let k = 0, m = 1 + n(r, 3); k < m; k++) neu.push(...anweisung(r, N, schief, 3))
      return { start: a + 1, end: a, neu, art: 'einfuegen' }
    }
    if (w < 0.88) {
      // ganze Anweisungen löschen
      const e = Math.min(bis, a + n(r, 3))
      const alt = lines.slice(a - 1, e)
      if (!alt.every((x) => x.trim()) || bilanz(alt) !== 0 || alt.some((x) => oeffnet(x, s)) || new Set(alt.map(einzug)).size > 1) continue
      if (s === 'html' && alt.some((x) => /^\s*<\//.test(x))) continue
      return { start: a, end: e, neu: [], art: 'loeschen' }
    }
    // Rumpf neu schreiben: gleich eingerückte Zeilen durch neue Anweisungen ersetzen
    const ein = einzug(l)
    if (!ein || !l.trim() || /^\s*([})\]]|<\/)/.test(l)) continue
    let e = a
    while (e < bis && e - a < 6 && lines[e]!.trim() && einzug(lines[e]!).length >= ein.length) e++
    while (e > a && einzug(lines[e - 1]!) !== ein) e--
    const alt = lines.slice(a - 1, e)
    if (bilanz(alt) !== 0 || (s === 'py' && oeffnet(alt[alt.length - 1]!, s))) continue
    if (s === 'html' && (alt.filter((x) => /<(div|section|ul|form|nav)\b/.test(x)).length !== alt.filter((x) => /<\/(div|section|ul|form|nav)>/.test(x)).length)) continue
    const neu: string[] = []
    for (let k = 0, m = 1 + n(r, 4); k < m; k++) neu.push(...anweisung(r, N, ein, 3))
    return { start: a, end: e, neu, art: 'neu' }
  }
  return null
}
