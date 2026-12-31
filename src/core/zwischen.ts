// Welle 84 „Zwischendurch antworten“: Der Benutzer schreibt, waehrend Forge arbeitet; Forge antwortet kurz und arbeitet im selben Auftrag
// weiter. Reine Logik ohne Node-Importe - Agent, Hauptprozess, Fenster und App nutzen dieselbe Datei. Der Vertrag steht in SPEC.md 3.18a.
//
// Drei Teile:
//   1. wann eine laufende Modellrunde unterbrochen werden darf (rundenphase),
//   2. die Zeilen „Kommt dazu: …“, „Erledigt: …“ und „Nicht geschafft: …“ aus dem Text des Modells lesen (ZeilenFilter). Sie sind nur fuer
//      Forge: im Strom und im Verlauf fehlen sie, beim Senden stehen sie wieder an ihrer Stelle (ChatMessage.titleTag, KV-Cache),
//   3. was die Oberflaeche daraus zeigt (wunschZeile).
import type { ChatMessage } from './types'

/** Stand eines Wunsches: offen = kommt noch, erledigt/nicht = so hat es das Modell selbst gesagt, dazu = Auftrag zu Ende, das Modell sagte nichts. */
export type WunschStand = 'offen' | 'erledigt' | 'nicht' | 'dazu'
export interface Wunsch { id: string; text: string; stand: WunschStand }
/**
 * An der Antwort des Modells (ChatMessage.zwischen): auf = Nachrichten, die sie beantwortet (ChatMessage.steerId). still = keine Antwort,
 * sondern das angefangene Stueck davor: Forge hat sich fuer die Nachricht selbst unterbrochen (auf ist dann leer).
 */
export interface ZwischenAntwort { runId: string; auf: string[]; wuensche?: Wunsch[]; still?: true }

/** So lange wartet Forge nach einer Nachricht, ob gleich noch eine kommt (dann eine gemeinsame Antwort), hoechstens ZWISCHEN_SAMMELN_MAX_MS. */
export const ZWISCHEN_SAMMELN_MS = 700
export const ZWISCHEN_SAMMELN_MAX_MS = 2500
/** So oft darf Forge das Modell unterbrechen, ohne dass dazwischen eine Antwort kam. Danach wartet die naechste Nachricht auf das Rundenende. */
export const ZWISCHEN_UNTERBRECHEN_MAX = 2

// ---- 1. Wann unterbrechen ----
/**
 * liest = noch kein Zeichen (der Prompt wird eingelesen), denkt, text = Zwischentext, antwort = beantwortet gerade eine Nachricht,
 * aufruf = schreibt einen Werkzeug-Aufruf, schluss = Schlussantwort, gespraech = Auftrag ohne Werkzeuge.
 */
