// Welle 42/74: Chat-Titel vom Modell per „Handschlag“. Eine feste Regel im Systemprompt (byte-stabil) bittet das Modell, seine erste Antwort
// mit <titel>…</titel> zu beginnen. Kommt das Tag spaeter, an anderer Stelle, im Denktext oder ohne Ende, zaehlt es trotzdem. Fehlt es, stellt
// der Harness nach dem Lauf eine kleine versteckte Nachfrage (titelFrage, agent.ts). Das Tag wird immer aus Anzeige, Speicher, Export und App
// geschnitten. Was der Benutzer braucht, bleibt stehen: Code und Zeilen aus Webseiten oder XML (wo ein Tag zaehlt: TitleTagStream).
//
// KV-Cache: Der Server hat nach der Antwort genau die erzeugten Tokens im Cache - also MIT Tag. Damit der naechste Request
// byte-gleich bleibt, merkt sich die Nachricht die herausgeschnittenen Stuecke samt Position (ChatMessage.titleTag); toOpenAiMessages
// setzt sie beim Senden an derselben Stelle wieder ein (withTitleTag). Anzeige, Export, Suche und App sehen nur den sauberen Text.

import type { ChatMessage } from './types'
import { clipTitle, type TitelAnlass } from './title'
import { gross, istAntwortSatz, titelBrauchbar } from './title-regeln'

/** Text der festen Regel im Systemprompt (nur bei Einstellung ui.modelTitle). Nie aendern ohne Grund: Teil des KV-Praefixes. */
export const TITLE_RULE = `
Titel: Beginne deine erste Antwort dieses Laufs mit einer eigenen Zeile <titel>Ding und Tätigkeit in 2–6 Wörtern</titel>, z. B. <titel>Ausgaben-App bauen</titel> – auch vor einem Tool-Aufruf, nichts sonst in dieser Zeile, danach normal antworten. Nimm das Thema aus der ersten aussagekräftigen Nutzer-Nachricht im Verlauf, in deren Sprache, nie ihren Satz; steht dort nur ein Gruß oder Test ohne Thema, nimm es aus der aktuellen Anfrage – hat alles kein Thema: keinen Titel. In allen weiteren Antworten nie.`

/**
 * Versteckte Nachfrage nach dem Lauf (hinten angehaengt, bleibt fuer immer im Verlauf). Kurz halten: jedes Token wird einmal gelesen.
 * nochmal = eine fruehere Nachfrage brachte nichts Brauchbares.
 */
export function titelFrage(anlass: TitelAnlass, nochmal = false): string {
  return `[Harness] Gib diesem Chat einen Titel: Ding und Tätigkeit in 2 bis 6 Wörtern, z. B. „Ausgaben-App bauen“, in der Sprache des Benutzers.${anlass === 'fehlt' ? '' : ' Es zählt, worum es jetzt geht.'}${nochmal ? ' Nenne das Ding beim Namen, nichts Allgemeines.' : ''} Antworte nur mit <titel>…</titel>.`
}
/** Platz fuer die Antwort auf die Nachfrage. */
export const TITEL_ANTWORT_TOKENS = 80
/** Haengt der Server, haelt die Nachfrage niemanden auf (normal dauert sie etwa eine Sekunde): laenger dauert sie nie. */
export const TITEL_FRIST_MS = 20_000
/** So lange darf sie noch weiterlaufen, wenn schon ein neuer Auftrag wartet - sonst bliebe sie halb im Speicher des Servers. */
export const TITEL_WEICHEN_MS = 3_000
/** Ein neuer Auftrag wartet: die laufende Nachfrage darf ihre Sekunde zu Ende bringen, dann faellt sie weg. */
export function nachfrageBeenden(c: AbortController): void {
  setTimeout(() => c.abort(), TITEL_WEICHEN_MS)
}

/** Ergebnis der Nachfrage: Frage und Antwort fuer den Verlauf (leer = nichts davon bleibt). failed = der Server gab keine Antwort. */
export interface TitelAntwort { messages: ChatMessage[]; title: string; failed?: boolean }

