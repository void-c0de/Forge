// „In diesem Auftrag immer erlauben“: Was zaehlt dabei als dasselbe? Dateien aendern ist eine Art, Befehle ausfuehren eine andere, jedes
// andere Werkzeug steht fuer sich. Wer Aenderungen erlaubt, erlaubt damit nie Befehle. Der Satz daneben (PC und Handy) sagt genau das.
import { isFileEditTool } from './tools/edit-tools'

const BEFEHLE: ReadonlySet<string> = new Set(['run_command', 'run_background', 'verify'])

/** Schluessel, unter dem eine Freigabe fuer den Rest des Auftrags gemerkt wird. */
export function freigabeArt(werkzeug: string): string {
  return isFileEditTool(werkzeug) ? 'dateien' : BEFEHLE.has(werkzeug) ? 'befehle' : werkzeug
}
/** Was nach „in diesem Auftrag immer“ gilt. */
export function freigabeSatz(werkzeug: string): string {
  const art = freigabeArt(werkzeug)
  return `Weitere ${art === 'dateien' ? 'Dateiänderungen' : art === 'befehle' ? 'Befehle' : 'Schritte dieser Art'} in diesem Auftrag ohne Rückfrage`
}
