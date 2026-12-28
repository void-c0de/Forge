// Welle 72: Schaltbare Werkzeuge bleiben immer in der Tool-Liste (sonst aenderte sich der Prompt-Anfang und der ganze Chat muesste neu
// eingelesen werden). Ist eines aus, bekommt das Modell beim Aufruf genau einen klaren Satz: wo man es einschaltet und wie es weitergeht.
import { BROWSER_TOOL, FIND_SYMBOL_TOOL, MCP_TOOL, NOTES_TOOL } from '../types'

export const TOOL_OFF: Readonly<Record<string, string>> = {
  [MCP_TOOL]: 'MCP ist aus: Einstellungen → Wissen & Werkzeuge → MCP-Server (dort einen Server anlegen und einschalten). Arbeite ohne MCP weiter.',
  [BROWSER_TOOL]: 'browser_check ist aus: Einstellungen → Verhalten → „Webseiten im Hintergrund ansehen“. Arbeite ohne Browser-Prüfung weiter.',
  [NOTES_TOOL]: 'notes ist aus: Einstellungen → Verhalten → „Notizblock für das Modell“. Arbeite ohne Notizblock weiter.',
  [FIND_SYMBOL_TOOL]: 'find_symbol ist aus: Einstellungen → Wissen & Werkzeuge → „Übersicht des Projekts“. Suche stattdessen mit grep oder outline.'
}