/** Titel aus der Antwort auf die Nachfrage. Sie ist nie zu sehen - hier zaehlt das Tag an jeder Stelle. */
export function titelAusAntwort(content: string, reasoning = ''): string {
  const tags = [...content.matchAll(/<tit(?:el|le)>\s*([^\n<]*)/gi)].map((m) => cleanModelTitle(m[1]!)).filter(Boolean)
  if (tags.length) return tags.find((t) => titelBrauchbar(t)) ?? tags[0]!
  return /<tit(?:el|le)>/i.test(content) ? '' : plainTitle(content) || takeTitleTags('', reasoning).title
}

/** Antwort auf die Nachfrage ohne Tag („Ausgaben-App bauen“): eine einzelne kurze Zeile zaehlt trotzdem - ein ganzer Satz nicht. */
export function plainTitle(antwort: string): string {
  const zeilen = antwort.trim().split('\n').filter((l) => l.trim())
  return zeilen.length === 1 && zeilen[0]!.length <= 60 && !istAntwortSatz(zeilen[0]!) ? cleanModelTitle(zeilen[0]!) : ''
}

// Eroeffnende Tags (deutsch und englisch - Modelle schreiben manchmal <title>); Vergleich ohne Gross/Klein
const OPENERS = ['<titel>', '<title>']
const ENDEN = ['</titel>', '</title>']
/** Laenger darf ein Titel-Tag nicht sein - sonst ist es keins und wird normal angezeigt. */
const MAX_OPEN = 300

export interface TitleCut {
  /** Bereinigter Titel ('' = Tag leer bzw. unbrauchbar). */
  title: string
  /** Text ohne Tags. */
  clean: string
  /** Herausgeschnittene Stuecke (Tag + folgender Leerraum) und ihre Position im bereinigten Text. */
  tags: { at: number; text: string }[]
}

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu

