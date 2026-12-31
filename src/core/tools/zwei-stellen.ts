// Welle 89 (Schritt 14): Nach einer eigenen Aenderung haben sich Zeilen verschoben, das Modell nennt Nummern mit der Pruefsumme der alten Anzeige.
// Dann gibt es genau zwei moegliche Stellen: A = die Zeilen, die in der Anzeige so hiessen (gewandert), B = die Nummern, wie sie heute sind.
// Hier wird nach belegbaren Hinweisen entschieden - nur mit deutlichem Abstand, sonst null (dann fragt edit_file wie bisher einmal nach).
//   Inhalt:    new_content uebernimmt fast immer Zeilen der ersetzten Stelle woertlich oder leicht veraendert; an der falschen Stelle fehlen sie.
//   Umrandung: eine Aenderung laesst die Klammern im Gleichgewicht und passt in die Einrueckung ihrer Umgebung.
// Reine Rechnung auf den uebergebenen Zeilen, kein Zustand. Die Schwellen sind an einer erfundenen Zufallsreihe gemessen
// (test/w89-zeilen-ablauf.test.ts): keine falsch getroffene Stelle, solange das Modell eine der beiden Stellen meint.
export interface Bereich { start: number; end: number }

/** Mehr Vergleiche (Zeilen der Stelle x Zeilen von new_content) werden nicht angestellt - dann bleibt es bei der Nachfrage. */
const VERGLEICH_MAX = 60_000
/**
 * Gegenprobe: Der Wortvergleich zweier Zeilen kostet Woerter x Woerter. Woerter der beiden Stellen x Woerter von new_content ueber dieser Grenze
 * (eine Zeile mit zehntausenden Zeichen, etwa verdichtetes JS oder Daten) -> nicht vergleichen, es bleibt bei der Nachfrage. Gewoehnlicher
 * Quelltext liegt darunter (zweimal 90 Zeilen zu 6 Woertern gegen 90 Zeilen: 0,6 Millionen); an der Grenze dauert die Entscheidung rund 0,3 s.
 */
const WOERTER_MAX = 1_000_000
/** Zeilen, die nur schliessen oder leer sind („}“, „</div>“, „);“), stehen ueberall und sagen nichts ueber die Stelle. */
const sagtEtwas = (l: string): boolean => /[A-Za-z0-9]/.test(l.replace(/<\/[\w-]+>/g, ''))
const einzug = (l: string): number => /^[ \t]*/.exec(l)![0].length

const WORT = /[A-Za-z_$][\w$]*|\d+/g
/**
 * Aehnlichkeit zweier Zeilen (0..1): Anteil der gemeinsamen Woerter in gleicher Reihenfolge, nach Laenge gewichtet. Satzzeichen zaehlen nicht (sonst
 * saehen sich alle Zeilen gleicher Bauart wie „eigenschaft: wert;“ oder „<li class=…>“ aehnlich), und ein Wort ist ganz gleich oder gar nicht
 * („eintrag1“ und „eintrag2“ sind verschiedene Woerter - durchgezaehlte Nachbarn gelten nicht als dieselbe Zeile).
 */
export function zeilenNaehe(a: string, b: string): number {
  if (a.trim() === b.trim()) return 1
  const x = a.match(WORT) ?? []
  const y = b.match(WORT) ?? []
  if (!x.length || !y.length) return 0
  let vor = new Int32Array(y.length + 1) // Gegenprobe: 16 Bit liefen bei langen Zeilen ueber
  for (const wx of x) {
    const jetzt = new Int32Array(y.length + 1)
    for (let k = 1; k <= y.length; k++) jetzt[k] = wx === y[k - 1] ? vor[k - 1]! + wx.length : Math.max(vor[k]!, jetzt[k - 1]!)
    vor = jetzt
  }
  const laenge = (w: string[]): number => w.reduce((n, t) => n + t.length, 0)
  return (2 * vor[y.length]!) / (laenge(x) + laenge(y))
}

