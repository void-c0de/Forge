// Welle 85: Hinweis zu den Befehlen und Verweisen einer Nachricht (eigene Stichwörter, #Quelle, github:). Die Erkennung selbst liegt in
// directive-patterns.ts (rein, ohne Dateizugriff) - die Oberfläche nutzt dieselben Funktionen. Forge deutet keine Wörter des Benutzers.
import type { Directives } from '../types'
export { directiveSpans, parseDirectives, matchRules, RULES, type ParsedDirectives } from './directive-patterns'

/** Harness-Hinweis für die Nutzer-Nachricht (nur wenn etwas erkannt wurde). */
export function directivesNote(d: Directives): string {
  const parts: string[] = [...(d.notes ?? [])]
  if (d.verifyCommand) parts.push(`Prüfbefehl für diesen Auftrag: ${d.verifyCommand}`)
  if (d.knowledge?.length) parts.push(`Wissensquelle(n) ${d.knowledge.join(', ')} wurden gezielt durchsucht; Treffer liegen als Anhang bei – für mehr: search_docs mit source=<Name>.`)
  if (d.github?.length) parts.push(`GitHub-Repo(s) ${d.github.join(', ')}: README und Dateibaum liegen als Anhang bei – Dateien mit github_read lesen, Code mit github_search suchen, ganzes Repo mit github_fetch_repo holen.`)
  return parts.length ? `[Harness] Erkannte Stichwörter: ${parts.join(' ')}` : ''
}
