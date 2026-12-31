// Welle 91: Stand der Etappen fuer die Karte am Eingabefeld - reine Logik ohne React und ohne Store, damit PC und Handy-App dasselbe zeigen.
import type { RunTask } from '../../../core/types'

/** Mehr Balken passen nicht in den Kopf (so viele Etappen laesst set_tasks hoechstens zu). */
export const BALKEN_MAX = 12

/** Stand der Liste: laufende Etappe, sonst die erste offene; Titel der Zeile.
 *  laufend = welche Etappe die Anzeige als laufend zeichnet (-1 = keine). Meldet das Modell keine als „running“, gilt waehrend des Auftrags die
 *  erste offene als die laufende - nur in der Anzeige, die Daten bleiben. ruht = der Auftrag wartet (auf den Benutzer, in der Schlange): dann nicht. */
export function etappenStand(tasks: readonly Pick<RunTask, 'status' | 'title'>[], ruht = false): { nr: number; von: number; titel: string; laufend: number } | null {
  if (!tasks.length) return null
  const i = tasks.findIndex((t) => t.status === 'running')
  const j = i >= 0 ? i : tasks.findIndex((t) => t.status === 'open')
  const k = j >= 0 ? j : tasks.length - 1
  const fertig = tasks.every((t) => t.status === 'done')
  return { nr: k + 1, von: tasks.length, titel: fertig ? 'Alle Etappen fertig' : tasks[k]!.title, laufend: i >= 0 ? i : ruht ? -1 : j }
}
/** Zeichen einer Etappe: Haken, Ring, Kreuz, leerer Kreis (zugleich die CSS-Klasse). */
export type Zeichen = 'ok' | 'on' | 'bad' | 'offen'
export const zeichenVon = (t: Pick<RunTask, 'status'>, laeuft: boolean): Zeichen => (t.status === 'done' ? 'ok' : t.status === 'failed' ? 'bad' : laeuft ? 'on' : 'offen')
/** Name des Zeichens fuer Vorleseprogramme. */
export const ZEICHEN_WORT: Record<Zeichen, string> = { ok: 'Fertig', on: 'Läuft', bad: 'Gescheitert', offen: 'Offen' }
export const dateienSatz = (n: number): string => `${n} ${n === 1 ? 'Datei' : 'Dateien'}`

/** Beim Aufklappen einer langen Liste: die laufende Etappe (sonst die erste offene) in die Mitte rollen. Rollt nur die Liste, nie den Chat. */
export function zeigLaufende(liste: HTMLElement | null): void {
  const e = liste?.querySelector<HTMLElement>('.on') ?? liste?.querySelector<HTMLElement>('.offen')
  if (!liste || !e || liste.scrollHeight <= liste.clientHeight) return
  const a = e.getBoundingClientRect(), b = liste.getBoundingClientRect()
  liste.scrollTop += a.top - b.top - (b.height - a.height) / 2
}
