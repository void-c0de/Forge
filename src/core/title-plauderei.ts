// Welle 85: Plauder-Merker NUR für den Chat-Titel (kein Titel bei „hallo“, „danke“, „test“). Zeichen für Zeichen aus der früheren
// Wortregel-Datei übernommen und hier eingefroren - nichts daran ändern, sonst ändert sich das Titel-Verhalten. Das Ergebnis geht in
// agent.ts nur an die drei Titel-Stellen; es sperrt keine Werkzeuge und schaltet keinen Hinweis mehr. Ohne Node-Importe.

// Pfad-Kandidaten: mit Endung (2-5 Zeichen) und optionalen Ordnern; in Backticks, Anfuehrungszeichen oder nackt.
export const PATH_RE = /(?:`([^`\n]+?)`|"([^"\n]+?)"|'([^'\n]+?)'|(?<![\w@/.\\-])((?:[\w.-]+[\\/])*[\w-][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,4}))(?![\w/\\])/g
// Keine Dateien: URLs, Versionsnummern, Domains, Satzenden wie "z.B."
export const NOT_FILE_RE = /^(?:https?:|www\.|[\d.]+$|z\.b|u\.a|d\.h|bzw|etc)/i
export const EXT_OK = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inl|cs|java|kt|rs|go|py|pyi|js|jsx|mjs|cjs|ts|tsx|json|yml|yaml|toml|ini|cfg|md|txt|bat|cmd|ps1|sh|sql|html|css|scss|xml|cmake|mk|gradle|csproj|sln|lua|zig|swift|m|mm|php|rb|dart|vue|svelte|proto)$/i
export const SPECIAL_FILE_RE = /^(?:makefile|cmakelists\.txt|dockerfile)$/i

/** Dasselbe Muster zum Durchgehen aller Treffer - einmal uebersetzt und behalten, statt je Regel und Text neu (matchAll legt jedes Mal ein neues an). */
const alleTreffer = new WeakMap<RegExp, RegExp>()
function* treffer(re: RegExp, text: string): Generator<RegExpExecArray> {
  let g = alleTreffer.get(re)
  if (!g) alleTreffer.set(re, g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))
  let ab = 0
  for (;;) {
    g.lastIndex = ab
    const m = g.exec(text)
    if (!m) return
    ab = m.index + (m[0].length || (text.codePointAt(m.index)! > 0xffff ? 2 : 1)) // leerer Treffer: nie mitten in ein Emoji
    yield m
  }
}

/** Ist der Pfad-Kandidat eine Datei im Sinne der Stichwoerter? */
export function isFileCandidate(raw: string): boolean {
  if (!raw || raw.length > 200 || /\s/.test(raw) || NOT_FILE_RE.test(raw)) return false
  const base = raw.split(/[\\/]/).pop() ?? raw
  return SPECIAL_FILE_RE.test(base) || EXT_OK.test(raw)
}

/** Kleinbuchstaben, Umlaute ausgeschrieben, Satzzeichen/Emojis weg, gedehnte Buchstaben ("hallooo") gekuerzt. */
export function normalizeChat(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(\p{L})\1{2,}/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Optimal-String-Alignment-Abstand (Tippfehler: vertauscht, fehlt, zu viel, falsch). */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

// Mehrwort-Floskeln (normalisiert). Werden vor der Wortpruefung entfernt.
const ST_PHRASES = [
  'wie geht es( dir| ihnen| euch)?', 'wie gehts( dir| euch)?', 'wie gehtz', 'wie laeufts?', 'was geht( ab)?', 'alles (gut|klar|fit|okay|ok|roger)( bei dir)?',
  'guten (morgen|tag|abend|nacht)', 'gute nacht', 'schoenen (tag|abend)', 'gruess (dich|gott|euch)', 'bis (spaeter|dann|morgen|bald|gleich)',
  'vielen (dank|lieben dank)', 'danke (schoen|sehr|vielmals)', 'tausend dank', 'thank you( so much| very much)?', 'thanks a lot', 'many thanks',
  'good (morning|evening|night|afternoon)', 'whats up', 'what s up', 'how are you( doing)?', 'how is it going', 'hows it going',
  'wer bist du', 'was bist du', 'was kannst du( alles| so)?', 'was kannst du denn', 'wie heisst du', 'welches modell bist du', 'stell dich (mal )?vor',
  'bist du (da|online|wach|bereit|erreichbar)', 'hoerst du mich', 'kannst du mich (hoeren|verstehen|lesen)', 'funktionierst du', 'laeufst du',
  'who are you', 'what can you do', 'are you there', 'can you hear me',
  'nur (ein|mal ein|kurz ein) test', 'ist nur ein test', 'das ist ein test', 'kleiner test', 'ich teste( dich)?( mal| nur| gerade| grad| kurz| eben)*',
  'just testing', 'this is a test', 'ob du (antwortest|da bist|funktionierst|reagierst|laeufst|mich hoerst)',
  'das hat (gut |super |prima )?(geholfen|geklappt|funktioniert)', 'hat (gut |super )?(geholfen|geklappt|funktioniert)', 'klappt( jetzt)?( wieder)?', 'funktioniert( jetzt)?( wieder)?',
  'gut gemacht', 'sehr gut', 'well done', 'good job', 'nice one', 'great job', 'gute arbeit', 'passt so', 'top arbeit'
].map((p) => new RegExp(`(?:^| )(?:${p})(?= |$)`, 'g'))
// Kernwoerter (eines muss vorkommen, wenn keine Floskel gegriffen hat) und Fuellwoerter.
const ST_CORE = ['hallo', 'hello', 'hallochen', 'halloechen', 'hallihallo', 'halli', 'hallo', 'hi', 'hey', 'heyho', 'huhu', 'moin', 'moinsen', 'servus', 'na', 'yo', 'hoi', 'gruezi', 'tach', 'hola', 'salut', 'ciao', 'tschau', 'tschuess', 'bye', 'cya', 'ade',
  // Nur das Hauptwort "test": "testen"/"teste nochmal"/"tests" sind meist ein Auftrag (Tests laufen lassen), kein Smalltalk
  'test', 'testing', 'ping', 'probe',
  'danke', 'dankeschoen', 'merci', 'thx', 'thanks', 'thank', 'ty', 'dank',
  'cool', 'super', 'nice', 'top', 'perfekt', 'perfect', 'klasse', 'prima', 'toll', 'geil', 'mega', 'wow', 'lol', 'haha', 'hehe', 'great', 'awesome', 'genial', 'spitze', 'wunderbar',
  'hilfe', 'help']
const ST_FILLER = new Set(['dir', 'euch', 'du', 'ihr', 'mal', 'forge', 'bot', 'kumpel', 'zusammen', 'leute', 'erstmal', 'nochmal', 'nochmals', 'lieben', 'lieb', 'nur', 'ein', 'eins', 'zwei', 'drei',
  '1', '2', '3', '123', '12', 'gerade', 'grad', 'eben', 'also', 'echt', 'wirklich', 'mein', 'freund', 'ki', 'there', 'all', 'everyone', 'you', 'again', 'so', 'sehr', 'vielmals', 'auch',
  'und', 'and', 'dann', 'schon', 'jetzt', 'ok', 'okay', 'oke', 'ja', 'jo', 'oh', 'ah', 'aha', 'na', 'hm', 'hmm', 'mann', 'man', 'alter', 'digga', 'bro', 'buddy', 'meister', 'chef', 'kurz', 'fuer', 'alles', 'machen', 'tun', 'a', 'lot', 'much', 'very', 'so', 'mega', 'xd', 'd'])
const ST_FUZZY = ST_CORE.filter((w) => w.length >= 5)

function smalltalkWord(w: string): 'core' | 'filler' | null {
  if (ST_CORE.includes(w)) return 'core'
  if (ST_FILLER.has(w)) return 'filler'
  if (/^(?:ha)+h?$|^(?:he)+$|^(?:hi)+$/.test(w)) return 'core' // hahaha, hehe
  if (w.length >= 5 && ST_FUZZY.some((c) => editDistance(w, c, 1) <= 1)) return 'core' // Tippfehler: "dnake", "hallp", "thnaks"
  return null
}


/** true = Nachricht ist Begruessung/Test/Dank/Smalltalk ohne Arbeitsauftrag. */
export function isSmallTalk(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 120 || t.includes('\n') || t.includes('`')) return false
  for (const m of treffer(PATH_RE, t)) if (isFileCandidate((m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim())) return false
  if (/https?:\/\/|github:|(?:^|\s)#\w/.test(t)) return false
  let n = normalizeChat(t)
  if (!n) return /^[\s\p{Extended_Pictographic}‍️:;()=\-DPp]+$/u.test(t) // nur Emojis/Smileys
  if (n.split(' ').length > 12) return false
  // "ok"/"ja"/"weiter" allein sind Bestaetigungen (Auftrag fortsetzen), kein Smalltalk
  if (/^(?:ja|jo|jap|jep|nein|noe|ok|okay|oke|weiter|mach weiter|los|go)$/.test(n)) return false
  let phrase = false
  for (const re of ST_PHRASES) {
    const before = n
    n = n.replace(re, ' ').replace(/\s+/g, ' ').trim()
    if (n !== before) phrase = true
  }
  const words = n ? n.split(' ') : []
  let core = phrase
  for (const w of words) {
    const k = smalltalkWord(w)
    if (!k) return false
    if (k === 'core') core = true
  }
  if (!core) return false
  return core
}
