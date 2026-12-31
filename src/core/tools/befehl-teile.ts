// Welle 74: Einen Shell-Befehl in seine Teile zerlegen (a && b | c > datei) und verpackte Befehle auspacken (bash -c "…", cmd /c …,
// powershell -Command …). Grob genug, um zu sehen, WOHIN ein Befehl greift - keine vollstaendige Shell. Nur fuer nur-lesen.ts. Rein.

/** sh = bash & Co., ps = PowerShell (Rueckstrich ist ein Pfadtrenner, ` maskiert), cmd = Eingabeaufforderung (nur " klammert, ^ maskiert). */
export type Sprache = 'sh' | 'ps' | 'cmd'
export interface Wort { text: string; /** Stelle im Rohtext des Teils */ ab: number }
export interface Teil {
  worte: Wort[]
  /** Ziele von > >> &> 2> */
  ziele: string[]
  /** Rohtext; Klammern mit eigenem Befehl stehen darin als Leerzeichen (sie sind ein eigener Teil). */
  roh: string
  /** Text eines <<EOF, den dieser Teil liest. */
  text?: string
  /** Bekommt die Ausgabe des Teils davor (a | b). */
  nachRohr: boolean
  /** Eigener Befehl in Klammern: ( … ), $( … ), { … }. Dann ist der Rest leer. */
  innen?: string
}

/** Schliessende Klammer zu text[i] (Anfuehrungszeichen beachtet); -1 = keine. */
function gegenstueck(text: string, i: number, sprache: Sprache): number {
  const auf = text[i]!, zu = auf === '(' ? ')' : '}'
  let n = 0, q = ''
  for (let k = i; k < text.length; k++) {
    const c = text[k]!
    if (q) { if (c === q) q = ''; continue }
    if (c === '"' || (c === "'" && sprache !== 'cmd')) q = c
    else if (c === auf) n++
    else if (c === zu && --n === 0) return k
  }
  return -1
}

