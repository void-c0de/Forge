// Welle 74: vorlaeufiger Chat-Titel aus den eigenen Worten - fuer lockere deutsche Nachrichten (klein geschrieben, ohne Satzzeichen,
// Tippfehler, Fluchen, englische Brocken). Rein und ohne Modell. Grundsatz: lieber KEIN Titel („Neuer Chat“) als ein halber Satz - der
// richtige Titel kommt kurz danach vom Modell.
//
// Vorgehen: Woerter vereinheitlichen und Fuellwoerter streichen -> in Teilsaetze trennen -> je Teilsatz Ding und Taetigkeit suchen
// (Auftrag, Problem, Frage, reine Nennung) -> der beste Teilsatz gewinnt. „bau mir ne app wo ich ausgaben eintragen kann“ ->
// „App: Ausgaben eintragen“, „das sieht kacke aus mach mal die farben anders“ -> „Farben ändern“.

import { ARTIKEL, AUFGELOEST, BINDEWORT, DING, EIGENSCHAFT, EINHEIT, FEHLERWORT, FRAGEWORT, FUELLWORT, FUERWORT, GETRENNT, HAESSLICH, NAMEN, NORMAL, NURMIT, PASSIERT, RICHTUNG, TUWORT, VERHAELTNIS, VORSILBE, ZUSTAND, type Tun } from './title-woerter'

export const TITEL_WOERTER_MAX = 6
export const TITEL_ZEICHEN_MAX = 42

/** Ein Wort: n = klein und vereinheitlicht, o = wie geschrieben (bzw. vereinheitlicht), p = Satzzeichen dahinter. */
interface W { n: string; o: string; p: string; datei?: boolean; anfang?: boolean; /** „alle links“: hier doch ein Ding. */ ding?: boolean }

const GRUSS = new Set('hallo hallöchen hi hey huhu moin moinsen servus na guten morgen abend tag grüß gruß hello dear forge kollege kumpel chef leute freunde'.split(' '))
/** „hallo moiin“, „hallooo“, „heyyy“ */
const GRUSS_FORM = /^(?:mo+i+n+(?:g|s|sen)?|ha+l+o+(?:chen)?|he+y+a*|hi+|hu+hu+|servu+s+|tach|jo+|yo+|na+)$/
const istGruss = (n: string): boolean => GRUSS.has(n) || GRUSS_FORM.test(n)
const MODAL = new Set('kannst könntest würdest magst willst kann könnte könnten könnt können will wollen möchte möchten muss müsste musst müssen soll sollst sollte sollen brauche brauchen bräuchte benötige hätte hätten würde würden werde wird lass lasst wäre suche wünsche darf dürfen hab habe haben versuche versuch'.split(' '))
/** Eigene Wuensche ohne Taetigkeit am Ende: „ich brauche ein …“. */
const WUNSCH = new Set('will wollen möchte möchten brauche brauchen bräuchte benötige hätte hätten suche wünsche'.split(' '))
const VERWEIS = new Set('wo was womit wodurch das die der den dem welches welche welcher welchen'.split(' '))
const NEBEN = new Set('damit sodass weil wenn obwohl während bis bevor nachdem sonst denn ob falls sobald because if when while since'.split(' '))
/** Woerter, die ein Ding nur schmuecken - im Titel ueberfluessig. */
const SCHMUCK = /^(?:klein|neu|ganz|gut|einfach|schön|cool|richtig|simpel|simpl|nett|geil|fett|krass|schnell|eigen|bestimmt|gewiss|entsprechend|aktuell|jetzig|ander|besser|verschieden|komisch|blöd|dumm|doof|scheiß|kack|verdammt|normal|vernünftig|ordentlich|hübsch|kurz|lang|groß|viel|paar|ganze|komplett|fertig)(?:e|en|er|es|em|re|ren)?$/u
/** „in nem ordner“, „in meinem projekt“: sagt im Titel nichts. */
const ORT_LEER = new Set('ordner projekt programm code datei dateien app pc rechner verzeichnis system anhang seite unterordner forge computer desktop'.split(' '))
/** Dinge, die man baut - auch allein ein Auftrag („ich brauche ne app“ -> „App bauen“). */
const BAUBAR = /(?:app|programm|tool|script|skript|spiel|webseite|website|homepage|landingpage|shop|bot|plugin|addon|mod|erweiterung|rechner|konverter|umrechner|timer|editor|player|dashboard|tetris|snake|pong|sudoku|schach|viergewinnt|generator|quiz|trainer|formular|datenbank|api|server|blog)$/u
/** Hauptwoerter am Wortende, die ein unbekanntes langes Wort sicher zum Ding machen („ausgabenliste“, „vokabeltrainer“). */
const ENDUNG = /(?:ung|ungen|heit|heiten|keit|keiten|schaft|tion|tionen|ismus|ist|tät|täten|ment|ments|chen|ling|nis|nisse|thek|gramm|gramme)$/u
const KEIN_CHEN = /schen$/ // „falschen“ ist keine Verkleinerung
const SUFFIXE = Object.keys(DING).filter((d) => d.length >= 4 && !d.includes('-')).sort((a, b) => b.length - a.length)
const EIG_TUN: Record<string, string> = { größer: 'vergrößern', kleiner: 'verkleinern', schneller: 'beschleunigen', anders: 'ändern', schöner: 'verschönern', hübscher: 'verschönern', besser: 'verbessern', einfacher: 'vereinfachen', kürzer: 'kürzen', länger: 'verlängern', heil: 'reparieren', ganz: 'reparieren', weg: 'entfernen', sauber: 'aufräumen', moderner: 'modernisieren', neu: 'neu machen' }
const TUN_ANZEIGE: Record<string, string> = { machen: 'erstellen', basteln: 'bauen', zaubern: 'bauen', proggen: 'programmieren', coden: 'programmieren', zusammenbauen: 'bauen', designen: 'gestalten', aufbauen: 'aufbauen' }
/** Taetigkeiten, die nur zum Reden gehoeren - kein Thema. */
const LEER_TUN = new Set('anzeigen ansehen suchen finden lesen benutzen lösen testen prüfen starten schauen gucken sehen spielen erklären lernen laden'.split(' '))

const DATEI_RE = /^(?:[a-z]:)?[\w.~@$\\/-]*[\w)\]-]\.(?:[a-z][a-z0-9]{0,5}|7z|mp3|mp4|m4a)$/i
const istDatei = (s: string): boolean => (DATEI_RE.test(s) && !/^(?:z\.b|d\.h|u\.a|bzw\.|node\.js|next\.js|vue\.js|e\.g|i\.e)$/i.test(s) && !/^\d+\.\d/.test(s) && !/^\p{Lu}?\p{Ll}+\.\p{Lu}/u.test(s)) || /^\.{0,2}[\\/][\w.-]+[\\/]/.test(s)
const letzterTeil = (s: string): string => s.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || s