export type Rundenphase = 'liest' | 'denkt' | 'text' | 'antwort' | 'aufruf' | 'schluss' | 'gespraech'
export interface Rundenstand {
  content: string
  reasoning: string
  /** Ein Werkzeug-Aufruf kommt schon an (auch als Text). */
  aufruf: boolean
  gespraech: boolean
  /** Text ist hier schon das Ergebnis (Plan, Frage zum Projekt). */
  textIstSchluss: boolean
  /** Eine eingespeiste Nachricht ist noch nicht beantwortet. */
  antwortOffen: boolean
}
/** Letzte Zeile ist (vielleicht) der Anfang von „## Fertig“ bzw. „**Fertig**“. */
const UEBERSCHRIFT = /(?:^|\n)\s{0,3}(?:#{1,6}|\*\*)\s*(?:F(?:e(?:r(?:t(?:ig?)?)?)?)?|E(?:r(?:l(?:e(?:d(?:i(?:gt?)?)?)?)?)?)?|D(?:o(?:ne?)?)?)?$/i
/** fertig = steht die Abschlussmeldung schon im Text (agent.ts isFinishClaim)? */
export function rundenphase(r: Rundenstand, fertig: (text: string) => boolean): Rundenphase {
  if (r.gespraech) return 'gespraech'
  if (r.aufruf) return 'aufruf'
  if (!r.content.trim()) return r.reasoning.trim() ? 'denkt' : 'liest'
  if (r.textIstSchluss || fertig(r.content) || UEBERSCHRIFT.test(r.content)) return 'schluss'
  return r.antwortOffen ? 'antwort' : 'text'
}
/** Nur Nachdenken und Zwischentext werden unterbrochen. Beides laesst sich hinten fortsetzen, ohne dass der Server etwas neu einliest. */
export const darfUnterbrechen = (p: Rundenphase): boolean => p === 'denkt' || p === 'text'

/** Verspricht die Antwort noch Arbeit („mache ich gleich“, „kommt noch“)? Dann ist der Auftrag mit ihr nicht zu Ende. */
export const sagtZu = (antwort: string): boolean =>
  /(?:^|[^\p{L}])(?:mach(?:e|['’])? ich|ich mach(?:e|['’])?|erledige ich|k(?:ü|ue)mmere ich|setze ich|baue ich|(?:ä|ae)ndere ich|passe ich|f(?:ü|ue)ge ich|erg(?:ä|ae)nze ich|nehme ich|stelle ich|gleich|sofort|kommt (?:noch|jetzt|auch)|wird (?:gemacht|erledigt|umgesetzt|erg(?:ä|ae)nzt)|will do|on it)(?![\p{L}])/iu.test(antwort)

// ---- 2. Zeilen des Modells ----
/** So kurz steht ein Wunsch in der Zeile (das Modell soll hoechstens 6 Woerter schreiben). */
const WOERTER_MAX = 8
const ZEICHEN_MAX = 60
type Art = 'dazu' | 'erledigt' | 'nicht'
const KOEPFE: [string, Art][] = [
  ['kommt dazu', 'dazu'], ['kommt gleich dazu', 'dazu'], ['kommt noch dazu', 'dazu'], ['kommt jetzt dazu', 'dazu'], ['kommt auch dazu', 'dazu'], ['kommt auch noch dazu', 'dazu'],
  ['erledigt', 'erledigt'], ['umgesetzt', 'erledigt'],
  ['nicht geschafft', 'nicht'], ['nicht erledigt', 'nicht'], ['nicht umgesetzt', 'nicht'], ['noch nicht erledigt', 'nicht']
]
/** Aufzaehlung, Zitat und Auszeichnung davor („- **Kommt dazu:** …“). */
const VORNE = /^(?:[ \t]|[*_>•–`-])*/
const SATZENDE = /[.!?…:)][“”"»*_)]*[ \t]+$/
/** Laenger ist so eine Zeile nie; dann ist es gewoehnlicher Text. */
const ZEILE_MAX = 400

const FUELL = new Set('der die das den dem des ein eine einen einem einer im in am an auf aus mit und oder fur zu zum zur als auch noch bitte ist sind wird jetzt nun wie gewunscht the a an to of and'.split(' '))
const falte = (s: string): string => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const worte = (s: string): string[] => (falte(s).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !FUELL.has(w))
/** Dasselbe Wort, auch gebeugt („grüner“ - „grün“). */
function gleich(a: string, b: string): boolean {
  if (a === b) return true
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i++
  return i >= 4 && i >= n * 0.75
}
/** Woerter, mit denen eine Zeile „Erledigt: …“ gerade nicht sagt, dass es umgesetzt ist (schon gefaltet, siehe falte). */
const ABER = new Set('nein nie ohne ausser bis fast halb teils teilweise leider offen spater folgt kommt gleich danach anschliessend stattdessen statt aber jedoch sondern todo not no except pending later missing without partly'.split(' '))
/** So viele fremde Woerter duerfen in einer Zeile „Erledigt: …“ neben dem Wunsch stehen. */
const REST_MAX = 3
/** a ist ein echter Teil von b (alle Woerter von a kommen in b vor, b hat mehr). */
const echterTeil = (a: string[], b: string[]): boolean => a.length < b.length && a.every((x) => b.some((y) => gleich(x, y)))
/** Nennt der Text diesen Wunsch? Mindestens 60 % seiner Woerter muessen vorkommen. */
function nennt(text: string, wunsch: string): boolean {
  const w = worte(wunsch), t = worte(text)
  if (!w.length) return falte(text).includes(falte(wunsch).trim())
  return w.filter((x) => t.some((y) => gleich(x, y))).length >= w.length * 0.6
}

/** Text eines Wunsches aus der Zeile des Modells ('' = keiner, auch „nichts“ und der abgeschriebene Platzhalter). */
export function wunschText(roh: string): string {
  if (/[<>]/.test(roh) && /w(?:ö|oe)rter|wunsch/i.test(roh)) return ''
  const t = roh.replace(/[*_`<>\\„“”"»«]+/g, '').replace(/\s+/g, ' ').trim().replace(/[\s.,;:!…–-]+$/u, '').replace(/^[\s.,;:!…–-]+/u, '')
  if (!/[\p{L}\p{N}]/u.test(t) || /^(?:nichts?|nix|kein\w*|entf(?:ä|ae)llt|n\/a|none|nothing)(?:\s+(?:neues?|neuer|weiteres?|weiterer|wunsch|arbeit))*$/iu.test(t)) return ''
  const alle = t.split(' ')
  let kurz = alle.slice(0, WOERTER_MAX).join(' ')
  if (kurz.length > ZEICHEN_MAX) kurz = kurz.slice(0, ZEICHEN_MAX + 1).replace(/\s+\S*$/, '').slice(0, ZEICHEN_MAX)
  return kurz.length < t.length ? `${kurz.replace(/[\s.,;:–-]+$/u, '')} …` : kurz
}

export interface Zeilenfund {
  /** Herausgeschnittene Stuecke und ihre Stelle im sauberen Text. */
  stuecke: { at: number; text: string }[]
  /** Neue Wuensche (Text). */
  neu: string[]
  /** Was das Modell zu schon bekannten Wuenschen sagt. */
  stand: { id: string; stand: 'erledigt' | 'nicht' }[]
}

/**
 * Strom-Filter: gibt den Text ohne die Zeilen fuer Forge weiter und haelt nur so viel zurueck, wie fuer die Entscheidung noetig ist.
 * leseZeilen nutzt denselben Filter - Strom, Verlauf und App zeigen dadurch immer dasselbe. Als Zeile zaehlt nur, was am Zeilenanfang oder
 * hinter einem fertigen Satz steht, nie etwas in einem Codeblock. „Erledigt: …“ und „Nicht geschafft: …“ zaehlen nur, wenn sie einen bekannten
 * Wunsch nennen; steht noch anderes in der Zeile, bleibt sie sichtbar.
 */
export class ZeilenFilter implements Zeilenfund {
  readonly stuecke: { at: number; text: string }[] = []
  readonly neu: string[] = []
  readonly stand: { id: string; stand: 'erledigt' | 'nicht' }[] = []
  private buf = ''
  private zeile = ''
  private zaun = false
  private len = 0

  constructor(private readonly wuensche: readonly Pick<Wunsch, 'id' | 'text' | 'stand'>[] = []) {}

  push(t: string): string { this.buf += t; return this.lauf(false) }
  flush(): string { return this.lauf(true) }

  private lauf(ende: boolean): string {
    let out = ''
    const raus = (n: number): void => {
      const t = this.buf.slice(0, n)
      this.buf = this.buf.slice(n)
      out += t
      this.len += t.length
      if (t === '\n') {
        if (/^\s*(?:```|~~~)/.test(this.zeile)) this.zaun = !this.zaun
        this.zeile = ''
      } else this.zeile += t
    }
    while (this.buf) {
      const anfang = !this.zeile.trim()
      if (!this.zaun && (anfang || SATZENDE.test(this.zeile.slice(-12)))) {
        const k = this.kopf(ende)
        if (k === 'warte') break
        if (k) {
          const nl = this.buf.indexOf('\n')
          if (nl < 0 && !ende && this.buf.length < ZEILE_MAX) break
          const zeile = nl < 0 ? this.buf : this.buf.slice(0, nl)
          if (zeile.length < ZEILE_MAX && this.werte(k.art, zeile.slice(k.len))) {
            // Am Zeilenanfang geht der Zeilenumbruch mit, sonst bliebe eine leere Zeile stehen
            const n = zeile.length + (anfang && nl >= 0 ? 1 : 0)
            this.stuecke.push({ at: this.len, text: this.buf.slice(0, n) })
            this.buf = this.buf.slice(n)
            continue
          }
          raus(zeile.length) // gewoehnlicher Text: die ganze Zeile auf einmal
          continue
        }
      }
      // Stueck fuer Stueck (Umbruch, Leerraum, Wort) - nach jedem kann eine Zeile fuer Forge beginnen
      raus(/^(?:\n|[^\S\n]+|\S+)/.exec(this.buf)![0].length)
    }
    return out
  }

  /** Beginnt hier eine Zeile fuer Forge? len = bis hinter den Doppelpunkt, 'warte' = noch nicht zu entscheiden. */
  private kopf(ende: boolean): { art: Art; len: number } | 'warte' | null {
    const vor = VORNE.exec(this.buf)![0].length
    const rest = this.buf.slice(vor).toLowerCase()
    if (!rest) return ende || vor > 12 ? null : 'warte'
    for (const [wort, art] of KOEPFE) {
      if (rest.length < wort.length) {
        if (!ende && wort.startsWith(rest)) return 'warte'
        continue
      }
      if (!rest.startsWith(wort)) continue
      const m = /^[ \t]*[*_`]*[ \t]*(?::|[–-](?=[ \t]))[ \t]*[*_`]*/.exec(rest.slice(wort.length))
      if (m) return { art, len: vor + wort.length + m[0].length }
      if (!ende && /^[ \t*_`–-]{0,6}$/.test(rest.slice(wort.length))) return 'warte'
    }
    return null
  }

  /** true = die Zeile war nur fuer Forge und faellt weg. */
  private werte(art: Art, wert: string): boolean {
    if (art === 'dazu') {
      const t = wunschText(wert)
      if (t && !this.neu.some((x) => falte(x) === falte(t)) && !this.wuensche.some((w) => w.stand === 'offen' && falte(w.text) === falte(t))) this.neu.push(t)
      return true
    }
    const alle = this.wuensche.filter((w) => nennt(wert, w.text))
    // „Erledigt: Knopf grün färben“ meint nicht auch den Wunsch „Knopf“: von mehreren zaehlt nur der genauere
    const treffer = alle.filter((w) => !alle.some((v) => v !== w && echterTeil(worte(w.text), worte(v.text))))
    if (!treffer.length) return false
    const bekannt = treffer.flatMap((w) => worte(w.text))
    const rest = worte(wert).filter((x) => !bekannt.some((y) => gleich(x, y)))
    if (art === 'erledigt') {
      // Nie mehr behaupten, als dasteht: „Erledigt: Tabelle, der grüne Knopf fehlt noch“ ist kein Erledigt. Steht eine Einschraenkung, eine Frage
      // oder viel anderes in der Zeile, bleibt sie gewoehnlicher Text und der Wunsch neutral.
      const roh = (falte(wert).match(/[\p{L}\p{N}]+/gu) ?? []).filter((x) => !treffer.some((w) => (falte(w.text).match(/[\p{L}\p{N}]+/gu) ?? []).some((y) => gleich(x, y))))
      if (wert.includes('?') || rest.length > REST_MAX || roh.some((x) => ABER.has(x) || /^(?:kein|nicht|unvollst|unfertig|fehl|ausstehend)/.test(x))) return false
      // Wuensche aus frueheren Auftraegen gehoeren nicht zu dieser Aufgabe: nur woertlich genannt
      const jetzt = treffer.filter((w) => w.stand === 'offen' || !rest.length)
      if (!jetzt.length) return false
      for (const w of jetzt) this.stand.push({ id: w.id, stand: art })
      return rest.length <= 1
    }
    for (const w of treffer) this.stand.push({ id: w.id, stand: art })
    return rest.length <= 1
  }
}

export interface Zeilen extends Zeilenfund { text: string }
/** Fertige Antwort: sauberer Text und was die Zeilen sagen. */
export function leseZeilen(text: string, wuensche: readonly Pick<Wunsch, 'id' | 'text' | 'stand'>[] = []): Zeilen {
  const f = new ZeilenFilter(wuensche)
  const clean = f.push(text) + f.flush()
  return { text: clean, stuecke: f.stuecke, neu: f.neu, stand: f.stand }
}

type Schnitt = NonNullable<ChatMessage['titleTag']>
/**
 * Die Zeilen fuer Forge zu den schon herausgeschnittenen Stuecken (Titel-Tag) legen. tag gilt fuer den Text VOR leseZeilen; danach zaehlen alle
 * Stellen im sauberen Text. withTitleTag setzt beides beim Senden wieder ein - byte-gleich zu dem, was das Modell geschrieben hat.
 */
export function mitZeilen(tag: Schnitt | undefined, stuecke: readonly { at: number; text: string }[]): Schnitt | undefined {
  if (!stuecke.length) return tag
  let davor = 0
  const z = stuecke.map((s) => { const roh = s.at + davor; davor += s.text.length; return { at: s.at, text: s.text, roh } })
  const teile = tag ? [{ at: tag.at, text: tag.text, in: tag.in }, ...(tag.more ?? [])] : []
  const t = teile.filter((x) => x.in !== 'reasoning').map((x) => ({
    at: x.at - z.reduce((n, s) => n + Math.max(0, Math.min(s.text.length, x.at - s.roh)), 0), text: x.text, roh: x.at
  }))
  // gleiche Stelle: das Titel-Tag stand davor (sort haelt sonst die Reihenfolge)
  const alle = [...t, ...z].sort((a, b) => a.roh - b.roh).map(({ at, text }) => ({ at, text }))
  const denk = teile.filter((x) => x.in === 'reasoning').map(({ at, text }) => ({ at, text, in: 'reasoning' as const }))
  const [erstes, ...more] = [...alle, ...denk] as { at: number; text: string; in?: 'reasoning' }[]
  return { ...erstes!, ...(more.length ? { more } : {}) }
}

// ---- 3. Anzeige ----
export interface WunschZeile {
  /** gleich = Uhr (arbeitet noch), erledigt = Haken, nicht/dazu = ruhig, ohne Farbe. */
  art: 'gleich' | 'erledigt' | 'nicht' | 'dazu'
  /** „Kommt gleich dazu“, „Erledigt“, „Nicht geschafft“, „Kam dazu“ */
  wort: string
  text: string
}
/** Ruhige Zeile unter der Antwort. laeuft = der Auftrag dieser Antwort (zwischen.runId) arbeitet noch. */
export function wunschZeile(w: Pick<Wunsch, 'text' | 'stand'>, laeuft: boolean): WunschZeile {
  if (w.stand === 'erledigt') return { art: 'erledigt', wort: 'Erledigt', text: w.text }
  if (w.stand === 'nicht') return { art: 'nicht', wort: 'Nicht geschafft', text: w.text }
  return w.stand === 'offen' && laeuft ? { art: 'gleich', wort: 'Kommt gleich dazu', text: w.text } : { art: 'dazu', wort: 'Kam dazu', text: w.text }
}
/** Alle Zeilen einer Nachricht (leer = keine). */
export const wunschZeilen = (m: Pick<ChatMessage, 'zwischen'>, laufId: string | null | undefined): WunschZeile[] =>
  (m.zwischen?.wuensche ?? []).map((w) => wunschZeile(w, !!laufId && laufId === m.zwischen!.runId))

/** Ereignis 'wunsch' in den Verlauf uebernehmen (dieselbe Liste, wenn sich nichts aendert). */
export function mitWunsch<M extends Pick<ChatMessage, 'zwischen'>>(messages: M[], e: { id: string; stand: WunschStand }): M[] {
  const i = messages.findIndex((m) => m.zwischen?.wuensche?.some((w) => w.id === e.id && w.stand !== e.stand))
  if (i < 0) return messages
  const next = messages.slice()
  const z = messages[i]!.zwischen!
  next[i] = { ...messages[i]!, zwischen: { ...z, wuensche: z.wuensche!.map((w) => (w.id === e.id ? { ...w, stand: e.stand } : w)) } }
  return next
}

/** Wuensche seit Nachricht ab, die noch nicht als erledigt gelten („Weitermachen“ nach einem unfertigen Auftrag). */
export function offeneWuensche(messages: readonly Pick<ChatMessage, 'zwischen'>[], ab: number): Wunsch[] {
  return messages.slice(Math.max(0, ab)).flatMap((m) => m.zwischen?.wuensche ?? []).filter((w) => w.stand === 'offen' || w.stand === 'dazu').map((w) => ({ ...w, stand: 'offen' as const }))
}

// ---- 4. Wartende Nachricht als Blase im Chat ----
/** Kennungen der Nachrichten, aus denen diese hier wurde (Folgeauftrag aus mehreren: alle). */
export const steerKennungen = (m: Pick<ChatMessage, 'steerId'>): string[] => m.steerId?.split(' ') ?? []
/** Was eine wartende Nachricht mitbringt (Ereignis 'steer' bzw. Schnappschuss, SteerAnzeige). */
export interface Wartend { id: string; text: string; zwischen?: true; at?: number; attachments?: string[]; images?: ChatMessage['images']; zitate?: ChatMessage['zitate'] }
/** Nachrichten, die als Blase am Ende des Chats warten. Was schon im Verlauf steht, faellt weg: Zwischen den Ereignissen message und steer
 *  injected stuende es sonst einen Augenblick doppelt da. */
export function wartendeBlasen<N extends Wartend>(notizen: readonly N[], messages: readonly Pick<ChatMessage, 'steerId'>[]): N[] {
  const l = notizen.filter((n) => n.zwischen)
  if (!l.length) return l
  const da = new Set(messages.flatMap(steerKennungen))
  return l.filter((n) => !da.has(n.id))
}
/** Die wartende Nachricht, wie sie gleich im Verlauf steht - gezeichnet wird sie mit demselben Bauteil, deshalb springt beim Einspeisen nichts. */
export const alsNachricht = (n: Wartend): ChatMessage => ({
  role: 'user', content: n.text, createdAt: n.at ?? 0, steerId: n.id, ...(n.attachments ? { attachments: n.attachments } : {}), ...(n.images ? { images: n.images } : {}), ...(n.zitate ? { zitate: n.zitate } : {})
})
/** Ab hier dauert ein Schritt so lange, dass die Blase sagt, worauf sie wartet. */
export const SCHRITT_DAUERT_MS = 3000
/** Die ruhige Angabe unter der wartenden Nachricht. schlange = der Auftrag selbst ist noch nicht dran, schritt = gerade laeuft ein laengerer Schritt. */
export const liestSatz = (o: { schlange?: boolean; schritt?: boolean }): string =>
  o.schlange ? 'Forge liest das, sobald der Auftrag dran ist' : o.schritt ? 'Forge liest das nach diesem Schritt' : 'Forge liest das gleich'
/** Fuer den Vorleser: was mit der eigenen Nachricht geschieht, danach die Antwort und jeder neue Stand ihres Wunsches. '' = nichts zu sagen. */
export function vorleseSatz(messages: readonly ChatMessage[], laufId: string | null, wartend: number, satz: string): string {
  if (wartend) return `${wartend > 1 ? `${wartend} Nachrichten warten` : 'Nachricht wartet'}. ${satz}.`
  if (!laufId) return ''
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.runId === laufId) return ''
    if (m.zwischen?.runId === laufId && m.zwischen.auf.length) return [m.content.replace(/[*_`#]+/g, '').trim().slice(0, 600), ...wunschZeilen(m, laufId).map((z) => `${z.wort}: ${z.text}.`)].filter(Boolean).join(' ')
  }
  return ''
}
