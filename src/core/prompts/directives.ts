// Welle 8: Stichwoerter in der Nutzer-Nachricht, die der HARNESS erkennt (deterministisch, ohne Modell).
// Zwei Arten: (a) Datei-Verweise ("fixe src/main.cpp und util.h") -> Dateien werden gefunden und als Anhang (klein = ganz,
// gross = Umriss) mitgegeben, damit das Modell die APIs kennt, ohne alles zu lesen; (b) Steuerwoerter ("nur lesen",
// "ohne verify", "ohne denken", "alles lesen", "nur diese Datei", "merke dir", "prüfbefehl: ...").
// Reine Funktionen hier, Dateizugriff in resolveFileRefs (agent.ts ruft beides).
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { Attachment, Directives } from '../types'
import { DIRECTIVE_INLINE_MAX_LINES, DIRECTIVE_MAX_CHARS, DIRECTIVE_MAX_FILES } from '../types'
import { langOf, outlineOf } from '../context/outline'
import { normPathForCompare } from '../platform'
import { pfadInfo } from '../tools/paths'
import type { Wurzel } from '../ordner'
import { KNOWLEDGE_Q_HINT } from './directive-patterns'
// Erkennung (rein, ohne Dateizugriff) liegt in directive-patterns.ts - die Oberflaeche nutzt dieselben Funktionen.
export { directiveSpans, parseDirectives, isSmallTalk, isKnowledgeQuestion, matchRules, RULES, type ParsedDirectives } from './directive-patterns'

export const SMALLTALK_NOTE = '[Harness] Das ist eine Begrüßung/ein Test ohne Arbeitsauftrag. Antworte normal, kurz und freundlich auf Deutsch (z. B. was du im Projekt tun kannst). Rufe KEINE Tools auf, schreibe keinen Code und ändere nichts.'

/** Sucht die Pfad-Kandidaten im Projekt; kleine Dateien ganz, grosse als Umriss (Signaturen) - als Anhaenge fuer die Nutzer-Nachricht. */
export async function resolveFileRefs(cwd: Wurzel, refs: string[], already: Attachment[] = []): Promise<{ attachments: Attachment[]; found: string[]; missing: string[]; skipped: string[] }> {
  const attachments: Attachment[] = []
  const found: string[] = []
  const missing: string[] = []
  const skipped: string[] = []
  const have = new Set(already.map((a) => normPathForCompare(a.path))) // Linux: Gross/Klein zaehlt
  let budget = DIRECTIVE_MAX_CHARS
  for (const ref of refs) {
    if (found.length >= DIRECTIVE_MAX_FILES) { skipped.push(ref); continue }
    // Absoluter Pfad: der Benutzer nennt ihn selbst. Sonst in den Ordnern des Projekts (Welle 74: auch "design-system/farben.css")
    const z = isAbsolute(ref) ? null : pfadInfo(cwd, ref)
    if (z && !z.ok) { missing.push(ref); continue }
    const abs = z?.ok ? z.abs : resolve(ref)
    let text: string
    try {
      const st = await stat(abs)
      if (!st.isFile() || st.size > 2_000_000) { missing.push(ref); continue }
      text = await readFile(abs, 'utf8')
    } catch {
      missing.push(ref)
      continue
    }
    if (text.includes('\0')) { skipped.push(ref); continue }
    if (have.has(normPathForCompare(abs))) { found.push(ref); continue } // schon per 📎/@ angehaengt
    const lines = text.split('\n')
    let content: string
    let name: string
    if (lines.length <= DIRECTIVE_INLINE_MAX_LINES && text.length <= budget) {
      content = text
      name = ref
    } else {
      const ol = outlineOf(text, langOf(abs))
      content = `${ref} (${lines.length} Zeilen) – Umriss (Signaturen mit Zeilennummern; Details mit read_file <bereich>):\n${ol.length ? ol.join('\n') : '(keine Deklarationen erkannt)'}`
      name = `${ref} (Umriss)`
    }
    if (content.length > budget) { skipped.push(ref); continue }
    budget -= content.length
    attachments.push({ path: abs, name, content, truncated: false, chars: text.length })
    found.push(ref)
  }
  return { attachments, found, missing, skipped }
}

/** Harness-Hinweis fuer die Nutzer-Nachricht (nur wenn etwas erkannt wurde). */
export function directivesNote(d: Directives, refs: { found: string[]; missing: string[]; skipped: string[] }): string {
  const parts: string[] = []
  if (refs.found.length) parts.push(`Referenzierte Dateien liegen als Anhang bei (${refs.found.join(', ')}); kleine ganz, große als Umriss – lies nur fehlende Bereiche nach.`)
  if (refs.missing.length) parts.push(`Nicht gefunden: ${refs.missing.join(', ')} – frage nach oder suche mit list_files/grep, rate keine Pfade.`)
  if (refs.skipped.length) parts.push(`Zu groß/zu viele für den Anhang: ${refs.skipped.join(', ')} – bei Bedarf outline/read_file.`)
  // Hinweise der erkannten Regeln (Tabelle RULES + eigene Stichwoerter), in Tabellen-Reihenfolge
  for (const n of d.notes ?? []) if (d.focus || !n.startsWith('Stichwort „nur“')) parts.push(n) // „nur“ ohne gefundene Datei -> kein Fokus
  if (d.knowledgeQuestion) parts.push(KNOWLEDGE_Q_HINT)
  if (d.learn) parts.push(`Stichwort „lernen“: Nutze learn_from_file für ${refs.found.length || refs.missing.length ? [...refs.found, ...refs.missing].join(', ') : 'die genannten Dateien'} (nicht nur lesen) und nenne am Ende, was gelernt wurde.`)
  if (d.crawl) {
    const u = (d.urls ?? []).filter((x) => !/github\.com/i.test(x))
    parts.push(`Stichwort „Seiten speichern“: Nutze crawl_site (ganze Doku, register=true) bzw. save_page (einzelne Seite)${u.length ? ' für: ' + u.join(', ') : ' – frage nach der URL, falls keine genannt ist'}. Nenne am Ende Ordner und Wissensquelle.`)
  }
  if (d.knowledge?.length) parts.push(`Wissensquelle(n) ${d.knowledge.join(', ')} wurden gezielt durchsucht; Treffer liegen als Anhang bei – für mehr: search_docs mit source=<Name>.`)
  if (d.github?.length) parts.push(`GitHub-Repo(s) ${d.github.join(', ')}: README und Dateibaum liegen als Anhang bei – Dateien mit github_read lesen, Code mit github_search suchen, ganzes Repo mit github_fetch_repo holen.`)
  return parts.length ? `[Harness] Erkannte Stichwörter: ${parts.join(' ')}` : ''
}