/**
 * Wie viel von new_content stammt aus den Zeilen der Stelle? Beste Zuordnung in gleicher Reihenfolge: woertlich gleiche Zeile (samt Einrueckung) = 1,
 * leicht veraenderte = ihre Naehe (erst ab nahMin), nichtssagende Zeilen (zaehltZeile sagt nein) = leer. nahMin > 1: nur woertlich gleiche zaehlen.
 * Gegenprobe: Zeilen von new_content in steht (sie stehen woertlich an einer der beiden Stellen) sind uebernommen, nicht „leicht veraendert“ - sie
 * zaehlen nur woertlich. Sonst gewann eine bloss aehnliche Zeile der anderen Stelle gegen die uebernommene, wenn diese mehrfach in der Datei steht
 * (und deshalb nicht als Beleg zaehlt): die fremde Stelle wurde ueberschrieben.
 */
function herkunft(alt: string[], neu: string[], zaehltZeile: (l: string) => boolean, nahMin: number, leer = 0, steht?: Set<string>): number {
  let vor = new Float64Array(neu.length + 1)
  for (const a of alt) {
    const jetzt = new Float64Array(neu.length + 1)
    const zaehlt = zaehltZeile(a)
    for (let j = 1; j <= neu.length; j++) {
      let w = 0
      const b = neu[j - 1]!
      if (!zaehlt) w = leer && a.trimEnd() === b.trimEnd() ? leer : 0
      else {
        if (a.trimEnd() === b.trimEnd()) w = 1
        else if (nahMin <= 1 && sagtEtwas(b) && !steht?.has(b.trimEnd())) { const n = zeilenNaehe(a, b); if (n >= nahMin) w = n }
      }
      jetzt[j] = Math.max(vor[j]!, jetzt[j - 1]!, vor[j - 1]! + w)
    }
    vor = jetzt
  }
  return vor[neu.length]!
}

/** Klammern einer Zeilenfolge: Ueberschuss je Art (rund, eckig, geschweift, HTML-Elemente). Grob gezaehlt - verglichen wird nur Gleiches mit Gleichem. */
function klammern(ls: string[]): string {
  const b = [0, 0, 0, 0]
  for (const l of ls) {
    for (let i = 0; i < l.length; i++) {
      const c = l.charCodeAt(i)
      if (c === 40) b[0]!++; else if (c === 41) b[0]!--
      else if (c === 91) b[1]!++; else if (c === 93) b[1]!--
      else if (c === 123) b[2]!++; else if (c === 125) b[2]!--
      else if (c === 60) {
        if (l.charCodeAt(i + 1) === 47) b[3]!--
        else if (/^<[A-Za-z][^<>]*[^/<>]>|^<[A-Za-z]>/.test(l.slice(i)) && !/^<(br|hr|img|input|meta|link|area|base|col|embed|source|track|wbr)\b/i.test(l.slice(i))) b[3]!++
      }
    }
  }
  return b.join(',')
}
const oeffnet = (l: string): boolean => /[{([:]\s*$/.test(l) || (/<[A-Za-z][^<>/]*>\s*$/.test(l) && !/<\/[\w-]+>\s*$/.test(l))
const schliesst = (l: string): boolean => /^\s*([})\]]|<\/)/.test(l)

/** Passt new_content in die Umrandung der Stelle? Ersetzen/Loeschen: gleiche Klammer-Bilanz. Einfuegen: Einrueckung zwischen den Nachbarzeilen. */
function passtHinein(lines: string[], s: Bereich, neu: string[]): boolean {
  if (s.end >= s.start) return klammern(lines.slice(s.start - 1, s.end)) === klammern(neu)
  const inhalt = neu.filter((l) => l.trim())
  if (!inhalt.length) return true
  if (klammern(neu) !== '0,0,0,0') return false
  const tief = Math.min(...inhalt.map(einzug))
  let i = s.start - 2
  while (i >= 0 && !lines[i]!.trim()) i--
  let j = s.start - 1
  while (j < lines.length && !lines[j]!.trim()) j++
  const davor = i >= 0 ? lines[i]! : null
  const danach = j < lines.length ? lines[j]! : null
  if (davor !== null && oeffnet(davor)) return tief > einzug(davor)
  if (danach !== null && schliesst(danach) && tief <= einzug(danach)) return false
  return tief <= (davor === null ? 0 : einzug(davor)) && tief >= (danach === null ? 0 : einzug(danach))
}

/** Ab dieser Naehe gilt eine Zeile als „leicht veraendert“ wiedererkannt. */
const NAH_MIN = 0.6
const tiefe = (ls: string[]): number => { const x = ls.filter(sagtEtwas); return x.length ? Math.min(...x.map(einzug)) : -1 }