export function zerlege(cmd: string, sprache: Sprache, win: boolean): Teil[] {
  const out: Teil[] = []
  const innen: Teil[] = []
  const leer: [number, number][] = []
  const hier: { marke: string; t: Teil }[] = [] // <<EOF, dessen Text nach dem Zeilenende kommt
  let t: Teil = { worte: [], ziele: [], roh: '', nachRohr: false }
  let anfang = 0, wort = '', ab = -1, ziel: 'aus' | 'ein' | null = null, q = ''
  const wortEnde = (): void => {
    if (ab < 0) return
    if (ziel === 'aus') t.ziele.push(wort)
    else if (!ziel) t.worte.push({ text: wort, ab: ab - anfang })
    ziel = null; wort = ''; ab = -1
  }
  const teilEnde = (bis: number, weiter: number, rohr = false): void => {
    wortEnde()
    ziel = null
    t.roh = cmd.slice(anfang, bis)
    for (const [a, b] of leer.splice(0)) t.roh = t.roh.slice(0, a - anfang) + ' '.repeat(b - a) + t.roh.slice(b - anfang)
    if (t.worte.length || t.ziele.length) out.push(t)
    out.push(...innen.splice(0))
    t = { worte: [], ziele: [], roh: '', nachRohr: rohr }
    anfang = weiter
  }
  const zeichen = (c: string, i: number): void => { if (ab < 0) ab = i; wort += c }
  const eigen = (i: number, e: number): void => {
    innen.push({ worte: [], ziele: [], roh: cmd.slice(i, e + 1), nachRohr: false, innen: cmd.slice(i + 1, e) })
    if (!(sprache === 'ps' && cmd[e + 1] === '.')) leer.push([i, e + 1]) // (gci ..\\ds).Delete(): bleibt auch aussen genannt
  }
  /** Klammer als eigenen Befehl vormerken; liefert die Stelle der schliessenden oder -1. */
  const klammer = (i: number): number => {
    const e = gegenstueck(cmd, i, sprache)
    if (e > i + 1) eigen(i, e)
    return e
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!, n = cmd[i + 1]
    if (q) {
      if (c === q) { q = ''; continue }
      if (q === '"' && c === '$' && n === '(' && sprache !== 'cmd') { const e = klammer(i + 1); if (e > 0) { zeichen('$', i); i = e; continue } }
      if (q === '"' && c === '\\' && n === '"' && !win) { zeichen('"', i++); continue }
      zeichen(c, i)
      continue
    }
    if (c === '"' || (c === "'" && sprache !== 'cmd' && cmd.indexOf("'", i + 1) > 0)) { q = c; if (ab < 0) ab = i; continue }
    if ((c === '\\' && !win) || (c === '^' && sprache === 'cmd') || (c === '`' && sprache === 'ps')) { if (n !== undefined && n !== '\n') zeichen(n, i); i++; continue }
    if (c === '`' && sprache === 'sh') { const e = cmd.indexOf('`', i + 1); if (e > i) { eigen(i, e); zeichen('$', i); i = e; continue } }
    if (c === '\n') {
      const texte = hier.splice(0)
      teilEnde(i, i + 1)
      for (const h of texte) { // Text eines <<EOF gehoert zu dem Teil, der ihn liest
        const ende = new RegExp(`^[\\t ]*${h.marke.replace(/[^\w]/g, '\\$&')}[\\t ]*$`, 'm').exec(cmd.slice(i + 1))
        const bis = ende ? i + 1 + ende.index : cmd.length
        h.t.text = (h.t.text ?? '') + cmd.slice(i + 1, bis)
        i = ende ? bis + ende[0].length : cmd.length
        anfang = i + 1
      }
      continue
    }
    if (/\s/.test(c)) { wortEnde(); continue }
    if (c === '<' && n === '<') {
      wortEnde()
      const m = /^<<<|^<<-?\s*(["']?)([\w.-]+)\1/.exec(cmd.slice(i))
      if (m) { if (m[2]) hier.push({ marke: m[2], t }); i += m[0].length - 1; continue }
    }
    if (c === '>' || (c === '<' && n !== '(')) {
      if (/^(\d|&|\*)$/.test(wort)) { wort = ''; ab = -1 } else wortEnde()
      if (n === '>' || (c === '>' && n === '|')) i++
      ziel = c === '>' ? 'aus' : 'ein'
      const fd = /^&(\d|-)/.exec(cmd.slice(i + 1))
      if (fd) { ziel = null; i += fd[0].length }
      else if (cmd[i + 1] === '&') i++
      continue
    }
    if (c === '&' && n === '>') { wortEnde(); zeichen('&', i); continue }
    if (c === '|' || c === '&' || (c === ';' && sprache !== 'cmd')) { const doppelt = n === c; teilEnde(i, i + (doppelt ? 2 : 1), c === '|' && !doppelt); if (doppelt) i++; continue }
    // sh: „{a,b}“ ohne Leerzeichen dahinter ist ein Wort, kein Block
    if (c === '(' || (c === '{' && ab < 0 && n !== '}' && (sprache !== 'sh' || /\s/.test(n ?? '')))) { const e = klammer(i); if (e > 0) { zeichen('$', i); i = e; continue } }
    zeichen(c, i)
  }
  teilEnde(cmd.length, cmd.length)
  return out
}

/** "C:\\tools\\Git\\bin\\rm.exe" -> "rm" */
export const programmName = (wort: string): string => wort.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat|com)$/i, '')

const VORSPANN = /^(sudo|doas|env|time|nice|nohup|timeout|command|builtin|exec|stdbuf|call|start|wsl|busybox|then|do|else|elif|if|while|until|!)$/i
/** Variablen davor (A=1 npm test), sudo/env/timeout und Schluesselwoerter weglassen. */
export function ohneVorspann(worte: Wort[]): { worte: Wort[]; vorspann: string[] } {
  const vorspann: string[] = []
  let i = 0
  while (i < worte.length) {
    const x = worte[i]!.text
    if (/^[A-Za-z_]\w*=/.test(x) && i + 1 < worte.length) { vorspann.push(x.slice(x.indexOf('=') + 1)); i++; continue }
    if (!VORSPANN.test(programmName(x)) || i + 1 >= worte.length) break
    i++
    while (i + 1 < worte.length && (/^-/.test(worte[i]!.text) || /^\d+[smhd]?$/.test(worte[i]!.text) || (/^start$/i.test(x) && /^\/|^$/.test(worte[i]!.text)))) vorspann.push(worte[i++]!.text)
  }
  // cmd: "cd..\\x" ohne Leerzeichen
  const m = /^(cd|chdir)([.\\/].*)$/i.exec(worte[i]?.text ?? '')
  return { worte: m ? [{ text: m[1]!, ab: worte[i]!.ab }, { text: m[2]!, ab: worte[i]!.ab + m[1]!.length }, ...worte.slice(i + 1)] : worte.slice(i), vorspann }
}

