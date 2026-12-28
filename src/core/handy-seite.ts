// Webseite des Projekts am Handy: Der PC laesst sie in einem versteckten, abgeschotteten Fenster laufen (main/handy-seite.ts), das Handy zeigt
// ihr Bild und schickt, was der Finger tut. Alles ueber die angemeldete, verschluesselte Verbindung der App - kein eigener Port, kein Zugang fuer
// andere. Gemeinsame Angaben beider Seiten, ohne Node und ohne DOM.

/** So lange wartet der PC auf etwas Neues, bevor er „unveraendert“ sagt; das Handy fragt dann gleich wieder. */
export const SEITE_WARTE_MS = 8_000
/** Fragt niemand mehr nach (App zu, Verbindung weg), schliesst der PC die Seite. */
export const SEITE_LEINE_MS = 12_000
/** Eine Seite, die sich von selbst bewegt: hoechstens vier Bilder je Sekunde. Waehrend und kurz nach einer Bedienung schneller. */
export const SEITE_BILD_MS = 250
export const SEITE_BILD_FLINK_MS = 45
export const SEITE_TEXT_MAX = 10_000
export const SEITE_TATEN_MAX = 80
/** Laengerer Text einer Kopieren-Schaltflaeche kommt nicht ans Handy (dann mit Bescheid, nie abgeschnitten). */
export const SEITE_KOPIE_MAX = 200_000

export type SeitenTaste = 'Enter' | 'Tab' | 'Backspace'
/** Was auf der Seite geschehen soll. x, y in Punkten der Seite, von ihrer linken oberen Ecke. */
export type SeitenTat =
  | { a: 'ab' | 'zug' | 'auf'; x: number; y: number }
  /**
   * Ganzer Inhalt des Feldes nr. vor = was dort nach der letzten Tat stand: Ist die Seite inzwischen von selbst ins naechste Feld gesprungen,
   * kommt dort nur das seither Getippte an. Ohne nr (aeltere App) gilt das Feld mit dem Zeiger.
   */
  | { a: 'text'; wert: string; nr?: number; vor?: string }
  | { a: 'taste'; taste: SeitenTaste }
  /** Punkte der Auswahlliste nr */
  | { a: 'wahl'; i: number[]; nr?: number }
  | { a: 'fertig' }
  /** auf eine Frage der Seite (Hinweis, Ja/Nein, Eingabe) */
  | { a: 'antwort'; ok: boolean; text?: string }
  /** Dateien, die das Handy vorher zum PC gebracht hat (remote:datei) */
  | { a: 'dateien'; pfade: string[] }
  | { a: 'zurueck' }
  | { a: 'neu' }
  | { a: 'gehe'; adresse: string }
  /** Zu dieser Stelle rollen und sagen, wo sie ist (Notiz aus der Vorschau) */
  | { a: 'zeige'; sel: string }
  | { a: 'groesse'; breite: number; hoehe: number }

export interface SeitenFeld {
  /** text und zeilen schreibt man, der Rest sind Auswahlen wie am Handy gewohnt */
  art: 'text' | 'zeilen' | 'auswahl' | 'date' | 'time' | 'datetime-local' | 'month' | 'week' | 'color'
  /** Beschriftung des Feldes, soweit die Seite eine hat */
  name: string
  wert: string
  /** Kennwort: der PC schickt nie, was drinsteht */
  geheim?: boolean
  /** Tastatur am Handy: 'email', 'numeric', 'decimal', 'tel', 'url', 'search' */
  tastatur?: string
  /** Kennung: wechselt, wenn der Zeiger in ein anderes Feld springt */
  nr: number
  /** Alle Taten bis zu dieser stecken schon in wert (aeltere PCs sagen es nicht) */
  tat?: number
  oben: number
  hoehe: number
  punkte?: { t: string; an?: boolean; aus?: boolean }[]
  mehrere?: boolean
}
export interface SeitenFrage { art: 'hinweis' | 'janein' | 'eingabe' | 'datei'; text: string; vorgabe?: string; mehrere?: boolean }

/** Stand der Seite; bild fehlt, wenn sich am Bild nichts geaendert hat. */
export interface SeitenStand {
  /** Nummer dieses Stands; das Handy nennt sie bei der naechsten Frage. */
  nr: number
  bild?: string
  /** Gerollt um so viele Punkte, genau zu diesem Bild gehoerend */
  y: number
  /** So weit laesst sich die Seite rollen */
  yMax: number
  /** Hintergrund der Seite, fuer den Rand, dessen Bild beim Wischen noch unterwegs ist */
  grund?: string
  /** Letzte Tat, die vor diesem Bild auf der Seite ankam */
  tat: number
  adresse: string
  titel: string
  laedt: boolean
  zurueck: boolean
  feld: SeitenFeld | null
  frage: SeitenFrage | null
  /** Gezeigte Stelle, gemessen vom Anfang der Seite */
  stelle?: { nr: number; x: number; y: number; b: number; h: number }
  /** Etwas ging nicht (Adresse ausserhalb dieses PCs, Herunterladen); url oeffnet das Handy auf Wunsch selbst (Webseite, Anruf, E-Mail). nr zaehlt mit, damit derselbe Hinweis zweimal kommen kann. */
  hinweis: { nr: number; text: string; url?: string } | null
  fehler?: string
  /** Die Seite wollte das in die Zwischenablage legen. Die des PCs bleibt, wie sie ist; das Handy kopiert auf Antippen. Kommt nur einmal, dann ist es dort. */
  kopie?: { nr: number; text: string }
}
export interface SeiteOffen { id: string; adresse: string; seiten: string[]; fehler?: string }

/** Adresse einer Seite des Projekts in die Seite selbst und den Teil ab ? oder # zerlegen; null = keine davon. Dateinamen duerfen beide Zeichen enthalten. */
export function seiteVon(adresse: string, seiten: readonly string[]): { seite: string; rest: string } | null {
  const seite = seiten.filter((s) => adresse === s || (adresse.startsWith(s) && /[?#]/.test(adresse[s.length]!))).sort((a, b) => b.length - a.length)[0]
  return seite === undefined ? null : { seite, rest: adresse.slice(seite.length) }
}

/** Was zwischen zwei Staenden eines Schreibfelds geschah: hinten weg, dafuer neu. */
export function getippt(vor: string, wert: string): { weg: string; neu: string } {
  let a = 0, b = 0
  while (a < vor.length && a < wert.length && vor[a] === wert[a]) a++
  while (b < vor.length - a && b < wert.length - a && vor[vor.length - 1 - b] === wert[wert.length - 1 - b]) b++
  return { weg: vor.slice(a, vor.length - b), neu: wert.slice(a, wert.length - b) }
}
/** Dasselbe in einem anderen Feld, am Ende. Geloescht wird nur, was dort auch steht. */
export const nachtragen = (alt: string, { weg, neu }: { weg: string; neu: string }): string => (weg && alt.endsWith(weg) ? alt.slice(0, -weg.length) : alt) + neu