/**
 * Rand: so viele Zeilen von new_content stehen woertlich am Anfang (vorn) und am Ende (hinten) der Stelle - ein Modell laesst die Zeilen um seine
 * Aenderung stehen, wie sie sind. gewicht: nichtssagende Zeilen zaehlen halb.
 */
function rand(alt: string[], neu: string[], zaehlt: (l: string) => boolean): { vorn: number; hinten: number; gewicht: number } {
  const max = Math.min(alt.length, neu.length)
  const gl = (x: string, y: string): boolean => x.trimEnd() === y.trimEnd()
  let vorn = 0
  while (vorn < max && gl(alt[vorn]!, neu[vorn]!)) vorn++
  let hinten = 0
  while (hinten < max - vorn && gl(alt[alt.length - 1 - hinten]!, neu[neu.length - 1 - hinten]!)) hinten++
  let gewicht = 0
  for (let i = 0; i < vorn; i++) gewicht += zaehlt(alt[i]!) ? 1 : 0.5
  for (let i = 0; i < hinten; i++) gewicht += zaehlt(alt[alt.length - 1 - i]!) ? 1 : 0.5
  return { vorn, hinten, gewicht }
}

/** sicher: deutlich belegt (dann wird dort geaendert). neigung: wohin die Hinweise zeigen, auch wenn sie zum Entscheiden nicht reichen. */
export interface Wahl { sicher: 'a' | 'b' | null; neigung: 'a' | 'b' | null }
const KEINE: Wahl = { sicher: null, neigung: null }
/** Gegenprobe: um so viele Zeilen nach oben und unten verschobene Bereiche werden mit der gewaehlten Stelle verglichen. */
const NACHBARN = 6

/**
 * Welche der beiden Stellen meint new_content? Jeder Hinweis ist eine Stimme: zur Form (Klammer-Bilanz, Einrueckung) und zum Inhalt (woertlich
 * uebernommene Zeilen, leicht veraenderte Zeilen, stehen gebliebener Rand). Entschieden wird nur ohne Gegenstimme, und nur wenn Form UND Inhalt
 * fuer dieselbe Stelle sprechen - oder der Inhalt fuer sich deutlich ist. Einfuegen, Loeschen und ganz neu Geschriebenes tragen keinen Inhalt der
 * Stelle in sich: dort bleibt es bei der Nachfrage (gemessen: mit der Form allein wurden falsche Stellen getroffen).
 */
