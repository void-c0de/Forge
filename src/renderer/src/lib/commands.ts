// Welle 7 (UI-A): reine Hilfsfunktionen fuer das Eingabefeld - /-Befehle, @datei-Erkennung, Entwurf/Verlauf.
// Kein DOM, kein Zustand: alles hier ist ohne Browser testbar (src/renderer/src/w7-ui.test.ts).
import { SLASH_COMMANDS } from '../../../core/befehle'
import type { ChatMessage } from '../../../preload/api'
import { eigenerText } from '../../../core/zitat'
import { isNotOwnMessage, visibleUserText } from '../../../core/prompts/harness-display'

export type SlashCommand = (typeof SLASH_COMMANDS)[number]
export type SlashCommandName = SlashCommand['name']

/** Befehle, die ein Argument brauchen: Enter im Menue fuellt nur "/name " ein, statt sofort auszufuehren. */
export const COMMANDS_WITH_ARG: readonly SlashCommandName[] = ['plan', 'modell', 'skill', 'denken', 'lernen', 'vorlage', 'bg']

/** Platzhalter-Text fuer das Argument eines Befehls (Anzeige im Menue). */
export function argHint(name: SlashCommandName): string {
  switch (name) {
    case 'plan': return '<Aufgabe>'
    case 'modell': return '<name>'
    case 'skill': return '<name>'
    case 'denken': return 'adaptiv | aus | auto'
    case 'lernen': return '<datei oder ordner>'
    case 'vorlage': return '<name>'
    case 'bg': return '<Aufgabe>'
    default: return ''
  }
}

/**
 * Zerlegt eine Eingabe, die mit "/" beginnt, in Befehlsname und Rest.
 * "/modell  x" -> { name: 'modell', arg: 'x' }; Aliasse werden auf den deutschen Namen abgebildet ("/model x" -> 'modell').
 * Unbekannte Befehle kommen mit ihrem getippten Namen zurueck (known: false), damit die Oberflaeche einen Hinweis zeigen kann.
 * Kein "/" am Anfang -> null (normale Nachricht).
 */
export function parseSlashCommand(text: string): { name: string; arg: string; known: boolean } | null {
  const m = /^\/(\S*)\s*([\s\S]*)$/.exec(text.trimStart())
  if (!m) return null
  const typed = m[1].toLowerCase()
  const cmd = resolveCommand(typed)
  return { name: cmd ? cmd.name : typed, arg: m[2].trim(), known: !!cmd }
}

/** Befehl zu einem Namen oder Alias (Gross-/Kleinschreibung egal), sonst undefined. */
export function resolveCommand(nameOrAlias: string): SlashCommand | undefined {
  const q = nameOrAlias.toLowerCase()
  return SLASH_COMMANDS.find((c) => c.name === q || (c.aliases as readonly string[]).includes(q))
}

/**
 * Menue-Filter: Praefix-Treffer auf Name oder Alias; leere Anfrage = alle Befehle.
 * Treffer auf den Namen stehen vor Treffern auf einen Alias, sonst bleibt die Reihenfolge aus SLASH_COMMANDS.
 */
export function filterCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...SLASH_COMMANDS]
  const byName = SLASH_COMMANDS.filter((c) => c.name.startsWith(q))
  const byAlias = SLASH_COMMANDS.filter((c) => !c.name.startsWith(q) && (c.aliases as readonly string[]).some((a) => a.startsWith(q)))
  return [...byName, ...byAlias]
}

/**
 * Liefert die Menue-Anfrage, solange nur der Befehlsname getippt wird: "/" -> "", "/mo" -> "mo".
 * Sobald ein Leerzeichen folgt ("/modell x") oder die Eingabe nicht mit "/" beginnt -> null (Menue zu).
 */
export function slashQuery(text: string): string | null {
  const m = /^\/(\S*)$/.exec(text)
  return m ? m[1] : null
}

/** So heisst der Befehl in der Liste („/prüfen" statt des internen Namens). */
export const anzeigeName = (c: SlashCommand): string => ('zeigen' in c ? c.zeigen : c.name)

/** Text, der nach Auswahl eines Befehls im Feld steht ("/modell " bzw. "/neu"). */
export function completeCommand(cmd: SlashCommand): string {
  return COMMANDS_WITH_ARG.includes(cmd.name) ? `/${anzeigeName(cmd)} ` : `/${anzeigeName(cmd)}`
}

// ---------------------------------------------------------------------------
// @datei
// ---------------------------------------------------------------------------

export interface MentionAt { start: number; query: string }

