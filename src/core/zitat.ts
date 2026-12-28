// Welle 74, Zitieren (docs/design/DESIGN.md „Zitieren (PC und Handy)“): eine markierte Stelle geht mit der eigenen Nachricht ans Modell.
// Rein gerechnet, ohne Node und ohne DOM - PC (Fenster und Hauptprozess) und Handy nutzen dieselbe Datei.
//
// Eine Nachricht mit Zitaten besteht aus zwei Teilen, die zusammengehoeren:
//   content = "<Zitate als Markdown>\n\n<eigener Text>" - das bekommt das Modell. Es wird beim Senden EINMAL geschrieben und danach nie mehr
//             veraendert (KV-Cache). Suche, Export und aeltere Versionen der App lesen einfach diesen Text.
//   zitate  = dieselben Zitate als Daten (Anzeige als Block, Ändern, Neu senden, Sprung zur Quelle). laenge sagt, wo in content der eigene
//             Text anfaengt.

/** Woher ein Zitat stammt. */
export type ZitatArt = 'antwort' | 'eigene' | 'gedanke' | 'schritt' | 'datei' | 'aenderung' | 'ansicht'

/** Stelle im Verlauf bzw. in der Datei - Nachricht plus Zeichenabstand, nie ein DOM-Knoten (der wird beim Zeichnen ersetzt). Gezaehlt
 *  werden Zeichen ohne Leerraum; kopf und fuss (Anfang und Ende der Stelle) finden sie wieder, wenn sich davor etwas auf- oder zuklappt. */
export interface ZitatStelle {
  /** createdAt der Nachricht, in deren Zeile die Stelle beginnt (fehlt bei Datei und Änderungen) */
  n?: number
  rolle?: 'user' | 'assistant'
  /** Auftrag, dessen Änderungen gezeigt wurden (nur art 'aenderung') */
  lauf?: string
  ab: number
  lang: number
  kopf: string
  fuss: string
}

export interface Zitat {
  id: string
  /** Der markierte Text, wie er dasteht (fuer die Anzeige ungekuerzt bis ZITAT_ANZEIGE_MAX). */
  text: string
  art: ZitatArt
  /** Datei (relativ) bzw. Name des Schritts */
  name?: string
  von?: number
  bis?: number
  notiz?: string
  /** Im Eingabefeld: voller Pfad des Bildes. In einer gesendeten Nachricht: Dateiname unter <Daten>/attachments (wie ChatImage.file). */
  bilder?: string[]
  stelle?: ZitatStelle
  /** Nur im Eingabefeld: mit @ genannte Dateien der Notiz (Pfad im Text -> voller Pfad), sie gehen als Anhang mit. */
  dateien?: Record<string, string>
  /** Nur gesendet: Zeichen in content, an dem der Teil dieses Zitats endet (dort stehen seine Bilder). */
  ende?: number
}

/** Feld zitate einer Nutzer-Nachricht. */
export interface NachrichtZitate { laenge: number; liste: Zitat[] }

/** Laengere Zitate bekommt das Modell gekuerzt (Anfang und Ende) - der volle Text steht schon im Verlauf. */
export const ZITAT_MODELL_MAX = 2000
/** Mehr merkt sich Forge auch fuer die Anzeige nicht. */
export const ZITAT_ANZEIGE_MAX = 20_000
export const ZITATE_MAX = 20
/** So viel vom Zitierten steht hinter den eigenen Worten, wo Forge sich die Aufgabe merkt (aufgabeMitZitat). */
const AUFGABE_ZITATE_MAX = 480

const zahl = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** Markierten Text aufraeumen: Leerraum am Zeilenende und mehrfache Leerzeilen weg, Einrueckung (Code) bleibt. */
export function zitatText(roh: string): string {
  return roh.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '').slice(0, ZITAT_ANZEIGE_MAX)
}

/** Eine Zeile (Karte, Blase, Vorlesen). */
export const zitatZeile = (z: Pick<Zitat, 'text'>, max = 400): string => { const t = z.text.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t }

/** Schnitt nicht mitten in ein Zeichen (Ersatzpaar) legen. */
const halb = (t: string, i: number): boolean => { const c = t.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff }

