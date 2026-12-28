// Welle 8 / Stichwort-Ausbau: Erkennung von Stichwoertern und Absichten in der Nutzer-Nachricht - OHNE Node-Importe, damit
// Oberflaeche (Hervorhebung, Stichwort-Test in den Einstellungen, /stichwoerter) und Kern (agent.ts) dieselben Regeln nutzen.
// Alles reine Funktionen.
//
// ERWEITERN: Eine neue eingebaute Regel ist ein Eintrag in RULES (id, Gruppe, Chip-Text, Hilfetext, Beispiele, Muster, Hinweis
// ans Modell, Wirkung). Die Beispiele landen automatisch in der Hilfe und in test/keyword-rules.test.ts. Eigene Regeln des
// Benutzers kommen aus den Einstellungen (agent.keywordRules) und laufen ueber compileCustomRules.
import type { CustomKeywordRule, Directives } from '../types'

// Pfad-Kandidaten: mit Endung (2-5 Zeichen) und optionalen Ordnern; in Backticks, Anfuehrungszeichen oder nackt.
export const PATH_RE = /(?:`([^`\n]+?)`|"([^"\n]+?)"|'([^'\n]+?)'|(?<![\w@/.\\-])((?:[\w.-]+[\\/])*[\w-][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,4}))(?![\w/\\])/g
// Keine Dateien: URLs, Versionsnummern, Domains, Satzenden wie "z.B."
export const NOT_FILE_RE = /^(?:https?:|www\.|[\d.]+$|z\.b|u\.a|d\.h|bzw|etc)/i
export const EXT_OK = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inl|cs|java|kt|rs|go|py|pyi|js|jsx|mjs|cjs|ts|tsx|json|yml|yaml|toml|ini|cfg|md|txt|bat|cmd|ps1|sh|sql|html|css|scss|xml|cmake|mk|gradle|csproj|sln|lua|zig|swift|m|mm|php|rb|dart|vue|svelte|proto)$/i
export const SPECIAL_FILE_RE = /^(?:makefile|cmakelists\.txt|dockerfile)$/i

/**
 * Buchstaben und Ziffern der lateinischen Schrift, ausgeschrieben statt \p{L}\p{N}: mit den Schaltern i und u baut Chromium fuer \p{L} jedes Mal
 * eine Liste mit hunderten Bereichen, das kostete beim Absenden und am Ende einer Antwort bis zu 200 ms am Stueck. × und ÷ gehoeren nicht dazu.
 */
const LETTER = 'A-Za-z\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f'
const LETTER_NUM = `${LETTER}0-9\\u00b2\\u00b3\\u00b9\\u00bc-\\u00be`
/** Muster mit \p{L} bzw. \p{L}\p{N} (beide nur innerhalb von [...]) auf die kurze Schreibweise umstellen. */
const mit = (re: RegExp): RegExp => new RegExp(re.source.replace(/\\p\{L\}\\p\{N\}/g, LETTER_NUM).replace(/\\p\{L\}/g, LETTER), re.flags)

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

/** Regex mit Unicode-Wortgrenzen: `\b` und `\w` gelten auch fuer Umlaute (JS-`\b` kennt nur ASCII). `\w` nicht in [...] benutzen. */
const L = `[${LETTER_NUM}_]`
function rx(src: string, flags = 'iu'): RegExp {
  const b = `(?:(?<!${L})(?=${L})|(?<=${L})(?!${L}))`
  return new RegExp(src.replace(/\\b/g, b).replace(/\\w/g, L), flags)
}
/** Nur dann, wenn die GANZE Nachricht (ohne Satzzeichen am Ende) dem Muster entspricht. */
function whole(src: string): RegExp {
  return rx(`^\\s*(?:${src})[\\s.!,;:)…👍🙂😊]*$`)
}

/** Steuerwoerter der Welle 8 (Quelle fuer die Regeln unten; ohne g-Flag). */
export const KEYWORDS = {
  readOnly: rx('\\b(nur lesen|nur analysier\\w*|nichts (?:ver)?(?:ändern|aendern)|(?:ändere|aendere|änder|aender) nichts|fass(?:e)? nichts an|read[- ]only|nur erkl(?:ä|ae)r\\w*|nur (?:planen|einen plan)|keine (?:ä|ae)nderung(?:en)? (?:machen|vornehmen)|(?:don\'?t|do not) (?:change|modify|touch) anything)\\b'),
  noVerify: rx('\\b((?:ohne|kein|keine|nicht) (?:verify|pr(?:ü|ue|u)fen|pr(?:ü|ue|u)fung|testen|tests? laufen)|verify (?:aus|weglassen|(?:ü|ue)berspringen)|(?:skip|without|no) verify)\\b'),
  verifyCommand: /(?:pr[üu]fbefehl|verify)\s*[:=]\s*`?([^`\n]{2,200}?)`?\s*(?:$|\n)/i,
  thinkingOff: rx('\\b(ohne (?:nach)?denken|nicht (?:lange )?(?:nach)?denken|denk(?:e)? nicht (?:lange |nach)|no[- ]?think(?:ing)?|kein (?:nach)?denken|/no_think)\\b'),
  thinkingOn: rx('\\b(gr(?:ü|ue|u)ndlich (?:nach)?denk\\w*|denk(?:e)? (?:gr(?:ü|ue|u)ndlich|lange|genau|sorgf(?:ä|ae|a)ltig|gut)(?: nach)?|denk(?:e)? (?:mal )?scharf nach|(?:ü|ue)berleg(?:e)? (?:dir )?(?:das )?(?:genau|gr(?:ü|ue|u)ndlich|gut)|think (?:hard|carefully|deeply)|ultrathink)'),
  readAll: rx('\\b(alles lesen|alle dateien lesen|lies alles|vollst(?:ä|ae|a)ndig lesen|read everything|komplett lesen|alle dateien durchgehen)\\b'),
  focus: rx('\\b(nur (?:diese|die) datei(?:en)?|keine anderen dateien|nur in (?:dieser|diesen) datei(?:en)?|only (?:this|these) files?)\\b'),
  focusFile: /\b(nur|ausschließlich|ausschliesslich|only)\s+(?=`[^`]+`|[\w./\\-]+\.[a-z]{1,5})/i,
  stagesOff: rx('\\b(keine etappen|ohne etappen|nicht in etappen|in einem rutsch|am st(?:ü|ue|u)ck)\\b'),
  stagesOn: rx('\\b(in etappen|etappenweise|schrittweise|schritt f(?:ü|ue|u)r schritt|step by step|in teilschritten|aufteilen in)\\b'),
  remember: rx('\\b(merk(?:e)? dir|merke|remember (?:this|that)|ins ged(?:ä|ae|a)chtnis|speicher(?:e)? (?:dir )?(?:das|die regel)|notier(?:e)? dir)\\b'),
  web: rx('\\b(recherchier\\w*|im (?:internet|web|netz) (?:suchen|nachsehen|nachschauen)|such(?:e)? (?:online|im (?:internet|netz|web))|schau(?:e)? (?:mal )?im (?:internet|netz|web)|google\\w*|web ?search|search the web|look it up online|aktuelle (?:doku|dokumentation|version))'),
  // Welle 11: aus Dateien lernen ("lerne aus x.md", "merke dir alles aus x.md", "lies x.md und merke")
  learn: /\b(lern(?:e|en)?\s+(?:alles\s+)?(?:aus|von)|merk(?:e)?\s+dir\s+(?:alles\s+)?aus|lies\s+(?:`[^`\n]+`|"[^"\n]+"|[\w./\\-]+)\s+und\s+merk(?:e|en)?)(?=\s|$)/i,
  // Welle 10: Seiten speichern/crawlen ("crawle", "scrape", "speichere die Seite/Doku", "als Wissensquelle speichern")
  crawl: /\b(crawl\w*|scrap\w*|spider\w*|(?:seite|seiten|doku|dokumentation|webseite|website)\s+(?:komplett\s+)?(?:speichern|herunterladen|sichern|holen)|speicher(?:e)?\s+(?:die\s+|diese\s+)?(?:seite|seiten|doku|dokumentation|webseite|website)|als wissensquelle (?:speichern|anlegen|holen))/i
} as const

/** Wissensquellen-Erwaehnung: "#Name", "Wissen: Name", "aus der Quelle Name" (Gruppe 1 = Name). */
export const KNOWLEDGE_RES: RegExp[] = [
  /(?:^|\s)#([\w][\w.-]{1,60})/g,
  /\b(?:wissen|wissensquelle|quelle|doku|dokumentation)\s*[:]\s*([\w][\w .-]{1,60}?)(?=[,.;!?\n]|\s(?:und|nach|zu|für|fuer)\b|$)/gi,
  /\b(?:aus der|in der|laut)\s+(?:wissensquelle|quelle|doku|dokumentation)\s+[„"']?([\w][\w.-]{1,60})[“"']?/gi
]

/** Welle 10: GitHub-Repo-Erwaehnung: "github:owner/repo" oder GitHub-URL (Gruppe 1 = owner/repo). */
export const GITHUB_RES: RegExp[] = [
  /\bgithub:([\w.-]+\/[\w.-]*[\w-])/gi,
  /\bhttps?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]*[\w-])(?:\/[^\s)\]>"'`]*[^\s)\]>"'`.,;:!?])?/gi
]

