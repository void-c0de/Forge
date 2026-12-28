// Welle 78: Bremse gegen Text, der sich INNERHALB einer Modellantwort endlos wiederholt (lokale Modelle bleiben manchmal haengen und
// schreiben denselben Satz, bis max_tokens erreicht ist). Leitsatz: im Zweifel laufen lassen. Ein Fehlalarm ist viel schlimmer als eine
// spaet erkannte Schleife - es gibt noch max_tokens und den Stopp-Knopf. Gebremst wird nur, wer nachweislich feststeckt:
//   - Das ENDE des Textes ist zeichengenau derselbe Abschnitt, unmittelbar hintereinander (nur Leerraum zaehlt nicht). Aehnlich,
//     umformuliert, mit anderer Nummer oder weiter oben schon einmal gesagt gilt nie. Ein Abschnitt darf aus mehreren Saetzen bestehen.
//   - Es ist viel: MIN_MAL Wiederholungen UND MIN_ZEICHEN reine Wiederholung; der Abschnitt selbst (das erste Mal) zaehlt nicht mit.
//   - Diese Menge gilt nur fuer ganze Saetze und fuer ein einzelnes kurzes Wort: so sieht ein haengendes Modell aus. Alles andere (Codeblock,
//     Code und Daten ohne Codeblock, CSV, Nullen, leere Formulare, Checklisten, Karten aus Punkten) darf gleich aussehen: erst ab SONST_ZEICHEN.
//   - Nie in Tabellen und Werkzeug-Aufrufen.
// Alle Zeichen sind ohne Leerraum gezaehlt. Rein, ohne Node-Importe. Eingebaut ueber core/llm/gebremst.ts; was danach geschieht, steht in
// agent.ts. Etwas anderes ist loop-brake.ts: dort geht es um wiederholte Werkzeugschritte ueber mehrere Runden.

/** So oft muss der Abschnitt nach dem ersten Mal noch einmal kommen … */
export const MIN_MAL = 8
/** … ab dieser Laenge des Abschnitts reichen LANG_MAL. */
export const LANG_AB = 500
export const LANG_MAL = 6
/** So viele Zeichen muessen reine Wiederholung sein (rund eine Minute beim Zusehen): eine Atemuebung, ein Mantra, 60 Karten bleiben darunter. */
export const MIN_ZEICHEN = 6000
/** Alles, was kein Satz ist und kein einzelnes Wort unter KURZ_UNTER Zeichen. */
export const SONST_ZEICHEN = 30_000
export const KURZ_UNTER = 12
/** Laengster Abschnitt, der noch erkannt wird, und der Blick zurueck, den das braucht (das erste Mal + LANG_MAL Wiederholungen). */
const MAX_ABSCHNITT = 7000
const FENSTER = MAX_ABSCHNITT * (LANG_MAL + 1)
/** Nur alle so viele neue Zeichen nachsehen. */
const TAKT = 128
/** So lang ist eine Marke eines Werkzeug-Aufrufs hoechstens (sie kann auf zwei Stuecke verteilt ankommen). */
const MARKE_MAX = 24
const MARKE = /<\|?tool(?:_|s?>)|<function=|\[TOOL_CALLS\]|<\/tool_call>|<\/function>|"(?:arguments|parameters)"\s*:/gi

/** Fehlerfunktion von Knuth/Morris/Pratt, ein Feld fuer alle (es rechnet immer nur einer). */
const F = new Int32Array(FENSTER)

/** Buchstabe (grob, ohne Emojis und Satzzeichen). */
const buchstabe = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xaa && c < 0x2000 && c !== 0xab && c !== 0xb7 && c !== 0xbb && c !== 0xd7) || (c > 0x3040 && c < 0xd800) || (c >= 0xf900 && c < 0xfe00)
const leerraum = (c: number): boolean => c <= 32 || c === 0xa0 || c === 0x200b || c === 0x2028 || c === 0x2029 || c === 0x3000 || c === 0xfeff

/**
 * Liest EINEN Strom (Antwort oder Denktext) mit. push liefert -1 (weiterlaufen lassen) oder die Laenge des Abschnitts, der sich am Ende
 * endlos wiederholt (0 = nur noch Leerraum). Je Stueck konstanter Aufwand: hoechstens eine Pruefung ueber ein festes Fenster.
 */
