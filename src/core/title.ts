// Automatische Chat-Titel. Welle 74: der Titel entsteht in mehreren Anlaeufen, und jeder kostet hoechstens angehaengte Tokens:
//   1. sofort aus den eigenen Worten (title-regeln.ts) - nur, wenn die Regeln sicher sind, sonst bleibt „Neuer Chat“; VORLAEUFIG
//   2. vom Modell: <titel>…</titel> in einer Antwort des Laufs (title-tag.ts)
//   3. fehlt er oder taugt er nichts: gleich nach dem Lauf eine kleine versteckte Nachfrage, nur hinten angehaengt (titelAnlass)
//   4. passt der Titel spaeter klar nicht mehr: einmal schaerfen, ebenfalls per Nachfrage
// Hoechstens TITEL_WECHSEL_MAX automatische Wechsel je Chat; ein vom Benutzer vergebener Name wird nie angefasst.
// Alles hier ist rein (kein Modell, kein Node) - Hauptprozess, Fenster, Android-App und Tests nutzen dieselben Regeln.

import { isNotOwnMessage, visibleUserText } from './prompts/harness-display'
import { TITEL_WOERTER_MAX, TITEL_ZEICHEN_MAX, gross, hatThema, titelAusText, titelBrauchbar, titelKern } from './title-regeln'
import { auftragOhneZitat, type NachrichtZitate } from './zitat'

export { hatThema, titelBrauchbar } from './title-regeln'

export const TITLE_MAX = TITEL_ZEICHEN_MAX
/** Gespeicherter Platzhalter eines Chats ohne Namen. Zu lesen ist ueberall „Neuer Chat“ (titelAnzeige). */
export const DEFAULT_TITLE = 'Neue Unterhaltung'
/** Hoechstens so viele automatische Wechsel je Chat („Neuer Chat“ -> eigene Worte -> Modell -> geschaerft). */
export const TITEL_WECHSEL_MAX = 3
/** Hoechstens so viele Nachfragen ohne brauchbare Antwort je Chat. */
export const TITEL_FRAGEN_MAX = 3
/** So viele eigene Nachrichten mit Thema muessen am Titel vorbeigehen, bevor er als ueberholt gilt. */
const VORBEI_AB = 3

/** Noch ohne Namen? */
export function isDefaultTitle(title: string | undefined): boolean {
  const t = (title ?? '').trim()
  return !t || t === DEFAULT_TITLE || t === 'Neuer Chat' || t === 'Neue Sitzung'
}
/** So steht der Titel ueberall zu lesen; auch „Neue Unterhaltung (vor dem Zurückspulen)“ (Kopie, Abzweig) heisst „Neuer Chat (…)“. */
export function titelAnzeige(title: string | undefined): string {
  return isDefaultTitle(title) ? 'Neuer Chat' : title!.trim().replace(/^Neue Unterhaltung(?= \((?:vor dem Zurückspulen|Abzweig)\))/, 'Neuer Chat')
}

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu

const GENERIC_HEADINGS = /^(?:details?|kontext|context|hintergrund|background|übersicht|overview|einleitung|introduction|anforderungen|requirements|ziele?|goals?|notizen|notes|beschreibung|description|aufgabe|task|tl;?dr|zusammenfassung|summary|inhalt|contents?|todo|schritte|steps)$/iu

