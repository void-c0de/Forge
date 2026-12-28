// Emoji-Kurzcodes wie bei GitHub/Slack/Discord (":joy:" -> 😂). Reine Funktionen, keine Netzabfrage: die Tabelle liegt in
// emoji-data.ts (aus gemoji erzeugt) und wird beim ersten Gebrauch einmal eingelesen. Genutzt vom PC-Renderer (Markdown,
// Eingabefeld mit Vorschlagsliste) und von der Android-App.
//
// Regeln: Kurzcodes sind klein geschrieben ([a-z0-9_+-]); direkt davor bzw. dahinter darf kein Buchstabe und keine Ziffer stehen
// (Uhrzeiten wie 12:30:45 oder "http://a:b" bleiben so). Unbekannte Kurzcodes bleiben unveraendert stehen. In Code-Bloecken
// (``` bzw. ~~~) und Inline-Code (`...`) wird nichts umgewandelt.

import { EMOJI_DATA } from './emoji-data'

export interface EmojiEntry { name: string; emoji: string }

let list: EmojiEntry[] | null = null
let map: Map<string, string> | null = null

function load(): void {
  if (list) return
  list = EMOJI_DATA.split('|').map((p) => {
    const i = p.indexOf(' ')
    return { name: p.slice(0, i), emoji: p.slice(i + 1) }
  })
  map = new Map(list.map((e) => [e.name, e.emoji]))
}

/** Alle bekannten Kurzcodes (Reihenfolge wie gemoji: beliebte Smileys zuerst). */
export function emojiList(): readonly EmojiEntry[] {
  load()
  return list!
}

/** Emoji zum Kurzcode ohne Doppelpunkte ("joy" -> "😂"), sonst undefined. */
export function emojiFor(name: string): string | undefined {
  load()
  return map!.get(name)
}

/** Kurzcode mit Doppelpunkten; davor/danach kein Buchstabe und keine Ziffer. */
const SHORTCODE_RE = /(?<![A-Za-z0-9]):([a-z0-9_+-]+):(?![A-Za-z0-9])/g

/** Alle bekannten Kurzcodes im Text durch Emoji ersetzen (ohne Ruecksicht auf Code - dafuer emojifyOutsideCode). */
export function emojifyText(text: string): string {
  if (text.indexOf(':') < 0) return text
  return text.replace(SHORTCODE_RE, (whole, name: string) => emojiFor(name) ?? whole)
}

/** Position des ersten bekannten Kurzcodes im Text (fuer den Markdown-Tokenizer), sonst -1. */
export function firstShortcodeIndex(text: string): number {
  if (text.indexOf(':') < 0) return -1
  const re = new RegExp(SHORTCODE_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (emojiFor(m[1])) return m.index
    re.lastIndex = m.index + 1 + m[1].length // der schliessende ":" kann ein neuer Anfang sein
  }
  return -1
}

/** Bekannter Kurzcode genau am Anfang von src? Liefert Rohtext und Emoji (fuer den Markdown-Tokenizer). */
export function shortcodeAtStart(src: string): { raw: string; emoji: string } | null {
  const m = /^:([a-z0-9_+-]+):(?![A-Za-z0-9])/.exec(src)
  if (!m) return null
  const e = emojiFor(m[1])
  return e ? { raw: m[0], emoji: e } : null
}

/**
 * Kurzcodes ausserhalb von Code umwandeln: Code-Bloecke (``` / ~~~, auch offen am Ende) und Inline-Code (`...`, beliebig
 * viele Backticks) bleiben Zeichen fuer Zeichen erhalten. Fuer Benutzer-Text (beim Senden und in der Anzeige).
 */
