// Laufender Text ausserhalb von React: der Zustand (reducer) kennt den ganzen Text, hier wird daraus der gleichmaessige Fluss des PCs
// (lib/strom.ts, hoechstens 60 Bilder je Sekunde, unsichtbar = keine Arbeit). Dazu die Live-Tok/s und die Ausgabe laufender Befehle.
import { useSyncExternalStore } from 'react'
import { stromAbloesen, stromDazu, stromLeer, stromWeg } from '../../../src/renderer/src/lib/strom'
import { langsamAn } from '../../../src/renderer/src/lib/takt'
import { getState, abonniere } from './store'

type Kanal = 'content' | 'reasoning'
let lauf: string | null = null
const alt: Record<Kanal, string> = { content: '', reasoning: '' }

function gleiche(k: Kanal, neu: string): void {
  const war = alt[k]
  if (neu === war || !lauf) return
  if (neu.length > war.length && neu.startsWith(war)) stromDazu(lauf, k, neu.slice(war.length))
  else if (!neu) abloesen(k)
  else { stromLeer(lauf, k); stromDazu(lauf, k, neu) }
  alt[k] = neu
}
/** Der Text ist fertig und steht jetzt als Nachricht da: Was noch angezeigt wird, bleibt stehen, bis React es wegnimmt (eine Markierung geht mit),
 *  der naechste Text beginnt in einem neuen Puffer - und in einem neuen Bauteil (useLiveRunde als key). */
let runde = 0
const rundenHoerer = new Set<() => void>()
function abloesen(...kanaele: Kanal[]): void {
  if (!lauf) return
  stromAbloesen(lauf, ...kanaele)
  runde++
  rundenHoerer.forEach((f) => f())
}
const hoereRunde = (f: () => void): () => void => { rundenHoerer.add(f); return () => { rundenHoerer.delete(f) } }
export const useLiveRunde = (): number => useSyncExternalStore(hoereRunde, () => runde, () => runde)
function abgleichen(): void {
  const s = getState()
  if (s.activeRunId !== lauf) {
    if (lauf) { abloesen('content', 'reasoning'); stromWeg(lauf) }
    lauf = s.activeRunId
    alt.content = alt.reasoning = ''
  }
  gleiche('content', s.liveContent)
  gleiche('reasoning', s.liveReasoning)
}
export function stromVerbinden(): () => void { abgleichen(); return abonniere(abgleichen) }

// ---- Live-Tok/s: angekommene Stuecke der letzten Sekunden --------------------------------------------------------------------------
const FENSTER_MS = 2500
let stuecke: { t: number; n: number }[] = []
/** Ein Stueck Text ist angekommen. Der Server schickt meist ein Token je Stueck; groessere Stuecke werden nach Laenge geschaetzt. */
export function tokenKam(text: string, t = Date.now()): void { stuecke.push({ t, n: Math.max(1, Math.round(text.length / 4)) }); if (stuecke.length > 1200) stuecke = stuecke.slice(-600) }
export function tempo(t = Date.now()): number {
  stuecke = stuecke.filter((x) => t - x.t < FENSTER_MS)
  if (stuecke.length < 3) return 0
  const dauer = Math.max(400, t - stuecke[0]!.t)
  return Math.round((stuecke.reduce((a, x) => a + x.n, 0) / dauer) * 1000)
}
/** Mitlaufende Zahl, hoechstens zweimal je Sekunde und nur, solange sie zu sehen ist. */
export function useTempo(an: boolean): number { return useSyncExternalStore(an ? (f) => langsamAn(f, 500) : () => () => undefined, () => (an ? tempo(Math.floor(Date.now() / 500) * 500) : 0), () => 0) }

// ---- Ausgabe laufender Befehle ------------------------------------------------------------------------------------------------------
export const AUSGABE = 'ausgabe'
const AUSGABE_MAX = 200_000
export function ausgabeKam(id: string, text: string): void { stromDazu(AUSGABE, id, text, AUSGABE_MAX) }
export function ausgabeNeu(id: string, text: string): void { stromLeer(AUSGABE, id); stromDazu(AUSGABE, id, text, AUSGABE_MAX) }