/** Titel aus dem Tag-Inhalt: Markdown, Emoji, Anfuehrungszeichen, „Titel:“ und Satzzeichen weg, eine Zeile, an der Wortgrenze gekuerzt. */
export function cleanModelTitle(raw: string): string {
  let t = raw.replace(/<[^>]*>/g, ' ').replace(EMOJI_RE, ' ').replace(/[`*_#>]+/g, ' ').replace(/\s+/g, ' ').trim()
  for (let vor = ''; vor !== t;) {
    vor = t
    t = t.replace(/^["'„“”‚‘’«»\s]+|["'„“”‚‘’«»\s]+$/gu, '').replace(/^(?:neuer |chat-?|new )?(?:titel|title|thema|topic)\s*[:–-]\s*/iu, '').replace(/[\s.,;:!?…–-]+$/u, '')
  }
  if (!t || !/\p{L}{2}/u.test(t)) return ''
  return gross(clipTitle(t))
}

/** Titel-Tag am Anfang von s: Laenge und Inhalt, 'warte' = noch nicht entscheidbar, null = kein Titel-Tag. offen = ohne Ende-Tag. */
function tagAb(s: string, ende: boolean): { len: number; title: string; offen?: boolean } | 'warte' | null {
  const offenOk = s.slice(0, 7).toLowerCase() === OPENERS[0]
  const body = s.slice(7)
  const zu = /<\/(?:titel|title)\s*>/i.exec(body)
  const zeile = /\S[^\n]*(?=\n)/.exec(body)
  const zeileEnde = zeile ? zeile.index + zeile[0].length : -1
  if (zu && zu.index <= MAX_OPEN && (zeileEnde < 0 || zu.index <= zeileEnde || !body.slice(zeileEnde, zu.index).trim())) return { len: 7 + zu.index + zu[0].length, title: cleanModelTitle(body.slice(0, zu.index)) }
  if (zeileEnde >= 0) {
    // Zeile zu Ende, Tag nicht: kommt das Ende noch auf der naechsten Zeile?
    const rest = body.slice(zeileEnde).trimStart().toLowerCase()
    if (!ende && (!rest || ENDEN.some((e) => e.startsWith(rest)))) return 'warte'
    return offenOk && zeileEnde <= MAX_OPEN / 2 ? { len: 7 + zeileEnde, title: cleanModelTitle(body.slice(0, zeileEnde)), offen: true } : null
  }
  if (body.length > MAX_OPEN) return null
  if (!ende) return 'warte'
  return offenOk && body.length <= MAX_OPEN / 2 ? { len: s.length, title: cleanModelTitle(body.replace(/<\/?[a-z]*$/i, '')), offen: true } : null
}

/** Der bessere von zwei gefundenen Titeln: der erste brauchbare (der abgeschriebene Platzhalter der Regel zaehlt nicht), sonst der erste. */
const bessererTitel = (a: string | null, b: string | null): string | null => (a && titelBrauchbar(a) ? a : b && titelBrauchbar(b) ? b : a || b)

/**
 * Strom-Filter fuer die Live-Anzeige: entfernt jedes Titel-Tag samt folgendem Leerraum, auch wenn Tag oder Leerraum ueber mehrere
 * Chunks verteilt ankommen. Haelt nur so viel zurueck, wie fuer die Entscheidung noetig ist („<“, „<tit“, offenes Tag). cutTitleTag nutzt
 * denselben Filter - Anzeige und Speicher sind dadurch immer gleich.
 *
 * Eine echte Zeile aus einer Webseite oder XML-Datei gehoert dem Benutzer und bleibt stehen. Als Titel zaehlt ein Tag deshalb nur:
 *   - ganz vorn, bevor etwas Sichtbares kam (<titel> und <title>),
 *   - spaeter nur <titel>: am Zeilenanfang oder hinter einem fertigen Satz - nie in Code, eingerueckt, zwischen anderen Tags oder nach „…:“,
 *   - im Denktext (denken) nur, wenn es geschlossen ist und allein in seiner Zeile steht: Dort zitiert das Modell auch die Regel.
 */
export class TitleTagStream {
  private buf = ''
  private skipWs = false
  private len = 0
  private zeile = ''
  /** Letzte Zeile mit Inhalt vor der jetzigen ('' = noch keine). */
  private davor = ''
  private zaun = false
  /** Erster brauchbarer Titel ('' = Tag war leer, null = noch keins). */
  title: string | null = null
  readonly tags: { at: number; text: string }[] = []

  constructor(private readonly denken = false) {}

  push(chunk: string): string {
    if (!chunk) return ''
    this.buf += chunk
    return this.lauf(false)
  }

  /** Rest am Stromende (ein Tag ohne Ende zaehlt bis dahin). */
  flush(): string {
    return this.lauf(true)
  }

  private zeilenEnde(): void {
    if (/^\s*(?:```|~~~)/.test(this.zeile)) this.zaun = !this.zaun
    if (this.zeile.trim()) this.davor = this.zeile.trim()
  }

  /** Kann an dieser Stelle ein Titel-Tag stehen (deutsch: <titel>, sonst <title>)? null = nein. */
  private platz(deutsch: boolean): 'anfang' | 'zeile' | 'satz' | null {
    const z = this.zeile
    // Code-Block, `Code` oder eingerueckter Code
    if (this.zaun || /^\s*(?:```|~~~)|^(?: {4}|\t)/.test(z) || (z.match(/`/g) ?? []).length % 2 === 1) return null
    if (!this.davor && !z.trim()) return 'anfang'
    if (!deutsch || /^<|:$/.test(this.davor)) return null
    if (/^[*_#>]*$/.test(z)) return 'zeile'
    return !this.denken && !z.includes('<') && /[.!?…]["“”*_)]*\s+$|^\W*(?:chat-?)?tit(?:el|le)\W*$/iu.test(z) ? 'satz' : null
  }

  /** Passt auch das, was hinter dem Tag steht? 'warte' = noch nicht zu sehen. */
  private danach(rest: string, vorn: boolean, ende: boolean): boolean | 'warte' {
    if (this.denken) {
      const z = /^[ \t\r]*(\S|\n)?/.exec(rest)!
      if (!z[1]) return ende || 'warte'
      if (z[1] !== '\n') return false
    }
    // Danach geht es mit einem anderen Tag weiter: ein Stueck Webseite bzw. XML (ein zweites Titel-Tag zaehlt nicht)
    if (vorn) return true
    const naechstes = rest.trimStart().slice(0, 7).toLowerCase()
    if (!ende && (!naechstes || (naechstes.length < 7 && OPENERS.some((o) => o.startsWith(naechstes))))) return 'warte'
    return !naechstes.startsWith('<') || OPENERS.includes(naechstes)
  }

  private lauf(ende: boolean): string {
    let out = ''
    const raus = (n: number): void => {
      const t = this.buf.slice(0, n)
      this.buf = this.buf.slice(n)
      out += t
      this.len += t.length
      const z = t.split('\n')
      this.zeile += z[0]
      for (let i = 1; i < z.length; i++) { this.zeilenEnde(); this.zeile = z[i]! }
    }
    while (this.buf) {
      if (this.skipWs) {
        const ws = /^\s*/.exec(this.buf)![0]
        if (ws) { this.tags[this.tags.length - 1]!.text += ws; this.buf = this.buf.slice(ws.length) }
        if (!this.buf) break
        this.skipWs = false
      }
      const lt = this.buf.indexOf('<')
      if (lt !== 0) { raus(lt < 0 ? this.buf.length : lt); continue }
      const low = this.buf.slice(0, 7).toLowerCase()
      if (!OPENERS.includes(low)) {
        if (!ende && low.length < 7 && OPENERS.some((o) => o.startsWith(low) && this.platz(o === OPENERS[0]))) break
        raus(1)
        continue
      }
      const deutsch = low === OPENERS[0]
      const platz = this.platz(deutsch)
      if (!platz) { raus(1); continue }
      const r = tagAb(this.buf, ende)
      if (r === 'warte') break
      // Ohne Ende-Tag gehoert die ganze Zeile dazu: ganz vorn immer, spaeter nur, wenn sie wirklich ein Titel ist
      const ganz = !r?.offen || (!this.denken && (platz === 'anfang' || (platz === 'zeile' && titelBrauchbar(r.title))))
      const ok = !!r && ganz && this.danach(this.buf.slice(r.len), deutsch && platz === 'anfang', ende)
      if (ok === 'warte') break
      if (!r || !ok) { raus(1); continue }
      this.tags.push({ at: this.len, text: this.buf.slice(0, r.len) })
      this.title = bessererTitel(this.title, r.title)
      this.buf = this.buf.slice(r.len)
      this.skipWs = true
    }
    return out
  }
}

/** Alle Titel-Tags im Text herausschneiden (null = keins). denken = Denktext (strengere Regeln, siehe TitleTagStream). */
export function cutTitleTag(text: string, denken = false): TitleCut | null {
  if (!text || !/<tit(?:el|le)>/i.test(text)) return null
  const f = new TitleTagStream(denken)
  const clean = f.push(text) + f.flush()
  return f.tags.length ? { title: f.title ?? '', clean, tags: f.tags } : null
}

/** Antwort des Modells ohne Titel-Tags (Text und Denktext) plus das, was die Nachricht sich merken muss. */
export function takeTitleTags(content: string, reasoning: string): { content: string; reasoning: string; title: string; titleTag?: ChatMessage['titleTag'] } {
  const c = cutTitleTag(content)
  const r = cutTitleTag(reasoning, true)
  const alle = [...(c?.tags ?? []), ...(r?.tags ?? []).map((t) => ({ ...t, in: 'reasoning' as const }))]
  const [erstes, ...more] = alle
  return { content: c?.clean ?? content, reasoning: r?.clean ?? reasoning, title: bessererTitel(c?.title ?? null, r?.title ?? null) ?? '', ...(erstes ? { titleTag: { ...erstes, ...(more.length ? { more } : {}) } } : {}) }
}

/** Text aus Nebenaufgaben (Zusammenfassung, Pruef-Urteil, Lernen): laeuft mit demselben Systemprompt, das Tag hat dort nichts verloren. */
export const ohneTitelTag = (text: string): string => cutTitleTag(text)?.clean ?? text

/** Herausgeschnittene Tags wieder einsetzen (fuer den Request - byte-gleich zur Modellausgabe). */
export function withTitleTag(clean: string, tag: ChatMessage['titleTag'], wo: 'content' | 'reasoning' = 'content'): string {
  if (!tag) return clean
  let s = clean
  // von hinten nach vorn: die Positionen gelten im bereinigten Text
  for (const t of [tag, ...(tag.more ?? [])].filter((x) => (x.in === 'reasoning') === (wo === 'reasoning')).reverse()) {
    if (typeof t.text !== 'string' || !t.text) continue
    const at = Math.max(0, Math.min(clean.length, Math.floor(Number(t.at) || 0)))
    s = s.slice(0, at) + t.text + s.slice(at)
  }
  return s
}