export function emojifyOutsideCode(text: string): string {
  if (text.indexOf(':') < 0) return text
  const lines = text.split('\n')
  const out: string[] = []
  let fence: string | null = null
  let prose: string[] = []
  const flush = (): void => {
    if (prose.length) out.push(emojifyInline(prose.join('\n')))
    prose = []
  }
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      out.push(line)
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^ {0,3}(`+|~+)\s*$/.test(line)) fence = null
    } else if (f) {
      flush()
      fence = f[1]
      out.push(line)
    } else prose.push(line)
  }
  flush()
  return out.join('\n')
}

/** Text ohne Code-Bloecke: Inline-Code (`...`) auslassen, Rest umwandeln. */
function emojifyInline(s: string): string {
  let res = ''
  let i = 0
  while (i < s.length) {
    const tick = s.indexOf('`', i)
    if (tick < 0) { res += emojifyText(s.slice(i)); break }
    res += emojifyText(s.slice(i, tick))
    let n = tick
    while (s[n] === '`') n++
    const ticks = s.slice(tick, n)
    // passendes Ende: gleich viele Backticks, nicht Teil einer laengeren Folge
    const close = new RegExp(`(?<!\`)${ticks}(?!\`)`, 'g')
    close.lastIndex = n
    const m = close.exec(s)
    if (!m) { res += ticks; i = n; continue } // kein Ende: Backticks sind normaler Text
    res += s.slice(tick, m.index + ticks.length)
    i = m.index + ticks.length
  }
  return res
}

// ---- Vorschlagsliste im Eingabefeld (":jo" -> 😂 joy, 😹 joy_cat …) ----

export interface EmojiQuery { start: number; query: string }

/** Mindestlaenge der Anfrage nach ":", bevor die Liste aufgeht (wie Slack/Discord). */
export const EMOJI_QUERY_MIN = 2

/**
 * Angefangener Kurzcode direkt vor der Schreibmarke (":jo|")? Davor muss Textanfang, Leerraum oder eine Klammer/ein
 * Anfuehrungszeichen stehen (nicht "12:30", nicht "http:"). Innerhalb eines Code-Blocks bzw. Inline-Codes: null.
 */
export function emojiQueryAt(text: string, caret: number): EmojiQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const m = /(^|[\s([{"'„“«»])(:([a-z0-9_+-]*))$/i.exec(before)
  if (!m) return null
  const query = m[3].toLowerCase()
  if (query.length < EMOJI_QUERY_MIN) return null
  const start = before.length - m[2].length
  if (insideCode(before.slice(0, start))) return null
  return { start, query }
}

/** Steht das Ende von text in einem offenen Code-Block oder Inline-Code? */
function insideCode(text: string): boolean {
  let fence: string | null = null
  const lines = text.split('\n')
  for (let i = 0; i < lines.length - 1; i++) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null }
    else if (f) fence = f[1]
  }
  if (fence) return true
  const last = lines[lines.length - 1]
  if (/^ {0,3}(`{3,}|~{3,})/.test(last)) return true
  return (last.match(/`/g) ?? []).length % 2 === 1
}

/**
 * Passende Emoji zur Anfrage: genauer Treffer zuerst, dann Kurzcodes, die mit der Anfrage beginnen, dann solche mit einem
 * Wortteil (nach "_"), der so beginnt, dann alle, die sie enthalten - jeweils in gemoji-Reihenfolge. Ein Emoji nur einmal.
 */
export function searchEmoji(query: string, limit = 8): EmojiEntry[] {
  const q = query.toLowerCase().replace(/^:|:$/g, '')
  if (!q) return []
  const exact: EmojiEntry[] = []
  const prefix: EmojiEntry[] = []
  const word: EmojiEntry[] = []
  const inner: EmojiEntry[] = []
  for (const e of emojiList()) {
    if (e.name === q) exact.push(e)
    else if (e.name.startsWith(q)) prefix.push(e)
    else if (e.name.includes(`_${q}`)) word.push(e)
    else if (e.name.includes(q)) inner.push(e)
  }
  const seen = new Set<string>()
  const out: EmojiEntry[] = []
  for (const e of [...exact, ...prefix, ...word, ...inner]) {
    if (seen.has(e.emoji)) continue
    seen.add(e.emoji)
    out.push(e)
    if (out.length >= limit) break
  }
  return out
}

/** Angefangenen Kurzcode (start bis caret) durch das Emoji ersetzen; ein Leerzeichen folgt, wenn danach keins steht. */
export function applyEmoji(text: string, q: EmojiQuery, caret: number, emoji: string): { text: string; caret: number } {
  let rest = text.slice(caret)
  // schon mitgetippter Rest des Kurzcodes ("jo|y:") faellt weg
  rest = rest.replace(/^[a-z0-9_+-]*:?/i, '')
  const space = rest.length === 0 || !/^\s/.test(rest) ? ' ' : ''
  const ins = emoji + space
  return { text: text.slice(0, q.start) + ins + rest, caret: q.start + ins.length }
}