export class WiederholungsWache {
  private readonly buf = new Uint16Array(2 * FENSTER)
  private readonly satz = new Uint8Array(2 * FENSTER) // 1 = hier endet ein Satz
  private ende = 0 // Zeichen im Puffer
  private neu = 0 // davon noch nicht geprueft
  private leer = 0 // Leerraum am Stueck
  private amStueck = 0 // Zeichen seit dem letzten Leerraum (oder Zeichen ausserhalb von ASCII)
  private rest = '' // Ende des letzten Stuecks (geteilte Marke)
  private werkzeug: '' | 'block' | 'json' = ''
  // aktuelle Zeile
  private anfang = true // bisher nur Leerraum, „>“ oder Aufzaehlungszeichen
  private zaun = 0 // Zeichen des Code-Zauns (` oder ~)
  private zaunLang = 0
  private zaunRest = 0 // 1 = danach kam noch etwas, 2 = danach kam noch ein Backtick
  private tabelle = false
  private vorTabelle = false // letzte nicht leere Zeile
  private zeileLeer = true
  private worte = 0
  // offener Codeblock
  private code = 0
  private codeLang = 0
  // Ergebnis von istText je Abschnittslaenge (eine Pruefung lang)
  private textFuer = 0
  private textJa = false

  push(t: string): number {
    this.marken(t)
    if (this.werkzeug) return -1
    for (let i = 0; i < t.length; i++) this.zeichen(t.charCodeAt(i))
    if (this.tabelle || this.vorTabelle) return -1
    if (this.leer >= (this.code ? SONST_ZEICHEN : MIN_ZEICHEN)) return 0
    if (this.neu < TAKT || this.ende <= MIN_ZEICHEN) return -1
    this.neu = 0
    return this.abschnitt()
  }

  /** Text-Aufrufe (<tool_call>…, <function=…>, JSON mit "arguments") sind Dateiinhalte und Befehle: dort nie, danach von vorn zaehlen. */
  private marken(t: string): void {
    const s = this.rest + t
    for (const m of s.matchAll(MARKE)) {
      if (m.index + m[0].length <= this.rest.length) continue // schon beim letzten Stueck gesehen
      if (m[0].startsWith('</')) { if (this.werkzeug === 'block') { this.werkzeug = ''; this.ende = this.neu = this.leer = 0 } }
      else if (this.werkzeug !== 'json') this.werkzeug = m[0].startsWith('"') && !this.werkzeug ? 'json' : 'block'
    }
    this.rest = s.slice(-MARKE_MAX)
  }

  private zeichen(c: number): void {
    if (leerraum(c)) {
      if (!this.leer) this.satzende(c === 10)
      if (c === 10) this.zeilenende()
      this.leer++
      this.amStueck = 0
      return
    }
    if (this.leer) this.worte++
    this.leer = 0
    this.amStueck = c > 127 ? 0 : this.amStueck + 1
    this.zeileLeer = false
    if (c === 124 || (c > 0x2501 && c < 0x2580 && c !== 0x2550)) this.tabelle = true // | und Rahmen wie │ ├ ┼ (nicht ─ und ═: Trennlinien)
    if (this.anfang) {
      if (c === 96 || c === 126) { this.anfang = false; this.zaun = c; this.zaunLang = 1 }
      else if (c !== 62 && c !== 45 && c !== 42 && c !== 43) this.anfang = false // > - * +
    } else if (this.zaunLang) {
      if (c === this.zaun && !this.zaunRest) this.zaunLang++
      else this.zaunRest = c === 96 || this.zaunRest === 2 ? 2 : 1
    }
    if (this.ende === this.buf.length) { this.buf.copyWithin(0, this.ende - FENSTER); this.satz.copyWithin(0, this.ende - FENSTER); this.ende = FENSTER }
    this.satz[this.ende] = c === 0x3002 || c === 0xff01 || c === 0xff1f || c === 0x964 ? 1 : 0 // 。！？।: dahinter steht kein Leerraum
    this.buf[this.ende++] = c
    this.neu++
  }

  private zeilenende(): void {
    if (this.zaunLang >= 3) {
      if (!this.code) { if (this.zaunRest < 2) { this.code = this.zaun; this.codeLang = this.zaunLang } }
      else if (this.zaun === this.code && this.zaunLang >= this.codeLang && !this.zaunRest) this.code = 0
    }
    if (!this.zeileLeer) this.vorTabelle = this.tabelle
    this.tabelle = false
    this.zeileLeer = this.anfang = true
    this.zaunLang = this.zaunRest = this.worte = 0
  }