/** owner/repo aus einem GITHUB_RES-Treffer (ohne .git). */
export function githubRepoOf(raw: string): string {
  return raw.replace(/\.git$/i, '')
}

export type SpanKind = 'file' | 'keyword' | 'knowledge' | 'github'
export interface DirectiveSpan { start: number; end: number; kind: SpanKind }

/** Ist der Pfad-Kandidat eine Datei im Sinne der Stichwoerter? */
export function isFileCandidate(raw: string): boolean {
  if (!raw || raw.length > 200 || /\s/.test(raw) || NOT_FILE_RE.test(raw)) return false
  const base = raw.split(/[\\/]/).pop() ?? raw
  return SPECIAL_FILE_RE.test(base) || EXT_OK.test(raw)
}

// ---------------------------------------------------------------------------
// Maskieren: Code, URLs, Zitate, Dateinamen und Quellen-Verweise loesen KEINE Absicht aus ("`stop()` umbenennen",
// "test.ts", "https://x/fix"). Gleiche Laenge wie das Original, damit Trefferpositionen fuer die Hervorhebung stimmen.
// ---------------------------------------------------------------------------
const blank = (s: string): string => s.replace(/[^\n]/g, ' ')
export function maskText(text: string): string {
  let t = text
  t = t.replace(/```[\s\S]*?(?:```|$)/g, blank)
  t = t.replace(/`[^`\n]*`/g, blank)
  t = t.replace(/https?:\/\/[^\s<>"'„“)\]]+/g, blank)
  t = t.replace(/"[^"\n]{1,200}"|„[^“"\n]{1,200}[“"]|«[^»\n]{1,200}»/g, blank)
  t = t.replace(PATH_RE, (m, a, b, c, d) => (isFileCandidate(String(a ?? b ?? c ?? d ?? '').trim()) ? blank(m) : m))
  for (const re of [...GITHUB_RES, KNOWLEDGE_RES[0]]) t = t.replace(re, blank)
  return t
}

// ---------------------------------------------------------------------------
// Regeltabelle
// ---------------------------------------------------------------------------
export type RuleGroup = 'arbeitsweise' | 'absicht' | 'antwort' | 'denken' | 'gedaechtnis' | 'internet' | 'gespraech'
export const RULE_GROUPS: { id: RuleGroup; title: string }[] = [
  { id: 'gespraech', title: 'Gespräch' },
  { id: 'absicht', title: 'Absicht (was du willst)' },
  { id: 'arbeitsweise', title: 'Arbeitsweise' },
  { id: 'antwort', title: 'Antwort und Format' },
  { id: 'denken', title: 'Nachdenken' },
  { id: 'gedaechtnis', title: 'Gedächtnis' },
  { id: 'internet', title: 'Internet' }
]
/** Wirkung einer Regel auf den Lauf (zusaetzlich zum Hinweis ans Modell). */
export type RuleEffect = 'readOnly' | 'noVerify' | 'noTools' | 'thinkHard' | 'thinkOff' | 'readAll' | 'focus' | 'stagesOn' | 'stagesOff' | 'remember' | 'learn' | 'web' | 'crawl' | 'pruefer'

export interface RuleCtx { raw: string; masked: string }
export interface KeywordRule {
  id: string
  group: RuleGroup
  /** Chip-Text (deutsch). */
  label: string
  /** Erklaerung fuer den Benutzer (Hilfe /stichwoerter). */
  help: string
  /** Beispielsaetze, die die Regel ausloesen (Hilfe + Tests). */
  examples: string[]
  /** Muster auf dem maskierten Text. Mehrere = eines reicht. */
  re?: RegExp | RegExp[]
  /** Eigene Pruefung (statt re), z. B. auf dem Rohtext. Liefert Chip/Hinweis, wenn sie vom Standard abweichen. */
  test?: (c: RuleCtx) => { label?: string; note?: string; value?: string; start?: number; end?: number } | null
  /** false = Verneinung ("nicht", "kein", "ohne") davor/darin nicht pruefen (das Muster enthaelt sie selbst). */
  neg?: boolean
  /** Kurzer Hinweis ans Modell (landet unsichtbar in der Nutzer-Nachricht). */
  note?: string
  effects?: RuleEffect[]
  /** Greift nicht, wenn eine dieser Regeln greift. */
  unless?: string[]
  /** false = keine blaue Hervorhebung (z. B. ganze Saetze). */
  highlight?: boolean
  /** Nur zur Anzeige in der Hilfe (Erkennung passiert anderswo, z. B. Smalltalk). */
  helpOnly?: boolean
}

const NEG_BEFORE = mit(/(?:^|[^\p{L}])(?:nicht|nich|kein|keine|keinen|keiner|keines|ohne|no|not|don'?t|never|nie|niemals)\s+(?:[\p{L}-]+\s+)?$/iu)
const NEG_INSIDE = mit(/(?<![\p{L}])(?:nicht|kein|keine|keinen|ohne|not|no|don'?t)(?![\p{L}])/iu)
// Verneinung direkt DANACH ("erkläre nicht, mach einfach", "stürzt nicht mehr ab", "Review nicht nötig")
const NEG_AFTER = mit(/^\s*(?:nicht|nich|not)(?:\s*(?:[,.;:!?]|$)|\s+(?:lange|mehr|n(?:ö|oe)tig|notwendig)(?![\p{L}]))/iu)

/** Sprachen fuer "antworte auf Englisch". */
const LANGS: Record<string, string> = {
  englisch: 'Englisch', english: 'Englisch', deutsch: 'Deutsch', german: 'Deutsch', türkisch: 'Türkisch', tuerkisch: 'Türkisch', turkish: 'Türkisch',
  französisch: 'Französisch', franzoesisch: 'Französisch', french: 'Französisch', spanisch: 'Spanisch', spanish: 'Spanisch', italienisch: 'Italienisch',
  italian: 'Italienisch', polnisch: 'Polnisch', polish: 'Polnisch', russisch: 'Russisch', russian: 'Russisch', niederländisch: 'Niederländisch',
  niederlaendisch: 'Niederländisch', dutch: 'Niederländisch', portugiesisch: 'Portugiesisch', portuguese: 'Portugiesisch', arabisch: 'Arabisch', arabic: 'Arabisch'
}
const LANG_ALT = Object.keys(LANGS).join('|')
/** Trefferstelle eines RegExp-Ergebnisses (fuer die Hervorhebung). */
const at = (m: RegExpExecArray, len = m[0].length): { start: number; end: number } => ({ start: m.index, end: m.index + len })
const LANG_RES = [
  rx(`\\b(?:antwort\\w*|schreib\\w*|sprich|rede|formulier\\w*|reply|answer|respond|write|talk)\\s+(?:mir\\s+|uns\\s+)?(?:bitte\\s+|ab jetzt\\s+|nur\\s+)?(?:auf|in)\\s+(${LANG_ALT})\\b`),
  rx(`(?:^|[.!?,]\\s*)(?:bitte\\s+)?(?:auf|in)\\s+(${LANG_ALT})(?:\\s+bitte)?\\s*[.!]?\\s*$`),
  rx(`\\b(?:in|auf)\\s+(${LANG_ALT})\\s+(?:antworten|bitte antworten|please)\\b`)
]

const FIX_VERBS = 'fix(?:e|en|es|ed|ing|t|st)?|gefixt|bugfix\\w*|beheb\\w*|behob\\w*|reparier\\w*|korrigier\\w*|ausbesser\\w*|(?:mach|kriegs?|bekomm|krieg)\\w* (?:\\w+ ){0,3}(?:wieder )?(?:heile|ganz|zum laufen|lauff(?:ä|ae)hig)'
const BROKEN = '(?:geht|klappt|funktioniert|funzt|l(?:ä|ae)uft|kompiliert|baut|startet|lädt|laedt|tut)(?: \\w+){0,3} (?:nicht|nich|net|ned)\\b|\\b(?:nicht|nich) mehr (?:geht|klappt|funktioniert|l(?:ä|ae)uft|kompiliert|baut|startet)|doesn\'?t (?:work|compile|build|start)|(?:is )?not working|\\bfehler (?:beheben|finden|suchen|weg)|\\bbuild (?:ist |is )?(?:rot|red|failed|kaputt)'

/** "leg ein Stichwort an", "neues Stichwort", "merk dir: wenn ich X sage, ...", "immer wenn ich X schreibe, ..." (Rohtext, X darf zitiert sein). */
const KEYWORD_RULE_RES: RegExp[] = [
  rx('\\b(?:leg\\w*|erstell\\w*|richte?\\w*|f(?:ü|ue)g\\w*)\\s+(?:mir\\s+)?(?:bitte\\s+)?(?:ein(?:en)?\\s+|das\\s+)?(?:neues?\\s+|eigenes?\\s+)?stichw(?:o|ö|oe)rt(?:er)?\\b'),
  rx('\\b(?:neues?|eigenes?)\\s+stichw(?:o|ö|oe)rt(?:er)?\\b'),
  rx('\\bstichw(?:o|ö|oe)rt(?:er)?\\s+(?:anlegen|hinzuf(?:ü|ue)gen|erstellen|einrichten)\\b'),
  rx('\\b(?:merk\\w*\\s+dir|notier\\w*\\s+dir)\\s*:?\\s*(?:immer\\s+)?wenn\\s+ich\\b[^\\n]{1,120}?\\b(?:sage|sag|schreibe|schreib|tippe)\\b'),
  rx('\\bimmer\\s+wenn\\s+ich\\b[^\\n]{1,120}?\\b(?:sage|sag|schreibe|schreib|tippe)\\b')
]

// ---------------------------------------------------------------------------
// Welle 13c: Verneinungs- und Objektpruefung fuer "nur lesen"/"ohne verify", Auftragsverben fuer Plan-/Frage-Hinweise
// ---------------------------------------------------------------------------
/** "nichts" bezieht sich auf ein Objekt ("ändere nichts AN den Tests", "an der API nichts ändern", "nichts AUSSER X"). */
const SCOPE_AFTER = mit(/^\s*(?:an|am|in|im|bei|beim|au(?:ß|ss)er|ausgenommen|anderes|sonst|weiter|zus(?:ä|ae)tzlich|except|but|in|at|to|outside)(?![\p{L}])/iu)
const SCOPE_BEFORE = mit(/(?:^|[^\p{L}])(?:an|am|in|im|bei|beim)\s+(?:(?:den|der|dem|die|das|des|diese[mnrs]?|deine[mnrs]?|meine[mnrs]?|unsere[mnrs]?)\s+)?[\p{L}\p{N}_./-]+\s+(?:aber\s+|bitte\s+|noch\s+)?$/iu)
/** "ohne Prüfung DER Eingabe", "nicht prüfen, OB ..." meint das Programm, nicht den Prüfbefehl. */
const VERIFY_OBJECT_AFTER = mit(/^\s*(?:,\s*)?(?:der|des|die|dem|den|auf|von|vom|ob|gegen|einer|eines|whether|if|of|for)(?![\p{L}])/iu)
/** Treffer von re im maskierten Text, der weder verneint ("nicht nur lesen", "nicht ohne verify") noch auf ein Objekt beschraenkt ist. */
function scopedHit(re: RegExp, masked: string, kind: 'readOnly' | 'noVerify'): { start: number; end: number } | null {
  for (const m of treffer(re, masked)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    const before = masked.slice(Math.max(0, start - 40), start)
    const after = masked.slice(end, end + 40)
    const word = m[0].toLowerCase()
    if (kind === 'readOnly') {
      const nothing = /\b(?:nichts|keine|anything)\b|(?:don'?t|do not)/iu.test(word)
      // "nicht nur lesen", "ohne nur zu analysieren": Verneinung vor "nur ..."/"read-only"
      if (!nothing && NEG_BEFORE.test(before)) continue
      // "ändere nichts an den Tests", "an den Tests nichts ändern", "nichts anderes", "don't change anything except X"
      if (nothing && (SCOPE_AFTER.test(after) || SCOPE_BEFORE.test(before))) continue
    } else {
      // "nicht ohne verify", "niemals ohne Prüfung abschließen": doppelte Verneinung
      if (/^(?:ohne|kein|keine|nicht)\b/iu.test(word) && NEG_BEFORE.test(before)) continue
      // "ohne Prüfung der Eingabe", "keine Prüfung auf null", "nicht prüfen, ob die Datei existiert"
      if (/^(?:ohne|kein|keine|nicht)\b/iu.test(word) && VERIFY_OBJECT_AFTER.test(after)) continue
    }
    return { start, end }
  }
  return null
}

/**
 * Auftragsverben (Imperativ): "ändere", "fixe", "baue ... ein", "setze ... um", "implementiere" ... Nicht: "wie erstelle ICH",
 * "ändere noch nichts", Infinitive in Fragen ("welche Dateien muss ich ändern?"). Englisch nur am Satzanfang ("fix the ...").
 */
const AUFTRAG_RE = rx(
  "(?<!(?:^|[^" + LETTER + "])(?:ich|wir|man|du|er|sie|es)\\s)\\b(?:(?:ä|ae)nder(?:e)?|fix(?:e)?|beheb(?:e)?|reparier(?:e)?|korrigier(?:e)?|implementier(?:e)?|erstell(?:e)?|schreib(?:e)?|ersetz(?:e)?|entfern(?:e)?|l(?:ö|oe)sch(?:e)?|refaktorier(?:e)?|bau(?:e)? (?:\\S+ ){0,4}(?:ein|um|auf)|f(?:ü|ue)g(?:e)? (?:\\S+ ){0,5}(?:hinzu|ein)|pass(?:e)? (?:\\S+ ){0,4}an|setz(?:e)? (?:\\S+ ){0,4}um|benenn(?:e)? (?:\\S+ ){0,4}um|leg(?:e)? (?:\\S+ ){0,4}an|umsetzen|umbauen)\\b(?!\\s+(?:ich|man|wir|du)\\b)(?!\\s+(?:noch\\s+|bitte\\s+)?(?:nichts|nicht|kein\\w*)\\b)(?!\\s*\\?)|(?:^|[.!?;:]\\s*)(?:please\\s+)?(?:implement|fix|change|create|write|remove|delete|add|update|rename|refactor)\\b"
)
/** Enthaelt der (maskierte) Text ein Auftragsverb - ausserhalb des Bereichs [skip.start, skip.end)? */
export function hasAuftragVerb(masked: string, skip?: { start: number; end: number }): boolean {
  const t = skip && skip.start >= 0 && skip.end > skip.start ? masked.slice(0, skip.start) + ' '.repeat(skip.end - skip.start) + masked.slice(skip.end) : masked
  return AUFTRAG_RE.test(t)
}

/** Eingebaute Regeln. Reihenfolge = Reihenfolge der Chips und Hinweise. */
export const RULES: KeywordRule[] = [
  // ---- Arbeitsweise (Laufoptionen) ----
  // Welle 13c: Verneinungs- und Objektpruefung - "ändere nichts an den Tests, fixe X" ist KEIN "nur lesen", "ohne Prüfung der Eingabe" kein "ohne verify"
  { id: 'readOnly', group: 'arbeitsweise', label: 'nur lesen', help: 'Dieser Lauf ändert nichts (Plan-Modus). „Ändere nichts an <X>“ oder „nicht nur lesen“ zählt nicht.', examples: ['nur lesen bitte', 'Analysiere den Code, nichts ändern', 'fass nichts an', 'read-only'], test: ({ masked }) => scopedHit(KEYWORDS.readOnly, masked, 'readOnly'), note: 'Stichwort „nur lesen“: Dieser Lauf ändert nichts (Plan-Modus).', effects: ['readOnly'] },
  { id: 'noVerify', group: 'arbeitsweise', label: 'ohne Prüfung', help: 'Kein Prüfzwang in diesem Auftrag. „Nicht ohne Prüfung“ oder „ohne Prüfung der Eingabe“ zählt nicht.', examples: ['ohne Prüfung', 'nicht prüfen', 'ohne testen'], test: ({ masked }) => scopedHit(KEYWORDS.noVerify, masked, 'noVerify'), note: 'Stichwort „ohne verify“: Der Prüfbefehl wird in diesem Lauf nicht verlangt.', effects: ['noVerify'] },
  {
    // Welle 19 Punkt 5: unabhaengiger Pruefer (Blind-Tester, echte Ausfuehrung, Schiedsrichter, Vertrauensbericht)
    id: 'pruefer', group: 'arbeitsweise', label: 'unabhängig prüfen',
    help: 'Startet nach der Antwort den unabhängigen Prüfer: Tests, die den Code nicht kennen (nur Aufgabe und Schnittstellen), echte Ausführung, Schiedsrichter bei Rot, am Ende ein Vertrauensbericht.',
    examples: ['prüf das unabhängig', 'kann ich dem trauen?', 'teste das richtig', 'check nochmal', 'bitte unabhängig prüfen'],
    re: rx('\\b(?:pr(?:ü|ue)f(?:e|en|t)?\\b (?:\\w+ ){0,3}unabh(?:ä|ae)ngig|unabh(?:ä|ae)ngig\\w* (?:\\w+ ){0,2}pr(?:ü|ue)f(?:en|ung)\\b|kann ich (?:dem|dem code|dem ergebnis|der l(?:ö|oe)sung|das|darauf|dir) (?:\\w+ )?(?:ver)?trauen|teste? (?:\\w+ ){0,3}richtig\\b|richtig test\\w*|check\\w* (?:\\w+ ){0,2}nochmal|nochmal (?:\\w+ ){0,2}check\\w*)'),
    note: 'Stichwort „unabhängig prüfen“: Forge startet nach diesem Auftrag selbst den unabhängigen Prüfer (eigene Tests ohne Kenntnis des Codes). Schreibe keine eigenen Prüftests dafür. Enthält die Nachricht sonst keinen Auftrag, bestätige nur in einem Satz, dass die Prüfung gleich startet, und ändere nichts.',
    effects: ['pruefer']
  },
  {
    id: 'verifyCommand', group: 'arbeitsweise', label: 'Prüfbefehl', help: 'Prüfbefehl nur für diesen Lauf (Format: „Prüfbefehl: <befehl>“).', examples: ['Prüfbefehl: npm test'],
    test: ({ raw }) => {
      const m = KEYWORDS.verifyCommand.exec(raw)
      if (!m) return null
      const cmd = m[1].trim()
      return { value: cmd, label: `Prüfbefehl: ${cmd}`, note: `Prüfbefehl für diesen Lauf: ${cmd}`, ...at(m, m[0].replace(/\s+$/, '').length) }
    }
  },
  { id: 'thinkOff', group: 'denken', label: 'ohne Nachdenken', help: 'Nachdenken des Modells für diesen Lauf aus (schneller).', examples: ['ohne Nachdenken', 'nicht lange nachdenken', 'no think'], re: KEYWORDS.thinkingOff, neg: false, effects: ['thinkOff'] },
  { id: 'thinkHard', group: 'denken', label: 'gründlich nachdenken', help: 'Nachdenken für diesen Lauf immer an (Standard: adaptiv).', examples: ['denk gründlich nach', 'überleg dir das genau', 'think hard'], re: KEYWORDS.thinkingOn, effects: ['thinkHard'], unless: ['thinkOff'] },
  { id: 'readAll', group: 'arbeitsweise', label: 'alles lesen', help: 'Kein Lese-Budget-Hinweis in diesem Lauf.', examples: ['lies alles', 'alle Dateien lesen'], re: KEYWORDS.readAll, note: 'Stichwort „alles lesen“: kein Lese-Budget in diesem Lauf.', effects: ['readAll'] },
  {
    id: 'focus', group: 'arbeitsweise', label: 'nur diese Dateien', help: 'Schreiben nur in die genannten Dateien, andere nur lesen.', examples: ['ändere nur main.cpp', 'nur diese Datei', 'keine anderen Dateien'],
    test: ({ raw, masked }) => {
      const m = KEYWORDS.focus.exec(masked) ?? KEYWORDS.focusFile.exec(raw)
      return m ? at(m) : null
    },
    note: 'Stichwort „nur“: Ändere ausschließlich die genannten Dateien; andere Dateien dürfen nur gelesen werden.', effects: ['focus']
  },
  { id: 'stagesOff', group: 'arbeitsweise', label: 'ohne Etappen', help: 'Keine Etappen in diesem Lauf.', examples: ['ohne Etappen', 'in einem Rutsch'], re: KEYWORDS.stagesOff, neg: false, effects: ['stagesOff'] },
  { id: 'stagesOn', group: 'arbeitsweise', label: 'in Etappen', help: 'Große Aufgabe in Etappen mit frischem Kontext je Datei.', examples: ['in Etappen', 'Schritt für Schritt', 'step by step'], re: KEYWORDS.stagesOn, note: 'Stichwort „in Etappen“: Lege zuerst mit set_tasks eine Etappe je Datei an.', effects: ['stagesOn'], unless: ['stagesOff'] },
  // ---- Gedaechtnis / Internet ----
  { id: 'remember', group: 'gedaechtnis', label: 'merken', help: 'Hinweis ans Modell, remember mit der Regel aufzurufen.', examples: ['merke dir: Tabs statt Leerzeichen', 'notier dir das'], re: KEYWORDS.remember, note: 'Stichwort „merke dir“: Rufe am Ende remember mit der gelernten Regel auf.', effects: ['remember'] , unless: ['keywordRule'] },
  {
    id: 'keywordRule', group: 'gedaechtnis', label: 'Stichwort anlegen', help: 'Das Modell legt mit keyword_rules ein eigenes Stichwort an (mit deiner Freigabe).',
    examples: ['leg ein Stichwort an: „mach hübsch“ heißt Code formatieren', 'merk dir: wenn ich „deploy“ sage, baue und teste zuerst', 'neues Stichwort für Commit-Nachrichten', 'immer wenn ich „kurz“ schreibe, antworte in zwei Sätzen'],
    test: ({ raw }) => {
      for (const re of KEYWORD_RULE_RES) { const m = re.exec(raw); if (m) return at(m) }
      return null
    },
    note: 'Stichwort anlegen: Nutze keyword_rules (erst list/test, dann add mit pattern, note, ggf. name/effect). Zeige dem Benutzer danach die Regel.'
  },
  { id: 'learn', group: 'gedaechtnis', label: 'lernen', help: 'Das Modell nutzt learn_from_file: Regeln, Fakten und Links aus der Datei werden gemerkt.', examples: ['lerne aus notizen.md', 'merke dir alles aus x.md'], test: ({ raw }) => { const m = KEYWORDS.learn.exec(raw); return m ? at(m) : null }, effects: ['learn'] },
  { id: 'web', group: 'internet', label: 'Web-Recherche', help: 'web_search (SearXNG) und web_fetch nutzen, bevor geraten wird.', examples: ['recherchiere das', 'such im Internet', 'google mal'], re: KEYWORDS.web, note: 'Stichwort „Recherche“: Nutze web_search und web_fetch, bevor du rätst.', effects: ['web'] },
  { id: 'crawl', group: 'internet', label: 'crawlen', help: 'crawl_site (ganze Doku, wird Wissensquelle) bzw. save_page (eine Seite) für die genannten URLs.', examples: ['crawle die Doku', 'speichere die Seite'], test: ({ raw }) => { const m = KEYWORDS.crawl.exec(raw); return m ? at(m) : null }, effects: ['crawl'] },

  // ---- Absicht ----
  {
    id: 'fix', group: 'absicht', label: 'Fehler beheben', help: 'Ursache zuerst belegen, dann gezielt beheben und prüfen.',
    examples: ['fix den Login', 'behebe den Fehler', 'reparier das', 'korrigiere die Berechnung', 'mach das wieder lauffähig'],
    re: [rx(`\\b(?:${FIX_VERBS})\\b`), rx('\\b(?:kaputt\\w*|broken|bugs?|buggy|fehlerhaft)\\b')], note: 'Absicht Fehler beheben: Ursache zuerst belegen (Fehlermeldung/Datei lesen), dann gezielt und minimal ändern und mit verify prüfen.'
  },
  {
    id: 'broken', group: 'absicht', label: 'Fehler beheben', help: 'Etwas geht nicht/ist kaputt – wird wie „Fehler beheben“ behandelt.',
    examples: ['der Build geht nicht', 'das funktioniert nicht mehr', 'Login ist kaputt', 'there is a bug', 'not working'],
    re: rx(BROKEN), neg: false, unless: ['fix'], note: 'Absicht Fehler beheben: Ursache zuerst belegen (Fehlermeldung/Datei lesen), dann gezielt und minimal ändern und mit verify prüfen.'
  },
  {
    id: 'debug', group: 'absicht', label: 'Debuggen', help: 'Absturz/Exception: Fehlerbild reproduzieren, Ursache mit Ausgabe belegen.',
    examples: ['debugge das', 'das Programm stürzt ab', 'segfault beim Start', 'warum kommt diese Exception', 'stack trace anbei'],
    re: rx('\\b(?:debug\\w*|abst(?:ü|ue|u)rz\\w*|st(?:ü|ue)rzt|crash\\w*|segfault|segmentation fault|stack ?trace|traceback|exception|access violation|h(?:ä|ae)ngt sich auf|freez\\w*|warum (?:geht|klappt|funktioniert|st(?:ü|ue)rzt|kommt|passiert))'),
    note: 'Absicht Debuggen: Fehlerbild reproduzieren, Ursache mit Ausgabe/Logs belegen (Datei:Zeile), erst dann ändern.'
  },
  {
    id: 'feature', group: 'absicht', label: 'neues Feature', help: 'Etwas Neues einbauen: Projektstil übernehmen, umsetzen, prüfen.',
    examples: ['baue einen Dunkelmodus ein', 'füge einen Export-Knopf hinzu', 'implementiere die Suche', 'neues Feature: Login', 'add a dark mode', 'Erstelle eine Funktion add(a, b)'],
    re: [
      rx('\\b(?:implementier\\w*|implement(?:s|ed|ing)?|einbauen|hinzuf(?:ü|ue)gen|neue[snmr]? (?:features?|funktion(?:alit(?:ä|ae)t)?|button|knopf|seite|option|einstellung|endpunkt|befehl|ansicht|men(?:ü|ue))|feature:|feature request)'),
      rx('\\b(?:f(?:ü|ue)g|bau)(?:e|t)? (?:\\S+ ){0,5}(?:hinzu|ein)\\b'),
      rx('\\b(?:erstell|schreib|mach|bau|programmier|entwickel|entwickl|leg)\\w* (?:mir |uns )?(?:bitte )?(?:eine?[nrms]?|die|das|den) (?:neue[nrs]? |kleine[nrs]? |einfache[nrs]? )?(?:funktion|klasse|komponente|seite|skript|script|programm|app|tool|modul|endpunkt|api|cli|spiel|button|dialog|ansicht|men(?:ü|ue)|feature)'),
      rx('\\b(?:add|create|write|implement) (?:a|an|new) \\w+')
    ],
    note: 'Absicht neues Feature: Übernimm Stil und Muster des Projekts, plane kurz die betroffenen Dateien, setze um und prüfe.'
  },
  {
    id: 'refactor', group: 'absicht', label: 'Refactoring', help: 'Umbauen ohne Verhaltensänderung, in kleinen Schritten.',
    examples: ['refactor die Klasse', 'räum den Code auf', 'vereinfache die Funktion', 'bau das um', 'clean up'],
    re: rx('\\b(?:refa[ck]tor\\w*|umbau\\w*|bau(?:e)? (?:\\w+ ){0,3}um\\b|umstrukturier\\w*|aufr(?:ä|ae)um\\w*|r(?:ä|ae)um\\w* (?:\\w+ ){0,3}auf\\b|vereinfach\\w*|clean ?up|entdoppel\\w*|code ?smell|lesbarer (?:machen|gestalten)|sauberer (?:machen|schreiben))'),
    note: 'Absicht Refactoring: Verhalten bleibt gleich; kleine Schritte, nach jeder Änderung prüfen, keine neuen Features.'
  },
  {
    id: 'explain', group: 'absicht', label: 'erklären', help: 'Verständlich erklären, nichts ändern.',
    examples: ['erkläre mir die Funktion', 'was macht dieser Code', 'wie funktioniert das', 'explain this', 'erklaer das bitte'],
    re: rx('\\b(?:erkl(?:ä|ae|a|e)r\\w*|explain\\w*|was (?:macht|bedeutet|hei(?:ß|ss)t|tut)|wie funktionier\\w*|wozu (?:dient|ist|braucht)|what does|how does)\\b'),
    note: 'Absicht Erklären: Antworte mit einer verständlichen Erklärung (Beispiel, wenn hilfreich). Ändere nichts, solange es nicht ausdrücklich verlangt ist.'
  },
  {
    id: 'review', group: 'absicht', label: 'Review', help: 'Code durchsehen und Probleme benennen, nichts ändern.',
    examples: ['review den Code', 'mach ein Code-Review', 'schau dir das mal durch', 'überprüfe den Code auf Fehler', 'was hältst du von der Lösung'],
    re: rx('\\b(?:review\\w*|code-?review|(?:ü|ue)berpr(?:ü|ue)f\\w*|schau (?:dir )?(?:\\w+ ){0,3}(?:durch|dr(?:ü|ue)ber)\\b|guck (?:\\w+ ){0,3}(?:durch|dr(?:ü|ue)ber)\\b|sieh (?:dir )?(?:\\w+ ){0,3}durch\\b|begutacht\\w*|was h(?:ä|ae)ltst du (?:von|davon)|verbesserungsvorschl(?:ä|ae)g\\w*|audit\\w*)'),
    note: 'Absicht Review: Lies den Code und nenne konkrete Probleme (Datei:Zeile, Schwere, Vorschlag). Ändere nichts ohne Auftrag.'
  },
  {
    id: 'tests', group: 'absicht', label: 'Tests schreiben', help: 'Tests im vorhandenen Test-Framework schreiben und laufen lassen.',
    examples: ['schreib Tests für parse()', 'ergänze Unit-Tests', 'füge Testfälle hinzu', 'write unit tests', 'Testabdeckung erhöhen'],
    re: [
      rx('\\b(?:schreib|erstell|erg(?:ä|ae)nz|f(?:ü|ue)g|generier|mach|leg|write|add|create)\\w* (?:\\w+ ){0,4}(?:unit-?)?tests?\\b'),
      rx('\\b(?:unit-?tests?|testf(?:ä|ae)lle|test ?cases?|testabdeckung|test coverage|tests? (?:schreiben|erg(?:ä|ae)nzen|hinzuf(?:ü|ue)gen|anlegen|erstellen))\\b')
    ],
    note: 'Absicht Tests: Schreibe/ergänze Tests im vorhandenen Test-Framework des Projekts (gleicher Stil, gleicher Ordner) und lass sie laufen.'
  },
  {
    id: 'perf', group: 'absicht', label: 'Performance', help: 'Engpass messen/belegen, dann gezielt optimieren.',
    examples: ['mach das schneller', 'optimiere die Schleife', 'das ist zu langsam', 'Speicherverbrauch senken', 'speed up the build'],
    re: rx('\\b(?:performance|perf\\b|schneller (?:machen|laufen|werden)|mach\\w* (?:\\w+ ){0,3}schneller|beschleunig\\w*|optimier\\w*|optimi[sz]e\\w*|zu langsam|ist langsam|l(?:ä|ae)uft langsam|speicherverbrauch|ram-verbrauch|memory leak|speicherleck|cpu-last|latenz|latency|profil(?:ing|er)|bottleneck|flaschenhals|faster|speed ?up)'),
    note: 'Absicht Performance: Erst den Engpass belegen (messen/profilieren), dann gezielt optimieren; Verhalten nicht ändern.'
  },
  {
    id: 'docs', group: 'absicht', label: 'Doku schreiben', help: 'Dokumentation/Kommentare schreiben, keinen Code ändern.',
    examples: ['dokumentiere die API', 'schreib eine README', 'ergänze Kommentare', 'Docstrings hinzufügen', 'write the docs'],
    re: [
      rx('\\b(?:dokumentier\\w*|document (?:the|this)|write (?:the )?(?:docs|documentation|readme|comments)|add comments)\\b'),
      rx('\\b(?:doku|dokumentation|readme|kommentare?|docstrings?|jsdoc|doxygen|changelog|anleitung) (?:schreiben|erg(?:ä|ae)nzen|hinzuf(?:ü|ue)gen|anlegen|erstellen|aktualisieren|verbessern)\\b'),
      rx('\\b(?:schreib|erg(?:ä|ae)nz|erstell|aktualisier|verbesser|f(?:ü|ue)g)\\w* (?:\\w+ ){0,3}(?:doku|dokumentation|readme|kommentare?|docstrings?|changelog|anleitung)\\b')
    ],
    note: 'Absicht Doku: Schreibe knapp und einsteigerverständlich; ändere nur Doku/Kommentare, keinen Code.'
  },
  {
    id: 'plan', group: 'absicht', label: 'Plan', help: 'Erst einen Plan vorlegen (Schritte, Dateien, Risiken).',
    examples: ['plane die Umstellung', 'erstelle einen Plan', 'wie würdest du vorgehen?', 'mach ein Konzept', 'how would you approach this'],
    re: rx('\\b(?:plan(?:e|en)\\b(?!-)|planung\\b|(?:einen?|den) plan\\b(?!-)|erstell\\w* (?:\\w+ ){0,2}plan|mach (?:\\w+ ){0,2}plan|wie (?:w(?:ü|ue)rdest|sollte|sollten|k(?:ö|oe)nnte|k(?:ö|oe)nnten) (?:du|ich|man|wir) (?:\\w+ ){0,4}(?:vorgehen|angehen|umsetzen|l(?:ö|oe)sen|bauen)|vorgehensweise|konzept\\w*|roadmap|how would you (?:approach|implement|do|build))'),
    note: 'Absicht Plan: Lege zuerst einen kurzen Plan vor (Schritte, betroffene Dateien, Risiken). Setze erst um, wenn der Benutzer das ausdrücklich verlangt.'
  },
  {
    id: 'urgent', group: 'absicht', label: 'dringend', help: 'Es eilt: direkter Weg, keine Nebenbaustellen.',
    examples: ['dringend!', 'asap bitte', 'so schnell wie möglich', 'es eilt'],
    re: rx('\\b(?:dringend|eilig|es eilt|asap|so schnell wie m(?:ö|oe)glich|schnellstm(?:ö|oe)glich|urgent(?:ly)?|zeitkritisch)\\b'),
    note: 'Es eilt: Nimm den direktesten Weg, keine Nebenbaustellen, kurze Rückmeldung.'
  },

  // ---- Antwort und Format ----
  {
    id: 'brief', group: 'antwort', label: 'kurz antworten', help: 'Kurze Antwort ohne Einleitung.',
    examples: ['antworte kurz', 'fass dich kurz', 'kurz und knapp', 'in einem Satz', 'tl;dr', 'keep it short'],
    re: rx('\\b(?:(?:antwort\\w*|erkl(?:ä|ae)r\\w*|sag\\w*|beschreib\\w*|fass\\w* (?:dich|es|das)|zusammenfass\\w*) (?:mir )?(?:bitte |mal |nur |ganz )?kurz|(?:bitte |nur |ganz )?kurz (?:antwort\\w*|halten|fassen|erkl(?:ä|ae)r\\w*|zusammenfass\\w*)|kurz und knapp|kurze antwort|in (?:einem|1|zwei|2|drei|3) s(?:ä|ae|a)tz(?:en)?|tl;?dr|keep it short|be brief|short answer|nur (?:ganz )?kurz)\\b'),
    note: 'Antworte kurz und knapp (wenige Sätze), ohne Einleitung.'
  },
  {
    id: 'codeOnly', group: 'antwort', label: 'nur Code', help: 'Nur den Code ausgeben, ohne Erklärung drumherum.',
    examples: ['nur Code bitte', 'ohne Erklärung', 'keine Erklärung, nur der Code', 'just the code', 'no explanation'],
    re: rx('\\b(?:nur (?:den |der )?code|ohne (?:lange |gro(?:ß|ss)e |viel )?erkl(?:ä|ae)rung(?:en)?|keine erkl(?:ä|ae)rung(?:en)?|just (?:the )?code|only (?:the )?code|no explanations?|code only)\\b'),
    neg: false, note: 'Gib nur den Code bzw. die Änderung aus, ohne Erklärung drumherum.'
  },
  {
    id: 'lang', group: 'antwort', label: 'Antwortsprache', help: 'Antwort in der genannten Sprache.',
    examples: ['antworte auf Englisch', 'answer in German', 'schreib mir bitte auf Spanisch', 'Erklär das, auf Englisch bitte'],
    test: ({ masked }) => {
      for (const re of LANG_RES) {
        const m = re.exec(masked)
        if (m) {
          const lang = LANGS[m[1].toLowerCase()] ?? m[1]
          const lead = m[0].length - m[0].replace(/^[\s.!?,]+/, '').length
          return { value: lang, label: `Antwort: ${lang}`, note: `Antworte auf ${lang}.`, start: m.index + lead, end: m.index + m[0].trimEnd().length }
        }
      }
      return null
    }
  },
  {
    id: 'table', group: 'antwort', label: 'als Tabelle', help: 'Ergebnis als Tabelle.',
    examples: ['als Tabelle bitte', 'stell das tabellarisch dar', 'as a table'],
    re: rx('\\b(?:(?:als|in (?:einer|form einer)) tabelle|tabellarisch\\w*|markdown-?tabelle|as a table|in a table)\\b'),
    note: 'Ausgabeformat: Stelle das Ergebnis als Markdown-Tabelle dar.'
  },
  {
    id: 'list', group: 'antwort', label: 'als Liste', help: 'Ergebnis als Stichpunkte/Liste.',
    examples: ['als Liste', 'in Stichpunkten', 'stichpunktartig', 'as bullet points'],
    re: rx('\\b(?:(?:als|in) (?:einer )?(?:liste|stichpunkte\\w*|aufz(?:ä|ae)hlung)|in stichpunkten|stichpunktartig|bullet ?points|as a list|nummerierte liste)\\b'),
    note: 'Ausgabeformat: Stichpunkte/Liste.'
  },

  // ---- Gespraech (ganze Nachricht) ----
  {
    id: 'confirm', group: 'gespraech', label: 'Bestätigung', help: '„ja“, „mach“, „weiter“ nach einer Rückfrage: Forge setzt den letzten Vorschlag fort.',
    examples: ['ja', 'ja, mach', 'mach weiter', 'weiter', 'los', 'ok', 'klingt gut, mach das', 'go ahead', 'jap bitte'],
    re: whole('(?:ja|jo|jap|jep|jup|yes|yep|yup|ok(?:ay|ey)?|passt|genau|richtig|einverstanden|gerne?|bitte|klingt gut|h(?:ö|oe)rt sich gut an|alles klar|mach(?:e)?(?: das| es| so)?|mach weiter|weiter(?:machen)?|fortfahren|fahr fort|leg los|los(?: geht\'?s)?|go(?: ahead)?|do it|continue|proceed|sure)(?:[\\s,]+(?:ja|bitte|gerne|weiter|so|das|es|mach(?:e|en)?(?: das| es| so| weiter)?|los|leg los|go|danke|genau so|dann|doch))*'),
    neg: false, highlight: false,
    note: 'Bestätigung: Der Benutzer stimmt deinem letzten Vorschlag bzw. deiner Rückfrage zu – setze genau das fort, ohne erneut zu fragen.'
  },
  {
    id: 'stop', group: 'gespraech', label: 'Abbruch', help: '„stopp“, „lass es“: nichts weiter tun, nur kurz den Stand sagen.',
    examples: ['stopp', 'stop!', 'lass es', 'vergiss es', 'hör auf', 'abbrechen', 'nicht weitermachen'],
    re: whole('(?:bitte\\s+)?(?:stop+|halt|abbrechen|abbruch|brich (?:das )?ab|lass (?:es|das)(?: sein)?|vergiss (?:es|das)|h(?:ö|oe)r (?:auf|bitte auf)|aufh(?:ö|oe)ren|nicht weiter(?:machen)?|cancel|abort|never ?mind|forget it)(?:\\s+(?:bitte|jetzt|sofort|damit))*'),
    neg: false,
    note: 'Abbruch: Der Benutzer will, dass du aufhörst. Rufe keine Tools auf und ändere nichts; bestätige in einem Satz, was der Stand ist.', effects: ['noTools']
  },
  {
    id: 'question', group: 'gespraech', label: 'Frage', help: 'Frage ohne Auftrag: beantworten (Dateien lesen erlaubt), nichts ändern.',
    examples: ['wo wird die Config geladen?', 'welche Dateien nutzen den Parser?', 'gibt es einen Test dafür?'],
    re: rx('^\\s*(?:wo|wie|was|warum|wieso|weshalb|wann|welche[rsmn]?|wer|gibt es|ist|sind|hat|haben|kannst du mir (?:sagen|zeigen)|where|what|why|how|which|when|who|is|are|does|do)\\b[^\\n]{0,300}\\?\\s*$'),
    highlight: false, unless: ['fix', 'broken', 'feature', 'refactor', 'tests', 'docs', 'perf', 'debug', 'explain', 'review', 'plan', 'crawl', 'learn', 'remember', 'web'],
    note: 'Frage: Beantworte die Frage (lies dafür bei Bedarf Dateien), ändere aber nichts ohne ausdrücklichen Auftrag.'
  },
  { id: 'knowledgeQ', group: 'gespraech', label: 'Wissensfrage', help: 'Reine Wissensfrage ohne Projektbezug („was ist ein Mutex?“): Antwort direkt, ohne Werkzeuge.', examples: ['was ist ein Mutex?', 'erklär mir Rekursion', 'wie funktioniert TCP?', 'what is a closure?'], helpOnly: true, effects: ['noTools'] },
  { id: 'smalltalk', group: 'gespraech', label: 'Begrüßung/Smalltalk', help: 'Begrüßung, Dank, „test“: freundliche Antwort, keine Werkzeuge, kein Code.', examples: ['hallo', 'danke dir!', 'test', 'ich teste gerade', 'wie gehts?', 'wer bist du'], helpOnly: true, effects: ['noTools'] }
]

/** Hinweis bei einer reinen Wissensfrage (Teil des unsichtbaren Harness-Blocks). */
export const KNOWLEDGE_Q_HINT = 'Allgemeine Wissensfrage ohne Projektbezug: Antworte direkt, verständlich und auf Deutsch aus deinem Wissen (mit kurzem Beispiel, wenn hilfreich). Rufe KEINE Tools auf und ändere nichts.'

// ---------------------------------------------------------------------------
// Eigene Stichwoerter (Einstellungen → Stichwörter)
// ---------------------------------------------------------------------------
export interface CompiledCustomRule { rule: CustomKeywordRule; re: RegExp | null; error?: string }
/** Einfacher Text: Gross/Klein egal, `*` = beliebige Zeichen, Leerzeichen = beliebig viele; Wortgrenzen an den Enden. Regex-Schalter = JS-Regex. */
export function customPatternToRegex(pattern: string, regex: boolean): RegExp {
  const p = pattern.trim()
  if (!p) throw new Error('Muster ist leer')
  if (regex) return new RegExp(p, 'iu')
  const esc = p.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('.*?')
  const startB = /^[\p{L}\p{N}_]/u.test(p) ? `(?<!${L})` : ''
  const endB = /[\p{L}\p{N}_]$/u.test(p) ? `(?!${L})` : ''
  return new RegExp(`${startB}${esc}${endB}`, 'iu')
}
const uebersetzt = new WeakMap<CustomKeywordRule, CompiledCustomRule & { von: string }>()
export function compileCustomRules(rules: readonly CustomKeywordRule[] | undefined): CompiledCustomRule[] {
  return (rules ?? []).filter((r) => r && r.enabled !== false && r.pattern?.trim()).map((rule) => {
    const von = `${rule.regex ? 'r' : 't'}${rule.pattern}`
    let da = uebersetzt.get(rule)
    if (da?.von !== von) {
      try { da = { rule, re: customPatternToRegex(rule.pattern, !!rule.regex), von } }
      catch (e) { da = { rule, re: null, error: (e as Error).message, von } }
      uebersetzt.set(rule, da)
    }
    return da
  })
}
/** Chip-Text einer eigenen Regel. */
export function customLabel(r: CustomKeywordRule): string {
  return (r.label?.trim() || r.pattern.trim()).slice(0, 40)
}

// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------
export interface RuleHit { rule: KeywordRule; start: number; end: number; label: string; note?: string; value?: string }

function findMatch(rule: KeywordRule, masked: string): { start: number; end: number } | null {
  const list = rule.re ? (Array.isArray(rule.re) ? rule.re : [rule.re]) : []
  for (const re of list) {
    for (const m of treffer(re, masked)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (!m[0].trim()) continue
      if (rule.neg !== false && (NEG_BEFORE.test(masked.slice(Math.max(0, start - 30), start)) || NEG_INSIDE.test(m[0]) || NEG_AFTER.test(masked.slice(end, end + 30)))) continue
      return { start, end }
    }
  }
  return null
}

/** Welche eingebauten Regeln greifen (Reihenfolge wie RULES, ohne helpOnly). */
export function matchRules(text: string): RuleHit[] {
  const ctx: RuleCtx = { raw: text, masked: maskText(text) }
  const hits: RuleHit[] = []
  for (const rule of RULES) {
    if (rule.helpOnly) continue
    if (rule.test) {
      const r = rule.test(ctx)
      if (r) hits.push({ rule, start: r.start ?? -1, end: r.end ?? -1, label: r.label ?? rule.label, note: r.note ?? rule.note, value: r.value })
      continue
    }
    const m = findMatch(rule, ctx.masked)
    if (m) hits.push({ rule, ...m, label: rule.label, note: rule.note })
  }
  const ids = new Set(hits.map((h) => h.rule.id))
  // Welle 13c: Plan- und Frage-Hinweise ("setze erst um, wenn ...", "ändere nichts ohne Auftrag") entfallen bei Auftragsverben
  // ("plane kurz und setze dann um", "wo wird X geladen? ändere es auf JSON")
  return hits.filter((h) => !(h.rule.unless ?? []).some((u) => ids.has(u)) && !((h.rule.id === 'plan' || h.rule.id === 'question') && hasAuftragVerb(ctx.masked, h.rule.id === 'plan' ? h : undefined)))
}

export interface ParsedDirectives extends Directives {
  /** Pfad-Kandidaten aus dem Text (relativ zum Projekt oder absolut), in Reihenfolge, ohne Dubletten. */
  fileRefs: string[]
}

function applyEffect(d: ParsedDirectives, e: RuleEffect): void {
  switch (e) {
    case 'readOnly': d.readOnly = true; break
    case 'noVerify': d.noVerify = true; break
    case 'noTools': d.noTools = true; break
    case 'thinkHard': if (d.thinking !== 'off') d.thinking = 'auto'; break
    case 'thinkOff': d.thinking = 'off'; break
    case 'readAll': d.readAll = true; break
    case 'focus': d.focus = true; break
    case 'stagesOn': if (d.stages !== false) d.stages = true; break
    case 'stagesOff': d.stages = false; break
    case 'remember': d.remember = true; break
    case 'learn': d.learn = true; break
    case 'web': d.web = true; break
    case 'crawl': d.crawl = true; break
    case 'pruefer': d.pruefer = true; break
  }
}

/**
 * Welle 27 Punkt 5 / Welle 35: Kennung der Stichwoerter, die den Prompt-ANFANG aendern (nur lesen -> Plan-Modus, Pruefbefehl; in leeren
 * Chats auch alles lesen / Etappen an/aus - in laufenden Chats wirken readAll und "ohne Etappen" zur Laufzeit ohne Praefix-Wechsel).
 * Oberflaeche und Vorwaermen nutzen sie, damit der vorgewaermte Stand zum gleich gesendeten passt. '' = keine.
 */
export function prefixDirectiveSig(text: string, custom?: readonly CustomKeywordRule[], opts: { hasHistory?: boolean } = {}): string {
  if (!text.trim()) return ''
  const d = parseDirectives(text, custom)
  const h = opts.hasHistory === true
  return [
    d.readOnly ? 'r' : '',
    !h && d.readAll ? 'a' : '',
    d.stages === true ? 's+' : !h && d.stages === false ? 's-' : '',
    d.verifyCommand ? `v:${d.verifyCommand}` : ''
  ].join('')
}

/** Erkennt Stichwoerter, Absichten und Pfad-Kandidaten (rein, ohne Dateizugriff). `labels` sind die deutschen Chip-Texte. */
export function parseDirectives(text: string, custom?: readonly CustomKeywordRule[], opts: { attachments?: number } = {}): ParsedDirectives {
  const d: ParsedDirectives = { labels: [], fileRefs: [] }

  // Pfade (auch "Makefile", "CMakeLists.txt" ohne Ordner); Anfuehrungszeichen-Inhalte nur, wenn sie wie ein Pfad aussehen
  const seen = new Set<string>()
  for (const m of treffer(PATH_RE, text)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
    if (!isFileCandidate(raw)) continue
    const key = raw.replace(/\\/g, '/').replace(/^\.\//, '')
    if (seen.has(key.toLowerCase())) continue
    seen.add(key.toLowerCase())
    d.fileRefs.push(key)
  }
  // URLs der Nachricht (fuer den Crawl-Hinweis)
  const urls = [...new Set([...text.matchAll(/https?:\/\/[^\s<>"'„“)\]]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, '')))]
  if (urls.length) d.urls = urls

  // Eingebaute Regeln (Tabelle RULES)
  const notes: string[] = []
  const intents: string[] = []
  const kq = !opts.attachments && isKnowledgeQuestion(text) // mit angehaengten Dateien geht es um diese, nicht um Allgemeinwissen
  for (const h of matchRules(text)) {
    if (kq && h.rule.id === 'question') continue // "was ist X?" ist eine Wissensfrage, keine Projektfrage
    let label = h.label
    if (h.rule.id === 'verifyCommand') d.verifyCommand = h.value
    if (h.rule.id === 'crawl') label = urls.length > 1 || /crawl|scrap|spider|komplett|doku|dokumentation/i.test(text) ? 'crawlen' : 'Seite speichern'
    for (const e of h.rule.effects ?? []) applyEffect(d, e)
    if (h.rule.group === 'absicht' || h.rule.group === 'antwort' || h.rule.group === 'gespraech') intents.push(h.rule.id)
    if (!d.labels.includes(label)) d.labels.push(label)
    if (h.note && !notes.includes(h.note)) notes.push(h.note)
  }
  // Eigene Regeln des Benutzers (auf dem Rohtext, damit auch Code/Dateinamen gemeint sein koennen)
  for (const c of compileCustomRules(custom)) {
    if (!c.re || !c.re.test(text)) continue
    const r = c.rule
    const label = customLabel(r)
    if (!d.labels.includes(label)) d.labels.push(label)
    if (r.note?.trim()) notes.push(`Eigenes Stichwort „${label}“: ${r.note.trim()}`)
    if (r.effect === 'readOnly') applyEffect(d, 'readOnly')
    else if (r.effect === 'noVerify') applyEffect(d, 'noVerify')
    else if (r.effect === 'noTools') applyEffect(d, 'noTools')
    else if (r.effect === 'thinkHard') applyEffect(d, 'thinkHard')
    intents.push(`custom:${r.id || label}`)
  }
  // Reine Wissensfrage ("was ist ein Mutex?") -> direkt antworten, ohne Tools
  if (kq) {
    d.knowledgeQuestion = true
    d.noTools = true
    d.labels.push('Wissensfrage')
    intents.push('knowledgeQ')
  }
  if (notes.length) d.notes = notes
  if (intents.length) d.intents = intents

  // Wissensquelle gezielt: "#Name", "Wissen: Name", "Wissensquelle Name", "aus der Quelle Name", "laut Doku Name"
  const kn: string[] = []
  for (const re of KNOWLEDGE_RES) for (const m of treffer(re, text)) kn.push(m[1].trim().replace(/[.,;:!?]+$/, ''))
  if (kn.length) d.knowledge = [...new Set(kn.map((k) => k.toLowerCase()))]
  // Welle 10: GitHub-Repo ("github:owner/repo" oder GitHub-URL) -> README + Dateibaum als Anhang (agent.ts)
  const gh: string[] = []
  const ghSeen = new Set<string>()
  for (const re of GITHUB_RES) for (const m of treffer(re, text)) {
    const g = githubRepoOf(m[1])
    if (!ghSeen.has(g.toLowerCase())) { ghSeen.add(g.toLowerCase()); gh.push(g) }
  }
  if (gh.length) {
    d.github = gh
    for (const g of d.github) d.labels.push(`GitHub: ${g}`)
  }
  return d
}

// ---------------------------------------------------------------------------
// Smalltalk und Wissensfragen
// ---------------------------------------------------------------------------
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

const KQ_OPEN = rx('^\\s*(?:(?:und|also|sag mal|kurze frage|frage)[,:]?\\s+)?(?:was (?:ist|sind|war|waren|bedeutet|bedeuten|hei(?:ß|ss)t|versteht man unter)|wof(?:ü|ue)r steht|wie funktionier\\w*|wie (?:arbeitet|entsteht|entstehen)|erkl(?:ä|ae|a)r(?:e|st)? (?:mir|uns)|kannst du mir (?:\\w+ )?erkl(?:ä|ae)ren|was ist (?:der|ein) unterschied|unterschied zwischen|warum (?:ist|sind|braucht man|gibt es)|wieso (?:ist|sind|braucht man|gibt es)|wer (?:ist|war|hat|erfand)|wann (?:wurde|war|ist)|definition von|definiere|what(?:\'s| is| are| does)|explain|how does|how do|why (?:is|are|do|does)|difference between|define|who (?:is|was|invented))\\b')
const KQ_PROJECT = rx('\\b(?:(?:dies|diese[mnrs]?|unser\\w*|mein\\w*|deine?[mnrs]?|this|our|my|the current|den aktuellen) (?:projekt|project|code|datei|dateien|file|files|ordner|folder|repo\\w*|funktion|function|methode|klasse|class|modul|module|komponente|component|build|test\\w*|fehler|error|bug|programm|app|skript|script|log)|im (?:projekt|code|repo|ordner|verzeichnis)|in (?:der|dieser|meiner|unserer) (?:datei|klasse|funktion)|hier|here|forge|bei mir|bei uns|aktuell\\w*|neueste\\w*|latest|current|heute|today|stand|status|fortschritt|los|passiert|schief\\w*|falsch|problem|ergebnis|n(?:ä|ae)chste\\w*|dein\\w*|ich|wir)\\b|\\b(?:das|dies|es|der|die|this|that|it)\\s*\\?*\\s*$')

// Bestimmter Artikel/Pronomen nach dem Fragewort ("was ist DER Fehler?", "wie funktioniert DER Parser?", "wer hat DAS geschrieben?",
// "how does THIS work?") meint etwas Bestimmtes im Projekt. Ausnahme: "der Unterschied zwischen …".
const KQ_SPECIFIC = rx('\\b(?:der|die|das|den|dem|des|dies\\w*|jene\\w*|the|this|that|these|those|it|er|ihn|ihm|ihr|mit|wrong|kaputt\\w*)\\b')
const KQ_DIFF = rx('\\b(?:der|ein|the|a) (?:unterschied|difference) (?:zwischen|between)\\b')
// "erklär mir DIE API" / "explain THE parser" meint meist etwas Bestimmtes im Projekt
const KQ_DEFINITE = rx('\\b(?:erkl(?:ä|ae|a)r(?:e|st)? (?:mir|uns)|explain|kannst du mir) (?:\\w+ )?(?:die|der|das|den|dem|des|diese\\w*|the|this)\\b')

// Welle 13c: Fehlerbezug ("was bedeutet TS2345?", "was heißt 'x is not a function'", "Fehlermeldung", "error: ...") -> keine reine
// Wissensfrage, die Antwort braucht meist das Projekt (Tools erlaubt)
// (allgemeine Begriffe wie "was ist ein Exit Code?" bleiben Wissensfragen - nur konkrete Codes/Meldungen zaehlen)
const KQ_ERROR = rx('\\b(?:(?:TS|CS|LNK|E|C)\\d{3,5}|is not (?:a function|defined)|cannot read propert\\w*|undefined reference to|exit (?:status|code) \\d+|errno \\d+)\\b|\\b(?:error|warning|fehler|warnung|exception)\\s*:')

/** true = allgemeine Wissensfrage ohne Projektbezug ("was ist ein Mutex?") -> direkt antworten, keine Tools. Bewusst vorsichtig. */
export function isKnowledgeQuestion(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 220 || /\n|`|https?:\/\/|github:|(?:^|\s)#\w|@\w/.test(t)) return false
  if (!KQ_OPEN.test(t)) return false
  if (KQ_PROJECT.test(t) || KQ_DEFINITE.test(t) || KQ_ERROR.test(t)) return false
  if (KQ_SPECIFIC.test(t.replace(KQ_DIFF, ' '))) return false
  // Code-Bezeichner (camelCase, snake_case, foo(), a::b, a->b, a.b) deuten auf das Projekt
  if (/[a-z][A-Z]|\w_\w|\w\(\)|::|->|\w\.\w/.test(t)) return false
  for (const m of treffer(PATH_RE, t)) if (isFileCandidate((m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim())) return false
  // Auftraege, Recherche oder Steuerwoerter -> keine reine Wissensfrage
  const ids = new Set(matchRules(t).map((h) => h.rule.id))
  for (const id of ['fix', 'broken', 'feature', 'refactor', 'tests', 'docs', 'perf', 'debug', 'review', 'plan', 'web', 'crawl', 'learn', 'remember', 'readAll', 'focus', 'verifyCommand']) if (ids.has(id)) return false
  return !isSmallTalk(t)
}

