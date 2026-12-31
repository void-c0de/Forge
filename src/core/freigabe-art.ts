// „In diesem Auftrag immer erlauben“: Was zaehlt dabei als dasselbe? Dateien aendern ist eine Art, Befehle ausfuehren eine andere, jedes
// andere Werkzeug steht fuer sich. Wer Aenderungen erlaubt, erlaubt damit nie Befehle. Der Satz daneben (PC und Handy) sagt genau das.
// Welle 88: Hinter „mcp“ stecken beliebig viele fremde Werkzeuge - die Freigabe gilt nur fuer genau das eine Werkzeug des einen Servers.
import { isFileEditTool } from './tools/edit-tools'
import { MCP_TOOL } from './types'

const BEFEHLE: ReadonlySet<string> = new Set(['run_command', 'run_background', 'verify'])
const wort = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Schluessel, unter dem eine Freigabe fuer den Rest des Auftrags gemerkt wird. */
export function freigabeArt(werkzeug: string, args?: Record<string, unknown>): string {
  if (werkzeug === MCP_TOOL) return `mcp:${wort(args?.server).toLowerCase()}:${wort(args?.tool)}`
  return isFileEditTool(werkzeug) ? 'dateien' : BEFEHLE.has(werkzeug) ? 'befehle' : werkzeug
}
/** Was nach „in diesem Auftrag immer“ gilt. */
export function freigabeSatz(werkzeug: string, args?: Record<string, unknown>): string {
  if (werkzeug === MCP_TOOL && wort(args?.tool)) return `„${wort(args?.tool)}“${wort(args?.server) ? ` von „${wort(args?.server)}“` : ''} in diesem Auftrag ohne Rückfrage`
  const art = freigabeArt(werkzeug, args)
  return `Weitere ${art === 'dateien' ? 'Dateiänderungen' : art === 'befehle' ? 'Befehle' : 'Schritte dieser Art'} in diesem Auftrag ohne Rückfrage`
}