  /** Leerraum nach „.“, „!“, „?“ oder „…“ (auch mit Klammer oder Anfuehrungszeichen dahinter), aber nicht nach „1.“. Am Zeilenende auch „:“,
   *  wenn davor ein paar Worte stehen („Ich lese jetzt die Datei:“, nicht „Datum:“). */
  private satzende(zeile: boolean): void {
    for (let i = this.ende - 1; i >= 0 && i > this.ende - 4; i--) {
      const c = this.buf[i]!
      if (c === 46 || c === 33 || c === 63 || c === 0x2026 || c === 0x61f || (c === 58 && zeile && this.worte > 2)) {
        const vor = i ? this.buf[i - 1]! : 0
        if (c !== 46 || vor < 48 || vor > 57) this.satz[this.ende - 1] = 1
        return
      }
      if (buchstabe(c)) return
    }
  }

  /** Vom Ende her gelesen ist die Wiederholung ein Anfang mit kleinster Periode p; k = wie viele Zeichen davon reine Wiederholung sind. */
  private abschnitt(): number {
    const { buf, ende } = this
    this.textFuer = 0
    const n = Math.min(ende, FENSTER)
    let k = 0
    for (let i = 1; i < n; i++) {
      const c = buf[ende - 1 - i]
      while (k > 0 && c !== buf[ende - 1 - k]) k = F[k - 1]!
      if (c === buf[ende - 1 - k]) k++
      F[i] = k
      const p = i + 1 - k
      if (p > MAX_ABSCHNITT) return -1
      if (k < MIN_ZEICHEN || k < p * (p >= LANG_AB ? LANG_MAL : MIN_MAL)) continue
      if (k >= SONST_ZEICHEN || (!this.code && this.istText(p))) return p
    }
    return -1
  }

  /** Ganze Saetze oder ein einzelnes kurzes Wort - keine Daten, kein Code ohne Codeblock, kein Formular, keine Liste aus Stichworten. */
  private istText(p: number): boolean {
    if (this.textFuer === p) return this.textJa
    this.textFuer = p
    this.textJa = false
    if (this.amStueck > p) return false // ohne jeden Leerraum: Base64, Quellkarten
    let worte = 0
    let satz = 0
    for (let i = this.ende - p; i < this.ende; i++) {
      const c = this.buf[i]!
      if (c === 123 || c === 125 || c === 60 || c === 62 || c === 59) return false // { } < > ;
      if (buchstabe(c)) worte++
      satz |= this.satz[i]! | this.satz[i - 1]! // das letzte Zeichen weiss noch nicht, ob Leerraum folgt - dafuer eins davor
    }
    this.textJa = satz ? worte >= p * 0.6 : p < KURZ_UNTER && worte === p
    return this.textJa
  }
}

export interface Gekuerzt {
  /** Alles vor der Wiederholung und der Abschnitt einmal. */
  text: string
  /** Nur was davor stand (leer = die Antwort bestand allein aus dem Abschnitt). */
  davor: string
}

/** Endlose Wiederholung am Ende auf ein Mal kuerzen; p = Laenge des Abschnitts laut WiederholungsWache. */
export function kuerzeWiederholung(text: string, p: number): Gekuerzt {
  if (p <= 0) { const t = text.trimEnd(); return { text: t, davor: t } }
  const pos = new Int32Array(text.length)
  let n = 0
  for (let i = 0; i < text.length; i++) if (!leerraum(text.charCodeAt(i))) pos[n++] = i
  const z = (j: number): number => text.charCodeAt(pos[j]!)
  let j = n - 1 - p
  while (j >= 0 && z(j) === z(j + p)) j--
  const davor = text.slice(0, pos[j + 1] ?? 0).trimEnd()
  // Der erste Abschnitt endet bei j + p. Endet das Wort davor zufaellig gleich, liegt das ein paar Zeichen zu frueh: bis zum Satz- oder
  // Zeilenende weiter, sonst bis zum Wortende, hoechstens einen Abschnitt.
  let schluss = j + p
  let wort = -1
  let satz = -1
  for (let x = schluss; x < Math.min(schluss + p, n - 1) && satz < 0; x++) {
    const luecke = text.slice(pos[x]! + 1, pos[x + 1])
    if (!luecke) continue
    if (wort < 0) wort = x
    if (luecke.includes('\n') || /[.!?…:;][)\]"“”'»*_`]*$/.test(text.slice(Math.max(0, pos[x]! - 3), pos[x]! + 1))) satz = x
  }
  if (satz >= 0) schluss = satz
  else if (wort >= 0) schluss = wort
  else if ((z(schluss) & 0xfc00) === 0xd800) schluss++ // kein halbes Emoji
  return { text: text.slice(0, pos[schluss]! + 1), davor }
}