export function waehleStelle(lines: string[], neu: string[], a: Bereich, b: Bereich): Wahl {
  const za = lines.slice(a.start - 1, a.end)
  const zb = lines.slice(b.start - 1, b.end)
  if ((za.length + zb.length) * neu.length * (NACHBARN + 1) > VERGLEICH_MAX) return KEINE
  const woerter = (ls: string[]): number => ls.reduce((n, l) => n + (l.match(WORT)?.length ?? 0), 0)
  if ((woerter(za) + woerter(zb)) * woerter(neu) > WOERTER_MAX) return KEINE
  const steht = new Set([...za, ...zb].map((l) => l.trimEnd()))
  // Als Beleg zaehlt eine Zeile der Datei nur, wenn sie etwas sagt UND in der Datei genau einmal steht - was mehrfach vorkommt („return null“,
  // „margin: 0;“), steht leicht auch an der anderen Stelle oder zufaellig in new_content
  const oft = new Map<string, number>()
  for (const l of lines) { const t = l.trim(); oft.set(t, (oft.get(t) ?? 0) + 1) }
  const zaehlt = (l: string): boolean => sagtEtwas(l) && oft.get(l.trim()) === 1
  const her = (alt: string[], nahMin: number, leer = 0): number => herkunft(alt, neu, zaehlt, nahMin, leer, steht)
  const informativ = (ls: string[]): number => ls.filter(zaehlt).length
  let form = 0
  let inhalt = 0
  let gegen = false
  const stimme = (v: number, art: 'form' | 'inhalt'): void => {
    if (!v) return
    const s = v > 0 ? 1 : -1
    if ((form && form !== s) || (inhalt && inhalt !== s)) gegen = true
    if (art === 'form') form = s
    else inhalt = s
  }
  let deutlich = false
  const pa = passtHinein(lines, a, neu)
  const pb = passtHinein(lines, b, neu)
  stimme(pa === pb ? 0 : pa ? 1 : -1, 'form')
  if (za.length && zb.length && neu.length) {
    const ta = tiefe(za); const tb = tiefe(zb); const tn = tiefe(neu)
    if (tn >= 0 && ta >= 0 && tb >= 0 && ta !== tb) stimme(ta === tn ? 1 : tb === tn ? -1 : 0, 'form')
    const wa = her(za, 2); const wb = her(zb, 2)
    const ha = her(za, NAH_MIN); const hb = her(zb, NAH_MIN)
    const ra = rand(za, neu, zaehlt); const rb = rand(zb, neu, zaehlt)
    const w = wa - wb
    const h = ha - hb
    const r = ra.gewicht - rb.gewicht
    // alles zusammen, nichtssagende Zeilen halb gezaehlt: der Rand zaehlt nur, wenn die Stelle new_content auch insgesamt besser erklaert
    const g = her(za, NAH_MIN, 0.5) - her(zb, NAH_MIN, 0.5)
    const randZaehlt = Math.abs(r) >= 1 && g * r > 0
    stimme(Math.abs(w) >= 1 ? w : 0, 'inhalt')
    stimme(Math.abs(h - w) >= NAH_MIN ? h - w : 0, 'inhalt')
    stimme(randZaehlt ? r : 0, 'inhalt')
    // deutlich (1): zwei woertlich uebernommene Zeilen Abstand
    if (Math.abs(w) >= 2) deutlich = true
    // deutlich (2): eine Zeile Abstand, und die Stelle bleibt zu zwei Dritteln erhalten (new_content ist ihre bearbeitete Fassung)
    const [hg, ig] = h > 0 ? [ha, informativ(za)] : [hb, informativ(zb)]
    if (Math.abs(h) >= 1 && ig >= 2 && hg * 3 >= ig * 2 && hg * 3 >= neu.filter(sagtEtwas).length * 2) deutlich = true
    // deutlich (3): der Rand steht an der einen Stelle (vorn und hinten, oder anderthalb Zeilen), an der anderen gar nicht
    const [rg, ro] = r > 0 ? [ra, rb] : [rb, ra]
    if (randZaehlt && ro.gewicht === 0 && (rg.gewicht >= 1.5 || (rg.vorn >= 1 && rg.hinten >= 1))) deutlich = true
  }
  if (gegen) return KEINE
  const wahl = form + inhalt > 0 ? 'a' : form + inhalt < 0 ? 'b' : null
  if (!wahl) return KEINE
  const dort = wahl === 'a' ? za : zb
  if (dort.length === neu.length && dort.every((l, i) => l === neu[i])) return KEINE // dort aenderte sich nichts: kein Beleg fuer diese Stelle
  // Gegenprobe: erklaert ein um wenige Zeilen verschobener Bereich new_content besser als die gewaehlte Stelle, dann passen die genannten Nummern
  // zu keiner der beiden Stellen (das Modell hat sich verrechnet) - nicht entscheiden
  if (dort.length && neu.length) {
    const s = wahl === 'a' ? a : b
    const hier = her(dort, NAH_MIN, 0.5)
    for (let d = -NACHBARN; d <= NACHBARN; d++) {
      if (d === 0 || s.start + d < 1 || s.end + d > lines.length) continue
      if (her(lines.slice(s.start - 1 + d, s.end + d), NAH_MIN, 0.5) > hier + 1e-9) return KEINE
    }
  }
  // Entschieden wird nur mit einem Hinweis aus dem Inhalt (die Form allein reicht nie), und nur wenn die gewaehlte Stelle am Anfang oder am Ende
  // zu new_content passt (erste oder letzte Zeile woertlich oder leicht veraendert) - sonst liegt der gemeinte Bereich vermutlich daneben
  const nah = (x: string, y: string): boolean => x.trimEnd() === y.trimEnd() || (sagtEtwas(x) && sagtEtwas(y) && zeilenNaehe(x, y) >= NAH_MIN)
  const randPasst = dort.length > 0 && neu.length > 0 && (nah(dort[0]!, neu[0]!) || nah(dort[dort.length - 1]!, neu[neu.length - 1]!))
  return { sicher: inhalt && randPasst && (form || deutlich) ? wahl : null, neigung: wahl }
}