/** Zitat fuer das Modell: hoechstens max Zeichen, Anfang und Ende bleiben, moeglichst an ganzen Zeilen bzw. Woertern geschnitten. */
export function kuerzeZitat(text: string, max = ZITAT_MODELL_MAX): string {
  if (text.length <= max) return text
  const platz = max - 60 // fuer den Hinweis in der Mitte
  let a = Math.floor(platz * 0.6)
  let b = text.length - (platz - a)
  const vorn = Math.max(text.lastIndexOf('\n', a), text.lastIndexOf(' ', a))
  if (vorn > a - 200) a = vorn
  const hinten = [text.indexOf('\n', b), text.indexOf(' ', b)].filter((i) => i >= 0)
  if (hinten.length && Math.min(...hinten) < b + 200) b = Math.min(...hinten) + 1
  if (halb(text, a)) a--
  if (halb(text, b)) b++
  return `${text.slice(0, a).trimEnd()}\n[… ${zahl(b - a)} Zeichen ausgelassen …]\n${text.slice(b).trimStart()}`
}

/** „Zeile 3“ bzw. „Zeilen 3–5“, leer ohne Angabe. */
export function zitatZeilen(z: Pick<Zitat, 'von' | 'bis'>): string {
  if (!z.von) return ''
  return z.bis && z.bis > z.von ? `Zeilen ${z.von}–${z.bis}` : `Zeile ${z.von}`
}
/** Herkunft fuer das Modell („deiner“ = Forge). */
export function herkunft(z: Pick<Zitat, 'art' | 'name' | 'von' | 'bis'>): string {
  const zeilen = zitatZeilen(z)
  const ort = [z.name, zeilen].filter(Boolean).join(', ')
  switch (z.art) {
    case 'eigene': return 'Aus meiner Nachricht'
    case 'gedanke': return 'Aus deinem Nachdenken'
    case 'schritt': return z.name ? `Aus dem Schritt „${z.name}“${zeilen ? `, ${zeilen}` : ''}` : 'Aus einem deiner Schritte'
    case 'datei': return `Aus der Datei ${ort || '(unbekannt)'}`
    case 'aenderung': return `Aus den Änderungen in ${ort || 'diesem Auftrag'}`
    case 'ansicht': return z.name ? `Aus dem Fenster „${z.name}“` : 'Aus einem Fenster von Forge'
    default: return 'Aus deiner Antwort'
  }
}

/** Dieselbe Angabe fuer den Benutzer (Hinweis beim Darueberfahren). */
export function herkunftFuerDich(z: Pick<Zitat, 'art' | 'name' | 'von' | 'bis'>): string {
  switch (z.art) {
    case 'eigene': return 'Aus deiner Nachricht'
    case 'gedanke': return 'Aus dem Nachdenken'
    case 'antwort': return 'Aus der Antwort'
    case 'schritt': return z.name ? herkunft(z) : 'Aus einem Schritt'
    default: return herkunft(z)
  }
}

/** Ein Zitat als Markdown: Herkunft, Zitat, Notiz. */
function einZitat(z: Zitat): string {
  const zeilen = kuerzeZitat(z.text).split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')
  const notiz = z.notiz?.trim()
  return `${herkunft(z)}:\n${zeilen}${notiz ? `\n\nDazu: ${notiz}` : ''}`
}

/** Nachricht schreiben: Zitate vor den eigenen Text setzen. Ohne Zitate bleibt der Text, wie er ist. */
export function mitZitaten(liste: readonly Zitat[], eigen: string): { text: string; zitate?: NachrichtZitate } {
  if (!liste.length) return { text: eigen }
  let kopf = ''
  const mit: Zitat[] = liste.slice(0, ZITATE_MAX).map((z) => {
    kopf += (kopf ? '\n\n' : '') + einZitat(z)
    const { dateien: _dateien, ...rest } = z
    return { ...rest, ende: kopf.length }
  })
  const t = eigen.trim()
  return { text: t ? `${kopf}\n\n${t}` : kopf, zitate: { laenge: kopf.length, liste: mit } }
}