/** Hoert der Text wie eine ganze Antwort auf? Nicht mitten in einer Aufzaehlung, einer Ueberschrift, einem Codeblock oder einem Satz. */
export function klingtFertig(text: string): boolean {
  if (text.lastIndexOf('<think>') > text.lastIndexOf('</think>')) return false // Server ohne eigenen Denk-Kanal: das war noch Nachdenken
  const zeilen = text.trim().split('\n')
  const letzte = zeilen[zeilen.length - 1] ?? ''
  if (zeilen.filter((l) => /^\s*(?:```|~~~)/.test(l)).length % 2) return false
  if (/^\s*(?:```|~~~)\s*$/.test(letzte)) return true
  if (/^\s*(?:#{1,6}\s|[-*+•]\s|\d+[.)]\s|\|)/.test(letzte)) return false
  return /(?:[.!?…]["“”'»)\]*_`]*|\p{Extended_Pictographic}\uFE0F?)\s*$/u.test(letzte)
}

// ---- Hat der Benutzer selbst Wiederholung verlangt? Dann ist die Bremse fuer diesen Auftrag aus. ----
const SCHREIB = /(?<![\p{L}])(?:schreib|gib|gebe|sag|wiederhol|druck|tipp|nenn|zähl|zaehl|erzeug|generier|füll|fuell|kopier|print|write|say|repeat|output|type|generate|fill)(?:e|en)?(?![\p{L}])/iu
const OFT = /(?<![\p{L}\d.,])(?:\d{2,}|\d{1,3}(?:\.\d{3})+|[6-9]|sechs|sieben|acht|neun|zehn|zwölf|zwanzig|dreißig|vierzig|fünfzig|\p{L}*hundert|\p{L}*tausend|six|seven|eight|nine|ten|twenty|fifty|hundred|thousand)\s*[-–]?\s*(?:mal|x|×|times)(?![\p{L}])(?!\s*\d)|(?<![\p{L}\d.,])\d[\d.]*\s+(?:gleiche|identische|dieselbe|same|identical|nullen|einsen|leerzeichen|sternchen|punkte|striche|zeros|ones)\p{L}*|lorem ipsum|(?<![\p{L}])(?:blind|füll|fuell|platzhalter|dummy)[- ]?texte?(?![\p{L}])/iu
// Ab 20 zaehlt es auch ohne Schreib-Wort: „200x hallo bitte“, „mach mal 300 mal …“, „100 Einladungskarten“, „spam mir …“, „eine Seite voll mit …“
const AB_20 = String.raw`(?<![\p{L}\d.,])(?:[2-9]\d|\d{3,}|\d{1,3}(?:\.\d{3})+|zwanzig|dreißig|vierzig|fünfzig|\p{L}*hundert|\p{L}*tausend|twenty|fifty|hundred|thousand)`
const VIEL = [
  AB_20 + String.raw`\s*[-–]?\s*(?:mal|x|×|times)(?!\p{L})(?!\s*\d|\s+(?:schnell|langsam|größ|klein|mehr|besser|so|fast|slow|bigg|larg|small|more)\p{L}*)`,
  AB_20 + String.raw`\s+(?:\p{L}+\s+){0,2}(?:kopien|exemplare|etiketten|\p{L}+karten|aufkleber|copies|labels)(?!\p{L})`,
  AB_20 + String.raw`\s+(?:(?:leere|gleiche|empty)\p{L}*\s|(?:\p{L}+\s+)?(?:zeilen|lines)[^.!?]{0,60}(?:gleich|leer|selb|same|identi))`,
  String.raw`(?<!\p{L})(?:spam(?:me)?\s+(?:mir|mich)|(?:seite|bildschirm)\s+(?:voll|mit\s+(?:de[mn]\s+(?:wort|satz)|„))|auf\s+eine\s+ganze\s+seite)(?!\p{L})`
].map((r) => new RegExp(r, 'iu'))
/** „Der Test lief 200 mal gut“, „du hast das schon 50 mal geschrieben“ */
const SCHON = /(?<![\p{L}])(?:ha(?:be|st|t|ben|tte\p{L}*)|lief\p{L}*|war\p{L}*|wurde\p{L}*|schon|ha[sd]|have|was|were|ran|already)(?![\p{L}])/iu
const ENDLOS = /(?<![\p{L}])(?:immer wieder|immer und immer|endlos\p{L}*|unendlich\p{L}*|ohne (?:ende|pause)|pausenlos|ununterbrochen|nonstop|dauerschleife|so oft (?:du|wie)|möglichst oft|bis ich stop\p{L}*|over and over|forever|endless\p{L}*|infinite\p{L}*|as (?:often|many times) as)(?![\p{L}])/iu
const NICHT = /(?<![\p{L}])(?:nicht|nie|niemals|kein\p{L}*|not|\p{L}+n['’]t|never)(?![\p{L}])/iu
const NICHT_DIREKT = /(?<![\p{L}])(?:nicht|nie|niemals|kein\p{L}*|not|\p{L}+n['’]t|never)\s+(?:(?:mehr|immer|gleich|so|schon)\s+)?$/iu
const HOER_AUF = /(?<![\p{L}])(?:hör\p{L}*|hoer\p{L}*|stop)(?![\p{L}])/iu
/** „schreib 200-mal …“, „wiederhole das endlos“, „100 gleiche Zeilen“, „Blindtext“. „Schreib nicht immer wieder dasselbe“ zaehlt nicht. */
export function verlangtWiederholung(auftrag: string): boolean {
  // Was wiederholt werden soll, steht oft in Anfuehrungszeichen und darf „nicht“ enthalten („Ich darf nicht schwätzen“)
  const text = auftrag.slice(0, 20_000).replace(/„[^“”"\n]{1,300}[“”"]|“[^”\n]{1,300}”|"[^"\n]{1,300}"|»[^«\n]{1,300}«|(?<![\p{L}])'[^'\n]{1,300}'(?![\p{L}])/gu, '„…“')
  return text.split(/(?<=[.!?])\s+|\n+/).some((s) => {
    const gewollt = (r: RegExp): boolean => { const m = r.exec(s); if (!m) return false; const vor = s.slice(0, m.index); return !NICHT_DIREKT.test(vor) && !HOER_AUF.test(vor) }
    if (!SCHON.test(s) && VIEL.some(gewollt)) return true
    if (!SCHREIB.test(s)) return false
    if (gewollt(OFT)) return true
    const endlos = ENDLOS.exec(s)
    return !!endlos && !NICHT.test(s.slice(0, endlos.index)) && !HOER_AUF.test(s)
  })
}

// ---- Hinweise ans Modell (eigene Nachricht nach der gekuerzten Antwort) ----
export const HARNESS_WIEDERHOLUNG_PREFIX = '[Harness] Wiederholung'
/** nr = zum wievielten Mal ohne Fortschritt; beim zweiten Mal ein anderer naechster Schritt, ab WIEDERHOLUNG_HALT nur der Vermerk, dass der
 *  Auftrag anhaelt (danach folgt die Endzeile, und Vorlagen wie die von Mistral verlangen, dass sich die Rollen abwechseln). gespraech = ohne Werkzeuge. */
export function wiederholungsHinweis(nr: number, o: { denken: boolean; gespraech: boolean }): string {
  const was = o.denken ? 'Dein Nachdenken hat sich nur noch wörtlich wiederholt und wurde beendet.' : 'Deine Antwort hat sich am Ende nur noch wörtlich wiederholt und wurde dort beendet. Alles davor steht schon da, schreib es nicht noch einmal.'
  const weiter = nr >= WIEDERHOLUNG_HALT ? 'Der Auftrag hält hier an, der Benutzer entscheidet, wie es weitergeht.' : o.gespraech
    ? nr < 2 ? (o.denken ? 'Antworte jetzt direkt.' : 'Schreib nur noch, was an der Antwort fehlt.') : 'Geh es anders an: Fass in höchstens drei Sätzen zusammen, was noch fehlt, und hör dann auf.'
    : nr < 2 ? 'Mach genau dort weiter, jetzt direkt mit dem nächsten Tool-Call. Ist alles getan, schließe mit ## Fertig ab.' : 'Lass diese Stelle aus und nimm einen anderen nächsten Schritt: Lies eine Datei neu, teile die Arbeit in kleinere Stücke oder nutze ein anderes Werkzeug. Kommst du nicht weiter, schließe mit ## Fertig ab und nenne in einem Satz, was offen ist.'
  return `${HARNESS_WIEDERHOLUNG_PREFIX}${nr < 2 ? '' : nr < WIEDERHOLUNG_HALT ? ' (zum zweiten Mal)' : ' (zum dritten Mal)'}: ${was} ${weiter}`
}
/** Ab so vielen Malen ohne Fortschritt haelt der Auftrag an (Grund 'loop', Karte mit „Weiter“). */
export const WIEDERHOLUNG_HALT = 3
/** Endgrund dazu (runEndText, Grund 'loop'). */
export const WIEDERHOLUNG_ENDE = `Das Modell ist ${WIEDERHOLUNG_HALT}-mal nacheinander bei demselben Text hängen geblieben, ohne dass dazwischen etwas fertig wurde. Forge hat den Auftrag angehalten.`