/** Verpackter Befehl; hier = laeuft in derselben Shell (eval, iex), ein cd darin wirkt weiter. */
export interface Innen { text: string; sprache: Sprache; davor: string[]; hier?: boolean }
const ohneRand = (s: string): string => { const x = s.trim(); return x.length > 1 && /^["']/.test(x) && x.endsWith(x[0]!) ? x.slice(1, -1) : x }
export function innererBefehl(programm: string, worte: Wort[], roh: string): Innen | null {
  const ab = (i: number): string => (worte[i] ? ohneRand(roh.slice(worte[i]!.ab)) : '')
  const texte = worte.map((x) => x.text)
  if (/^(bash|sh|zsh|dash|ksh|ash)$/i.test(programm)) {
    const i = texte.findIndex((x, k) => k > 0 && /^-[a-z]*c$/i.test(x))
    // cmd.exe kennt ' nicht als Klammer: dann ist der Befehl auf mehrere Woerter verteilt
    return i > 0 && texte[i + 1] ? { text: /^'/.test(texte[i + 1]!) ? ab(i + 1) : texte[i + 1]!, sprache: 'sh', davor: texte.slice(1, i) } : null
  }
  if (/^cmd$/i.test(programm)) {
    const i = texte.findIndex((x, k) => k > 0 && /^\/[ck]$/i.test(x))
    return i > 0 && texte[i + 1] ? { text: ab(i + 1), sprache: 'cmd', davor: texte.slice(1, i) } : null
  }
  if (/^(powershell|pwsh)$/i.test(programm)) {
    for (let i = 1; i < texte.length; i++) {
      const x = texte[i]!
      if (/^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(x)) return texte[i + 1] ? { text: ab(i + 1), sprache: 'ps', davor: texte.slice(1, i) } : null
      if (/^-(f|e(nc|c|$))/i.test(x)) return null // Skriptdatei bzw. verschluesselt: von aussen nicht zu sehen
      if (/^-(ex|ep|w|v|in|o|conf|cus|set)/i.test(x)) i++ // Schalter mit Wert
      else if (!x.startsWith('-')) return { text: ab(i), sprache: 'ps', davor: texte.slice(1, i) }
    }
    return null
  }
  if (/^(eval|iex|invoke-expression)$/i.test(programm) && texte.length > 1) return { text: texte.slice(1).join(' '), sprache: programm.toLowerCase() === 'eval' ? 'sh' : 'ps', davor: [], hier: true }
  return null
}

/** Alles, was in einem Teil ein Pfad sein koennte: Woerter, Text zwischen Anfuehrungszeichen, Stuecke zwischen Trennzeichen, Reste nach Schaltern (-C../x). */
export function stuecke(t: Teil, win: boolean): string[] {
  const s = new Set<string>()
  const dazu = (x: string): void => {
    if (!x || s.has(x)) return
    s.add(x)
    const m = /^(?:-{1,2}[A-Za-z][\w-]*?|\/[A-Za-z]+):?((?:[A-Za-z]:)?[.~]{0,2}[\\/].*|\.\.?)$/.exec(x)
    if (m) s.add(m[1]!)
    const d = x.split(win ? /(?<!(?:^|[^A-Za-z])[A-Za-z]):/ : ':')
    if (d.length > 1) for (const y of d) if (y) s.add(y)
  }
  for (const w of t.worte) dazu(w.text)
  const alles = t.roh + '\n' + (t.text ?? '')
  for (const x of alles.split(/["'`\n]/)) dazu(x.trim())
  for (const x of alles.split(/[\s"'`=<>(),;|&{}[\]]+/)) dazu(x)
  return [...s]
}
