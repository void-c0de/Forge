// Welle 91: die Zeile im Chat zu „Verlauf zusammenfassen“ (/komprimieren, Knopf, Befehlsliste, Handy) und „Alte Ausgaben entfernen“.
// Vorher verschwand der Befehl einfach aus dem Eingabefeld: Niemand sah, dass Forge gerade zusammenfasst und wie viel es gebracht hat.
// Reine Logik ohne Node-Importe - Hauptprozess, Fenster und App nutzen dieselbe Datei, damit ueberall dieselben Worte und Zahlen stehen
// (auch in der Zeile, wenn Forge waehrend eines Auftrags von selbst kuerzt).
//
// Wichtig: Eine Kuerzung ist KEINE Nachricht. Sie steht neben dem Verlauf (Session.kuerzungen) und geht deshalb nie ans Modell, aendert
// keinen Titel und keine Reihenfolge der Chats.
import type { CompressMethod } from './types'

/** laeuft = Forge arbeitet noch daran, fertig = gekuerzt, nichts = es gab nichts zu kuerzen, fehler / abgebrochen = nichts geaendert. */
export type KuerzungStand = 'laeuft' | 'fertig' | 'nichts' | 'fehler' | 'abgebrochen'
export interface Kuerzung {
  /** Kennung vom Fenster bzw. der App: daran erkennt die Anzeige ihre eigene laufende Zeile im gespeicherten Chat wieder. */
  id: string
  method: CompressMethod
  /** Beginn (Uhr der laufenden Zeile). */
  at: number
  endAt?: number
  /** So viele Nachrichten hatte der Chat beim Befehl: Die Zeile steht hinter der letzten davon und bleibt dort, wenn es weitergeht. */
  nach: number
  stand: KuerzungStand
  /** Token, die das Modell vorher bzw. nachher fuer den Verlauf bekommt (geschaetzt wie ueberall in Forge). */
  before?: number
  after?: number
  /** Die Zusammenfassung, wie das Modell sie bekommt (nur beim Zusammenfassen). */
  text?: string
  /** Bei fehler: was schiefging, in Worten. */
  grund?: string
}
/** So viele Zeilen merkt sich ein Chat hoechstens (die aeltesten fallen weg). */
export const KUERZUNGEN_MAX = 20

const zahl = (n: number): string => Math.max(0, Math.round(n)).toLocaleString('de-DE')
/** „42.000 → 6.200 Token, 85 % kürzer“ - dieselbe Angabe fuer den Befehl, den Knopf und das Kuerzen von selbst waehrend eines Auftrags. */
export function kuerzungZahlen(before: number, after: number): string {
  const pct = before > 0 ? Math.round(((before - after) / before) * 100) : 0
  return `${zahl(before)} → ${zahl(after)} Token${pct > 0 ? `, ${pct} % kürzer` : ''}`
}

export interface KuerzungZeile {
  /** Vorn in der Zeile, z. B. „Fasst den Verlauf zusammen“. */
  verb: string
  /** Hinten: Zahlen bzw. der Grund. Leer, solange es laeuft (dort steht die Uhr). */
  ergebnis: string
  ton?: 'schlecht'
  /** Ein ganzer Satz fuer den Vorleser und kurze Meldungen: „Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer“. */
  satz: string
}
/** Woraus die Zeile besteht - PC und App zeigen genau das. */
export function kuerzungZeile(k: Pick<Kuerzung, 'method' | 'stand' | 'before' | 'after' | 'grund'>): KuerzungZeile {
  const zus = k.method === 'summarize'
  const mit = (verb: string, ergebnis: string, ton?: 'schlecht'): KuerzungZeile => ({ verb, ergebnis, ...(ton ? { ton } : {}), satz: ergebnis ? `${verb}: ${ergebnis}` : verb })
  switch (k.stand) {
    case 'laeuft': return mit(zus ? 'Fasst den Verlauf zusammen' : 'Entfernt alte Ausgaben', '')
    case 'fertig': return mit(zus ? 'Verlauf zusammengefasst' : 'Alte Ausgaben entfernt', k.before !== undefined && k.after !== undefined ? kuerzungZahlen(k.before, k.after) : '')
    case 'nichts': return mit('Nichts gekürzt', zus ? 'Der Verlauf ist noch kurz, es gab nichts zusammenzufassen' : 'Es gab keine alten Ausgaben mehr zu entfernen')
    case 'abgebrochen': return mit(zus ? 'Zusammenfassen abgebrochen' : 'Entfernen abgebrochen', 'Der Verlauf ist unverändert')
    case 'fehler': return mit(zus ? 'Zusammenfassen ging nicht' : 'Entfernen ging nicht', (k.grund ?? '').trim() || 'Der Verlauf ist unverändert', 'schlecht')
  }
}
/** Warum es gerade nicht geht (ein Auftrag laeuft: das Modell hat nur einen Platz, und der Auftrag fuehrt seinen Verlauf selbst). */
export const kuerzenGesperrt = (method: CompressMethod): string =>
  `${method === 'summarize' ? 'Zusammenfassen' : 'Entfernen'} geht erst, wenn kein Auftrag mehr läuft. Forge kürzt während eines Auftrags von selbst, sobald es nötig wird.`

/** Zeilen eines Chats: gespeicherte, dazu die eigene (laufende oder gerade beendete) dieses Fensters - dieselbe Kennung zaehlt nur einmal. */
export function kuerzungenVon(gespeichert: readonly Kuerzung[] | undefined, eigene: Kuerzung | undefined, nachrichten: number): Kuerzung[] {
  // Steht das Ergebnis schon im gespeicherten Chat, gilt es: Der PC ist fertig geworden, auch wenn die Antwort hier nicht ankam (Verbindung
  // zum Handy weg, „Abbrechen“ kam zu spät). Sonst stünde „ging nicht“ über einem Verlauf, der sehr wohl zusammengefasst ist.
  const da = eigene && eigene.stand !== 'fertig' && eigene.stand !== 'nichts' && gespeichert?.some((k) => k.id === eigene.id)
  const meine = da ? undefined : eigene
  const l = [...(gespeichert ?? []).filter((k) => k.id !== meine?.id), ...(meine ? [meine] : [])]
  // nach dem Zurueckspulen gibt es die Stelle nicht mehr: die Zeile rutscht nicht an eine fremde Stelle, sie faellt weg
  return l.filter((k) => k.nach <= nachrichten).sort((a, b) => a.nach - b.nach || a.at - b.at)
}
/**
 * Hinter welchem Stück des Chats jede Zeile steht. anfaenge = fuer jedes gezeichnete Stueck (eine Nachricht, auch mehrere zu einem Schritt
 * zusammengefasste) die Stelle seiner ersten Nachricht, aufsteigend. Ergebnis: Nummer des Stuecks -> Zeilen dahinter; -1 = ganz oben.
 */
export function kuerzungenJeItem(l: readonly Kuerzung[], anfaenge: readonly number[]): Map<number, Kuerzung[]> {
  const m = new Map<number, Kuerzung[]>()
  for (const k of l) {
    let i = anfaenge.length - 1
    while (i >= 0 && anfaenge[i]! >= k.nach) i--
    m.set(i, [...(m.get(i) ?? []), k])
  }
  return m
}
/** Neue Zeile in die gespeicherte Liste (hoechstens KUERZUNGEN_MAX, dieselbe Kennung ersetzt). */
export const mitKuerzung = (l: readonly Kuerzung[] | undefined, k: Kuerzung): Kuerzung[] => [...(l ?? []).filter((x) => x.id !== k.id), k].slice(-KUERZUNGEN_MAX)