// ---------------------------------------------------------------------------
// Hervorhebung
// ---------------------------------------------------------------------------
/** Textbereiche, die der Harness als Stichwort/Datei/Wissensquelle erkennt - fuer die blaue Hervorhebung. Nicht ueberlappend, sortiert. */
export function directiveSpans(text: string, custom?: readonly CustomKeywordRule[]): DirectiveSpan[] {
  const spans: DirectiveSpan[] = []
  for (const m of treffer(PATH_RE, text)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim()
    if (!isFileCandidate(raw)) continue
    spans.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, kind: 'file' })
  }
  for (const re of KNOWLEDGE_RES) {
    for (const m of treffer(re, text)) {
      const full = m[0]
      const lead = full.length - full.trimStart().length
      spans.push({ start: (m.index ?? 0) + lead, end: (m.index ?? 0) + full.length, kind: 'knowledge' })
    }
  }
  for (const re of GITHUB_RES) {
    for (const m of treffer(re, text)) spans.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, kind: 'github' })
  }
  // Regeln: Trefferstelle (ganze Saetze wie Fragen/Bestaetigungen werden nicht eingefaerbt)
  for (const h of matchRules(text)) if (h.rule.highlight !== false && h.start >= 0 && h.end > h.start) spans.push({ start: h.start, end: h.end, kind: 'keyword' })
  for (const c of compileCustomRules(custom)) {
    if (!c.re) continue
    const m = c.re.exec(text) // ohne g, merkt sich also keine Stelle
    if (m && m[0]) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'keyword' })
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const out: DirectiveSpan[] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    if (last && s.start < last.end) continue
    if (s.end <= s.start) continue
    out.push(s)
  }
  return out
}