const STACK_LINE_RE = /^\s*(?:at\s+\S.*(?:\(.*:\d+(?::\d+)?\)|:\d+:\d+)|File ".*", line \d+|Traceback \(most recent call last\)|\^+\s*$|~+\^*~*\s*$|\d+\s*\|\s|#\d+\s+0x[0-9a-f]+|in \S+ at \S+:\d+)/iu
const PATH_LINE_RE = /^\s*(?:[-*•+]|\d+[.)])?\s*`?(?:[A-Za-z]:)?[\w.~@$-]*(?:[\\/][\w.@$ -]*)+`?\s*(?:\(.*\))?\s*$|^\s*(?:[-*•+]|\d+[.)])?\s*`?[\w.-]+\.[A-Za-z0-9]{1,6}`?\s*$/u
const CODE_LINE_RE = /^\s*(?:import\s|from\s+\S+\s+import|#include|#!|def\s|class\s|function\s|const\s|let\s|var\s|public\s|private\s|return\b|package\s|using\s|fn\s|int\s+main|\$\s|>>>|PS [A-Z]:\\)|[;{}]\s*$|^\s*[{}[\]()]+\s*$|=>|\)\s*\{/u
const TABLE_OR_RULE_RE = /^\s*(?:\|.*\||[-=_*]{3,}|:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*)\s*$/u
const ERROR_LINE_RE = /^(?:(?:\w+\.)*\w*(?:Error|Exception|Fault|Panic)\b|error(?:\[\w+\])?:|fehler:|fatal:|panic:|segmentation fault|undefined reference)/iu

/** Code-Bloecke (``` und ~~~, auch offen am Ende) entfernen; gibt Text und den ersten Code-Inhalt zurueck. */
function stripCodeBlocks(text: string): { text: string; firstCode: string } {
  let firstCode = ''
  const out = text.replace(/^[ \t]*(```|~~~)[^\n]*\n?([\s\S]*?)(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gmu, (_m, _f, body: string) => {
    if (!firstCode && body.trim()) firstCode = body
    return '\n'
  })
  return { text: out, firstCode }
}

/** Inline-Markdown entfernen: Links -> Text, Hervorhebungen, Inline-Code-Backticks, Bilder, HTML-Tags. */
function stripInlineMarkdown(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/https?:\/\/\S+/g, (u) => u)
}

function letterRatio(s: string): number {
  const t = s.replace(/\s/g, '')
  if (!t) return 0
  const letters = (t.match(/\p{L}/gu) ?? []).length
  return letters / t.length
}

/** Ist die Zeile Text (kein Code, kein Stacktrace, keine Pfad-Liste, keine Tabelle)? */
function isProseLine(line: string): boolean {
  const t = line.trim()
  if (!t) return false
  if (STACK_LINE_RE.test(t) || TABLE_OR_RULE_RE.test(t) || PATH_LINE_RE.test(t)) return false
  if (CODE_LINE_RE.test(t) && !/^\p{L}+[\p{L}\s,]{8,}/u.test(t.replace(/^[-*>\s]+/, ''))) return false
  const letters = (t.match(/\p{L}/gu) ?? []).length
  return letters >= 3 && letterRatio(t) >= 0.45
}

/** An der Wortgrenze kuerzen, ohne „…“ und ohne haengendes Bindewort („… und“, „… für die“). */
export function clipTitle(s: string, max = TITLE_MAX): string {
  let t = s.replace(/\s+/g, ' ').trim()
  if (t.length > max) {
    const platz = t.slice(0, max + 1)
    const at = platz.lastIndexOf(' ')
    t = at > 0 ? platz.slice(0, at) : t.slice(0, max)
    for (let vor = ''; vor !== t;) {
      vor = t
      t = t.replace(/[\s.,;:!?…–-]+$/u, '').replace(/\s+(?:und|oder|mit|für|in|im|an|am|auf|aus|bei|beim|von|vom|zu|zum|zur|der|die|das|den|dem|des|ein|eine|einen|einem|einer|and|or|for|of|the|a|with|to|in|on)$/iu, '')
    }
  }
  return t
}

/** Erste aussagekraeftige Markdown-Ueberschrift (generische wie „Kontext“ oder „Details“ werden uebersprungen). */
function firstHeading(text: string): string {
  for (const line of text.split('\n')) {
    const m = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const h = stripInlineMarkdown(m[1]).replace(EMOJI_RE, '').replace(/^(?:spezifikation|spec|aufgabe|task|projekt|project|feature|anforderung|plan)\s*[:–-]\s*/iu, '').replace(/[\s:.]+$/u, '').trim()
    if (h && !GENERIC_HEADINGS.test(h) && letterRatio(h) >= 0.4) return h
  }
  return ''
}

/** Englische Bitten: „Can you please fix the bug in main.cpp where …“ -> „Fix bug in main.cpp“. */
function titelEnglisch(s: string): string {
  let t = s.replace(/^\s*(?:(?:hey|hi|hello|yo|ok|okay|so|please|pls)\b[\s,!.]*)+/i, '')
    .replace(/^(?:can|could|would|will) you\s+(?:please\s+)?|^(?:i|we)(?:'d| would)?\s+(?:want|need|like)\s+(?:you\s+)?(?:to\s+)?|^help me\s+(?:to\s+|with\s+)?|^let'?s\s+/i, '')
    .replace(/\s*(?:[,;:?!]|\.\s|\s[-–]\s|\s(?:where|when|because|which|that|so that|while|using|please|pls|thanks)\b)[\s\S]*$/i, '')
    .replace(/[\s.!?]+$/, '')
  t = t.replace(/\b(?:the|this|my|our|some)\s+/gi, '').replace(/^(\w+)\s+(?:a|an)\s+/i, '$1 ').replace(/^(?:a|an)\s+/i, '').replace(/^(?:write|make|build|create)\s+me\s+(?:a|an)?\s*/i, 'Build ')
  return gross(clipTitle(t))
}

const istEnglisch = (s: string): boolean => !/[äöüß]|\b(?:der|die|das|ich|und|nicht|ist|mit|bitte|ein|eine|mir|für|wie|was|mach|bau|kannst)\b/i.test(s) && (s.match(/\b(?:the|a|an|to|in|is|of|and|for|with|this|that|you|please|pls|my|me|it|how|what|why|does|do|can)\b/gi) ?? []).length >= 2

/** Eingefuegte Fehlermeldung ohne eigenen Satz: „TypeError in App.tsx“. */
function titelAusFehler(text: string): string {
  const zeilen = text.split('\n').map((l) => l.trim())
  const zeile = zeilen.find((l) => ERROR_LINE_RE.test(l))
  if (!zeile) return ''
  const art = /^(?:\w+\.)*(\w*(?:Error|Exception|Fault|Panic))\b/i.exec(zeile)?.[1] ?? /^error\[(\w+)\]/i.exec(zeile)?.[1] ?? /\b(TS\d{3,5}|E\d{4}|C\d{4}|LNK\d{4})\b/.exec(zeile)?.[1] ?? 'Fehler'
  // Erste eigene Datei der Aufrufliste (Bibliotheken zaehlen nicht)
  const datei = zeilen.filter((l) => !/node_modules|site-packages|node:internal|react-dom|\/usr\/lib/.test(l)).map((l) => /([\w-]+\.(?:tsx?|jsx?|mjs|py|cpp|cc|c|h|hpp|cs|java|kt|go|rs|php|rb|swift|vue|lua))(?:["':,)\s]|$)/.exec(l)?.[1]).find(Boolean)
  return datei ? `${art} in ${datei}` : ''
}

/**
 * Vorlaeufiger Titel aus einer eigenen Nachricht (sichtbarer Text OHNE Harness-Block und Anhaenge) oder DEFAULT_TITLE, wenn die Regeln
 * nichts Gutes finden: ein paar Sekunden „Neuer Chat“ sind besser als ein halber Satz.
 */
export function autoTitle(text: string): string {
  const raw = (text ?? '').replace(/\r\n?/g, '\n').replace(EMOJI_RE, ' ')
  if (!raw.trim()) return DEFAULT_TITLE
  const { text: ohneCode } = stripCodeBlocks(raw)
  // 1. Lange Texte: die erste aussagekraeftige Ueberschrift hat der Benutzer selbst geschrieben
  const kopf = firstHeading(ohneCode)
  if (kopf) {
    const t = titelAusText(kopf) || gross(clipTitle(kopf.split(/\s+/).slice(0, TITEL_WOERTER_MAX).join(' ')))
    if (titelBrauchbar(t)) return t
  }
  // 2. Fliesstext: Zeile fuer Zeile, die erste mit einem sicheren Titel zaehlt
  const zeilen = ohneCode.split('\n').filter((l) => !/^\s{0,3}#{1,6}\s/.test(l) && isProseLine(l)).slice(0, 12)
  for (const l of zeilen) {
    const s = stripInlineMarkdown(l).replace(/^\s*(?:>+|[-*•+]|\d+[.)])\s+/, '').slice(0, 1200)
    if (ERROR_LINE_RE.test(s.trim())) continue
    const t = istEnglisch(s) ? titelEnglisch(s) : titelAusText(s)
    if (t && titelBrauchbar(t)) return t
  }
  // 3. Nur eine Fehlermeldung eingefuegt
  const f = titelAusFehler(ohneCode)
  return f && titelBrauchbar(f) ? f : DEFAULT_TITLE
}

/** Titel aus einer rohen Nutzer-Nachricht - Harness-Block und Anhaenge zaehlen nicht. */
export function titleFromUserContent(content: string): string {
  const visible = visibleUserText(content).trim()
  return autoTitle(visible || (content.includes('[Anhang: ') ? '' : content))
}

// ---- Stand eines Titels ----

/** Buchfuehrung ueber die automatischen Anlaeufe (Session.titleState). Fehlt bei alten Chats. */
export interface TitleState {
  /** Automatische Wechsel bisher. */
  n?: number
  /** Nachfragen ohne brauchbare Antwort. */
  asked?: number
  /** Zahl der Nachrichten, als der Titel zuletzt gesetzt wurde. */
  at?: number
  /** Gab es bis dahin schon Arbeit (geaenderte Dateien)? false = nur Fragen -> die erste Arbeit darf den Titel schaerfen. */
  work?: boolean
  /** Schon einmal geschaerft - danach nie wieder. */
  sharp?: boolean
  /** „Titel neu finden“ gewuenscht, aber noch nicht moeglich gewesen. */
  want?: boolean
}
interface Nachricht { role: string; content: string; zitate?: NachrichtZitate; hidden?: string; toolCalls?: { name: string; arguments: Record<string, unknown> }[] }
export interface TitledSession { title: string; titleManual?: boolean; titleSource?: 'model' | 'words'; titleState?: TitleState; messages: Nachricht[] }

/** Was der Benutzer selbst geschrieben hat: ohne Harness-Teile und Anhaenge, Zitate zaehlen nicht (sie stammen meist von Forge). */
const eigeneWorte = (m: Nachricht): string => { const t = visibleUserText(m.content); return m.zitate ? auftragOhneZitat(t, m.zitate) : t }

/** leer = „Neuer Chat“, vorlaeufig = aus den eigenen Worten, modell = vom Modell, eigen = vom Benutzer vergeben. */
export type TitelStand = 'leer' | 'vorlaeufig' | 'modell' | 'eigen'

/** Sichtbarer Text der eigenen Nachrichten (hoechstens max - ein langer Chat wird nicht ganz durchgegangen). */
function eigene(m: Nachricht[], max = Infinity): string[] {
  const out: string[] = []
  for (const x of m) {
    if (out.length >= max) break
    if (x.role !== 'user' || isNotOwnMessage(x)) continue
    const t = eigeneWorte(x).trim()
    if (t) out.push(t)
  }
  return out
}
const flach = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Ist der (automatische) Titel ohne Thema („Hallo“, „Test“, „Mach weiter“)? So hiessen Chats vor Welle 74. */
export function isWeakTitle(title: string): boolean {
  const t = (title ?? '').replace(EMOJI_RE, '').replace(/[\s.,;:!?…–-]+$/u, '').trim()
  return isDefaultTitle(t) || t.length < 3 || (!hatThema(t) && !titelBrauchbar(t))
}

/** Alter Titel ohne Herkunft: besteht er (fast) nur aus Woertern der ersten eigenen Nachricht, haben ihn die Regeln gebaut. */
function ausEigenenWorten(title: string, texte: string[]): boolean {
  const w = flach(title.replace(/…$/, '')).filter((x) => !/^(?:fehler|code|beheben|fix)$/.test(x))
  if (!w.length) return true
  return texte.some((t) => {
    const da = flach(t)
    // letztes Wort darf abgeschnitten sein (alte Kuerzung auf 60 Zeichen)
    return w.every((x, i) => da.includes(x) || (i === w.length - 1 && da.some((y) => y.startsWith(x))))
  })
}

export function titelStand(s: TitledSession): TitelStand {
  if (s.titleManual) return 'eigen'
  if (isDefaultTitle(s.title)) return 'leer'
  if (s.titleSource === 'model') return 'modell'
  if (s.titleSource === 'words') return 'vorlaeufig'
  const e = eigene(s.messages, 3)
  if (!e.length || !ausEigenenWorten(s.title, e)) return 'eigen'
  return isWeakTitle(s.title) ? 'leer' : 'vorlaeufig'
}

/**
 * Vorlaeufiger Titel beim Senden (bzw. Nachtragen) oder null = nichts aendern. Nur fuer Chats ohne Namen; die erste eigene Nachricht, aus
 * der sich etwas Gutes ergibt, zaehlt.
 */
export function titleForSend(s: TitledSession, userInput?: string): string | null {
  if (!isDefaultTitle(s.title) && (s.titleSource || !isWeakTitle(s.title))) return null // schneller Weg: laeuft bei jeder gespeicherten Nachricht
  if (titelStand(s) !== 'leer' || (s.titleState?.n ?? 0) >= TITEL_WECHSEL_MAX) return null
  const texte = s.messages.filter((m) => m.role === 'user' && !isNotOwnMessage(m)).map(eigeneWorte)
  if (userInput !== undefined) texte.push(userInput)
  for (const t of texte) {
    const titel = titleFromUserContent(t)
    if (!isDefaultTitle(titel)) return titel === s.title ? null : titel
  }
  return null
}

/** Alter, von den Regeln abgeschnittener Titel („Ne app bauen wo ich meine ausgaben eintragen…“): bessere Fassung oder null. */
export function titelNachbessern(s: TitledSession): string | null {
  // Nur sichtbar Abgeschnittenes bzw. ganze Saetze - ein kurzer alter Titel bleibt, wie man ihn kennt
  if (s.titleManual || s.titleSource || !(/…$/.test(s.title) || s.title.split(/\s+/).length > TITEL_WOERTER_MAX) || titelStand(s) !== 'vorlaeufig') return null
  for (const t of eigene(s.messages, 2)) {
    const titel = autoTitle(t)
    if (!isDefaultTitle(titel)) return titel
  }
  return null
}

const SCHREIBT = /^(?:write_file|edit_file|multi_edit)$/
const hatGearbeitet = (m: Nachricht[]): boolean => m.some((x) => x.toolCalls?.some((c) => SCHREIBT.test(c.name)))
/** Erste Arbeit erst NACH einer neuen eigenen Nachricht. Arbeit im selben Auftrag meint der Titel schon (Tag und Werkzeug in einer Antwort). */
function ersteArbeit(ab: Nachricht[]): boolean {
  const neu = ab.findIndex((m) => m.role === 'user' && !isNotOwnMessage(m))
  return neu >= 0 && !hatGearbeitet(ab.slice(0, neu)) && hatGearbeitet(ab.slice(neu))
}

/** Kein Wort des Titels (auch nicht in Dateinamen und Antworten) in den letzten eigenen Nachrichten - der Chat handelt von etwas anderem. */
export function titelVorbei(s: TitledSession): boolean {
  const ab = s.messages.slice(Math.min(s.titleState?.at ?? 0, s.messages.length))
  const stellen = ab.flatMap((m, i) => (m.role === 'user' && !isNotOwnMessage(m) && hatThema(eigeneWorte(m)) ? [i] : []))
  if (stellen.length < VORBEI_AB) return false
  const stueck = ab.slice(stellen[stellen.length - VORBEI_AB])
  const heu = stueck.filter((m) => !m.hidden).map((m) => (m.role === 'user' ? eigeneWorte(m) : m.role === 'assistant' ? `${m.content} ${(m.toolCalls ?? []).map((c) => Object.values(c.arguments ?? {}).filter((v) => typeof v === 'string' && v.length < 300).join(' ')).join(' ')}` : '')).join(' ').toLowerCase()
  const kern = titelKern(s.title.replace(/\s*\(Abzweig\)$/, ''))
  return kern.length > 0 && !kern.some((w) => heu.includes(w.length > 6 ? w.slice(0, 6) : w))
}

export type TitelAnlass = 'fehlt' | 'thema' | 'wunsch'

/**
 * Braucht der Chat jetzt (Lauf gerade zu Ende) eine Nachfrage? null = nein. Regeln: nie bei eigenem Namen, nie beim Plaudern, hoechstens
 * TITEL_WECHSEL_MAX Wechsel. fehlt = noch kein Titel vom Modell; thema = der Titel passt klar nicht mehr (erste echte Arbeit nach
 * lauter Fragen, oder kein Wort des Titels in den letzten Nachrichten) - genau einmal je Chat; wunsch = „Titel neu finden“.
 */
export function titelAnlass(s: TitledSession, lauf: { smallTalk?: boolean; tools?: boolean } = {}): TitelAnlass | null {
  const st = s.titleState ?? {}
  const thema = eigene(s.messages).some(hatThema) || lauf.tools === true
  if (st.want) return thema ? 'wunsch' : null
  if (lauf.smallTalk || (st.n ?? 0) >= TITEL_WECHSEL_MAX) return null
  const stand = titelStand(s)
  if (stand === 'eigen') return null
  if (stand !== 'modell') return thema && (st.asked ?? 0) < TITEL_FRAGEN_MAX ? 'fehlt' : null
  if (st.sharp || (st.asked ?? 0) >= TITEL_FRAGEN_MAX) return null
  if (st.work === false && ersteArbeit(s.messages.slice(st.at ?? 0))) return 'thema'
  return titelVorbei(s) ? 'thema' : null
}

/** Neuer Stand nach einem Titel aus den eigenen Worten. */
export function mitWorten(s: TitledSession, titel: string): Pick<TitledSession, 'title' | 'titleSource' | 'titleState'> {
  return { title: titel, titleSource: 'words', titleState: { ...s.titleState, n: (s.titleState?.n ?? 0) + 1, at: s.messages.length } }
}

/**
 * Der Server gab auf die Nachfrage keine Antwort (Fehler, Frist). Zaehlt als Versuch, sonst folgte auf jeden Auftrag die naechste - das eine
 * Schaerfen ist damit aber nicht verbraucht. Ein Wunsch („Titel neu finden“) bleibt fuer den naechsten Auftrag, bis die Versuche aus sind.
 */
export function nachfrageGescheitert(s: TitledSession): TitleState {
  const { want, ...st } = s.titleState ?? {}
  const asked = (st.asked ?? 0) + 1
  return { ...st, asked, ...(want && asked < TITEL_FRAGEN_MAX ? { want } : {}) }
}

/**
 * Der Verlauf ist kuerzer geworden (Zurueckspulen, Zusammenfassen): „passt nicht mehr“ zaehlt ab dem neuen Ende weiter. Der Titel stammt aus
 * dem entfernten Teil? Dann darf er sich noch einmal anpassen. leeren = keine Nachricht mehr da (auch keine Zusammenfassung) und der Name kam von Forge: wieder
 * „Neuer Chat“, die naechste Nachricht benennt ihn.
 */
export function titelNachKuerzen(s: TitledSession, vorher: TitelStand): { leeren: boolean; titleState?: TitleState } {
  if (vorher !== 'eigen' && !s.titleManual && !s.messages.some((m) => m.role === 'user' && !m.hidden)) return { leeren: true }
  const st = s.titleState
  if (!st || (st.at ?? 0) <= s.messages.length) return { leeren: false, ...(st ? { titleState: st } : {}) }
  const { sharp: _s, ...ohne } = st
  return { leeren: false, titleState: { ...ohne, at: s.messages.length } }
}

/**
 * Titel vom Modell pruefen und uebernehmen. weg 'tag' = stand in einer normalen Antwort (zaehlt nur, solange der Titel noch vorlaeufig ist),
 * 'frage' = Antwort auf die Nachfrage. Rueckgabe: neue Felder der Sitzung oder null (nichts aendern).
 */
export function mitModellTitel(s: TitledSession, titel: string, weg: 'tag' | 'frage'): Pick<TitledSession, 'title' | 'titleSource' | 'titleState' | 'titleManual'> | null {
  const st = s.titleState ?? {}
  const stand = titelStand(s)
  const gut = titelBrauchbar(titel, eigene(s.messages))
  if (st.want !== true) {
    if (stand === 'eigen' || (st.n ?? 0) >= TITEL_WECHSEL_MAX || (weg === 'tag' && stand === 'modell')) return null
  } else if (weg === 'tag') return null
  const versuch = (): Pick<TitledSession, 'title' | 'titleSource' | 'titleState'> => {
    const { want: _w, ...ohne } = st
    return { title: s.title, titleSource: s.titleSource, titleState: { ...ohne, asked: (st.asked ?? 0) + 1, ...(stand === 'modell' ? { sharp: true } : {}) } }
  }
  if (!gut) return weg === 'frage' ? versuch() : null
  const gleich = titel.toLowerCase() === s.title.trim().toLowerCase()
  const { want, asked: _a, ...ohne } = st
  return {
    title: titel,
    titleSource: 'model',
    titleManual: undefined,
    titleState: { ...ohne, n: (st.n ?? 0) + (gleich || want ? 0 : 1), at: s.messages.length, work: hatGearbeitet(s.messages), ...(stand === 'modell' && !want ? { sharp: true } : {}) }
  }
}

/**
 * Versteckte Titel-Nachfrage in einen angezeigten Verlauf einfuegen (Fenster, App): genau dort, wo sie im Hauptprozess steht - VOR einer
 * eigenen Nachricht, die der Benutzer inzwischen geschickt hat (nur lokal angehaengt, noch ohne runId). Zweimal dasselbe Ereignis aendert nichts.
 */
export function mitNachfrage<M extends { role: string; content: string; createdAt: number; hidden?: string; runId?: string }>(messages: M[], neu: M[]): M[] {
  if (!neu.length || messages.some((m) => m.hidden && m.createdAt === neu[0]!.createdAt && m.content === neu[0]!.content)) return messages
  let at = messages.length
  while (at > 0 && messages[at - 1]!.role === 'user' && !messages[at - 1]!.runId && !messages[at - 1]!.content.startsWith('[')) at--
  return [...messages.slice(0, at), ...neu, ...messages.slice(at)]
}

/** Eintrag einer Sitzungsliste mit neuem Titel (unveraendert, wenn die ID fehlt oder der Titel gleich ist). */
export function withSessionTitle<T extends { id: string; title: string }>(list: T[], id: string, title: string): T[] {
  return list.some((x) => x.id === id && x.title !== title) ? list.map((x) => (x.id === id ? { ...x, title } : x)) : list
}