function worte(text: string): W[] {
  const out: W[] = []
  const grenze = (p: string): void => { const l = out[out.length - 1]; if (l && !l.p) l.p = p }
  for (const roh of text.split(/\s+/)) {
    if (!roh) continue
    if (/^https?:\/\//i.test(roh) || /^www\./i.test(roh)) { grenze(','); continue }
    const m = /^[("'„“”»«`*_[\]{}]*(.*?)([)"'“”»«`*_\]{},.;:!?…–-]*)$/u.exec(roh)
    const kern = (m?.[1] ?? '').replace(/([\p{L}\p{N}_])\($/u, '$1()') // „sub()“ bleibt ganz
    const p = /[,.;:!?…–]/.exec(m?.[2] ?? '')?.[0] ?? (/^[-–]+$/.test(roh) ? '–' : '')
    if (!kern || !/[\p{L}\p{N}]/u.test(kern)) { if (p) grenze(p); continue }
    if (istDatei(kern)) { out.push({ n: kern.toLowerCase(), o: letzterTeil(kern), p, datei: true }); continue }
    const klein = kern.toLowerCase().replace(/[’`´]/g, "'")
    const ersatz = NORMAL[klein] ?? (/^\p{L}{2,}'s$/u.test(klein) ? klein.replace("'s", ' es') : '')
    const teile = ersatz ? ersatz.split(' ') : [kern]
    teile.forEach((t, i) => out.push({ n: t.toLowerCase(), o: ersatz ? t : kern, p: i === teile.length - 1 ? p : '' }))
  }
  if (out[0]) out[0].anfang = true
  for (let i = 1; i < out.length; i++) if (/[.!?:…]/.test(out[i - 1].p)) out[i].anfang = true
  return out
}

/** Schreibt der Benutzer Hauptwoerter gross? Dann gilt seine Schreibweise. */
let gepflegt = false

const endungen = new Map<string, string>()
function dingEndung(n: string): string {
  if (n.length < 6) return ''
  let e = endungen.get(n)
  if (e === undefined) {
    if (endungen.size > 2000) endungen.clear()
    endungen.set(n, (e = SUFFIXE.find((s) => n.length > s.length + 1 && n.endsWith(s)) ?? ''))
  }
  return e
}
const grossGeschrieben = (w: W): boolean => /^\p{Lu}/u.test(w.o) && !w.anfang && gepflegt
const zu = (w: W): boolean => FUERWORT.has(w.n) || VERHAELTNIS.has(w.n) || BINDEWORT.has(w.n) || FRAGEWORT.has(w.n) || MODAL.has(w.n) || ARTIKEL.has(w.n) || PASSIERT.has(w.n) || EIGENSCHAFT.has(w.n) || HAESSLICH.has(w.n) || ZUSTAND.has(w.n) || (RICHTUNG.has(w.n) && !w.ding) || NEBEN.has(w.n) || istGruss(w.n) || w.n in AUFGELOEST || /^(?:nicht|kein|keine|keinen|mehr|nur|sehr|immer|nie|oft|dass|zu|gleiche|gleichen|selbe|selben|andere|anderen|ganze|ganzen)$/.test(w.n)
/** Kuerzel ohne Selbstlaut („kv“, „plz“) schreibt man gross. */
/** Grundform eines Tuworts. */
const INF = /(?:en|ern|eln)$/
const kuerzel = (n: string): boolean => /^[bcdfghjklmnpqrstvwxz]{2,4}$/.test(n) && !/^(?:ms|px|mb|gb|kb|tb|std|str|bzw|ggf|usw|etc|hm|hmm|pls|plz|thx|btw|wtf|lg|vg|mfg|ne|nn|pf|sry|kp|np|bg|rn|tbh|vs|nr|dr)$/.test(n)
/** „mit guten filmen“, „in den listen“ */
const mehrzahl = (n: string): boolean => n.length >= 5 && n.endsWith('n') && n.slice(0, -1) in DING && !TUWORT.has(n)
/** Sicher ein Hauptwort bzw. Name. */
function nomen(w: W | undefined): boolean {
  if (!w) return false
  if (RICHTUNG.has(w.n) && !w.ding) return false
  if (w.datei || w.n in NAMEN || w.n in DING || kuerzel(w.n) || mehrzahl(w.n)) return true
  if (zu(w)) return false
  if (/^\p{Ll}+\p{Lu}/u.test(w.o) || /^\p{L}{2,}\/\p{L}{2,}$/u.test(w.o)) return true // useEffect, async/await
  if (grossGeschrieben(w) || /^\p{Lu}[\p{Lu}\d]+$/u.test(w.o)) return true
  if (w.n.includes('-') && w.n.split('-').some((x) => x in NAMEN || x in DING || !!dingEndung(x))) return true
  if (TUWORT.has(w.n)) return false
  return !!dingEndung(w.n) || (w.n.length >= 6 && ENDUNG.test(w.n) && !KEIN_CHEN.test(w.n))
}
const offen = (w: W | undefined): boolean => !!w && w.n.length >= 3 && !zu(w) && !TUWORT.has(w.n) && !VORSILBE.has(w.n) && /\p{L}/u.test(w.n)
const beiwort = (w: W | undefined): boolean => offen(w) && !nomen(w) && /(?:e|en|er|es|em)$/.test(w!.n)

const gross1 = (s: string): string => s.charAt(0).toLocaleUpperCase('de-DE') + s.slice(1)
function zeig(w: W, hauptwort = false): string {
  if (w.datei) return w.o
  if (ZUSTAND.has(w.n) || EIGENSCHAFT.has(w.n) || (RICHTUNG.has(w.n) && !w.ding)) return w.n
  if (NAMEN[w.n]) return NAMEN[w.n]
  if (DING[w.n]) return DING[w.n]
  if (kuerzel(w.n)) return w.n.toUpperCase()
  if (mehrzahl(w.n)) return gross1(w.n)
  if (gepflegt || /\p{Lu}.*\p{Lu}|\p{Ll}\p{Lu}/u.test(w.o)) return hauptwort && /^\p{Ll}+$/u.test(w.o) && !gepflegt ? gross1(w.o) : w.o
  if (w.n.includes('-')) return w.n.split('-').map((x) => NAMEN[x] ?? DING[x] ?? (hauptwort ? gross1(x) : x)).join('-')
  return hauptwort || nomen(w) ? gross1(w.n) : w.n
}

const BEFEHLSNAMEN = /^(?:npm|npx|git|pip|cargo|docker-compose|yarn|pnpm|make|gradlew|mvn)$/
const ENGLISCH = /^(?:dark|light|mode|logs?|console|open|source|machine|learning|game|boy|pull|request|requests|run|time|real|night|rate|limit|unit|main|menu|key|keys|token|tokens|access|raspberry|grid|router|native)$/
/** Diese Woerter haengen sich an das davor („snake spiel“, „excel tabelle“, „friseur salon“). */
const ANHANG = /^(?:apps?|programm|spiel|tool|scripts?|skripte?|bot|server|client|seite|webseite|website|shop|liste|listen|tabellen?|datei|dateien|ordner|datenbank|cache|container|mode|modus|logs?|salon|plugin|trainer|rechner|player|editor|key|token|api|regler|menü|button|leiste|feld|fenster|parser|test|tests|dashboard|karte|generator|generatoren|effekte?|makros?|kürzel|kontrast|abstand|manager|tracker|downloader|viewer|code|requests?|commits?|branch|sensor|kamera|hausaufgaben|passwort|pi|grid|boot)$/
/** „die klasse player“, „der ordner fotos“, „das wort benutzer“: der Name dahinter, ohne Bindestrich. */
const APPOSITION = /^(?:klasse|funktion|methode|variable|ordner|branch|datei|wort)$/
const zusammen = (a: W, b: W): boolean => !a.datei && !b.datei && (APPOSITION.test(a.n) || a.n === 'live' || (a.n === 'fehler' && /\d$/.test(b.n)) || (ANHANG.test(b.n) && !/^(?:montag|weihnachten|deutsch\w*|englisch\w*)$/.test(a.n)) || (a.n in NAMEN && b.n in DING && !gepflegt && !/^(?:montag|weihnachten|deutsch\w*|englisch\w*)$/.test(a.n)) || (gepflegt && a.n in NAMEN === false && b.n in NAMEN === false && /^\p{Lu}/u.test(a.o) && /^\p{Lu}/u.test(b.o) && !a.anfang && !(a.n in DING)) || (!(a.n in DING) && !(a.n in NAMEN) && b.n in DING))

/** halb = direkt dahinter steht ein unbekanntes Hauptwort („passwort dingsbums“): das Ding ist nicht ganz erfasst, daraus wird kein Titel. */
interface NP { text: string; kurz: string; voll: string; ende: number; kopf: string; art: 'def' | 'indef' | 'poss' | ''; halb?: boolean; /** Ein Beiwort wie „klein“ fiel weg. */ nackt?: boolean }

/** Unbekanntes Wort, das kein Tuwort und kein Umstand ist - vermutlich ein Hauptwort. */
const fremdesDing = (t: W[], i: number): boolean => offen(t[i]) && !nomen(t[i]) && !INF.test(t[i].n) && !/(?:te|ig|lich|isch|los|bar)$/.test(t[i].n) && (!/t$/.test(t[i].n) || !t[i + 1] || !!t[i].p || TUWORT.has(t[i + 1].n) || VORSILBE.has(t[i + 1].n)) && !(beiwort(t[i]) && (nomen(t[i + 1]) || beiwort(t[i + 1])))


const artVon = (n: string): NP['art'] => (/^(?:der|die|das|den|dem|des|dies|the)/.test(n) ? 'def' : /^(?:ein|a$|an$|some)/.test(n) ? 'indef' : /^(?:mein|dein|unser|ihr|euer|eure|my|our|jede)/.test(n) ? 'poss' : '')

/** Ding ab Stelle i: Artikel, Beiwoerter, Hauptwort (auch zusammengesetzt: „REST API“, „Dark Mode“). */
function np(t: W[], i: number, frei = false): NP | null {
  let j = i
  let art: NP['art'] = ''
  let zahl = ''
  while (t[j] && j - i < 2 && ARTIKEL.has(t[j].n)) { if (t[j].p) return null; art = art || artVon(t[j].n) || 'def'; j++ }
  const mitArtikel = j > i
  const bei: string[] = []
  let nackt = false
  while (t[j] && !t[j].p && bei.length < 3) {
    if (/^\d+$|^(?:zwei|drei|vier|fünf|sechs|zehn|mehrere|einige|viele|paar)$/.test(t[j].n) && t[j + 1]) { if (/^\d+$|^(?:zwei|drei|vier|fünf|sechs|zehn)$/.test(t[j].n)) zahl = t[j].n; j++; continue }
    if (mitArtikel && beiwort(t[j]) && /^\d+$/.test(t[j + 1]?.n ?? '')) { j++; continue } // „die ersten 10 sekunden“
    if (!beiwort(t[j]) || !(nomen(t[j + 1]) || beiwort(t[j + 1]) || (mitArtikel && offen(t[j + 1])))) break
    // Zwei offene Woerter hintereinander: „die roten kacheln“ - das letzte ist das Ding
    if (SCHMUCK.test(t[j].n)) nackt = true
    else bei.push(t[j].n)
    j++
  }
  // „die datei utils.ts“: der Name sagt alles
  if (/^(?:datei|file|ordner|funktion|klasse|methode|branch)$/.test(t[j]?.n ?? '') && t[j + 1]?.datei) j++
  const w = t[j]
  if (w && /^(?:ding|dinger|teil|sache|zeug|kram)$/.test(w.n)) return null
  if (w && !nomen(w) && /\p{L}{3}(?:lich|ig|isch|bar|los|sam|haft)(?:er|ere|eren|e|en|es)$/u.test(w.n)) return null // „formulier das freundlicher“
  if (!w || !(nomen(w) || ((mitArtikel || bei.length > 0 || frei) && offen(w) && !(frei && !mitArtikel && bei.length > 0 && !(/n$/.test(w.n) && (w.p || !t[j + 1] || !offen(t[j + 1]))))))) return null
  const kopf: string[] = [zeig(w, true)]
  let k = w
  j++
  if (BEFEHLSNAMEN.test(w.n)) {
    // „npm run build“ bleibt ein Stueck
    while (t[j] && !t[j - 1].p && kopf.length < 3 && /^[a-z][\w:-]*$/i.test(t[j].o) && !zu(t[j])) { k = t[j]; kopf.push(k.o); j++ }
  } else while (t[j] && !t[j - 1].p && kopf.length < 3 && (nomen(t[j]) || (t[j - 1].n in NAMEN && ANHANG.test(t[j].n)) || (APPOSITION.test(t[j - 1].n) && fremdesDing(t, j))) && zusammen(t[j - 1], t[j])) { k = t[j]; kopf.push(nomen(k) ? zeig(k, true) : k.o); j++ }
  const zahlDahinter = !t[j - 1].p && t[j] && /^\d[\d.]*$/.test(t[j].n) && !(t[j + 1] && !t[j].p && t[j + 1].n in EINHEIT) ? t[j++].o : ''
  let wort = kopf.length > 1 && !BEFEHLSNAMEN.test(w.n) && !gepflegt && !t.slice(Math.max(0, j - kopf.length - 1), j).some((x) => ENGLISCH.test(x.n) || x.datei) && !APPOSITION.test(w.n) ? kopf.join('-') : kopf.join(' ')
  if (zahlDahinter) wort += ` ${zahlDahinter}`
  // „den kleinen roten button“ -> „roten Button“: ohne Artikel nur die Grundform „-e“ behalten, sonst weglassen
  const schmuck = bei.filter((b) => /e$/.test(b)).join(' ')
  return { text: [zahl, schmuck, wort].filter(Boolean).join(' '), kurz: wort, voll: [zahl, ...bei, wort].filter(Boolean).join(' '), ende: j, kopf: k.n, art, ...(!t[j - 1].p && !w.datei && fremdesDing(t, j) ? { halb: true } : {}), ...(nackt ? { nackt } : {}) }
}

/** „die breite der spalten anpassen“: Zugehoerigkeit statt Bezugssatz. */
function genitiv(t: W[], i: number): boolean {
  if (t[i]?.n !== 'der' && t[i]?.n !== 'des') return false
  const b = np(t, i)
  const nach = b ? t[b.ende] : undefined
  // „ein drache der angst vor feuer hat“: ein Tuwort am Ende macht einen Nebensatz daraus
  const letzt = t[t.length - 1].n
  if (nach && (PASSIERT.has(letzt) || MODAL.has(letzt) || (TUWORT.has(letzt) && !INF.test(letzt)) || (/[^s]t$/.test(letzt) && offen(t[t.length - 1]) && !nomen(t[t.length - 1])))) return false
  return !!b && (!nach || !!t[b.ende - 1].p || VORSILBE.has(nach.n) || EIGENSCHAFT.has(nach.n) || VERHAELTNIS.has(nach.n) || (TUWORT.has(nach.n) && INF.test(nach.n)))
}

/** Aufzaehlung: „öffnungszeiten und karte“. */
function reihe(t: W[], i: number, frei = false): NP | null {
  const a = np(t, i, frei)
  if (!a) return null
  const v = t[a.ende - 1].p
  const und = t[a.ende]
  if (v === '' && genitiv(t, a.ende)) { const b = np(t, a.ende)!; return { ...a, text: `${a.text} ${und.n} ${b.voll}`, ende: b.ende, halb: a.halb || b.halb } }
  if ((v === '' && (und?.n === 'und' || und?.n === 'oder' || und?.n === 'and' || und?.n === '&')) && !und.p) {
    const b = np(t, a.ende + 1)
    const danach = b ? t[b.ende] : undefined
    if (b && (!danach || t[b.ende - 1].p || TUWORT.has(danach.n) || VERHAELTNIS.has(danach.n) || FRAGEWORT.has(danach.n) || EIGENSCHAFT.has(danach.n))) return { ...a, text: `${a.text} ${und.n} ${b.text}`, ende: b.ende, halb: a.halb || b.halb }
    // „nextjs und dingsbums“: nur ein Teil waere falsch
    if (!b && fremdesDing(t, a.ende + 1)) return { ...a, halb: true }
  }
  return a
}

interface PP { text: string; ende: number; leer: boolean }
const ZUSAMMEN: Record<string, string> = { 'in dem': 'im', 'an dem': 'am', 'bei dem': 'beim', 'von dem': 'vom', 'zu dem': 'zum', 'zu der': 'zur', 'in das': 'ins' }
function pp(t: W[], i: number): PP | null {
  const v = t[i]
  if (!v || v.p || !VERHAELTNIS.has(v.n) || !t[i + 1]) return null
  if ((/^(?:beim|zum|vom|im|am)$/.test(v.n) && TUWORT.has(t[i + 1].n) && !(t[i + 1].n in DING)) || (/^(?:beim|zum)$/.test(v.n) && offen(t[i + 1]) && !nomen(t[i + 1]) && INF.test(t[i + 1].n) && !nomen(t[i + 2]))) return { text: `${v.n} ${gross1(t[i + 1].n)}`, ende: i + 2, leer: false }
  if (RICHTUNG.has(t[i + 1].n) && !t[i + 1].ding) return { text: `${v.n} ${t[i + 1].n}`, ende: i + 2, leer: false }
  const n = reihe(t, i + 1, true)
  if (!n) return null
  // „zwischen rust und go“: das zweite Wort gehoert immer dazu, auch wenn es sonst nichts sagt
  if (v.n === 'zwischen' && t[n.ende]?.n === 'und' && t[n.ende + 1]) {
    const b = np(t, n.ende + 1, true)
    n.text += ` und ${b?.text ?? gross1(t[n.ende + 1].o)}`
    n.ende = b?.ende ?? n.ende + 2
  }
  const artikel = t[i + 1].n
  let vor = v.n
  if (n.art === 'def' && /^(?:der|die|das|den|dem)$/.test(artikel) && !/^(?:für|mit|ohne|aus|als)$/.test(v.n)) vor = ZUSAMMEN[`${v.n} ${artikel}`] ?? `${v.n} ${artikel}`
  const inhalt = n.kopf.length > 0
  const leer = !inhalt || n.halb === true || (n.nackt === true && n.art === '' && !/^(?:für|zu)$/.test(v.n)) || (v.n === 'um' && n.kopf in EINHEIT) || (ORT_LEER.has(n.kopf) && n.kurz.split(' ').length === 1 && n.text === n.kurz && !/^(?:für|zu|zum)$/.test(v.n) && !(n.art === 'def' && n.kopf === 'pc')) || (n.art === 'indef' && /^(?:in|im|auf|bei|aus|an)$/.test(v.n)) || /^(?:schluss|ende|anfang|moment|grund|fall|art|weise)$/.test(n.kopf)
  return { text: `${vor} ${n.text === n.kurz && (n.art === 'def' || /^(?:im|am|beim|vom|zum|zur|ins|in|aus|von)$/.test(v.n)) ? n.voll : n.text}`, ende: n.ende, leer }
}

const zaehl = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length
const passt = (s: string): boolean => zaehl(s) <= TITEL_WOERTER_MAX && s.length <= TITEL_ZEICHEN_MAX
/** Grundtext plus so viele Ergaenzungen wie passen, dahinter der Schluss (Taetigkeit). */
function fuege(grund: string, dazu: string[], schluss = ''): string {
  let s = grund
  for (const d of dazu) if (passt(`${s} ${d}${schluss ? ` ${schluss}` : ''}`)) s = `${s} ${d}`
  return schluss ? `${s} ${schluss}` : s
}

interface Teil { rang: number; titel: string }
const tunText = (v: Tun): string => TUN_ANZEIGE[v.inf] ?? v.inf

/** Taetigkeit am Ende eines Nebensatzes bzw. einer Bitte: Stelle, Text, und ob etwas gebaut wird. */
function tunAmEnde(t: W[], grundform = false): { bis: number; text: string; bauen: boolean } | null {
  let e = t.length - 1
  if (e > 0 && VORSILBE.has(t[e].n) && !TUWORT.has(t[e].n)) return null
  while (e >= 0 && (MODAL.has(t[e].n) || FUERWORT.has(t[e].n) || /^(?:lässt|lassen|werden|wird|sein|ist)$/.test(t[e].n))) e--
  if (e < 0) return null
  // Unbekanntes Tuwort in der Grundform am Ende einer Bitte („… maximieren“, „… festtackern“)
  const v = TUWORT.get(t[e].n) ?? (e > 0 && offen(t[e]) && !nomen(t[e]) && !VERHAELTNIS.has(t[e - 1].n) && !ARTIKEL.has(t[e - 1].n) && (/ieren$/.test(t[e].n) || (grundform && INF.test(t[e].n) && t[e].n.length >= 5 && !/^(?:bleiben|stehen|liegen|sitzen|gehen|kommen|haben|dürfen|reden|sprechen|wissen|kennen|denken|glauben|meinen|hören|fragen|sagen|zocken|geben)$/.test(t[e].n))) ? { inf: t[e].n, machen: false } : undefined)
  if (!v || (t[e].n in DING && !INF.test(t[e].n)) || /^(?:beim|zum|vom|im)$/.test(t[e - 1]?.n ?? '')) return null
  let bis = e
  if (bis > 0 && t[bis - 1].n === 'zu') bis--
  const vor = t[bis - 1]
  if (vor && v.inf === 'machen' && offen(vor) && !nomen(vor) && /(?:bar|lich|ig|isch|los|sam|haft)(?:er)?$/.test(vor.n)) return { bis: bis - 1, text: `${vor.n} machen`, bauen: false }
  if (vor && EIGENSCHAFT.has(vor.n) && v.machen) return { bis: bis - 1, text: EIG_TUN[vor.n] ?? `${vor.n} machen`, bauen: false }
  if (vor && VORSILBE.has(vor.n) && !VERHAELTNIS.has(vor.n) && !GETRENNT[`${v.inf}+${vor.n}`]) return { bis: bis - 1, text: `${vor.n === 'raus' ? 'heraus' : vor.n}${v.inf}`, bauen: false }
  if (vor && VORSILBE.has(vor.n) && GETRENNT[`${v.inf}+${vor.n}`]) return { bis: bis - 1, text: GETRENNT[`${v.inf}+${vor.n}`], bauen: false }
  return { bis, text: tunText(v), bauen: v.machen }
}

/** Alle Dinge und Ortsangaben eines Stuecks der Reihe nach. fremd = Woerter, die zu nichts gehoeren. */
function dinge(t: W[], von = 0, bis = t.length): { nps: (NP & { von: number })[]; pps: (PP & { von: number })[]; fremd: number } {
  const s = t.slice(0, bis)
  const nps: (NP & { von: number })[] = []
  const pps: (PP & { von: number })[] = []
  let fremd = 0
  for (let i = von; i < s.length;) {
    const p = pp(s, i)
    if (p) { pps.push({ ...p, von: i }); i = p.ende; continue }
    const n = reihe(s, i)
    if (n) { nps.push({ ...n, von: i }); i = n.ende; continue }
    if (!FUERWORT.has(s[i].n) && !MODAL.has(s[i].n)) fremd++
    i++
  }
  return { nps, pps, fremd }
}

/** Zweck eines Dings: „wo ich meine ausgaben eintragen kann“ -> „Ausgaben eintragen“. */
function zweck(t: W[]): string {
  const v = tunAmEnde(t)
  if (!v) return ''
  const { nps } = dinge(t, 0, v.bis)
  const obj = nps[nps.length - 1]
  return obj ? `${obj.text} ${v.text}` : LEER_TUN.has(v.text) || v.bauen ? '' : `!${v.text}`
}

/** Beginnt hier ein Bezugssatz („ein tool das …“, „mit dem ich …“, „um … zu …“)? Rueckgabe: Laenge der Einleitung, 0 = nein. */
function verweis(t: W[], i: number): number {
  const w = t[i]
  if (!w || genitiv(t, i)) return 0
  if (w.n === 'um') return 1
  if (VERHAELTNIS.has(w.n) && t[i + 1] && /^(?:dem|der|den|denen|welchem|welcher)$/.test(t[i + 1].n) && t[i + 2] && (FUERWORT.has(t[i + 2].n) || !np(t, i + 1))) return 2
  if (!VERWEIS.has(w.n)) return 0
  // „fix den button der geht nicht“: kein Zweck, der Rest ist ein eigener Satz
  return 1
}

/** Woerter, die sonst ein Ding sind, als Befehl: „plan mir ne reise“, „teste den login“. */
const DINGBEFEHL: Record<string, string> = { plan: 'planen', plane: 'planen', such: 'suchen', suche: 'suchen', test: 'testen', teste: 'testen', filter: 'filtern', filtere: 'filtern', lös: 'lösen', sende: 'senden', code: 'programmieren', bau: 'bauen', stell: 'einstellen' }
function tuVorn(t: W[]): Tun | undefined {
  const b = t[1]
  if (DINGBEFEHL[t[0].n] && b && (/^(?:mir|uns|mich|mal)$/.test(b.n) || ARTIKEL.has(b.n))) return { inf: DINGBEFEHL[t[0].n], machen: t[0].n === 'code' || t[0].n === 'bau' }
  return TUWORT.get(t[0].n)
}

/** Auftrag: Taetigkeit vorn (Befehl), am Ende (Bitte) oder nur ein Wunsch („ich brauche …“). */
function auftrag(t: W[], wunsch: boolean, bitte: boolean, nurGrundform = false): Teil | null {
  if (!t.length || t[1]?.n === 'dass') return null
  if (t.length > 3 && t[t.length - 2].n === 'statt' && EIGENSCHAFT.has(t[t.length - 1].n)) t = t.slice(0, -2) // „mach die schlange grün statt blau“
  let v: Tun | undefined
  let text = ''
  let bauen = false
  let von = 0
  let bis = t.length
  const erstes = t[0].n === 'gib' ? { inf: '', machen: true } : tuVorn(t) ?? (NURMIT[t[0].n] ? { inf: NURMIT[t[0].n], machen: false } : undefined)
  // Bezugssatz abtrennen, bevor das Ende gelesen wird („bau ne app wo ich … eintragen kann“)
  const ersteNp = erstes ? 1 : 0
  let i = ersteNp
  while (t[i] && (FUERWORT.has(t[i].n) || MODAL.has(t[i].n)) && !(VERWEIS.has(t[i].n) && np(t, i))) i++
  // „erklär mir quantenphysik“: allein stehendes Wort direkt hinter dem Befehl
  const allein = !!erstes && i === t.length - 1 && t[i].n.length >= 5 && !TUWORT.has(t[i].n) && offen(t[i])
  const obj0 = reihe(t, i, allein)
  let zweckText = ''
  let umZu = false
  if (obj0) {
    // Ortsangaben zwischen Ding und Bezugssatz ueberspringen
    let k = obj0.ende
    for (let q = pp(t, k); q && !verweis(t, k); q = pp(t, k)) k = q.ende
    // „app bauen wo …“: Taetigkeit steht zwischen Ding und Bezugssatz
    const mitte = t[k] && TUWORT.has(t[k].n) && t[k + 1] && verweis(t, k + 1) ? k + 1 : 0
    const start = mitte || k
    const l = verweis(t, start)
    if (l && start < t.length - 1) {
      zweckText = zweck(t.slice(start + l))
      umZu = t[start].n === 'um'
      bis = start
    }
  }
  const rumpf = t.slice(0, bis)
  if (erstes && (!(t[0].n in DING) || bitte || t[1] && (/^(?:mir|uns)$/.test(t[1].n) || ARTIKEL.has(t[1].n)))) {
    v = erstes
    von = 1
    const letzt = rumpf[rumpf.length - 1]
    if (rumpf.length > 1 && VORSILBE.has(letzt.n)) {
      const g = GETRENNT[`${v.inf}+${letzt.n}`] ?? (v.inf.startsWith(letzt.n) ? v.inf : undefined)
      text = g ?? (NURMIT[t[0].n] ? '' : `${letzt.n === 'raus' ? 'heraus' : letzt.n}${v.inf}`)
      if (!text) return null
      bis = rumpf.length - 1
    } else if (v.machen && EIGENSCHAFT.has(letzt.n)) { text = EIG_TUN[letzt.n] ?? `${letzt.n} machen`; bis = rumpf.length - 1 }
    else if (v.machen && rumpf.length > 2 && EIGENSCHAFT.has(rumpf[rumpf.length - 1].n)) text = 'ändern'
    else if (NURMIT[t[0].n]) return null
    else { text = tunText(v); bauen = v.machen }
    // „mach … mit …“ endet offen: Eigenschaft in der Mitte („mach die schrift größer im header“)
    if (v.machen && bauen) {
      const e = rumpf.findIndex((x, k2) => k2 > 1 && EIGENSCHAFT.has(x.n) && x.n in EIG_TUN)
      if (e > 0 && !nomen(rumpf[e + 1]) && !beiwort(rumpf[e + 1])) { text = EIG_TUN[rumpf[e].n]; bauen = false }
    }
  } else {
    const e = tunAmEnde(rumpf, bitte)
    // Aussage statt Bitte („mein kind lernt gerade …“): nur eine Grundform am Ende ist ein Auftrag
    if (e && nurGrundform && (!rumpf.slice(e.bis).some((w) => INF.test(w.n)) || rumpf.slice(0, e.bis).some((w, x) => /[^s]t$/.test(w.n) && offen(w) && !nomen(w) && x > 0))) return null
    if (e) { text = e.text; bauen = e.bauen; bis = e.bis }
    else if (wunsch) { bauen = true }
    else return null
  }
  const { nps, pps } = dinge(rumpf, von, bis)
  if (!nps.length && allein && obj0) nps.push({ ...obj0, von: i })
  // Was hinter dem Ding steht, gehoert eher dazu („bei den einstellungen einen schalter für den dark mode“)
  const hier = nps[0]?.von ?? 0
  const orte = pps.filter((p) => !p.leer).sort((a, b) => Number(a.von < hier) - Number(b.von < hier)).map((p) => p.text)
  // „ich will dass forge benachrichtigungen schickt“: das Ding steht direkt vor der Taetigkeit
  const dass = !erstes && !bauen && nps.length > 1
  const obj = dass ? nps[nps.length - 1] : nps[0]
  if (dass && rumpf[bis] && rumpf[bis].n !== 'zu' && !INF.test(rumpf[bis].n)) {
    // „ich will dass die seitenleiste sich die breite merkt“
    const s = `${nps[0].text}: ${obj.text} ${text}`
    if (passt(s)) return { rang: 4, titel: s }
  }
  if (!obj) {
    // „übersetz das auf englisch“
    const p = pps.find((x) => !x.leer && /^(?:auf|ins|in|nach) \p{Lu}/u.test(x.text) && (x.text.split(' ')[1]!.toLowerCase() in NAMEN || /ische$/.test(x.text)))
    return p && text && !bauen && !LEER_TUN.has(text) ? { rang: 2, titel: `${gross1(p.text)} ${text}` } : null
  }
  if (obj.halb) return null
  // „mach die suche oben rechts hin“: ein bekanntes Ding wird nicht gebaut
  if (bauen && erstes && obj.art === 'def' && /^(?:mach|mache|macht)$/.test(t[0].n)) return null
  if (bauen) {
    if (zweckText.startsWith('!')) {
      const s = `${obj.text} ${zweckText.slice(1)}`
      if (passt(s)) return { rang: 4, titel: s }
    } else if (zweckText && !(umZu && orte.length)) {
      for (const s of [`${obj.text}: ${zweckText}`, `${obj.kurz}: ${zweckText}`]) if (passt(s)) return { rang: 5, titel: s }
    }
    const tun = text || (BAUBAR.test(obj.kopf) ? 'bauen' : '')
    let s = fuege(obj.text, orte, tun)
    // Passt nur eins von beiden, sagt „über den Klimawandel“ mehr als „erstellen“
    if (orte[0] && !s.includes(orte[0]) && passt(`${obj.text} ${orte[0]}`)) s = `${obj.text} ${orte[0]}`
    return passt(s) && (tun || orte.some((x) => s.includes(x)) || teileVon(obj.kurz).length > 1) ? { rang: 4, titel: s } : null
  }
  if (FEHLERWORT.has(obj.kopf) && obj.kurz.split(' ').length === 1 && !orte.length) return null
  const s = fuege(obj.text, orte, text)
  return passt(s) ? { rang: LEER_TUN.has(text) ? 3 : 4, titel: s } : null
}

/** „der dunkle modus“ -> „dunklen Modus“ (vor „verschönern“, „ändern“). */
const wen = (t: W[], n: NP & { von: number }): string => (t[n.von]?.n === 'der' ? n.text.replace(/^(\p{Ll}+e) /u, '$1n ') : n.text)

/** Problem: „der button geht nicht“, „warum ist mein pc so langsam“, „beim start stürzt die app ab“. */
function problem(t: W[], frage: boolean, neben = false): Teil | null {
  const worte: W[] = t.flatMap((w) => (w.n in AUFGELOEST ? AUFGELOEST[w.n].split(' ').map((x, i, a) => ({ n: x, o: x, p: i === a.length - 1 ? w.p : '' })) : [w]))
  const k = worte.findIndex((w) => PASSIERT.has(w.n) && !(w.n in DING))
  if (k < 0) return null
  const verb = worte[k]
  const vorn = dinge(worte, 0, k)
  const hinten = worte.slice(k + 1)
  let subj = vorn.nps[0]
  let rest = hinten
  if (!subj) {
    // „enter schickt die nachricht nicht ab“: wer hier etwas tut, kennen die Regeln nicht
    if (!neben && worte.slice(0, k).some((w, x) => offen(w) && !/lich$/.test(w.n) && !vorn.pps.some((p) => x >= p.von && x < p.ende))) return null
    // Tuwort zuerst: „stürzt die app ab“, „kommt ein fehler beim speichern“
    let i = 0
    while (hinten[i] && ((FUERWORT.has(hinten[i].n) && !np(hinten, i)) || /^(?:immer|oft|manchmal|plötzlich|ständig|dauernd|nur|sich)$/.test(hinten[i].n))) i++
    const n = reihe(hinten, i)
    if (!n) return null
    subj = { ...n, von: i }
    rest = hinten.slice(n.ende)
  }
  if (subj.halb) return null
  const direkt = vorn.nps[0] ? vorn.pps.filter((p) => !p.leer && p.von >= subj.ende).map((p) => p.text) : []
  const orte = [...vorn.pps.filter((p) => !p.leer && !direkt.includes(p.text)), ...dinge(rest).pps.filter((p) => !p.leer)].map((p) => p.text)
  if (FEHLERWORT.has(subj.kopf) && /^(?:kommt|kommen|gibt|ist|zeigt|wirft|erscheint|habe|hab|steht)$/.test(verb.n)) {
    const s = fuege(subj.text, [...direkt, ...orte])
    return zaehl(s) > 1 ? { rang: 3, titel: s } : null
  }
  if (rest.some((w) => HAESSLICH.has(w.n)) && (verb.n === 'sieht' || verb.n === 'ist' || verb.n === 'sind') && !rest.some((w) => w.n === 'kaputt')) return { rang: 3, titel: `${wen(worte, subj)} verschönern` }
  // Soll-Saetze: „die seitenleiste soll sich die breite merken“
  if (/^(?:soll|sollte|sollen|muss|kann|wird|werden)$/.test(verb.n) && !rest.some((w) => w.n === 'nicht') && (!/^w/.test(verb.n) || INF.test(rest[rest.length - 1]?.n ?? '') && !/^(?:\p{L}{0,6}ge|er|ver|be|ent|zer)\p{L}+en$/u.test(rest[rest.length - 1].n))) {
    const eig = rest.find((w) => EIGENSCHAFT.has(w.n))
    const e = tunAmEnde(rest, true)
    const o = e ? dinge(rest, 0, e.bis).nps[0] : undefined
    if (e && o) { const s = `${subj.text}: ${o.text} ${e.text}`; return passt(s) ? { rang: 3, titel: s } : null }
    if (eig && /^(?:sein|werden)$/.test(rest[rest.length - 1].n)) return { rang: 3, titel: `${subj.text} ${EIG_TUN[eig.n] ?? `${eig.n} machen`}` }
    if (e && !e.bauen) return { rang: 2, titel: `${subj.text} ${e.text}` }
    if (!/^wird|^werden$/.test(verb.n)) return null
  }
  const nicht = rest.some((w) => w.n === 'nicht') || (vorn.nps[0] && worte.slice(subj.ende, k).some((w) => w.n === 'nicht'))
  const mehr = worte.some((w) => w.n === 'mehr')
  const kein = rest.findIndex((w) => /^kein/.test(w.n))
  // „auf dem dingsbums nicht“: nur am Ende (oder vor der naechsten Ortsangabe) gehoert die Vorsilbe zum Tuwort
  const vorsilbe = rest.find((w, x) => w.n === 'fehl' || (VORSILBE.has(w.n) && !ZUSTAND.has(w.n) && (x === rest.length - 1 || (VERHAELTNIS.has(rest[x + 1].n) && !pp(rest, x)))))
  const eigAn = rest.findIndex((w, x) => !(RICHTUNG.has(w.n) && VERHAELTNIS.has(rest[x - 1]?.n ?? '')) && (EIGENSCHAFT.has(w.n) || HAESSLICH.has(w.n) || ZUSTAND.has(w.n) || RICHTUNG.has(w.n) || w.n === 'hängen') && !nomen(w))
  // „300 mb groß“, „5 minuten“: ohne das Mass waere die Aussage falsch
  const mass = rest.findIndex((w, x) => /^\d/.test(w.n) && !w.p && (rest[x + 1]?.n ?? '') in EINHEIT && !VERHAELTNIS.has(rest[x - 1]?.n ?? ''))
  const masse = mass < 0 ? '' : `${rest[mass].o} ${EINHEIT[rest[mass + 1].n]}`
  const eig = eigAn < 0 ? '' : `${mass >= 0 && mass + 2 === eigAn ? `${masse} ` : rest[eigAn - 1]?.n === 'zu' ? 'zu ' : ''}${rest[eigAn].n}${rest[eigAn].n === 'doppelt' && rest[eigAn + 1]?.n === 'schnell' ? ' so schnell' : ''}`
  // „die datenbank wird nicht gefunden“
  const part = [...rest].reverse().find((w) => (verb.n === 'lässt' && INF.test(w.n)) || /^(?:\p{L}{0,6}ge\p{L}+(?:en|t)|(?:er|ver|be|ent|zer)\p{L}{3,}(?:en|t)|\p{L}+iert)$/u.test(w.n) && !nomen(w))
  // Was das Tuwort trifft, muss mit in den Titel: „zeigt die punkte nicht an“ ohne die Punkte waere eine andere Aussage
  const ziele = dinge(rest).nps.filter((n) => !(n.kopf in EINHEIT))
  if (ziele.length > 1 || ziele[0]?.halb || (ziele[0] && rest.some((w) => w.n === 'nur'))) return null
  const ziel = kein >= 0 || !ziele[0] ? '' : ziele[0].voll
  if ((ziel && /^(?:ist|sind|war|wird|werden|hat|haben)$/.test(verb.n)) || (masse && !eig && !/^(?:ist|sind|dauert|braucht)$/.test(verb.n))) return null
  let aussage = ''
  if (nicht && /^(?:wird|werden)$/.test(verb.n) && !part) return null
  if (nicht && /^gef[aä]llt|^gefallen$/.test(verb.n)) return { rang: 3, titel: `${wen(worte, subj)} ändern` }
  if (nicht && !eig && !part && !orte.length && /^(?:ist|sind|war|lässt)$/.test(verb.n)) return null
  if (nicht) aussage = `${mehr ? 'nicht mehr' : 'nicht'}${eig ? ` ${eig}` : ''}`
  else if (rest.some((w) => w.n === 'nichts')) aussage = 'nichts'
  else if (!eig && rest.some((w) => /^\d{3,}$/.test(w.n)) && !dinge(rest).nps.length && !orte.some((o) => /\d/.test(o))) { const z = rest.findIndex((w) => /^\d{3,}$/.test(w.n)); aussage = `${VERHAELTNIS.has(rest[z - 1]?.n ?? '') ? `${rest[z - 1]!.n} ` : ''}${rest[z]!.n}` }
  else if (kein >= 0) { const n = np(rest, kein + 1, true); if (!n || n.halb) return null; aussage = `${rest[kein].n} ${n.voll}` }
  else if (part && /^(?:wird|werden)$/.test(verb.n)) {
    // „die umlaute werden in der pdf falsch dargestellt“ -> „Umlaute in der PDF falsch dargestellt“
    if (!eig && rest.some((w) => w !== part && offen(w) && !dinge(rest).pps.some((p) => rest.indexOf(w) >= p.von && rest.indexOf(w) < p.ende))) return null
    const s = [orte[0], ''].map((o) => [subj.text, ...(eig ? [o, eig] : [verb.n, o]), part.n].filter(Boolean).join(' ')).find(passt)
    return s ? { rang: 3, titel: s } : null
  } else if (eig) aussage = eig
  else if (masse) aussage = masse
  else if (orte.some((o) => /\d/.test(o))) aussage = ''
  else if (vorsilbe) { if (!ziel && /^(?:zeigt|macht|gibt|liefert|findet)$/.test(verb.n)) return null }
  else if (/^(?:hängt|fehlt|fehlen|spinnt|flackert|ruckelt|crasht|crashed|kackt|meckert|reagiert|friert|überlappt|überlappen|springt|verschwindet|verschwinden|dauert)$/.test(verb.n)) aussage = ''
  else {
    // „parser.ts liefert falsche zeilennummern“
    if (!ziel || frage || /^(?:hat|haben|steht|habe)$/.test(verb.n)) return null
  }
  const zeitwort = `${verb.n}${worte.some((w) => w.n === 'sich') ? ' sich' : ''}`
  const kern = `${fuege(subj.text, direkt.filter((d) => passt(`${subj.text} ${d} ${zeitwort} ${aussage} ab`)))} ${zeitwort}`
  // Ort zwischen Tuwort und Schluss, wie man es sagt („App stürzt beim Start ab“), sonst hinten („geht nicht auf dem Handy“)
  const s = !nicht && kein < 0 && ziel && vorsilbe && vorsilbe.n !== 'fehl'
    ? fuege([kern, ziel, aussage].filter(Boolean).join(' '), orte, vorsilbe.n) // „Excel zeigt Zahlen als Datum an“
    : nicht || kein >= 0 || eig || masse || ziel || vorsilbe?.n === 'fehl'
    ? fuege([kern, ziel, aussage, kein >= 0 ? '' : nicht && part ? part.n : vorsilbe?.n ?? ''].filter(Boolean).join(' '), orte)
    : fuege(kern, orte, [aussage, vorsilbe?.n ?? ''].filter(Boolean).join(' '))
  return passt(s) ? { rang: 3, titel: s } : null
}

/** Frage: „was ist der unterschied zwischen rust und go“, „wie wandel ich pdfs in word um“, „wie funktioniert …“. */
function frage(t: W[]): Teil | null {
  const wie = t[0].n
  const r = t.slice(1)
  if (!r.length) return null
  const verb = r[0].n
  if (/^sag/.test(verb) || dinge(r).nps[0]?.halb) return null
  if ((wie === 'wie' && /^(?:funktioniert|funktionieren|geht)$/.test(verb)) || (wie === 'wie' && /^(?:funktioniert|funktionieren)$/.test(r[r.length - 1].n))) {
    const { nps, pps } = dinge(r)
    if (!nps[0]) return null
    const v = INF.test(verb) || INF.test(r[r.length - 1].n) ? 'funktionieren' : 'funktioniert'
    const s = fuege(`Wie ${nps[0].text}`, pps.filter((p) => !p.leer).map((p) => p.text), v)
    return passt(s) ? { rang: 3, titel: s } : null
  }
  if (wie === 'was' && /^(?:ist|sind|bedeutet|heißt|war|macht)$/.test(verb)) {
    const { nps, pps } = dinge(r, 1)
    const direkt = verb === 'bedeutet' || verb === 'heißt' ? np(r, 1, true) : null
    if (direkt) return passt(`Was ${verb} ${direkt.text}`) ? { rang: 3, titel: `Was ${verb} ${direkt.text}` } : null
    if (!nps[0]) return null
    if (r.some((w) => w.n === 'besser') && nps[0].text.includes(' oder ')) return { rang: 3, titel: nps[0].text }
    if (/^(?:unterschied|unterschiede|vorteil|vorteile|nachteile)$/.test(nps[0].kopf)) { const s = fuege(nps[0].text, pps.map((p) => p.text)); return passt(s) && zaehl(s) > 1 ? { rang: 3, titel: s } : null }
    // „was ist der beste laptop für studenten“ -> „Laptop für Studenten“
    if (/st(?:e|en)$/.test(nps[0].text.split(' ')[0]!) && nps[0].text !== nps[0].kurz) { const s = fuege(nps[0].kurz, pps.filter((p) => !p.leer).map((p) => p.text)); return passt(s) && zaehl(s) > 1 ? { rang: 3, titel: s } : null }
    const s = fuege(`Was ${verb} ${nps[0].text}`, pps.filter((p) => !p.leer).map((p) => p.text))
    return passt(s) && nps[0].kopf.length > 2 && nomenSicher(r, nps[0]) ? { rang: 3, titel: s } : null
  }
  if (wie === 'wo' && /^(?:finde|find|ist|sind|liegt|liegen|steht|sehe)$/.test(verb)) { const { nps, pps } = dinge(r, 1); const s = nps[0] ? fuege(nps[0].text, pps.filter((p) => !p.leer).map((p) => p.text), 'finden') : ''; return s && passt(s) ? { rang: 2, titel: s } : null }
  if (/^(?:warum|wieso|weshalb|wo)$/.test(wie)) return problem(r, true)
  if (wie === 'wie' && r[r.length - 1].n === 'weg') { const n = dinge(r).nps[0]; return n ? { rang: 3, titel: `${n.text} entfernen` } : null }
  // „wie mache/kriege/kann ich …“
  if (wie === 'wie' || wie === 'womit' || wie === 'wo') {
    const ohneIch = r.filter((w) => !FUERWORT.has(w.n) || ARTIKEL.has(w.n))
    const erstes = TUWORT.get(ohneIch[0]?.n ?? '')
    if (erstes && !erstes.machen) return auftrag(ohneIch, false, true)
    return auftrag(ohneIch.slice(MODAL.has(ohneIch[0]?.n ?? '') || /^(?:mach|mache|macht|krieg|kriege|bekomm|bekomme|bekommt)$/.test(ohneIch[0]?.n ?? '') ? 1 : 0), false, true)
  }
  return null
}
const nomenSicher = (t: W[], n: NP & { von: number }): boolean => t.slice(n.von, n.ende).some((w) => nomen(w))

/** „bitte die überschriften etwas kleiner“ */
function wuenschtAnders(t: W[]): Teil | null {
  const n = reihe(t, 0)
  const e = t[t.length - 1]
  return n && EIG_TUN[e.n] && t.slice(n.ende, -1).every((w) => zu(w)) ? { rang: 3, titel: `${n.text} ${EIG_TUN[e.n]}` } : null
}

/** Reine Nennung: „tetris in python“, „fehler beim speichern“ - nur, wenn sonst nichts dasteht. */
function nennung(t: W[]): Teil | null {
  const { nps, pps, fremd } = dinge(t)
  if (nps[0] && nps[0].von <= 1 && FEHLERWORT.has(nps[0].kopf) && pps[0] && !pps[0].leer && pps[0].von === nps[0].ende) return { rang: 2.5, titel: fuege(nps[0].text, [pps[0].text]) }
  if (!nps[0] || nps[0].halb || nps[0].von > 1 || fremd > 0 || !nomenSicher(t, nps[0])) return null
  const s = fuege(nps[0].text, pps.filter((p) => !p.leer).map((p) => p.text))
  return zaehl(s) >= 2 && passt(s) ? { rang: 2, titel: s } : null
}

/** Nachricht in Teilsaetze trennen. */
function teilsaetze(ws: W[]): { t: W[]; neben: boolean }[] {
  const out: { t: W[]; neben: boolean }[] = []
  let cur: W[] = []
  let neben = false
  const schluss = (): void => { if (cur.length) out.push({ t: cur, neben }); cur = []; neben = false }
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]
    const vor = ws[i - 1]
    if (cur.length && vor) {
      // „ein Tool, mit dem ich …“ gehoert zusammen
      const bezug = vor.p === ',' && nomen(vor) && verweis(ws, i) > 0 && !(VERWEIS.has(w.n) && np(ws, i) && PASSIERT.has(ws[np(ws, i)!.ende]?.n ?? ''))
      const bezugTun = vor.p === ',' && TUWORT.has(vor.n) && verweis(ws, i) > 0
      if (bezug || bezugTun) vor.p = ''
      else if (vor.p) schluss()
      else if (NEBEN.has(w.n)) schluss()
      else if (/^(?:und|oder|aber|sondern|and|or|but)$/.test(w.n)) {
        const a = ws[i + 1]
        const hatTun = cur.some((x) => TUWORT.has(x.n) || PASSIERT.has(x.n) || EIGENSCHAFT.has(x.n))
        if (!a || w.n === 'aber' || w.n === 'but' || FUERWORT.has(a.n) || VERHAELTNIS.has(a.n) || (TUWORT.has(a.n) && !(a.n in DING)) || a.n in NURMIT || PASSIERT.has(a.n) || MODAL.has(a.n) || FRAGEWORT.has(a.n) || (hatTun && ARTIKEL.has(a.n) && !cur.some((_x, q) => q > 1 && nomen(cur[q - 1]) && verweis(cur, q) > 0))) { schluss(); continue }
      } else if (befehl(ws, i) && cur.length > 1 && (cur.some((x) => PASSIERT.has(x.n) || nomen(x)) || INF.test(vor.n))) schluss()
      else if (PASSIERT.has(w.n) && !(w.n in DING) && !VERHAELTNIS.has(ws[i - 2]?.n ?? '') && TUWORT.has(vor.n) && INF.test(vor.n) && !MODAL.has(w.n)) schluss()
      else if (/^(?:man|ich|es|er|sie|wir|du)$/.test(w.n) && [MODAL, PASSIERT].some((l) => l.has(ws[i + 1]?.n ?? '')) && cur.some((x) => PASSIERT.has(x.n)) && ![MODAL, PASSIERT, FRAGEWORT, VERWEIS, ARTIKEL, VERHAELTNIS].some((l) => l.has(vor.n)) && !TUWORT.has(vor.n)) schluss() // „… ist zu dünn man kann nichts lesen“
      else if (FRAGEWORT.has(w.n) && !VERWEIS.has(w.n) && w.n !== 'wie' && cur.some((x) => PASSIERT.has(x.n))) schluss()
    }
    if (!cur.length && NEBEN.has(w.n)) { neben = true; continue }
    cur.push(w)
  }
  schluss()
  return out
}

/** Befehlsform mitten im Text („… mach mal die farben anders“): Stamm ohne Endung, nicht nach „ich“. */
function befehl(ws: W[], i: number): boolean {
  const w = ws[i]
  const v = TUWORT.get(w.n)
  if (!v || w.n in DING || /(?:en|t)$/.test(w.n)) return false
  const vor = ws[i - 1]
  if (!vor || /^(?:ich|es|er|sie|man)$/.test(vor.n) || VORSILBE.has(w.n)) return false
  const nach = ws[i + 1]
  return !!nach && !/^(?:ich|es|er|sie|man|kann|will)$/.test(nach.n) && (FUERWORT.has(nach.n) || ARTIKEL.has(nach.n) || nomen(nach) || beiwort(nach) || VERHAELTNIS.has(nach.n))
}

/** Einleitungen ohne Inhalt vorn abschneiden; merkt sich, ob es eine Bitte bzw. ein Wunsch ist. */
function ohneVorspann(t: W[]): { t: W[]; bitte: boolean; wunsch: boolean; hilfe: boolean } {
  let i = 0
  let bitte = false
  let wunsch = false
  let hilfe = false
  for (let g = 0; g < 14 && t[i]; g++) {
    const a = t[i].n
    const b = t[i + 1]?.n ?? ''
    if (/^(?:pass|hör|hört|warte|stell)$/.test(a) && /^(?:auf|zu|mal|vor|dir)$/.test(b)) { i += b === 'dir' && t[i + 2]?.n === 'vor' ? 3 : 2; continue }
    if (/^(?:schau|guck|kuck|sieh|sag|sagt|weißt|glaubst|meinst|denkst|check)$/.test(a) && (FUERWORT.has(b) || FRAGEWORT.has(b)) && !np(t, i + 1)) { i++; continue }
    // „siehe screenshot …“, „gibt es eine möglichkeit …“
    if (a === 'siehe') { i += /^(?:screenshot|screenshots|bild|foto|anhang|oben|unten)$/.test(b) ? 2 : 1; continue }
    if (/^gibt?$/.test(a) && b === 'es') { const m = t.findIndex((w, x) => x > i && x < i + 5 && /^(?:möglichkeit|weg|option|trick)$/.test(w.n)); if (m > 0) { bitte = true; i = m + 1; continue } }
    if (/^(?:erklär|erkläre|erklären|zeig|zeige)$/.test(a) && (FRAGEWORT.has(b) || (FUERWORT.has(b) && FRAGEWORT.has(t[i + 2]?.n ?? '')))) { i++; continue }
    if (wunsch && a === 'das' && t[i + 1] && !t[t.length - 1].n.endsWith('en') && TUWORT.has(t[t.length - 1].n)) { i++; continue }
    if (a === 'hilfe' || (ARTIKEL.has(a) && b === 'hilfe')) { i += a === 'hilfe' ? 1 : 2; hilfe = true; while (t[i] && /^(?:bei|beim|mit)$/.test(t[i].n)) i++; continue }
    if (a === 'dass') bitte = true
    if (a === 'dass' || istGruss(a) && !(a in DING)) { i++; continue }
    if (a === 'hilf' || a === 'helfen' || a === 'hilfst') { i++; hilfe = true; while (t[i] && /^(?:mir|uns|bei|beim|mit|dabei|dem|der)$/.test(t[i].n)) i++; continue }
    if (/^(?:problem|frage|aufgabe|thema|idee|folgendes)$/.test(a) && t[i].p) { i++; continue }
    if (ARTIKEL.has(a) && /^fragen?$/.test(b) && /^(?:zu|zum|zur|nach|wegen|bezüglich)$/.test(t[i + 2]?.n ?? '')) { i++; hilfe = true; continue }
    if (/^fragen?$/.test(a) && /^(?:zu|zum|zur|nach|wegen|bezüglich)$/.test(b)) { i += 2; continue }
    if (MODAL.has(a)) {
      if (WUNSCH.has(a)) wunsch = true
      // „haben“ ohne Wunsch („ich hab hier ne csv“) sagt nichts
      if (/^(?:kannst|könntest|würdest|magst|willst|sollst|musst|muss|müssen|soll|lass|können|könnten|kann|könnte|will|möchte|wollen)$/.test(a)) bitte = true
      i++
      continue
    }
    if (FUERWORT.has(a) && !FRAGEWORT.has(a) && !(ARTIKEL.has(a) && np(t, i))) { i++; continue }
    break
  }
  return { t: t.slice(i), bitte, wunsch, hilfe }
}

/** Titel aus einem Fliesstext-Absatz oder '' (nichts Sicheres gefunden). */
export function titelAusText(text: string): string {
  // Der Ort steht schon am Chat: „im Ordner Projekte/beispiel-1“ faellt weg
  const alle = worte(text.replace(/\bto[ -]do\b/gi, 'todo').replace(/\bvier gewinnt\b/gi, 'viergewinnt').replace(/\s(?:im|in dem|in meinem|in den|unter)\s+(?:ordner|verzeichnis|projektordner|unterordner)\s+[„"'`]?[^\s„“"'`]*[\\/][^\s“"'`]*[“"'`]?/gi, ' '))
  gepflegt = alle.filter((w) => !w.anfang && !w.datei && /^\p{Lu}\p{Ll}/u.test(w.o) && !(w.n in NAMEN)).length >= 1
  // Fuellwoerter fallen weg, ihr Satzzeichen bleibt
  const ws: W[] = []
  for (const w of alle) {
    if (w.n === 'schnell' && /^(?:zu|so)$/.test(alle[alle.indexOf(w) - 1]?.n ?? '') && ws.some((x) => PASSIERT.has(x.n))) { ws.push({ ...w, n: 'schnell', ding: false }); continue } // „verschwindet zu schnell“
    if (FUELLWORT.has(w.n) && w.n !== 'man' && !(EIGENSCHAFT.has(w.n) && ws.length > 1)) { const l = ws[ws.length - 1]; if (w.p && l && !l.p) l.p = w.p; continue }
    ws.push({ ...w })
  }
  // „stehen links“ ist eine Richtung, „alle links“ sind Dinge
  ws.forEach((w, i) => { const v = ws[i - 1]; if (w.n === 'links' && (v ? ARTIKEL.has(v.n) || TUWORT.has(v.n) || /^(?:keine|tote|toten|kaputte|kaputten|externe|externen)$/.test(v.n) || (NAMEN[v.n] ?? DING[v.n]) !== undefined && !ws[i + 1] : true)) w.ding = true })
  if (!ws.length) return ''
  let best: Teil | null = null
  let davor: NP | null = null
  // Eine Verneinung darf nie verloren gehen: „lässt sich nicht anklicken“ ist nicht „anklicken“
  let nein = false
  const nimm = (x: Teil | null, abzug = 0): void => { if (x && titelBrauchbar(x.titel) && (!nein || /(?:^| )(?:nicht|nichts|nie|kein\p{L}*)(?: |$)|(?:ändern|verschönern|beheben)$/iu.test(x.titel)) && (!best || x.rang - abzug > best.rang)) best = { ...x, rang: x.rang - abzug } }
  for (const s of teilsaetze(ws)) {
    const abzug = s.neben ? 1.5 : 0
    const v = ohneVorspann(s.t)
    if (!v.t.length) continue
    nein = v.t.some((w) => /^(?:nicht|nichts|nie|niemals|kein\p{L}*)$/u.test(w.n))
    const istFrage = FRAGEWORT.has(v.t[0].n) && (v.t[0].n !== 'was' || !np(v.t, 1))
    if (istFrage) { nimm(frage(v.t), abzug); continue }
    const befehlVorn = !!tuVorn(v.t) && (!(v.t[0].n in DING) || !!v.t[1] && (/^(?:mir|uns)$/.test(v.t[1].n) || ARTIKEL.has(v.t[1].n)))
    const probl = v.t.some((w) => PASSIERT.has(w.n) || w.n in AUFGELOEST)
    if (v.hilfe && !probl) v.wunsch = true
    else if (v.hilfe) v.bitte = v.wunsch = false
    if (v.bitte || v.wunsch || befehlVorn || NURMIT[v.t[0].n]) {
      const a = auftrag(v.t, v.wunsch, v.bitte)
      // „der text ist zu klein mach den größer“: das Fuerwort meint das Ding aus dem Teilsatz davor
      const f = a || !davor ? -1 : v.t.findIndex((w, i) => /^(?:die|den|das|sie|ihn|es|diese|diesen)$/.test(w.n) && !np(v.t, i))
      const b = f < 0 ? null : auftrag(v.t.map((w, i) => (i === f ? { n: davor!.kopf, o: davor!.text, p: w.p, datei: true } : w)), false, true)
      nimm(a ?? (b && !/(?:beheben|reparieren|prüfen|ansehen)$/.test(b.titel) ? b : null), abzug - (b ? 0.5 : 0))
    }
    else if (!probl) { nimm(auftrag(v.t, false, true, true), abzug + 0.5); nimm(wuenschtAnders(v.t), abzug) }
    if (probl && !(v.bitte || v.wunsch || befehlVorn)) nimm(problem(v.t, false, s.neben), abzug)
    nimm(nennung(v.t), abzug)
    davor = dinge(v.t).nps[0] ?? davor
  }
  const b = best as Teil | null
  return b ? gross(b.titel) : ''
}

const BEFEHLE = /^(?:npm|npx|git|pip|cargo|node|python3?|make|cmake|gcc|clang|docker|kubectl|curl|ssh|yarn|pnpm|go|rustc|java|dotnet)$/
/** Erster Buchstabe gross - nicht bei Dateinamen, Befehlen und Bezeichnern. */
export function gross(s: string): string {
  const erstes = s.split(/\s/)[0] ?? ''
  if (/[./\\_`$@#(]|^\p{Ll}+\p{Lu}/u.test(erstes) || BEFEHLE.test(erstes)) return s
  return gross1(s)
}

// ---- Guete: taugt der Titel? ----
const ALLGEMEIN = new Set(`hilfe hilfestellung unterstützung projekt projekte benutzer benutzeranfrage nutzer nutzeranfrage user anfrage anfragen anliegen code quellcode änderung änderungen codeänderungen aufgabe aufgaben problem probleme
frage fragen fehler bug bugs fehlerbehebung chat unterhaltung konversation gespräch titel thema themen programmierung anpassung anpassungen verbesserung verbesserungen implementierung umsetzung analyse diskussion begrüßung gruß grüße hallo hi moin test tests
nachricht antwort allgemein allgemeine allgemeines allgemeiner verschiedenes sonstiges diverses kurze kurzer kleine kleiner kleines neue neuer neues weitere aktuelle erste session sitzung arbeit arbeiten task request help support question project changes change update updates general new chat conversation
mach mache machen tun bearbeiten beheben ändern anpassen verbessern erstellen machen helfen umsetzen besprechen klären lösen prüfen testen beantworten analysieren starten fortsetzen weiter weitermachen erklären durchführen fix fixing coding programmieren softwareentwicklung entwicklung datei dateien ding dinge sache sachen etwas forge assistent
gut erledigt fertig okay ok klar gerne gern super alles verstanden passt done sure`.split(/\s+/))
const STOPP = new Set('der die das den dem des ein eine einen einem einer eines mein meine und oder im in ins am an auf aus bei beim mit von vom zu zum zur für über um als wie was ist sind wird the a an of for to in on with and or by from'.split(' '))
/** So redet man, so heisst kein Chat. */
const GEREDET = new Set('ich du mir mich dir dich wir uns mal bitte kannst könntest möchte will brauche hab habe halt irgendwie eben digga alter please ich’s'.split(' '))
const teileVon = (s: string): string[] => s.toLowerCase().split(/[\s,:;/„“"'()]+/).flatMap((x) => (/^\p{L}+(?:-\p{L}+)+$/u.test(x) ? x.split('-') : [x])).map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, '')).filter(Boolean)

/** Gebeugte Tuwoerter, an denen man einen ganzen Satz erkennt. */
const IST = new Set('ist sind war waren hat haben hatte hatten is are were has have'.split(' '))
const GEBEUGT = new Set('wird werden wurde kann können konnte muss müssen soll geht gehen ging läuft laufen lief liegt liegen lag steht stehen gibt gab macht machen funktioniert funktionieren klappt heißt heißen zeigt zeigen beträgt bedeutet dauert kostet braucht brauchen enthält bleibt bleiben fehlt fehlen kommt kommen passt stimmt besteht bestehen runs works'.split(' '))
/**
 * Hat das Modell auf die Titel-Frage normal geantwortet („Der Mond hat 3474 km Durchmesser.“)? Ein Satz mit gebeugtem Tuwort, der einen
 * Schlusspunkt hat oder mit einem Artikel beginnt; mit „ist/hat …“ immer. Fragen („Was ist ein Monoid“) sind Themen, keine Saetze.
 * Nur fuer Antworten ohne Titel-Tag: aus den eigenen Worten und im Tag ist „Links sind kaputt“ ein guter Titel.
 */
export function istAntwortSatz(roh: string): boolean {
  const t = roh.trim().replace(/[\s"“”»*_`]+$/, '')
  const w = teileVon(t)
  if (FRAGEWORT.has(w[0] ?? '')) return false
  const mitte = w.slice(1, -1)
  if (mitte.some((x) => IST.has(x))) return true
  return (/[.!]$/.test(t) && w.slice(1).some((x) => GEBEUGT.has(x) || IST.has(x))) || (/^(?:der|die|das|es|ein|eine|the)$/.test(w[0] ?? '') && mitte.some((x) => GEBEUGT.has(x)))
}

/** Woerter eines Titels, die ihn unterscheidbar machen. */
export function titelKern(titel: string): string[] {
  return teileVon(titel).filter((w) => !STOPP.has(w) && !ALLGEMEIN.has(w) && !FUELLWORT.has(w))
}

/**
 * Taugt ein Titel (aus den eigenen Worten, vom Modell oder aus der Nachfrage)? 2 bis 6 Woerter („Ausgaben-App“ zaehlt als zwei), hoechstens
 * TITEL_ZEICHEN_MAX Zeichen, kein abgeschnittener Satz, nichts Allgemeines. nachrichten = eigene Nachrichten des Benutzers: ein Titel, der
 * nur seinen Satz wiederholt, zaehlt nicht.
 */
export function titelBrauchbar(titel: string, nachrichten: string[] = []): boolean {
  const t = titel.trim()
  if (!t || t.length > TITEL_ZEICHEN_MAX || /…|\.\.\.$/.test(t)) return false
  const woerter = t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  if (woerter.length > TITEL_WOERTER_MAX) return false
  const teile = teileVon(t)
  if (teile.length < 2) return false
  if (teile.some((w) => GEREDET.has(w))) return false
  if (!titelKern(t).length || !titelKern(t).some((w) => w.length >= 2)) return false
  // Platzhalter bzw. Beispiel aus der Regel im Systemprompt abgeschrieben (TITLE_RULE)
  if (/^ding und tätigkeit\b/i.test(t)) return false
  if (/^ausgaben-app bauen$/i.test(t) && nachrichten.length && !nachrichten.some((n) => /ausgab|geld|haushalt|budget/i.test(n))) return false
  if (/^(?:und|oder|aber|weil|dass|wenn)\b/i.test(t) || STOPP.has(teile[teile.length - 1]) && !/^(?:an|aus|auf|um|ein|zu|in)$/.test(teile[teile.length - 1])) return false
  const flach = (s: string): string => teileVon(s).join(' ')
  const f = flach(t)
  // Der ganze (laengere) Satz des Benutzers bzw. ein Stueck davon mit gebeugtem Tuwort ist kein Titel
  if (teile.length >= 5) {
    for (const n of nachrichten) {
      const m = ` ${flach(n)} `
      if (m.trim() === f || (m.includes(` ${f} `) && !FRAGEWORT.has(teile[0]) && teile.some((w) => PASSIERT.has(w) || MODAL.has(w)))) return false
    }
  }
  return true
}

/** Hat die Nachricht ueberhaupt ein Thema (irgendein Wort mit Inhalt)? „moin“, „test“, „mach weiter“, „schau dir das mal an“ haben keins. */
export function hatThema(text: string): boolean {
  const ws = worte(text).filter((w) => !FUELLWORT.has(w.n))
  const inhalt = ws.filter((w) => (w.datei || nomenOhneStil(w) || offen(w) || RICHTUNG.has(w.n) || ZUSTAND.has(w.n)) && !ALLGEMEIN.has(w.n) && !istGruss(w.n) && !NURMIT[w.n] && !/^(?:weiter|weitermachen|continue|go|los|ping|probe|testing|danke|dank|thanks|super|cool|nice|top|perfekt|hältst|denkst|meinst|sag|schau|guck|funktioniert|jo|jup|genau|stimmt|richtig|sagst|siehst|gehts|läuft)$/.test(w.n))
  return inhalt.length > 0
}
const nomenOhneStil = (w: W): boolean => w.n in NAMEN || (w.n in DING && !ALLGEMEIN.has(w.n)) || !!dingEndung(w.n)
