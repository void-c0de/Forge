// Welle 74: der laufende Text aller Auftraege - ausserhalb von React. Je Auftrag und Kanal ein Puffer: der ganze Text ist sofort da
// (Kopieren, Wechseln in einen anderen Chat und zurueck, Abbruch), gezeigt wird er gleichmaessig (lib/ausgeber.ts) im Takt des
// Fensters (lib/takt.ts). Wer etwas anzeigt, abonniert einen Kanal und haengt nur das neue Stueck an - React zeichnet dabei nichts.
//
// Kanaele: 'content' (Antwort), 'reasoning' (Gedanken), 'code' (Code, den das Modell gerade in eine Datei oder einen Befehl schreibt),
// dazu frei benannte, z. B. `ausgabe:<callId>` fuer die Ausgabe eines laufenden Befehls.
import { Ausgeber, ganzesZeichen } from './ausgeber'
import { taktAn } from './takt'
import { zusammen } from '../../../core/lauf-puffer'

export interface Strom {
  text: string
  /** so viele Zeichen sind zu sehen */
  gezeigt: number
  /** wechselt, wenn der Text neu beginnt (naechste Antwort) - Anzeigen fangen dann von vorn an */
  folge: number
}
/** true zurueckgeben = im naechsten Bild noch einmal aufrufen (es ist noch etwas zu zeichnen). */
export type StromHoerer = (s: Strom) => boolean | void
interface Eintrag extends Strom { aus: Ausgeber; abos: Set<StromHoerer>; zeit: number; nochmal?: boolean }
const alle = new Map<string, Map<string, Eintrag>>()
let folge = 0
let takt: (() => void) | null = null
let glatt = true

/** Einstellung „Text fliesst gleichmaessig" bzw. reduzierte Bewegung: aus = alles Angekommene sofort zeigen. */
export function stromGlatt(an: boolean): void { glatt = an }

function eintrag(runId: string, kanal: string): Eintrag {
  let r = alle.get(runId)
  if (!r) alle.set(runId, (r = new Map()))
  let e = r.get(kanal)
  if (!e) r.set(kanal, (e = { text: '', gezeigt: 0, folge: ++folge, aus: new Ausgeber(), abos: new Set(), zeit: 0 }))
  return e
}

/** Neues Stueck Text. Kostet fast nichts - gezeichnet wird erst im Takt. max: wird der Puffer laenger, faellt die aeltere Haelfte weg
 *  (Ausgabe eines Befehls, der tausende Zeilen schreibt). */
export function stromDazu(runId: string, kanal: string, text: string, max = Infinity): void {
  if (!text) return
  const e = eintrag(runId, kanal)
  e.text += text
  if (e.text.length > max) {
    e.text = e.text.slice(e.text.indexOf('\n', e.text.length - max / 2) + 1)
    e.gezeigt = Math.max(0, e.text.length - text.length)
    e.folge = ++folge
  }
  if (!e.abos.size) { e.gezeigt = e.text.length; return } // niemand sieht zu: beim Oeffnen steht der ganze Text da
  e.aus.kam(text.length)
  wecken()
}

/** Fenster neu geladen: der Text, der vorher schon da war, kommt vor das inzwischen Eingelaufene. Steht sofort ganz da. */
export function stromVorn(runId: string, kanal: string, ganz: string): void {
  if (!ganz) return
  const e = eintrag(runId, kanal)
  const text = zusammen(ganz, e.text)
  if (text === e.text) return
  e.text = text
  e.gezeigt = text.length
  e.folge = ++folge
  e.aus.zurueck()
  for (const f of [...e.abos]) f(e)
}

/** Text eines Kanals von vorn beginnen (naechste Antwort). Ohne kanal: alle Kanaele des Auftrags. */
export function stromLeer(runId: string, kanal?: string): void {
  const r = alle.get(runId)
  if (!r) return
  for (const [k, e] of r) {
    if (kanal !== undefined && k !== kanal) continue
    if (!e.text) continue
    e.text = ''
    e.gezeigt = 0
    e.folge = ++folge
    e.aus.zurueck()
    for (const f of [...e.abos]) f(e)
  }
}
/** Die Antwort ist fertig und steht jetzt als Nachricht im Verlauf: der naechste Text beginnt in einem neuen Puffer. Wer den alten noch
 *  anzeigt, behaelt ihn unveraendert, bis React ihn wegnimmt (nichts wird leer, eine Markierung laesst sich mitnehmen). */
export function stromAbloesen(runId: string, ...kanaele: string[]): void {
  const r = alle.get(runId)
  if (r) for (const k of kanaele) r.delete(k)
}
/** Auftrag zu Ende: Puffer freigeben. */
export function stromWeg(runId: string): void {
  stromLeer(runId)
  const r = alle.get(runId)
  if (r) for (const [k, e] of r) if (!e.abos.size) r.delete(k)
  if (r && !r.size) alle.delete(runId)
}

export const stromText = (runId: string | null | undefined, kanal: string): string => (runId ? alle.get(runId)?.get(kanal)?.text ?? '' : '')

/** Kanal anzeigen. f laeuft sofort (mit allem, was schon da ist) und danach hoechstens einmal je Taktschlag. */
export function stromAn(runId: string, kanal: string, f: StromHoerer): () => void {
  const e = eintrag(runId, kanal)
  if (!e.abos.size) { e.gezeigt = e.text.length; e.aus.zurueck() }
  e.abos.add(f)
  if (f(e) === true) { e.nochmal = true; wecken() }
  return () => {
    e.abos.delete(f)
    if (e.abos.size) return
    e.gezeigt = e.text.length
    const r = alle.get(runId)
    if (r && !e.text && r.get(kanal) === e) { r.delete(kanal); if (!r.size) alle.delete(runId) }
  }
}

function wecken(): void {
  if (takt) return
  if (typeof document !== 'undefined' && document.hidden) return // beim Zurueckkommen steht alles da (siehe unten)
  takt = taktAn(zeigen)
}
function zeigen(jetzt: number, dt: number): void {
  let offen = false
  for (const r of alle.values()) for (const e of r.values()) {
    const wartet = e.text.length - e.gezeigt
    if (!e.abos.size || (wartet <= 0 && !e.nochmal)) continue
    const seit = e.zeit ? Math.min(1000, Math.max(dt, jetzt - e.zeit)) : dt
    e.zeit = jetzt
    const n = glatt ? e.aus.schritt(wartet, dt, seit) : wartet
    if (n > 0 || e.nochmal) {
      e.gezeigt = ganzesZeichen(e.text, e.gezeigt + n)
      e.nochmal = false
      for (const f of [...e.abos]) if (f(e) === true) e.nochmal = true
    }
    if (e.gezeigt < e.text.length || e.nochmal) offen = true
  }
  if (!offen) { takt?.(); takt = null }
}

/** Alles sofort zeigen (Fenster wieder sichtbar, Tests). */
export function stromAlles(): void {
  for (const r of alle.values()) for (const e of r.values()) {
    if (e.gezeigt >= e.text.length) continue
    e.gezeigt = e.text.length
    e.aus.zurueck()
    for (const f of [...e.abos]) f(e)
  }
  takt?.()
  takt = null
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) stromAlles(); else { takt?.(); takt = null } })