/** Passen Text und Daten zusammen? (Eine fremde oder von Hand veraenderte Nachricht zeigt dann einfach ihren ganzen Text.) */
export function zitateGueltig(text: string, z: NachrichtZitate | undefined): z is NachrichtZitate {
  return !!z?.liste?.length && z.laenge > 0 && z.laenge <= text.length && (z.laenge === text.length || text.startsWith('\n\n', z.laenge)) && /^Aus /.test(text)
}
/** Sichtbarer Text ohne die Zitate davor. */
export function eigenerText(text: string, z: NachrichtZitate | undefined): string {
  return zitateGueltig(text, z) ? text.slice(z.laenge).replace(/^\n\n/, '') : text
}
/** Anderer eigener Text, dieselben Zitate (Ändern einer wartenden oder gesendeten Nachricht) - die Zitate davor bleiben Zeichen fuer Zeichen. */
export function mitEigenemText(text: string, z: NachrichtZitate | undefined, eigen: string): string {
  if (!zitateGueltig(text, z)) return eigen
  const t = eigen.trim()
  return t ? `${text.slice(0, z.laenge)}\n\n${t}` : text.slice(0, z.laenge)
}
/**
 * Was der Benutzer selbst geschrieben hat: Notizen und eigener Text, ohne das Zitierte ('' = nur zitiert). Stichwoerter, Erkennung („nur“,
 * „Danke“, „?“) und die Suche im Wissen sehen NUR das - sonst wirkte ein zitierter Satz aus einer Antwort, Datei oder Webseite wie ein Auftrag.
 */
export function eigeneWorte(text: string, z: NachrichtZitate | undefined): string {
  if (!zitateGueltig(text, z)) return text
  return [...z.liste.map((x) => x.notiz?.trim() ?? ''), eigenerText(text, z).trim()].filter(Boolean).join('\n')
}
/** Nur fuer Titel und Anzeige: die eigenen Worte, ohne solche der Anfang des Zitats. Fuer Entscheidungen eigeneWorte nehmen. */
export function auftragOhneZitat(text: string, z: NachrichtZitate | undefined): string {
  return eigeneWorte(text, z) || (zitateGueltig(text, z) ? zitatZeile(z.liste[0]!, 300) : text)
}
/**
 * Die Aufgabe fuer Kritiker, Zusammenfassung, Etappen und Pruefer: Dort bleibt oft nur der Anfang stehen, deshalb die eigenen Worte zuerst und
 * das Zitierte danach kurz. (Die gesendete Nachricht selbst bleibt, wie sie ist.) ohneInhalt: von solchen Zitaten nur sagen, woher sie sind.
 */
export function aufgabeMitZitat(text: string, z: NachrichtZitate | undefined, o: { hinweis?: string; ohneInhalt?: readonly ZitatArt[] } = {}): string {
  if (!zitateGueltig(text, z)) return text
  const worte = eigeneWorte(text, z)
  const je = Math.max(80, Math.floor(AUFGABE_ZITATE_MAX / Math.min(z.liste.length, 4)))
  const teile = z.liste.slice(0, 4).map((x) => (o.ohneInhalt?.includes(x.art) ? `${herkunft(x)}.` : `${herkunft(x)}: „${zitatZeile(x, je)}“`))
  if (z.liste.length > 4) teile.push(`… und ${z.liste.length - 4} weitere Stellen.`)
  return `${worte ? `${worte}\n\n` : ''}(${worte ? 'Dazu zitiert' : 'Nur zitiert, ohne eigenen Text'}${o.hinweis ? `, ${o.hinweis}` : ''}. ${teile.join(' ')})`
}
/** Text, wie er im Verlauf steht (Zitat, Notiz, eigener Text) - ohne „Aus deiner Antwort:“ und „> “ davor. Suche im Chat und in der Liste. */
export function lesbar(text: string, z: NachrichtZitate | undefined): string {
  if (!zitateGueltig(text, z)) return text
  return [...z.liste.flatMap((x) => [x.text, x.notiz ?? '']), eigenerText(text, z)].filter(Boolean).join('\n')
}
/** Zitate einer gesendeten Nachricht wieder als Entwurf (Rückgängig, Ändern, Neu senden). */
export function alsEntwurf(z: NachrichtZitate | undefined): Zitat[] {
  return (z?.liste ?? []).map(({ ende: _ende, ...x }) => x)
}
/** Mehrere Nachrichten zu einer (nicht mehr eingespeiste gehen als ein neuer Auftrag los): erst alle Zitate, dann die Texte. */
export function zusammen(teile: readonly { text: string; zitate?: NachrichtZitate }[]): { text: string; zitate?: NachrichtZitate } {
  const liste = teile.flatMap((x) => (zitateGueltig(x.text, x.zitate) ? alsEntwurf(x.zitate) : []))
  return mitZitaten(liste, teile.map((x) => eigenerText(x.text, x.zitate).trim()).filter(Boolean).join('\n\n'))
}

let nr = 0
export const zitatId = (): string => `z${Date.now().toString(36)}${(++nr).toString(36)}`