/**
 * Erkennt ein angefangenes "@..." direkt vor der Schreibmarke: "@" muss am Anfang stehen oder auf ein Leerzeichen folgen,
 * dazwischen darf kein Leerzeichen sein. Liefert Position des "@" und den bisher getippten Suchtext, sonst null.
 * E-Mail-Adressen ("name@host") loesen nichts aus, weil vor dem "@" ein Zeichen steht.
 */
export function mentionAt(text: string, caret: number): MentionAt | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  if (at > 0 && !/\s/.test(before[at - 1])) return null
  const query = before.slice(at + 1)
  if (/\s/.test(query)) return null
  return { start: at, query }
}

/**
 * Ersetzt das angefangene "@..." (von start bis caret) durch "@pfad". Dateien bekommen ein Leerzeichen dahinter,
 * Ordner enden mit "/" ohne Leerzeichen, damit man direkt weitertippen kann. Liefert neuen Text und neue Schreibmarke.
 */
export function applyMention(text: string, m: MentionAt, caret: number, path: string, isDir: boolean): { text: string; caret: number } {
  const rest = text.slice(caret)
  const space = rest.length === 0 || !/^\s/.test(rest) ? ' ' : '' // kein doppeltes Leerzeichen, wenn schon eines folgt
  const token = isDir ? `@${path.replace(/[\\/]+$/, '')}/` : `@${path}${space}`
  const next = text.slice(0, m.start) + token + rest
  return { text: next, caret: m.start + token.length }
}

/**
 * QoL @-Erwaehnung: Symbol aus der Repo-Karte einsetzen - "`name` @pfad " (der Name bleibt im Text, die Datei wird wie bei
 * "@datei" angehaengt und vom bestehenden Mechanismus aufgeloest).
 */
export function applySymbolMention(text: string, m: MentionAt, caret: number, name: string, path: string): { text: string; caret: number } {
  const r = applyMention(text, m, caret, path, false)
  const prefix = `\`${name}\` `
  const next = r.text.slice(0, m.start) + prefix + r.text.slice(m.start)
  return { text: next, caret: r.caret + prefix.length }
}

/** Alle "@pfad"-Token im Text (ohne "@"), in Reihenfolge, ohne Doppelte; Satzzeichen am Ende werden abgeschnitten. */
export function extractMentions(text: string): string[] {
  const out: string[] = []
  const re = /(?:^|\s)@([^\s@]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const p = m[1].replace(/[.,;:!?)]+$/, '')
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

/**
 * Absoluter Pfad aus Projektordner + relativem Pfad. Trennzeichen folgt dem Projektordner (Windows "\" oder "/").
 * Ein bereits absoluter Pfad bleibt unveraendert.
 */
export function joinCwd(cwd: string, rel: string): string {
  if (/^[A-Za-z]:[\\/]/.test(rel) || rel.startsWith('/') || rel.startsWith('\\\\')) return rel
  const win = cwd.includes('\\') || /^[A-Za-z]:/.test(cwd)
  const sep = win ? '\\' : '/'
  const base = cwd.replace(/[\\/]+$/, '')
  const tail = rel.replace(/^\.?[\\/]+/, '').replace(/[\\/]/g, sep)
  return `${base}${sep}${tail}`
}

// ---------------------------------------------------------------------------
// Verlauf (Pfeil hoch) - letzte eigene Nachricht
// ---------------------------------------------------------------------------

/**
 * Letzte Nachricht des Benutzers (ohne Harness-Hinweise und Zusammenfassungen), ohne angehaengte "[Anhang: ...]"-Bloecke.
 * null, wenn es keine gibt.
 */
export function lastOwnMessage(messages: readonly ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user') continue
    if (isNotOwnMessage(m)) continue
    const text = eigenerText(visibleUserText(m.content), m.zitate).trim() // ohne Harness-Block, Anhaenge und Zitate
    if (text) return text
  }
  return null
}

/** Ausgabe fuer den Chat kuerzen (Pruefbefehl-Ergebnis): hoechstens maxLines Zeilen bzw. maxChars Zeichen, Rest mit Hinweis. */
export function trimOutput(output: string, maxLines = 30, maxChars = 2000): string {
  const lines = output.replace(/\r\n/g, '\n').trimEnd().split('\n')
  let text = lines.length > maxLines ? lines.slice(-maxLines).join('\n') : lines.join('\n')
  let cut = lines.length > maxLines
  if (text.length > maxChars) { text = text.slice(-maxChars); cut = true }
  return cut ? `… (gekürzt)\n${text}` : text
}
