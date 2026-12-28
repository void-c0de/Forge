// Welle 12b Baustein 5b: Strukturierte Reflexion nach verify rot.
// Nach einem roten verify verlangt der Harness vor der naechsten Datei-Aenderung drei Zeilen: Hypothese / Beleg / Aenderung.
// Fehlen sie, haelt der Harness die Aenderungen dieser Antwort EINMAL zurueck (Tool-Ergebnis mit Hinweis). Taucht dieselbe Hypothese
// nach einem weiteren roten verify wieder auf, kommt der Hinweis "Ansatz wechseln" (Erweiterung des Schleifen-Waechters).
// Rein, ohne Datei-/Prozesszugriff.
import type { Reflection } from '../types'
import { HARNESS_LOOP_PREFIX, HARNESS_REFLECT_PREFIX } from '../types'

/** Harness-Nachricht nach verify rot. */
// Welle 13c: Tool-Call im SELBEN Schritt verlangen - sonst schrieb das Modell nur die drei Zeilen und der Lauf endete als "fertig"
export const REFLECT_REQUEST = `${HARNESS_REFLECT_PREFIX}: verify ist rot. Bevor du die nächste Datei änderst, schreibe genau drei Zeilen in deine Antwort und rufe im SELBEN Schritt das passende Tool auf (z. B. edit_file):\nHypothese: <vermutete Ursache, ein Satz>\nBeleg: <Zeile/Meldung aus der Ausgabe, die das zeigt>\nÄnderung: <was du jetzt änderst und warum das die Ursache behebt>`

/** Tool-Ergebnis fuer zurueckgehaltene write_file/edit_file-Aufrufe. */
export const REFLECT_MISSING = `${HARNESS_REFLECT_PREFIX}: Änderung NICHT ausgeführt – nach verify rot zuerst die drei Zeilen Hypothese / Beleg / Änderung schreiben, dann dieselbe Änderung erneut aufrufen (falls sie zur Hypothese passt).`

/** Abschlussversuch, nachdem eine Aenderung zurueckgehalten wurde und seitdem nichts geaendert ist (Pruefung Welle 12: sonst endete
 *  der Lauf als "Erfolg", obwohl die zurueckgehaltene Aenderung nie geschrieben wurde). */
export const REFLECT_HELD_FINISH = `${HARNESS_REFLECT_PREFIX}: Abschluss nicht akzeptiert – deine letzte Änderung wurde NICHT ausgeführt (Hypothese / Beleg / Änderung fehlten), die Datei ist unverändert. Schreibe die drei Zeilen und rufe die Änderung erneut auf.`

const LABELS: Record<keyof Reflection, string> = {
  hypothesis: '(?:hypothese|hypothesis|vermutung|ursache)',
  evidence: '(?:beleg|evidence|nachweis)',
  change: '(?:änderung|aenderung|anderung|change|fix|plan)'
}

function field(text: string, label: string): string {
  const re = new RegExp(`^[\\s>#\\-\\d.)]*${label}\\s*[:：]\\s*(\\S.*)$`, 'imu')
  const m = re.exec(text)
  return m ? m[1].trim() : ''
}

/** Drei Zeilen aus Antwort (und Denktext) lesen; null, wenn Hypothese, Beleg oder Aenderung fehlt. Markdown (*, _, `) zaehlt nicht. */
export function parseReflection(text: string): Reflection | null {
  const t = text.replace(/[*_`]/g, '')
  const r: Reflection = { hypothesis: field(t, LABELS.hypothesis), evidence: field(t, LABELS.evidence), change: field(t, LABELS.change) }
  return r.hypothesis && r.evidence && r.change ? r : null
}

const STOP = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder', 'ist', 'sind', 'wird', 'werden', 'nicht',
  'kein', 'keine', 'mit', 'von', 'vom', 'zum', 'zur', 'auf', 'aus', 'bei', 'fuer', 'für', 'weil', 'dass', 'da', 'im', 'in', 'an', 'am', 'es',
  'the', 'and', 'not', 'for', 'with', 'from', 'that', 'this', 'because', 'wrong', 'falsch', 'fehler', 'error', 'problem', 'ursache'
])

/** Wortmenge einer Hypothese (klein, Umlaute vereinheitlicht, ohne Fuellwoerter und Zahlen). */
export function hypothesisWords(h: string): Set<string> {
  const norm = h.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  return new Set(norm.split(/[^a-z0-9_]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP.has(w)))
}

/** Gleiche Hypothese? Jaccard der Wortmengen >= 0.6 (oder gleicher Text, wenn keine Woerter uebrig bleiben). */
export function sameHypothesis(a: string, b: string): boolean {
  const A = hypothesisWords(a)
  const B = hypothesisWords(b)
  if (!A.size || !B.size) return a.trim().toLowerCase() === b.trim().toLowerCase()
  let inter = 0
  for (const w of A) if (B.has(w)) inter++
  return inter / (A.size + B.size - inter) >= 0.6
}

/** Hinweis: dieselbe Hypothese hat den Fehler schon einmal nicht behoben. */
export function repeatedHypothesisNote(previous: string): string {
  return `${HARNESS_LOOP_PREFIX}: Gleiche Hypothese wie in einem früheren Versuch („${previous.slice(0, 200)}“) – danach war verify weiter rot. Wechsle den Ansatz: verwirf diese Annahme, belege die Ursache neu (Debug-Ausgabe, einzelner Test, Fehlerstelle lesen) und stelle eine ANDERE Hypothese auf.`
}
